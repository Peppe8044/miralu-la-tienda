import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {loadWorker, createEnv, call, adminSession} from './worker-harness.mjs';

let worker;
before(async () => { worker = await loadWorker(); });

// Datos ficticios: ninguna cuenta real.
const bank = {bank: 'Banco de Prueba', accountType: 'Cuenta vista', accountNumber: '000-000-000', holder: 'Tienda de Prueba', rut: '11.111.111-1', email: 'pagos@example.test'};
const buyer = {name: 'Ana Pérez', email: 'Ana@Example.test', phone: '+56 9 0000 0000', region: 'Valparaíso', commune: 'Viña del Mar', address: 'Calle Falsa 123'};

async function readyShop(overrides = {}) {
  const env = createEnv(overrides.env);
  const headers = adminSession(env);
  const current = await (await call(worker, env, '/api/admin/shop', {headers})).json();
  const response = await call(worker, env, '/api/admin/shop', {method: 'PUT', headers, body: {
    bank, reservationHours: 24, notifyEmail: 'tienda@example.test', whatsapp: '', shipping: current.shipping, version: current.version, ...overrides.settings
  }});
  assert.equal(response.status, 200);
  return {env, headers};
}

const order = (env, items, extra = {}) => call(worker, env, '/api/orders', {method: 'POST', headers: {'CF-Connecting-IP': extra.ip || '198.51.100.1'}, body: {
  items, delivery: 'envio', customer: buyer, ...extra.body
}});

async function stockOf(env, sku) {
  return (await (await call(worker, env, '/api/catalog')).json()).find(product => product.id === sku).stock;
}

async function adminOrder(env, headers, number) {
  return (await (await call(worker, env, '/api/admin/orders', {headers})).json()).orders.find(item => item.number === number);
}

test('sin datos bancarios la tienda no acepta pedidos y lo informa', async () => {
  const env = createEnv();
  assert.equal((await (await call(worker, env, '/api/shop')).json()).ordersEnabled, false);
  const response = await order(env, [{sku: 'luna', quantity: 1}]);
  assert.equal(response.status, 503);
});

test('un pedido reserva el stock, entrega número y datos para transferir, y deja dos correos en cola', async () => {
  const {env, headers} = await readyShop();
  const before = await stockOf(env, 'oliva');
  const response = await order(env, [{sku: 'oliva', quantity: 2}]);
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.match(created.number, /^MIR-[A-Z2-9]{6}$/);
  assert.equal(created.status, 'pending_payment');
  assert.equal(created.total, 2 * 15990);
  assert.equal(created.shipping, null);
  assert.equal(created.bank.accountNumber, bank.accountNumber);
  assert.equal(await stockOf(env, 'oliva'), before - 2);
  const {emails} = await (await call(worker, env, '/api/admin/emails', {headers})).json();
  assert.deepEqual(emails.map(email => [email.kind, email.recipient]), [['pedido_recibido', 'ana@example.test'], ['aviso_tienda', 'tienda@example.test']]);
  assert.match(emails[0].body, new RegExp(created.number));
  assert.match(emails[0].body, /Número de cuenta: 000-000-000/);
});

test('dos personas no pueden reservar la misma última unidad', async () => {
  const {env} = await readyShop();
  const headers = adminSession(env);
  await call(worker, env, '/api/admin/inventory', {method: 'PUT', headers, body: {sku: 'alba', stock: 1, threshold: 0, version: 0, reason: 'Una sola unidad'}});
  assert.equal((await order(env, [{sku: 'alba', quantity: 1}], {ip: '198.51.100.2'})).status, 201);
  const second = await order(env, [{sku: 'alba', quantity: 1}], {ip: '198.51.100.3'});
  assert.equal(second.status, 409);
  assert.equal(await stockOf(env, 'alba'), 0);
});

test('un pedido con varias piezas no reserva nada si una no alcanza', async () => {
  const {env} = await readyShop();
  const response = await order(env, [{sku: 'luna', quantity: 1}, {sku: 'duo', quantity: 1}]);
  assert.equal(response.status, 409);
  assert.equal(await stockOf(env, 'luna'), 8);
});

test('la reserva vence al cumplirse el plazo y el stock vuelve', async () => {
  const {env} = await readyShop({settings: {reservationHours: 1}});
  const created = await (await order(env, [{sku: 'sol', quantity: 3}])).json();
  assert.equal(await stockOf(env, 'sol'), 9);
  env.DB.raw.prepare('UPDATE orders SET expires_at=? WHERE number=?').run(Date.now() - 1, created.number);
  assert.equal(await stockOf(env, 'sol'), 12);
  const lookup = await (await call(worker, env, '/api/orders/lookup', {method: 'POST', body: {number: created.number, email: 'ana@example.test'}})).json();
  assert.equal(lookup.status, 'expired');
  assert.equal(lookup.bank, null);
  assert.equal(await stockOf(env, 'sol'), 12, 'la liberación ocurre una sola vez');
});

