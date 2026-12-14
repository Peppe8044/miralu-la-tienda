const salePrice = (base,discount) => Math.max(1,Math.round(base*(100-discount)/100));

const shopCategories = ['Aros','Collares','Anillos','Pulseras','Lentes de sol','Otros'];
// Tipo de material para filtrar. Cada producto tiene uno solo: un aro de plata y uno de oro son productos distintos.
const materialTypes = ['Acero','Plata','Oro','Otro'];
// 'Accesorios' se mantiene para fichas creadas antes del cambio de categorías.
const validCategories = new Set([...shopCategories,...catalog.map(product=>product.category),'Accesorios']);
async function catalogProducts(db,includeHidden=false,now=Date.now()) {
  const [{results:inventory},{results:settings},{results:added},{results:promotions}] = await db.batch([
    db.prepare('SELECT sku,stock,version,low_stock FROM inventory'),
    db.prepare('SELECT * FROM catalog_settings'),
    db.prepare('SELECT sku,category,publish_at FROM catalog_products ORDER BY created_at DESC, rowid DESC'),
    db.prepare('SELECT * FROM catalog_promotions WHERE ends_at>?').bind(now)
  ]);
  const stockBySku = new Map(inventory.map(row=>[row.sku,row]));
  const settingsBySku = new Map(settings.map(row=>[row.sku,row]));
  const bySku = new Map(promotions.map(row=>[row.sku,row]));
  const created = added.filter(row=>includeHidden || (row.publish_at>=0 && row.publish_at<=now))
    .map(row=>({id:row.sku,category:row.category,image:'/logo.jpg',initialStock:0,sample:false,
      ...(includeHidden ? {publishAt:row.publish_at} : {})
    }));
  return [...created,...catalog].map(({initialStock,wornExample,detailExample,exampleSpecs,...product})=>{
    const stock = stockBySku.get(product.id);
    const setting = settingsBySku.get(product.id);
    const basePrice = setting?.base_price ?? product.price;
    const regularDiscount = setting?.discount ?? 0;
    const promotion = bySku.get(product.id);
    const discount = promotion && promotion.starts_at<=now ? promotion.discount : regularDiscount;
    const photos = setting?.images ? JSON.parse(setting.images) : [];
    const showExample = wornExample && !photos.some(Boolean) && !setting?.material && !setting?.measurements &&
      (!setting?.name || setting.name===product.name) && (!setting?.description || setting.description===product.description);
    return {
      ...product, sample:product.sample!==false, name:setting?.name || product.name, description:setting?.description || product.description,
      materialType:setting?.material_type || product.materialType || '',
      stock:stock?.stock ?? initialStock, version:stock?.version ?? 0, threshold:stock?.low_stock ?? 3,
      basePrice, discount, ...(includeHidden ? {regularDiscount,promotion:promotion ?? null} : {}), price:salePrice(basePrice,discount), priceVersion:setting?.version ?? 0,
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
  const discounts = url.pathname.endsWith('/discounts');
  const create = !discounts && request.method==='POST';
  if ((!create && request.method!=='PUT') || request.headers.get('Origin')!==url.origin) {
    return json({message:'Solicitud no autorizada.'},403);
  }
  const admin = await getAdmin(request,env.DB);
  if (!admin) return json({message:'Inicia sesión para administrar el catálogo.'},401);
  const payload = await request.json().catch(()=>null);
  if (!isWhole(payload?.discount,0,99)) return json({message:'Ingresa un descuento entre 0 y 99%.'},400);
  const existing = new Set((await catalogProducts(env.DB,true)).map(product=>product.id));
  if (discounts) {
    const items = payload.items;
    if (!Array.isArray(items) || !items.length || items.length>existing.size ||
        items.some(item=>!existing.has(item?.sku) || !isWhole(item?.version,0,Number.MAX_SAFE_INTEGER)) ||
        new Set(items.map(item=>item.sku)).size!==items.length) {
      return json({message:'Selecciona productos válidos para la rebaja.'},400);
    }
    const sql = `
      WITH requested(sku,expected) AS (SELECT json_extract(value,'$.sku'),json_extract(value,'$.version') FROM json_each(?))
      INSERT INTO catalog_settings(sku,discount)
      SELECT sku,? FROM requested
      WHERE NOT EXISTS (
        SELECT 1 FROM requested AS check_item
        LEFT JOIN catalog_settings AS current ON current.sku=check_item.sku
        WHERE COALESCE(current.version,0)<>check_item.expected
      )
      ON CONFLICT(sku) DO UPDATE SET discount=excluded.discount,version=catalog_settings.version+1
    `;
    const result = await env.DB.prepare(sql).bind(JSON.stringify(items.map(({sku,version})=>({sku,version}))),payload.discount).run();
    if (result.meta.changes!==items.length) return json({message:'Cambió una ficha. Revisa los precios actualizados antes de aplicar la rebaja.'},409);
    return json({updated:items.length});
  }
  const sku = typeof payload.sku==='string' ? payload.sku.trim().toLowerCase() : '';
  if (!isWhole(payload.basePrice,1,10000000)) {
    return json({message:'El precio normal debe ser un número entero en CLP entre 1 y 10.000.000.'},400);
  }
  if (create) {
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(sku)) return json({message:'El SKU requiere de 2 a 40 letras, números o guiones.'},400);
    if (existing.has(sku)) return json({message:'Ya existe un producto con ese SKU.'},409);
    if (!validCategories.has(payload.category) || !isWhole(payload.stock,0,9999) || !isWhole(payload.threshold,0,9999)) {
      return json({message:'Revisa la categoría, el stock inicial y el mínimo de stock.'},400);
    }
  } else if (!existing.has(sku) || !isWhole(payload.version,0,Number.MAX_SAFE_INTEGER)) {
    return json({message:'Producto o versión no válida.'},400);
  }
  const textFields = {name:80,description:750,material:160,measurements:160};
  if (typeof payload.name!=='string' || !payload.name.trim() || Object.entries(textFields).some(([key,max])=>typeof payload[key]!=='string' || payload[key].trim().length>max) ||
      !Array.isArray(payload.photos) || payload.photos.length>3 || payload.photos.some(photo=>{
        if (photo==='') return false;
        if (typeof photo==='string' && photoPath.test(photo)) return false;
        if (typeof photo!=='string' || photo.length>1000) return true;
        try {
          const link = new URL(photo);
          return link.protocol!=='https:' || Boolean(link.username || link.password);
        } catch { return true; }
      })) return json({message:'Revisa los datos de la ficha y usa enlaces HTTPS directos para las fotos.'},400);

  const materialType = payload.materialType ?? '';
  if (materialType!=='' && !materialTypes.includes(materialType)) return json({message:'Elige un tipo de material válido.'},400);
  const values = [payload.basePrice,payload.discount,...Object.keys(textFields).map(key=>payload[key].trim()),JSON.stringify(payload.photos),materialType];
  if (create) {
    const when = publicationTime({...payload,publication:payload.publication ?? 'now'});
    if (when===null) return json({message:'Selecciona una fecha futura válida en hora de Santiago.'},400);
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO catalog_products(sku,category,publish_at) VALUES (?,?,?)').bind(sku,payload.category,when),
        env.DB.prepare('INSERT INTO catalog_settings(sku,base_price,discount,name,description,material,measurements,images,material_type) VALUES (?,?,?,?,?,?,?,?,?)').bind(sku,...values),
        env.DB.prepare('INSERT INTO inventory(sku,stock,low_stock) VALUES (?,?,?)').bind(sku,payload.stock,payload.threshold),
        env.DB.prepare('INSERT INTO inventory_movements(sku,old_stock,new_stock,old_threshold,new_threshold,reason,actor) VALUES (?,0,?,3,?,?,?)')
          .bind(sku,payload.stock,payload.threshold,'Alta de producto',admin.username)
      ]);
    } catch(error) {
      if (await env.DB.prepare('SELECT sku FROM catalog_products WHERE sku=?').bind(sku).first()) {
        return json({message:'Ya existe un producto con ese SKU.'},409);
      }
      throw error;
    }
    return json({sku},201);
  }
  const statement = payload.version===0
    ? env.DB.prepare('INSERT INTO catalog_settings(sku,base_price,discount,name,description,material,measurements,images,material_type) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(sku) DO NOTHING').bind(sku,...values)
    : env.DB.prepare('UPDATE catalog_settings SET base_price=?,discount=?,name=?,description=?,material=?,measurements=?,images=?,material_type=?,version=version+1 WHERE sku=? AND version=?').bind(...values,sku,payload.version);
  const result = await statement.run();
  if (!result.meta.changes) return json({message:'La ficha cambió. Abre la versión actualizada y vuelve a intentar.'},409);
  return json({sku});
}
