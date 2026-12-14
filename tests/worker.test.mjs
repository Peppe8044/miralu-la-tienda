import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {loadWorker, createEnv, call, adminSession, origin} from './worker-harness.mjs';

let worker;
before(async () => { worker = await loadWorker(); });

test('el catálogo público entrega las seis piezas de muestra con precio y stock', async () => {
  const env = createEnv();
  const response = await call(worker, env, '/api/catalog');
  assert.equal(response.status, 200);
  const products = await response.json();
  assert.deepEqual(products.map(product => product.id), ['luna', 'alba', 'sol', 'oliva', 'duo', 'marea']);
  assert.ok(products.every(product => product.sample === true && product.price === product.basePrice));
  assert.equal(products.find(product => product.id === 'duo').stock, 0);
});

test('la cotización rechaza carritos vacíos, repetidos o con cantidades inválidas', async () => {
  const env = createEnv();
  for (const items of [[], [{sku: 'luna', quantity: 1}, {sku: 'luna', quantity: 1}], [{sku: 'luna', quantity: 0}], [{sku: 'nada', quantity: 1}]]) {
    const response = await call(worker, env, '/api/checkout', {method: 'POST', body: {items}});
    assert.equal(response.status, 400, JSON.stringify(items));
  }
});

test('la cotización avisa cuando no queda stock suficiente', async () => {
  const env = createEnv();
  const response = await call(worker, env, '/api/checkout', {method: 'POST', body: {items: [{sku: 'duo', quantity: 1}]}});
  assert.equal(response.status, 409);
  assert.equal((await response.json()).stock, 0);
});

test('la cotización suma el subtotal y deja el pago sin configurar', async () => {
  const env = createEnv();
  const response = await call(worker, env, '/api/checkout', {method: 'POST', body: {items: [{sku: 'luna', quantity: 2}, {sku: 'marea', quantity: 1}]}});
  assert.equal(response.status, 200);
  const quote = await response.json();
  assert.equal(quote.subtotal, 2 * 14990 + 10990);
  assert.equal(quote.savings, 0);
  assert.equal(quote.paymentStatus, 'not_configured');
});

test('una rebaja aplicada desde administración cambia el precio público y la cotización', async () => {
  const env = createEnv();
  const headers = adminSession(env);
  const update = await call(worker, env, '/api/admin/catalog/discounts', {method: 'PUT', headers, body: {discount: 20, items: [{sku: 'luna', version: 0}]}});
  assert.equal(update.status, 200);
  const luna = (await (await call(worker, env, '/api/catalog')).json()).find(product => product.id === 'luna');
  assert.equal(luna.discount, 20);
  assert.equal(luna.price, Math.round(14990 * 0.8));
  const quote = await (await call(worker, env, '/api/checkout', {method: 'POST', body: {items: [{sku: 'luna', quantity: 1}]}})).json();
  assert.equal(quote.savings, 14990 - luna.price);
  const stale = await call(worker, env, '/api/admin/catalog/discounts', {method: 'PUT', headers, body: {discount: 30, items: [{sku: 'luna', version: 0}]}});
  assert.equal(stale.status, 409);
});

test('la administración exige sesión y el mismo origen', async () => {
  const env = createEnv();
  const noSession = await call(worker, env, '/api/admin/inventory');
  assert.equal(noSession.status, 401);
  const headers = adminSession(env);
  const foreign = await call(worker, env, '/api/admin/inventory', {method: 'PUT', headers: {...headers, Origin: 'https://otro.example'}, body: {}});
  assert.equal(foreign.status, 403);
  const listing = await call(worker, env, '/api/admin/inventory', {headers});
  assert.equal(listing.status, 200);
});

test('el ajuste de stock queda registrado y detecta cambios simultáneos', async () => {
  const env = createEnv();
  const headers = adminSession(env);
  const body = {sku: 'oliva', stock: 7, threshold: 2, version: 0, reason: 'Llegó reposición'};
  const first = await call(worker, env, '/api/admin/inventory', {method: 'PUT', headers, body});
  assert.equal(first.status, 200);
  const again = await call(worker, env, '/api/admin/inventory', {method: 'PUT', headers, body});
  assert.equal(again.status, 409);
  const {history} = await (await call(worker, env, '/api/admin/inventory', {headers})).json();
  assert.equal(history[0].reason, 'Llegó reposición');
  assert.equal(history[0].new_stock, 7);
});

test('un producto programado no aparece hasta su fecha y uno publicado sí', async () => {
  const env = createEnv();
  const headers = adminSession(env);
  const base = {category: 'Pulseras', basePrice: 9990, discount: 0, stock: 4, threshold: 1, name: 'Pulsera Prueba', description: '', material: '', measurements: '', photos: []};
  const now = await call(worker, env, '/api/admin/catalog', {method: 'POST', headers, body: {...base, sku: 'prueba-hoy', publication: 'now'}});
  assert.equal(now.status, 201);
  const later = await call(worker, env, '/api/admin/catalog', {method: 'POST', headers, body: {...base, sku: 'prueba-luego', publication: 'scheduled', publishDate: '2099-01-01T10:00'}});
  assert.equal(later.status, 201);
  const ids = (await (await call(worker, env, '/api/catalog')).json()).map(product => product.id);
  assert.ok(ids.includes('prueba-hoy'));
  assert.ok(!ids.includes('prueba-luego'));
});

test('crear la cuenta de administración requiere ser la dueña verificada', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba', MIRALU_ADMIN_EMAIL: 'duena@example.test'});
  const body = {username: 'duena', password: 'una-clave-bien-larga'};
  const stranger = await call(worker, env, '/api/admin/setup', {method: 'POST', headers: {Origin: origin}, body});
  assert.equal(stranger.status, 403);
  const owner = await call(worker, env, '/api/admin/setup', {method: 'POST', body, headers: {Origin: origin, 'oai-authenticated-user-id': 'u1', 'oai-authenticated-user-email': 'Duena@example.test'}});
  assert.equal(owner.status, 200);
  assert.match(owner.headers.get('Set-Cookie'), /^__Host-miralu-admin=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Strict/);
});

test('el inicio de sesión se bloquea tras ocho intentos fallidos', async () => {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba'});
  const attempt = () => call(worker, env, '/api/admin/login', {method: 'POST', headers: {Origin: origin, 'CF-Connecting-IP': '203.0.113.9'}, body: {username: 'duena', password: 'clave-equivocada-123'}});
  for (let i = 0; i < 8; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});

test('solo la página de GitHub Pages recibe permiso de origen cruzado', async () => {
  const env = createEnv();
  const pages = await call(worker, env, '/api/catalog', {headers: {Origin: 'https://peppe8044.github.io'}});
  assert.equal(pages.headers.get('Access-Control-Allow-Origin'), 'https://peppe8044.github.io');
  const other = await call(worker, env, '/api/catalog', {headers: {Origin: 'https://otro.example'}});
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
});

test('la tienda y el panel se sirven como páginas y lo desconocido responde 404', async () => {
  const env = createEnv();
  const home = await call(worker, env, '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('Content-Type'), /text\/html/);
  assert.match(await home.text(), /Miralú/);
  assert.equal((await call(worker, env, '/admin')).status, 200);
  assert.equal((await call(worker, env, '/no-existe')).status, 404);
});
