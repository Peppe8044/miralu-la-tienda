'use strict';

// Compra con transferencia: datos de la tienda, formulario del pedido, confirmación y estado del pedido.
let miraluShop = null;

function fieldLabel(text, input) {
  const label = document.createElement('label');
  label.append(text, input);
  return label;
}

function textInput(name, attributes = {}) {
  const input = document.createElement(attributes.multiline ? 'textarea' : 'input');
  input.name = name;
  for (const [key, value] of Object.entries(attributes)) if (key !== 'multiline') input.setAttribute(key, value);
  return input;
}

function deliveryPrice(option) {
  return option.price === null ? 'por pagar' : option.price === 0 ? 'sin costo' : currency.format(option.price);
}

function bankList(bank) {
  const list = document.createElement('dl');
  list.className = 'bank-data';
  for (const [label, value] of [['Banco', bank.bank], ['Tipo de cuenta', bank.accountType], ['Número de cuenta', bank.accountNumber],
    ['Titular', bank.holder], ['RUT', bank.rut], ['Correo para el comprobante', bank.email]]) {
    if (!value) continue;
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  return list;
}

const orderDateTime = new Intl.DateTimeFormat('es-CL', {timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'short'});

function orderConfirmation(order) {
  const box = document.createElement('div');
  box.className = 'order-confirmation';
  const title = document.createElement('h3');
  title.textContent = `Pedido ${order.number}`;
  const intro = document.createElement('p');
  intro.textContent = `Guardamos tus productos hasta el ${orderDateTime.format(order.expiresAt)} (hora de Chile). Transfiere ${currency.format(order.total)}${order.shipping === null ? ' (el envío se paga al recibir)' : ''} e indica ${order.number} en el comentario.`;
  const note = document.createElement('p');
  note.textContent = `Confirmamos el pago cuando vemos el dinero en la cuenta. ${miraluShop?.emails ? 'Te enviamos un correo con este resumen. ' : ''}Guarda tu número de pedido para revisar su estado.`;
  const status = document.createElement('a');
  status.href = `#pedido/${order.number}`;
  status.textContent = 'Ver el estado de mi pedido';
  box.append(title, intro, bankList(order.bank), note, status);
  return box;
}

// messageQuote: si la tienda aún no recibe pedidos en la web, el formulario arma el mensaje para WhatsApp o Instagram.
function orderForm(onDone, messageQuote = null) {
  const form = document.createElement('form');
  form.className = 'order-form';
  form.noValidate = false;
  const heading = document.createElement('h3');
  heading.textContent = 'Tus datos';
  const fields = [
    fieldLabel('Nombre y apellido', textInput('name', {required: '', minlength: '2', maxlength: '80', autocomplete: 'name'})),
    fieldLabel(messageQuote ? 'Correo (opcional)' : 'Correo', textInput('email', {type: 'email', ...(messageQuote ? {} : {required: ''}), maxlength: '160', autocomplete: 'email'})),
    fieldLabel('Teléfono', textInput('phone', {type: 'tel', required: '', minlength: '8', maxlength: '20', autocomplete: 'tel', placeholder: '+56 9 1234 5678'}))
  ];
  const delivery = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Entrega';
  delivery.append(legend);
  for (const [index, option] of miraluShop.shipping.entries()) {
    const radio = textInput('delivery', {type: 'radio', value: option.id, required: ''});
    if (index === 0) radio.checked = true;
    delivery.append(fieldLabel(`${option.label} · ${deliveryPrice(option)}`, radio));
  }
  const address = document.createElement('div');
  address.className = 'order-address';
  address.append(
    fieldLabel('Región', textInput('region', {maxlength: '60', autocomplete: 'address-level1'})),
    fieldLabel('Comuna', textInput('commune', {maxlength: '60', autocomplete: 'address-level2'})),
    fieldLabel('Dirección', textInput('address', {maxlength: '160', autocomplete: 'street-address'}))
  );
  const notes = fieldLabel('Comentarios (opcional)', textInput('notes', {multiline: true, maxlength: '300', rows: '2'}));
  const hours = miraluShop.reservationHours;
  const info = document.createElement('p');
  info.className = 'demo';
  info.textContent = messageQuote
    ? 'Con estos datos armamos tu pedido para enviarlo por WhatsApp o Instagram. Miralú te confirma el costo de envío y la forma de pago.'
    : `Pagas por transferencia. Reservamos tus productos por ${hours} ${hours === 1 ? 'hora' : 'horas'}; si el pago no llega en ese plazo, se liberan.`;
  const submit = document.createElement('button');
  submit.className = 'primary';
  submit.textContent = messageQuote ? 'Armar mi pedido' : 'Confirmar pedido';
  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  form.append(heading, ...fields, delivery, address, notes, info, submit, feedback);

  function syncAddress() {
    const option = miraluShop.shipping.find(item => item.id === form.elements.delivery.value);
    address.hidden = !option?.address;
    for (const input of address.querySelectorAll('input')) input.required = Boolean(option?.address);
  }
  delivery.addEventListener('change', syncAddress);
  syncAddress();

  // Si la clienta inició sesión, sus datos aparecen ya escritos.
  const account = typeof miraluAccount !== 'undefined' ? miraluAccount : null;
  if (account) for (const key of ['name', 'email', 'phone', 'region', 'commune', 'address']) if (account[key]) form.elements[key].value = account[key];

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (messageQuote) {
      const data = Object.fromEntries(new FormData(form));
      const option = miraluShop.shipping.find(item => item.id === data.delivery);
      const price = deliveryPrice(option);
      const buyer = {...data, delivery: option.label.toLowerCase().includes(price) ? option.label : `${option.label} (${price})`, ...(option.address ? {} : {address: ''})};
      onDone(orderActions(orderMessage(messageQuote, catalog, new Date(), buyer)));
      return;
    }
    submit.disabled = true;
    feedback.textContent = 'Reservando tus productos…';
    const data = Object.fromEntries(new FormData(form));
    const items = Object.entries(quantities).filter(([sku]) => catalog.some(product => product.id === sku)).map(([sku, quantity]) => ({sku, quantity}));
    try {
      const order = await requestApi('/api/orders', sendJson('POST', {
        items, delivery: data.delivery,
        customer: {name: data.name, email: data.email, phone: data.phone, region: data.region, commune: data.commune, address: data.address, notes: data.notes}
      }));
      for (const sku of Object.keys(quantities)) delete quantities[sku];
      try { localStorage.removeItem(storageKey); } catch { /* opcional */ }
      await refreshCatalog().catch(() => {});
      onDone(orderConfirmation(order));
    } catch (error) {
      if (error.status === 409) await refreshCatalog().catch(() => {});
      feedback.textContent = error.message;
      submit.disabled = false;
    }
  });
  return form;
}

