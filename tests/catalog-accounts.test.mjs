// Categorías, tipo de material, cuentas de clientas y acceso con código de configuración (Cloudflare).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadWorker, createEnv, call, adminSession, origin, root} from './worker-harness.mjs';

const worker = await loadWorker();
const base = {basePrice: 12990, discount: 0, stock: 3, threshold: 1, description: '', material: '', measurements: '', photos: [], publication: 'now'};
const create = (env, headers, body) => call(worker, env, '/api/admin/catalog', {method: 'POST', headers, body: {...base, ...body}});

test('cada producto tiene un solo tipo de material y se puede cambiar en la ficha', async () => {
  const env = createEnv();
  const headers = adminSession(env);
  assert.equal((await create(env, headers, {sku: 'aros-corazon-plata', category: 'Aros', name: 'Aros Corazón de plata', materialType: 'Plata'})).status, 201);
  assert.equal((await create(env, headers, {sku: 'aros-corazon-oro', category: 'Aros', name: 'Aros Corazón de oro', materialType: 'Oro'})).status, 201);
  assert.equal((await create(env, headers, {sku: 'aros-raro', category: 'Aros', name: 'Aros', materialType: 'Cobre'})).status, 400);
  let catalog = await (await call(worker, env, '/api/catalog')).json();
  assert.equal(catalog.find(item => item.id === 'aros-corazon-plata').materialType, 'Plata');
  assert.equal(catalog.find(item => item.id === 'aros-corazon-oro').materialType, 'Oro');
  assert.equal(catalog.find(item => item.id === 'luna').materialType, 'Acero');
  const plata = catalog.find(item => item.id === 'aros-corazon-plata');
  const update = await call(worker, env, '/api/admin/catalog', {method: 'PUT', headers, body: {...base, sku: plata.id, version: plata.priceVersion, name: plata.name, materialType: 'Acero'}});
  assert.equal(update.status, 200);
  catalog = await (await call(worker, env, '/api/catalog')).json();
  assert.equal(catalog.find(item => item.id === 'aros-corazon-plata').materialType, 'Acero');
  assert.ok(catalog.every(item => !('variantOf' in item)));
});

test('se aceptan las categorías nuevas y se rechaza una desconocida', async () => {
  const env = createEnv();
  const headers = adminSession(env);
  for (const [sku, category] of [['lentes-retro', 'Lentes de sol'], ['cintillo', 'Otros'], ['anillo-gota', 'Anillos']]) {
    assert.equal((await create(env, headers, {sku, category, name: sku})).status, 201, category);
  }
  assert.equal((await create(env, headers, {sku: 'polera', category: 'Ropa', name: 'Polera'})).status, 400);
});

test('en Cloudflare la dueña crea y restablece el acceso con el código de configuración', async () => {
  const code = 'codigo-de-configuracion-de-prueba-123';
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba', MIRALU_SETUP_CODE: code});
  const session = await (await call(worker, env, '/api/admin/session')).json();
  assert.equal(session.setup, true);
  assert.equal(session.setupCode, true);
  const body = {username: 'duena', password: 'una-clave-bien-larga'};
  const headers = {Origin: origin};
  assert.equal((await call(worker, env, '/api/admin/setup', {method: 'POST', headers, body})).status, 403);
  assert.equal((await call(worker, env, '/api/admin/setup', {method: 'POST', headers, body: {...body, setupCode: 'otro-codigo-de-prueba-12345678'}})).status, 403);
  const ok = await call(worker, env, '/api/admin/setup', {method: 'POST', headers, body: {...body, setupCode: code}});
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('Set-Cookie'), /^__Host-miralu-admin=[a-f0-9]{64}/);
  const recover = await call(worker, env, '/api/admin/recover', {method: 'POST', headers, body: {username: 'duena2', password: 'otra-clave-bien-larga', setupCode: code}});
  assert.equal(recover.status, 200);
  const login = await call(worker, env, '/api/admin/login', {method: 'POST', headers, body: {username: 'duena2', password: 'otra-clave-bien-larga'}});
  assert.equal(login.status, 200);
});

test('un código corto no activa el acceso por código', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba', MIRALU_SETUP_CODE: 'corto'});
  const session = await (await call(worker, env, '/api/admin/session')).json();
  assert.equal(session.setup, false);
  const response = await call(worker, env, '/api/admin/setup', {method: 'POST', headers: {Origin: origin}, body: {username: 'duena', password: 'una-clave-bien-larga', setupCode: 'corto'}});
  assert.equal(response.status, 403);
});

const customerHeaders = {Origin: origin};
const cookieOf = response => response.headers.get('Set-Cookie').split(';')[0];
const register = (env, body = {}) => call(worker, env, '/api/account/register', {method: 'POST', headers: customerHeaders,
  body: {name: 'Ana Pérez', email: 'ana@example.test', phone: '+56 9 1234 5678', password: 'clave-segura-1', region: 'RM', commune: 'Ñuñoa', address: 'Calle Uno 123', ...body}});

