'use strict';

// Ventas y compras sin terminar en el panel. Usa api(), el(), cell(), money y dateFormat de admin.js, y orderText() de admin-orders.js.
const dayLabel = new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',day:'numeric',month:'short'});
const dayName = new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'});
const compactMoney = value => value>=1000000 ? `$${(value/1000000).toLocaleString('es-CL',{maximumFractionDigits:1})} M` : value>=1000 ? `$${(value/1000).toLocaleString('es-CL',{maximumFractionDigits:1})} mil` : `$${value}`;
const plural = (count,one,many) => `${count} ${count===1 ? one : many}`;
let salesLoaded = false;

function svgNode(tag,attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
}

// Escala con números redondos: 1, 2 o 5 por la potencia de diez que corresponda.
function chartStep(max) {
  const power = 10**Math.floor(Math.log10(max/3));
  return [1,2,5,10].map(factor=>factor*power).find(step=>max/step<=4);
}

function drawSales(daily) {
  const holder = el('sales-chart');
  const max = Math.max(...daily.map(day=>day.total));
  if (!max) {
    holder.replaceChildren(orderText('p','Todavía no hay ventas en este período.'));
    return;
  }
  const width = Math.max(300,Math.round(holder.clientWidth || 640));
  const height = 230;
  const [left,right,top,bottom] = [64,4,14,24];
  const step = chartStep(max);
  const limit = Math.ceil(max/step)*step;
  const y = value => top+(height-top-bottom)*(1-value/limit);
  const slot = (width-left-right)/daily.length;
  const bar = Math.max(1,Math.min(24,slot-2));
  const svg = svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':`Ventas por día, desde el ${dayLabel.format(new Date(daily[0].date))} hasta el ${dayLabel.format(new Date(daily.at(-1).date))}. Los números están en la tabla de abajo.`});
  for (let value=0; value<=limit; value+=step) {
    svg.append(svgNode('line',{class:'chart-grid',x1:left,x2:width-right,y1:y(value),y2:y(value)}));
    const label = svgNode('text',{class:'chart-label',x:left-8,y:y(value)+4,'text-anchor':'end'});
    label.textContent = compactMoney(value);
    svg.append(label);
  }
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  const every = Math.ceil(daily.length/Math.max(2,Math.floor((width-left)/70)));
  daily.forEach((day,index)=>{
    const x = left+slot*index;
    const date = new Date(day.date);
    const hit = svgNode('rect',{class:'chart-slot',x,y:top,width:slot,height:height-top-bottom,'data-day':day.date});
    const show = () => {
      tip.replaceChildren(orderText('b',money.format(day.total)),`${dayName.format(date)} · ${plural(day.orders,'pedido','pedidos')}`);
      tip.hidden = false;
      const half = tip.offsetWidth/2;
      tip.style.left = `${Math.min(Math.max((x+slot/2)/width*holder.clientWidth,half),holder.clientWidth-half)}px`;
    };
    hit.addEventListener('pointerenter',show);
    hit.addEventListener('pointerdown',show);
    svg.append(hit);
    if (day.total) {
      const start = x+(slot-bar)/2;
      const tall = y(0)-y(day.total);
      const round = Math.min(4,bar/2,tall);
      svg.append(svgNode('path',{class:'chart-bar','pointer-events':'none',
        d:`M${start} ${y(0)}v${-(tall-round)}q0 ${-round} ${round} ${-round}h${bar-round*2}q${round} 0 ${round} ${round}v${tall-round}z`}));
    }
    if ((daily.length-1-index)%every===0) {
      const last = index===daily.length-1;
      const label = svgNode('text',{class:'chart-label',x:last ? width-right : x+slot/2,y:height-6,'text-anchor':last ? 'end' : 'middle'});
      label.textContent = dayLabel.format(date);
      svg.append(label);
    }
  });
  svg.addEventListener('pointerleave',()=>{ tip.hidden = true; });
  holder.replaceChildren(svg,tip);
}

function comparison(current,previous,days) {
  if (!previous.total) return current.total ? `Sin ventas en los ${days} días anteriores` : 'Sin ventas para comparar';
  const change = Math.round((current.total-previous.total)/previous.total*100);
  return change===0 ? `Igual que los ${days} días anteriores` : `${change>0 ? '▲' : '▼'} ${Math.abs(change)}% ${change>0 ? 'más' : 'menos'} que los ${days} días anteriores`;
}

