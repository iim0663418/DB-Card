CREATE TABLE IF NOT EXISTS advanced_intel_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_uuid TEXT NOT NULL,
  scope TEXT NOT NULL,
  outcome TEXT NOT NULL,
  error_code TEXT,
  web_calls INTEGER NOT NULL DEFAULT 0,
  x_calls INTEGER NOT NULL DEFAULT 0,
  citation_count INTEGER NOT NULL DEFAULT 0,
  valid_source_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_usd REAL NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_advanced_intel_attempts_created ON advanced_intel_attempts(created_at);
