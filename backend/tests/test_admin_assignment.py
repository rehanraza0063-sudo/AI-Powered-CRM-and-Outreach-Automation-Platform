
"""
Tests admin team-member search and lead assignment endpoints.
Checks access permissions, assignment updates, and audit logging.
"""



from contextlib import contextmanager
from unittest.mock import MagicMock, patch

import pytest

from backend.app.main import app


USER_ID = "11111111-1111-1111-1111-111111111111"
LEAD_ID = "22222222-2222-2222-2222-222222222222"


@pytest.fixture(autouse=True)
def clear_dependency_overrides():
    yield
    app.dependency_overrides.clear()


def test_admin_can_search_team_members(client, authenticated_user):
    authenticated_user({
        "id": USER_ID,
        "email": "admin@example.com",
        "full_name": "Admin",
        "role": "admin",
    })

    mock_conn = MagicMock()
    mock_conn.execute.return_value.fetchall.return_value = [
        (USER_ID, "Test Member", "member@example.com", "researcher")
    ]

    @contextmanager
    def fake_get_conn():
        yield mock_conn

    with patch(
        "backend.app.api.v1.users.get_conn",
        fake_get_conn,
    ):
        response = client.get("/api/v1/users?search=Test")

    assert response.status_code == 200
    assert response.json()[0]["full_name"] == "Test Member"


def test_non_admin_cannot_search_team_members(client, authenticated_user):
    authenticated_user({
        "id": USER_ID,
        "email": "user@example.com",
        "full_name": "Researcher",
        "role": "researcher",
    })

    response = client.get("/api/v1/users")

    assert response.status_code == 403


def test_admin_can_assign_lead(client, authenticated_user):
    authenticated_user({
        "id": USER_ID,
        "email": "admin@example.com",
        "full_name": "Admin",
        "role": "admin",
    })

    mock_conn = MagicMock()
    mock_cursor = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cursor

    mock_cursor.fetchone.side_effect = [
        (USER_ID,),
        (LEAD_ID, USER_ID),
    ]

    @contextmanager
    def fake_transaction():
        yield mock_conn

    with patch(
        "backend.app.api.v1.leads.transaction",
        fake_transaction,
    ):
        response = client.post(
            f"/api/v1/leads/{LEAD_ID}/assign",
            json={"user_id": USER_ID},
        )

    assert response.status_code == 200
    assert response.json()["assigned_to"] == USER_ID
    assert mock_conn.execute.called


def test_non_admin_cannot_assign_lead(client, authenticated_user):
    authenticated_user({
        "id": USER_ID,
        "email": "user@example.com",
        "full_name": "Researcher",
        "role": "researcher",
    })

    response = client.post(
        f"/api/v1/leads/{LEAD_ID}/assign",
        json={"user_id": USER_ID},
    )

    assert response.status_code == 403
