from typing import Any, Dict, List, Optional, Tuple

from backend.app.core.db import get_conn

_BASE_CTE = """
    WITH RECURSIVE contact_emails AS (
        SELECT DISTINCT
            cm.contact_id,
            LOWER(BTRIM(cm.value)) AS norm_email
        FROM contact_methods AS cm
        WHERE cm.kind = 'email'
          AND NULLIF(BTRIM(cm.value), '') IS NOT NULL
    ),
    email_edges AS (
        SELECT DISTINCT
            a.contact_id AS a_id,
            b.contact_id AS b_id
        FROM contact_emails AS a
        JOIN contact_emails AS b
            ON a.norm_email = b.norm_email
           AND a.contact_id <> b.contact_id
    ),
    reachable(root_id, member_id) AS (
        SELECT id, id
        FROM contacts
        UNION
        SELECT r.root_id, e.b_id
        FROM reachable AS r
        JOIN email_edges AS e
            ON e.a_id = r.member_id
    ),
    contact_groups AS (
        SELECT
            member_id AS contact_id,
            MIN(root_id::text) AS group_key
        FROM reachable
        GROUP BY member_id
    ),
    contact_base AS (
        SELECT
            cg.group_key,
            c.id,
            c.name,
            c.role_title,
            c.organization_id,
            org.name AS organization_name,
            org.type AS organization_type,
            org.domain AS organization_domain,
            em.value AS email,
            COALESCE(em.verified_status, 'unknown') AS verification_status,
            em.verified_at,
            ph.value AS phone,
            li.value AS linkedin_url,
            c.created_at,
            c.updated_at,
            CASE COALESCE(em.verified_status, 'unknown')
                WHEN 'deliverable' THEN 1
                WHEN 'catch_all' THEN 2
                WHEN 'risky' THEN 3
                WHEN 'unknown' THEN 4
                WHEN 'failed' THEN 5
                WHEN 'undeliverable' THEN 6
                ELSE 7
            END AS verif_rank
        FROM contacts AS c
        JOIN contact_groups AS cg
            ON cg.contact_id = c.id
        LEFT JOIN organizations AS org
            ON org.id = c.organization_id
        LEFT JOIN LATERAL (
            SELECT cm.value, cm.verified_status, cm.verified_at
            FROM contact_methods AS cm
            WHERE cm.contact_id = c.id
              AND cm.kind = 'email'
            ORDER BY
                CASE cm.verified_status
                    WHEN 'deliverable' THEN 1
                    WHEN 'catch_all' THEN 2
                    WHEN 'risky' THEN 3
                    WHEN 'unknown' THEN 4
                    WHEN 'failed' THEN 5
                    WHEN 'undeliverable' THEN 6
                    ELSE 7
                END ASC,
                cm.verified_at DESC NULLS LAST,
                cm.created_at DESC,
                cm.id ASC
            LIMIT 1
        ) AS em ON TRUE
        LEFT JOIN LATERAL (
            SELECT cm.value
            FROM contact_methods AS cm
            WHERE cm.contact_id = c.id
              AND cm.kind = 'phone'
            ORDER BY cm.created_at DESC, cm.id ASC
            LIMIT 1
        ) AS ph ON TRUE
        LEFT JOIN LATERAL (
            SELECT cm.value
            FROM contact_methods AS cm
            WHERE cm.contact_id = c.id
              AND cm.kind = 'linkedin_url'
            ORDER BY cm.created_at DESC, cm.id ASC
            LIMIT 1
        ) AS li ON TRUE
    ),
    deduped_contacts AS (
        SELECT DISTINCT ON (group_key)
            group_key,
            id,
            name,
            role_title,
            organization_id,
            organization_name,
            organization_type,
            organization_domain,
            email,
            verification_status,
            verified_at,
            phone,
            linkedin_url,
            created_at,
            updated_at
        FROM contact_base
        ORDER BY
            group_key ASC,
            verif_rank ASC,
            verified_at DESC NULLS LAST,
            updated_at DESC,
            created_at DESC,
            id ASC
    ),
    matching_groups AS (
        SELECT DISTINCT cb.group_key
        FROM contact_base AS cb
        WHERE (
            %s::text IS NULL
            OR cb.name ILIKE %s ESCAPE '\\'
            OR COALESCE(cb.organization_name, '') ILIKE %s ESCAPE '\\'
            OR EXISTS (
                SELECT 1
                FROM contact_methods AS cm_search
                WHERE cm_search.contact_id = cb.id
                  AND cm_search.kind = 'email'
                  AND cm_search.value ILIKE %s ESCAPE '\\'
            )
        )
    ),
    dedup_opportunities AS (
        SELECT
            group_key,
            jsonb_agg(
                jsonb_build_object(
                    'id', opp_id,
                    'title', opp_title,
                    'type', opp_type,
                    'status', opp_status
                )
                ORDER BY opp_discovered_at DESC, opp_id ASC
            ) AS opportunities
        FROM (
            SELECT DISTINCT ON (cb.group_key, o.id)
                cb.group_key,
                o.id AS opp_id,
                o.title AS opp_title,
                o.type AS opp_type,
                o.status AS opp_status,
                o.discovered_at AS opp_discovered_at
            FROM contact_base AS cb
            JOIN opportunity_contacts AS oc
                ON oc.contact_id = cb.id
            JOIN opportunities AS o
                ON o.id = oc.opportunity_id
            ORDER BY cb.group_key, o.id, o.discovered_at DESC
        ) AS unique_opps
        GROUP BY group_key
    )
"""

