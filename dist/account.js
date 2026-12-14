'use strict';

// Cuenta de clienta: registro, inicio de sesión, datos guardados y pedidos.
let miraluAccount = null;
let miraluAccountOrders = [];

function accountField(text, name, attributes = {}) {
  return fieldLabel(text, textInput(name, attributes));
}

function followUpField(checked) {
  const input = textInput('followUp', {type: 'checkbox'});
  input.checked = checked;
  const label = document.createElement('label');
  label.className = 'check-line';
  label.append(input, 'Acepto que Miralú guarde mi carrito y me escriba si dejo una compra sin terminar (opcional).');
  return label;
}

const accountData = form => ({...Object.fromEntries(new FormData(form)), ...(form.elements.followUp ? {followUp: form.elements.followUp.checked} : {})});

// Guarda el carrito en la cuenta solo si la clienta lo aceptó. El servidor vuelve a comprobar ese permiso.
let cartTimer;
function syncCart() {
  clearTimeout(cartTimer);
  if (!miraluAccount?.followUp) return;
  cartTimer = setTimeout(() => {
    if (!catalog.length) return;
    const items = Object.entries(quantities).filter(([sku]) => catalog.some(product => product.id === sku)).map(([sku, quantity]) => ({sku, quantity}));
    requestApi('/api/account/cart', sendJson('PUT', {items})).catch(() => {});
  }, 800);
}

function accountMessage() {
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  return message;
}