test('la dueña confirma el pago, prepara y despacha; la clienta ve cada estado', async () => {
  const {env, headers} = await readyShop();
  const created = await (await order(env, [{sku: 'marea', quantity: 1}])).json();
  let current = await adminOrder(env, headers, created.number);
  assert.equal(current.customer.phone, buyer.phone);
  for (const [action, status, extra] of [['confirm_payment', 'paid'], ['prepare', 'preparing'], ['ship', 'shipped', {tracking: 'Starken 123456'}]]) {
    const response = await call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number: created.number, action, version: current.version, ...extra}});
    assert.equal(response.status, 200, action);
    assert.equal((await response.json()).status, status);
    current = await adminOrder(env, headers, created.number);
  }
  const lookup = await (await call(worker, env, '/api/orders/lookup', {method: 'POST', body: {number: created.number.toLowerCase(), email: 'ANA@example.test'}})).json();
  assert.equal(lookup.status, 'shipped');
  assert.equal(lookup.tracking, 'Starken 123456');
  assert.deepEqual(lookup.events.map(event => event.status), ['pending_payment', 'paid', 'preparing', 'shipped']);
  const kinds = (await (await call(worker, env, '/api/admin/emails', {headers})).json()).emails.map(email => email.kind);
  assert.deepEqual(kinds, ['pedido_recibido', 'aviso_tienda', 'pago_confirmado', 'en_preparacion', 'despachado']);
});

test('el panel rechaza acciones fuera de orden, versiones viejas y despachos sin seguimiento', async () => {
  const {env, headers} = await readyShop();
  const created = await (await order(env, [{sku: 'luna', quantity: 1}])).json();
  const put = body => call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number: created.number, ...body}});
  assert.equal((await put({action: 'deliver', version: 1})).status, 409);
  assert.equal((await put({action: 'confirm_payment', version: 7})).status, 409);
  assert.equal((await put({action: 'confirm_payment', version: 1})).status, 200);
  assert.equal((await put({action: 'ship', version: 2})).status, 400);
  assert.equal((await call(worker, env, '/api/admin/orders')).status, 401);
});

test('cancelar un pedido devuelve el stock', async () => {
  const {env, headers} = await readyShop();
  const created = await (await order(env, [{sku: 'luna', quantity: 2}])).json();
  assert.equal(await stockOf(env, 'luna'), 6);
  const response = await call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number: created.number, action: 'cancel', version: 1}});
  assert.equal(response.status, 200);
  assert.equal(await stockOf(env, 'luna'), 8);
});

test('un pago que llega tarde se puede confirmar si todavía hay stock, y si no, se avisa', async () => {
  const {env, headers} = await readyShop();
  const first = await (await order(env, [{sku: 'oliva', quantity: 3}], {ip: '198.51.100.4'})).json();
  env.DB.raw.prepare('UPDATE orders SET expires_at=? WHERE number=?').run(Date.now() - 1, first.number);
  assert.equal(await stockOf(env, 'oliva'), 3);
  const late = await adminOrder(env, headers, first.number);
  assert.equal(late.status, 'expired');
  const ok = await call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number: first.number, action: 'confirm_payment', version: late.version}});
  assert.equal(ok.status, 200);
  assert.equal(await stockOf(env, 'oliva'), 0);

  const second = await (await order(env, [{sku: 'luna', quantity: 8}], {ip: '198.51.100.5'})).json();
  env.DB.raw.prepare('UPDATE orders SET expires_at=? WHERE number=?').run(Date.now() - 1, second.number);
  await stockOf(env, 'luna');
  await order(env, [{sku: 'luna', quantity: 1}], {ip: '198.51.100.6'});
  const expired = await adminOrder(env, headers, second.number);
  const refused = await call(worker, env, '/api/admin/orders', {method: 'PUT', headers, body: {number: second.number, action: 'confirm_payment', version: expired.version}});
  assert.equal(refused.status, 409);
  assert.equal(await stockOf(env, 'luna'), 7);
});

test('los datos del comprador y la entrega se validan', async () => {
  const {env} = await readyShop();
  for (const body of [{delivery: 'otra'}, {customer: {...buyer, email: 'sin-arroba'}}, {customer: {...buyer, address: ''}}, {customer: {...buyer, phone: '12'}}]) {
    assert.equal((await order(env, [{sku: 'luna', quantity: 1}], {body})).status, 400, JSON.stringify(body));
  }
  const pickup = await order(env, [{sku: 'luna', quantity: 1}], {body: {delivery: 'retiro', customer: {name: 'Ana', email: 'a@example.test', phone: '+56900000000'}}});
  assert.equal(pickup.status, 201);
  assert.equal((await pickup.json()).shipping, 0);
});

test('una misma conexión no puede llenar la tienda de reservas', async () => {
  const {env} = await readyShop();
  for (let i = 0; i < 5; i++) assert.equal((await order(env, [{sku: 'sol', quantity: 1}], {ip: '203.0.113.50'})).status, 201);
  assert.equal((await order(env, [{sku: 'sol', quantity: 1}], {ip: '203.0.113.50'})).status, 429);
});

test('el WhatsApp configurado en el panel aparece en los datos públicos de la tienda', async () => {
  const {env} = await readyShop({settings: {whatsapp: '+56 9 1234 5678'}});
  const shop = await (await call(worker, env, '/api/shop')).json();
  assert.equal(shop.whatsapp, '56912345678');
  assert.equal(shop.ordersEnabled, true);
  assert.equal(shop.bank, undefined);
});

test('con un servicio de correo configurado, la cola se envía y queda marcada', async () => {
  const {env} = await readyShop({env: {RESEND_API_KEY: 'clave-de-prueba', MAIL_FROM: 'Miralú <pedidos@example.test>'}});
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return new Response('{}', {status: 200}); };
  try {
    assert.equal((await order(env, [{sku: 'luna', quantity: 1}])).status, 201);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(sent.map(([url, body]) => [url, body.to[0]]), [['https://api.resend.com/emails', 'ana@example.test'], ['https://api.resend.com/emails', 'tienda@example.test']]);
  const pending = env.DB.raw.prepare('SELECT COUNT(*) AS n FROM email_outbox WHERE sent_at IS NULL').get().n;
  assert.equal(pending, 0);
});
