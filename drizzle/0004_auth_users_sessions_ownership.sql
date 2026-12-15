CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  suspended INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_sessions_user ON sessions(user_id);
--> statement-breakpoint
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE categories ADD COLUMN user_id INTEGER REFERENCES users(id);
--> statement-breakpoint
ALTER TABLE transactions ADD COLUMN user_id INTEGER REFERENCES users(id);
--> statement-breakpoint
CREATE INDEX idx_tx_user_date ON transactions(user_id, date);
--> statement-breakpoint
CREATE INDEX idx_cat_user ON categories(user_id, type, sort);
