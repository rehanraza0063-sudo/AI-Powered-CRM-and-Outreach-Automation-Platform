from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
from unittest.mock import MagicMock, patch
from uuid import UUID, uuid4

import pytest

from backend.app.core.security import create_access_token, get_current_user
from backend.app.main import app
from backend.app.repositories import contacts_repo


SAMPLE_CONTACT = {
    "id": "c0000001-0000-0000-0000-000000000001",
    "name": "Sarah Jenkins",
    "role_title": "Head of Talent Acquisition",
    "organization_id": "a0000001-0000-0000-0000-000000000001",
    "organization_name": "Acme AI Systems",
    "organization_type": "company",
    "organization_domain": "acmeai.example.com",
    "email": "sjenkins@acmeai.example.com",
    "verification_status": "deliverable",
    "verified_at": "2026-10-16T08:00:00+00:00",
    "phone": None,
    "linkedin_url": None,
    "opportunities": [
        {
            "id": "b0000001-0000-0000-0000-000000000001",
            "title": "Junior Python Developer (0-1 yrs)",
            "type": "job",
            "status": "verified",
        }
    ],
    "created_at": "2026-10-15T10:00:00+00:00",
    "updated_at": "2026-10-16T08:00:00+00:00",
}


@pytest.fixture
def auth_override():
    app.dependency_overrides[get_current_user] = lambda: {
        "id": "11111111-1111-1111-1111-111111111111",
        "email": "admin@example.com",
        "full_name": "System Admin",
        "role": "admin",
    }
    yield
    app.dependency_overrides.pop(get_current_user, None)


def _make_mock_conn(total=1, rows=None, columns=None):
    if rows is None:
        rows = []
    if columns is None:
        columns = [
            "id",
            "name",
            "role_title",
            "organization_id",
            "organization_name",
            "organization_type",
            "organization_domain",
            "email",
            "verification_status",
            "verified_at",
            "phone",
            "linkedin_url",
            "opportunities",
            "created_at",
            "updated_at",
        ]
    mock_cur = MagicMock()
    mock_cur.fetchone.return_value = (total,)
    mock_cur.fetchall.return_value = rows
    mock_cur.description = [MagicMock() for _ in columns]
    for col_mock, col_name in zip(mock_cur.description, columns):
        col_mock.name = col_name

    mock_conn = MagicMock()
    mock_conn.cursor.return_value.__enter__ = MagicMock(return_value=mock_cur)
    mock_conn.cursor.return_value.__exit__ = MagicMock(return_value=False)

    mock_get_conn = MagicMock()
    mock_get_conn.return_value.__enter__ = MagicMock(return_value=mock_conn)
    mock_get_conn.return_value.__exit__ = MagicMock(return_value=False)
    return mock_get_conn, mock_cur


class TestContactsAPIAuth:
    def test_route_is_registered(self):
        paths = [route.path for route in app.routes]
        assert "/api/v1/contacts" in paths

    def test_unauthenticated_request_rejected(self, client):
        app.dependency_overrides.pop(get_current_user, None)
        response = client.get("/api/v1/contacts")
        assert response.status_code in (401, 403)

    def test_invalid_bearer_token_rejected(self, client):
        app.dependency_overrides.pop(get_current_user, None)
        response = client.get(
            "/api/v1/contacts",
            headers={"Authorization": "Bearer invalid.jwt.token"},
        )
        assert response.status_code == 401

    def test_authenticated_request_returns_paginated_contacts(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([SAMPLE_CONTACT], 1),
        ) as mock_list:
            response = client.get("/api/v1/contacts")

        assert response.status_code == 200
        data = response.json()
        assert data["total"] == 1
        assert data["page"] == 1
        assert data["page_size"] == 25
        assert data["total_pages"] == 1
        assert len(data["items"]) == 1
        assert data["items"][0]["email"] == "sjenkins@acmeai.example.com"
        assert data["items"][0]["organization_name"] == "Acme AI Systems"
        assert len(data["items"][0]["opportunities"]) == 1
        mock_list.assert_called_once_with(
            search=None,
            verification_status=None,
            page=1,
            page_size=25,
        )

    def test_database_failure_returns_500_without_leaking_details(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            side_effect=RuntimeError("FATAL: password authentication failed for user crm_user"),
        ):
            response = client.get("/api/v1/contacts")

        assert response.status_code == 500
        data = response.json()
        assert data["status"] == 500
        assert data["code"] == "HTTP_ERROR"
        assert data["message"] == "The request could not be completed."
        assert " crm_user" not in response.text
        assert "password" not in response.text


