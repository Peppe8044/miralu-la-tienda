'use strict';

let catalog = [];
let categories = ['Todo'];
const currency = new Intl.NumberFormat('es-CL', {style:'currency', currency:'CLP'});
const byId = id => document.getElementById(id);
const apiUrl = path => window.miraluApiOrigin ? new URL(path,window.miraluApiOrigin).href : path;
const productAsset = path => path.startsWith('/media/') ? apiUrl(path) : window.miraluApiOrigin && path.startsWith('/') ? '.'+path : path;
const search = byId('search');
const detail = byId('detail');
const bag = byId('bag');
const storageKey = 'miralu-bag-v1';
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Buscador: cada palabra debe calzar con el comienzo de alguna palabra del producto, sin tildes ni plurales.
const searchIgnored = ['de','del','la','el','los','las','un','una','con','para','en','y'];
function searchTerms(text) {
  return normalize(text).split(/[^a-z0-9]+/).filter(word => word && !searchIgnored.includes(word)).map(word => {
    const single = word.length > 3 ? word.replace(/([lrndz])es$|s$/, '$1') : word;
    return single.length > 4 ? single.replace(/[ao]$/, '') : single;
  });
}
function matchesSearch(product, terms) {
  const words = normalize([product.name, product.category, product.materialType, product.material, product.description].filter(Boolean).join(' ')).split(/[^a-z0-9]+/);
  return terms.every(term => words.some(word => word.startsWith(term)));
}
let currentCategory = 'Todo';
let currentMaterial = '';
// Categorías fijas de la tienda: siempre visibles, también en el celular, aunque una esté vacía.
const shopCategories = ['Aros', 'Collares', 'Anillos', 'Pulseras', 'Lentes de sol', 'Otros'];
const materialOptions = ['Acero', 'Plata', 'Oro', 'Otro'];
const quantities = Object.create(null);
let toastTimer;
// Fichas de muestra de la vitrina: viven solo en la web (no en el inventario de Sites).
// Precio tomado de una pieza parecida de la planilla «Catálogo Miralú». El pedido se arma por mensaje.
const showcaseProducts = [
  {id:'muestra-aros-flor-fucsia', name:'Aros flor fucsia', category:'Aros', price:6990, basePrice:6990, discount:0, stock:3, sample:true, local:true, image:'/vitrina-aros-flor-fucsia-pastel.webp', photos:['/vitrina-aros-flor-fucsia-pastel.webp','/vitrina-aros-flor-fucsia-exhibidor.webp'], description:'Aros colgantes de flor fucsia con centro amarillo y gancho dorado.'},
  {id:'muestra-aros-flor-nacar', name:'Aros flor nácar', category:'Aros', price:3990, basePrice:3990, discount:0, stock:3, sample:true, local:true, image:'/vitrina-aros-flor-nacar-pastel.webp', photos:['/vitrina-aros-flor-nacar-pastel.webp','/vitrina-aros-flor-nacar-exhibidor.webp'], description:'Aros de flor en tono nácar con borde y centro dorados.'},
  {id:'muestra-aros-flor-dorada', name:'Aros flor dorada', category:'Aros', price:5000, basePrice:5000, discount:0, stock:3, sample:true, local:true, image:'/vitrina-aros-flor-dorada-pastel.webp', photos:['/vitrina-aros-flor-dorada-pastel.webp','/vitrina-aros-flor-dorada-exhibidor.webp'], description:'Aros de flor dorada con pétalos texturizados.'},
  {id:'muestra-argollas-doradas', name:'Argollas doradas', category:'Aros', price:8990, basePrice:8990, discount:0, stock:3, sample:true, local:true, image:'/vitrina-argollas-doradas-pastel.webp', photos:['/vitrina-argollas-doradas-pastel.webp','/vitrina-argollas-doradas-exhibidor.webp'], description:'Argollas doradas gruesas de acabado brillante.'},
  {id:'muestra-anillo-cuentas-rosadas', name:'Anillo de cuentas rosadas', category:'Anillos', price:3490, basePrice:3490, discount:0, stock:3, sample:true, local:true, image:'/vitrina-anillo-cuentas-rosadas-pastel.webp', photos:['/vitrina-anillo-cuentas-rosadas-pastel.webp','/vitrina-anillo-cuentas-rosadas-exhibidor.webp'], description:'Anillo elástico de cuentas rosadas con separadores dorados.'},
  {id:'muestra-collar-cuentas-verdes-corazon', name:'Collar de cuentas verdes con corazón', category:'Collares', price:7500, basePrice:7500, discount:0, stock:3, sample:true, local:true, image:'/vitrina-collar-cuentas-verdes-corazon-pastel.webp', photos:['/vitrina-collar-cuentas-verdes-corazon-pastel.webp','/vitrina-collar-cuentas-verdes-corazon-exhibidor.webp'], description:'Collar de cuentas verdes con dije de corazón dorado.'},
  {id:'muestra-collar-cuentas-multicolor-corazon', name:'Collar de cuentas multicolor con corazón', category:'Collares', price:8590, basePrice:8590, discount:0, stock:3, sample:true, local:true, image:'/vitrina-collar-cuentas-multicolor-corazon-pastel.webp', photos:['/vitrina-collar-cuentas-multicolor-corazon-pastel.webp','/vitrina-collar-cuentas-multicolor-corazon-exhibidor.webp'], description:'Collar de cuentas de colores con dije de corazón dorado.'},
  {id:'muestra-aros-flor-dorada-lisa', name:'Aros flor dorada lisa', category:'Aros', price:3000, basePrice:3000, discount:0, stock:3, sample:true, local:true, image:'/vitrina-aros-flor-dorada-lisa-pastel.webp', photos:['/vitrina-aros-flor-dorada-lisa-pastel.webp','/vitrina-aros-flor-dorada-lisa-exhibidor.webp'], description:'Aros de flor dorada de superficie lisa.'},
  {id:'muestra-anillo-corazones-calados', name:'Anillo de corazones calados', category:'Anillos', price:3990, basePrice:3990, discount:0, stock:3, sample:true, local:true, image:'/vitrina-anillo-corazones-calados-pastel.webp', photos:['/vitrina-anillo-corazones-calados-pastel.webp','/vitrina-anillo-corazones-calados-exhibidor.webp'], description:'Anillo dorado ancho con corazones calados.'}
];

