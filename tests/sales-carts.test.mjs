import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {loadWorker, createEnv, call, adminSession, origin} from './worker-harness.mjs';

let worker;
before(async () => { worker = await loadWorker(); });

// Datos ficticios: ninguna cuenta real.
const bank = {bank: 'Banco de Prueba', accountType: 'Cuenta vista', accountNumber: '000-000-000', holder: 'Tienda de Prueba', rut: '11.111.111-1', email: ''};
const buyer = {name: 'Ana Pérez', email: 'ana@example.test', phone: '+56 9 0000 0000'};
const hour = 3600000;
let visitor = 0;

async function readyShop() {
  const env = createEnv({MIRALU_PASSWORD_PEPPER: 'pimienta-de-prueba'});
  const headers = adminSession(env);
  const current = await (await call(worker, env, '/api/admin/shop', {headers})).json();
  const saved = await call(worker, env, '/api/admin/shop', {method: 'PUT', headers, body: {bank, reservationHours: 24, notifyEmail: '', whatsapp: '', shipping: current.shipping, version: current.version}});
  assert.equal(saved.status, 200);
  return {env, headers};
}

async function buy(env, items, {cookie, customer = buyer} = {}) {
  const response = await call(worker, env, '/api/orders', {method: 'POST', headers: {'CF-Connecting-IP': `198.51.100.${++visitor}`, ...(cookie ? {Cookie: cookie, Origin: origin} : {})}, body: {items, delivery: 'retiro', customer}});
  assert.equal(response.status, 201);
  return response.json();
}

async function act(env, headers, number, ...actions) {
  let version = 1;
  for (const action of actions) {
    const response = await call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number, action, version: version++, tracking: 'Prueba 123'}});
    assert.equal(response.status, 200);
  }
}

const paidDaysAgo = (env, number, days) => env.DB.raw.prepare("UPDATE order_events SET at=? WHERE order_number=? AND status='paid'").run(Date.now() - days * 24 * hour, number);
const report = async (env, headers, days = 30) => (await call(worker, env, `/api/admin/reports?days=${days}`, {headers})).json();

async function register(env, email, followUp, phone = '9 1234 5678') {
  const response = await call(worker, env, '/api/account/register', {method: 'POST', headers: {Origin: origin, 'CF-Connecting-IP': `203.0.113.${++visitor}`}, body: {name: 'Berta Soto', email, phone, password: 'clave-de-prueba', ...(followUp === undefined ? {} : {followUp})}});
  assert.equal(response.status, 201);
  return {cookie: response.headers.get('Set-Cookie').split(';')[0], customer: (await response.json()).customer};
}

const saveCart = (env, cookie, items) => call(worker, env, '/api/account/cart', {method: 'PUT', headers: {Cookie: cookie, Origin: origin}, body: {items}});
const age = (env, hours) => env.DB.raw.prepare('UPDATE saved_carts SET updated_at=?').run(Date.now() - hours * hour);
const carts = async (env, headers, hours = 24) => (await (await call(worker, env, `/api/admin/carts?hours=${hours}`, {headers})).json()).carts;
const storedCarts = env => env.DB.raw.prepare('SELECT COUNT(*) AS n FROM saved_carts').get().n;

test('las ventas y los carritos solo los ve quien entró al panel', async () => {
  const env = createEnv();
  for (const path of ['/api/admin/reports', '/api/admin/reports?format=csv', '/api/admin/carts']) {
    const response = await call(worker, env, path);
    assert.equal(response.status, 401, path);
  }
});

test('el resumen cuenta solo pagos confirmados y calza con la suma de los pedidos', async () => {
  const {env, headers} = await readyShop();
  const first = await buy(env, [{sku: 'sol', quantity: 2}]);
  const second = await buy(env, [{sku: 'sol', quantity: 1}, {sku: 'luna', quantity: 1}]);
  const cancelled = await buy(env, [{sku: 'marea', quantity: 1}]);
  const waiting = await buy(env, [{sku: 'alba', quantity: 1}]);
  await act(env, headers, first.number, 'confirm_payment');
  await act(env, headers, second.number, 'confirm_payment', 'ship', 'deliver');
  await act(env, headers, cancelled.number, 'confirm_payment', 'cancel');
  const data = await report(env, headers);
  assert.deepEqual(data.sales, {total: 11990 * 3 + 14990, orders: 2, average: Math.round((11990 * 3 + 14990) / 2), units: 4});
  assert.deepEqual(data.pending, {orders: 1, total: waiting.total});
  assert.equal(data.cancelled, 1);
  assert.equal(data.daily.length, 30);
  assert.equal(data.daily.reduce((sum, day) => sum + day.total, 0), data.sales.total);
  assert.equal(data.daily.at(-1).orders, 2);
  assert.deepEqual(data.products, [{sku: 'sol', name: 'Aros Sol', units: 3, total: 11990 * 3}, {sku: 'luna', name: 'Collar Luna', units: 1, total: 14990}]);
});

test('el período cambia los números y se compara con el período anterior', async () => {
  const {env, headers} = await readyShop();
  const recent = await buy(env, [{sku: 'luna', quantity: 1}]);
  const older = await buy(env, [{sku: 'sol', quantity: 1}]);
  for (const order of [recent, older]) await act(env, headers, order.number, 'confirm_payment');
  paidDaysAgo(env, older.number, 10);
  const week = await report(env, headers, 7);
  assert.equal(week.sales.total, 14990);
  assert.deepEqual(week.previous, {total: 11990, orders: 1});
  assert.equal((await report(env, headers, 30)).sales.total, 14990 + 11990);
  assert.equal((await call(worker, env, '/api/admin/reports?days=3650', {headers})).status, 400);
});

