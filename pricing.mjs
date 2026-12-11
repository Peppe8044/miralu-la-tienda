const salePrice = (base,discount) => Math.max(1,Math.round(base*(100-discount)/100));

async function catalogProducts(db) {
  const [{results:inventory},{results:settings}] = await db.batch([
    db.prepare('SELECT sku,stock,version,low_stock FROM inventory'),
    db.prepare('SELECT * FROM catalog_settings')
  ]);
  const stockBySku = new Map(inventory.map(row=>[row.sku,row]));
  const settingsBySku = new Map(settings.map(row=>[row.sku,row]));
  return catalog.map(({initialStock,wornExample,detailExample,exampleSpecs,...product})=>{
    const stock = stockBySku.get(product.id);
    const setting = settingsBySku.get(product.id);
    const basePrice = setting?.base_price ?? product.price;
    const discount = setting?.discount ?? 0;
    const photos = setting?.images ? JSON.parse(setting.images) : [];
    const showExample = wornExample && !photos.some(Boolean) && !setting?.material && !setting?.measurements &&
      (!setting?.name || setting.name===product.name) && (!setting?.description || setting.description===product.description);
    return {
      ...product, name:setting?.name || product.name, description:setting?.description || product.description,
      stock:stock?.stock ?? initialStock, version:stock?.version ?? 0, threshold:stock?.low_stock ?? 3,
      basePrice, discount, price:salePrice(basePrice,discount), priceVersion:setting?.version ?? 0,
      material:setting?.material || '', measurements:setting?.measurements || '',
      image:photos[0] || product.image, photos, wornExample:showExample ? wornExample : null,
      detailExample:showExample ? detailExample ?? null : null, exampleSpecs:showExample ? exampleSpecs ?? null : null
    };
  });
}

function isWhole(value,min,max) {
  return Number.isInteger(value) && value>=min && value<=max;
}

async function adminCatalog(request,env,url) {
  if (request.method!=='PUT' || request.headers.get('Origin')!==url.origin) {
    return json({message:'Solicitud no autorizada.'},403);
  }
  if (!await getAdmin(request,env.DB)) return json({message:'Inicia sesión para administrar el catálogo.'},401);
  const payload = await request.json().catch(()=>null);
  if (!isWhole(payload?.discount,0,99)) return json({message:'Ingresa un descuento entre 0 y 99%.'},400);
  if (url.pathname.endsWith('/discounts')) {
    const items = payload.items;
    if (!Array.isArray(items) || !items.length || items.length>catalog.length ||
        items.some(item=>!catalog.some(product=>product.id===item?.sku) || !isWhole(item?.version,0,Number.MAX_SAFE_INTEGER)) ||
        new Set(items.map(item=>item.sku)).size!==items.length) {
      return json({message:'Selecciona productos válidos para la rebaja.'},400);
    }
    const placeholders = items.map(()=>'(?,?)').join(',');
    const sql = `
      WITH requested(sku,expected) AS (VALUES ${placeholders})
      INSERT INTO catalog_settings(sku,discount)
      SELECT sku,? FROM requested
      WHERE NOT EXISTS (
        SELECT 1 FROM requested AS check_item
        LEFT JOIN catalog_settings AS current ON current.sku=check_item.sku
        WHERE COALESCE(current.version,0)<>check_item.expected
      )
      ON CONFLICT(sku) DO UPDATE SET discount=excluded.discount,version=catalog_settings.version+1
    `;
    const result = await env.DB.prepare(sql).bind(...items.flatMap(item=>[item.sku,item.version]),payload.discount).run();
    if (result.meta.changes!==items.length) return json({message:'Cambió una ficha. Revisa los precios actualizados antes de aplicar la rebaja.'},409);
    return json({updated:items.length});
  }
  const sku = payload.sku;
  if (!catalog.some(product=>product.id===sku) || !isWhole(payload.basePrice,1,10000000) ||
      !isWhole(payload.version,0,Number.MAX_SAFE_INTEGER)) {
    return json({message:'El precio normal debe ser un número entero en CLP entre 1 y 10.000.000.'},400);
  }
  const textFields = {name:80,description:750,material:160,measurements:160};
  if (Object.entries(textFields).some(([key,max])=>typeof payload[key]!=='string' || payload[key].trim().length>max) ||
      !Array.isArray(payload.photos) || payload.photos.length>3 || payload.photos.some(photo=>{
        if (photo==='') return false;
        if (typeof photo!=='string' || photo.length>1000) return true;
        try {
          const link = new URL(photo);
          return link.protocol!=='https:' || Boolean(link.username || link.password);
        } catch { return true; }
      })) return json({message:'Revisa los datos de la ficha y usa enlaces HTTPS directos para las fotos.'},400);

  const values = [payload.basePrice,payload.discount,...Object.keys(textFields).map(key=>payload[key].trim()),JSON.stringify(payload.photos)];
  const statement = payload.version===0
    ? env.DB.prepare('INSERT INTO catalog_settings(sku,base_price,discount,name,description,material,measurements,images) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(sku) DO NOTHING').bind(sku,...values)
    : env.DB.prepare('UPDATE catalog_settings SET base_price=?,discount=?,name=?,description=?,material=?,measurements=?,images=?,version=version+1 WHERE sku=? AND version=?').bind(...values,sku,payload.version);
  const result = await statement.run();
  if (!result.meta.changes) return json({message:'La ficha cambió. Abre la versión actualizada y vuelve a intentar.'},409);
  return json({sku});
}