function statusView(order) {
  const box = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = `Pedido ${order.number}: ${order.statusLabel}`;
  const list = document.createElement('ul');
  for (const item of order.items) {
    const line = document.createElement('li');
    line.textContent = `${item.quantity} × ${item.name}`;
    list.append(line);
  }
  const total = document.createElement('p');
  total.textContent = `Total: ${currency.format(order.total)} · ${order.delivery}`;
  const steps = document.createElement('ol');
  steps.className = 'order-steps';
  for (const event of order.events) {
    const step = document.createElement('li');
    step.textContent = `${event.label} · ${orderDateTime.format(event.at)}`;
    steps.append(step);
  }
  box.append(title, list, total, steps);
  if (order.tracking) {
    const tracking = document.createElement('p');
    tracking.textContent = `Seguimiento: ${order.tracking}`;
    box.append(tracking);
  }
  if (order.bank) {
    const pending = document.createElement('p');
    pending.textContent = `Transfiere antes del ${orderDateTime.format(order.expiresAt)} a:`;
    box.append(pending, bankList(order.bank));
  }
  return box;
}

function openOrderStatus(number = '') {
  const dialog = byId('order-status');
  const form = byId('order-lookup');
  form.elements.number.value = number;
  byId('order-result').replaceChildren();
  if (!dialog.open) dialog.showModal();
  (number ? form.elements.email : form.elements.number).focus();
}

byId('order-lookup').addEventListener('submit', async event => {
  event.preventDefault();
  if (window.miraluApiOrigin && !miraluShop) {
    byId('order-result').textContent = 'Por ahora los pedidos se coordinan por mensaje. Escríbenos por Instagram y te contamos cómo va el tuyo.';
    return;
  }
  const form = event.currentTarget;
  const result = byId('order-result');
  result.textContent = 'Buscando…';
  try {
    const order = await requestApi('/api/orders/lookup', sendJson('POST', {number: form.elements.number.value, email: form.elements.email.value}));
    result.replaceChildren(statusView(order));
  } catch (error) {
    result.textContent = error.message;
  }
});

function routeOrderHash() {
  const match = location.hash.match(/^#pedido(?:\/(MIR-[A-Z0-9]{6}))?$/i);
  if (match) openOrderStatus((match[1] || '').toUpperCase());
}
window.addEventListener('hashchange', routeOrderHash);

async function loadShop() {
  const response = await fetch(apiUrl('/api/shop'));
  if (!response.ok) return;
  miraluShop = await response.json();
  if (miraluShop.whatsapp) {
    miraluContact.whatsapp = miraluShop.whatsapp;
    const link = byId('whatsapp-link');
    link.href = `https://wa.me/${miraluShop.whatsapp}`;
    link.hidden = false;
  }
}
// «Mi pedido» aparece en GitHub Pages solo si el servidor ya recibe pedidos.
if (window.miraluApiOrigin) byId('open-order-status').hidden = true;
loadShop().catch(() => {}).finally(() => {
  if (miraluShop) byId('open-order-status').hidden = false;
  routeOrderHash();
});
