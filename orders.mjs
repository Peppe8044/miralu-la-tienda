// Pedidos con transferencia bancaria: reserva de stock con plazo, confirmación manual del pago,
// estados del pedido y correos en cola. Se concatena con los demás módulos en scripts/build.mjs.

const orderStatusLabels = {
  pending_payment:'Pendiente de pago', paid:'Pago confirmado', preparing:'En preparación',
  shipped:'Despachado', delivered:'Entregado', cancelled:'Cancelado', expired:'Reserva vencida'
};
const orderTransitions = {
  confirm_payment:{from:['pending_payment','expired'],to:'paid',email:'pago_confirmado'},
  prepare:{from:['paid'],to:'preparing',email:'en_preparacion'},
  ship:{from:['paid','preparing'],to:'shipped',email:'despachado'},
  deliver:{from:['shipped'],to:'delivered'},
  cancel:{from:['pending_payment','paid','preparing'],to:'cancelled',email:'cancelado'}
};
const orderAlphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const orderMoney = new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'});
const orderDate = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const bankFields = {bank:60,accountType:40,accountNumber:40,holder:80,rut:20,email:120};
const emailPattern = /^[^\s@<>,;]{1,64}@[^\s@<>,;]{1,120}\.[a-z]{2,}$/i;

function orderNumber() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return 'MIR-' + Array.from(bytes,byte=>orderAlphabet[byte % orderAlphabet.length]).join('');
}

function cleanText(value,min,max) {
  if (typeof value!=='string') return null;
  const text = value.trim().replace(/\s+/g,' ');
  return text.length>=min && text.length<=max ? text : null;
}

async function shopSettings(db) {
  const row = await db.prepare('SELECT * FROM shop_settings WHERE id=1').first();
  const bank = JSON.parse(row?.bank || '{}');
  return {
    bank, bankReady:['bank','accountType','accountNumber','holder','rut'].every(key=>bank[key]),
    reservationHours:row?.reservation_hours ?? 24, notifyEmail:row?.notify_email || '',
    whatsapp:row?.whatsapp || '', shipping:JSON.parse(row?.shipping || '[]'), version:row?.version ?? 0
  };
}

function publicShop(settings,env={}) {
  return {
    emails:Boolean(env.RESEND_API_KEY && env.MAIL_FROM),
    whatsapp:settings.whatsapp, instagram:'https://www.instagram.com/miralu.design/',
    shipping:settings.shipping, reservationHours:settings.reservationHours, ordersEnabled:settings.bankReady
  };
}

function bankText(bank) {
  return [
    `Banco: ${bank.bank}`, `Tipo de cuenta: ${bank.accountType}`, `Número de cuenta: ${bank.accountNumber}`,
    `Titular: ${bank.holder}`, `RUT: ${bank.rut}`, ...(bank.email ? [`Correo para el comprobante: ${bank.email}`] : [])
  ].join('\n');
}

function orderLines(items) {
  return items.map(item=>`- ${item.quantity} × ${item.name}: ${orderMoney.format(item.quantity*item.unit_price)}`).join('\n');
}

function orderTotals(order) {
  return [
    `Subtotal: ${orderMoney.format(order.subtotal)}`,
    `Envío: ${order.shipping===null ? 'por pagar al recibir' : orderMoney.format(order.shipping)}`,
    `Total a transferir: ${orderMoney.format(order.total)}`
  ].join('\n');
}