function accountForm(kind) {
  const form = document.createElement('form');
  form.className = 'order-form';
  const register = kind === 'register';
  form.append(
    ...(register ? [accountField('Nombre y apellido', 'name', {required: '', minlength: '2', maxlength: '80', autocomplete: 'name'})] : []),
    accountField('Correo', 'email', {type: 'email', required: '', maxlength: '160', autocomplete: 'email'}),
    ...(register ? [accountField('Teléfono', 'phone', {type: 'tel', required: '', minlength: '8', maxlength: '20', autocomplete: 'tel', placeholder: '+56 9 1234 5678'})] : []),
    accountField(register ? 'Contraseña (10 caracteres o más)' : 'Contraseña', 'password', {type: 'password', required: '', minlength: register ? '10' : '1', maxlength: '128', autocomplete: register ? 'new-password' : 'current-password'})
  );
  if (register) {
    const address = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = 'Dirección de despacho (opcional)';
    address.append(legend,
      accountField('Región', 'region', {maxlength: '60', autocomplete: 'address-level1'}),
      accountField('Comuna', 'commune', {maxlength: '60', autocomplete: 'address-level2'}),
      accountField('Dirección', 'address', {maxlength: '160', autocomplete: 'street-address'}));
    const privacy = document.createElement('p');
    privacy.className = 'demo';
    privacy.textContent = 'Usamos tus datos solo para tus pedidos y el despacho. Si aceptas el seguimiento, también para ayudarte a terminar una compra. Puedes cambiarlo cuando quieras en «Mis datos».';
    form.append(address, followUpField(false), privacy);
  }
  const submit = document.createElement('button');
  submit.className = 'primary';
  submit.textContent = register ? 'Crear cuenta' : 'Ingresar';
  const feedback = accountMessage();
  form.append(submit, feedback);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    feedback.textContent = '';
    try {
      const body = await requestApi(register ? '/api/account/register' : '/api/account/login', sendJson('POST', accountData(form)));
      setAccount(body);
      renderAccount();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}

function signedOutView() {
  const box = document.createElement('div');
  const intro = document.createElement('p');
  intro.textContent = 'Con tu cuenta guardas tus datos de despacho y ves tus pedidos.';
  const tabs = document.createElement('div');
  tabs.className = 'filters';
  const holder = document.createElement('div');
  const show = kind => {
    for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    holder.replaceChildren(accountForm(kind));
  };
  for (const [kind, label] of [['login', 'Ingresar'], ['register', 'Crear cuenta']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = kind;
    button.textContent = label;
    button.addEventListener('click', () => show(kind));
    tabs.append(button);
  }
  const forgot = document.createElement('p');
  forgot.className = 'demo';
  forgot.textContent = '¿Olvidaste tu contraseña? Escríbenos por Instagram y te ayudamos.';
  box.append(intro, tabs, holder, forgot);
  show('login');
  return box;
}

function signedInView() {
  const box = document.createElement('div');
  const hello = document.createElement('p');
  hello.textContent = `Hola, ${miraluAccount.name}. Tus datos se completan solos al hacer un pedido.`;
  const ordersTitle = document.createElement('h3');
  ordersTitle.textContent = 'Mis pedidos';
  const orders = document.createElement('ul');
  orders.className = 'account-orders';
  for (const order of miraluAccountOrders) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `#pedido/${order.number}`;
    link.textContent = `${order.number} · ${order.statusLabel} · ${currency.format(order.total)}`;
    item.append(link);
    orders.append(item);
  }
  if (!miraluAccountOrders.length) orders.append(Object.assign(document.createElement('li'), {textContent: 'Todavía no tienes pedidos con esta cuenta.'}));
  const dataTitle = document.createElement('h3');
  dataTitle.textContent = 'Mis datos';
  const form = document.createElement('form');
  form.className = 'order-form';
  form.append(
    accountField('Nombre y apellido', 'name', {required: '', minlength: '2', maxlength: '80', autocomplete: 'name'}),
    accountField('Teléfono', 'phone', {type: 'tel', required: '', minlength: '8', maxlength: '20', autocomplete: 'tel'}),
    accountField('Región', 'region', {maxlength: '60', autocomplete: 'address-level1'}),
    accountField('Comuna', 'commune', {maxlength: '60', autocomplete: 'address-level2'}),
    accountField('Dirección', 'address', {maxlength: '160', autocomplete: 'street-address'})
  );
  for (const key of ['name', 'phone', 'region', 'commune', 'address']) form.elements[key].value = miraluAccount[key] || '';
  form.append(followUpField(miraluAccount.followUp));
  const save = document.createElement('button');
  save.className = 'primary';
  save.textContent = 'Guardar mis datos';
  const feedback = accountMessage();
  form.append(save, feedback);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    try {
      const body = await requestApi('/api/account', sendJson('PUT', accountData(form)));
      miraluAccount = body.customer;
      if (Object.keys(quantities).length) syncCart();
      feedback.textContent = 'Datos guardados.';
    } catch (error) {
      feedback.textContent = error.message;
    }
  });
  const logout = document.createElement('button');
  logout.type = 'button';
  logout.className = 'plain';
  logout.textContent = 'Cerrar sesión';
  logout.addEventListener('click', async () => {
    await requestApi('/api/account/logout', sendJson('POST', {})).catch(() => {});
    setAccount({customer: null});
    renderAccount();
  });
  box.append(hello, ordersTitle, orders, dataTitle, form, logout);
  return box;
}

function setAccount(body) {
  miraluAccount = body.customer || null;
  miraluAccountOrders = body.orders || [];
  byId('open-account').textContent = miraluAccount ? `Hola, ${miraluAccount.name.split(' ')[0]}` : 'Mi cuenta';
  if (Object.keys(quantities).length) syncCart();
}

function renderAccount() {
  byId('account-body').replaceChildren(miraluAccount ? signedInView() : signedOutView());
}

byId('open-account').addEventListener('click', () => {
  renderAccount();
  byId('account').showModal();
});

// Al abrir un pedido desde la cuenta, el correo ya va escrito.
byId('account-body').addEventListener('click', event => {
  if (!event.target.closest('a[href^="#pedido/"]')) return;
  byId('account').close();
  setTimeout(() => { if (miraluAccount) byId('order-lookup').elements.email.value = miraluAccount.email; }, 0);
});

document.addEventListener('miralu:bag', syncCart);
// En GitHub Pages la sesión no puede viajar al servidor, que está en otro dominio: ahí no se ofrecen cuentas.
if (window.miraluApiOrigin) byId('open-account').hidden = true;
else requestApi('/api/account').then(setAccount).catch(() => {});
