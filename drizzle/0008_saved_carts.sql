-- Seguimiento de compras sin terminar: solo para clientas con cuenta que lo aceptaron.
-- follow_up_at guarda cuándo aceptó; vacío significa que no aceptó y no se guarda ningún carrito suyo.
ALTER TABLE customers ADD COLUMN follow_up_at INTEGER;
--> statement-breakpoint
CREATE TABLE saved_carts (
  customer_id INTEGER PRIMARY KEY REFERENCES customers(id),
  items TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  contacted_at INTEGER,
  contacted_by TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX saved_carts_updated ON saved_carts(updated_at);