_STATUS_WHERE = """
    WHERE (%s::varchar IS NULL OR dc.verification_status = %s)
"""


def _serialize_row(row_dict: Dict[str, Any]) -> Dict[str, Any]:
    for key in ("id", "organization_id"):
        if row_dict.get(key) is not None:
            row_dict[key] = str(row_dict[key])
    for key in ("verified_at", "created_at", "updated_at"):
        val = row_dict.get(key)
        if val is not None and hasattr(val, "isoformat"):
            row_dict[key] = val.isoformat()
    if row_dict.get("opportunities") is None:
        row_dict["opportunities"] = []
    return row_dict


def list_contacts(
    search: Optional[str] = None,
    verification_status: Optional[str] = None,
    page: int = 1,
    page_size: int = 25,
) -> Tuple[List[Dict[str, Any]], int]:
    page = max(1, page)
    page_size = max(1, min(page_size, 100))
    offset = (page - 1) * page_size

    search_clean = search.strip() if isinstance(search, str) else ""
    if search_clean:
        escaped = (
            search_clean.replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        search_pattern: Optional[str] = f"%{escaped}%"
    else:
        search_pattern = None

    status_filter = (
        verification_status.strip()
        if isinstance(verification_status, str) and verification_status.strip()
        else None
    )

    search_params = (
        search_pattern,
        search_pattern,
        search_pattern,
        search_pattern,
    )
    status_params = (status_filter, status_filter)
    base_params = search_params + status_params

    count_query = (
        _BASE_CTE
        + """
        SELECT COUNT(*)
        FROM deduped_contacts AS dc
        JOIN matching_groups AS mg
            ON mg.group_key = dc.group_key
        """
        + _STATUS_WHERE
    )

    data_query = (
        _BASE_CTE
        + """
        SELECT
            dc.id,
            dc.name,
            dc.role_title,
            dc.organization_id,
            dc.organization_name,
            dc.organization_type,
            dc.organization_domain,
            dc.email,
            dc.verification_status,
            dc.verified_at,
            dc.phone,
            dc.linkedin_url,
            COALESCE(dopp.opportunities, '[]'::jsonb) AS opportunities,
            dc.created_at,
            dc.updated_at
        FROM deduped_contacts AS dc
        JOIN matching_groups AS mg
            ON mg.group_key = dc.group_key
        LEFT JOIN dedup_opportunities AS dopp
            ON dopp.group_key = dc.group_key
        """
        + _STATUS_WHERE
        + "ORDER BY dc.updated_at DESC, dc.created_at DESC, dc.id ASC LIMIT %s OFFSET %s"
    )

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(count_query, base_params)
            total = cur.fetchone()[0]

            cur.execute(data_query, base_params + (page_size, offset))
            columns = [column.name for column in cur.description]
            rows = [
                _serialize_row(dict(zip(columns, row)))
                for row in cur.fetchall()
            ]

    return rows, total
