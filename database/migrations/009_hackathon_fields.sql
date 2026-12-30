-- Migration: 009_hackathon_fields.sql
-- Description: Adds hackathon event location and date fields to opportunities

BEGIN;

ALTER TABLE opportunities
    ADD COLUMN IF NOT EXISTS event_location TEXT,
    ADD COLUMN IF NOT EXISTS event_start_date TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS event_end_date TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS registration_deadline TIMESTAMPTZ;

COMMIT;
