
"""
Ingestion & Provider Webhook Endpoints.
"""

import hmac
from datetime import datetime
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    status,
)
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ValidationError, field_validator

from backend.app.core.config import get_settings
from backend.app.core.db import transaction
from backend.app.services.dedup_service import (
    check_for_duplicates,
    normalize_company_name,
)

router = APIRouter(tags=["Webhooks & Callbacks"])

MAX_BATCH_SIZE = 200

OPP_TYPES = {"job", "startup", "internship", "hackathon", "college"}

ORG_TYPE = {
    "job": "company",
    "internship": "company",
    "startup": "startup",
    "hackathon": "organiser",
    "college": "college",
}


class RawScraperItem(BaseModel):
    source_identifier: str
    source_url: str
    company_name: str
    title: str
    description: Optional[str] = None
    opportunity_type: Optional[str] = "job"
    experience_text: Optional[str] = None
    salary_text: Optional[str] = None
    location: Optional[str] = None
    published_at: Optional[str] = None
    event_location: Optional[str] = None
    event_start_date: Optional[datetime] = None
    event_end_date: Optional[datetime] = None
    registration_deadline: Optional[datetime] = None

    @field_validator("source_identifier", "company_name", "title")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()

        if not v:
            raise ValueError("must not be blank")

        if len(v) > 255:
            raise ValueError("must be at most 255 characters")

        return v

    @field_validator("source_url")
    @classmethod
    def _http_url(cls, v: str) -> str:
        p = urlparse(v.strip())

        if p.scheme not in ("http", "https") or not p.netloc:
            raise ValueError("must be an absolute http(s) URL")

        return v.strip()

    @field_validator("opportunity_type")
    @classmethod
    def _known_type(cls, v: Optional[str]) -> str:
        v = (v or "job").strip().lower()

        if v not in OPP_TYPES:
            raise ValueError(f"must be one of {sorted(OPP_TYPES)}")

        return v


class ScraperIngestPayload(BaseModel):
    source_id: str
    items: List[Dict[str, Any]]


def require_scraper_secret(
    x_scraper_secret: Optional[str] = Header(
        None,
        alias="X-Scraper-Secret",
    ),
) -> None:
    expected = get_settings().SCRAPER_INGEST_SECRET

    if not x_scraper_secret or not hmac.compare_digest(
        x_scraper_secret.encode(),
        expected.encode(),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-Scraper-Secret header",
        )


def _validate(raw: Any):
    """Return (item, []) or (None, [reasons])."""

    if not isinstance(raw, dict):
        return None, ["record: must be a JSON object"]

    try:
        item = RawScraperItem.model_validate(raw)

    except ValidationError as exc:
        return None, [
            f"{'.'.join(str(p) for p in e['loc'])}: "
            f"{e['msg'].removeprefix('Value error, ')}"
            for e in exc.errors()
        ]

    if not normalize_company_name(item.company_name):
        return None, ["company_name: empty after normalization"]

    return item, []