function orderEmail(kind,order,items,settings,statusLink) {
  const customer = JSON.parse(order.customer);
  const delivery = JSON.parse(order.delivery);
  const hello = `Hola ${customer.name}:`;
  const footer = `\n\nPuedes revisar el estado de tu pedido aquí: ${statusLink}\n\nMiralú · L’Atelier des Couleurs`;
  const texts = {
    pedido_recibido:[`Recibimos tu pedido ${order.number}`,
      `${hello}\n\nGracias por tu compra. Guardamos tus productos hasta el ${orderDate.format(order.expires_at)} (hora de Chile). Si la transferencia no se acredita antes, la reserva se libera.\n\n${orderLines(items)}\n\n${orderTotals(order)}\nEntrega: ${delivery.label}\n\nDatos para transferir:\n${bankText(settings.bank)}\n\nIndica ${order.number} en el comentario de la transferencia. El comprobante nos ayuda, pero el pago se confirma cuando vemos el dinero en la cuenta.`],
    pago_confirmado:[`Pago confirmado: pedido ${order.number}`,
      `${hello}\n\nConfirmamos el pago de tu pedido ${order.number} por ${orderMoney.format(order.total)}. Ahora lo preparamos para la entrega (${delivery.label}).`],
    en_preparacion:[`Estamos preparando tu pedido ${order.number}`,
      `${hello}\n\nTu pedido ${order.number} está en preparación. Te avisaremos cuando salga.`],
    despachado:[`Tu pedido ${order.number} va en camino`,
      `${hello}\n\nTu pedido ${order.number} fue despachado.\nSeguimiento: ${order.tracking}`],
    cancelado:[`Pedido ${order.number} cancelado`,
      `${hello}\n\nTu pedido ${order.number} fue cancelado. Si tienes dudas, escríbenos por Instagram o WhatsApp.`],
    vencido:[`La reserva del pedido ${order.number} venció`,
      `${hello}\n\nNo recibimos la transferencia del pedido ${order.number} dentro del plazo, así que liberamos los productos. Si ya transferiste, escríbenos y lo revisamos.`],
    aviso_tienda:[`Nuevo pedido ${order.number} por ${orderMoney.format(order.total)}`,
      `Nuevo pedido ${order.number}, pendiente de pago hasta el ${orderDate.format(order.expires_at)}.\n\n${orderLines(items)}\n\n${orderTotals(order)}\nEntrega: ${delivery.label}\n\nCliente: ${customer.name} · ${customer.email} · ${customer.phone}${customer.address ? `\nDirección: ${customer.address}, ${customer.commune}, ${customer.region}` : ''}${customer.notes ? `\nNotas: ${customer.notes}` : ''}`]
  };
  const [subject,body] = texts[kind];
  return {subject,body:kind==='aviso_tienda' ? body : body+footer,recipient:kind==='aviso_tienda' ? settings.notifyEmail : customer.email};
}

// El correo se agrega solo si el pedido quedó en el estado y versión esperados, para no duplicarlo.
function queueEmail(db,kind,order,items,settings,origin,now) {
  const email = orderEmail(kind,order,items,settings,`${origin}/#pedido/${order.number}`);
  if (!email.recipient) return [];
  return [db.prepare('INSERT INTO email_outbox(order_number,kind,recipient,subject,body,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE number=? AND status=? AND version=?)')
    .bind(order.number,kind,email.recipient,email.subject,email.body,now,order.number,order.status,order.version)];
}

// Devuelve el stock al inventario una sola vez por pedido, aunque dos procesos lo intenten a la vez.
function releaseStock(db,number,items,reason) {
  const held = 'EXISTS (SELECT 1 FROM orders WHERE number=? AND stock_held=1 AND status IN (\'expired\',\'cancelled\'))';
  return [
    ...items.flatMap(item=>[
      db.prepare(`UPDATE inventory SET stock=stock+?,version=version+1 WHERE sku=? AND ${held}`).bind(item.quantity,item.sku,number),
      db.prepare(`INSERT INTO inventory_movements(sku,old_stock,new_stock,old_threshold,new_threshold,reason,actor) SELECT sku,stock-?,stock,low_stock,low_stock,?,'tienda' FROM inventory WHERE sku=? AND ${held}`)
        .bind(item.quantity,reason,item.sku,number)
    ]),
    db.prepare('UPDATE orders SET stock_held=0 WHERE number=? AND stock_held=1 AND status IN (\'expired\',\'cancelled\')').bind(number)
  ];
}

