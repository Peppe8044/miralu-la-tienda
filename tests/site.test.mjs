import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {root} from './worker-harness.mjs';

const read = path => readFileSync(join(root, path), 'utf8');
const html = read('dist/index.html');

test('cada archivo que usa la página principal existe en dist', () => {
  const local = [...html.matchAll(/(?:src|href)="\/([^"#?]+)"/g)].map(match => match[1]).filter(path => path !== 'admin');
  assert.ok(local.length > 5);
  for (const path of local) assert.ok(existsSync(join(root, 'dist', path)), path);
  for (const [, path] of read('dist/style.css').matchAll(/url\("\/([^"]+)"\)/g)) assert.ok(existsSync(join(root, 'dist', path)), path);
});

test('cada producto de muestra tiene su imagen', () => {
  for (const [, path] of read('dist/catalog.mjs').matchAll(/(?:image|wornExample|detailExample):'\/?([^']+)'/g)) {
    assert.ok(existsSync(join(root, 'dist', path)), path);
  }
});

test('la página no tiene scripts en línea y declara política de seguridad y vista previa para compartir', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/);
  assert.doesNotMatch(html, /\son[a-z]+="/i);
  assert.match(html, /http-equiv="Content-Security-Policy"[^>]*script-src 'self'/);
  for (const property of ['og:title', 'og:description', 'og:image', 'og:locale']) assert.match(html, new RegExp(`property="${property}"`));
});

test('cada categoría que acepta la administración tiene guía de medidas y las de muestra están en los filtros de Accesorios', () => {
  const tips = read('dist/shop.js').match(/const measuringTips = \{([\s\S]*?)\n\};/)[1];
  const tipCategories = [...tips.matchAll(/^\s*([A-Za-zÁÉÍÓÚáéíóú]+):'/gm)].map(match => match[1]);
  const sampleCategories = [...new Set([...read('dist/catalog.mjs').matchAll(/category:'([^']+)'/g)].map(match => match[1]))];
  for (const category of [...sampleCategories, 'Accesorios']) assert.ok(tipCategories.includes(category), category);
  assert.match(read('dist/shop.js'), /measuringTips\[product\.category\] \|\| defaultMeasuringTip/);
  const filterCategories = read('dist/shop.js').match(/const shopCategories = \[([^\]]*)\]/)[1];
  for (const category of sampleCategories) assert.ok(filterCategories.includes(`'${category}'`), category);
});

test('el buscador encuentra plurales, tildes y varias palabras, sin confundir partes de otras palabras', async () => {
  const shop = read('dist/shop.js');
  const context = {};
  vm.runInNewContext(shop.match(/const normalize = [^\n]+/)[0] + shop.match(/const searchIgnored = [\s\S]*?\nfunction matchesSearch[\s\S]*?\n\}/)[0], context);
  const {catalog} = await import('../dist/catalog.mjs');
  const find = text => catalog.filter(product => context.matchesSearch(product, context.searchTerms(text))).map(product => product.id).sort().join();
  assert.equal(find('aros'), 'sol');
  assert.equal(find('  ARO '), 'sol');
  assert.equal(find('collar'), find('collares'));
  assert.equal(find('collares'), 'luna,oliva');
  assert.equal(find('anillo duo'), 'duo');
  assert.equal(find('collar de perlas'), 'luna');
  assert.equal(find('pulseras doradas'), 'marea');
  assert.equal(find('lentes de sol'), '');
  assert.equal(find('zzz'), '');
  assert.equal(find(''), catalog.map(product => product.id).sort().join());
});

test('el pedido para enviar lista productos, subtotal y ahorro', () => {
  const context = {};
  vm.runInNewContext(read('dist/order.js'), context);
  const quote = {items: [{sku: 'luna', name: 'Collar Luna', quantity: 2, lineTotal: 23984}], subtotal: 23984, savings: 5996};
  const text = context.orderMessage(quote, [{id: 'luna', name: 'Collar Luna'}], new Date('2026-12-13T15:00:00Z'));
  assert.match(text, /^Hola Miralú, quiero hacer este pedido:/);
  assert.match(text, /- 2 × Collar Luna \(luna\): \$23\.984/);
  assert.match(text, /Subtotal: \$23\.984/);
  assert.match(text, /Ahorro incluido: \$5\.996/);
  assert.match(text, /13-12-2026/);
  const withBuyer = context.orderMessage(quote, [], new Date('2026-12-13T15:00:00Z'), {
    name: 'Ana Pérez', phone: '+56 9 1234 5678', email: '', delivery: 'Envío a domicilio (por pagar)',
    region: 'RM', commune: 'Ñuñoa', address: 'Calle Uno 123', notes: 'Dejar en conserjería'});
  for (const line of ['Nombre: Ana Pérez', 'Teléfono: +56 9 1234 5678', 'Entrega: Envío a domicilio (por pagar)', 'Dirección: Calle Uno 123, Ñuñoa, RM', 'Comentarios: Dejar en conserjería']) {
    assert.ok(withBuyer.includes(line), line);
  }
  assert.ok(!withBuyer.includes('Correo:'));
  assert.equal(context.whatsappLink('', text), '');
  assert.equal(context.whatsappLink('+56 9 1234 5678', 'Hola'), 'https://wa.me/56912345678?text=Hola');
});

test('la versión para GitHub Pages incluye todos los scripts y apunta la API a Sites', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'miralu-pages-')), 'pages');
  execFileSync(process.execPath, ['scripts/build-pages.mjs', output], {cwd: root});
  const pages = readFileSync(join(output, 'index.html'), 'utf8');
  for (const [, path] of pages.matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)) assert.ok(existsSync(join(output, path)), path);
  for (const script of ['order.js', 'checkout.js', 'account.js']) assert.match(pages, new RegExp(`src="\\./${script}"`));
  assert.match(readFileSync(join(output, 'pages-config.js'), 'utf8'), /miralu-la-tienda\.goldkey4\.chatgpt\.site/);
});

test('el panel carga sus archivos y solo ofrece acciones de pedido que el servidor acepta', () => {
  const admin = read('dist/admin.html');
  for (const [, path] of admin.matchAll(/(?:src|href)="\/([^"#?]+\.(?:js|css|jpg))"/g)) assert.ok(existsSync(join(root, 'dist', path)), path);
  const server = read('orders.mjs').match(/const orderTransitions = \{([\s\S]*?)\n\};/)[1];
  const accepted = new Set([...server.matchAll(/^\s*([a-z_]+):\{from/gm)].map(match => match[1]));
  const block = read('dist/admin-orders.js').match(/const orderActionsByStatus = \{([\s\S]*?)\n\};/)[1];
  const offered = [...block.matchAll(/\['([a-z_]+)','/g)].map(match => match[1]);
  assert.ok(offered.length >= 5);
  for (const action of offered) assert.ok(accepted.has(action), action);
});
