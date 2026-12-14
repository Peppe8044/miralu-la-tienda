'use strict';

const el = id => document.getElementById(id);
let products = [];
let history = [];
let selected;
let authMode = 'login';
const money = new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'});
const statusClass = product => product.stock === 0 ? 'out' : product.stock <= product.threshold ? 'low' : 'ok';
const statusText = {out:'Agotado',low:'Stock bajo',ok:'Disponible'};
const dateFormat = new Intl.DateTimeFormat('es-CL',{dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago'});

async function api(path, method = 'GET', value) {
  const response = await fetch('/api/admin/'+path,{
    method,headers:value ? {'Content-Type':'application/json'} : undefined,
    body:value ? JSON.stringify(value) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message),{status:response.status});
  return data;
}
function cell(row,value) {
  const td = row.insertCell();
  td.textContent = value;
  return td;
}
function render() {
  const metrics = [
    ['Productos',products.length],
    ['Unidades',products.reduce((total,item)=>total+item.stock,0)],
    ['Stock bajo',products.filter(item=>statusClass(item)==='low').length],
    ['Agotados',products.filter(item=>item.stock===0).length]
  ];
  el('metrics').innerHTML = metrics.map(([label,value])=>`<div class="metric"><b>${value}</b><span>${label}</span></div>`).join('');
  const query = el('stock-search').value.trim().toLowerCase();
  const filter = el('stock-filter').value;
  const list = products.filter(item=>`${item.id} ${item.name}`.toLowerCase().includes(query) &&
    (filter==='all' || statusClass(item)===filter));
  const stock = el('stock-rows');
  stock.replaceChildren();
  for (const item of list) {
    const row = stock.insertRow();
    const state = statusClass(item);
    for (const field of [item.name,item.id,money.format(item.basePrice),item.discount ? item.discount+'%' : '—',money.format(item.price),item.stock,item.threshold]) cell(row,field);
    cell(row,statusText[state]).className = 'stock-label '+state;
    const action = document.createElement('button');
    action.className = 'table-button';
    action.dataset.sku = item.id;
    action.textContent = 'Ajustar';
    action.setAttribute('aria-label','Ajustar '+item.name);
    const edit = document.createElement('button');
    edit.className = 'table-button';
    edit.dataset.edit = item.id;
    edit.textContent = 'Editar ficha';
    edit.setAttribute('aria-label','Editar ficha de '+item.name);
    const publication = item.publishAt === -1 ? 'Borrador' : item.publishAt > Date.now() ? 'Programado: '+dateFormat.format(item.publishAt) : 'Publicado';
    cell(row,publication);
    const promotion = item.promotion;
    cell(row,promotion ? `${promotion.discount}% · ${promotion.starts_at<=Date.now() ? 'Activa' : 'Programada'} · ${dateFormat.format(promotion.starts_at)} a ${dateFormat.format(promotion.ends_at)}` : '—');
    const actions = row.insertCell();
    actions.className = 'row-actions';
    actions.append(action,edit);
    if (item.publishAt!==undefined) {
      const publish = document.createElement('button');
      publish.type = 'button';
      publish.className = 'table-button';
      publish.dataset.publish = item.id;
      publish.textContent = 'Publicación';
      actions.append(publish);
    }
  }
  if (!list.length) cell(stock.insertRow(),'Sin productos para este filtro.').colSpan = 11;

  const movements = el('movement-rows');
  movements.replaceChildren();
  for (const entry of history) {
    const row = movements.insertRow();
    const time = new Date(entry.created_at.replace(' ','T')+'Z');
    for (const value of [dateFormat.format(time),entry.sku,`${entry.old_stock} → ${entry.new_stock}`,`${entry.old_threshold} → ${entry.new_threshold}`,entry.reason,entry.actor]) cell(row,value);
  }
  if (!history.length) cell(movements.insertRow(),'Aún no hay movimientos.').colSpan = 6;
}
async function loadInventory() {
  const data = await api('inventory');
  products = data.products;
  history = data.history;
  render();
}
async function start() {
  const session = await api('session');
  const recovery = session.configured && new URLSearchParams(location.search).get('recover')==='1';
  const signedIn = session.admin && !recovery;
  el('access').hidden = signedIn;
  el('dashboard').hidden = !signedIn;
  if (signedIn) {
    await loadInventory();
    return;
  }
  authMode = recovery ? 'recover' : session.setup ? 'setup' : 'login';
  const canRecover = recovery && session.recover;
  const canLogin = session.configured && !recovery;
  const canSetup = authMode==='setup';
  const form = el('login');
  form.hidden = !canLogin && !canSetup && !canRecover;
  const verify = el('verify-owner');
  verify.hidden = !(!session.configured && !canSetup) && !(recovery && !canRecover);
  verify.href = '/signin-with-chatgpt?return_to='+encodeURIComponent(recovery ? '/admin?recover=1' : '/admin');
  el('recover-link').hidden = !canLogin;
  el('return-login').hidden = !recovery;
  el('auth-title').textContent = recovery ? 'Restablecer acceso' : canSetup ? 'Crea tu acceso' : 'Inventario';
  const descriptions = {
    recover:canRecover ? 'Elige un usuario y una contraseña nueva de al menos 15 caracteres. Se cerrarán las sesiones anteriores.' : 'Verifica tu cuenta propietaria con ChatGPT para restablecer el acceso.',
    setup:'Elige un usuario y una contraseña de al menos 15 caracteres.',
    login:session.configured ? 'Ingresa con tu cuenta de Miralú.' : 'Primero verifica la cuenta propietaria para crear el acceso.'
  };
  el('auth-description').textContent = descriptions[authMode];
  el('login-button').textContent = recovery ? 'Guardar acceso nuevo' : canSetup ? 'Crear cuenta' : 'Entrar';
  form.elements.password.autocomplete = authMode==='login' ? 'current-password' : 'new-password';
  const askCode = Boolean(session.setupCode) && (canSetup || canRecover);
  el('setup-code').hidden = !askCode;
  form.elements.setupCode.disabled = !askCode;
  form.elements.setupCode.required = askCode;
  el('confirm-password').hidden = !canRecover;
  form.elements.passwordConfirmation.disabled = !canRecover;
  form.elements.passwordConfirmation.required = canRecover;
}
const showError = error => {
  el(el('dashboard').hidden ? 'login-status' : 'admin-status').textContent = error.message;
};
el('login').addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const button = el('login-button');
  button.disabled = true;
  el('login-status').textContent = '';
  try {
    const mode = authMode;
    const username = form.elements.username.value;
    const password = form.elements.password.value;
    if (mode==='recover' && form.elements.passwordConfirmation.value!==password) {
      throw new Error('Las contraseñas no coinciden.');
    }
    const setupCode = form.elements.setupCode.disabled ? undefined : form.elements.setupCode.value;
    await api(mode,'POST',{username,password,setupCode});
    form.reset();
    if (mode==='recover') window.history.replaceState(null,'','/admin');
    await start();
    if (mode==='recover') {
      form.elements.username.value = username;
      form.elements.password.focus();
      el('login-status').textContent = 'Acceso actualizado. Ingresa con tus nuevas credenciales.';
    }
  } catch(error) { showError(error); }
  finally { button.disabled = false; }
});
el('logout').addEventListener('click',async ()=>{
  try { await api('logout','POST',{}); await start(); }
  catch(error) { showError(error); }
});
el('stock-search').addEventListener('input',render);
el('stock-filter').addEventListener('change',render);
el('stock-rows').addEventListener('click',event=>{
  const sku = event.target.closest('[data-sku]')?.dataset.sku;
  if (!sku) return;
  selected = products.find(product=>product.id===sku);
  el('adjust-form').reset();
  el('adjust-title').textContent = selected.name;
  el('adjust-threshold').value = selected.threshold;
  el('adjust-status').textContent = `Stock actual: ${selected.stock} unidades.`;
  el('adjust').showModal();
});
el('adjust-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const quantity = el('adjust-quantity').valueAsNumber;
  const type = el('adjust-type').value;
  const stock = type==='set' ? quantity : selected.stock + (type==='add' ? quantity : -quantity);
  button.disabled = true;
  try {
    await api('inventory','PUT',{
      sku:selected.id,version:selected.version,stock,threshold:el('adjust-threshold').valueAsNumber,
      reason:el('adjust-reason').value
    });
    el('adjust').close();
    await loadInventory();
    el('admin-status').textContent = 'Movimiento guardado.';
  } catch(error) {
    if (error.status===409 || error.status===401) {
      el('adjust').close();
      await start().catch(showError);
      showError(error);
    } else {
      el(el('adjust').open ? 'adjust-status' : 'admin-status').textContent = error.message;
    }
  } finally { button.disabled = false; }
});
el('export-csv').addEventListener('click',()=>{
  const rows = [['SKU','Producto','Categoría','Precio normal CLP','Descuento %','Precio vigente CLP','Stock','Mínimo','Estado','Material','Medidas'],
    ...products.map(item=>[item.id,item.name,item.category,item.basePrice,item.discount,item.price,item.stock,item.threshold,statusText[statusClass(item)],item.material,item.measurements])];
  const content = rows.map(row=>row.map(value=>'"'+String(value).replace(/^[=+@\-]/,character=>"'"+character).replaceAll('"','""')+'"').join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF',content],{type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'miralu-inventario.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
start().catch(showError);

const productForm = el('catalog-form');
const discountsForm = el('discount-form');
const discountRows = el('discount-products');
const publicationForm = el('publication-form');
const chileInput = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
const localDate = timestamp => chileInput.format(timestamp).replace(' ','T');
let publishing;
function togglePublicationDate(form) {
  const date = form.elements.publishDate;
  const scheduled = form.elements.publication.value==='scheduled';
  date.disabled = !scheduled;
  date.required = scheduled;
  date.closest('label').hidden = !scheduled;
}
for (const form of [productForm,publicationForm]) {
  form.elements.publication.addEventListener('change',()=>togglePublicationDate(form));
}
el('stock-rows').addEventListener('click',event=>{
  const sku = event.target.closest('[data-publish]')?.dataset.publish;
  if (!sku) return;
  publishing = products.find(item=>item.id===sku);
  publicationForm.reset();
  publicationForm.elements.publication.value = publishing.publishAt===-1 ? 'draft' : publishing.publishAt>Date.now() ? 'scheduled' : 'now';
  if (publishing.publishAt>Date.now()) publicationForm.elements.publishDate.value = localDate(publishing.publishAt);
  togglePublicationDate(publicationForm);
  el('publication-title').textContent = 'Publicación de '+publishing.name;
  el('publication-feedback').textContent = '';
  el('publication-editor').showModal();
});
publicationForm.addEventListener('submit',event=>{
  event.preventDefault();
  return saveCatalogChange(publicationForm,el('publication-editor'),el('publication-feedback'),'publication',{
    sku:publishing.id, publication:publicationForm.elements.publication.value,
    publishDate:publicationForm.elements.publishDate.value
  },'Publicación actualizada.');
});
let editing;
const priceAfterDiscount = (base,discount)=>Math.max(1,Math.round(base*(100-discount)/100));

function renderPricePreview() {
  const base = productForm.elements.basePrice.valueAsNumber;
  const discount = productForm.elements.discount.valueAsNumber;
  el('catalog-preview').textContent = Number.isInteger(base) && base>0 && Number.isInteger(discount) && discount>=0 && discount<=99
    ? 'Precio vigente: '+money.format(priceAfterDiscount(base,discount)) : '';
}
const previewUrls = new Map();
function updatePhotoPreview(i) {
  const preview = el('upload-preview-'+i);
  if (previewUrls.has(i)) {
    URL.revokeObjectURL(previewUrls.get(i));
    previewUrls.delete(i);
  }
  const file = productForm.elements['file'+i].files[0];
  let source = productForm.elements['photo'+i].value.trim();
  if (file) {
    source = URL.createObjectURL(file);
    previewUrls.set(i,source);
  } else if (!/^https:\/\/|^\/media\//.test(source)) {
    source = '';
  }
  preview.hidden = !source;
  if (source) preview.src = source;
  else preview.removeAttribute('src');
}

function openProductEditor(product) {
  editing = product;
  productForm.reset();
  togglePublicationDate(productForm);
  const create = !product;
  const fields = el('new-product-fields');
  fields.hidden = !create;
  fields.disabled = !create;
  el('catalog-title').textContent = create ? 'Nuevo producto' : 'Editar '+product.name;
  el('catalog-submit').textContent = create ? 'Guardar producto' : 'Guardar ficha';
  if (product) {
    for(const field of ['name','description','material','measurements','basePrice','discount','materialType']) {
      productForm.elements.namedItem(field).value = product[field];
    }
  } else {
    productForm.elements.discount.value = 0;
    productForm.elements.publication.value = 'draft';
    togglePublicationDate(productForm);
  }
  if (product) productForm.elements.discount.value = product.regularDiscount ?? product.discount;
  for(let i=1;i<=3;i++) {
    productForm.elements['photo'+i].value = product?.photos[i-1] || '';
    updatePhotoPreview(i);
  }
  el('catalog-feedback').textContent = '';
  renderPricePreview();
  el('catalog-editor').showModal();
}

el('open-new-product').addEventListener('click',()=>openProductEditor(null));
el('stock-rows').addEventListener('click',event=>{
  const sku = event.target.closest('[data-edit]')?.dataset.edit;
  if (sku) openProductEditor(products.find(product=>product.id===sku));
});
for (let i=1;i<=3;i++) {
  productForm.elements['photo'+i].addEventListener('change',()=>updatePhotoPreview(i));
  productForm.elements['file'+i].addEventListener('change',()=>updatePhotoPreview(i));
}
el('catalog-editor').addEventListener('close',()=>{
  for (const url of previewUrls.values()) URL.revokeObjectURL(url);
  previewUrls.clear();
});
productForm.elements.name.addEventListener('change',()=>{
  const sku = productForm.elements.sku;
  if (!editing && !sku.value) {
    sku.value = productForm.elements.name.value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40);
  }
});
productForm.addEventListener('input',renderPricePreview);

async function saveCatalogChange(form,dialog,feedback,endpoint,body,message,method='PUT') {
  const submit = form.querySelector('button');
  submit.disabled = true;
  feedback.textContent = '';
  try {
    await api(endpoint,method,typeof body==='function' ? await body() : body);
    dialog.close();
    await loadInventory();
    el('admin-status').textContent = message;
  } catch (error) {
    if (error.status===401 || (error.status===409 && method==='PUT')) {
      dialog.close();
      await start().catch(showError);
      showError(error);
    } else {
      (dialog.open ? feedback : el('admin-status')).textContent = error.message;
    }
  } finally {
    submit.disabled = false;
  }
}
async function catalogPayload(fields,product) {
  const body = {
    sku:product?.id || fields.sku.value,
    version:product?.priceVersion ?? 0,
    basePrice:fields.basePrice.valueAsNumber,
    discount:fields.discount.valueAsNumber,
    photos:[]
  };
  if (!product) {
    body.category = fields.category.value;
    body.publication = fields.publication.value;
    body.publishDate = fields.publishDate.value;
    body.stock = fields.stock.valueAsNumber;
    body.threshold = fields.threshold.valueAsNumber;
  }
  for(const field of ['name','description','material','measurements']) body[field] = fields.namedItem(field).value;
  body.materialType = fields.namedItem('materialType').value;
  if (!body.name.trim()) throw new Error('Escribe el nombre del producto.');
  for(let i=1;i<=3;i++) {
    const input = fields['file'+i];
    const link = fields['photo'+i];
    const file = input.files[0];
    if (file) {
      if (file.size>4*1024*1024) throw new Error('Cada foto debe pesar hasta 4 MB.');
      el('catalog-feedback').textContent = 'Subiendo foto '+i+'…';
      const response = await fetch('/api/admin/photos',{method:'POST',body:file});
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.message),{status:response.status});
      link.value = data.url;
      input.value = '';
      updatePhotoPreview(i);
    }
    body.photos.push(link.value.trim());
  }
  while (body.photos.at(-1)==='') body.photos.pop();
  return body;
}

