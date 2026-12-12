ALTER TABLE catalog_products ADD COLUMN publish_at INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE catalog_promotions (
  sku TEXT PRIMARY KEY,
  discount INTEGER NOT NULL CHECK(discount BETWEEN 1 AND 99),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL CHECK(ends_at > starts_at)
);
