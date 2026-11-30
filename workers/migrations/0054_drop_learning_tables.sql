-- Migration 0054: Drop tables used by the removed S2T auto-learning system
-- S2T conversion is now a static OpenCC table (src/utils/st-characters.ts), so the
-- D1-backed mapping cache, the retry queue and the daily metrics are no longer used.
-- Dropping a table also drops its indexes (idx_learned_at, idx_next_retry, idx_status,
-- idx_created_at, idx_date_desc). NOT reversible except via D1 Time Travel.
-- Date: 2026-12-01

DROP TABLE IF EXISTS chinese_variants;
DROP TABLE IF EXISTS learning_queue;
DROP TABLE IF EXISTS learning_metrics;
