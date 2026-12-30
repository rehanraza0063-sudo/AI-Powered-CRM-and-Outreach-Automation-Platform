import logging
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from backend.app.core.security import get_current_user
from backend.app.repositories import contacts_repo

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/contacts", tags=["Contacts"])


class ContactOpportunityDTO(BaseModel):
    id: str
    title: str
    type: str
    status: str


class ContactDirectoryItemDTO(BaseModel):
    id: str
    name: str
    role_title: Optional[str] = None
    organization_id: str
    organization_name: Optional[str] = None
    organization_type: Optional[str] = None
    organization_domain: Optional[str] = None
    email: Optional[str] = None
    verification_status: str
    verified_at: Optional[str] = None
    phone: Optional[str] = None
    linkedin_url: Optional[str] = None
    opportunities: List[ContactOpportunityDTO] = []
    created_at: str
    updated_at: str


class PaginatedContactsResponse(BaseModel):
    items: List[ContactDirectoryItemDTO]
    total: int
    page: int
    page_size: int
    total_pages: int


@router.get("", response_model=PaginatedContactsResponse)
def list_contacts(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    search: Optional[str] = None,
    verification_status: Optional[
        Literal[
            "deliverable",
            "undeliverable",
            "catch_all",
            "risky",
            "unknown",
            "failed",
        ]
    ] = None,
    current_user: dict = Depends(get_current_user),
):
    try:
        items, total = contacts_repo.list_contacts(
            search=search,
            verification_status=verification_status,
            page=page,
            page_size=page_size,
        )
    except Exception as exc:
        logger.exception("Failed to retrieve contacts")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve contacts",
        ) from exc

    return PaginatedContactsResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )
