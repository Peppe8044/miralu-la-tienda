const sessionCookie = '__Host-miralu-admin';
const sessionSeconds = 3600 * 8;
const encoder = new TextEncoder();
const toHex = bytes => Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
const digest = async text => toHex(await crypto.subtle.digest('SHA-256',encoder.encode(text)));

async function passwordHash(password,salt,pepper) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const secret = await crypto.subtle.sign('HMAC',key,encoder.encode(password));
  const material = await crypto.subtle.importKey('raw',secret,'PBKDF2',false,['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({
    name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'
  },material,256));
}

function equivalent(a,b) {
  let mismatch = a.length ^ b.length;
  for (let i=0;i<a.length;i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

function isOwner(request, env) {
  const email = request.headers.get('oai-authenticated-user-email')?.toLowerCase().trim();
  return Boolean(request.headers.get('oai-authenticated-user-id') && email &&
    email === env.MIRALU_ADMIN_EMAIL?.toLowerCase().trim());
}

async function getAdmin(request,db) {
  const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-miralu-admin=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!cookie) return null;
  return db.prepare('SELECT username FROM inventory_admin WHERE id=1 AND EXISTS (SELECT 1 FROM inventory_sessions WHERE token_hash=? AND expires_at>?)')
    .bind(await digest(cookie),Math.floor(Date.now()/1000)).first();
}

function cookieValue(token,seconds) {
  return `${sessionCookie}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${seconds}`;
}

async function adminAuth(request, env, url) {
  const path = url.pathname;
  const db = env.DB;
  if (path === '/api/admin/session' && request.method === 'GET') {
    const account = await db.prepare('SELECT username FROM inventory_admin WHERE id=1').first();
    return json({admin:Boolean(await getAdmin(request,db)),setup:!account && isOwner(request,env),configured:Boolean(account)});
  }
  if (!['/api/admin/setup','/api/admin/login','/api/admin/logout'].includes(path)) return null;
  if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) {
    return json({message:'Solicitud no autorizada.'},403);
  }
  if (path.endsWith('/logout')) {
    const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-miralu-admin=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (token) await db.prepare('DELETE FROM inventory_sessions WHERE token_hash=?').bind(await digest(token)).run();
    return json({},200,{'Set-Cookie':cookieValue('',0)});
  }
  if (!env.MIRALU_PASSWORD_PEPPER) return json({message:'Acceso administrativo no disponible.'},503);
  const body = await request.json().catch(()=>null);
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || password.length < 15 || password.length > 128) {
    return json({message:path.endsWith('/setup') ? 'Usa un usuario de 3 a 40 caracteres y una clave de 15 a 128 caracteres.' : 'Usuario o contraseña incorrectos.'},400);
  }
  const now = Math.floor(Date.now()/1000);
  if (path.endsWith('/setup')) {
    if (!isOwner(request,env)) return json({message:'Verifica tu cuenta de propietaria o propietario.'},403);
    if (await db.prepare('SELECT id FROM inventory_admin WHERE id=1').first()) return json({message:'Ya existe una cuenta.'},409);
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await passwordHash(password,salt,env.MIRALU_PASSWORD_PEPPER);
    const result = await db.prepare('INSERT INTO inventory_admin VALUES (1,?,?,?) ON CONFLICT(id) DO NOTHING').bind(username,salt,hash).run();
    if (!result.meta.changes) return json({message:'Ya existe una cuenta.'},409);
  } else {
    const window = Math.floor(now/900);
    const ip = await digest((request.headers.get('CF-Connecting-IP') || 'unknown') + ':' + window);
    const buckets = await db.batch([
      db.prepare('DELETE FROM inventory_login_limits WHERE expires_at<=?').bind(now),
      ...[ip,'global:'+window].map(bucket=>db.prepare('INSERT INTO inventory_login_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(bucket,(window+1)*900))
    ]);
    if (buckets[1].results[0].attempts > 8 || buckets[2].results[0].attempts > 80) {
      return json({message:'Demasiados intentos. Vuelve a intentar en unos minutos.'},429);
    }
    const account = await db.prepare('SELECT username,salt,password_hash FROM inventory_admin WHERE id=1').first();
    const attempted = await passwordHash(password,account?.salt ?? 'no-configured-admin',env.MIRALU_PASSWORD_PEPPER);
    if (!account || !equivalent(account.password_hash,attempted) || username !== account.username) {
      return json({message:'Usuario o contraseña incorrectos.'},401);
    }
  }
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM inventory_sessions WHERE expires_at<=?').bind(now),
    db.prepare('INSERT INTO inventory_sessions VALUES (?,?)').bind(await digest(token),now+sessionSeconds)
  ]);
  return json({},200,{'Set-Cookie':cookieValue(token,sessionSeconds)});
}
