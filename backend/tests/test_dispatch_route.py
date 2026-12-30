import hashlib
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from backend.app.api.v1 import approvals
from backend.app.integrations.email_provider import (
    EmailProviderAPIError,
    EmailProviderError,
    StatusCheckOutcome,
    StatusCheckResult,
)


DRAFT_ID = "00000000-0000-4000-8000-000000000001"
MESSAGE_ID = "00000000-0000-4000-8000-000000000002"
APPROVAL_ID = "00000000-0000-4000-8000-000000000003"
CAMPAIGN_ID = "00000000-0000-4000-8000-000000000004"
IDEMPOTENCY_KEY = "dispatch-test-key"
SUBJECT = "Approved subject"
BODY = "Approved message body"


class DispatchDatabase:
    def __init__(
        self,
        recipient,
        suppressed=False,
        deliverable=True,
        existing_message=None,
    ):
        self.recipient = recipient
        self.suppressed = suppressed
        self.deliverable = deliverable
        self.existing_message = existing_message
        self.events = []
        self.updates = []

    @contextmanager
    def connection(self):
        yield DispatchConnection(self)


class DispatchConnection:
    def __init__(self, database):
        self.database = database

    def cursor(self):
        return DispatchCursorContext(self.database)


class DispatchCursorContext:
    def __init__(self, database):
        self.cursor = DispatchCursor(database)

    def __enter__(self):
        return self.cursor

    def __exit__(self, exc_type, exc_value, traceback):
        return False


class DispatchCursor:
    def __init__(self, database):
        self.database = database
        self.result = None

    def execute(self, query, params=None):
        sql = " ".join(query.lower().split())
        self.database.events.append(("sql", sql))
        if sql.startswith("update outreach_messages"):
            self.database.updates.append((sql, params))

        if sql.startswith("select id, recipient, status, sent_at"):
            self.result = self.database.existing_message
        elif sql.startswith("select cm.value from campaign_drafts"):
            self.result = (self.database.recipient,)
        elif sql.startswith("select cm.verified_status"):
            self.result = ("deliverable",) if self.database.deliverable else None
        elif sql.startswith("select 1 from suppression_entries"):
            self.result = (1,) if self.database.suppressed else None
        elif "a.content_hash" in sql and sql.startswith("select d.campaign_id"):
            content_hash = hashlib.sha256(
                f"{self.database.recipient}:{SUBJECT}:{BODY}".encode()
            ).hexdigest()
            self.result = (
                CAMPAIGN_ID,
                SUBJECT,
                BODY,
                {},
                APPROVAL_ID,
                content_hash,
                self.database.recipient,
            )
        elif sql.startswith("select 1 from outreach_messages where idempotency_key"):
            self.result = None
        elif sql.startswith("select 1 from outreach_messages where draft_id"):
            self.result = None
        elif sql.startswith("select status, daily_limit"):
            self.result = ("active", 50)
        elif sql.startswith("select count(*)"):
            self.result = (0,)
        elif sql.startswith("select d.campaign_id, d.edited_subject"):
            self.result = (
                CAMPAIGN_ID,
                SUBJECT,
                BODY,
                {},
                APPROVAL_ID,
                self.database.recipient,
            )
        elif sql.startswith("insert into outreach_messages"):
            self.result = (MESSAGE_ID,)
        elif sql.startswith("update outreach_messages") and "returning sent_at" in sql:
            self.result = (datetime.now(timezone.utc),)
        else:
            self.result = None

    def fetchone(self):
        return self.result


class StubProvider:
    api_key = "test-provider-key"
    from_address = "outreach@verified-mail-provider.com"

    def __init__(self, events, status_check_result=None, send_exception=None):
        self.events = events
        self.status_check_result = status_check_result
        self.send_exception = send_exception
        self.send_calls = []
        self.check_status_calls = []

    def send(self, **kwargs):
        self.events.append(("provider", "send"))
        self.send_calls.append(kwargs)
        if self.send_exception:
            raise self.send_exception
        return {
            "tracking_id": kwargs["tracking_id"],
            "provider_message_id": "provider-message-1",
            "sandbox": True,
            "status": None,
        }

    def check_status(self, *args, **kwargs):
        self.check_status_calls.append((args, kwargs))
        return self.status_check_result


def configure_dispatch(
    client,
    authenticated_user,
    monkeypatch,
    database,
    status_check_result=None,
    send_exception=None,
):
    authenticated_user(
        {
            "id": "test-admin",
            "email": "admin@test.com",
            "full_name": "Test Admin",
            "role": "admin",
        }
    )
    provider = StubProvider(database.events, status_check_result, send_exception)
    monkeypatch.setattr(approvals, "get_conn", database.connection)
    monkeypatch.setattr(approvals, "transaction", database.connection)
    monkeypatch.setattr(approvals, "EmailProviderClient", lambda: provider)
    monkeypatch.setattr(
        approvals,
        "get_settings",
        lambda: SimpleNamespace(
            EMAIL_UNSUBSCRIBE_URL="https://unsubscribe.mail-provider.com/unsubscribe"
        ),
    )
    return provider


@pytest.mark.parametrize(
    ("recipient", "suppressed"),
    [
        ("invalid-recipient", False),
        ("person@example.com", True),
    ],
)
def test_dispatch_rejects_invalid_or_suppressed_recipient_before_send(
    client, authenticated_user, monkeypatch, recipient, suppressed
):
    database = DispatchDatabase(recipient, suppressed=suppressed)
    provider = configure_dispatch(client, authenticated_user, monkeypatch, database)

    response = client.post(
        "/api/v1/dispatch/send",
        json={"draft_id": DRAFT_ID, "idempotency_key": IDEMPOTENCY_KEY},
    )

    assert response.status_code == 409
    assert provider.send_calls == []
    assert not any(
        sql.startswith("insert into outreach_messages")
        for event_type, sql in database.events
        if event_type == "sql"
    )


