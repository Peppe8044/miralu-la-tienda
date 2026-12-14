import assets from './assets.js';
import {catalog} from './catalog.mjs';

const commonHeaders = {'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store'};
const json = (body, status = 200, headers = {}) => Response.json(body,{status,headers:{...commonHeaders,...headers}});

function checkout(items, products) {
  if (!Array.isArray(items) || items.length < 1 || items.length > products.length) {
    return json({message:'Agrega al menos un producto válido.'}, 400);
  }
  const lines = [];
  const seen = new Set();
  for (const item of items) {
    const product = products.find(product => product.id === item?.sku);
    const quantity = item?.quantity;
    if (!product || seen.has(product.id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return json({message:'El carrito contiene un producto o una cantidad inválida.'},400);
    }
    if (quantity > product.stock) {
      return json({message:`Solo quedan ${product.stock} unidades de ${product.name}.`,sku:product.id,stock:product.stock},409);
    }
    seen.add(product.id);
    lines.push({sku:product.id,name:product.name,quantity,unitPrice:product.price,basePrice:product.basePrice,discount:product.discount,lineTotal:quantity * product.price});
  }
  return json({currency:'CLP',items:lines,subtotal:lines.reduce((sum,line)=>sum+line.lineTotal,0),savings:lines.reduce((sum,line)=>sum+(line.basePrice-line.unitPrice)*line.quantity,0),paymentStatus:'not_configured'});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const publicPath = ['/api/catalog','/api/checkout','/api/shop','/api/orders','/api/orders/lookup'].includes(path);
    const accountPath = path==='/api/account' || path.startsWith('/api/account/');
    const pagesOrigin = 'https://peppe8044.github.io';
    const cors = publicPath && request.headers.get('Origin')===pagesOrigin;
    const withCors = response => {
      if (publicPath) response.headers.append('Vary','Origin');
      if (cors) response.headers.set('Access-Control-Allow-Origin',pagesOrigin);
      return response;
    };
    try {
      const media = path.match(photoPath);
      if (media) return await servePhoto(request,env,media[1]);
      if (path==='/api/admin/photos') return await adminPhoto(request,env,url);
      if (cors && request.method==='OPTIONS') {
        return withCors(new Response(null,{status:204,headers:{
          'Access-Control-Allow-Methods':['/api/catalog','/api/shop'].includes(path) ? 'GET, OPTIONS' : 'POST, OPTIONS',
          'Access-Control-Allow-Headers':'Content-Type'
        }}));
      }
      if (path === '/api/catalog' && request.method === 'GET') {
        await releaseExpiredOrders(env,url.origin);
        return withCors(json(await catalogProducts(env.DB)));
      }
      if (path === '/api/shop' && request.method === 'GET') return withCors(json(publicShop(await shopSettings(env.DB),env)));
      if (path === '/api/orders' && request.method === 'POST') {
        const response = await createOrder(request,env,url);
        if (response.status===201) await deliverOutbox(env).catch(()=>{});
        return withCors(response);
      }
      if (path === '/api/orders/lookup' && request.method === 'POST') return withCors(await lookupOrder(request,env,url));
      if (accountPath) return await customerAccount(request,env,url);
      if (path.startsWith('/api/admin/')) {
        const auth = await adminAuth(request,env,url);
        if (auth) return auth;
      }
      if (path === '/api/admin/publication' || path === '/api/admin/promotions') return await scheduleAdmin(request,env,url);
      if (path === '/api/admin/reports') return await adminReports(request,env,url);
      if (path === '/api/admin/carts') return await adminCarts(request,env,url);
      if (['/api/admin/orders','/api/admin/shop','/api/admin/emails'].includes(path)) {
        const response = await adminOrders(request,env,url);
        if (request.method==='PUT' && response.ok) await deliverOutbox(env).catch(()=>{});
        return response;
      }
      if (path === '/api/admin/catalog' || path === '/api/admin/catalog/discounts') return await adminCatalog(request,env,url);
      if (path === '/api/checkout' && request.method === 'POST') {
        const payload = await request.json().catch(()=>null);
        return withCors(checkout(payload?.items,await catalogProducts(env.DB)));
      }
      if (path === '/api/admin/inventory') {
        const admin = await getAdmin(request,env.DB);
        if (!admin) return json({message:'Inicia sesión para administrar el inventario.'},401);
        if (request.method === 'GET') {
          const history = await env.DB.prepare('SELECT * FROM inventory_movements ORDER BY id DESC LIMIT 100').all();
          return json({products:await catalogProducts(env.DB,true),history:history.results});
        }
        if (request.method !== 'PUT' || request.headers.get('Origin') !== url.origin) {
          return json({message:'Solicitud no autorizada.'},403);
        }
        const item = await request.json().catch(()=>null);
        const product = (await catalogProducts(env.DB,true)).find(product=>product.id===item?.sku);
        const reason = typeof item?.reason === 'string' ? item.reason.trim() : '';
        if (!product || !Number.isInteger(item.stock) || item.stock < 0 || item.stock > 9999 ||
            !Number.isInteger(item.threshold) || item.threshold < 0 || item.threshold > 9999 ||
            !Number.isInteger(item.version) || reason.length < 3 || reason.length > 160) {
          return json({message:'Revisa las cantidades y escribe el motivo del movimiento.'},400);
        }
        if (item.version !== product.version) return json({message:'El stock cambió. Vuelve a aplicar tu ajuste.'},409);
        if (item.stock === product.stock && item.threshold === product.threshold) {
          return json({message:'No hay un cambio para guardar.'},400);
        }
        const change = crypto.randomUUID();
        const update = item.version === 0
          ? env.DB.prepare('INSERT INTO inventory(sku,stock,low_stock,change_id) VALUES (?,?,?,?) ON CONFLICT(sku) DO NOTHING').bind(item.sku,item.stock,item.threshold,change)
          : env.DB.prepare('UPDATE inventory SET stock=?,low_stock=?,change_id=?,version=version+1 WHERE sku=? AND version=?').bind(item.stock,item.threshold,change,item.sku,item.version);
        const log = env.DB.prepare('INSERT INTO inventory_movements(sku,old_stock,new_stock,old_threshold,new_threshold,reason,actor) SELECT sku,?,stock,?,low_stock,?,? FROM inventory WHERE sku=? AND change_id=?')
          .bind(product.stock,product.threshold,reason,admin.username,item.sku,change);
        const [result] = await env.DB.batch([update,log]);
        if (result.meta.changes !== 1) return json({message:'El stock cambió. Vuelve a aplicar tu ajuste.'},409);
        return json({sku:item.sku,stock:item.stock,threshold:item.threshold,version:item.version+1});
      }
      const assetPath = path === '/' ? '/index.html' : path === '/admin' ? '/admin.html' : path;
      const asset = Object.hasOwn(assets,assetPath) && assets[assetPath];
      if (asset && ['GET','HEAD'].includes(request.method)) {
        const [type,data] = asset;
        return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(data),char=>char.charCodeAt(0)),{headers:{...commonHeaders,'Content-Type':type}});
      }
      return json({message:'Página no encontrada.'},404);
    } catch {
      return withCors(json({message:'El servicio no está disponible en este momento.'},503));
    }
  },
  // Cloudflare Workers puede llamarlo con un Cron Trigger. Si la plataforma no lo usa, las reservas vencidas
  // se liberan igual en la siguiente visita al catálogo, al panel o a un pedido.
  async scheduled(event, env) {
    await releaseExpiredOrders(env,env.SHOP_ORIGIN || 'https://miralu-la-tienda.goldkey4.chatgpt.site');
    await deliverOutbox(env);
    await forgetOldCarts(env.DB);
  }
};
