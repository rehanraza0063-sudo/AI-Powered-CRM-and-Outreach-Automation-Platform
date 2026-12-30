"""
Human Approval and Dispatch Endpoints.
"""

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from backend.app.core.config import get_settings
from backend.app.core.db import get_conn, transaction
from backend.app.core.security import require_roles
from backend.app.integrations.email_provider import (
    EmailProviderAPIError,
    EmailProviderClient,
    EmailProviderError,
    StatusCheckOutcome,
)
from backend.app.services.dispatch_service import validate_before_send

router = APIRouter(tags=["Approvals & Dispatch"])


class ApprovalRequest(BaseModel):
    draft_id: str
    approved: bool
    edited_subject: Optional[str] = Field(default=None, max_length=80)
    edited_body: Optional[str] = None


class SendRequest(BaseModel):
    draft_id: str
    idempotency_key: str = Field(min_length=1, max_length=128)


def _update_message_status(message_id: str, message_status: str) -> None:
    with transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE outreach_messages
                SET status = %s
                WHERE id = %s
                """,
                (message_status, message_id),
            )


def _provider_status_to_message_status(provider_status: Optional[str]) -> str:
    normalized = (provider_status or "").strip().lower()
    if normalized == "delivered":
        return "sent"
    if normalized in {"processed", "deferred", "queued"}:
        return "queued"
    if normalized in {"bounce", "bounced", "blocked", "dropped", "failed"}:
        return "failed"
    return "unknown"


def _reconcile_existing_message(
    message: tuple,
    idempotency_key: str,
    provider: EmailProviderClient,
) -> dict:
    message_id, recipient, message_status, sent_at = message
    if message_status in {"queued", "unknown"}:
        result = provider.check_status(
            recipient,
            (sent_at or datetime.now(timezone.utc)) - timedelta(seconds=30),
            tracking_id=idempotency_key,
        )
        if result.outcome is StatusCheckOutcome.CONFIRMED_FOUND:
            message_status = _provider_status_to_message_status(result.status)
        else:
            # An empty Activity result can mean indexing lag, so it is not
            # evidence that a second send is safe.
            message_status = "unknown"
        _update_message_status(message_id, message_status)

    response = {
        "message_id": str(message_id),
        "provider": "sendgrid",
        "status": message_status,
        "sent_at": sent_at.isoformat() if sent_at else None,
        "reconciled": True,
    }
    if message_status in {"queued", "unknown"}:
        status_code = status.HTTP_409_CONFLICT
        code = (
            "DISPATCH_PENDING"
            if message_status == "queued"
            else "DISPATCH_OUTCOME_UNKNOWN"
        )
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={
                "status": status_code,
                "code": code,
                "message_id": str(message_id),
                "dispatch_status": message_status,
                "message": "The message was not resent; reconcile delivery before retrying.",
            },
        )
    return response


@router.post("/approvals")
def approve_draft(
    payload: ApprovalRequest,
    current_user: dict = Depends(require_roles(["admin", "campaign_manager"])),
):
    """Persist approval for the exact draft recipient and content."""
    with transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT cm.value, d.edited_subject, d.edited_body, d.ai_output
                FROM campaign_drafts d
                JOIN contact_methods cm
                  ON cm.id = d.recipient_contact_method_id
                WHERE d.id = %s
                  AND cm.kind = 'email'
                FOR UPDATE OF d
                """,
                (payload.draft_id,),
            )
            draft = cur.fetchone()
            if not draft:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Draft or email recipient was not found.",
                )

            recipient, saved_subject, saved_body, ai_output = draft
            if not payload.approved:
                cur.execute(
                    """
                    UPDATE approvals
                    SET revoked_at = CURRENT_TIMESTAMP
                    WHERE draft_id = %s AND revoked_at IS NULL
                    """,
                    (payload.draft_id,),
                )
                cur.execute(
                    "UPDATE campaign_drafts SET status = 'rejected' WHERE id = %s",
                    (payload.draft_id,),
                )
                return {"status": "rejected", "draft_id": payload.draft_id}

            ai_output = ai_output if isinstance(ai_output, dict) else {}
            subject = (
                payload.edited_subject
                if payload.edited_subject is not None
                else (saved_subject or ai_output.get("subject", ""))
            )
            body = (
                payload.edited_body
                if payload.edited_body is not None
                else (saved_body or ai_output.get("body", ""))
            )
            if (
                not isinstance(subject, str)
                or not isinstance(body, str)
                or not subject.strip()
                or not body.strip()
                or len(subject) > 80
            ):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Draft subject must be 1-80 characters and body must not be empty.",
                )

            recipient = recipient.strip().lower()
            content_hash = hashlib.sha256(
                f"{recipient}:{subject}:{body}".encode("utf-8")
            ).hexdigest()

            cur.execute(
                """
                UPDATE approvals
                SET revoked_at = CURRENT_TIMESTAMP
                WHERE draft_id = %s AND revoked_at IS NULL
                """,
                (payload.draft_id,),
            )
            cur.execute(
                """
                UPDATE campaign_drafts
                SET edited_subject = %s,
                    edited_body = %s,
                    status = 'approved',
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = %s
                """,
                (subject, body, payload.draft_id),
            )
            cur.execute(
                """
                INSERT INTO approvals (draft_id, approved_by, recipient, content_hash)
                VALUES (%s, %s, %s, %s)
                RETURNING id, approved_at
                """,
                (payload.draft_id, current_user["id"], recipient, content_hash),
            )
            approval_id, approved_at = cur.fetchone()

    return {
        "approval_id": str(approval_id),
        "draft_id": payload.draft_id,
        "content_hash": content_hash,
        "approved_by": current_user["id"],
        "approved_at": approved_at.isoformat(),
    }