// Descuenta el stock. Si no alcanza, la restricción CHECK de inventory falla y el lote completo se revierte.
function holdStock(db,number,items,reason) {
  return items.flatMap(item=>[
    db.prepare('UPDATE inventory SET stock=stock-?,version=version+1 WHERE sku=?').bind(item.quantity,item.sku),
    db.prepare('INSERT INTO inventory_movements(sku,old_stock,new_stock,old_threshold,new_threshold,reason,actor) SELECT sku,stock+?,stock,low_stock,low_stock,?,\'tienda\' FROM inventory WHERE sku=?')
      .bind(item.quantity,reason,item.sku)
  ]);
}

async function orderItems(db,number) {
  return (await db.prepare('SELECT * FROM order_items WHERE order_number=? ORDER BY sku').bind(number).all()).results;
}

async function releaseExpiredOrders(env,origin,now=Date.now()) {
  const db = env.DB;
  const {results} = await db.prepare('SELECT * FROM orders WHERE status=\'pending_payment\' AND expires_at<=? LIMIT 50').bind(now).all();
  if (!results.length) return 0;
  const settings = await shopSettings(db);
  for (const order of results) {
    const items = await orderItems(db,order.number);
    await db.batch([
      db.prepare('UPDATE orders SET status=\'expired\',version=version+1 WHERE number=? AND status=\'pending_payment\'').bind(order.number),
      ...releaseStock(db,order.number,items,`Reserva vencida ${order.number}`),
      db.prepare('INSERT INTO order_events(order_number,status,actor,at) SELECT number,status,\'tienda\',? FROM orders WHERE number=? AND status=\'expired\' AND version=?')
        .bind(now,order.number,order.version+1),
      ...queueEmail(db,'vencido',{...order,status:'expired',version:order.version+1},items,settings,origin,now)
    ]);
  }
  return results.length;
}