productForm.addEventListener('submit',event=>{
  event.preventDefault();
  const product = editing;
  return saveCatalogChange(productForm,el('catalog-editor'),el('catalog-feedback'),'catalog',
    ()=>catalogPayload(productForm.elements,product),
    product ? 'Ficha y precio actualizados.' : 'Producto guardado. Revisa su estado en Publicación.',product ? 'PUT' : 'POST');
});

function updateDiscountPreview() {
  const mode = discountsForm.elements.discountMode.value;
  const discount = discountsForm.elements.discount.valueAsNumber;
  const dates = el('promotion-dates');
  dates.hidden = mode!=='scheduled';
  dates.disabled = dates.hidden;
  el('discount-percent').hidden = mode==='cancel';
  discountsForm.elements.discount.disabled = mode==='cancel';
  el('discount-guidance').textContent = mode==='scheduled'
    ? 'La nueva programación reemplaza una promoción existente en los productos seleccionados. Al terminar, vuelve el precio habitual.'
    : mode==='cancel' ? 'Quita la promoción temporal de los productos seleccionados. Se conserva la rebaja habitual.'
    : 'Usa 0% para quitar la rebaja habitual. Una promoción activa tiene prioridad.';
  const rows = Array.from(discountRows.querySelectorAll('input[type=checkbox]'));
  const count = rows.filter(input=>input.checked).length;
  const valid = mode==='cancel' || (Number.isInteger(discount) && discount>=(mode==='scheduled'?1:0) && discount<=99);
  for (const input of rows) {
    const product = products.find(item=>item.id===input.value);
    const preview = input.closest('label').querySelector('output');
    preview.textContent = input.checked && valid && mode!=='cancel'
      ? money.format(product.price)+' → '+money.format(priceAfterDiscount(product.basePrice,discount))
      : money.format(product.price);
  }
  const all = el('discount-select-all');
  all.checked = rows.length>0 && count===rows.length;
  all.indeterminate = count>0 && count<rows.length;
  const submit = el('apply-discount');
  submit.disabled = !count || !valid;
  submit.textContent = count ? `Aplicar a ${count} ${count===1?'producto':'productos'}` : 'Aplicar rebaja';
}
el('open-discounts').addEventListener('click',()=>{
  discountsForm.reset();
  discountsForm.elements.discount.value = 10;
  discountRows.replaceChildren();
  for (const product of products) {
    const label = document.createElement('label');
    label.className = 'discount-row check-label';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = product.id;
    const name = document.createElement('span');
    name.textContent = product.name;
    const price = document.createElement('output');
    label.append(input,name,price);
    discountRows.append(label);
  }
  el('discount-feedback').textContent = '';
  updateDiscountPreview();
  el('discount-editor').showModal();
});
el('discount-select-all').addEventListener('change',event=>{
  for (const input of discountRows.querySelectorAll('input')) input.checked = event.currentTarget.checked;
});
discountsForm.addEventListener('input',event=>{
  if (event.target.id!=='discount-select-all') updateDiscountPreview();
});
discountsForm.addEventListener('change',updateDiscountPreview);
discountsForm.addEventListener('submit',event=>{
  event.preventDefault();
  const items = Array.from(discountRows.querySelectorAll('input:checked'),input=>{
    const product = products.find(item=>item.id===input.value);
    return {sku:product.id,version:product.priceVersion};
  });
  if (!items.length || el('apply-discount').disabled) return;
  const discount = discountsForm.elements.discount.valueAsNumber;
  const mode = discountsForm.elements.discountMode.value;
  if (mode!=='instant') return saveCatalogChange(discountsForm,el('discount-editor'),el('discount-feedback'),'promotions',{
    skus:items.map(item=>item.sku), discount, cancel:mode==='cancel',
    startsAt:discountsForm.elements.startsAt.value, endsAt:discountsForm.elements.endsAt.value
  },mode==='cancel' ? 'Promoción retirada.' : 'Promoción programada.');
  return saveCatalogChange(discountsForm,el('discount-editor'),el('discount-feedback'),'catalog/discounts',
    {discount,items},`Descuento actualizado en ${items.length} ${items.length===1?'producto':'productos'}.`);
});
