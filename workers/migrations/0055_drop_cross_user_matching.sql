-- Migration 0055: Drop tables of the removed cross-user candidate matching feature
-- The nightly find-candidates cron, the admin candidates API/UI and identity-resolution
-- were removed. Dropping a table also drops its indexes. NOT reversible except via
-- D1 Time Travel.
-- Date: 2026-12-01

DROP TABLE IF EXISTS cross_user_match_candidates;
DROP TABLE IF EXISTS matching_blacklist;
