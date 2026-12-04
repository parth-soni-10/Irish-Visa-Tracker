#!/usr/bin/env python3
"""
Stamp renewal processing-date tracker - GitHub Actions cron job.

Each run:
1. Fetches the current ISD processing page.
2. Finds every stamp category's processing date shown on the page.
3. Computes the lag vs today (calendar days + weeks).
4. Appends one row per (run date, category) to data/stamp_1g.json
   (creates it if missing).
5. Skips pairs already recorded (cron re-runs are safe).

The JSON file is the dashboard's data source - index.html fetches it
directly and builds advancement-rate + ETA projections from it.

Row schema:
    {
        "run_date": "2026-09-09",        # YYYY-MM-DD
        "run_time": "08:31:05",          # HH:MM:SS UTC the page was observed
        "category": "1G",                # ISD stamp category (rows written
                                         # before multi-category support
                                         # have no key and count as 1G)
        "processing_date": "2026-07-04", # ISD date for that category
        "lag_days": 67,                  # (run_date - processing_date).days
        "lag_weeks": 9.57                # round(lag_days / 7, 2)
    }

Fetching:
    The ISD page now sits behind a Cloudflare managed challenge that answers
    ordinary HTTP clients with 403 and "Just a moment...". When that happens
    (or the page answers any other non-200), the tracker reads the newest
    crawler capture of the same URL within MAX_ARCHIVE_AGE. At the final
    evening attempt (any run from 18:00 UTC) with no capture for today, it
    submits an authenticated Save Page Now job, polls that job until the
    capture completes, then re-reads the archive index and parses the new
    capture through the normal archive path. Save Page Now runs in its
    default HTTP-200-only mode, so a challenge response is never stored as
    data. A Save Page Now refusal is reported with its HTTP status and error
    detail and is recorded as a skipped attempt with a warning, even when an
    older crawler capture exists; the run never parses that stale copy and
    never fails for an upstream block, so a red run means real breakage. The
    monitor alerts once a completed UTC day has no verified observation.
    Archived rows are
    dated by the capture time, never by the run date, so a cached copy cannot
    pass as a fresh observation; copies older than MAX_ARCHIVE_AGE are refused.
    When no route yields a usable page the run writes a flagged
    carried-forward row and records a skipped attempt; an upstream block never
    fails the run. A transient archive failure (connection reset, 429 or 5xx)
    is retried with a short backoff that honours Retry-After; a failure that
    survives the retries is reported as an Internet Archive failure, not as an
    ISD page failure.

Requirements:
    pip install requests beautifulsoup4

Run:
    python track_1g.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


try:
    import requests
    from bs4 import BeautifulSoup
except ImportError as exc:  # pragma: no cover - surfaced clearly in cron logs
    print(f"ERROR: missing dependency ({exc}). Run: pip install requests beautifulsoup4",
          file=sys.stderr)
    sys.exit(2)


ISD_URL = (
    "https://www.irishimmigration.ie/registering-your-immigration-permission/"
    "how-to-renew-your-current-permission/"
    "renewing-your-registration-permission-if-you-live-in-the-republic-of-ireland/"
)

# JSON history lives in the repo so the static dashboard can fetch it.
DATA_FILE = Path(__file__).resolve().parent / "data" / "stamp_1g.json"

# Raw fetched pages are committed for audit, not served. Keep a bounded window
# per source so a daily HTML file cannot grow the repository forever.
SOURCE_ARTIFACTS_RETENTION = 30
STAMP_1G_ARCHIVE_OFFICE = "stamp-1g"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/139.0 Safari/537.36"
    )
}

# Fallback source when the live page is behind Cloudflare's challenge. The
# Internet Archive crawls this page about twice a day (09:00 and 17:00 UTC on
# 2026-11-27..30), so an early-morning run can use the previous afternoon's
# capture. 36 h accepts that; anything older is refused, because its dates
# cannot be presented as today's observation. At the final attempt, Save Page
# Now can create a same-day capture instead of waiting for the next crawl.
MAX_ARCHIVE_AGE = timedelta(hours=36)
WAYBACK_CDX_URL = "https://web.archive.org/cdx/search/cdx"
WAYBACK_SNAPSHOT_URL = "https://web.archive.org/web/{timestamp}id_/{url}"
# Authenticated Save Page Now fallback. The normal Wayback crawler only visits
# the ISD page twice a day, so a blocked final attempt can ask Save Page Now
# for a capture now instead of depending on the next crawl. SPN2 returns a job
# id; its status endpoint is polled until the capture is available in CDX.
SAVE_PAGE_NOW_URL = "https://web.archive.org/save"
SAVE_PAGE_NOW_STATUS_URL = "https://web.archive.org/save/status/{job_id}"
SAVE_PAGE_NOW_ACCESS_KEY_ENV = "IA_ACCESS_KEY"
SAVE_PAGE_NOW_SECRET_KEY_ENV = "IA_SECRET_KEY"
SAVE_PAGE_NOW_TIMEOUT_SECONDS = 120
SAVE_PAGE_NOW_STATUS_TIMEOUT_SECONDS = 30
SAVE_PAGE_NOW_POLL_INTERVAL_SECONDS = 5.0
# 36 polls at five seconds is a three-minute submission window. A normal SPN
# capture completes in well under a minute; the bounded wait keeps a stuck job
# from hanging the workflow.
SAVE_PAGE_NOW_POLL_ATTEMPTS = 36
# CDX can lag a completed capture by a few seconds. Poll the index briefly so
# the new capture is read through latest_archive_capture(), not by trusting a
# status response to be the page HTML.
SAVE_PAGE_NOW_INDEX_POLL_INTERVAL_SECONDS = 5.0
SAVE_PAGE_NOW_INDEX_POLL_ATTEMPTS = 12
# The archive's public endpoints are shared and rate-limited: a GitHub runner
# can see 429 where the same request works from a laptop, so transient
# connection resets, 429s and 5xx responses are retried a few times with
# backoff, honouring Retry-After when it is a plain number of seconds. A 403
# challenge will not improve on a second request, so it is returned
# immediately for _challenge_reason() to report.
ARCHIVE_ATTEMPTS = 3
ARCHIVE_RETRY_DELAY_SECONDS = 2.0
ARCHIVE_MAX_RETRY_DELAY_SECONDS = 15.0
ARCHIVE_RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})

# From this hour on, a day that is still missing is a real outage: the final
# attempt has happened and it can ask Save Page Now for the same-day capture.
# Earlier runs (and late deliveries before this hour) just skip.
FINAL_ATTEMPT_UTC_HOUR = 18


class IsdFetchError(RuntimeError):
    """The ISD page could not be read live or from the Internet Archive."""


def _archive_source_html(html, observed_at=None, data_dir=None):
    """Store the fetched HTML before parsing and return its relative path.

    The archive is deliberately written before find_all_stamp_dates(): a parser
    regression must not be the only record of what the page actually said.
    Identical bytes are stored once by SHA-256; the newest 30 pages are kept.
    """
    content = html.encode("utf-8") if isinstance(html, str) else bytes(html)
    if not content:
        raise ValueError("archive: refusing to store an empty response")
    sha = hashlib.sha256(content).hexdigest()
    base = Path(data_dir or DATA_FILE.parent)
    folder = base / "source-artifacts" / STAMP_1G_ARCHIVE_OFFICE

    existing = next(folder.glob(f"*-{sha}.html"), None)
    if existing is not None:
        return existing.relative_to(base).as_posix()

    moment = observed_at or datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    stamp = moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{stamp}-{sha}.html"
    path.write_bytes(content)

    for old in sorted(folder.glob("*.html"))[:-SOURCE_ARTIFACTS_RETENTION]:
        try:
            old.unlink()
        except OSError:
            pass
    return path.relative_to(base).as_posix()


def is_final_attempt(now: datetime | None = None) -> bool:
    """Whether this run must fail when today has no new observation.

    Runs land at whatever hour GitHub delivers them, so the clock alone
    decides: before the evening window a missing day is expected and a later
    capture can still cover it; from FINAL_ATTEMPT_UTC_HOUR on it is a real
    outage.
    """
    now = now or datetime.now(timezone.utc)
    return now.hour >= FINAL_ATTEMPT_UTC_HOUR


def _write_attempt_outcome(path: str | None, reason: str) -> None:
    """Leave the workflow the reason a blocked final attempt was skipped.

    An upstream block exits 0 so a red run keeps meaning real breakage. The
    workflow treats the file as a skipped attempt, with this reason, instead
    of counting it as a successful observation.
    """
    if not path:
        return
    try:
        Path(path).write_text(reason, encoding="utf-8")
    except OSError as exc:
        print(f"WARNING: could not write the attempt outcome to {path}: "
              f"{exc}", file=sys.stderr)


def _challenge_reason(response: requests.Response) -> str | None:
    """Why a response is not the stamp table, or None when it is usable.

    Cloudflare answers the challenge with 403 and either the `cf-mitigated`
    header or the "Just a moment..." interstitial. Treat every non-200 as
    unusable too, so a 429 or 503 takes the same fallback instead of failing
    the day outright.
    """
    body = (response.text or "")[:4000].lower()
    challenged = (
        response.headers.get("cf-mitigated", "").strip().lower() == "challenge"
        or "just a moment" in body
        or "performing security verification" in body
    )
    if response.status_code == 200 and not challenged:
        return None
    if challenged:
        return f"HTTP {response.status_code} Cloudflare challenge"
    return f"HTTP {response.status_code}"


def _archive_url(captured_at: datetime) -> str:
    """Raw-html snapshot URL for a capture timestamp (the `id_` keeps it clean)."""
    return WAYBACK_SNAPSHOT_URL.format(
        timestamp=captured_at.strftime("%Y%m%d%H%M%S"), url=ISD_URL)


def _retry_delay(response: requests.Response | None, attempt: int) -> float:
    """Backoff before the next archive attempt, honouring Retry-After."""
    delay = ARCHIVE_RETRY_DELAY_SECONDS * (2 ** attempt)
    retry_after = ""
    if response is not None:
        retry_after = str(response.headers.get("Retry-After", "")).strip()
    if retry_after.isdigit():
        delay = max(delay, float(retry_after))
    return min(delay, ARCHIVE_MAX_RETRY_DELAY_SECONDS)


def _archive_get(url: str, **kwargs) -> requests.Response:
    """GET the Internet Archive, retrying transient failures with backoff."""
    last_attempt = ARCHIVE_ATTEMPTS - 1
    for attempt in range(ARCHIVE_ATTEMPTS):
        try:
            response = requests.get(url, **kwargs)
        except requests.RequestException:
            if attempt == last_attempt:
                raise
            time.sleep(_retry_delay(None, attempt))
            continue
        if attempt < last_attempt \
                and response.status_code in ARCHIVE_RETRY_STATUSES:
            time.sleep(_retry_delay(response, attempt))
            continue
        return response
    raise RuntimeError("archive retry loop did not return")  # pragma: no cover


def latest_archive_capture() -> datetime | None:
    """Newest HTTP 200 capture of the ISD page, as an aware UTC datetime."""
    try:
        response = _archive_get(
            WAYBACK_CDX_URL,
            params={
                "url": ISD_URL,
                "output": "json",
                "fl": "timestamp,statuscode",
                # Ask for a few and filter here rather than relying on the
                # index's filter syntax; ten captures is about five days.
                "limit": "-10",
            },
            headers=HEADERS,
            timeout=60,
        )
        response.raise_for_status()
    except requests.RequestException as exc:
        raise IsdFetchError(
            f"the Internet Archive capture index could not be read ({exc}); "
            f"check the page manually: {ISD_URL}") from exc
    try:
        rows = response.json() or []
    except ValueError as exc:
        raise IsdFetchError(
            f"the Internet Archive index did not return JSON ({exc}); "
            f"check the page manually: {ISD_URL}") from exc
    if rows and rows[0] and str(rows[0][0]) == "timestamp":
        rows = rows[1:]
    captures = [r for r in rows if len(r) >= 2 and str(r[1]) == "200"]
    if not captures:
        return None
    try:
        return datetime.strptime(str(captures[-1][0]), "%Y%m%d%H%M%S").replace(
            tzinfo=timezone.utc)
    except ValueError:
        return None


def _save_page_now_error(response: requests.Response) -> str:
    """A clear one-line reason when Save Page Now refuses a capture."""
    status = response.status_code
    runtime = str(
        response.headers.get("X-Archive-Wayback-Runtime-Error", "")
    ).strip()
    retry_after = str(response.headers.get("Retry-After", "")).strip()
    details = []
    if runtime:
        details.append(runtime)
    if retry_after:
        details.append(f"Retry-After: {retry_after}")
    # SPN API errors are JSON; error pages are HTML. Keep only useful detail.
    payload = None
    try:
        candidate = response.json()
        if isinstance(candidate, dict):
            payload = candidate
    except (TypeError, ValueError):
        payload = None
    if payload is not None:
        for key in ("status_ext", "message", "error", "exception"):
            value = str(payload.get(key) or "").strip()
            if value and value not in details:
                details.append(value)
    else:
        body = str(getattr(response, "text", "") or "")
        body = re.sub(r"(?is)<(?:script|style)\b.*?</(?:script|style)>", " ",
                      body)
        body = re.sub(r"(?s)<[^>]+>", " ", body)
        body = " ".join(body.split())[:240]
        if body:
            details.append(body)
    suffix = f" ({'; '.join(details)})" if details else ""
    return (
        f"the Internet Archive refused Save Page Now with HTTP {status}"
        f"{suffix}. Nothing was written; check the page manually: {ISD_URL}"
    )


def _save_page_now_headers(access_key: str, secret_key: str) -> dict[str, str]:
    """Headers for the authenticated SPN2 capture and status requests."""
    return {
        **HEADERS,
        "Accept": "application/json",
        "Authorization": f"LOW {access_key}:{secret_key}",
    }


def _save_page_now_credentials() -> tuple[str, str]:
    """Archive.org S3 API keys used by SPN2, or a clear setup error."""
    access_key = str(os.environ.get(SAVE_PAGE_NOW_ACCESS_KEY_ENV, "")).strip()
    secret_key = str(os.environ.get(SAVE_PAGE_NOW_SECRET_KEY_ENV, "")).strip()
    if not access_key or not secret_key:
        raise IsdFetchError(
            "Save Page Now is not configured: set the "
            f"{SAVE_PAGE_NOW_ACCESS_KEY_ENV} and "
            f"{SAVE_PAGE_NOW_SECRET_KEY_ENV} GitHub Actions secrets from "
            "https://archive.org/account/s3.php. Nothing was written; check "
            f"the page manually: {ISD_URL}"
        )
    return access_key, secret_key


def _save_page_now_json(response: requests.Response, context: str) -> dict:
    """Parse an SPN JSON response or report a useful protocol error."""
    try:
        payload = response.json()
    except ValueError as exc:
        raise IsdFetchError(
            f"the Internet Archive's Save Page Now {context} did not return "
            f"JSON ({exc}). Nothing was written; check the page manually: "
            f"{ISD_URL}"
        ) from exc
    if not isinstance(payload, dict):
        raise IsdFetchError(
            f"the Internet Archive's Save Page Now {context} returned an "
            f"unexpected payload ({type(payload).__name__}). Nothing was "
            f"written; check the page manually: {ISD_URL}"
        )
    return payload


def _submit_save_page_now(access_key: str, secret_key: str) -> str:
    """Submit an authenticated SPN2 capture and return its job id."""
    try:
        response = requests.post(
            SAVE_PAGE_NOW_URL,
            # The default capture mode stores only an HTTP 200 page. Never send
            # capture_all: it would let a Cloudflare challenge response be
            # stored as if it were the processing table.
            data={"url": ISD_URL},
            headers=_save_page_now_headers(access_key, secret_key),
            timeout=SAVE_PAGE_NOW_TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise IsdFetchError(
            "the Internet Archive refused Save Page Now because the request "
            f"failed ({exc}). Nothing was written; check the page manually: "
            f"{ISD_URL}"
        ) from exc
    runtime_error = str(
        response.headers.get("X-Archive-Wayback-Runtime-Error", "")
    ).strip()
    if response.status_code >= 400 or runtime_error:
        raise IsdFetchError(_save_page_now_error(response))
    payload = _save_page_now_json(response, "capture request")
    job_id = str(payload.get("job_id") or "").strip()
    if not job_id:
        raise IsdFetchError(
            "the Internet Archive refused Save Page Now: it did not return a "
            f"job id. Nothing was written; check the page manually: {ISD_URL}"
        )
    return job_id


def _save_page_now_status(
    job_id: str, access_key: str, secret_key: str
) -> datetime | None:
    """Return the completed capture time, or None while SPN is still working."""
    # A cache-buster keeps a CDN from serving an earlier "pending" response
    # for the whole polling window.
    url = (SAVE_PAGE_NOW_STATUS_URL.format(job_id=job_id)
           + f"?timestamp={int(time.time())}")
    try:
        response = _archive_get(
            url,
            headers=_save_page_now_headers(access_key, secret_key),
            timeout=SAVE_PAGE_NOW_STATUS_TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise IsdFetchError(
            f"the Internet Archive's Save Page Now job {job_id} could not be "
            f"checked ({exc}). Nothing was written; check the page manually: "
            f"{ISD_URL}"
        ) from exc
    runtime_error = str(
        response.headers.get("X-Archive-Wayback-Runtime-Error", "")
    ).strip()
    if response.status_code >= 400 or runtime_error:
        raise IsdFetchError(_save_page_now_error(response))
    payload = _save_page_now_json(response, f"job {job_id} status")
    status = str(payload.get("status") or "").strip().lower()
    if status == "success":
        http_status = payload.get("http_status")
        if http_status is not None and str(http_status).strip() != "200":
            raise IsdFetchError(
                f"the Internet Archive's Save Page Now job {job_id} completed "
                f"with HTTP {http_status}; that captured page is not usable. "
                f"Nothing was written; check the page manually: {ISD_URL}"
            )
        timestamp = str(payload.get("timestamp") or "").strip()
        try:
            return datetime.strptime(timestamp, "%Y%m%d%H%M%S").replace(
                tzinfo=timezone.utc)
        except ValueError as exc:
            raise IsdFetchError(
                "the Internet Archive's Save Page Now job "
                f"{job_id} succeeded without a usable capture timestamp "
                f"({timestamp or 'missing'}). Nothing was written; check the "
                f"page manually: {ISD_URL}"
            ) from exc
    if status in {"error", "failed", "failure"}:
        details = []
        for key in ("status_ext", "message", "error", "exception"):
            value = str(payload.get(key) or "").strip()
            if value:
                details.append(value)
        detail = "; ".join(details) or "no error detail"
        raise IsdFetchError(
            f"the Internet Archive's Save Page Now job {job_id} failed "
            f"({detail}). Nothing was written; check the page manually: "
            f"{ISD_URL}"
        )
    # pending, queued and running all mean the capture is not ready yet.
    return None


def _wait_for_save_page_now(
    job_id: str, access_key: str, secret_key: str
) -> datetime:
    """Poll an SPN job until it succeeds, fails, or the bounded wait ends."""
    for attempt in range(SAVE_PAGE_NOW_POLL_ATTEMPTS):
        captured_at = _save_page_now_status(job_id, access_key, secret_key)
        if captured_at is not None:
            return captured_at
        if attempt + 1 < SAVE_PAGE_NOW_POLL_ATTEMPTS:
            time.sleep(SAVE_PAGE_NOW_POLL_INTERVAL_SECONDS)
    raise IsdFetchError(
        f"the Internet Archive's Save Page Now job {job_id} did not finish "
        f"within {int(SAVE_PAGE_NOW_POLL_ATTEMPTS * SAVE_PAGE_NOW_POLL_INTERVAL_SECONDS)} "
        f"seconds. Nothing was written; check the page manually: {ISD_URL}"
    )


def _wait_for_archive_capture(not_before: datetime) -> datetime:
    """Read the new SPN capture back through the CDX path.

    SPN2 can report success for a capture that never reached CDX, and CDX can
    take a few seconds to expose a real one. Verify the capture before letting
    fetch_isd_page() fetch it as today's observation.
    """
    last = None
    last_error = None
    for attempt in range(SAVE_PAGE_NOW_INDEX_POLL_ATTEMPTS):
        try:
            last = latest_archive_capture()
            last_error = None
        except IsdFetchError as exc:
            last = None
            last_error = exc
        if last is not None and last >= not_before \
                and last.date() == not_before.date():
            return last
        if attempt + 1 < SAVE_PAGE_NOW_INDEX_POLL_ATTEMPTS:
            time.sleep(SAVE_PAGE_NOW_INDEX_POLL_INTERVAL_SECONDS)
    if last_error is not None and last is None:
        raise IsdFetchError(
            f"Save Page Now completed at {not_before:%Y-%m-%d %H:%M} UTC "
            f"but the capture index could not be read ({last_error}). "
            f"Nothing was written; check the page manually: {ISD_URL}"
        )
    newest = (f"the newest indexed capture is {last:%Y-%m-%d %H:%M} UTC"
              if last is not None else "the index has no capture")
    raise IsdFetchError(
        f"Save Page Now completed at {not_before:%Y-%m-%d %H:%M} UTC but "
        f"{newest}; the new capture was not available. Nothing was written; "
        f"check the page manually: {ISD_URL}"
    )


def save_page_now() -> datetime:
    """Submit and wait for an authenticated Save Page Now capture.

    Returns the capture timestamp. The caller re-reads the CDX index and
    fetches the capture through the normal archive path; the SPN status
    response is not parsed as page HTML.
    """
    access_key, secret_key = _save_page_now_credentials()
    job_id = _submit_save_page_now(access_key, secret_key)
    print(f"ARCHIVE: submitted Save Page Now job {job_id}.", file=sys.stderr)
    captured_at = _wait_for_save_page_now(job_id, access_key, secret_key)
    now = datetime.now(timezone.utc)
    if captured_at.date() != now.date():
        raise IsdFetchError(
            f"the Internet Archive's Save Page Now returned an older capture "
            f"from {captured_at:%Y-%m-%d %H:%M} UTC; today's capture is "
            f"required. Nothing was written; check the page manually: {ISD_URL}"
        )
    if captured_at > now + timedelta(minutes=5):
        raise IsdFetchError(
            f"the Internet Archive returned a future Save Page Now timestamp "
            f"{captured_at:%Y-%m-%d %H:%M} UTC. Nothing was written; check "
            f"the page manually: {ISD_URL}"
        )
    print(f"ARCHIVE: Save Page Now job {job_id} completed at "
          f"{captured_at:%Y-%m-%d %H:%M} UTC.", file=sys.stderr)
    return captured_at


def fetch_isd_page() -> tuple[str, datetime, str]:
    """Return (html, observed_at, source) for the ISD processing-date page.

    Tries the live page first. When Cloudflare (or any other non-200) blocks
    it, uses the newest crawler capture within MAX_ARCHIVE_AGE. At the final
    attempt, if that capture is not from today, submits an authenticated Save
    Page Now job, polls it, re-reads CDX and fetches the new capture through
    the same archive path. Raises IsdFetchError with the reason when no fresh
    capture is usable; a refused Save Page Now job never falls back to an
    older crawler capture.
    """
    response = requests.get(ISD_URL, headers=HEADERS, timeout=30)
    reason = _challenge_reason(response)
    if reason is None:
        return response.text, datetime.now(timezone.utc), "live"

    capture_error = None
    try:
        captured_at = latest_archive_capture()
    except IsdFetchError as exc:
        # The index can be rate-limited even when an SPN request still works,
        # so don't give up before the final-attempt capture path.
        captured_at = None
        capture_error = exc

    now = datetime.now(timezone.utc)
    age = now - captured_at if captured_at is not None else None
    needs_fresh_capture = (
        captured_at is None
        or age > MAX_ARCHIVE_AGE
        or captured_at.date() < now.date()
    )
    if needs_fresh_capture and is_final_attempt(now):
        try:
            saved_at = save_page_now()
            # Deliberately re-read the index instead of parsing the SPN status
            # response: latest_archive_capture() remains the one archive
            # source of truth, and the capture is fetched by its timestamp.
            captured_at = _wait_for_archive_capture(saved_at)
            now = datetime.now(timezone.utc)
            age = now - captured_at
            print(f"ARCHIVE: live page blocked ({reason}); using the "
                  f"Save Page Now capture from "
                  f"{captured_at:%Y-%m-%d %H:%M} UTC.", file=sys.stderr)
        except IsdFetchError as exc:
            raise IsdFetchError(f"the live page answered {reason}; {exc}") from exc

    if captured_at is None:
        detail = (str(capture_error) if capture_error is not None
                  else "the Internet Archive has no capture of it")
        raise IsdFetchError(
            f"the live page answered {reason} and {detail}. Nothing was "
            f"written; check the page manually: {ISD_URL}")
    if age > MAX_ARCHIVE_AGE:
        raise IsdFetchError(
            f"the live page answered {reason}; the newest Internet Archive "
            f"capture is too old. Nothing was written; check the page "
            f"manually: {ISD_URL}")

    try:
        archived = _archive_get(_archive_url(captured_at),
                                headers=HEADERS, timeout=60)
    except requests.RequestException as exc:
        raise IsdFetchError(
            f"the live page answered {reason} and the Internet Archive copy "
            f"from {captured_at:%Y-%m-%d %H:%M} UTC could not be fetched "
            f"({exc}). Nothing was written; check the page manually: "
            f"{ISD_URL}") from exc
    archived_reason = _challenge_reason(archived)
    if archived_reason is not None:
        raise IsdFetchError(
            f"the live page answered {reason} and the Internet Archive copy "
            f"from {captured_at:%Y-%m-%d %H:%M} UTC answered "
            f"{archived_reason}. Nothing was written; check the page "
            f"manually: {ISD_URL}")
    print(f"ARCHIVE: live page blocked ({reason}); using the capture from "
          f"{captured_at:%Y-%m-%d %H:%M} UTC "
          f"({age.total_seconds() / 3600:.1f} h old).", file=sys.stderr)
    return archived.text, captured_at, "archive"


def parse_date(text: str) -> date | None:
    """
    Try common date formats used by ISD.
    Returns None if no date can be parsed.
    """
    text = re.sub(r"\s+", " ", text).strip()

    patterns = [
        # 4 July 2026
        (r"\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|"
         r"September|October|November|December)\s+(\d{4})\b", "%d %B %Y"),

        # 04/07/2026 or 4/7/2026
        (r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", "%d/%m/%Y"),

        # 04/07/26 or 4/7/26 (ISD currently uses this format)
        (r"\b(\d{1,2})/(\d{1,2})/(\d{2})\b", "%d/%m/%y"),

        # 04-07-2026 or 4-7-2026
        (r"\b(\d{1,2})-(\d{1,2})-(\d{4})\b", "%d-%m-%Y"),

        # 04.07.2026 or 4.7.2026
        (r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b", "%d.%m.%Y"),
    ]

    for pattern, fmt in patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            try:
                # Month-name format can be parsed directly.
                return datetime.strptime(match.group(0), fmt).date()
            except ValueError:
                continue

    return None


def find_stamp_1g_date(html: str) -> date:
    """
    Locate the Stamp 1G processing date.

    ISD currently displays the table date as dd/mm/yy (for example
    04/07/26). The HTML structure can change, so this uses several
    fallback methods rather than relying on one exact table structure.
    """
    soup = BeautifulSoup(html, "html.parser")

    # 1. Inspect table rows/cells first.
    for row in soup.find_all("tr"):
        cells = [" ".join(cell.stripped_strings) for cell in row.find_all(["th", "td"])]
        row_text = " ".join(cells)

        if re.search(r"\b1G\b", row_text, re.IGNORECASE):
            parsed = parse_date(row_text)
            if parsed:
                return parsed

    # 2. Inspect the page's visible text. This catches layouts where
    # the table is not represented as normal <tr>/<td> elements.
    page_text = " ".join(soup.stripped_strings)
    matches = list(re.finditer(r"\b1G\b", page_text, re.IGNORECASE))

    for match in matches:
        # Only inspect a reasonably small window after "1G" to avoid
        # accidentally picking up an unrelated date elsewhere.
        window = page_text[match.start():match.start() + 300]
        parsed = parse_date(window)
        if parsed:
            return parsed

    # 3. Inspect raw HTML around "1G". This is useful if the date is
    # separated by HTML tags or generated in a table structure.
    raw_matches = list(re.finditer(r"\b1G\b", html, re.IGNORECASE))

    for match in raw_matches:
        window = re.sub(r"<[^>]+>", " ", html[match.start():match.start() + 1500])
        window = re.sub(r"\s+", " ", window)
        parsed = parse_date(window)
        if parsed:
            return parsed

    raise RuntimeError(
        "Could not find the Stamp 1G processing date on the ISD page. "
        "ISD may have changed its page structure. "
        f"Check the page manually: {ISD_URL}"
    )


def normalize_category(raw: str) -> str:
    """Short stable key for an ISD table category cell."""
    s = re.sub(r"\s+", " ", str(raw)).strip()
    if re.search(r"all\s+other", s, re.IGNORECASE):
        return "Other"
    s = re.sub(r"(?i)^stamp\s+", "", s)
    return s.strip() or "Other"


def find_all_stamp_dates(html: str) -> dict[str, date]:
    """Map every stamp category on the ISD page to its processing date.

    Prefers the timelines table (a table whose header mentions submission /
    processing dates); each subsequent two-cell row reads as
    (category, date). Falls back to the single-date 1G finder so at least
    1G survives a layout change.
    """
    soup = BeautifulSoup(html, "html.parser")
    for table in soup.find_all("table"):
        head = " ".join(" ".join(th.stripped_strings)
                         for th in table.find_all("th"))
        if not re.search(r"submission|processing", head, re.IGNORECASE):
            continue
        if not re.search(r"date|stamp|categor", head, re.IGNORECASE):
            continue
        found: dict[str, date] = {}
        for row in table.find_all("tr"):
            cells = [" ".join(c.stripped_strings)
                     for c in row.find_all(["th", "td"])]
            if len(cells) < 2:
                continue
            # The header row's date cell holds text like "Submission Date*",
            # which never parses - so it filters itself out, no special case.
            parsed = parse_date(cells[1])
            if parsed:
                found.setdefault(normalize_category(cells[0]), parsed)
        if found:
            return found
    # Fallback: at least keep 1G working.
    try:
        return {"1G": find_stamp_1g_date(html)}
    except RuntimeError:
        pass
    raise RuntimeError(
        "Could not find any stamp processing dates on the ISD page. "
        f"Check the page manually: {ISD_URL}"
    )


def load_history() -> list[dict]:
    """Read the JSON history file; return [] when missing or corrupt."""
    if not DATA_FILE.exists():
        return []
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as exc:
        print(f"WARNING: could not read {DATA_FILE} ({exc}); starting fresh.",
              file=sys.stderr)
        return []
    if not isinstance(data, list):
        print(f"WARNING: {DATA_FILE} is not a JSON array; starting fresh.",
              file=sys.stderr)
        return []
    return [r for r in data if isinstance(r, dict)]


def save_history(rows: list[dict]) -> None:
    """Write history sorted by run_date, creating the data/ dir if needed."""
    rows = sorted(rows, key=lambda r: str(r.get("run_date", "")))
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    DATA_FILE.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")


def _utc_moment(value: datetime | None) -> datetime:
    """Return an aware UTC datetime for ordering and for run_time.

    The live path passes datetime.now(timezone.utc) and archive captures are
    already UTC. A naive value (older callers and unit tests) is treated as
    UTC, never as the runner's local zone: a manual run from UTC+05:30 must
    not make 18:00 look later than a real 13:00 UTC observation.
    """
    if value is None:
        return datetime.now(timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _row_moment(row: dict) -> datetime | None:
    """The real UTC instant a stored row was observed, if it is parseable."""
    run_date = str(row.get("run_date") or "")
    if not run_date:
        return None
    run_time = str(row.get("run_time") or "00:00:00")
    try:
        return datetime.fromisoformat(f"{run_date}T{run_time}").replace(
            tzinfo=timezone.utc)
    except ValueError:
        return None


def _row_category(row: dict) -> str:
    """Category key for a stored row; pre-multi-category rows are 1G."""
    return str(row.get("category") or "1G")


def _row_key(row: dict) -> tuple[str, str]:
    """The (run date, category) pair that identifies one daily row."""
    return str(row.get("run_date") or ""), _row_category(row)


def append_tracking_rows(dates: dict, today: date | None = None,
                         observed_at: datetime | None = None) -> int:
    """
    Append one row per stamp category unless that (run date, category) pair
    is already recorded. Rows without a category (pre-multi-category
    history) count as 1G for dedupe purposes.

    Unlike the original Excel version (which skipped when the ISD date was
    unchanged), one row per run date is kept even when the processing date
    stalls - flat stretches are exactly what the dashboard's advancement-rate
    projections need to see.

    `today` dates the rows; `observed_at` supplies run_time. Both are UTC:
    the live path passes datetime.now(timezone.utc), and the archive fallback
    passes the capture time so an older copy is not stamped as a fresh
    observation.

    Returns the number of rows added.
    """
    now = _utc_moment(observed_at)
    today = today or now.date()
    run_date_str = today.isoformat()

    rows = load_history()
    seen = {_row_key(r): r for r in rows}
    stamp = now.strftime("%H:%M:%S")
    added = 0
    for category, processing_date in dates.items():
        lag_days = (today - processing_date).days
        previous = seen.get((run_date_str, category))
        if previous is not None:
            carried = bool(previous.get("carried_forward"))
            changed = str(previous.get("processing_date")) != processing_date.isoformat()
            # The page can move during the day: a later read of the same run
            # date corrects the row instead of being dropped, so a morning
            # 08:31 row cannot keep a date ISD replaced by the afternoon. An
            # older capture never rewinds a newer row. Compare the parsed UTC
            # instants, not the run_time strings: a manual run on a non-UTC
            # machine used to write its local wall clock into that field.
            previous_at = _row_moment(previous)
            later = previous_at is None or now > previous_at
            # A carried row is a placeholder, not an observation: a later read
            # may replace it even when the date is unchanged. But an older
            # archive capture must never turn the placeholder into a real row
            # or rewind the date it carries.
            if not later or (not carried and not changed):
                continue
            # A real read also replaces the placeholder written while the
            # source was unreadable, and clears metadata that only described
            # the observation it is replacing.
            for key in ("carried_forward", "manual", "operator", "note",
                        "estimate", "estimate_from", "source_url"):
                previous.pop(key, None)
            previous.update({
                "run_time": stamp,
                "processing_date": processing_date.isoformat(),
                "lag_days": lag_days,
                "lag_weeks": round(lag_days / 7, 2),
            })
            added += 1
            continue
        row = {
            "run_date": run_date_str,
            "run_time": stamp,
            "category": category,
            "processing_date": processing_date.isoformat(),
            "lag_days": lag_days,
            "lag_weeks": round(lag_days / 7, 2),
        }
        rows.append(row)
        seen[(run_date_str, category)] = row
        added += 1
    if added:
        save_history(rows)
    return added


def _processing_date(row: dict) -> date | None:
    """The row's ISO processing date, or None when it is missing or invalid."""
    try:
        return date.fromisoformat(str(row.get("processing_date", ""))[:10])
    except ValueError:
        return None


