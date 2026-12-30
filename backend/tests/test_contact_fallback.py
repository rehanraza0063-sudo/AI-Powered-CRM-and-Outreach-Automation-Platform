"""
Tests for the Contact Fallback Service.
"""

from unittest.mock import MagicMock, patch
from uuid import uuid4

from backend.app.services.contact_fallback import (
    resolve_contact_fallback,
    OpportunityNotFoundError,
)


def create_mock_db():
    conn = MagicMock()
    cursor = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cursor
    return conn, cursor


@patch("backend.app.services.contact_fallback.transaction")
def test_uses_existing_verified_contact(mock_transaction):
    conn, cursor = create_mock_db()
    mock_transaction.return_value.__enter__.return_value = conn

    opportunity_id = uuid4()
    organization_id = uuid4()
    contact_id = uuid4()

    cursor.fetchone.side_effect = [
        (organization_id,),
        (contact_id, "verified@example.com", "Verified contact"),
    ]

    result = resolve_contact_fallback(str(opportunity_id))

    assert result["status"] == "contact_found"
    assert result["email"] == "verified@example.com"
    assert result["source"] == "verified_contact"


@patch("backend.app.services.contact_fallback.transaction")
def test_uses_official_stored_email(mock_transaction):
    conn, cursor = create_mock_db()
    mock_transaction.return_value.__enter__.return_value = conn

    opportunity_id = uuid4()
    organization_id = uuid4()
    contact_id = uuid4()

    cursor.fetchone.side_effect = [
        (organization_id,),
        None,
        (contact_id, "careers@example.com", "Official careers portal"),
    ]

    result = resolve_contact_fallback(str(opportunity_id))

    assert result["status"] == "contact_found"
    assert result["email"] == "careers@example.com"
    assert result["source"] == "official_stored_email"


@patch("backend.app.services.contact_fallback.transaction")
def test_marks_needs_research_when_no_contact_exists(mock_transaction):
    conn, cursor = create_mock_db()
    mock_transaction.return_value.__enter__.return_value = conn

    opportunity_id = uuid4()
    organization_id = uuid4()

    cursor.fetchone.side_effect = [
        (organization_id,),
        None,
        None,
    ]

    result = resolve_contact_fallback(str(opportunity_id))

    assert result["status"] == "needs_research"
    assert result["contact_id"] is None
    assert result["email"] is None

    update_query = cursor.execute.call_args_list[-1].args[0]
    assert "needs_research" in update_query


@patch("backend.app.services.contact_fallback.transaction")
def test_raises_error_for_missing_opportunity(mock_transaction):
    conn, cursor = create_mock_db()
    mock_transaction.return_value.__enter__.return_value = conn

    cursor.fetchone.return_value = None

    opportunity_id = uuid4()

    try:
        resolve_contact_fallback(str(opportunity_id))
        assert False, "Expected OpportunityNotFoundError"
    except OpportunityNotFoundError:
        pass




@patch("backend.app.services.contact_fallback.transaction")
def test_uses_official_contact_page_email(mock_transaction):
    conn, cursor = create_mock_db()
    mock_transaction.return_value.__enter__.return_value = conn

    opportunity_id = uuid4()
    organization_id = uuid4()
    contact_id = uuid4()

    cursor.fetchone.side_effect = [
        (organization_id,),
        None,
        (contact_id, "info@example.com", "Official contact page"),
    ]

    result = resolve_contact_fallback(str(opportunity_id))

    assert result["status"] == "contact_found"
    assert result["email"] == "info@example.com"
    assert result["provenance"] == "Official contact page"
    assert result["source"] == "official_stored_email"