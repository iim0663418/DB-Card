CREATE TABLE IF NOT EXISTS card_advanced_intel (
  card_uuid TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('company','person')),
  summary TEXT NOT NULL,
  sources_json TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  cost_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (card_uuid, scope),
  FOREIGN KEY (card_uuid) REFERENCES received_cards(uuid) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_card_advanced_intel_updated ON card_advanced_intel(updated_at);
