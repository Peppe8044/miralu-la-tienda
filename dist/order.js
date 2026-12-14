'use strict';

// Datos de contacto para enviar el pedido. El número de WhatsApp queda vacío hasta que Miralú lo confirme.
const miraluContact = {instagram:'https://www.instagram.com/miralu.design/', whatsapp:''};

// buyer (opcional): datos de la compradora y la entrega, para que el pedido por mensaje llegue completo.
function orderMessage(quote, catalogItems, when = new Date(), buyer = null) {
  const money = new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'});
  const date = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(when);
  const lines = quote.items.map(item => {
    const name = catalogItems.find(product=>product.id===item.sku)?.name || item.name || item.sku;
    return `- ${item.quantity} × ${name} (${item.sku}): ${money.format(item.lineTotal)}`;
  });
  return [
    'Hola Miralú, quiero hacer este pedido:',
    ...lines,
    `Subtotal: ${money.format(quote.subtotal)}`,
    ...(quote.savings ? [`Ahorro incluido: ${money.format(quote.savings)}`] : []),
    ...(buyer ? [
      '',
      `Nombre: ${buyer.name}`,
      `Teléfono: ${buyer.phone}`,
      ...(buyer.email ? [`Correo: ${buyer.email}`] : []),
      `Entrega: ${buyer.delivery}`,
      ...(buyer.address ? [`Dirección: ${buyer.address}, ${buyer.commune}, ${buyer.region}`] : []),
      ...(buyer.notes ? [`Comentarios: ${buyer.notes}`] : []),
      ''
    ] : []),
    `Precios y stock revisados en la web el ${date}.`,
    buyer ? '¿Me confirman disponibilidad, costo de envío y forma de pago?' : '¿Me confirman disponibilidad, despacho y forma de pago?'
  ].join('\n');
}

function whatsappLink(number, text) {
  const digits = String(number || '').replace(/\D/g,'');
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '';
}
