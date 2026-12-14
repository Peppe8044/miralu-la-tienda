-- Tipo de material para filtrar el catálogo (Acero, Plata, Oro u Otro).
-- Cada producto tiene un solo material: otro material es otro producto.
ALTER TABLE catalog_settings ADD COLUMN material_type TEXT NOT NULL DEFAULT '';
