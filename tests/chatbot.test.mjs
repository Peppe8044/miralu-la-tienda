import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import {root, loadWorker, createEnv, call} from './worker-harness.mjs';

const context = {};
vm.createContext(context);
for (const file of ['order.js', 'chatbot.js']) vm.runInContext(readFileSync(join(root, 'dist', file), 'utf8'), context);

const env = createEnv();
const worker = await loadWorker();
const products = await (await call(worker, env, '/api/catalog')).json();
const shop = {...await (await call(worker, env, '/api/shop')).json(), ordersEnabled: true, reservationHours: 24};
const instagram = 'https://www.instagram.com/miralu.design/';
const ask = (question, {whatsapp = '', ...extra} = {}) => context.chatReply(question, {products, shop, contact: {instagram, whatsapp}, ...extra});
const shown = reply => Array.from(reply.products || [], product => product.id).sort();

test('responde precio, stock y medidas con los datos del catálogo', () => {
  const reply = ask('¿Cuánto cuesta el collar luna?');
  assert.match(reply.text, /Collar Luna cuesta \$14\.990/);
  assert.match(reply.text, /Cadena de 45 cm/);
  assert.deepEqual(shown(reply), ['luna']);
  assert.match(ask('tienen el oliva?').text, /Quedan 3 unidades/);
  assert.match(ask('quiero los Anillos Dúo').text, /agotado/);
});

test('sin servidor de pedidos no ofrece cuentas ni estado del pedido', () => {
  for (const question of ['¿cuándo llega mi pedido?', 'MIR-ABC234', '¿puedo crear una cuenta?']) {
    const reply = ask(question, {shop: null});
    assert.equal(reply.links[0].href, instagram, question);
    assert.doesNotMatch(reply.text, /Mi cuenta|número de pedido/);
  }
});

test('el precio rebajado sale del catálogo', () => {
  const discounted = products.map(product => product.id === 'luna' ? {...product, price: 11990} : product);
  assert.match(ask('collar luna', {products: discounted}).text, /\$11\.990 \(antes \$14\.990\)/);
  assert.deepEqual(shown(ask('¿hay ofertas?', {products: discounted})), ['luna']);
  assert.match(ask('¿hay ofertas?').text, /no tengo productos disponibles: con descuento/);
});

test('busca por categoría, material y presupuesto, sin ofrecer agotados', () => {
  assert.deepEqual(shown(ask('muéstrame collares')), ['luna', 'oliva']);
  assert.deepEqual(shown(ask('busco anillos')), ['alba']);
  assert.deepEqual(shown(ask('algo de acero')), ['luna', 'sol']);
  assert.deepEqual(shown(ask('un regalo hasta 12 mil')), ['marea', 'sol']);
  assert.deepEqual(shown(ask('joyas por menos de $11.500')), ['marea']);
  assert.match(ask('lentes de sol').text, /no tengo productos disponibles: lentes de sol/);
});

test('no confunde palabras que contienen otras', () => {
  assert.match(ask('claro, gracias').text, /De nada/);
  assert.deepEqual(shown(ask('tengo un tesoro')), []);
});

test('explica envíos, pagos, reserva y cuenta según la configuración de la tienda', () => {
  assert.match(ask('¿Cómo hacen los envíos?').text, /Retiro coordinado con Miralú: sin costo/);
  assert.match(ask('¿Aceptan tarjeta?').text, /transferencia bancaria.*24 horas.*no recibimos tarjetas/s);
  assert.match(ask('¿Cómo puedo pagar?', {shop: {...shop, ordersEnabled: false}}).text, /se coordina por mensaje/);
  assert.match(ask('¿Cómo funciona el carrito?').text, /Revisar compra/);
  assert.match(ask('olvidé mi contraseña').text, /Todavía no se puede recuperar/);
  assert.match(ask('¿puedo cambiar un producto?').text, /10 días/);
  assert.ok(ask('¿puedo cambiar un producto?').links.some(link => link.href.includes('condiciones.html')));
  assert.equal(typeof ask('¿cómo envían?', {shop: null}).text, 'string');
});

test('el estado de un pedido lleva a la consulta con correo, sin mostrar datos en el chat', () => {
  const reply = ask('¿dónde está mir-abc234?');
  assert.equal(reply.links[0].href, '#pedido/MIR-ABC234');
  assert.match(reply.text, /correo con que compraste/);
  assert.equal(ask('¿cuándo llega mi pedido?').links[0].href, '#pedido');
});

test('sin número ofrece Instagram y con número ofrece WhatsApp con la consulta escrita', () => {
  const before = ask('quiero hablar con una persona');
  assert.equal(before.links.length, 1);
  assert.equal(before.links[0].href, instagram);
  const after = ask('quiero hablar con una persona', {whatsapp: '56900000000'});
  assert.match(after.links[0].href, /^https:\/\/wa\.me\/56900000000\?text=Hola%20Miral%C3%BA/);
  assert.match(after.text, /WhatsApp/);
});

test('cuando no entiende lo dice y ofrece una persona', () => {
  const reply = ask('¿quién ganó el partido?');
  assert.match(reply.text, /No estoy seguro de haber entendido/);
  assert.equal(reply.links[0].href, instagram);
});