def _latest_real_rows(rows: list[dict]) -> dict:
    """The newest row per category that carries a usable observation.

    A malformed newest row must not hide an older valid one for the same
    category: fall back to the newest row whose processing date can be parsed.
    """
    latest = {}
    for row in sorted(rows, key=lambda r: str(r.get("run_date", ""))):
        if row.get("carried_forward") or _processing_date(row) is None:
            continue
        latest[_row_category(row)] = row
    return latest


def _is_verified_1g(row: dict) -> bool:
    """A real Stamp 1G read with a usable processing date.

    Other stamp categories are tracked in the same file but cannot prove the
    1G source was read. A carried placeholder is not a read, and a malformed
    date cannot support the stale-source streak either.
    """
    return (
        not row.get("carried_forward")
        and _row_category(row) == "1G"
        and _processing_date(row) is not None
    )


def missing_days_since_verified(rows: list[dict],
                                today: date | None = None) -> int | None:
    """Calendar days after the newest real observation in the history.

    Carried-forward rows are placeholders, not reads, so they never reset the
    streak. A return of 1 means one whole day (today) has no verified row; 2
    is the threshold the monitor uses to call the source stale. None means the
    history contains no verified row at all, so no streak can be computed.
    """
    today = today or datetime.now(timezone.utc).date()
    verified_days = []
    for row in rows:
        if not _is_verified_1g(row):
            continue
        try:
            observed = date.fromisoformat(str(row.get("run_date", ""))[:10])
        except ValueError:
            continue
        if observed <= today:
            verified_days.append(observed)
    if not verified_days:
        return None
    return max(0, (today - max(verified_days)).days)


