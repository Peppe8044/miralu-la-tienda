import {readFile, writeFile, mkdir, readdir} from 'node:fs/promises';
import {dirname} from 'node:path';

const contentTypes = {html:'text/html; charset=utf-8', js:'text/javascript; charset=utf-8', css:'text/css; charset=utf-8', webp:'image/webp', jpg:'image/jpeg', woff:'font/woff', txt:'text/plain; charset=utf-8'};
const assets = {};
for (const name of await readdir('dist')) {
  const type = contentTypes[name.split('.').at(-1)];
  if (type) assets['/' + name] = [type, (await readFile('dist/' + name)).toString('base64')];
}
// Salida opcional como argumento; las pruebas compilan en una carpeta temporal.
const output = process.argv[2] ?? 'dist/server/index.js';
await mkdir(dirname(output), {recursive:true});
const catalog = (await readFile('dist/catalog.mjs','utf8')).replace('export const','const');
const auth = await readFile('auth.mjs','utf8');
const pricing = await readFile('pricing.mjs','utf8');
const media = await readFile('product-photos.mjs','utf8');
const schedules = await readFile('schedules.mjs','utf8');
const orders = await readFile('orders.mjs','utf8');
const customers = await readFile('customers.mjs','utf8');
const reports = await readFile('reports.mjs','utf8');
const carts = await readFile('carts.mjs','utf8');
const worker = (await readFile('worker.mjs','utf8')).replace(/^import .+;\r?\n/gm,'');
await writeFile(output, 'const assets = ' + JSON.stringify(assets) + ';\n' + catalog + '\n' + auth + '\n' + pricing + '\n' + media + '\n' + schedules + '\n' + orders + '\n' + customers + '\n' + reports + '\n' + carts + '\n' + worker);
