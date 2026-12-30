-- Migration: 009_outreach_unknown_status.sql
-- Description: Preserve ambiguous provider outcomes without retrying sends.

BEGIN;

ALTER TABLE outreach_messages
    DROP CONSTRAINT IF EXISTS outreach_messages_status_check;

ALTER TABLE outreach_messages
    ADD CONSTRAINT outreach_messages_status_check
    CHECK (status IN ('queued', 'sent', 'failed', 'cancelled', 'unknown'));

COMMIT;
