"""PostgreSQL persistence for campaign drafts."""

from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from backend.app.core.db import get_conn


def _serialize_draft(row: dict | None) -> dict | None:
    if row is None:
        return None
    result = dict(row)
    for key in ("id", "campaign_id", "opportunity_id", "recipient_contact_method_id"):
        if result.get(key) is not None:
            result[key] = str(result[key])
    result["draft_id"] = result.pop("id")
    result.setdefault("input_refs", {})
    return result


def create_draft(
    *,
    campaign_id: UUID,
    opportunity_id: UUID,
    recipient_contact_method_id: UUID,
    model: str,
    prompt_version: str,
    ai_output: dict,
    input_refs: dict | None = None,
) -> dict:
    with get_conn() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            INSERT INTO campaign_drafts (
                campaign_id, opportunity_id, recipient_contact_method_id,
                model, prompt_version, input_refs, ai_output
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id, campaign_id, opportunity_id, recipient_contact_method_id,
                      model, prompt_version, input_refs, ai_output,
                      edited_subject, edited_body, status, created_at, updated_at
            """,
            (
                campaign_id,
                opportunity_id,
                recipient_contact_method_id,
                model,
                prompt_version,
                Jsonb(input_refs or {}),
                Jsonb(ai_output),
            ),
        )
        return _serialize_draft(cur.fetchone())


def get_draft(draft_id: UUID) -> dict | None:
    with get_conn() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id, campaign_id, opportunity_id, recipient_contact_method_id,
                   model, prompt_version, input_refs, ai_output,
                   edited_subject, edited_body, status, created_at, updated_at
            FROM campaign_drafts
            WHERE id = %s
            """,
            (draft_id,),
        )
        return _serialize_draft(cur.fetchone())


def update_draft(*, draft_id: UUID, subject: str, body: str) -> dict | None:
    with get_conn() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            UPDATE campaign_drafts
            SET edited_subject = %s,
                edited_body = %s,
                status = CASE WHEN status = 'generated' THEN 'needs_review' ELSE status END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = %s AND status IN ('generated', 'needs_review')
            RETURNING id, campaign_id, opportunity_id, recipient_contact_method_id,
                      model, prompt_version, input_refs, ai_output,
                      edited_subject, edited_body, status, created_at, updated_at
            """,
            (subject, body, draft_id),
        )
        return _serialize_draft(cur.fetchone())
