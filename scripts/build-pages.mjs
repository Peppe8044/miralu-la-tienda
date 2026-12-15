import {cp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';

const output = process.argv[2] ?? 'pages';
const apiOrigin = 'https://miralu-la-tienda.goldkey4.chatgpt.site';
await rm(output,{recursive:true,force:true});
await mkdir(output);
for (const name of await readdir('dist')) {
  if (/\.(?:webp|jpg|woff|txt)$/.test(name) || ['shop.js','order.js','checkout.js','chatbot.js','extras.js','account.js'].includes(name)) {
    await cp('dist/'+name,output+'/'+name);
  }
}
const css = (await readFile('dist/style.css','utf8')).replaceAll('url("/','url("./');
await writeFile(output+'/style.css',css);
let html = (await readFile('dist/index.html','utf8')).replace(/(src|href)="\/(?!\/)/g,'$1="./');
html = html.replace('href="./admin"',`href="${apiOrigin}/admin"`);
html = html.replace('<script defer src="./shop.js">','<script src="./pages-config.js"></script>\n<script defer src="./shop.js">');
await writeFile(output+'/index.html',html);
// Páginas de información (Quiénes somos, Preguntas frecuentes, Condiciones) y vistas previas de carruseles: rutas relativas para Pages.
for (const name of ['quienes-somos.html','preguntas-frecuentes.html','condiciones.html','carrusel-aros-xl.html']) {
  const page = (await readFile('dist/'+name,'utf8')).replace(/(src|href)="\/(?!\/)/g,'$1="./');
  await writeFile(output+'/'+name,page);
}
await writeFile(output+'/pages-config.js',`window.miraluApiOrigin = ${JSON.stringify(apiOrigin)};\n`);
await writeFile(output+'/.nojekyll','');
