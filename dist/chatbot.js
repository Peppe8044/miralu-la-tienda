'use strict';

// Respuestas del chat. Trabaja solo con reglas y con los datos de la tienda (catálogo, entregas y contacto):
// no usa servicios externos ni tiene costo por mensaje. Si no sabe algo, lo dice y ofrece hablar con una persona.
const chatPlain = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const chatMoney = new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'});
const chatCategories = [
  ['Aros',/\b(aros?|aretes?|argollas?|pendientes)\b/], ['Collares',/\b(collar(es)?|cadenas?|gargantillas?|dijes?)\b/],
  ['Anillos',/\banillos?\b/], ['Pulseras',/\b(pulseras?|brazaletes?)\b/], ['Lentes de sol',/\b(lentes|gafas|anteojos)\b/]
];
const chatMaterials = [['Acero',/\bacero\b/],['Plata',/\bplata\b/],['Oro',/\boro\b/]];
// Palabras que no bastan para reconocer un producto por su nombre.
const chatCommonWords = new Set(['con','sin','para','del','las','los','una','uno','color','dorado','dorada','dorados','doradas','plateado','plateada','mini','set']);

function chatBudget(question) {
  const match = question.match(/(?:menos de|hasta|maximo|bajo|presupuesto(?: de)?|tengo|por)\s*\$?\s*(\d[\d.]*)\s*(mil|lucas|k)?\b/);
  if (!match) return null;
  const amount = Number(match[1].replaceAll('.',''));
  return match[2] || amount<1000 ? amount*1000 : amount;
}

function chatNamedProducts(question,products) {
  const exact = products.filter(product=>question.includes(chatPlain(product.name)));
  if (exact.length) return exact;
  // «Lentes de sol» es una categoría, no el producto «Aros Sol».
  const words = new Set(question.replace(/\b(lentes|gafas|anteojos) de sol\b/g,' ').split(/[^a-z0-9ñ]+/));
  return products.filter(product=>chatPlain(product.name).split(/[^a-z0-9ñ]+/).some(word=>
    word.length>=3 && words.has(word) && !chatCommonWords.has(word) &&
    ![...chatCategories,...chatMaterials].some(([,pattern])=>pattern.test(word))));
}

function chatPrice(product) {
  return chatMoney.format(product.price)+(product.price<product.basePrice ? ` (antes ${chatMoney.format(product.basePrice)})` : '');
}

function chatDescribe(product) {
  const material = product.material || product.exampleSpecs?.material || product.materialType;
  const measurements = product.measurements || product.exampleSpecs?.measurements;
  const stock = !product.stock ? 'Está agotado por ahora.' : product.stock<=3 ? `Quedan ${product.stock} ${product.stock===1 ? 'unidad' : 'unidades'}.` : 'Está disponible.';
  return [`${product.name} cuesta ${chatPrice(product)}. ${stock}`,material ? `Material: ${material.replace(/\.$/,'')}.` : '',
    measurements ? `Medidas: ${measurements.replace(/\.$/,'')}.` : '',product.sample ? 'Es una ficha de muestra.' : ''].filter(Boolean).join(' ');
}

// Enlaces para hablar con una persona: WhatsApp si la tienda ya guardó su número en el panel; si no, Instagram.
function chatContactLinks(contact,message) {
  const whatsapp = whatsappLink(contact.whatsapp,`Hola Miralú, tengo una consulta: ${message}`);
  return [whatsapp ? {label:'Escribir por WhatsApp',href:whatsapp} : {label:'Escribir por Instagram',href:contact.instagram}];
}

