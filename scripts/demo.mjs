// Muestra local de la tienda: el mismo código que se publicaría, con datos inventados y una base en memoria.
// Solo se ve en este computador (127.0.0.1), no envía nada y al cerrarla se borra todo.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {loadWorker, createEnv} from '../tests/worker-harness.mjs';

const port = Number(process.argv[2] ?? 4180);
const origin = `http://127.0.0.1:${port}`;
const access = {username:'demo',password:'clave-de-muestra-2026'};
const setupCode = randomBytes(18).toString('hex');
const worker = await loadWorker();
const env = createEnv({MIRALU_SETUP_CODE:setupCode,MIRALU_PASSWORD_PEPPER:randomBytes(24).toString('hex')});
const db = env.DB.raw;
const hour = 3600000;

async function send(path,method,body,cookie = '') {
  const response = await worker.fetch(new Request(origin+path,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:body && JSON.stringify(body)}),env);
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return {data:await response.json(),cookie:response.headers.get('Set-Cookie')?.split(';')[0]};
}

const {cookie:admin} = await send('/api/admin/setup','POST',{...access,setupCode});
const {data:shop} = await send('/api/admin/shop','GET',null,admin);
await send('/api/admin/shop','PUT',{...shop,bank:{bank:'Banco de Muestra',accountType:'Cuenta vista',accountNumber:'000000',holder:'Tienda de Muestra',rut:'11.111.111-1',email:'muestra@example.com'}},admin);
const {data:catalog} = await send('/api/catalog','GET');

// Pedidos inventados de las últimas semanas, siempre los mismos para poder comparar.
let seed = 7;
const pick = count => (seed = (seed*16807)%2147483647)%count;
const names = ['Clienta de Muestra Uno','Clienta de Muestra Dos','Clienta de Muestra Tres','Clienta de Muestra Cuatro'];
for (let index=0; index<34; index++) {
  const created = Date.now()-(index*38+pick(20)+30)*hour;
  const number = 'MIR-DEM'+String(index).padStart(3,'0').replace(/\d/g,digit=>'ABCDEFGHJK'[digit]);
  const status = index%11===5 ? 'cancelled' : index%9===4 ? 'expired' : index<3 ? 'paid' : index<5 ? 'shipped' : 'delivered';
  const chosen = [...new Set([catalog[pick(catalog.length)],catalog[pick(catalog.length)]])].slice(0,1+pick(2));
  const items = chosen.map(product=>({product,quantity:1+(pick(5)===0 ? 1 : 0)}));
  const total = items.reduce((sum,item)=>sum+item.product.price*item.quantity,0);
  const customer = {name:names[pick(names.length)],email:'muestra@example.com',phone:'+56 9 0000 0000',notes:''};
  db.prepare('INSERT INTO orders(number,status,stock_held,customer,delivery,subtotal,shipping,total,tracking,created_at,expires_at) VALUES (?,?,0,?,?,?,0,?,?,?,?)')
    .run(number,status,JSON.stringify(customer),JSON.stringify({id:'retiro',label:'Retiro coordinado con Miralú'}),total,total,['shipped','delivered'].includes(status) ? 'Muestra 000' : '',created,created+24*hour);
  for (const {product,quantity} of items) db.prepare('INSERT INTO order_items VALUES (?,?,?,?,?,?)').run(number,product.id,product.name,quantity,product.price,product.basePrice);
  const steps = {cancelled:['pending_payment','cancelled'],expired:['pending_payment','expired'],paid:['pending_payment','paid'],shipped:['pending_payment','paid','shipped'],delivered:['pending_payment','paid','shipped','delivered']}[status];
  steps.forEach((step,position)=>db.prepare('INSERT INTO order_events(order_number,status,actor,at) VALUES (?,?,?,?)').run(number,step,'muestra',created+position*4*hour));
}
await send('/api/orders','POST',{items:[{sku:'oliva',quantity:1}],delivery:'retiro',customer:{name:names[0],email:'muestra@example.com',phone:'+56 9 0000 0000'}});
for (const [index,[name,items]] of [['Clienta de Muestra Cinco',[{sku:'luna',quantity:1},{sku:'sol',quantity:1}]],['Clienta de Muestra Seis',[{sku:'marea',quantity:2}]]].entries()) {
  const email = `muestra${index+5}@example.com`;
  const {cookie} = await send('/api/account/register','POST',{name,email,phone:'9 0000 0000',password:'clave-de-muestra',followUp:true});
  await send('/api/account/cart','PUT',{items},cookie);
  db.prepare('UPDATE saved_carts SET updated_at=? WHERE customer_id=(SELECT id FROM customers WHERE email=?)').run(Date.now()-(30+index*50)*hour,email);
}

createServer(async (request,response)=>{
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name])=>name!=='connection'));
    const result = await worker.fetch(new Request(origin+request.url,{method:request.method,headers,body:chunks.length ? Buffer.concat(chunks) : undefined}),env);
    response.writeHead(result.status,{...Object.fromEntries([...result.headers].filter(([name])=>name!=='set-cookie')),'Set-Cookie':result.headers.getSetCookie()});
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    console.error(request.method,request.url,error.message);
    response.writeHead(500).end('Error de la muestra');
  }
}).on('error',error=>{
  console.error(error.code==='EADDRINUSE' ? `La muestra ya está abierta en otra ventana: ${origin}/` : error.message);
  process.exit(1);
}).listen(port,'127.0.0.1',()=>console.log(`
Muestra de Miralú, con datos inventados.

  Tienda:  ${origin}/
  Panel:   ${origin}/admin
  Usuario: ${access.username}
  Clave:   ${access.password}

Deja esta ventana abierta mientras la miras. Para terminar, ciérrala.`));
