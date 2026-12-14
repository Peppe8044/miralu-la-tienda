// Resumen de ventas para el panel. Una venta es un pedido con el pago confirmado que no se canceló después,
// y cuenta en el día (hora de Chile) en que se confirmó el pago.
const reportPeriods = [7,30,90];
const chileDay = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
const paidOrders = `SELECT o.number,o.total,MIN(e.at) AS paid_at FROM orders o JOIN order_events e ON e.order_number=o.number AND e.status='paid'
  WHERE o.status IN ('paid','preparing','shipped','delivered') GROUP BY o.number HAVING MIN(e.at)>=?`;

// Los últimos `count` días terminando en `offset` días antes de hoy, del más antiguo al más reciente.
function dayKeys(now,count,offset=0) {
  const [year,month,day] = chileDay.format(now).split('-').map(Number);
  return Array.from({length:count},(_,index)=>new Date(Date.UTC(year,month-1,day-offset-(count-1-index))).toISOString().slice(0,10));
}

function csvCell(value) {
  return '"'+String(value ?? '').replace(/^[=+@\-\t\r]/,character=>"'"+character).replaceAll('"','""')+'"';
}

async function ordersCsv(db,days,now) {
  const wanted = new Set(dayKeys(now,days));
  const since = now-(days+1)*86400000;
  const [{results:orders},{results:items}] = await db.batch([
    db.prepare('SELECT * FROM orders WHERE created_at>=? ORDER BY created_at').bind(since),
    db.prepare('SELECT i.* FROM order_items i JOIN orders o ON o.number=i.order_number WHERE o.created_at>=? ORDER BY i.sku').bind(since)
  ]);
  const rows = [['Pedido','Fecha','Estado','Cliente','Correo','Teléfono','Productos','Subtotal CLP','Envío CLP','Total CLP','Entrega']];
  for (const order of orders) {
    if (!wanted.has(chileDay.format(order.created_at))) continue;
    const customer = JSON.parse(order.customer);
    rows.push([order.number,orderDate.format(order.created_at),orderStatusLabels[order.status],customer.name,customer.email,customer.phone,
      items.filter(item=>item.order_number===order.number).map(item=>`${item.quantity} × ${item.name}`).join(', '),
      order.subtotal,order.shipping ?? 'por pagar',order.total,JSON.parse(order.delivery).label]);
  }
  return new Response('\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n'),{headers:{
    ...commonHeaders,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="miralu-pedidos-${days}-dias.csv"`
  }});
}

async function salesReport(db,days,now) {
  const current = dayKeys(now,days);
  const previous = new Set(dayKeys(now,days,days));
  const since = now-(days*2+1)*86400000;
  const [{results:paid},{results:sold},{results:[pending]},{results:unfinished}] = await db.batch([
    db.prepare(paidOrders).bind(since),
    db.prepare(`SELECT i.sku,i.name,i.quantity,i.unit_price,p.paid_at FROM order_items i JOIN (${paidOrders}) p ON p.number=i.order_number`).bind(since),
    db.prepare('SELECT COUNT(*) AS orders,COALESCE(SUM(total),0) AS total FROM orders WHERE status=\'pending_payment\''),
    db.prepare('SELECT status,created_at FROM orders WHERE status IN (\'cancelled\',\'expired\') AND created_at>=?').bind(since)
  ]);
  const daily = new Map(current.map(date=>[date,{date,total:0,orders:0}]));
  const before = {total:0,orders:0};
  for (const order of paid) {
    const key = chileDay.format(order.paid_at);
    const target = daily.get(key) ?? (previous.has(key) ? before : null);
    if (!target) continue;
    target.total += order.total;
    target.orders++;
  }
  const products = new Map();
  for (const item of sold) {
    if (!daily.has(chileDay.format(item.paid_at))) continue;
    const line = products.get(item.sku) ?? {sku:item.sku,name:item.name,units:0,total:0};
    line.units += item.quantity;
    line.total += item.quantity*item.unit_price;
    products.set(item.sku,line);
  }
  const list = [...daily.values()];
  const total = list.reduce((sum,day)=>sum+day.total,0);
  const orders = list.reduce((sum,day)=>sum+day.orders,0);
  const inPeriod = unfinished.filter(order=>daily.has(chileDay.format(order.created_at)));
  return {
    days, from:current[0], to:current.at(-1),
    sales:{total,orders,average:orders ? Math.round(total/orders) : 0,units:[...products.values()].reduce((sum,line)=>sum+line.units,0)},
    previous:before, pending,
    cancelled:inPeriod.filter(order=>order.status==='cancelled').length,
    expired:inPeriod.filter(order=>order.status==='expired').length,
    daily:list,
    products:[...products.values()].sort((a,b)=>b.units-a.units || b.total-a.total || a.name.localeCompare(b.name,'es')).slice(0,10)
  };
}

async function adminReports(request,env,url,now=Date.now()) {
  if (!await getAdmin(request,env.DB)) return json({message:'Inicia sesión para ver las ventas.'},401);
  if (request.method!=='GET') return json({message:'Solicitud no autorizada.'},403);
  const days = Number(url.searchParams.get('days') ?? 30);
  if (!reportPeriods.includes(days)) return json({message:'Elige un período de 7, 30 o 90 días.'},400);
  await releaseExpiredOrders(env,url.origin,now);
  return url.searchParams.get('format')==='csv' ? ordersCsv(env.DB,days,now) : json(await salesReport(env.DB,days,now));
}