function chatReply(message,{products,shop,contact}) {
  const question = chatPlain(message);
  const human = chatContactLinks(contact,message);
  const channel = contact.whatsapp ? 'WhatsApp' : 'Instagram';
  const number = message.toUpperCase().match(/\bMIR-[A-Z0-9]{6}\b/)?.[0];
  // Sin datos de la tienda el servidor todavía no recibe pedidos ni cuentas: todo se coordina por mensaje.
  const byMessage = {text:`Por ahora los pedidos se coordinan por mensaje. Escríbenos por ${channel} y te contamos cómo va el tuyo.`,links:human};
  if (number && !shop) return byMessage;
  if (number) return {text:`Para ver el pedido ${number} necesito confirmar que es tuyo: abre el estado y escribe el correo con que compraste.`,links:[{label:'Ver mi pedido',href:`#pedido/${number}`}]};
  if (/\b(persona|humano|alguien|hablar|whatsapp|instagram|contacto|contactar|telefono|llamar|correo)\b/.test(question)) {
    return {text:`Claro, te atiende una persona de Miralú por ${channel}.`,links:human};
  }
  const named = chatNamedProducts(question,products);
  if (/\b(cambios?|cambiar|devolucion(es)?|devolver|garantia|reembolso)\b/.test(question)) {
    return {text:'Tienes 10 días desde que recibes tu pedido para arrepentirte (derecho a retracto) y 6 meses de garantía legal si la pieza tiene una falla. Revisa las condiciones completas o pregúntale a una persona de Miralú.',links:[{label:'Ver condiciones',href:'condiciones.html#retracto'},...human]};
  }
  if (/\b(mi pedido|mi compra|estado|seguimiento)\b|\b(donde|cuando)\b.*\b(pedido|llega|compra)\b/.test(question)) {
    if (!shop) return byMessage;
    return {text:'Revisa el estado con tu número de pedido (empieza con MIR-) y el correo con que compraste.',links:[{label:'Ver mi pedido',href:'#pedido'}]};
  }
  if (/\b(envios?|enviar|envian|despachos?|despachan|retiros?|retirar|entregas?|region(es)?|courier|starken|chilexpress|blue express)\b/.test(question)) {
    const options = (shop?.shipping || []).map(option=>{
      const price = option.price===null ? 'por pagar al recibir' : option.price===0 ? 'sin costo' : chatMoney.format(option.price);
      return `• ${option.label}${chatPlain(option.label).includes('por pagar') ? '' : `: ${price}`}`;
    });
    return options.length ? {text:`Puedes elegir:\n${options.join('\n')}\nLo eliges al confirmar tu pedido.`} : {text:'Enviamos por courier a todo Chile continental: $5.500 a la zona centro y sur (de Coquimbo a Los Lagos, con la Región Metropolitana) y $9.500 a zonas extremas (de Arica a Atacama, Aysén y Magallanes).',links:[{label:'Ver envíos',href:'condiciones.html#envios'}]};
  }
  if (/\b(pagos?|pagar|transferencias?|transferir|tarjetas?|debito|credito|cuotas?|webpay|efectivo)\b/.test(question)) {
    return shop?.ordersEnabled
      ? {text:`El pago es por transferencia bancaria. Al confirmar el pedido te mostramos los datos y guardamos tus productos por ${shop.reservationHours} horas mientras llega. Por ahora no recibimos tarjetas.`}
      : {text:`Por ahora el pago se coordina por mensaje: revisa tu carrito, arma el pedido y envíalo por ${channel}.`};
  }
  if (/\b(reservas?|reservan|guardan)\b/.test(question) && shop?.ordersEnabled) return {text:`Al confirmar un pedido guardamos tus productos por ${shop.reservationHours} horas. Si la transferencia no llega en ese plazo, vuelven a estar disponibles.`};
  if (/\b(cuenta|registr\w*|contrasena|clave)\b/.test(question)) {
    if (!shop) return {text:`Todavía no hay cuentas de clientas. Puedes armar tu pedido sin registrarte y enviarlo por ${channel}.`,links:human};
    return {text:/contrasena|clave/.test(question) ? `Todavía no se puede recuperar la contraseña desde la página. Escríbenos por ${channel} y te ayudamos.` : 'En «Mi cuenta» puedes guardar tus datos de despacho y ver tus pedidos. También puedes comprar sin cuenta.',
      ...(/contrasena|clave/.test(question) ? {links:human} : {})};
  }
  if (named.length===1) return {text:chatDescribe(named[0]),products:named};
  const category = chatCategories.find(([,pattern])=>pattern.test(question))?.[0];
  if (/\b(medidas?|tallas?|tamanos?|mide|largo|diametro)\b/.test(question) && !named.length) {
    return {text:'Cada ficha trae las medidas y una guía para compararlas con una pieza que ya uses. Dime el nombre del producto y te las muestro.'};
  }
  const material = chatMaterials.find(([,pattern])=>pattern.test(question))?.[0];
  const budget = chatBudget(question);
  const sale = /\b(ofertas?|rebajas?|rebajados?|descuentos?|promocion(es)?)\b/.test(question);
  const wantsProducts = named.length || category || material || budget || sale ||
    /\b(productos?|accesorios?|joyas?|stock|disponib\w*|catalogo|regalos?|regalar|venden|tienen|recomien\w*|muestra\w*|precios?)\b/.test(question);
  if (wantsProducts) {
    const found = (named.length ? named : products).filter(product=>product.stock && (!category || product.category===category) &&
      (!material || product.materialType===material) && (!budget || product.price<=budget) && (!sale || product.price<product.basePrice))
      .sort((a,b)=>a.price-b.price);
    const asked = [category && category.toLowerCase(),material && `de ${material.toLowerCase()}`,budget && `hasta ${chatMoney.format(budget)}`,sale && 'con descuento'].filter(Boolean).join(' ');
    if (!found.length) return {text:`Ahora no tengo productos disponibles${asked ? `: ${asked}` : ''}. Puedo mostrarte otras opciones o puedes preguntarle a una persona.`,links:human};
    const shown = found.slice(0,4);
    return {text:`${asked ? `Encontré ${asked}` : 'Esto está disponible'}:\n${shown.map(product=>`• ${product.name}: ${chatPrice(product)}${product.sample ? ' (muestra)' : ''}`).join('\n')}${found.length>shown.length ? `\nY ${found.length-shown.length} más en la colección.` : ''}`,products:shown};
  }
  if (/\b(compr\w*|carrito|pedidos?|pedir)\b/.test(question)) {
    return {text:shop?.ordersEnabled
      ? `Agrega tus favoritos al carrito, toca «Revisar compra» y completa tus datos. Pagas por transferencia y guardamos tus productos por ${shop.reservationHours} horas.`
      : `Agrega tus favoritos al carrito y toca «Revisar compra». Te armamos el pedido para enviarlo por ${channel}.`};
  }
  if (/\b(gracias|genial|perfecto)\b/.test(question)) return {text:'¡De nada! Si necesitas algo más, escríbeme.'};
  if (/^\W*(hola|buenas|buenos dias|buenas tardes|buenas noches|alo)\b/.test(question)) return {text:'¡Hola! ¿Buscas algo en especial? Puedes decirme, por ejemplo, «aros hasta 12 mil».'};
  return {text:'No estoy seguro de haber entendido. Puedo ayudarte con productos, precios, envíos, pagos y el estado de tu pedido. Si prefieres, te atiende una persona.',links:human};
}
