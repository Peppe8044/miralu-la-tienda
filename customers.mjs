// Cuentas de clientas. Comparte el hash de contraseñas (pimienta + PBKDF2) y el límite de intentos del panel.
const customerCookie = '__Host-miralu-cliente';
const customerSeconds = 3600 * 24 * 30;

function customerCookieValue(token,seconds) {
  return `${customerCookie}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${seconds}`;
}

async function currentCustomer(request,db) {
  const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-miralu-cliente=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return null;
  return db.prepare('SELECT c.id,c.email,c.name,c.phone,c.region,c.commune,c.address,c.follow_up_at FROM customer_sessions s JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=? AND s.expires_at>?')
    .bind(await digest(token),Math.floor(Date.now()/1000)).first();
}

function publicCustomer(row) {
  return {name:row.name,email:row.email,phone:row.phone,region:row.region,commune:row.commune,address:row.address,followUp:Boolean(row.follow_up_at)};
}

function readProfile(body) {
  const profile = {
    name:cleanText(body?.name,2,80), phone:cleanText(body?.phone,8,20),
    region:body?.region ? cleanText(body.region,2,60) : '', commune:body?.commune ? cleanText(body.commune,2,60) : '',
    address:body?.address ? cleanText(body.address,5,160) : ''
  };
  if (!profile.name || !profile.phone || !/^\+?[\d\s()-]{8,20}$/.test(profile.phone) || [profile.region,profile.commune,profile.address].includes(null)) return null;
  return profile;
}

async function customerLimited(request,db,kind) {
  const now = Math.floor(Date.now()/1000);
  const window = Math.floor(now/900);
  const ip = await digest(kind+':'+(request.headers.get('CF-Connecting-IP') || 'unknown')+':'+window);
  const buckets = await db.batch([
    db.prepare('DELETE FROM inventory_login_limits WHERE expires_at<=?').bind(now),
    ...[ip,kind+':global:'+window].map(bucket=>db.prepare('INSERT INTO inventory_login_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(bucket,(window+1)*900))
  ]);
  return buckets[1].results[0].attempts>10 || buckets[2].results[0].attempts>200;
}

async function startCustomerSession(db,customerId) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Math.floor(Date.now()/1000);
  await db.batch([
    db.prepare('DELETE FROM customer_sessions WHERE expires_at<=?').bind(now),
    db.prepare('INSERT INTO customer_sessions VALUES (?,?,?)').bind(await digest(token),customerId,now+customerSeconds)
  ]);
  return customerCookieValue(token,customerSeconds);
}

async function customerOrders(db,customerId) {
  const {results} = await db.prepare('SELECT number,status,total,created_at FROM orders WHERE customer_id=? ORDER BY created_at DESC LIMIT 50').bind(customerId).all();
  return results.map(order=>({number:order.number,status:order.status,statusLabel:orderStatusLabels[order.status],total:order.total,createdAt:order.created_at}));
}

async function customerAccount(request,env,url) {
  const path = url.pathname;
  const db = env.DB;
  if (path==='/api/account' && request.method==='GET') {
    const customer = await currentCustomer(request,db);
    return json(customer ? {customer:publicCustomer(customer),orders:await customerOrders(db,customer.id)} : {customer:null});
  }
  if (request.headers.get('Origin')!==url.origin || !['POST','PUT'].includes(request.method)) return json({message:'Solicitud no autorizada.'},403);
  if (path==='/api/account/logout' && request.method==='POST') {
    const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-miralu-cliente=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (token) await db.prepare('DELETE FROM customer_sessions WHERE token_hash=?').bind(await digest(token)).run();
    return json({},200,{'Set-Cookie':customerCookieValue('',0)});
  }
  if (path==='/api/account/cart' && request.method==='PUT') {
    const customer = await currentCustomer(request,db);
    return customer ? saveCart(request,db,customer) : json({message:'Inicia sesión para guardar tu carrito.'},401);
  }
  if (path==='/api/account' && request.method==='PUT') {
    const customer = await currentCustomer(request,db);
    if (!customer) return json({message:'Inicia sesión para ver tu cuenta.'},401);
    const body = await request.json().catch(()=>null);
    const profile = readProfile(body);
    if (!profile) return json({message:'Revisa tu nombre, teléfono y dirección.'},400);
    // Sin una respuesta explícita, el permiso de seguimiento queda como estaba.
    const followUp = typeof body.followUp==='boolean' ? body.followUp : Boolean(customer.follow_up_at);
    await db.batch([
      db.prepare('UPDATE customers SET name=?,phone=?,region=?,commune=?,address=?,follow_up_at=? WHERE id=?')
        .bind(profile.name,profile.phone,profile.region,profile.commune,profile.address,followUp ? customer.follow_up_at ?? Date.now() : null,customer.id),
      ...(followUp ? [] : [dropCart(db,customer.id)])
    ]);
    return json({customer:{...profile,email:customer.email,followUp}});
  }
  if (!['/api/account/register','/api/account/login'].includes(path) || request.method!=='POST') return json({message:'Página no encontrada.'},404);
  if (!env.MIRALU_PASSWORD_PEPPER) return json({message:'Las cuentas no están disponibles por ahora.'},503);
  const body = await request.json().catch(()=>null);
  const email = typeof body?.email==='string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password==='string' ? body.password : '';
  if (await customerLimited(request,db,path.endsWith('register') ? 'registro' : 'ingreso')) {
    return json({message:'Demasiados intentos. Vuelve a intentar en unos minutos.'},429);
  }
  if (path.endsWith('/register')) {
    const profile = readProfile(body);
    if (!emailPattern.test(email) || email.length>160 || password.length<10 || password.length>128) {
      return json({message:'Usa un correo válido y una contraseña de 10 a 128 caracteres.'},400);
    }
    if (!profile) return json({message:'Revisa tu nombre, teléfono y dirección.'},400);
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await passwordHash(password,salt,env.MIRALU_PASSWORD_PEPPER);
    const created = await db.prepare('INSERT INTO customers(email,name,phone,region,commune,address,salt,password_hash,created_at,follow_up_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id')
      .bind(email,profile.name,profile.phone,profile.region,profile.commune,profile.address,salt,hash,Date.now(),body.followUp===true ? Date.now() : null).first();
    if (!created) return json({message:'Ya existe una cuenta con ese correo. Inicia sesión.'},409);
    return json({customer:{...profile,email,followUp:body.followUp===true},orders:[]},201,{'Set-Cookie':await startCustomerSession(db,created.id)});
  }
  const account = email ? await db.prepare('SELECT * FROM customers WHERE email=?').bind(email).first() : null;
  const attempted = await passwordHash(password,account?.salt ?? 'sin-cuenta',env.MIRALU_PASSWORD_PEPPER);
  if (!account || !equivalent(account.password_hash,attempted)) return json({message:'Correo o contraseña incorrectos.'},401);
  return json({customer:publicCustomer(account),orders:await customerOrders(db,account.id)},200,{'Set-Cookie':await startCustomerSession(db,account.id)});
}
