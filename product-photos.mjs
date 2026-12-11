const photoPath = /^\/media\/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(?:jpg|png|webp))$/;
const photoLimit = 4 * 1024 * 1024;

function imageType(bytes) {
  const starts = signature => signature.every((byte,index)=>bytes[index]===byte);
  if (starts([255,216,255])) return {ext:'jpg',type:'image/jpeg'};
  if (starts([137,80,78,71,13,10,26,10])) return {ext:'png',type:'image/png'};
  if (starts([82,73,70,70]) && [87,69,66,80].every((byte,index)=>bytes[index+8]===byte)) {
    return {ext:'webp',type:'image/webp'};
  }
  return null;
}

async function adminPhoto(request,env,url) {
  if (request.method!=='POST' || request.headers.get('Origin')!==url.origin) {
    return json({message:'Solicitud no autorizada.'},403);
  }
  if (!await getAdmin(request,env.DB)) return json({message:'Inicia sesión para subir fotos.'},401);
  if (!env.PRODUCT_PHOTOS) return json({message:'El almacenamiento de fotos no está disponible.'},503);
  if (!request.body || Number(request.headers.get('Content-Length'))>photoLimit) {
    return json({message:'La foto debe pesar hasta 4 MB.'},413);
  }
  const reader = request.body.getReader();
  const parts = [];
  let length = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length>photoLimit) {
      await reader.cancel();
      return json({message:'La foto debe pesar hasta 4 MB.'},413);
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part,offset);
    offset += part.byteLength;
  }
  const image = imageType(bytes);
  if (!image) return json({message:'Selecciona una imagen JPG, PNG o WebP.'},415);
  const key = crypto.randomUUID()+'.'+image.ext;
  await env.PRODUCT_PHOTOS.put(key,bytes,{httpMetadata:{contentType:image.type}});
  return json({url:'/media/'+key},201);
}

async function servePhoto(request,env,key) {
  if (!['GET','HEAD'].includes(request.method) || !env.PRODUCT_PHOTOS) {
    return json({message:'Foto no disponible.'},404);
  }
  const head = request.method==='HEAD';
  const image = await (head ? env.PRODUCT_PHOTOS.head(key) : env.PRODUCT_PHOTOS.get(key));
  if (!image) return json({message:'Foto no disponible.'},404);
  const headers = new Headers({'Cache-Control':'public, max-age=86400, immutable','X-Content-Type-Options':'nosniff'});
  image.writeHttpMetadata(headers);
  headers.set('Content-Length',String(image.size));
  return new Response(head ? null : image.body,{headers});
}