ESTIMATE_NOTE = ("estimated from the newest verified read; the source could "
                 "not be read that day")


def append_carried_forward_row(today: date | None = None,
                               observed_at: datetime | None = None) -> int:
    """Write today's row from the last verified date per category when the
    page could not be read, so no run date is a hole in the series.

    This is not an observation: it records that the last date we actually saw
    was still the newest one, which is the lag the day is known to be at least.
    The row carries `carried_forward: true`, and a later real read for the same
    date replaces it, so a day blocked by the bot challenge corrects itself as
    soon as the page or the archive answers again.

    A stale archive capture has already been recorded under its own capture
    date by append_tracking_rows(). It must not set today's placeholder: the
    placeholder always follows the newest verified row for each category.
    Categories with no verified row are left alone rather than seeded from a
    stale capture; a later real read can add them.

    Every carried row this run can see leaves with `estimate: true` and
    `estimate_from`, the run date of the verified read it copies, so a plateau
    is never mistaken for a checked day that did not move. That labelling
    happens here rather than in a separate backfill: a blocked run is the only
    thing that creates these rows, so it must not depend on someone remembering
    to run another command afterwards.
    """
    now = _utc_moment(observed_at)
    today = today or now.date()
    run_date_str = today.isoformat()
    stamp = now.strftime("%H:%M:%S")

    rows = load_history()
    by_key = {_row_key(r): r for r in rows}
    known = {}
    for category, row in _latest_real_rows(rows).items():
        processing_date = _processing_date(row)
        source_run = str(row.get("run_date") or "").strip()
        if processing_date is not None and source_run:
            known[category] = (processing_date, source_run)

    added = 0
    for category, (processing_date, source_run) in known.items():
        lag_days = (today - processing_date).days
        existing = by_key.get((run_date_str, category))
        if existing is not None and not existing.get("carried_forward"):
            continue
        if existing is not None \
                and existing.get("processing_date") == processing_date.isoformat():
            continue
        if existing is not None:
            previous_at = _row_moment(existing)
            if previous_at is not None and now <= previous_at:
                continue
            existing.update({
                "run_time": stamp,
                "processing_date": processing_date.isoformat(),
                "lag_days": lag_days,
                "lag_weeks": round(lag_days / 7, 2),
                "carried_forward": True,
                "estimate": True,
                "estimate_from": source_run,
                "note": ESTIMATE_NOTE,
            })
            added += 1
            continue
        rows.append({
            "run_date": run_date_str,
            "run_time": stamp,
            "category": category,
            "processing_date": processing_date.isoformat(),
            "lag_days": lag_days,
            "lag_weeks": round(lag_days / 7, 2),
            "carried_forward": True,
            "estimate": True,
            "estimate_from": source_run,
            "note": ESTIMATE_NOTE,
        })
        added += 1
    # Label every carried row in the file, not only today's: a placeholder left
    # unlabelled by an older run used to wait for --backfill-estimates, and a
    # row without estimate_from reads like a checked day that did not move.
    relabelled = _label_estimate_rows(rows)
    if added or relabelled:
        save_history(rows)
    return added + relabelled


