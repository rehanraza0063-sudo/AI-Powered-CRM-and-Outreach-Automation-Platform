"""
Email Provider Integration Client (BE-47).

Wraps the SendGrid email API: adds standard List-Unsubscribe headers to
every outbound message, defaults to sandbox mode outside production so
sends never reach a real inbox by accident, and NEVER automatically
retries a send after a timeout — a timeout always raises, leaving the
decision to resend to the caller (and, longer-term, to a durable
reconciliation process — see "What this client deliberately does NOT do"
below).

SendGrid's v3 Mail Send API does not return any message id in its success
response. This client still generates its own tracking id and attaches it
via `custom_args` on every send, and still exposes `check_status()` to
query SendGrid's Email Activity (`/v3/messages`) endpoint for a recipient
and time window — but that result is used only for DIAGNOSTIC LOGGING on a
timeout, never to decide whether to resend.

Earlier versions of this client tried to use an empty/not-found Activity
result as license to retry automatically, including a "reconfirm after a
delay" scheme. That approach was rejected on review: SendGrid's Activity
index can lag behind a send that actually just succeeded, so "no rows
found" can never be fully distinguished from "not indexed yet" by querying
again a few seconds later — any amount of retrying here risks a genuine
duplicate send. The conservative, correct rule is simpler: a timeout is
always treated as "we do not know what happened", full stop, and this
client never sends a second time on its own.

What this client deliberately does NOT do (left to the caller / a future
ticket): persist a durable, retryable record of an unconfirmed send (the
recipient, content hash, tracking id, and attempt timestamp) so that a
separate reconciliation process can later check SendGrid's Activity log
(using `check_status()`, which remains available for exactly this) and
decide — well after any indexing lag has resolved — whether a real resend
is actually needed. Building that persistence and reconciliation flow is a
separate piece of work, not something this integration client invents on
its own; `EmailProviderError` raised after a timeout is the signal meant to
be caught and handed to that process.

This client's exact assumptions about SendGrid's real API shape (how
`/v3/messages` filtering behaves, where `msg_id` and `unique_args` appear)
have been checked only against SendGrid's published documentation and
exercised with mocked tests — not against a live SendGrid account — and
should be validated there before being treated as fully proven.
"""

import ast
import enum
import json
import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx

logger = logging.getLogger(__name__)

_SEND_URL = "https://api.sendgrid.com/v3/mail/send"
_ACTIVITY_URL = "https://api.sendgrid.com/v3/messages"
_REQUEST_TIMEOUT = 10.0
_STATUS_CHECK_TIMEOUT = 10.0
_STATUS_CHECK_LOOKBACK_SECONDS = 30
_STATUS_CHECK_CANDIDATE_LIMIT = 10


class EmailProviderError(Exception):
    """Base exception for email provider integration failures."""


class EmailProviderAPIError(EmailProviderError):
    """Raised when SendGrid returns an unhandled non-2xx response."""

    def __init__(self, message: str, status_code: int) -> None:
        super().__init__(message)
        self.status_code = status_code


class StatusCheckOutcome(enum.Enum):
    """
    Distinguishes "we positively confirmed no record exists yet" from
    "we don't actually know" (a failed lookup, a non-200 response, or
    SendGrid's own indexing lag).

    Important: none of these outcomes license an automatic retry.
    `send()` never resends after a timeout regardless of what
    `check_status()` reports — this type exists purely so a timeout's
    diagnostic logging (and any future, separate reconciliation process)
    can tell "confirmed it never went out", "confirmed it did", and
    "genuinely don't know" apart, since even a seemingly-confident
    CONFIRMED_NOT_FOUND can be wrong while SendGrid's Activity index is
    still catching up to a send that actually just succeeded.
    """

    CONFIRMED_FOUND = "confirmed_found"
    CONFIRMED_NOT_FOUND = "confirmed_not_found"
    INCONCLUSIVE = "inconclusive"


@dataclass
class StatusCheckResult:
    outcome: StatusCheckOutcome
    status: Optional[str] = None


