ALTER TABLE inventory ADD COLUMN low_stock INTEGER NOT NULL DEFAULT 3 CHECK(low_stock BETWEEN 0 AND 9999);
--> statement-breakpoint
ALTER TABLE inventory ADD COLUMN change_id TEXT;
--> statement-breakpoint
CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL,
  old_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  old_threshold INTEGER NOT NULL,
  new_threshold INTEGER NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE inventory_admin (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  username TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE inventory_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE inventory_login_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