def test_dispatch_validates_then_reserves_and_calls_provider(
    client, authenticated_user, monkeypatch
):
    database = DispatchDatabase("person@example.com")
    provider = configure_dispatch(client, authenticated_user, monkeypatch, database)

    response = client.post(
        "/api/v1/dispatch/send",
        json={"draft_id": DRAFT_ID, "idempotency_key": IDEMPOTENCY_KEY},
    )

    assert response.status_code == 200
    assert response.json()["status"] == "sent"
    assert provider.send_calls == [
        {
            "to": "person@example.com",
            "subject": SUBJECT,
            "html": BODY,
            "unsubscribe_url": "https://unsubscribe.mail-provider.com/unsubscribe",
            "tracking_id": IDEMPOTENCY_KEY,
        }
    ]
    suppression_index = next(
        index
        for index, event in enumerate(database.events)
        if event[0] == "sql" and event[1].startswith("select 1 from suppression_entries")
    )
    reservation_index = next(
        index
        for index, event in enumerate(database.events)
        if event[0] == "sql" and event[1].startswith("insert into outreach_messages")
    )
    provider_index = database.events.index(("provider", "send"))
    assert suppression_index < reservation_index < provider_index


@pytest.mark.parametrize(
    ("outcome", "provider_status", "http_status", "expected_status"),
    [
        (StatusCheckOutcome.CONFIRMED_FOUND, "processed", 409, "queued"),
        (StatusCheckOutcome.CONFIRMED_FOUND, "delivered", 200, "sent"),
        (StatusCheckOutcome.CONFIRMED_FOUND, "bounce", 200, "failed"),
        (StatusCheckOutcome.CONFIRMED_NOT_FOUND, None, 409, "unknown"),
        (StatusCheckOutcome.INCONCLUSIVE, None, 409, "unknown"),
    ],
)
def test_repeated_idempotency_key_reconciles_without_resending(
    client,
    authenticated_user,
    monkeypatch,
    outcome,
    provider_status,
    http_status,
    expected_status,
):
    sent_at = datetime.now(timezone.utc)
    database = DispatchDatabase(
        "person@example.com",
        existing_message=(
            MESSAGE_ID,
            "person@example.com",
            "unknown",
            sent_at,
        ),
    )
    provider = configure_dispatch(
        client,
        authenticated_user,
        monkeypatch,
        database,
        StatusCheckResult(outcome, provider_status),
    )

    response = client.post(
        "/api/v1/dispatch/send",
        json={"draft_id": DRAFT_ID, "idempotency_key": IDEMPOTENCY_KEY},
    )

    assert response.status_code == http_status
    response_body = response.json()
    assert response_body.get("dispatch_status", response_body.get("status")) == (
        expected_status
    )
    assert provider.send_calls == []
    assert len(provider.check_status_calls) == 1
    args, kwargs = provider.check_status_calls[0]
    assert args[0] == "person@example.com"
    assert kwargs["tracking_id"] == IDEMPOTENCY_KEY


def test_reconciliation_handles_null_sent_at(
    client, authenticated_user, monkeypatch
):
    database = DispatchDatabase(
        "person@example.com",
        existing_message=(
            MESSAGE_ID,
            "person@example.com",
            "queued",
            None,
        ),
    )
    provider = configure_dispatch(
        client,
        authenticated_user,
        monkeypatch,
        database,
        StatusCheckResult(StatusCheckOutcome.CONFIRMED_FOUND, "delivered"),
    )

    before_check = datetime.now(timezone.utc)
    response = client.post(
        "/api/v1/dispatch/send",
        json={"draft_id": DRAFT_ID, "idempotency_key": IDEMPOTENCY_KEY},
    )
    after_check = datetime.now(timezone.utc)

    assert response.status_code == 200
    assert response.json()["status"] == "sent"
    assert response.json()["sent_at"] is None
    assert provider.send_calls == []
    assert len(provider.check_status_calls) == 1
    args, kwargs = provider.check_status_calls[0]
    assert before_check - timedelta(seconds=32) <= args[1]
    assert args[1] <= after_check - timedelta(seconds=28)
    assert kwargs["tracking_id"] == IDEMPOTENCY_KEY


@pytest.mark.parametrize(
    ("provider_error", "expected_status"),
    [
        (EmailProviderError("timeout with unknown outcome"), "unknown"),
        (EmailProviderAPIError("rejected", status_code=400), "failed"),
        (EmailProviderAPIError("server error", status_code=500), "unknown"),
    ],
)
def test_provider_failure_persists_safe_state(
    client,
    authenticated_user,
    monkeypatch,
    provider_error,
    expected_status,
):
    database = DispatchDatabase("person@example.com")
    provider = configure_dispatch(
        client,
        authenticated_user,
        monkeypatch,
        database,
        send_exception=provider_error,
    )

    response = client.post(
        "/api/v1/dispatch/send",
        json={"draft_id": DRAFT_ID, "idempotency_key": IDEMPOTENCY_KEY},
    )

    assert response.status_code == 502
    assert response.json()["dispatch_status"] == expected_status
    assert len(provider.send_calls) == 1
    assert database.updates[-1][1][0] == expected_status