class TestContactsAPIPaginationAndFilters:
    def test_custom_pagination_and_total_pages(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([SAMPLE_CONTACT], 26),
        ) as mock_list:
            response = client.get("/api/v1/contacts", params={"page": 2, "page_size": 10})

        assert response.status_code == 200
        data = response.json()
        assert data["total"] == 26
        assert data["page"] == 2
        assert data["page_size"] == 10
        assert data["total_pages"] == 3
        mock_list.assert_called_once_with(
            search=None,
            verification_status=None,
            page=2,
            page_size=10,
        )

    def test_empty_results_return_zero_total_pages(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([], 0),
        ):
            response = client.get("/api/v1/contacts", params={"page": 5, "page_size": 25})

        assert response.status_code == 200
        data = response.json()
        assert data["items"] == []
        assert data["total"] == 0
        assert data["total_pages"] == 0

    @pytest.mark.parametrize(
        "params",
        [
            {"page": 0},
            {"page": -1},
            {"page_size": 0},
            {"page_size": -5},
            {"page_size": 101},
        ],
    )
    def test_invalid_pagination_returns_422(self, client, auth_override, params):
        response = client.get("/api/v1/contacts", params=params)
        assert response.status_code == 422

    def test_search_and_verification_status_passed_to_repo(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([], 0),
        ) as mock_list:
            response = client.get(
                "/api/v1/contacts",
                params={"search": "Sarah", "verification_status": "deliverable"},
            )

        assert response.status_code == 200
        mock_list.assert_called_once_with(
            search="Sarah",
            verification_status="deliverable",
            page=1,
            page_size=25,
        )

    @pytest.mark.parametrize(
        "status_val",
        ["deliverable", "undeliverable", "catch_all", "risky", "unknown", "failed"],
    )
    def test_valid_verification_statuses_accepted(self, client, auth_override, status_val):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([], 0),
        ):
            response = client.get(
                "/api/v1/contacts",
                params={"verification_status": status_val},
            )
        assert response.status_code == 200

    def test_invalid_verification_status_returns_422(self, client, auth_override):
        response = client.get(
            "/api/v1/contacts",
            params={"verification_status": "verified_ok"},
        )
        assert response.status_code == 422