@router.post("/dispatch/send")
def send_approved_message(
    payload: SendRequest,
    current_user: dict = Depends(require_roles(["admin", "campaign_manager"])),
):
    """Validate, persist a reservation, then make one provider send attempt."""
    provider = EmailProviderClient()
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, recipient, status, sent_at
                FROM outreach_messages
                WHERE idempotency_key = %s
                """,
                (payload.idempotency_key,),
            )
            existing = cur.fetchone()
    if existing:
        return _reconcile_existing_message(
            existing, payload.idempotency_key, provider
        )

    with transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT cm.value
                FROM campaign_drafts d
                JOIN contact_methods cm
                  ON cm.id = d.recipient_contact_method_id
                WHERE d.id = %s AND cm.kind = 'email'
                """,
                (payload.draft_id,),
            )
            recipient_row = cur.fetchone()
            if not recipient_row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Draft or email recipient was not found.",
                )
            recipient = recipient_row[0]

        validation = validate_before_send(
            payload.draft_id,
            recipient,
            payload.idempotency_key,
            connection=conn,
        )
        if not validation["allowed"]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=validation["reason"],
            )

        settings = get_settings()
        unsubscribe_url = settings.EMAIL_UNSUBSCRIBE_URL
        unsubscribe_parts = urlsplit(unsubscribe_url or "")
        if unsubscribe_parts.scheme != "https" or not unsubscribe_parts.netloc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="A valid HTTPS EMAIL_UNSUBSCRIBE_URL is required.",
            )
        if not provider.api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="EMAIL_PROVIDER_API_KEY is not configured.",
            )
        if provider.from_address.lower().endswith(
            ("example.com", "example.org", "example.net", ".test", ".invalid")
        ):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="EMAIL_FROM_ADDRESS must be a verified sender address.",
            )

        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT d.campaign_id, d.edited_subject, d.edited_body,
                       d.ai_output, a.id, cm.value
                FROM campaign_drafts d
                JOIN contact_methods cm
                  ON cm.id = d.recipient_contact_method_id
                JOIN approvals a
                  ON a.draft_id = d.id AND a.revoked_at IS NULL
                WHERE d.id = %s AND cm.kind = 'email'
                ORDER BY a.approved_at DESC
                LIMIT 1
                FOR UPDATE OF d
                """,
                (payload.draft_id,),
            )
            approved_draft = cur.fetchone()
            if not approved_draft:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="No valid approval exists for this draft.",
                )

            _, subject, body, ai_output, approval_id, recipient = approved_draft
            ai_output = ai_output if isinstance(ai_output, dict) else {}
            subject = subject or ai_output.get("subject", "")
            body = body or ai_output.get("body", "")
            if (
                not isinstance(subject, str)
                or not isinstance(body, str)
                or not subject.strip()
                or not body.strip()
                or len(subject) > 80
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Approved subject or body is invalid.",
                )
            cur.execute(
                """
                INSERT INTO outreach_messages (
                    draft_id, approval_id, recipient, idempotency_key,
                    provider, status
                )
                VALUES (%s, %s, %s, %s, 'sendgrid', 'queued')
                ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING id
                """,
                (
                    payload.draft_id,
                    approval_id,
                    recipient.strip().lower(),
                    payload.idempotency_key,
                ),
            )
            reservation = cur.fetchone()
            if not reservation:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This message has already been processed.",
                )
            message_id = reservation[0]

    try:
        result = provider.send(
            to=recipient.strip().lower(),
            subject=subject,
            html=body,
            unsubscribe_url=unsubscribe_url,
            tracking_id=payload.idempotency_key,
        )
    except EmailProviderAPIError as exc:
        message_status = "failed" if exc.status_code < 500 else "unknown"
        _update_message_status(message_id, message_status)
        return JSONResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content={
                "status": status.HTTP_502_BAD_GATEWAY,
                "code": "EMAIL_PROVIDER_ERROR",
                "message_id": str(message_id),
                "dispatch_status": message_status,
                "message": str(exc),
            },
        )
    except EmailProviderError as exc:
        _update_message_status(message_id, "unknown")
        return JSONResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content={
                "status": status.HTTP_502_BAD_GATEWAY,
                "code": "EMAIL_PROVIDER_ERROR",
                "message_id": str(message_id),
                "dispatch_status": "unknown",
                "message": str(exc),
            },
        )
    except ValueError as exc:
        _update_message_status(message_id, "failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    with transaction() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE outreach_messages
                SET status = 'sent',
                    provider_message_id = %s,
                    sent_at = CURRENT_TIMESTAMP
                WHERE id = %s
                RETURNING sent_at
                """,
                (result.get("provider_message_id"), message_id),
            )
            sent_at = cur.fetchone()[0]

    return {
        "message_id": str(message_id),
        "provider": "sendgrid",
        "status": "sent",
        "sent_at": sent_at.isoformat(),
        "sandbox": result["sandbox"],
    }