def _parse_manual_date(value: date | str) -> date:
    """Parse a manual processing date, rejecting anything that is not a day."""
    if isinstance(value, str):
        try:
            return date.fromisoformat(value.strip())
        except ValueError as exc:
            raise ValueError(
                "manual processing date must be YYYY-MM-DD"
            ) from exc
    if not isinstance(value, date):
        raise ValueError("manual processing date must be a date or YYYY-MM-DD")
    return value


def record_manual_observation(processing_date: date | str,
                              category: str = "1G",
                              operator: str = "",
                              note: str = "",
                              source_url: str = "",
                              today: date | None = None,
                              observed_at: datetime | None = None) -> int:
    """Record a processing date a person read on the ISD page.

    This is an observation, not a backfill: ``run_date``/``run_time`` keep the
    time the operator recorded it, and the row carries ``manual: true`` plus
    the operator and note. A manual entry replaces only a carried-forward
    placeholder for the same run date; it never overwrites a real automated
    observation. An older processing date than the newest verified row is
    rejected so a manual entry cannot rewind the series.
    """
    processing_date = _parse_manual_date(processing_date)

    now = _utc_moment(observed_at)
    run_date = today or now.date()
    if processing_date > run_date:
        raise ValueError(
            f"manual processing date {processing_date.isoformat()} is in the "
            f"future; it cannot be recorded on {run_date.isoformat()}"
        )

    category = normalize_category(category)
    operator = str(operator or "").strip() or "unspecified"
    note = str(note or "").strip()
    rows = load_history()

    # The manual page read is still a read: it may not go backwards from the
    # newest date already verified for this category.
    verified_row = _latest_real_rows(rows).get(category)
    if verified_row is not None:
        verified = _processing_date(verified_row)
        if verified is not None and processing_date < verified:
            raise ValueError(
                f"manual processing date {processing_date.isoformat()} is "
                f"older than the newest verified {category} date "
                f"{verified.isoformat()}"
            )

    run_date_str = run_date.isoformat()
    lag_days = (run_date - processing_date).days
    row = {
        "run_date": run_date_str,
        "run_time": now.strftime("%H:%M:%S"),
        "category": category,
        "processing_date": processing_date.isoformat(),
        "lag_days": lag_days,
        "lag_weeks": round(lag_days / 7, 2),
        "manual": True,
        "operator": operator,
    }
    if note:
        row["note"] = note
    if str(source_url or "").strip():
        row["source_url"] = str(source_url).strip()

    existing = next(
        (r for r in rows if _row_key(r) == (run_date_str, category)),
        None,
    )
    if existing is not None and not existing.get("carried_forward"):
        print(
            f"NOT WRITTEN: {run_date_str} already has a real {category} "
            f"observation; a manual entry will not overwrite it."
        )
        return 0
    if existing is not None:
        for key in ("carried_forward", "estimate", "estimate_from"):
            existing.pop(key, None)
        existing.update(row)
    else:
        rows.append(row)
    save_history(rows)
    return 1