@router.post(
    "/webhooks/scraper-ingest",
    dependencies=[Depends(require_scraper_secret)],
)
def scraper_ingest(payload: ScraperIngestPayload):
    """
    Ingests a batch of scraped records.

    Validates records individually, deduplicates them,
    and inserts or updates organizations and opportunities
    inside one database transaction.
    """

    if len(payload.items) > MAX_BATCH_SIZE:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Batch exceeds maximum limit of "
                f"{MAX_BATCH_SIZE} items per request"
            ),
        )

    counts = {
        "inserted": 0,
        "updated": 0,
        "skipped": 0,
        "rejected": 0,
    }

    errors: List[Dict[str, Any]] = []
    source_id = payload.source_id

    # 1. Validate records individually and remove batch duplicates.
    items = []
    seen_ids = set()
    seen_urls = set()

    for index, raw in enumerate(payload.items):
        item, reasons = _validate(raw)

        if item is None:
            counts["rejected"] += 1

            ident = (
                raw.get("source_identifier")
                if isinstance(raw, dict)
                else None
            )

            errors.append(
                {
                    "index": index,
                    "source_identifier": ident,
                    "reasons": reasons,
                }
            )

        elif (
            item.source_identifier in seen_ids
            or item.source_url in seen_urls
        ):
            counts["skipped"] += 1

        else:
            seen_ids.add(item.source_identifier)
            seen_urls.add(item.source_url)
            items.append(item)

    # 2. All database operations run in one transaction.
    with transaction() as conn, conn.cursor(
        row_factory=dict_row
    ) as cur:

        cur.execute(
            """
            SELECT is_enabled, status
            FROM sources
            WHERE id = %s
            """,
            (source_id,),
        )

        src = cur.fetchone()

        if src is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown source '{source_id}'",
            )

        if (
            not src["is_enabled"]
            or src["status"] in ("disabled", "quarantined")
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Source '{source_id}' is not active",
            )

        # 2a. Find existing opportunities by identifier or URL.
        cur.execute(
            """SELECT id, source_id, source_identifier, source_url, title,
                      event_location, event_start_date, event_end_date,
                      registration_deadline
               FROM opportunities
               WHERE (source_id = %s AND source_identifier = ANY(%s))
                  OR source_url = ANY(%s)""",
            (source_id, [i.source_identifier for i in items],
             [i.source_url for i in items]),
        )

        existing = cur.fetchall()

        by_ident = {
            record["source_identifier"]: record
            for record in existing
            if record["source_id"] == source_id
        }

        by_url = {
            record["source_url"]: record
            for record in existing
        }

        new_items = []
        updates = []

        for item in items:
            candidates = [
                record
                for record in (
                    by_ident.get(item.source_identifier),
                    by_url.get(item.source_url),
                )
                if record
            ]

            match = check_for_duplicates(
                source_id,
                item.source_identifier,
                item.source_url,
                item.company_name,
                item.title,
                item.location,
                existing_records=candidates,
            )

            if not match["is_exact_source_match"]:
                new_items.append(item)
            elif (
                candidates[0]["title"] != item.title
                or candidates[0].get("event_location") != (
                    item.event_location if item.opportunity_type == "hackathon" else None
                )
                or candidates[0].get("event_start_date") != (
                    item.event_start_date if item.opportunity_type == "hackathon" else None
                )
                or candidates[0].get("event_end_date") != (
                    item.event_end_date if item.opportunity_type == "hackathon" else None
                )
                or candidates[0].get("registration_deadline") != (
                    item.registration_deadline if item.opportunity_type == "hackathon" else None
                )
            ):
                updates.append((item, candidates[0]["id"]))
            else:
                counts["skipped"] += 1

        # 2b. Reuse organizations with the same normalized name.
        norm = {
            item.source_identifier: normalize_company_name(
                item.company_name
            )
            for item in new_items
        }

        cur.execute(
            """
            SELECT id, normalized_name
            FROM organizations
            WHERE normalized_name = ANY(%s)
              AND domain IS NULL
            """,
            (list(set(norm.values())),),
        )

        org_ids = {
            record["normalized_name"]: record["id"]
            for record in cur.fetchall()
        }

        for item in new_items:
            normalized_name = norm[item.source_identifier]

            if normalized_name not in org_ids:
                cur.execute(
                    """
                    INSERT INTO organizations (
                        name,
                        normalized_name,
                        type
                    )
                    VALUES (%s, %s, %s)
                    ON CONFLICT (
                        normalized_name,
                        COALESCE(domain, '')
                    )
                    DO UPDATE SET
                        updated_at = organizations.updated_at
                    RETURNING id
                    """,
                    (
                        item.company_name,
                        normalized_name,
                        ORG_TYPE[item.opportunity_type],
                    ),
                )

                org_ids[normalized_name] = cur.fetchone()["id"]

        # 2c. Insert new opportunities.
        if new_items:
            cur.executemany(
                """INSERT INTO opportunities
                   (organization_id, type, title, description, salary_text, location,
                    event_location, event_start_date, event_end_date,
                    registration_deadline,
                    source_id, source_url, source_identifier, published_at,
                    extraction_details)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                           %s, %s, %s, %s, %s)
                   ON CONFLICT DO NOTHING""",
                [(org_ids[norm[i.source_identifier]], i.opportunity_type, i.title,
                  i.description, i.salary_text, i.location,
                  i.event_location if i.opportunity_type == "hackathon" else None,
                  i.event_start_date if i.opportunity_type == "hackathon" else None,
                  i.event_end_date if i.opportunity_type == "hackathon" else None,
                  i.registration_deadline if i.opportunity_type == "hackathon" else None,
                  source_id, i.source_url,
                  i.source_identifier, i.published_at or None,
                  Jsonb({"experience_text": i.experience_text}))
                 for i in new_items],
            )

            counts["inserted"] = cur.rowcount
            counts["skipped"] += len(new_items) - cur.rowcount

        # 2d. Update changed opportunities.
        if updates:
            cur.executemany(
                """UPDATE opportunities SET title = %s, description = COALESCE(%s, description),
                   salary_text = COALESCE(%s, salary_text), location = COALESCE(%s, location),
                   event_location = %s, event_start_date = %s, event_end_date = %s,
                   registration_deadline = %s,
                   updated_at = (NOW() AT TIME ZONE 'UTC') WHERE id = %s""",
                [(i.title, i.description, i.salary_text, i.location,
                  i.event_location if i.opportunity_type == "hackathon" else None,
                  i.event_start_date if i.opportunity_type == "hackathon" else None,
                  i.event_end_date if i.opportunity_type == "hackathon" else None,
                  i.registration_deadline if i.opportunity_type == "hackathon" else None,
                  oid)
                 for i, oid in updates],
            )

            counts["updated"] = len(updates)

    return {
        **counts,
        "errors": sorted(
            errors,
            key=lambda error: error["index"],
        ),
    }
