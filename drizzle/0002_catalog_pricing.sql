CREATE TABLE catalog_settings (
  sku TEXT PRIMARY KEY,
  base_price INTEGER CHECK(base_price BETWEEN 1 AND 10000000),
  discount INTEGER NOT NULL DEFAULT 0 CHECK(discount BETWEEN 0 AND 99),
  name TEXT,
  description TEXT,
  material TEXT,
  measurements TEXT,
  images TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