def _manual_table_entries(spec: str) -> dict[str, str]:
    """Parse ``CATEGORY=YYYY-MM-DD`` pairs separated by ``;``.

    The separator is ``;`` and not ``,`` because three of the five categories
    contain a comma (``1, 1H``; ``2, 2A, 1A``).
    """
    entries: dict[str, str] = {}
    for chunk in str(spec or "").split(";"):
        part = chunk.strip()
        if not part:
            continue
        category, separator, value = part.rpartition("=")
        if not separator or not category.strip() or not value.strip():
            raise ValueError(
                f"manual table entry {part!r} must look like '1G=2026-10-02'"
            )
        entries[category.strip()] = value.strip()
    if not entries:
        raise ValueError(
            "manual table is empty; expected 'CATEGORY=YYYY-MM-DD;...'"
        )
    return entries


def record_manual_table(entries: dict[str, str | date],
                        operator: str = "",
                        note: str = "",
                        source_url: str = "",
                        today: date | None = None,
                        observed_at: datetime | None = None) -> int:
    """Record one person's read of the whole ISD table, atomically.

    The published page shows every category at once, so a read produces rows
    that share ``run_time``, ``operator``, ``note`` and ``source_url``. Nothing
    is written unless every row is acceptable: a partial write would leave one
    day holding two different reads with no way to tell which table was shown.

    This is a read, not a backfill. It may replace a carried-forward estimate,
    never a real automated row, and it may not move a category backwards.
    """
    if not entries:
        raise ValueError("manual table is empty; nothing to record")

    now = _utc_moment(observed_at)
    run_date = today or now.date()
    run_date_str = run_date.isoformat()
    operator = str(operator or "").strip() or "unspecified"
    note = str(note or "").strip()
    source_url = str(source_url or "").strip()
    stamp = now.strftime("%H:%M:%S")

    rows = load_history()
    verified = _latest_real_rows(rows)
    planned: list[tuple[str, date]] = []
    conflicts: list[str] = []
    for raw_category, raw_date in entries.items():
        category = normalize_category(raw_category)
        processing_date = _parse_manual_date(raw_date)
        if processing_date > run_date:
            raise ValueError(
                f"manual processing date {processing_date.isoformat()} is in "
                f"the future; it cannot be recorded on "
                f"{run_date.isoformat()}"
            )
        latest = verified.get(category)
        if latest is not None:
            latest_date = _processing_date(latest)
            if latest_date is not None and processing_date < latest_date:
                raise ValueError(
                    f"manual processing date {processing_date.isoformat()} is "
                    f"older than the newest verified {category} date "
                    f"{latest_date.isoformat()}"
                )
        existing = next(
            (r for r in rows if _row_key(r) == (run_date_str, category)),
            None,
        )
        if existing is not None and not existing.get("carried_forward"):
            conflicts.append(f"{category} ({existing.get('run_time', 'read')})")
            continue
        planned.append((category, processing_date))

    if conflicts:
        raise ValueError(
            f"{run_date_str} already has a real observation for "
            f"{', '.join(conflicts)}; a manual table will not overwrite it"
        )

    for category, processing_date in planned:
        lag_days = (run_date - processing_date).days
        row = {
            "run_time": stamp,
            "processing_date": processing_date.isoformat(),
            "lag_days": lag_days,
            "lag_weeks": round(lag_days / 7, 2),
            "manual": True,
            "operator": operator,
        }
        if note:
            row["note"] = note
        if source_url:
            row["source_url"] = source_url
        existing = next(
            (r for r in rows if _row_key(r) == (run_date_str, category)),
            None,
        )
        if existing is not None:
            for key in ("carried_forward", "estimate", "estimate_from",
                        "note", "source_url"):
                existing.pop(key, None)
            existing.update(row)
        else:
            rows.append({"run_date": run_date_str, "category": category, **row})

    if planned:
        save_history(rows)
    return len(planned)