try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  for (const id of Object.keys(saved || {})) {
    if (Number.isInteger(saved?.[id]) && saved[id] >= 1 && saved[id] <= 99) quantities[id] = saved[id];
  }
} catch {
  // The bag still works in this session when browser storage is unavailable.
}

const htmlEntities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escapeHtml = value => String(value).replace(/[&<>"']/g,character=>htmlEntities[character]);

function priceLabel(product,quantity=1) {
  const price = currency.format(product.price*quantity);
  if (product.price===product.basePrice) return price;
  return `<del class="was-price">${currency.format(product.basePrice*quantity)}</del> <strong class="sale-price">${price}</strong>`;
}

function renderCatalog() {
  document.querySelectorAll('#filters button[data-category]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.category === currentCategory));
  });
  document.querySelectorAll('#filters button[data-material]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.material === currentMaterial));
  });
  const query = search.value.trim();
  const terms = searchTerms(query);
  const products = catalog.filter(product =>
    (currentCategory === 'Todo' || product.category === currentCategory) &&
    (!currentMaterial || product.materialType === currentMaterial) &&
    matchesSearch(product, terms)
  );
  byId('results').textContent = `${products.length} productos encontrados`;
  byId('products').innerHTML = products.map(product => `
    <article class="product">
      <button type="button" class="picture" data-detail="${product.id}" aria-label="Ver ${escapeHtml(product.name)}">
        <img referrerpolicy="no-referrer" src="${escapeHtml(productAsset(product.image))}" alt="${escapeHtml(product.name)}" width="480" height="480" loading="lazy">
      </button>
      <button type="button" class="product-view" data-detail="${product.id}" aria-label="Ver ficha de ${escapeHtml(product.name)}">Ver</button>
      <div class="product-info">
        <div><p class="product-category">${escapeHtml(product.category)}${product.materialType ? ' · ' + escapeHtml(product.materialType) : ''}${product.sample ? ' · Muestra' : ''}</p><h3><button type="button" class="name" data-detail="${product.id}">${escapeHtml(product.name)}</button></h3>
        <p class="product-price">${priceLabel(product)}</p></div>
        <button type="button" class="add" data-add="${product.id}" ${product.stock ? '' : 'disabled'} aria-label="Agregar ${escapeHtml(product.name)} al carrito">${product.stock ? '+' : 'Agotado'}</button>
      </div>
    </article>
  `).join('') || `<div class="empty"><p>${query ? `No encontramos accesorios con «${escapeHtml(query)}»${currentMaterial ? ' en ' + escapeHtml(currentMaterial) : ''}.` : currentMaterial ? 'No hay accesorios con esos filtros.' : 'Pronto habrá productos en esta categoría.'}</p><button type="button" class="show-all" data-show-all>Ver todos los accesorios</button></div>`;
}

