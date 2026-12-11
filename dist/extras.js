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
    const quote = await requestApi('/api/checkout',sendJson('POST',{items}));
    const updated = quote.items.some(item=>catalog.find(product=>product.id===item.sku)?.price!==item.unitPrice);
    if (updated) await refreshCatalog().catch(()=>{});
    const summary = document.createElement('p');
    summary.className = 'demo';
    summary.textContent = `Productos validados: ${quote.items.reduce((sum,item)=>sum+item.quantity,0)}. Subtotal: ${currency.format(quote.subtotal)}. ${quote.savings ? `Ahorro: ${currency.format(quote.savings)}. ` : ''}El pago y el despacho están pendientes de configuración.`;
    feedback.replaceChildren(summary);
  } catch (error) {
    if (error.status === 409) await refreshCatalog().catch(()=>{});
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function chatbotReply(message) {
  const question = normalize(message);
  const matched = catalog.find(product=>question.includes(normalize(product.name)));
  if (matched) {
    return `${matched.name} · ${currency.format(matched.price)}. ${matched.stock ? (matched.sample ? 'Disponible en el catálogo de muestra.' : 'Disponible.') : 'Agotado.'}`;
  }
  if (/envio|despacho|retiro/.test(question)) return 'Las opciones de despacho están por confirmar. Puedes consultar directamente por Instagram.';
  if (/pago|compra|carrito|pedido/.test(question)) return 'Agrega tus favoritos al carrito y selecciona Revisar compra para validar el stock y el subtotal. El pago está pendiente de configuración.';
  const category = categories.find(name=>name!=='Todo' && question.includes(normalize(name)));
  if (category || /producto|accesorio|stock|disponib|catalogo/.test(question)) {
    const available = catalog.filter(product=>product.stock && (!category || category===product.category));
    return available.length ? 'Disponibles: ' + available.map(product=>product.name+(product.sample ? ' (muestra)' : '')).join(', ') + '.' : 'No encuentro productos disponibles para esa consulta.';
  }
  return 'Puedo ayudarte con productos, stock, carrito y envíos. Si buscas otra cosa, escríbenos por Instagram.';
}

function askChat(message) {
  const text = message.trim();
  if (!text) return;
  const messages = byId('messages');
  const sent = document.createElement('p');
  sent.className = 'sent';
  sent.textContent = text;
  const reply = document.createElement('p');
  reply.textContent = chatbotReply(text);
  messages.append(sent,reply);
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
});