test('la descarga para Excel trae los pedidos y neutraliza textos que parecen fórmulas', async () => {
  const {env, headers} = await readyShop();
  const order = await buy(env, [{sku: 'luna', quantity: 1}], {customer: {...buyer, name: '=SUMA(A1)'}});
  const response = await call(worker, env, '/api/admin/reports?days=7&format=csv', {headers});
  assert.match(response.headers.get('Content-Type'), /text\/csv/);
  const text = Buffer.from(await response.arrayBuffer()).toString('utf8');
  assert.equal(text.charCodeAt(0), 0xFEFF);
  assert.match(text, new RegExp(`"${order.number}"`));
  assert.ok(text.includes('"\'=SUMA(A1)"'));
  assert.ok(text.includes('"\'+56 9 0000 0000"'));
});

test('sin permiso de la clienta no se guarda su carrito', async () => {
  const {env, headers} = await readyShop();
  const {cookie, customer} = await register(env, 'berta@example.test');
  assert.equal(customer.followUp, false);
  assert.deepEqual(await (await saveCart(env, cookie, [{sku: 'luna', quantity: 1}])).json(), {saved: false});
  assert.equal(storedCarts(env), 0);
  assert.deepEqual(await carts(env, headers, 1), []);
  assert.equal((await call(worker, env, '/api/account/cart', {method: 'PUT', headers: {Origin: origin}, body: {items: []}})).status, 401);
});

test('un carrito aceptado aparece al pasar el plazo, con mensaje, y se puede marcar como contactado', async () => {
  const {env, headers} = await readyShop();
  const {cookie} = await register(env, 'berta@example.test', true);
  assert.equal((await saveCart(env, cookie, [{sku: 'luna', quantity: 2}, {sku: 'duo', quantity: 1}])).status, 200);
  assert.deepEqual(await carts(env, headers), []);
  age(env, 25);
  const [cart] = await carts(env, headers);
  assert.equal(cart.name, 'Berta Soto');
  assert.equal(cart.total, 2 * 14990);
  assert.deepEqual(cart.items.map(item => [item.sku, item.available]), [['duo', false], ['luna', true]]);
  assert.match(cart.message, /^Hola Berta, /);
  assert.match(cart.message, /- 2 × Collar Luna/);
  assert.doesNotMatch(cart.message, /Dúo/);
  // Volver a enviar el mismo carrito no reinicia la espera.
  await saveCart(env, cookie, [{sku: 'duo', quantity: 1}, {sku: 'luna', quantity: 2}]);
  assert.equal((await carts(env, headers)).length, 1);
  const mark = updatedAt => call(worker, env, '/api/admin/carts', {method: 'PUT', headers, body: {customerId: cart.customerId, updatedAt, contacted: true}});
  assert.equal((await mark(cart.updatedAt + 1)).status, 409);
  assert.equal((await mark(cart.updatedAt)).status, 200);
  const [contacted] = await carts(env, headers);
  assert.ok(contacted.contactedAt);
  assert.equal(contacted.contactedBy, 'duena');
  // Un carrito distinto vuelve a quedar por contactar.
  await saveCart(env, cookie, [{sku: 'luna', quantity: 1}]);
  age(env, 25);
  assert.equal((await carts(env, headers))[0].contactedAt, null);
});

test('comprar, vaciar el carrito o retirar el permiso lo saca de la lista', async () => {
  const {env} = await readyShop();
  const {cookie} = await register(env, 'berta@example.test', true);
  const items = [{sku: 'luna', quantity: 1}];
  await saveCart(env, cookie, items);
  assert.equal(storedCarts(env), 1);
  await buy(env, items, {cookie});
  assert.equal(storedCarts(env), 0);
  await saveCart(env, cookie, items);
  await saveCart(env, cookie, []);
  assert.equal(storedCarts(env), 0);
  await saveCart(env, cookie, items);
  const profile = {name: 'Berta Soto', phone: '9 1234 5678'};
  const update = body => call(worker, env, '/api/account', {method: 'PUT', headers: {Cookie: cookie, Origin: origin}, body});
  assert.equal((await (await update(profile)).json()).customer.followUp, true);
  assert.equal(storedCarts(env), 1);
  assert.equal((await (await update({...profile, followUp: false})).json()).customer.followUp, false);
  assert.equal(storedCarts(env), 0);
});

test('un carrito inválido se rechaza y los de más de 90 días se borran', async () => {
  const {env, headers} = await readyShop();
  const {cookie} = await register(env, 'berta@example.test', true);
  for (const items of [null, [{sku: 'no-existe', quantity: 1}], [{sku: 'luna', quantity: 0}], [{sku: 'luna', quantity: 1}, {sku: 'luna', quantity: 1}]]) {
    assert.equal((await saveCart(env, cookie, items)).status, 400);
  }
  await saveCart(env, cookie, [{sku: 'luna', quantity: 1}]);
  age(env, 91 * 24);
  assert.deepEqual(await carts(env, headers), []);
  assert.equal(storedCarts(env), 0);
});
