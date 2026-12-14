CREATE TABLE shop_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  bank TEXT NOT NULL DEFAULT '{}',
  reservation_hours INTEGER NOT NULL DEFAULT 24 CHECK(reservation_hours BETWEEN 1 AND 168),
  notify_email TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  shipping TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
INSERT INTO shop_settings(id,shipping) VALUES (1,'[{"id":"retiro","label":"Retiro coordinado con Miralú","price":0,"address":false},{"id":"envio","label":"Envío a domicilio por pagar (Blue Express, Starken o Chilexpress)","price":null,"address":true}]');
--> statement-breakpoint
CREATE TABLE orders (
  number TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK(status IN ('pending_payment','paid','preparing','shipped','delivered','cancelled','expired')),
  stock_held INTEGER NOT NULL DEFAULT 1 CHECK(stock_held IN (0,1)),
  customer TEXT NOT NULL,
  delivery TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  shipping INTEGER,
  total INTEGER NOT NULL,
  tracking TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX orders_status ON orders(status, expires_at);
--> statement-breakpoint
CREATE TABLE order_items (
  order_number TEXT NOT NULL REFERENCES orders(number),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
  unit_price INTEGER NOT NULL,
  base_price INTEGER NOT NULL,
  PRIMARY KEY(order_number, sku)
);
--> statement-breakpoint
CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_number TEXT NOT NULL REFERENCES orders(number),
  status TEXT NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE email_outbox (
  id INTEGER PRIMARY KEY,
  order_number TEXT NOT NULL,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);