async function loadSales() {
  const days = el('sales-period').value;
  el('sales-csv').href = `/api/admin/reports?days=${days}&format=csv`;
  const data = await api('reports?days='+days);
  el('sales-status').textContent = '';
  const lost = [data.cancelled && plural(data.cancelled,'cancelado','cancelados'),data.expired && plural(data.expired,'reserva vencida','reservas vencidas')].filter(Boolean).join(' · ');
  el('sales-metrics').replaceChildren(...[
    ['Total vendido',money.format(data.sales.total),comparison(data.sales,data.previous,data.days)],
    ['Pedidos pagados',data.sales.orders,lost || 'Ninguno cancelado ni vencido'],
    ['Compra promedio',money.format(data.sales.average),plural(data.sales.units,'unidad vendida','unidades vendidas')],
    ['Esperan pago ahora',data.pending.orders,money.format(data.pending.total)]
  ].map(([label,value,note])=>{
    const box = document.createElement('div');
    box.className = 'metric';
    box.append(orderText('b',value),orderText('span',label),orderText('small',note));
    return box;
  }));
  const rows = el('daily-rows');
  rows.replaceChildren();
  for (const day of data.daily.toReversed()) {
    if (!day.orders) continue;
    const row = rows.insertRow();
    for (const value of [dayName.format(new Date(day.date)),money.format(day.total),day.orders]) cell(row,value);
  }
  if (!rows.rows.length) cell(rows.insertRow(),'Sin ventas en este período.').colSpan = 3;
  const top = el('top-rows');
  top.replaceChildren();
  for (const product of data.products) {
    const row = top.insertRow();
    for (const value of [product.name,product.units,money.format(product.total)]) cell(row,value);
  }
  if (!data.products.length) cell(top.insertRow(),'Aquí verás los productos más vendidos.').colSpan = 3;
  drawSales(data.daily);
}

// Un celular chileno escrito sin código de país (9 1234 5678) necesita el 56 para abrir WhatsApp.
function whatsappNumber(phone) {
  const digits = phone.replace(/\D/g,'').replace(/^0+/,'');
  return digits.length===9 && digits.startsWith('9') ? '56'+digits : digits;
}

function cartActions(cart) {
  const actions = [];
  if (cart.message) {
    const whatsapp = orderText('a','Abrir WhatsApp','table-button');
    whatsapp.href = `https://wa.me/${whatsappNumber(cart.phone)}?text=${encodeURIComponent(cart.message)}`;
    whatsapp.target = '_blank';
    whatsapp.rel = 'noopener';
    const mail = orderText('a','Abrir correo','table-button');
    mail.href = `mailto:${encodeURIComponent(cart.email)}?subject=${encodeURIComponent('Tu carrito en Miralú')}&body=${encodeURIComponent(cart.message)}`;
    const copy = orderText('button','Copiar mensaje','table-button');
    copy.type = 'button';
    copy.addEventListener('click',async()=>{
      try {
        await navigator.clipboard.writeText(cart.message);
        el('carts-status').textContent = `Mensaje para ${cart.name} copiado.`;
      } catch {
        el('carts-status').textContent = cart.message;
      }
    });
    actions.push(whatsapp,mail,copy);
  }
  const mark = orderText('button',cart.contactedAt ? 'Marcar sin contactar' : 'Marcar contactada','table-button');
  mark.type = 'button';
  mark.addEventListener('click',async()=>{
    let result = cart.contactedAt ? `${cart.name} vuelve a quedar por contactar.` : `${cart.name} quedó como contactada.`;
    try { await api('carts','PUT',{customerId:cart.customerId,updatedAt:cart.updatedAt,contacted:!cart.contactedAt}); } catch (error) { result = error.message; }
    await loadCarts();
    el('carts-status').textContent = result;
  });
  return [...actions,mark];
}

async function loadCarts() {
  const data = await api('carts?hours='+el('carts-hours').value);
  el('carts-status').textContent = '';
  const rows = el('cart-rows');
  rows.replaceChildren();
  for (const cart of data.carts) {
    const row = rows.insertRow();
    const customer = row.insertCell();
    customer.append(orderText('div',cart.name),orderText('div',`${cart.email} · ${cart.phone}`,'order-detail'));
    const items = row.insertCell();
    for (const item of cart.items) items.append(orderText('div',`${item.quantity} × ${item.name}${item.available ? '' : ' (sin stock suficiente)'}`));
    cell(row,money.format(cart.total)).className = 'nowrap';
    cell(row,dateFormat.format(cart.updatedAt));
    cell(row,cart.contactedAt ? `Contactada el ${dateFormat.format(cart.contactedAt)}` : 'Por contactar');
    const actions = document.createElement('div');
    actions.className = 'order-actions';
    actions.append(...cartActions(cart));
    row.insertCell().append(actions);
  }
  if (!data.carts.length) cell(rows.insertRow(),'No hay compras sin terminar en este plazo.').colSpan = 6;
}

const showSalesError = id => error => { el(id).textContent = error.message; };
const refreshSales = () => loadSales().catch(showSalesError('sales-status'));
const refreshCarts = () => loadCarts().catch(showSalesError('carts-status'));
el('sales-period').addEventListener('change',refreshSales);
el('reload-sales').addEventListener('click',refreshSales);
el('carts-hours').addEventListener('change',refreshCarts);
el('reload-carts').addEventListener('click',refreshCarts);
document.addEventListener('miralu:orders',()=>{ refreshSales(); refreshCarts(); });

function startSales() {
  if (salesLoaded || el('dashboard').hidden) return;
  salesLoaded = true;
  refreshSales();
  refreshCarts();
}
new MutationObserver(startSales).observe(el('dashboard'),{attributes:true,attributeFilter:['hidden']});
startSales();