function renderBag() {
  byId('order-review').replaceChildren();
  const items = catalog.filter(product => quantities[product.id]);
  const units = items.reduce((total, product) => total + quantities[product.id], 0);
  byId('count').textContent = units;
  byId('review-order').hidden = units === 0;
  byId('bag-items').innerHTML = items.map(product => {
    const quantity = quantities[product.id];
    return `<div class="bag-row">
      <img referrerpolicy="no-referrer" src="${escapeHtml(productAsset(product.image))}" alt="">
      <div><strong>${escapeHtml(product.name)}</strong><span>${priceLabel(product,quantity)}</span>
        <div class="bag-controls">
          <button type="button" class="step" data-id="${product.id}" data-step="-1" aria-label="Quitar una unidad de ${escapeHtml(product.name)}">−</button>
          <span>${quantity}</span>
          <button type="button" class="step" data-id="${product.id}" data-step="1" aria-label="Sumar una unidad de ${escapeHtml(product.name)}" ${quantity >= Math.min(99, product.stock) ? 'disabled' : ''}>+</button>
          <button type="button" class="remove" data-id="${product.id}" data-step="remove">Eliminar</button>
        </div>
      </div>
    </div>`;
  }).join('') || '<p>Tu carrito está vacío.</p>';
  const subtotal = items.reduce((total, product) => total + product.price * quantities[product.id], 0);
  byId('bag-total').innerHTML = units ? `<div class="subtotal"><strong>Subtotal referencial</strong><strong>${currency.format(subtotal)}</strong></div>` : '';
}

function changeQuantity(id, step) {
  const product = catalog.find(product => product.id === id);
  if (Number(step) > 0 && (quantities[id] || 0) >= Math.min(99, product.stock)) return false;
  const next = step === 'remove' ? 0 : Math.min(99, (quantities[id] || 0) + Number(step));
  if (next > 0) quantities[id] = next;
  else delete quantities[id];
  try {
    localStorage.setItem(storageKey, JSON.stringify(quantities));
  } catch {
    // Browser storage is optional.
  }
  renderBag();
  document.dispatchEvent(new Event('miralu:bag'));
  return true;
}