test('una clienta se registra, inicia sesión, edita sus datos y cierra sesión', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba'});
  const created = await register(env);
  assert.equal(created.status, 201);
  assert.match(created.headers.get('Set-Cookie'), /^__Host-miralu-cliente=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await register(env)).status, 409);
  const me = await (await call(worker, env, '/api/account', {headers: {Cookie: cookieOf(created)}})).json();
  assert.equal(me.customer.commune, 'Ñuñoa');
  assert.equal('password_hash' in me.customer, false);
  assert.equal((await call(worker, env, '/api/account/login', {method: 'POST', headers: customerHeaders, body: {email: 'ana@example.test', password: 'otra-clave-123'}})).status, 401);
  const login = await call(worker, env, '/api/account/login', {method: 'POST', headers: customerHeaders, body: {email: 'ANA@example.test', password: 'clave-segura-1'}});
  assert.equal(login.status, 200);
  const cookie = cookieOf(login);
  const edit = await call(worker, env, '/api/account', {method: 'PUT', headers: {...customerHeaders, Cookie: cookie}, body: {name: 'Ana Pérez', phone: '+56 9 8765 4321', region: 'Valparaíso', commune: 'Viña del Mar', address: 'Calle Dos 456'}});
  assert.equal(edit.status, 200);
  assert.equal((await edit.json()).customer.commune, 'Viña del Mar');
  await call(worker, env, '/api/account/logout', {method: 'POST', headers: {...customerHeaders, Cookie: cookie}});
  assert.equal((await (await call(worker, env, '/api/account', {headers: {Cookie: cookie}})).json()).customer, null);
  assert.equal((await call(worker, env, '/api/account', {method: 'PUT', headers: {...customerHeaders, Cookie: cookie}, body: {name: 'X', phone: '1'}})).status, 401);
});

test('el registro valida los datos, exige el mismo origen y limita los intentos', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba'});
  assert.equal((await register(env, {password: 'corta'})).status, 400);
  assert.equal((await register(env, {email: 'sin-arroba'})).status, 400);
  assert.equal((await register(env, {phone: 'abc'})).status, 400);
  const foreign = await call(worker, env, '/api/account/register', {method: 'POST', headers: {Origin: 'https://otro.test'}, body: {}});
  assert.equal(foreign.status, 403);
  assert.equal((await register(createEnv())).status, 503);
  const attempt = () => call(worker, env, '/api/account/login', {method: 'POST', headers: {...customerHeaders, 'CF-Connecting-IP': '203.0.113.7'}, body: {email: 'nadie@example.test', password: 'x'}});
  for (let i = 0; i < 10; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test('los pedidos hechos con sesión aparecen en la cuenta y no en la de otra clienta', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba'});
  env.DB.raw.prepare("UPDATE shop_settings SET bank=? WHERE id=1").run(JSON.stringify({bank: 'Banco', accountType: 'Vista', accountNumber: '123', holder: 'Miralú', rut: '1-9', email: ''}));
  const ana = cookieOf(await register(env));
  const bea = cookieOf(await register(env, {email: 'bea@example.test'}));
  const order = await call(worker, env, '/api/orders', {method: 'POST', headers: {Cookie: ana, Origin: origin}, body: {
    items: [{sku: 'luna', quantity: 1}], delivery: 'retiro',
    customer: {name: 'Ana Pérez', email: 'ana@example.test', phone: '+56 9 1234 5678'}}});
  assert.equal(order.status, 201, await order.clone().text());
  const {number} = await order.json();
  const mine = await (await call(worker, env, '/api/account', {headers: {Cookie: ana}})).json();
  assert.deepEqual(mine.orders.map(item => item.number), [number]);
  const other = await (await call(worker, env, '/api/account', {headers: {Cookie: bea}})).json();
  assert.equal(other.orders.length, 0);
});

test('la tienda y el panel muestran las categorías, el material y la cuenta', () => {
  const index = readFileSync(join(root, 'dist/index.html'), 'utf8');
  const admin = readFileSync(join(root, 'dist/admin.html'), 'utf8');
  const shopCategories = readFileSync(join(root, 'dist/shop.js'), 'utf8').match(/const shopCategories = \[([^\]]*)\]/)[1];
  assert.ok(index.includes('id="filters"') && index.includes('href="/quienes-somos.html"'));
  for (const category of ['Aros', 'Collares', 'Anillos', 'Pulseras', 'Lentes de sol', 'Otros']) {
    assert.ok(shopCategories.includes(`'${category}'`), category);
    assert.ok(admin.includes(`<option>${category}</option>`), category);
  }
  assert.ok(admin.includes('name="materialType"') && admin.includes('name="setupCode"') && !admin.includes('variant'));
  const shop = readFileSync(join(root, 'dist/shop.js'), 'utf8');
  assert.ok(shop.includes("'Lentes de sol':") && shop.includes('data-material') && !shop.includes('variant'));
  assert.ok(index.includes('id="open-account"') && index.includes('/account.js'));
});
