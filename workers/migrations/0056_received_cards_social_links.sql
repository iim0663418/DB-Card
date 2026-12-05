-- Migration 0056: received_cards.social_links
-- Purpose: Store social media profiles discovered on / for a received card
-- Format: JSON object {"linkedin":"https://...", "line":"...", ...} (keys: see SOCIAL_PLATFORMS), NULL when none
-- Date: 2026-12-05

ALTER TABLE received_cards ADD COLUMN social_links TEXT;
