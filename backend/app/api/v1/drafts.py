"""Draft retrieval and editing endpoints for FE-22."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, StringConstraints

from backend.app.core.errors import ConflictError, ResourceNotFoundError
from backend.app.core.security import require_roles
from backend.app.repositories import drafts_repo

router = APIRouter(prefix="/drafts", tags=["Campaign Drafts"])
DraftUser = Annotated[dict, Depends(require_roles(["admin", "campaign_manager"]))]


class DraftUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


@router.get("/{draft_id}")
def get_draft(draft_id: UUID, current_user: DraftUser):
    draft = drafts_repo.get_draft(draft_id)
    if draft is None:
        raise ResourceNotFoundError("Draft", str(draft_id))
    return draft


@router.patch("/{draft_id}")
def update_draft(draft_id: UUID, payload: DraftUpdate, current_user: DraftUser):
    draft = drafts_repo.update_draft(
        draft_id=draft_id,
        subject=payload.subject,
        body=payload.body,
    )
    if draft is not None:
        return draft

    existing = drafts_repo.get_draft(draft_id)
    if existing is None:
        raise ResourceNotFoundError("Draft", str(draft_id))
    raise ConflictError("Only generated or needs-review drafts can be edited.")