const measuringTips = {
  Collares:'Mide un collar que ya uses de extremo a extremo, con el cierre abierto. Así puedes comparar dónde caería el dije.',
  Anillos:'Mide el diámetro interior de un anillo que te quede bien. Apoya la regla de borde interior a borde interior.',
  Aros:'Compara el diámetro exterior con una argolla que ya uses para estimar cuánto sobresale del lóbulo.',
  Pulseras:'Rodea la muñeca con una cinta flexible y compara ese contorno con el largo de una pulsera que te resulte cómoda.',
  'Lentes de sol':'Mide el ancho total de unos lentes que te queden bien, de bisagra a bisagra, y compáralo con el ancho de la ficha.',
  Accesorios:'Compara las medidas de la ficha con un accesorio parecido que ya uses.'
};
const defaultMeasuringTip = 'Compara las medidas de la ficha con una pieza parecida que ya uses. Si tienes dudas, consúltanos por Instagram.';

function showDetail(product) {
  const views = [{image:product.image,label:'Producto',alt:product.name}];
  const detailImage = product.photos[1] || product.detailExample;
  if (detailImage) views.push({
    image:detailImage,alt:`Detalle de ${product.name}`,
    caption:product.detailExample ? 'Imagen de detalle generada como ejemplo.' : ''
  });
  const wornImage = product.photos[2] || product.wornExample;
  if (wornImage) views.push({
    image:wornImage,alt:`${product.wornExample ? 'Ejemplo ilustrativo de ' : ''}${product.name} puesto`,
    caption:product.wornExample ? 'Imagen generada de ejemplo. La escala es orientativa.' : ''
  });
  const specs = product.exampleSpecs;
  let index = 0;
  detail.innerHTML = `
    <div class="dialog-head"><h2 id="detail-title">${escapeHtml(product.name)}</h2>
      <form method="dialog"><button class="close" aria-label="Cerrar ficha">×</button></form>
    </div>
    <div class="detail-body">
      <figure class="product-gallery">
        <div class="photo-stage">
          <img id="detail-photo" referrerpolicy="no-referrer" src="${escapeHtml(productAsset(views[0].image))}" alt="${escapeHtml(views[0].alt)}">
          ${views.length>1 ? `
            <button type="button" class="photo-arrow previous" aria-label="Foto anterior">‹</button>
            <button type="button" class="photo-arrow next" aria-label="Foto siguiente">›</button>` : ''}
        </div>
        <figcaption class="gallery-meta" ${views.length>1 ? '' : 'hidden'}>
          <span id="photo-count" aria-live="polite" aria-atomic="true">1 / ${views.length}</span>
          <span id="detail-caption" hidden></span>
        </figcaption>
        ${views.length>1 ? `<div class="gallery-thumbnails" aria-label="Vistas del producto" role="group">
          ${views.map((view,i)=>`<button type="button" data-view="${i}" aria-label="Ver foto ${i+1}: ${escapeHtml(view.alt)}" aria-pressed="${i===0}">
            <img referrerpolicy="no-referrer" src="${escapeHtml(productAsset(view.image))}" alt="" loading="lazy">
          </button>`).join('')}
        </div>` : ''}
      </figure>
      <div><p>${escapeHtml(product.description)}</p><p class="price">${priceLabel(product)}</p>
        ${specs ? '<p class="sample-label">Datos técnicos de ejemplo</p>' : ''}
        <dl class="specifications">
          <dt>Material</dt><dd>${escapeHtml(product.material || specs?.material || product.materialType || 'Por confirmar')}</dd>
          <dt>Medidas</dt><dd>${escapeHtml(product.measurements || specs?.measurements || 'Por confirmar')}</dd>
          ${specs ? `<dt>${escapeHtml(specs.extraLabel)}</dt><dd>${escapeHtml(specs.extra)}</dd>` : ''}
        </dl>
        <details class="product-help"><summary>Cómo revisar las medidas</summary><p>${measuringTips[product.category] || defaultMeasuringTip}</p></details>
        <details class="product-help"><summary>Despacho y cambios</summary><p>Tienes 10 días desde que recibes la pieza para arrepentirte y 6 meses de garantía legal. El envío cuesta $5.500 a la zona centro y sur, y $9.500 a zonas extremas. <a href="condiciones.html">Ver envíos, cambios y condiciones</a>.</p></details>
        <button type="button" class="primary" data-add="${product.id}" ${product.stock ? '' : 'disabled'}>${product.stock ? 'Agregar al carrito' : 'Agotado'}</button>
      </div>
    </div>`;
  const thumbnails = Array.from(detail.querySelectorAll('[data-view]'));
  function selectPhoto(target) {
    index = (target + views.length) % views.length;
    const view = views[index];
    const photo = byId('detail-photo');
    photo.src = productAsset(view.image);
    photo.alt = view.alt;
    byId('photo-count').textContent = `${index+1} / ${views.length}`;
    const caption = byId('detail-caption');
    caption.textContent = view.caption || '';
    caption.hidden = !view.caption;
    thumbnails.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  }

  detail.querySelector('.previous')?.addEventListener('click',()=>selectPhoto(index-1));
  detail.querySelector('.next')?.addEventListener('click',()=>selectPhoto(index+1));
  thumbnails.forEach((button,i)=>button.addEventListener('click',()=>selectPhoto(i)));
  detail.onkeydown = event => {
    if (views.length<2 || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    selectPhoto(index + (event.key==='ArrowLeft' ? -1 : 1));
  };
  detail.showModal();
}

document.addEventListener('click', event => {
  const control = event.target.closest('button, a');
  if (!control) return;
  const {category, detail: detailId, add, id, step, material} = control.dataset;
  if (material !== undefined) {
    currentMaterial = material;
    renderCatalog();
  }
  if (category || control.matches('nav a:first-child')) {
    currentCategory = category || 'Todo';
    if (control.matches('a')) currentMaterial = '';
    search.value = '';
    renderCatalog();
  }
  if (control.matches('[data-show-all]')) {
    currentCategory = 'Todo';
    currentMaterial = '';
    search.value = '';
    renderCatalog();
    document.querySelector('#filters button')?.focus();
  }
  if (detailId) showDetail(catalog.find(product => product.id === detailId));
  if (add) {
    const added = changeQuantity(add, 1);
    if (detail.open) detail.close();
    const toast = byId('toast');
    toast.textContent = added ? 'Agregado a tu carrito.' : 'No hay más unidades disponibles.';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 2100);
  }
  if (id && step) {
    changeQuantity(id, step);
    (bag.querySelector(`[data-id="${id}"][data-step="${step}"]:not(:disabled)`) || bag.querySelector('.close')).focus();
  }
});

