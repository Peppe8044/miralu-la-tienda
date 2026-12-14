'use strict';

// Pedidos, correos por enviar y datos de la tienda en el panel. Usa api(), el(), money y dateFormat de admin.js.
const orderActionsByStatus = {
  pending_payment:[['confirm_payment','Confirmar pago'],['cancel','Cancelar']],
  expired:[['confirm_payment','Confirmar pago tardío']],
  paid:[['prepare','En preparación'],['ship','Despachar'],['cancel','Cancelar']],
  preparing:[['ship','Despachar'],['cancel','Cancelar']],
  shipped:[['deliver','Marcar entregado']]
};
let shopVersion = 0;
let ordersLoaded = false;

function orderText(tag,text,className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function changeOrder(order,action) {
  const body = {number:order.number,action,version:order.version};
  if (action==='ship') {
    const tracking = prompt(`Empresa y número de seguimiento del pedido ${order.number}`, order.tracking || '');
    if (tracking===null) return;
    body.tracking = tracking;
  }
  if (action==='cancel' && !confirm(`¿Cancelar el pedido ${order.number}? El stock vuelve al inventario y la clienta recibe un aviso.`)) return;
  if (action==='confirm_payment' && !confirm(`¿Confirmas que ${money.format(order.total)} del pedido ${order.number} ya está acreditado en la cuenta?`)) return;
  el('orders-status').textContent = 'Guardando…';
  try {
    const result = await api('orders','PUT',body);
    el('orders-status').textContent = `Pedido ${result.number}: ${result.statusLabel}.`;
    document.dispatchEvent(new Event('miralu:orders'));
  } catch (error) {
    el('orders-status').textContent = error.message;
  }
  await loadOrders();
}

async function loadOrders() {
  const filter = el('order-filter').value;
  const data = await api('orders'+(filter ? '?status='+encodeURIComponent(filter) : ''));
  const select = el('order-filter');
  if (select.options.length===1) {
    for (const [value,label] of Object.entries(data.labels)) select.add(new Option(label,value));
  }
  const rows = el('order-rows');
  rows.replaceChildren();
  for (const order of data.orders) {
    const row = rows.insertRow();
    cell(row,order.number);
    cell(row,dateFormat.format(order.created_at));
    const customer = row.insertCell();
    customer.append(orderText('div',order.customer.name),
      orderText('div',`${order.customer.email} · ${order.customer.phone}`,'order-detail'));
    if (order.customer.address) customer.append(orderText('div',`${order.customer.address}, ${order.customer.commune}, ${order.customer.region}`,'order-detail'));
    if (order.customer.notes) customer.append(orderText('div','Notas: '+order.customer.notes,'order-detail'));
    cell(row,order.items.map(item=>`${item.quantity} × ${item.name}`).join(', '));
    cell(row,money.format(order.total)+(order.shipping===null ? ' + envío por pagar' : ''));
    cell(row,order.delivery.label);
    const status = row.insertCell();
    status.append(orderText('div',order.statusLabel));
    if (order.status==='pending_payment') status.append(orderText('div','Reserva hasta '+dateFormat.format(order.expires_at),'order-detail'));
    if (order.tracking) status.append(orderText('div','Seguimiento: '+order.tracking,'order-detail'));
    const actions = row.insertCell();
    actions.className = 'order-actions';
    for (const [action,label] of orderActionsByStatus[order.status] || []) {
      const button = orderText('button',label,'table-button');
      button.type = 'button';
      button.addEventListener('click',()=>changeOrder(order,action));
      actions.append(button);
    }
  }
  if (!data.orders.length) rows.insertRow().insertCell().textContent = 'Todavía no hay pedidos con ese estado.';
  await loadEmails();
}

async function loadEmails() {
  const data = await api('emails');
  el('emails-note').textContent = data.automatic
    ? 'Los correos se envían solos. Aquí quedan los que todavía no salen.'
    : 'Todavía no hay un servicio de correo configurado. Abre cada correo en tu programa de correo, envíalo y márcalo como enviado.';
  const rows = el('email-rows');
  rows.replaceChildren();
  for (const email of data.emails) {
    const row = rows.insertRow();
    cell(row,email.order_number);
    cell(row,email.recipient);
    cell(row,email.subject+(email.last_error ? ` (último error: ${email.last_error})` : ''));
    const actions = row.insertCell();
    actions.className = 'order-actions';
    const open = orderText('a','Abrir en mi correo','table-button');
    open.href = `mailto:${encodeURIComponent(email.recipient)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
    const done = orderText('button','Marcar como enviado','table-button');
    done.type = 'button';
    done.addEventListener('click',async()=>{
      try { await api('emails','PUT',{id:email.id}); } catch (error) { el('orders-status').textContent = error.message; }
      await loadEmails();
    });
    actions.append(open,done);
  }
  if (!data.emails.length) rows.insertRow().insertCell().textContent = 'No hay correos pendientes.';
}

function shippingRow(option = {id:'',label:'',price:null,address:true}) {
  const row = document.createElement('div');
  row.className = 'shipping-row';
  row.dataset.id = option.id;
  const label = document.createElement('input');
  label.value = option.label;
  label.maxLength = 120;
  label.required = true;
  label.setAttribute('aria-label','Nombre de la forma de entrega');
  const price = document.createElement('input');
  price.type = 'number';
  price.min = '0';
  price.max = '1000000';
  price.value = option.price ?? '';
  price.placeholder = 'Por pagar';
  price.setAttribute('aria-label','Costo en CLP; vacío si se paga al recibir');
  const address = document.createElement('input');
  address.type = 'checkbox';
  address.checked = option.address;
  const addressLabel = document.createElement('label');
  addressLabel.className = 'inline';
  addressLabel.append(address,'Pide dirección');
  const remove = orderText('button','Quitar','plain');
  remove.type = 'button';
  remove.addEventListener('click',()=>row.remove());
  row.append(label,price,addressLabel,remove);
  return row;
}

function slug(text,used) {
  let base = text.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,24) || 'entrega';
  if (base.length<2) base += '-1';
  let id = base;
  for (let i=2; used.has(id); i++) id = `${base}-${i}`;
  used.add(id);
  return id;
}

async function loadShopSettings() {
  const settings = await api('shop');
  shopVersion = settings.version;
  const form = el('shop-form');
  for (const key of ['bank','accountType','accountNumber','holder','rut']) form.elements[key].value = settings.bank[key] || '';
  form.elements.bankEmail.value = settings.bank.email || '';
  form.elements.reservationHours.value = settings.reservationHours;
  form.elements.notifyEmail.value = settings.notifyEmail;
  form.elements.whatsapp.value = settings.whatsapp ? '+'+settings.whatsapp : '';
  el('shipping-rows').replaceChildren(...settings.shipping.map(shippingRow));
  el('shop-status').textContent = settings.bankReady ? 'La tienda recibe pedidos con transferencia.' : 'Completa los datos bancarios para empezar a recibir pedidos en la web.';
}

el('add-shipping').addEventListener('click',()=>el('shipping-rows').append(shippingRow()));
el('shop-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const used = new Set();
  const shipping = Array.from(el('shipping-rows').children,row=>{
    const [label,price,address] = row.querySelectorAll('input');
    const id = row.dataset.id && !used.has(row.dataset.id) ? (used.add(row.dataset.id),row.dataset.id) : slug(label.value,used);
    return {id,label:label.value,price:price.value==='' ? null : Number(price.value),address:address.checked};
  });
  el('shop-status').textContent = 'Guardando…';
  try {
    await api('shop','PUT',{
      bank:{bank:form.elements.bank.value,accountType:form.elements.accountType.value,accountNumber:form.elements.accountNumber.value,
        holder:form.elements.holder.value,rut:form.elements.rut.value,email:form.elements.bankEmail.value},
      reservationHours:Number(form.elements.reservationHours.value),notifyEmail:form.elements.notifyEmail.value,
      whatsapp:form.elements.whatsapp.value,shipping,version:shopVersion
    });
    await loadShopSettings();
    el('shop-status').textContent = 'Datos guardados. '+el('shop-status').textContent;
  } catch (error) {
    el('shop-status').textContent = error.message;
  }
});
el('order-filter').addEventListener('change',()=>loadOrders().catch(error=>{ el('orders-status').textContent = error.message; }));
el('reload-orders').addEventListener('click',()=>loadOrders().catch(error=>{ el('orders-status').textContent = error.message; }));

function startOrders() {
  if (ordersLoaded || el('dashboard').hidden) return;
  ordersLoaded = true;
  Promise.all([loadOrders(),loadShopSettings()]).catch(error=>{ el('orders-status').textContent = error.message; });
}
new MutationObserver(startOrders).observe(el('dashboard'),{attributes:true,attributeFilter:['hidden']});
startOrders();
