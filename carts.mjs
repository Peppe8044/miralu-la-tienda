// Compras sin terminar. Solo se guarda el carrito de una clienta con cuenta que aceptó el seguimiento;
// si retira el permiso, compra o vacía el carrito, se borra. La tienda nunca escribe sola: el panel prepara el mensaje.
const cartKeepDays = 90;

function dropCart(db,customerId) {
  return db.prepare('DELETE FROM saved_carts WHERE customer_id=?').bind(customerId);
}

async function saveCart(request,db,customer,now=Date.now()) {
  const items = (await request.json().catch(()=>null))?.items;
  if (!Array.isArray(items)) return json({message:'El carrito no es válido.'},400);
  if (!customer.follow_up_at || !items.length) {
    await dropCart(db,customer.id).run();
    return json({saved:false});
  }
  const known = new Set((await catalogProducts(db)).map(product=>product.id));
  const seen = new Set();
  for (const item of items) {
    if (!known.has(item?.sku) || seen.has(item.sku) || !isWhole(item.quantity,1,99)) return json({message:'El carrito no es válido.'},400);
    seen.add(item.sku);
  }
  const saved = JSON.stringify(items.map(({sku,quantity})=>({sku,quantity})).sort((a,b)=>a.sku<b.sku ? -1 : 1));
  // Si el carrito no cambió, se conserva la fecha: volver a entrar no reinicia la espera ni el contacto.
  await db.prepare(`INSERT INTO saved_carts(customer_id,items,updated_at) SELECT id,?,? FROM customers WHERE id=? AND follow_up_at IS NOT NULL
    ON CONFLICT(customer_id) DO UPDATE SET items=excluded.items,updated_at=excluded.updated_at,contacted_at=NULL,contacted_by='' WHERE saved_carts.items<>excluded.items`)
    .bind(saved,now,customer.id).run();
  return json({saved:true});
}

function cartMessage(name,lines,origin) {
  return [
    `Hola ${name.split(' ')[0]}, te escribo de Miralú. Vi que dejaste en tu carrito:`,
    ...lines.map(line=>`- ${line.quantity} × ${line.name} (${orderMoney.format(line.price)} c/u)`),
    '',
    `¿Tienes alguna duda o quieres que te ayude a terminar tu compra? Puedes verlo en ${origin}/`,
    '',
    'Si prefieres no recibir estos mensajes, avísame y no te escribo más.'
  ].join('\n');
}

const forgetOldCarts = (db,now=Date.now()) => db.prepare('DELETE FROM saved_carts WHERE updated_at<?').bind(now-cartKeepDays*86400000).run();

async function adminCarts(request,env,url,now=Date.now()) {
  const db = env.DB;
  const admin = await getAdmin(request,db);
  if (!admin) return json({message:'Inicia sesión para ver las compras sin terminar.'},401);
  if (request.method==='PUT' && request.headers.get('Origin')===url.origin) {
    const body = await request.json().catch(()=>null);
    if (!isWhole(body?.customerId,1,Number.MAX_SAFE_INTEGER) || !isWhole(body?.updatedAt,1,Number.MAX_SAFE_INTEGER) || typeof body.contacted!=='boolean') {
      return json({message:'Carrito no válido.'},400);
    }
    const result = await db.prepare('UPDATE saved_carts SET contacted_at=?,contacted_by=? WHERE customer_id=? AND updated_at=?')
      .bind(body.contacted ? now : null,body.contacted ? admin.username : '',body.customerId,body.updatedAt).run();
    return result.meta.changes ? json({contacted:body.contacted}) : json({message:'La clienta cambió su carrito o ya compró. Actualiza la lista.'},409);
  }
  if (request.method!=='GET') return json({message:'Solicitud no autorizada.'},403);
  const hours = Number(url.searchParams.get('hours') ?? 24);
  if (!isWhole(hours,1,720)) return json({message:'Elige un plazo entre 1 y 720 horas.'},400);
  await forgetOldCarts(db,now);
  const {results} = await db.prepare(`SELECT s.*,c.name,c.email,c.phone FROM saved_carts s JOIN customers c ON c.id=s.customer_id
    WHERE c.follow_up_at IS NOT NULL AND s.updated_at<=? ORDER BY s.contacted_at IS NOT NULL,s.updated_at DESC LIMIT 200`).bind(now-hours*3600000).all();
  const products = await catalogProducts(db);
  return json({hours,carts:results.map(row=>{
    const lines = JSON.parse(row.items).map(item=>{
      const product = products.find(product=>product.id===item.sku);
      return {...item,name:product?.name ?? item.sku,price:product?.price ?? 0,available:Boolean(product && product.stock>=item.quantity)};
    });
    const available = lines.filter(line=>line.available);
    return {
      customerId:row.customer_id,name:row.name,email:row.email,phone:row.phone,items:lines,
      total:available.reduce((sum,line)=>sum+line.price*line.quantity,0),
      updatedAt:row.updated_at,contactedAt:row.contacted_at,contactedBy:row.contacted_by,
      message:available.length ? cartMessage(row.name,available,url.origin) : null
    };
  })});
}