// Buscar recorre toda la tienda: no queda encerrado en la categoría o el material que estaba elegido.
search.addEventListener('input', () => {
  if (search.value.trim()) {
    currentCategory = 'Todo';
    currentMaterial = '';
  }
  renderCatalog();
});
byId('open-bag').addEventListener('click', () => {
  bag.showModal();
});
async function refreshCatalog() {
  const response = await fetch(apiUrl('/api/catalog'));
  if (!response.ok) throw new Error('No pudimos cargar el catálogo.');
  catalog = [...showcaseProducts, ...await response.json()];
  byId('collection-note').textContent = catalog.some(product=>product.sample) ? 'Precios en CLP · Las fichas marcadas como muestra son ilustrativas.' : 'Precios en CLP';
  categories = ['Todo', ...new Set([...shopCategories, ...catalog.map(product => product.category)])];
  const materials = materialOptions.filter(type => catalog.some(product => product.materialType === type));
  byId('filters').innerHTML = categories.map(category =>
    `<button type="button" data-category="${escapeHtml(category)}" aria-pressed="false">${escapeHtml(category)}</button>`
  ).join('') + (materials.length ? `<span class="filter-break" role="presentation"></span>` +
    ['', ...materials].map(type => `<button type="button" data-material="${type}" aria-pressed="false">${type || 'Todo material'}</button>`).join('') : '');
  renderCatalog();
  renderBag();
}
refreshCatalog().catch(error => { byId('products').textContent = error.message; });