def _label_estimate_rows(rows: list[dict]) -> int:
    """Add `estimate` provenance to every carried row that lacks it.

    A carried-forward row already says the page could not be read, but nothing
    in it names the read it copies, so a plateau looks like a checked day that
    did not move. This walks every placeholder day between real reads and adds
    ``estimate: true`` plus ``estimate_from`` (the newest verified run date
    before it) to that day's row.

    It never invents a processing date, never creates a day the pipeline did
    not run, never changes a verified row, and is idempotent. It mutates
    `rows` in place and returns how many rows changed; append_estimate_rows()
    wraps it for the file on disk, and append_carried_forward_row() runs it on
    the rows it is about to write so the label never waits for a backfill.
    """
    if not rows:
        return 0

    # Every day the pipeline actually ran, and every real read per category.
    # A missing day is a day no run recorded; it is not guessed at here.
    by_day: dict[date, dict[str, dict]] = {}
    reads: dict[str, list[tuple[date, dict]]] = {}
    for row in rows:
        try:
            day = date.fromisoformat(str(row.get("run_date", "")).strip())
        except ValueError:
            continue
        category = _row_category(row)
        by_day.setdefault(day, {})[category] = row
        if not row.get("carried_forward") and _processing_date(row) is not None:
            reads.setdefault(category, []).append((day, row))
    if not by_day:
        return 0

    added = 0
    for category, category_reads in reads.items():
        category_reads.sort(key=lambda pair: pair[0])
        verified_days = {day for day, _ in category_reads}
        for day in sorted(by_day):
            existing = by_day[day].get(category)
            if existing is None or not existing.get("carried_forward"):
                continue
            if day in verified_days:
                continue
            source = next(
                ((d, row) for d, row in reversed(category_reads) if d < day),
                None,
            )
            if source is None:
                # The series had no verified read before this day yet.
                continue
            source_day, source_row = source
            processing = _processing_date(source_row)
            if processing is None:
                continue
            lag_days = (day - processing).days
            desired = {
                "processing_date": processing.isoformat(),
                "lag_days": lag_days,
                "lag_weeks": round(lag_days / 7, 2),
                "carried_forward": True,
                "estimate": True,
                "estimate_from": source_day.isoformat(),
                "note": ESTIMATE_NOTE,
            }
            if all(existing.get(key) == value
                   for key, value in desired.items()):
                continue
            existing.update(desired)
            added += 1
    return added


