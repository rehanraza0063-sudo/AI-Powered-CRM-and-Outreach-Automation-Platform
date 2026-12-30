-- Migration: 008_add_needs_research_status.sql
-- Description: Adds needs_research to allowed opportunity statuses

ALTER TABLE opportunities
DROP CONSTRAINT IF EXISTS opportunities_status_check;

ALTER TABLE opportunities
ADD CONSTRAINT opportunities_status_check
CHECK (
    status IN (
        'new',
        'needs_enrichment',
        'needs_research',
        'verified',
        'draft_ready',
        'approved',
        'sent',
        'closed'
    )
);