class TestContactsRepository:
    def test_executes_parameterized_count_and_data_queries(self):
        now = datetime(2026, 10, 16, 8, 0, 0, tzinfo=timezone.utc)
        opp_list = [
            {
                "id": "b0000001-0000-0000-0000-000000000001",
                "title": "Junior Python Developer",
                "type": "job",
                "status": "verified",
            }
        ]
        db_row = (
            UUID("c0000001-0000-0000-0000-000000000001"),
            "Sarah Jenkins",
            "Head of Talent",
            UUID("a0000001-0000-0000-0000-000000000001"),
            "Acme AI Systems",
            "company",
            "acmeai.example.com",
            "sjenkins@acmeai.example.com",
            "deliverable",
            now,
            None,
            None,
            opp_list,
            now,
            now,
        )
        mock_get_conn, mock_cur = _make_mock_conn(total=1, rows=[db_row])

        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            rows, total = contacts_repo.list_contacts(
                search="  Sarah  ",
                verification_status="deliverable",
                page=2,
                page_size=10,
            )

        assert total == 1
        assert len(rows) == 1
        assert rows[0]["id"] == "c0000001-0000-0000-0000-000000000001"
        assert rows[0]["organization_id"] == "a0000001-0000-0000-0000-000000000001"
        assert rows[0]["verified_at"] == now.isoformat()
        assert rows[0]["opportunities"] == opp_list

        assert mock_cur.execute.call_count == 2
        count_sql, count_params = mock_cur.execute.call_args_list[0][0]
        data_sql, data_params = mock_cur.execute.call_args_list[1][0]

        assert count_sql.count("%s") == len(count_params)
        assert data_sql.count("%s") == len(data_params)
        assert count_params == (
            "%Sarah%",
            "%Sarah%",
            "%Sarah%",
            "%Sarah%",
            "deliverable",
            "deliverable",
        )
        assert data_params == count_params + (10, 10)

    def test_sql_deduplication_and_enrichment_structure(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts()

        data_sql = mock_cur.execute.call_args_list[1][0][0]
        assert "WITH RECURSIVE" in data_sql
        assert "DISTINCT ON (group_key)" in data_sql
        assert "LOWER(BTRIM(cm.value))" in data_sql
        assert "MIN(root_id::text) AS group_key" in data_sql
        assert "JOIN organizations" in data_sql
        assert "JOIN opportunity_contacts" in data_sql
        assert "LIMIT %s OFFSET %s" in data_sql

    def test_whitespace_only_search_treated_as_none(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(search="   \t\n  ")

        _, count_params = mock_cur.execute.call_args_list[0][0]
        assert count_params == (None, None, None, None, None, None)

    def test_search_escapes_sql_wildcards_and_keeps_injection_parameterized(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        malicious = "50%_off' OR 1=1; --\\"
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(search=malicious)

        data_sql, data_params = mock_cur.execute.call_args_list[1][0]
        assert "OR 1=1" not in data_sql
        assert data_params[0] == "%50\\%\\_off' OR 1=1; --\\\\%"

    def test_page_and_page_size_bounds_clamped_in_repo(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(page=-3, page_size=500)

        _, data_params = mock_cur.execute.call_args_list[1][0]
        assert data_params[-2:] == (100, 0)

    def test_db_exception_propagates_from_repo(self):
        mock_get_conn = MagicMock()
        mock_get_conn.return_value.__enter__ = MagicMock(
            side_effect=RuntimeError("connection refused")
        )
        mock_get_conn.return_value.__exit__ = MagicMock(return_value=False)

        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            with pytest.raises(RuntimeError, match="connection refused"):
                contacts_repo.list_contacts()

    def test_query_execute_failure_propagates_from_repo(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        mock_cur.execute.side_effect = RuntimeError("syntax error at or near")

        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            with pytest.raises(RuntimeError, match="syntax error"):
                contacts_repo.list_contacts()

    def test_empty_search_treated_as_none(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(search="")

        _, count_params = mock_cur.execute.call_args_list[0][0]
        assert count_params == (None, None, None, None, None, None)

    def test_apostrophe_in_search_parameterized_safely(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(search="O'Reilly")

        data_sql, data_params = mock_cur.execute.call_args_list[1][0]
        assert "O'Reilly" not in data_sql
        assert data_params[0] == "%O'Reilly%"

    def test_sql_searches_name_company_and_email_with_grouped_or(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts(search="acme", verification_status="deliverable")

        data_sql = mock_cur.execute.call_args_list[1][0][0]
        assert "OR cb.name ILIKE %s" in data_sql
        assert "OR COALESCE(cb.organization_name, '') ILIKE %s" in data_sql
        assert "AND cm_search.value ILIKE %s" in data_sql
        assert "WHERE (%s::varchar IS NULL OR dc.verification_status = %s)" in data_sql

    def test_sql_orders_deterministically_and_selects_best_verification(self):
        mock_get_conn, mock_cur = _make_mock_conn(total=0, rows=[])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            contacts_repo.list_contacts()

        count_sql = mock_cur.execute.call_args_list[0][0][0]
        data_sql = mock_cur.execute.call_args_list[1][0][0]
        assert "deduped_contacts" in count_sql
        assert "NULLIF(BTRIM(cm.value), '')" in data_sql
        assert "COALESCE(em.verified_status, 'unknown')" in data_sql
        assert "ORDER BY dc.updated_at DESC, dc.created_at DESC, dc.id ASC" in data_sql
        assert "LEFT JOIN LATERAL" in data_sql

    def test_row_mapping_handles_missing_optional_fields_and_multiple_methods(self):
        now = datetime(2026, 10, 16, 8, 0, 0, tzinfo=timezone.utc)
        row_missing = (
            UUID("c0000002-0000-0000-0000-000000000002"),
            "Alex Rivera",
            None,
            UUID("a0000002-0000-0000-0000-000000000002"),
            None,
            None,
            None,
            None,
            "unknown",
            None,
            "+919876543210",
            "https://linkedin.com/in/alex",
            None,
            now,
            now,
        )
        mock_get_conn, _ = _make_mock_conn(total=1, rows=[row_missing])
        with patch("backend.app.repositories.contacts_repo.get_conn", mock_get_conn):
            rows, total = contacts_repo.list_contacts()

        assert total == 1
        assert rows[0]["role_title"] is None
        assert rows[0]["organization_name"] is None
        assert rows[0]["email"] is None
        assert rows[0]["verification_status"] == "unknown"
        assert rows[0]["verified_at"] is None
        assert rows[0]["phone"] == "+919876543210"
        assert rows[0]["linkedin_url"] == "https://linkedin.com/in/alex"
        assert rows[0]["opportunities"] == []


class TestContactsAPIExtraValidation:
    def test_expired_jwt_token_rejected(self, client):
        app.dependency_overrides.pop(get_current_user, None)
        expired_token = create_access_token(
            {"sub": "11111111-1111-1111-1111-111111111111", "role": "admin"},
            expires_delta=timedelta(seconds=-10),
        )
        response = client.get(
            "/api/v1/contacts",
            headers={"Authorization": f"Bearer {expired_token}"},
        )
        assert response.status_code == 401

    @pytest.mark.parametrize("page_size", [1, 100])
    def test_boundary_page_sizes_accepted(self, client, auth_override, page_size):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([], 0),
        ) as mock_list:
            response = client.get("/api/v1/contacts", params={"page_size": page_size})
        assert response.status_code == 200
        mock_list.assert_called_once_with(
            search=None,
            verification_status=None,
            page=1,
            page_size=page_size,
        )

    @pytest.mark.parametrize(
        "params",
        [
            {"page": "abc"},
            {"page_size": "xyz"},
            {"verification_status": "' OR 1=1 --"},
        ],
    )
    def test_invalid_query_types_and_injection_status_return_422(self, client, auth_override, params):
        response = client.get("/api/v1/contacts", params=params)
        assert response.status_code == 422

    def test_exact_multiple_total_pages(self, client, auth_override):
        with patch(
            "backend.app.api.v1.contacts.contacts_repo.list_contacts",
            return_value=([SAMPLE_CONTACT], 20),
        ):
            response = client.get("/api/v1/contacts", params={"page": 2, "page_size": 10})
        assert response.status_code == 200
        assert response.json()["total_pages"] == 2


def _db_ok():
    url = os.environ.get("DATABASE_URL")
    if not url:
        return False
    try:
        import psycopg
        psycopg.connect(url, connect_timeout=3).close()
        return True
    except Exception:
        return False


db_only = pytest.mark.skipif(not _db_ok(), reason="no database")


@pytest.fixture()
def db_tx():
    import psycopg

    conn = psycopg.connect(os.environ["DATABASE_URL"], autocommit=False)
    try:
        @contextmanager
        def _yield_conn():
            yield conn

        with patch("backend.app.repositories.contacts_repo.get_conn", _yield_conn):
            yield conn
    finally:
        conn.rollback()
        conn.close()


@pytest.mark.integration_db
@db_only
class TestContactsRepositoryDatabase:
    def _seed_source(self, conn, tag):
        source_id = f"it_{tag}"
        conn.execute(
            "INSERT INTO sources (id, name, base_url, is_enabled, status) "
            "VALUES (%s, %s, %s, true, 'healthy')",
            (source_id, f"Source {tag}", f"https://example.com/{tag}"),
        )
        return source_id

    def _seed_org(self, conn, name, domain=None):
        row = conn.execute(
            "INSERT INTO organizations (name, normalized_name, type, domain) "
            "VALUES (%s, %s, 'company', %s) RETURNING id",
            (name, name.lower(), domain),
        ).fetchone()
        return row[0]

    def _seed_contact(self, conn, org_id, name, role_title=None):
        row = conn.execute(
            "INSERT INTO contacts (organization_id, name, role_title) "
            "VALUES (%s, %s, %s) RETURNING id",
            (org_id, name, role_title),
        ).fetchone()
        return row[0]

    def _seed_method(self, conn, contact_id, kind, value, verified_status="unknown"):
        conn.execute(
            "INSERT INTO contact_methods (contact_id, kind, value, verified_status) "
            "VALUES (%s, %s, %s, %s)",
            (contact_id, kind, value, verified_status),
        )

    def _seed_opportunity(self, conn, org_id, source_id, title, slug):
        row = conn.execute(
            "INSERT INTO opportunities "
            "(organization_id, type, title, source_id, source_url, source_identifier, status) "
            "VALUES (%s, 'job', %s, %s, %s, %s, 'verified') RETURNING id",
            (org_id, title, source_id, f"https://example.com/{slug}", slug),
        ).fetchone()
        return row[0]

    def _link_opp(self, conn, opp_id, contact_id):
        conn.execute(
            "INSERT INTO opportunity_contacts (opportunity_id, contact_id) VALUES (%s, %s)",
            (opp_id, contact_id),
        )

    def test_dedup_case_insensitive_email_and_preserves_opportunities(self, db_tx):
        tag = uuid4().hex[:8]
        src_id = self._seed_source(db_tx, tag)
        org_a = self._seed_org(db_tx, f"Alpha {tag}", f"alpha-{tag}.example.com")
        org_b = self._seed_org(db_tx, f"Beta {tag}", f"beta-{tag}.example.com")

        c1 = self._seed_contact(db_tx, org_a, f"Sarah {tag}", "Recruiter")
        c2 = self._seed_contact(db_tx, org_b, f"Jane {tag}", "HR")
        self._seed_method(db_tx, c1, "email", f"HR.{tag}@Example.com", "deliverable")
        self._seed_method(db_tx, c2, "email", f"  hr.{tag}@example.com ", "unknown")

        opp1 = self._seed_opportunity(db_tx, org_a, src_id, f"Role1 {tag}", f"r1-{tag}")
        opp2 = self._seed_opportunity(db_tx, org_b, src_id, f"Role2 {tag}", f"r2-{tag}")
        self._link_opp(db_tx, opp1, c1)
        self._link_opp(db_tx, opp2, c2)

        rows, total = contacts_repo.list_contacts(search=tag)
        assert total == 1
        assert len(rows) == 1
        assert rows[0]["verification_status"] == "deliverable"
        opp_titles = {o["title"] for o in rows[0]["opportunities"]}
        assert opp_titles == {f"Role1 {tag}", f"Role2 {tag}"}

        jane_rows, jane_total = contacts_repo.list_contacts(search=f"Jane {tag}")
        assert jane_total == 1
        assert len(jane_rows) == 1
        assert jane_rows[0]["name"] == f"Sarah {tag}"
        assert {o["title"] for o in jane_rows[0]["opportunities"]} == {
            f"Role1 {tag}",
            f"Role2 {tag}",
        }

    def test_search_by_name_company_email_and_secondary_email(self, db_tx):
        tag = uuid4().hex[:8]
        org = self._seed_org(db_tx, f"NimbusCo {tag}", f"nimbus-{tag}.example.com")
        c = self._seed_contact(db_tx, org, f"Priya {tag}", "Lead")
        self._seed_method(db_tx, c, "email", f"primary.{tag}@nimbus.example.com", "deliverable")
        self._seed_method(db_tx, c, "email", f"secondary.{tag}@nimbus.example.com", "unknown")

        assert contacts_repo.list_contacts(search=f"Priya {tag}")[1] == 1
        assert contacts_repo.list_contacts(search=f"NimbusCo {tag}")[1] == 1
        assert contacts_repo.list_contacts(search=f"primary.{tag}@")[1] == 1
        assert contacts_repo.list_contacts(search=f"secondary.{tag}@")[1] == 1

    def test_contacts_without_email_are_not_collapsed(self, db_tx):
        tag = uuid4().hex[:8]
        org = self._seed_org(db_tx, f"NoMailOrg {tag}")
        self._seed_contact(db_tx, org, f"NoMailOne {tag}")
        self._seed_contact(db_tx, org, f"NoMailTwo {tag}")

        rows, total = contacts_repo.list_contacts(search=f"NoMailOrg {tag}")
        assert total == 2
        assert len(rows) == 2

    def test_pagination_totals_after_dedup_and_combined_status_filter(self, db_tx):
        tag = uuid4().hex[:8]
        org = self._seed_org(db_tx, f"PageOrg {tag}")

        c1 = self._seed_contact(db_tx, org, f"User1 {tag}")
        c2 = self._seed_contact(db_tx, org, f"User2 {tag}")
        c3 = self._seed_contact(db_tx, org, f"User3 {tag}")
        c4 = self._seed_contact(db_tx, org, f"User4 {tag}")

        self._seed_method(db_tx, c1, "email", f"dup.{tag}@example.com", "deliverable")
        self._seed_method(db_tx, c2, "email", f"DUP.{tag}@example.com", "unknown")
        self._seed_method(db_tx, c3, "email", f"two.{tag}@example.com", "deliverable")
        self._seed_method(db_tx, c4, "email", f"three.{tag}@example.com", "risky")

        page1, total = contacts_repo.list_contacts(search=tag, page=1, page_size=2)
        page2, total2 = contacts_repo.list_contacts(search=tag, page=2, page_size=2)
        assert total == 3
        assert total2 == 3
        assert len(page1) == 2
        assert len(page2) == 1
        assert {r["id"] for r in page1}.isdisjoint({r["id"] for r in page2})

        deliv_rows, deliv_total = contacts_repo.list_contacts(
            search=tag, verification_status="deliverable"
        )
        assert deliv_total == 2
        assert all(r["verification_status"] == "deliverable" for r in deliv_rows)

    def test_shared_secondary_email_deduplicates_contacts(self, db_tx):
        tag = uuid4().hex[:8]
        src_id = self._seed_source(db_tx, tag)
        org_a = self._seed_org(db_tx, f"SecOrgA {tag}")
        org_b = self._seed_org(db_tx, f"SecOrgB {tag}")

        c1 = self._seed_contact(db_tx, org_a, f"Rahul {tag}")
        c2 = self._seed_contact(db_tx, org_b, f"Rahul Sharma {tag}")
        self._seed_method(db_tx, c1, "email", f"rahul.{tag}@gmail.com", "deliverable")
        self._seed_method(db_tx, c1, "email", f"rahul.{tag}@company.com", "unknown")
        self._seed_method(db_tx, c2, "email", f"RAHUL.{tag}@COMPANY.COM", "unknown")

        opp1 = self._seed_opportunity(db_tx, org_a, src_id, f"SecOppA {tag}", f"sa-{tag}")
        opp2 = self._seed_opportunity(db_tx, org_b, src_id, f"SecOppB {tag}", f"sb-{tag}")
        self._link_opp(db_tx, opp1, c1)
        self._link_opp(db_tx, opp2, c2)

        rows, total = contacts_repo.list_contacts(search=tag)
        assert total == 1
        assert len(rows) == 1
        assert rows[0]["email"] == f"rahul.{tag}@gmail.com"
        assert {o["title"] for o in rows[0]["opportunities"]} == {
            f"SecOppA {tag}",
            f"SecOppB {tag}",
        }

    def test_transitive_email_matches_across_multiple_contacts(self, db_tx):
        tag = uuid4().hex[:8]
        src_id = self._seed_source(db_tx, tag)
        org = self._seed_org(db_tx, f"TransOrg {tag}")

        c1 = self._seed_contact(db_tx, org, f"TransA {tag}")
        c2 = self._seed_contact(db_tx, org, f"TransB {tag}")
        c3 = self._seed_contact(db_tx, org, f"TransC {tag}")

        self._seed_method(db_tx, c1, "email", f"e1.{tag}@example.com", "deliverable")
        self._seed_method(db_tx, c1, "email", f"e2.{tag}@example.com", "unknown")
        self._seed_method(db_tx, c2, "email", f"e2.{tag}@example.com", "unknown")
        self._seed_method(db_tx, c2, "email", f"e3.{tag}@example.com", "unknown")
        self._seed_method(db_tx, c3, "email", f"E3.{tag}@EXAMPLE.COM", "unknown")

        opp1 = self._seed_opportunity(db_tx, org, src_id, f"TransOpp1 {tag}", f"t1-{tag}")
        opp2 = self._seed_opportunity(db_tx, org, src_id, f"TransOpp2 {tag}", f"t2-{tag}")
        opp3 = self._seed_opportunity(db_tx, org, src_id, f"TransOpp3 {tag}", f"t3-{tag}")
        self._link_opp(db_tx, opp1, c1)
        self._link_opp(db_tx, opp2, c2)
        self._link_opp(db_tx, opp3, c3)

        rows, total = contacts_repo.list_contacts(search=f"TransC {tag}")
        assert total == 1
        assert len(rows) == 1
        assert rows[0]["name"] == f"TransA {tag}"
        assert {o["title"] for o in rows[0]["opportunities"]} == {
            f"TransOpp1 {tag}",
            f"TransOpp2 {tag}",
            f"TransOpp3 {tag}",
        }
