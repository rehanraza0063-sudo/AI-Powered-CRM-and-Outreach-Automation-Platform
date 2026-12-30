"""
Suppression & Do-Not-Contact Management API.
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from backend.app.core.security import require_roles
from backend.app.services import suppression_service


router = APIRouter(prefix="/suppression", tags=["Suppression"])

READ_ROLES = ["admin", "campaign_manager", "researcher"]
WRITE_ROLES = ["admin", "campaign_manager"]


class CreateSuppressionEntry(BaseModel):
    value: str = Field(min_length=1, max_length=255)
    kind: Literal["email", "domain"]
    reason: str = Field(min_length=1, max_length=2000)
    source: Literal["manual", "bounce", "unsubscribe", "admin"] = "manual"


class RemoveSuppressionEntry(BaseModel):
    justification: str = Field(min_length=1, max_length=2000)


# Kept for compatibility with existing test fixtures.
# API operations use suppression_service and PostgreSQL.
SUPPRESSION_LIST = [
    {
        "id": "s0000001-0000-0000-0000-000000000001",
        "value": "blocked-company.example.com",
        "kind": "domain",
        "reason": "Organization requested no cold contact",
        "created_at": "2026-10-15T00:00:00Z",
    },
    {
        "id": "s0000002-0000-0000-0000-000000000002",
        "value": "optout@example.com",
        "kind": "email",
        "reason": "Recipient clicked unsubscribe",
        "created_at": "2026-10-15T00:00:00Z",
    },
]


@router.get("")
def list_suppressions(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(require_roles(READ_ROLES)),
):
    """Return paginated blocked emails and domains."""

    return suppression_service.list_suppressions(
        limit=limit,
        offset=offset,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def add_suppression(
    payload: CreateSuppressionEntry,
    current_user: dict = Depends(require_roles(WRITE_ROLES)),
):
    """Add an email or domain to the suppression list."""

    try:
        return suppression_service.create_suppression(
            value=payload.value,
            kind=payload.kind,
            reason=payload.reason,
            source=payload.source,
            created_by=current_user["id"],
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc


@router.delete("/{entry_id}")
def delete_suppression(
    entry_id: UUID,
    payload: RemoveSuppressionEntry,
    current_user: dict = Depends(require_roles(["admin"])),
):
    """Remove an entry; admins must provide a justification."""

    try:
        return suppression_service.remove_suppression(
            entry_id=entry_id,
            justification=payload.justification,
            actor=current_user["id"],
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