def append_estimate_rows(observed_at: datetime | None = None) -> int:
    """Label every unread day on disk as an explicit estimate of its last read.

    The blocked-day path already writes the label as part of the run, so this
    is a repair tool: it names the read behind a placeholder written before
    that labelling existed. It is idempotent and safe to re-run.
    """
    rows = load_history()
    added = _label_estimate_rows(rows)
    if added:
        save_history(rows)
    return added


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manual-processing-date",
        help="record a processing date read from the ISD page (YYYY-MM-DD); "
             "does not fetch the page",
    )
    parser.add_argument("--manual-category", default="1G",
                        help="stamp category for the manual observation")
    parser.add_argument("--manual-operator", default="",
                        help="person recording the manual observation")
    parser.add_argument("--manual-note", default="",
                        help="optional note for the manual observation")
    parser.add_argument("--manual-source-url", default="",
                        help="URL the manual observation was read from")
    parser.add_argument(
        "--manual-table",
        help="record a whole browser read in one command: "
             "'1G=2026-10-02;1, 1H=2026-10-04;...' separated by ';'",
    )
    parser.add_argument(
        "--backfill-estimates",
        action="store_true",
        help="label every unread day as an estimate of the newest verified read",
    )
    parser.add_argument(
        "--outcome-file",
        help="write the skipped-attempt reason here when the final run is "
             "blocked upstream",
    )
    args = parser.parse_args(argv)

    if args.backfill_estimates:
        added = append_estimate_rows()
        print(f"JSON:    {added} estimate row(s) written -> {DATA_FILE}")
        return

    if args.manual_table:
        try:
            added = record_manual_table(
                _manual_table_entries(args.manual_table),
                operator=args.manual_operator,
                note=args.manual_note,
                source_url=args.manual_source_url,
            )
        except ValueError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            sys.exit(2)
        print(f"JSON:    {added} manual observation(s) written -> {DATA_FILE}")
        return

    if args.manual_processing_date:
        try:
            added = record_manual_observation(
                args.manual_processing_date,
                category=args.manual_category,
                operator=args.manual_operator,
                note=args.manual_note,
                source_url=args.manual_source_url,
            )
        except ValueError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            sys.exit(2)
        if added:
            print(f"JSON:    manual observation written -> {DATA_FILE}")
        return

    print("Checking ISD stamp processing dates...")
    print(f"URL: {ISD_URL}")

    try:
        html, observed_at, source = fetch_isd_page()
        try:
            archive_path = _archive_source_html(html, observed_at=observed_at)
        except Exception as exc:
            raise RuntimeError(
                f"the fetched page could not be archived ({exc}); refusing "
                f"to parse it without an audit copy") from exc
        print(f"ARCHIVE: raw source saved -> {archive_path}")
        try:
            dates = find_all_stamp_dates(html)
        except RuntimeError as exc:
            # A parser failure is red, but it is still a day with no verified
            # read. Keep the series' no-hole invariant while the raw page above
            # makes the failure auditable.
            try:
                carried = append_carried_forward_row()
            except Exception as write_exc:  # never mask the parse error
                carried = 0
                print(f"WARNING: could not write a carried-forward row: "
                      f"{write_exc}", file=sys.stderr)
            if carried:
                print(f"JSON:    {carried} carried-forward estimate row(s) "
                      f"written or labelled after the parse failure "
                      f"-> {DATA_FILE}")
            label = ("Internet Archive copy" if source == "archive"
                     else "live page")
            raise RuntimeError(
                f"the {label} fetched at "
                f"{observed_at:%Y-%m-%d %H:%M} UTC does not contain the "
                f"stamp table ({exc}); the raw source is archived at "
                f"{archive_path}") from exc

        row_date = observed_at.date()
        added = append_tracking_rows(dates, row_date, observed_at=observed_at)

        print()
        label = ("Internet Archive capture" if source == "archive"
                 else "live page")
        print(f"Source:  {label} observed "
              f"{observed_at.strftime('%d/%m/%Y %H:%M')} UTC")
        print(f"Row date: {row_date.strftime('%d/%m/%Y')}")
        for category, proc in dates.items():
            lag_days = (row_date - proc).days
            print(f"  {category:12s} {proc.strftime('%d/%m/%Y')}  "
                  f"(lag {lag_days} days / {lag_days / 7:.2f} weeks)")

        if added:
            print(f"JSON:    {added} ROW(S) WRITTEN (new or corrected) -> {DATA_FILE}")
        else:
            print(
                f"JSON:    NOT APPENDED "
                f"(capture row date {row_date:%d/%m/%Y} is already recorded)"
            )

    except IsdFetchError as exc:
        try:
            carried = append_carried_forward_row()
        except Exception as write_exc:  # never mask the fetch error
            carried = 0
            print(f"WARNING: could not write a carried-forward row: {write_exc}",
                  file=sys.stderr)
        if carried:
            print(f"JSON:    {carried} carried-forward estimate row(s) "
                  f"written or labelled from the last known dates "
                  f"-> {DATA_FILE}")
        # An upstream block, including Save Page Now being unavailable or
        # refusing the job, is an external condition rather than a defect in
        # this job. It is recorded as a skipped attempt with a warning, so a
        # red run keeps meaning real breakage. The day-level alert does not
        # depend on this run: the monitor alerts as soon as one completed UTC
        # day has no verified observation.
        today = datetime.now(timezone.utc).date()
        missing_days = missing_days_since_verified(load_history(), today)
        streak = ("no verified observation on record"
                  if missing_days is None
                  else f"{missing_days} consecutive day(s) without a "
                       f"verified read")
        if is_final_attempt():
            print(
                f"WARNING: {exc} ({streak}). Recording the attempt as "
                f"skipped, not a failed run; "
                f"the monitor will alert once the day has ended without a "
                f"verified observation.",
                file=sys.stderr,
            )
        else:
            print(
                f"WARNING: {exc} ({streak}). The final 18:00 UTC attempt has "
                f"not run yet.",
                file=sys.stderr,
            )
        # A carried-only run is never a successful observation, even when it
        # happens before the final attempt. Record the skip so the ledger and
        # stream freshness do not report success for a blocked morning run.
        _write_attempt_outcome(args.outcome_file, f"{exc} ({streak})")
        return
    except requests.RequestException as exc:
        print(f"ERROR: Could not fetch the ISD website: {exc}", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    # Falling back to an older capture keeps recording what the archive saw,
    # but it cannot cover today. The morning attempts run before a capture
    # that can still cover the day, so "already recorded" is expected there
    # and exits 0. The final attempt records the day as a skipped attempt with
    # a warning instead of failing: the independent monitor alerts once a
    # completed UTC day has no verified observation.
    # A stale or unreadable archive already raised in fetch_isd_page().
    today_str = datetime.now(timezone.utc).date().isoformat()
    real_today = any(
        row.get("run_date") == today_str and _is_verified_1g(row)
        for row in load_history()
    )
    if source == "archive" and not real_today:
        reason = (
            f"no observation for {today_str}: the live ISD "
            f"page is behind a Cloudflare challenge and the newest Internet "
            f"Archive copy is from {observed_at:%Y-%m-%d %H:%M} UTC, whose "
            f"rows are already recorded."
        )
        # Write the day anyway, from the last dates we actually saw, and flag
        # it so it is not mistaken for a fresh read. A later attempt replaces
        # it with the real observation; this is what keeps the series from
        # having a hole on a blocked day.
        try:
            carried = append_carried_forward_row()
        except Exception as write_exc:  # never mask the missing-day alert
            carried = 0
            print(f"WARNING: could not write a carried-forward row: {write_exc}",
                  file=sys.stderr)
        if carried:
            print(f"JSON:    {carried} carried-forward estimate row(s) "
                  f"written or labelled so {today_str} is not a hole "
                  f"-> {DATA_FILE}")
        if not is_final_attempt():
            print(
                f"SKIP: {reason} The final attempt at/after 18:00 UTC will "
                f"ask Save Page Now for a fresh capture."
            )
            # This run changed data, but only by writing a carried placeholder.
            # Mark it skipped so the workflow cannot record a successful read.
            _write_attempt_outcome(args.outcome_file, reason)
            return
        today = datetime.now(timezone.utc).date()
        missing_days = missing_days_since_verified(load_history(), today)
        streak = ("no verified observation on record"
                  if missing_days is None
                  else f"{missing_days} consecutive day(s) without a "
                       f"verified read")
        print(
            f"WARNING: {reason} ({streak}). The attempt is recorded as "
            f"skipped, not a failed run; the monitor alerts once the day has "
            f"ended without a verified observation.",
            file=sys.stderr,
        )
        _write_attempt_outcome(args.outcome_file, f"{reason} ({streak})")
        return


if __name__ == "__main__":
    main()
