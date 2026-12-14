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

// En Cloudflare no existe la cabecera de ChatGPT: la dueña usa un código secreto
// (MIRALU_SETUP_CODE, 24 caracteres o más) para crear o restablecer el acceso.
const setupCodeMode = env => typeof env.MIRALU_SETUP_CODE==='string' && env.MIRALU_SETUP_CODE.length>=24;
async function setupCodeMatches(code, env) {
  if (!setupCodeMode(env) || typeof code!=='string' || code.length>256) return false;
  return equivalent(await digest(code), await digest(env.MIRALU_SETUP_CODE));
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
    const owner = isOwner(request,env) || setupCodeMode(env);
    return json({admin:Boolean(await getAdmin(request,db)),setup:!account && owner,configured:Boolean(account),recover:Boolean(account) && owner,setupCode:setupCodeMode(env)});
  }
  if (!['/api/admin/setup','/api/admin/login','/api/admin/logout','/api/admin/recover'].includes(path)) return null;
  if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) {
    return json({message:'Solicitud no autorizada.'},403);
  }
  if (path.endsWith('/logout')) {
    const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-miralu-admin=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (token) await db.prepare('DELETE FROM inventory_sessions WHERE token_hash=?').bind(await digest(token)).run();
    return json({},200,{'Set-Cookie':cookieValue('',0)});
  }
  const setup = path.endsWith('/setup');
  const recovery = path.endsWith('/recover');
  if (!env.MIRALU_PASSWORD_PEPPER) return json({message:'Acceso administrativo no disponible.'},503);
  const body = await request.json().catch(()=>null);
  if ((setup || recovery) && !isOwner(request,env) && !(await setupCodeMatches(body?.setupCode,env))) {
    return json({message:setupCodeMode(env) ? 'El código de configuración no es correcto.' : 'Verifica tu cuenta propietaria con ChatGPT.'},403);
  }
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || password.length < 15 || password.length > 128) {
    return json({message:setup || recovery ? 'Usa un usuario de 3 a 40 caracteres y una clave de 15 a 128 caracteres.' : 'Usuario o contraseña incorrectos.'},400);
  }
  const now = Math.floor(Date.now()/1000);
  let verifiedHash;
  if (setup || recovery) {
    if (setup && await db.prepare('SELECT id FROM inventory_admin WHERE id=1').first()) {
      return json({message:'Ya existe una cuenta.'},409);
    }
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    verifiedHash = await passwordHash(password,salt,env.MIRALU_PASSWORD_PEPPER);
    if (recovery) {
      const [updated] = await db.batch([
        db.prepare('UPDATE inventory_admin SET username=?,salt=?,password_hash=? WHERE id=1').bind(username,salt,verifiedHash),
        db.prepare('DELETE FROM inventory_sessions WHERE EXISTS (SELECT 1 FROM inventory_admin WHERE id=1 AND password_hash=?)').bind(verifiedHash),
        db.prepare('DELETE FROM inventory_login_limits WHERE EXISTS (SELECT 1 FROM inventory_admin WHERE id=1 AND password_hash=?)').bind(verifiedHash)
      ]);
      if (!updated.meta.changes) return json({message:'Primero crea una cuenta de administración.'},409);
      return json({},200,{'Set-Cookie':cookieValue('',0)});
    }
    const result = await db.prepare('INSERT INTO inventory_admin VALUES (1,?,?,?) ON CONFLICT(id) DO NOTHING').bind(username,salt,verifiedHash).run();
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
    verifiedHash = account.password_hash;
  }
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const [,created] = await db.batch([
    db.prepare('DELETE FROM inventory_sessions WHERE expires_at<=?').bind(now),
    db.prepare('INSERT INTO inventory_sessions(token_hash,expires_at) SELECT ?,? FROM inventory_admin WHERE id=1 AND password_hash=?')
      .bind(await digest(token),now+sessionSeconds,verifiedHash)
  ]);
  if (!created.meta.changes) return json({message:'Las credenciales cambiaron. Inicia sesión de nuevo.'},409);
  return json({},200,{'Set-Cookie':cookieValue(token,sessionSeconds)});
}
