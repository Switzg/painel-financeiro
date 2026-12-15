CREATE TABLE categories_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO categories_new (id, type, name, color, is_default, sort, created_at)
  SELECT id, type, name, color, is_default, sort, created_at FROM categories WHERE scope = 'pessoal';
--> statement-breakpoint
CREATE TABLE transactions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  date TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories_new(id),
  description TEXT NOT NULL DEFAULT '',
  recurring INTEGER NOT NULL DEFAULT 0,
  series_id TEXT,
  status TEXT NOT NULL DEFAULT 'pago',
  installment_current INTEGER,
  installment_total INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO transactions_new (id, type, amount_cents, date, category_id, description, recurring, series_id, status, installment_current, installment_total, created_at, updated_at)
  SELECT id, type, amount_cents, date, category_id, description, recurring, series_id, 'pago', NULL, NULL, created_at, updated_at
  FROM transactions WHERE scope = 'pessoal';
--> statement-breakpoint
DROP TABLE transactions;
--> statement-breakpoint
DROP TABLE categories;
--> statement-breakpoint
ALTER TABLE categories_new RENAME TO categories;
--> statement-breakpoint
ALTER TABLE transactions_new RENAME TO transactions;
--> statement-breakpoint
CREATE INDEX idx_tx_date ON transactions(date);
--> statement-breakpoint
CREATE INDEX idx_tx_status_date ON transactions(status, date);
--> statement-breakpoint
CREATE INDEX idx_cat_type ON categories(type, sort);
--> statement-breakpoint
CREATE TABLE budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
  amount_cents INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
