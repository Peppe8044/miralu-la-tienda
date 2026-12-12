const chileClock = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function chileTime(value) {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const local = Date.parse(value+'Z');
  if (!Number.isFinite(local)) return null;
  const candidates = [3,4].map(offset=>local+offset*3600000)
    .filter(time=>chileClock.format(time).replace(' ','T')===value);
  return candidates.length===1 ? candidates[0] : null;
}
function publicationTime(body) {
  if (body.publication==='now') return 0;
  if (body.publication==='draft') return -1;
  const when = chileTime(body.publishDate);
  return body.publication==='scheduled' && when>Date.now() ? when : null;
}
async function scheduleAdmin(request,env,url) {
  if (request.method!=='PUT' || request.headers.get('Origin')!==url.origin) return json({message:'Solicitud no autorizada.'},403);
  if (!await getAdmin(request,env.DB)) return json({message:'Inicia sesión para programar.'},401);
  const body = await request.json().catch(()=>null);
  if (!body || typeof body!=='object') return json({message:'Solicitud inválida.'},400);
  if (url.pathname.endsWith('/publication')) {
    const when = publicationTime(body);
    if (when===null || typeof body.sku!=='string') return json({message:'Selecciona un estado y una fecha futura válida en hora de Santiago.'},400);
    const result = await env.DB.prepare('UPDATE catalog_products SET publish_at=? WHERE sku=?').bind(when,body.sku).run();
    return result.meta.changes ? json({}) : json({message:'Producto no encontrado.'},404);
  }
  const skus = Array.isArray(body.skus) ? body.skus : [];
  const products = new Set((await catalogProducts(env.DB,true)).map(product=>product.id));
  if (!skus.length || new Set(skus).size!==skus.length || skus.some(sku=>!products.has(sku))) {
    return json({message:'Selecciona productos válidos.'},400);
  }
  const selected = JSON.stringify(skus);
  if (body.cancel===true) {
    await env.DB.prepare('DELETE FROM catalog_promotions WHERE sku IN (SELECT value FROM json_each(?))').bind(selected).run();
    return json({});
  }
  const start = chileTime(body.startsAt);
  const end = chileTime(body.endsAt);
  if (!start || !end || start<=Date.now() || end<=start || !isWhole(body.discount,1,99)) {
    return json({message:'Ingresa un descuento válido, un inicio futuro y un término posterior en hora de Santiago.'},400);
  }
  await env.DB.prepare(`INSERT INTO catalog_promotions(sku,discount,starts_at,ends_at)
    SELECT value,?,?,? FROM json_each(?) WHERE 1
    ON CONFLICT(sku) DO UPDATE SET discount=excluded.discount,starts_at=excluded.starts_at,ends_at=excluded.ends_at`)
    .bind(body.discount,start,end,selected).run();
  return json({});
}
