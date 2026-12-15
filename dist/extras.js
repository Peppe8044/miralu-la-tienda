'use strict';

async function requestApi(path, options) {
  const response = await fetch(apiUrl(path),options);
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.message || 'No se pudo completar la operación.'),{status:response.status});
  return body;
}
const sendJson = (method, value) => ({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});

byId('review-order').addEventListener('click',async event => {
  const button = event.currentTarget;
  const feedback = byId('order-review');
  button.disabled = true;
  feedback.textContent = 'Revisando precios y disponibilidad…';
  try {
    const items = Object.entries(quantities).filter(([sku])=>catalog.some(product=>product.id===sku))
      .map(([sku,quantity])=>({sku,quantity}));
    // Las fichas de la vitrina se calculan aquí; el resto lo valida el servidor.
    const isLocal = sku => catalog.find(product=>product.id===sku)?.local;
    const remoteItems = items.filter(item=>!isLocal(item.sku));
    const localLines = items.filter(item=>isLocal(item.sku)).map(item=>{
      const product = catalog.find(entry=>entry.id===item.sku);
      if (item.quantity>product.stock) throw Object.assign(new Error(`Solo quedan ${product.stock} unidades de ${product.name}.`),{status:409});
      return {sku:product.id,name:product.name,quantity:item.quantity,unitPrice:product.price,basePrice:product.basePrice,discount:0,lineTotal:item.quantity*product.price};
    });
    const remote = remoteItems.length ? await requestApi('/api/checkout',sendJson('POST',{items:remoteItems})) : {items:[],subtotal:0,savings:0};
    const quote = {...remote,currency:'CLP',items:[...remote.items,...localLines],subtotal:remote.subtotal+localLines.reduce((sum,line)=>sum+line.lineTotal,0)};
    const updated = quote.items.some(item=>catalog.find(product=>product.id===item.sku)?.price!==item.unitPrice);
    if (updated) await refreshCatalog().catch(()=>{});
    const summary = document.createElement('p');
    summary.className = 'demo';
    const validated = `Productos validados: ${quote.items.reduce((sum,item)=>sum+item.quantity,0)}. Subtotal: ${currency.format(quote.subtotal)}. ${quote.savings ? `Ahorro: ${currency.format(quote.savings)}. ` : ''}`;
    if (miraluShop?.ordersEnabled && !localLines.length) {
      summary.textContent = validated + 'Completa tus datos para reservar tu pedido.';
      feedback.replaceChildren(summary,orderForm(confirmation=>feedback.replaceChildren(confirmation)));
    } else {
      summary.textContent = validated + `El pago todavía no se hace en la web: ${miraluShop?.shipping?.length ? 'completa tus datos y envía' : 'copia y envía'} tu pedido a Miralú para coordinar despacho y pago.`;
      const next = miraluShop?.shipping?.length ? orderForm(actions=>feedback.replaceChildren(summary,actions),quote) : orderActions(orderMessage(quote,catalog));
      feedback.replaceChildren(summary,next);
    }
  } catch (error) {
    if (error.status === 409) await refreshCatalog().catch(()=>{});
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function orderActions(text) {
  const box = document.createElement('div');
  box.className = 'order-send';
  const label = document.createElement('label');
  label.textContent = 'Tu pedido para enviar';
  const message = document.createElement('textarea');
  message.readOnly = true;
  message.rows = Math.min(10,text.split('\n').length+1);
  message.value = text;
  label.append(message);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'primary';
  copy.textContent = 'Copiar pedido';
  copy.addEventListener('click',async()=>{
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Pedido copiado';
    } catch {
      message.select();
      copy.textContent = 'Selecciona el texto y cópialo';
    }
  });
  const instagram = document.createElement('a');
  instagram.href = miraluContact.instagram;
  instagram.target = '_blank';
  instagram.rel = 'noopener';
  instagram.textContent = 'Enviar por Instagram';
  box.append(label,copy,instagram);
  const whatsapp = whatsappLink(miraluContact.whatsapp,text);
  if (whatsapp) {
    const link = document.createElement('a');
    link.href = whatsapp;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Enviar por WhatsApp';
    box.append(link);
  }
  return box;
}

function chatBubble(text,className) {
  const bubble = document.createElement('p');
  if (className) bubble.className = className;
  bubble.textContent = text;
  return bubble;
}

function askChat(message) {
  const text = message.trim();
  if (!text) return;
  const messages = byId('messages');
  const reply = chatReply(text,{products:catalog,shop:miraluShop,contact:miraluContact});
  messages.append(chatBubble(text,'sent'),chatBubble(reply.text));
  const actions = document.createElement('div');
  actions.className = 'chat-actions';
  for (const product of reply.products || []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.detail = product.id;
    button.textContent = `Ver ${product.name}`;
    actions.append(button);
  }
  for (const {label,href} of reply.links || []) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    if (!href.startsWith('#')) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    actions.append(link);
  }
  if (actions.children.length) messages.append(actions);
  messages.scrollTop = messages.scrollHeight;
}

byId('open-chat').addEventListener('click',()=>byId('chat').showModal());
byId('chat-form').addEventListener('submit',event=>{
  event.preventDefault();
  const input = byId('chat-input');
  askChat(input.value);
  input.value = '';
});
byId('chat').addEventListener('click',event=>{
  const question = event.target.closest('[data-question]')?.dataset.question;
  if (question) askChat(question);
  // El estado del pedido se abre en su propia ventana.
  if (event.target.closest('a[href^="#pedido"]')) byId('chat').close();
});
