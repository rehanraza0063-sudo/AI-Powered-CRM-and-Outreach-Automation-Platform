"""
Contact Fallback Service.

Selects a trusted contact email for an opportunity.
If no trusted email is available, marks the opportunity
as needing research.
"""

from uuid import UUID

from backend.app.core.db import transaction


class OpportunityNotFoundError(Exception):
    """Raised when the requested opportunity does not exist."""


def resolve_contact_fallback(opportunity_id: str) -> dict:
    """
    Resolve an opportunity's contact using this order:

    1. Existing verified contact for the organization.
    2. Stored email from an official careers or public portal.
    3. Mark the opportunity as needs_research.
    """

    try:
        opportunity_uuid = UUID(str(opportunity_id))
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValueError("Invalid opportunity ID") from exc

    with transaction() as conn:
        with conn.cursor() as cur:

            # Find the opportunity and its organization.
            cur.execute(
                """
                SELECT organization_id
                FROM opportunities
                WHERE id = %s
                """,
                (opportunity_uuid,),
            )
            opportunity = cur.fetchone()

            if opportunity is None:
                raise OpportunityNotFoundError(
                    f"Opportunity {opportunity_id} was not found"
                )

            organization_id = opportunity[0]

            # First choice: an existing verified email.
            cur.execute(
                """
                SELECT c.id, cm.value, cm.provenance
                FROM contacts AS c
                JOIN contact_methods AS cm
                    ON cm.contact_id = c.id
                WHERE c.organization_id = %s
                  AND cm.kind = 'email'
                  AND cm.verified_status = 'deliverable'
                ORDER BY
                    cm.verified_at DESC NULLS LAST,
                    cm.created_at ASC
                LIMIT 1
                """,
                (organization_id,),
            )
            contact = cur.fetchone()

            if contact:
                contact_id, email, provenance = contact
                source = "verified_contact"

            else:
                # Second choice: an email stored from an official source.
                cur.execute(
                    """
                    SELECT c.id, cm.value, cm.provenance
                    FROM contacts AS c
                    JOIN contact_methods AS cm
                        ON cm.contact_id = c.id
                    WHERE c.organization_id = %s
                      AND cm.kind = 'email'
                      AND (
                        cm.provenance IN (
                            'Official careers portal',
                             'Institute public portal'
                            )
                        OR cm.provenance = 'Official contact page'
                    )
                    ORDER BY cm.created_at ASC
                    LIMIT 1
                    """,
                    (organization_id,),
                )
                contact = cur.fetchone()

                if contact:
                    contact_id, email, provenance = contact
                    source = "official_stored_email"

                else:
                    # No trusted contact: mark the opportunity for research.
                    cur.execute(
                        """
                        UPDATE opportunities
                        SET status = 'needs_research',
                            updated_at = NOW()
                        WHERE id = %s
                        """,
                        (opportunity_uuid,),
                    )

                    return {
                        "status": "needs_research",
                        "contact_id": None,
                        "email": None,
                        "provenance": None,
                        "source": None,
                    }

            # Link the selected contact to the opportunity.
            cur.execute(
                """
                INSERT INTO opportunity_contacts (
                    opportunity_id,
                    contact_id
                )
                VALUES (%s, %s)
                ON CONFLICT (opportunity_id, contact_id) DO NOTHING
                """,
                (opportunity_uuid, contact_id),
            )

            return {
                "status": "contact_found",
                "contact_id": str(contact_id),
                "email": email,
                "provenance": provenance,
                "source": source,
            }