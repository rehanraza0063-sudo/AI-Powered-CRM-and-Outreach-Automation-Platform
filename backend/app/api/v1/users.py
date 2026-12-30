"""
This file provides an API endpoint for admins to search active team members.
It returns each member's ID, name, email, and role for lead assignment.
"""



from typing import Optional

from fastapi import APIRouter, Depends, Query

from backend.app.core.db import get_conn
from backend.app.core.security import require_roles

router = APIRouter(prefix="/users", tags=["Users"])


@router.get("")
def search_team_members(
    search: Optional[str] = Query(default=None, min_length=1),
    current_user: dict = Depends(require_roles(["admin"])),
):
    """Return active team members, optionally filtered by name."""

    query = """
        SELECT DISTINCT ON (u.id)
            u.id,
            u.full_name,
            u.email,
            r.name AS role
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.id
        LEFT JOIN roles r ON r.id = ur.role_id
        WHERE u.is_active = TRUE
          AND (
              %s IS NULL
              OR u.full_name ILIKE %s
          )
        ORDER BY u.id, r.name;
    """

    search_pattern = f"%{search.strip()}%" if search else None

    with get_conn() as conn:
        rows = conn.execute(
            query,
            (search_pattern, search_pattern),
        ).fetchall()

    return [
        {
            "id": str(row[0]),
            "full_name": row[1],
            "email": row[2],
            "role": row[3],
        }
        for row in rows
    ]