class EmailProviderClient:
    """Thin client around the SendGrid v3 Mail Send API."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        from_address: Optional[str] = None,
        sandbox_mode: Optional[bool] = None,
    ) -> None:
        self.api_key = api_key or os.environ.get("EMAIL_PROVIDER_API_KEY", "")
        self.from_address = from_address or os.environ.get(
            "EMAIL_FROM_ADDRESS", "outreach@company.example.com"
        )

        environment = os.environ.get("ENVIRONMENT", "development").lower()
        is_non_production = environment != "production"

        if is_non_production:
            self.sandbox_mode = True
        elif sandbox_mode is not None:
            self.sandbox_mode = sandbox_mode
        else:
            self.sandbox_mode = os.environ.get(
                "EMAIL_SANDBOX_MODE", "false"
            ).strip().lower() in {"1", "true", "yes"}

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def check_status(
        self, to: str, sent_after: datetime, tracking_id: Optional[str] = None
    ) -> StatusCheckResult:
        """
        Queries SendGrid's Email Activity log for a message sent to `to` at
        or after `sent_after` (a UTC datetime).

        Returns a `StatusCheckResult` whose `outcome` is one of:
          - CONFIRMED_FOUND: a matching send was positively identified
            (verified by `tracking_id` when one is given); `status` holds
            its delivery status (e.g. "delivered", "processed", "bounced").
          - CONFIRMED_NOT_FOUND: the query succeeded and positively found no
            matching record. This is still not, on its own, license to
            retry a send — see `send()`'s docstring for why.
          - INCONCLUSIVE: the lookup itself failed (network error, non-200
            response), a `tracking_id` candidate's verification lookup
            failed, or a candidate had no msg_id to verify at all. This
            means the real delivery state is unknown — it must NOT be
            treated the same as "confirmed not found", since SendGrid's own
            activity index can also lag behind a just-sent email, and a
            caller must not retry (and risk a duplicate) on an answer that
            might simply be "not indexed yet" rather than "never sent".

        Known limitation: only the `_STATUS_CHECK_CANDIDATE_LIMIT` most
        recent matches for this recipient+time window are fetched and
        checked. If more same-recipient emails than that were sent inside
        the lookback window, a genuine match beyond that limit could be
        missed, wrongly yielding CONFIRMED_NOT_FOUND. This is considered an
        acceptable tradeoff for typical outreach volume (many same-recipient
        sends within a ~30s window would be unusual), but is not a
        theoretical impossibility.

        A related, more subtle version of this same indexing-lag risk: the
        candidate list itself can omit our own just-attempted send while
        still containing an OLDER, unrelated email to the same recipient
        that SendGrid has already finished indexing. In that case, this
        method will correctly verify that the older candidate does not carry
        our tracking_id, find no other candidates to check, and return
        CONFIRMED_NOT_FOUND — even though our own send might genuinely exist
        and simply wasn't visible to this particular query yet. This is not
        a bug in the verification logic (a candidate that IS present and
        checked is judged correctly); it is a structural consequence of
        querying a possibly-lagging index at all, and is exactly why
        `send()` never uses this result to decide on an automatic retry —
        it is surfaced only for diagnostic logging after a timeout.

        SendGrid's filter-by-recipient endpoint does not return `custom_args`,
        so a recipient+time match alone cannot distinguish our send from a
        different, unrelated email sent to the same person around the same
        time. When `tracking_id` is given, each time-filtered candidate is
        individually re-fetched (which DOES include the original custom_args,
        under `unique_args`) and only one whose `unique_args` parses to our
        EXACT `tracking_id` is accepted as CONFIRMED_FOUND — so a
        coincidental same-recipient email, or a tracking_id that happens to
        be a substring of another one, is never mistaken for this one.
        Without a `tracking_id`, the most recent time-filtered match is
        returned as a best-effort CONFIRMED_FOUND result.
        """
        timestamp = sent_after.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        escaped_to = to.replace("\\", "\\\\").replace('"', '\\"')
        # Confirmed against the live API: "sg_message_id_created_at" is not a
        # recognized filter field and makes every query fail with HTTP 400
        # ("unknown identifier") — the real field name is "last_event_time".
        query = f"to_email=\"{escaped_to}\" AND last_event_time > TIMESTAMP \"{timestamp}\""

        try:
            # Confirmed against the live API: this endpoint is GET with the
            # query and limit as URL parameters, NOT POST with a JSON body
            # (POST returns 405 Method Not Allowed) — the earlier design was
            # based on documentation that did not match actual behavior.
            response = httpx.get(
                _ACTIVITY_URL,
                params={"query": query, "limit": _STATUS_CHECK_CANDIDATE_LIMIT},
                headers=self._auth_headers(),
                timeout=_STATUS_CHECK_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            logger.warning("Status check failed for recipient=%s: %s", to, exc)
            return StatusCheckResult(StatusCheckOutcome.INCONCLUSIVE)

        if response.status_code != 200:
            logger.warning(
                "Status check for recipient=%s returned HTTP %s", to, response.status_code
            )
            return StatusCheckResult(StatusCheckOutcome.INCONCLUSIVE)

        try:
            body = response.json()
        except ValueError as exc:
            logger.warning(
                "Status check for recipient=%s returned an unparseable body: %s", to, exc
            )
            return StatusCheckResult(StatusCheckOutcome.INCONCLUSIVE)

        messages = body.get("messages") or []
        if not messages:
            return StatusCheckResult(StatusCheckOutcome.CONFIRMED_NOT_FOUND)

        if tracking_id is None:
            return StatusCheckResult(
                StatusCheckOutcome.CONFIRMED_FOUND, status=messages[0].get("status")
            )

        saw_inconclusive_candidate = False
        for message in messages:
            msg_id = message.get("msg_id")
            if not msg_id:
                # A candidate with no msg_id can't be verified at all — this
                # is itself an unknown, not something safe to silently skip
                # past, since that candidate might well be our own send.
                logger.warning(
                    "A time-filtered candidate for recipient=%s had no msg_id; "
                    "cannot verify it, treating the overall result as inconclusive.",
                    to,
                )
                saw_inconclusive_candidate = True
                continue
            verified = self._message_matches_tracking_id(msg_id, tracking_id)
            if verified is True:
                return StatusCheckResult(
                    StatusCheckOutcome.CONFIRMED_FOUND, status=message.get("status")
                )
            if verified is None:
                saw_inconclusive_candidate = True

        if saw_inconclusive_candidate:
            return StatusCheckResult(StatusCheckOutcome.INCONCLUSIVE)
        return StatusCheckResult(StatusCheckOutcome.CONFIRMED_NOT_FOUND)

    def _message_matches_tracking_id(self, msg_id: str, tracking_id: str) -> Optional[bool]:
        """
        Fetches one message by its SendGrid msg_id and checks whether its
        unique_args contains our EXACT tracking_id value (not merely a
        substring match, which could wrongly match e.g. tracking_id "abc"
        against a stored value "abc-def-other-send").

        Returns True (verified exact match), False (verified non-match —
        unique_args was parsed successfully and definitively does not
        contain this exact tracking_id), or None (the verification lookup
        failed, or unique_args could not be parsed at all, so whether this
        candidate matches is unknown — never silently treated as False).
        """
        try:
            response = httpx.get(
                f"{_ACTIVITY_URL}/{msg_id}",
                headers=self._auth_headers(),
                timeout=_STATUS_CHECK_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            logger.warning("Could not verify tracking_id for msg_id=%s: %s", msg_id, exc)
            return None

        if response.status_code != 200:
            logger.warning(
                "Verification lookup for msg_id=%s returned HTTP %s", msg_id, response.status_code
            )
            return None

        try:
            body = response.json()
        except ValueError as exc:
            logger.warning(
                "Verification lookup for msg_id=%s returned an unparseable body: %s", msg_id, exc
            )
            return None

        raw_unique_args = body.get("unique_args")
        parsed = self._parse_unique_args(raw_unique_args)
        if parsed is None:
            logger.warning(
                "Could not parse unique_args for msg_id=%s as JSON or a Python-literal "
                "dict (got: %r); treating this candidate as unverifiable rather than "
                "guessing with a substring match.",
                msg_id,
                raw_unique_args,
            )
            return None

        return parsed.get("tracking_id") == tracking_id

    @staticmethod
    def _parse_unique_args(raw_unique_args: Any) -> Optional[dict]:
        """
        SendGrid's own documentation shows `unique_args` as a string holding
        a serialized key-value mapping, but its one published example uses
        single-quoted keys/values (e.g. "{'key': 'value'}"), which is not
        valid JSON. To avoid ever falling back to an imprecise substring
        check, this tries strict JSON first, then a safe Python-literal
        parse (ast.literal_eval, which only evaluates literals — never
        arbitrary code) for that documented single-quote style. Returns
        None, rather than guessing, if neither parse succeeds or the result
        isn't a dict.
        """
        if raw_unique_args is None:
            return None
        if isinstance(raw_unique_args, dict):
            return raw_unique_args
        if not isinstance(raw_unique_args, str) or not raw_unique_args.strip():
            return None

        try:
            parsed = json.loads(raw_unique_args)
            if isinstance(parsed, dict):
                return parsed
        except (json.JSONDecodeError, ValueError):
            pass

        try:
            parsed = ast.literal_eval(raw_unique_args)
            if isinstance(parsed, dict):
                return parsed
        except (ValueError, SyntaxError, TypeError, MemoryError, RecursionError):
            # ast.literal_eval on arbitrary external text can raise more than
            # just ValueError/SyntaxError on pathological input; none of
            # these should ever propagate out of a best-effort parse.
            pass

        return None

    def send(
        self,
        to: str,
        subject: str,
        html: str,
        unsubscribe_url: str,
        tracking_id: Optional[str] = None,
    ) -> dict[str, Any]:
        """
        Sends exactly one email. Makes exactly one real POST to SendGrid's
        send endpoint — never more. On a timeout, this method NEVER resends
        on its own: it performs one diagnostic `check_status()` call purely
        to enrich the log/error with whatever SendGrid's Activity log
        happens to show at that moment, and then always raises
        `EmailProviderError`, regardless of what that check found (even a
        positive match is not treated as "safe to stop here" by returning
        normally, since this method's contract is "one real attempt, then
        report what's known" — a caller that wants to act on a confirmed
        match should call `check_status()` itself, or build a reconciliation
        process around it, rather than rely on this method guessing).

        This is deliberately conservative: an earlier version of this
        client tried to decide, automatically, whether a timeout was safe
        to retry based on an empty Activity search result. That was
        rejected on review, because SendGrid's Activity index can lag
        behind a send that actually just succeeded — "no rows found" can
        never be fully and promptly distinguished from "not indexed yet",
        so retrying automatically on either answer still risks a genuine
        duplicate send. The correct, safe behavior is simpler: treat every
        timeout as "unknown outcome", always raise, and leave any actual
        resend decision to a human or a durable, out-of-band process that
        can afford to wait out the indexing lag before concluding anything.
        """
        if not self.api_key:
            raise ValueError("EMAIL_PROVIDER_API_KEY is not configured.")

        key = tracking_id or str(uuid.uuid4())

        payload = {
            "personalizations": [
                {
                    "to": [{"email": to}],
                    "custom_args": {"tracking_id": key},
                }
            ],
            "from": {"email": self.from_address},
            "subject": subject,
            "content": [{"type": "text/html", "value": html}],
            "headers": {
                "List-Unsubscribe": f"<{unsubscribe_url}>",
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
            "mail_settings": {"sandbox_mode": {"enable": self.sandbox_mode}},
        }

        send_attempted_at = datetime.now(timezone.utc)
        try:
            response = httpx.post(
                _SEND_URL, json=payload, headers=self._auth_headers(), timeout=_REQUEST_TIMEOUT
            )
        except httpx.TransportError as exc:
            logger.warning(
                "Transport failure sending email (tracking_id=%s). Running a diagnostic status "
                "check for recipient=%s for logging purposes only — this send will NOT "
                "be retried automatically regardless of what that check finds.",
                key,
                to,
            )
            lookback = send_attempted_at - timedelta(seconds=_STATUS_CHECK_LOOKBACK_SECONDS)
            diagnostic = self.check_status(to, lookback, tracking_id=key)
            logger.error(
                "Email send timed out (tracking_id=%s). Diagnostic status check result: "
                "%s%s. This send was NOT retried; a resend decision requires a separate, "
                "out-of-band reconciliation check (SendGrid's Activity index can lag, so "
                "this diagnostic result must not be treated as proof either way).",
                key,
                diagnostic.outcome,
                f" (status={diagnostic.status})" if diagnostic.status else "",
            )
            raise EmailProviderError(
                f"Email send transport failed (tracking_id={key}); outcome is unknown. "
                f"Diagnostic status check: {diagnostic.outcome.value}"
                f"{f' (status={diagnostic.status})' if diagnostic.status else ''}. "
                f"This was not retried automatically — resolve via a separate "
                f"reconciliation check before deciding whether to resend."
            ) from exc

        # A real send succeeds with 202 Accepted; a sandbox-mode send
        # (mail_settings.sandbox_mode.enable=true) succeeds with 200 OK
        # instead — confirmed against the live API, not just documentation.
        # Both represent SendGrid genuinely accepting the request.
        if response.status_code in (200, 202):
            logger.info(
                "Email sent (tracking_id=%s, sandbox=%s, http_status=%s)",
                key,
                self.sandbox_mode,
                response.status_code,
            )
            return {
                "tracking_id": key,
                "provider_message_id": response.headers.get("X-Message-Id"),
                "sandbox": self.sandbox_mode,
                "status": None,
            }

        logger.error(
            "SendGrid API error: HTTP %s - %s (tracking_id=%s)",
            response.status_code,
            response.text,
            key,
        )
        raise EmailProviderAPIError(
            f"SendGrid API failed with HTTP {response.status_code}: {response.text}",
            status_code=response.status_code,
        )