async function orderRateLimited(request,db,now) {
  const seconds = Math.floor(now/1000);
  const hour = Math.floor(seconds/3600);
  const ip = await digest('order:'+(request.headers.get('CF-Connecting-IP') || 'unknown')+':'+hour);
  const buckets = await db.batch([
    db.prepare('DELETE FROM inventory_login_limits WHERE expires_at<=?').bind(seconds),
    ...[ip,'orders:'+hour].map(bucket=>db.prepare('INSERT INTO inventory_login_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(bucket,(hour+1)*3600))
  ]);
  return buckets[1].results[0].attempts>5 || buckets[2].results[0].attempts>60;
}

function readCustomer(body,option) {
  const customer = {
    name:cleanText(body?.name,2,80), email:cleanText(body?.email,5,160)?.toLowerCase(),
    phone:cleanText(body?.phone,8,20), notes:body?.notes ? cleanText(body.notes,1,300) : ''
  };
  if (!customer.name || !customer.email || !emailPattern.test(customer.email) || !customer.phone || !/^\+?[\d\s()-]{8,20}$/.test(customer.phone) || customer.notes===null) return null;
  if (option.address) {
    for (const [key,max] of [['region',60],['commune',60],['address',160]]) {
      customer[key] = cleanText(body?.[key],2,max);
      if (!customer[key]) return null;
    }
  }
  return customer;
}

async function createOrder(request,env,url,now=Date.now()) {
  const db = env.DB;
  await releaseExpiredOrders(env,url.origin,now);
  const settings = await shopSettings(db);
  if (!settings.bankReady) return json({message:'La tienda todavía no recibe pedidos en la web. Escríbenos por Instagram.'},503);
  const payload = await request.json().catch(()=>null);
  const option = settings.shipping.find(item=>item.id===payload?.delivery);
  if (!option) return json({message:'Elige una forma de entrega.'},400);
  const customer = readCustomer(payload?.customer,option);
  if (!customer) return json({message:'Revisa tu nombre, correo, teléfono y dirección.'},400);
  const products = await catalogProducts(db);
  const quote = checkout(payload?.items,products);
  if (!quote.ok) return quote;
  const {items:lines,subtotal} = await quote.json();
  if (await orderRateLimited(request,db,now)) return json({message:'Recibimos muchos pedidos desde tu conexión. Vuelve a intentar en un rato o escríbenos.'},429);
  const signedIn = await currentCustomer(request,db);
  const shipping = option.price ?? null;
  const order = {
    number:orderNumber(), status:'pending_payment', customer:JSON.stringify(customer),
    delivery:JSON.stringify({id:option.id,label:option.label}), subtotal, shipping, total:subtotal+(shipping ?? 0),
    tracking:'', created_at:now, expires_at:now+settings.reservationHours*3600000, version:1
  };
  const items = lines.map(line=>({sku:line.sku,name:line.name,quantity:line.quantity,unit_price:line.unitPrice,base_price:line.basePrice}));
  const reason = `Reserva pedido ${order.number}`;
  try {
    await db.batch([
      ...items.map(item=>db.prepare('INSERT INTO inventory(sku,stock,low_stock) VALUES (?,?,3) ON CONFLICT(sku) DO NOTHING')
        .bind(item.sku,products.find(product=>product.id===item.sku).stock)),
      db.prepare('INSERT INTO orders(number,status,customer,delivery,subtotal,shipping,total,created_at,expires_at,customer_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(order.number,order.status,order.customer,order.delivery,order.subtotal,order.shipping,order.total,order.created_at,order.expires_at,signedIn?.id ?? null),
      ...items.map(item=>db.prepare('INSERT INTO order_items VALUES (?,?,?,?,?,?)').bind(order.number,item.sku,item.name,item.quantity,item.unit_price,item.base_price)),
      ...holdStock(db,order.number,items,reason),
      ...(signedIn ? [dropCart(db,signedIn.id)] : []),
      db.prepare('INSERT INTO order_events(order_number,status,actor,at) VALUES (?,?,?,?)').bind(order.number,order.status,'cliente',now),
      ...queueEmail(db,'pedido_recibido',order,items,settings,url.origin,now),
      ...queueEmail(db,'aviso_tienda',order,items,settings,url.origin,now)
    ]);
  } catch (error) {
    const fresh = await catalogProducts(db);
    const short = items.find(item=>(fresh.find(product=>product.id===item.sku)?.stock ?? 0)<item.quantity);
    if (short) return json({message:`Alguien reservó ${short.name} antes. Revisa tu carrito.`,sku:short.sku},409);
    throw error;
  }
  return json({
    number:order.number, status:order.status, statusLabel:orderStatusLabels[order.status], items,
    subtotal, shipping, total:order.total, delivery:option.label, expiresAt:order.expires_at, bank:settings.bank
  },201);
}

async function lookupOrder(request,env,url,now=Date.now()) {
  await releaseExpiredOrders(env,url.origin,now);
  const payload = await request.json().catch(()=>null);
  const number = typeof payload?.number==='string' ? payload.number.trim().toUpperCase() : '';
  const email = typeof payload?.email==='string' ? payload.email.trim().toLowerCase() : '';
  const order = number && email ? await env.DB.prepare('SELECT * FROM orders WHERE number=? AND json_extract(customer,\'$.email\')=?').bind(number,email).first() : null;
  if (!order) return json({message:'No encontramos un pedido con ese número y correo.'},404);
  const items = await orderItems(env.DB,number);
  const {results:events} = await env.DB.prepare('SELECT status,at FROM order_events WHERE order_number=? ORDER BY id').bind(number).all();
  const settings = await shopSettings(env.DB);
  return json({
    number, status:order.status, statusLabel:orderStatusLabels[order.status], items, subtotal:order.subtotal,
    shipping:order.shipping, total:order.total, delivery:JSON.parse(order.delivery).label, expiresAt:order.expires_at,
    tracking:order.tracking, events:events.map(event=>({...event,label:orderStatusLabels[event.status]})),
    bank:order.status==='pending_payment' ? settings.bank : null
  });
}

function readSettings(body) {
  if (!isWhole(body?.reservationHours,1,168) || !isWhole(body?.version,0,Number.MAX_SAFE_INTEGER)) return null;
  const bank = {};
  for (const [key,max] of Object.entries(bankFields)) {
    const value = body?.bank?.[key] ?? '';
    if (typeof value!=='string' || value.trim().length>max) return null;
    bank[key] = value.trim();
  }
  if (bank.email && !emailPattern.test(bank.email)) return null;
  const notifyEmail = typeof body.notifyEmail==='string' ? body.notifyEmail.trim().toLowerCase() : null;
  if (notifyEmail===null || (notifyEmail && !emailPattern.test(notifyEmail))) return null;
  const whatsapp = typeof body.whatsapp==='string' ? body.whatsapp.replace(/[^\d]/g,'') : null;
  if (whatsapp===null || (whatsapp && (whatsapp.length<8 || whatsapp.length>15))) return null;
  const shipping = body.shipping;
  if (!Array.isArray(shipping) || !shipping.length || shipping.length>8) return null;
  const ids = new Set();
  for (const option of shipping) {
    if (!/^[a-z0-9-]{2,30}$/.test(option?.id ?? '') || ids.has(option.id) || !cleanText(option.label,3,120) ||
        !(option.price===null || isWhole(option.price,0,1000000)) || typeof option.address!=='boolean') return null;
    ids.add(option.id);
  }
  return {bank,reservationHours:body.reservationHours,notifyEmail,whatsapp,
    shipping:shipping.map(option=>({id:option.id,label:cleanText(option.label,3,120),price:option.price,address:option.address})),
    version:body.version};
}

async function adminOrders(request,env,url,now=Date.now()) {
  const db = env.DB;
  const admin = await getAdmin(request,db);
  if (!admin) return json({message:'Inicia sesión para administrar los pedidos.'},401);
  if (request.method!=='GET' && request.headers.get('Origin')!==url.origin) return json({message:'Solicitud no autorizada.'},403);
  const path = url.pathname;
  if (path==='/api/admin/shop') {
    if (request.method==='GET') return json(await shopSettings(db));
    if (request.method!=='PUT') return json({message:'Solicitud no autorizada.'},403);
    const next = readSettings(await request.json().catch(()=>null));
    if (!next) return json({message:'Revisa los datos de la tienda: correo, WhatsApp, plazo de reserva y formas de entrega.'},400);
    const result = await db.prepare('UPDATE shop_settings SET bank=?,reservation_hours=?,notify_email=?,whatsapp=?,shipping=?,version=version+1 WHERE id=1 AND version=?')
      .bind(JSON.stringify(next.bank),next.reservationHours,next.notifyEmail,next.whatsapp,JSON.stringify(next.shipping),next.version).run();
    if (!result.meta.changes) return json({message:'Los datos cambiaron. Recarga y vuelve a intentar.'},409);
    return json(await shopSettings(db));
  }
  if (path==='/api/admin/emails') {
    if (request.method==='GET') {
      const {results} = await db.prepare('SELECT id,order_number,kind,recipient,subject,body,created_at,attempts,last_error FROM email_outbox WHERE sent_at IS NULL ORDER BY id LIMIT 100').all();
      return json({emails:results,automatic:Boolean(env.RESEND_API_KEY && env.MAIL_FROM)});
    }
    const body = await request.json().catch(()=>null);
    if (request.method!=='PUT' || !isWhole(body?.id,1,Number.MAX_SAFE_INTEGER)) return json({message:'Correo no válido.'},400);
    const result = await db.prepare('UPDATE email_outbox SET sent_at=? WHERE id=? AND sent_at IS NULL').bind(now,body.id).run();
    return result.meta.changes ? json({id:body.id}) : json({message:'Ese correo ya estaba marcado como enviado.'},409);
  }
  await releaseExpiredOrders(env,url.origin,now);
  if (request.method==='GET') {
    const status = url.searchParams.get('status');
    const {results} = status && orderStatusLabels[status]
      ? await db.prepare('SELECT * FROM orders WHERE status=? ORDER BY created_at DESC LIMIT 200').bind(status).all()
      : await db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200').all();
    const orders = [];
    for (const order of results) {
      orders.push({...order,customer:JSON.parse(order.customer),delivery:JSON.parse(order.delivery),statusLabel:orderStatusLabels[order.status],items:await orderItems(db,order.number)});
    }
    return json({orders,labels:orderStatusLabels});
  }
  if (request.method!=='PUT') return json({message:'Solicitud no autorizada.'},403);
  const body = await request.json().catch(()=>null);
  const transition = orderTransitions[body?.action];
  const order = typeof body?.number==='string' ? await db.prepare('SELECT * FROM orders WHERE number=?').bind(body.number).first() : null;
  if (!transition || !order || !isWhole(body?.version,1,Number.MAX_SAFE_INTEGER)) return json({message:'Pedido o acción no válida.'},400);
  if (body.version!==order.version) return json({message:'El pedido cambió. Recarga y vuelve a intentar.'},409);
  if (!transition.from.includes(order.status)) {
    return json({message:`Un pedido en estado «${orderStatusLabels[order.status]}» no admite esa acción.`},409);
  }
  const tracking = body.action==='ship' ? cleanText(body.tracking,3,160) : order.tracking;
  if (tracking===null) return json({message:'Escribe la empresa de despacho y el número de seguimiento.'},400);
  const items = await orderItems(db,order.number);
  const settings = await shopSettings(db);
  const next = {...order,status:transition.to,tracking,version:order.version+1};
  const statements = [
    db.prepare('UPDATE orders SET status=?,tracking=?,version=version+1 WHERE number=? AND version=?').bind(next.status,tracking,order.number,order.version)
  ];
  if (order.status==='expired' && !order.stock_held) {
    statements.push(...holdStock(db,order.number,items,`Pago tardío confirmado ${order.number}`),
      db.prepare('UPDATE orders SET stock_held=1 WHERE number=?').bind(order.number));
  }
  if (next.status==='cancelled') statements.push(...releaseStock(db,order.number,items,`Pedido cancelado ${order.number}`));
  const note = cleanText(body.note ?? '',0,200) ?? '';
  statements.push(db.prepare('INSERT INTO order_events(order_number,status,actor,note,at) VALUES (?,?,?,?,?)').bind(order.number,next.status,admin.username,note,now));
  if (transition.email) statements.push(...queueEmail(db,transition.email,next,items,settings,url.origin,now));
  try {
    const [result] = await db.batch(statements);
    if (result.meta.changes!==1) return json({message:'El pedido cambió. Recarga y vuelve a intentar.'},409);
  } catch (error) {
    if (order.status==='expired') return json({message:'Ya no queda stock para este pedido vencido. Ajusta el inventario antes de confirmar el pago.'},409);
    throw error;
  }
  return json({number:order.number,status:next.status,statusLabel:orderStatusLabels[next.status],version:next.version});
}

// Envía los correos en cola si hay un servicio configurado (Resend). Sin configuración, quedan para enviarse a mano desde el panel.
async function deliverOutbox(env,now=Date.now(),send=fetch) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return {sent:0,skipped:true};
  const {results} = await env.DB.prepare('SELECT * FROM email_outbox WHERE sent_at IS NULL AND attempts<5 ORDER BY id LIMIT 20').all();
  let sent = 0;
  for (const email of results) {
    let error = '';
    try {
      const response = await send('https://api.resend.com/emails',{
        method:'POST', headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
        body:JSON.stringify({from:env.MAIL_FROM,to:[email.recipient],subject:email.subject,text:email.body})
      });
      if (!response.ok) error = `HTTP ${response.status}`;
    } catch (failure) {
      error = String(failure?.message || failure).slice(0,200);
    }
    if (error) await env.DB.prepare('UPDATE email_outbox SET attempts=attempts+1,last_error=? WHERE id=?').bind(error,email.id).run();
    else {
      await env.DB.prepare('UPDATE email_outbox SET attempts=attempts+1,sent_at=? WHERE id=?').bind(now,email.id).run();
      sent++;
    }
  }
  return {sent,skipped:false};
}
