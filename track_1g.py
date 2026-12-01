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
        "run_time": "08:31:05",          # HH:MM:SS the page was observed:
                                         # runner local time live, UTC when
                                         # read from the archive fallback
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
    Internet Archive capture of the same URL instead. Archived rows are dated
    by the capture time, never by the run date, so a cached copy cannot pass
    as a fresh observation; copies older than MAX_ARCHIVE_AGE are refused.
    When neither route yields a usable page the run exits non-zero. When the
    archive copy adds no row while today still has none, the early     scheduled attempts exit 0 with a SKIP: they run before a capture that can
    still cover the day (the crawler visits at ~09:00 and ~17:00 UTC); only the
    evening attempt (any run from 18:00 UTC) reports the missing day and
    exits non-zero. A transient archive failure (connection reset, 429 or 5xx) is retried with
    a short backoff that honours Retry-After; a failure that survives the
    retries is reported as an Internet Archive failure, not as an ISD page
    failure.

Requirements:
    pip install requests beautifulsoup4

Run:
    python track_1g.py
"""

from __future__ import annotations

import json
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
# cannot be presented as today's observation.
MAX_ARCHIVE_AGE = timedelta(hours=36)
WAYBACK_CDX_URL = "https://web.archive.org/cdx/search/cdx"
WAYBACK_SNAPSHOT_URL = "https://web.archive.org/web/{timestamp}id_/{url}"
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

# From this hour on, a day that is still missing is a real outage: the
# archive's evening capture has happened and nothing later can fill the gap.
# Earlier runs (and late deliveries before this hour) just skip.
FINAL_ATTEMPT_UTC_HOUR = 18


class IsdFetchError(RuntimeError):
    """The ISD page could not be read live or from the Internet Archive."""


def is_final_attempt(now: datetime | None = None) -> bool:
    """Whether this run must fail when today has no new observation.

    Runs land at whatever hour GitHub delivers them, so the clock alone
    decides: before the evening window a missing day is expected and a later
    capture can still cover it; from FINAL_ATTEMPT_UTC_HOUR on it is a real
    outage.
    """
    now = now or datetime.now(timezone.utc)
    return now.hour >= FINAL_ATTEMPT_UTC_HOUR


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


def fetch_isd_page() -> tuple[str, datetime, str]:
    """Return (html, observed_at, source) for the ISD processing-date page.

    Tries the live page first. When Cloudflare (or any other non-200) blocks
    it, uses the newest Internet Archive capture and returns its timestamp as
    `observed_at`, so the rows carry the time the page was actually seen.
    Raises IsdFetchError with the reason when neither route is usable.
    """
    response = requests.get(ISD_URL, headers=HEADERS, timeout=30)
    reason = _challenge_reason(response)
    if reason is None:
        return response.text, datetime.now(), "live"

    captured_at = latest_archive_capture()
    if captured_at is None:
        raise IsdFetchError(
            f"the live page answered {reason} and the Internet Archive has no "
            f"capture of it. Nothing was written; check the page manually: "
            f"{ISD_URL}")
    age = datetime.now(timezone.utc) - captured_at
    if age > MAX_ARCHIVE_AGE:
        raise IsdFetchError(
            f"the live page answered {reason}; the newest Internet Archive "
            f"capture is {age.total_seconds() / 3600:.1f} h old "
            f"({captured_at:%Y-%m-%d %H:%M} UTC) and copies older than "
            f"{MAX_ARCHIVE_AGE.total_seconds() / 3600:.0f} h are refused. "
            f"Nothing was written; check the page manually: {ISD_URL}")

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

    `today` dates the rows; `observed_at` supplies run_time. They are the
    same moment on the live path, but the archive fallback passes the capture
    time so an older copy is not stamped as a fresh observation.

    Returns the number of rows added.
    """
    today = today or date.today()
    now = observed_at or datetime.now()
    run_date_str = today.isoformat()

    rows = load_history()
    seen = {(r.get("run_date"), r.get("category", "1G")): r for r in rows}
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
            # older capture never rewinds a newer row.
            later = stamp > str(previous.get("run_time") or "")
            if not carried and (not changed or not later):
                continue
            # A real read also replaces the placeholder written while the
            # source was unreadable.
            previous.pop("carried_forward", None)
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


def _latest_real_rows(rows: list[dict]) -> dict:
    """The newest row per category that carries an actual observation."""
    latest = {}
    for row in sorted(rows, key=lambda r: str(r.get("run_date", ""))):
        if row.get("carried_forward") or not row.get("processing_date"):
            continue
        latest[row.get("category", "1G")] = row
    return latest


def append_carried_forward_row(dates: dict | None = None,
                               today: date | None = None,
                               observed_at: datetime | None = None) -> int:
    """Write today's row from the last known processing date when the page
    could not be read, so no run date is a hole in the series.

    This is not an observation: it records that the last date we actually saw
    was still the newest one, which is the lag the day is known to be at least.
    The row carries `carried_forward: true`, and a later real read for the same
    date replaces it, so a day blocked by the bot challenge corrects itself as
    soon as the page or the archive answers again.

    `dates` are the values from this run's read (an archive capture whose row
    date is already recorded); they are fresher than history and win. Without
    them, the newest real row per category is carried.
    """
    today = today or date.today()
    now = observed_at or datetime.now()
    run_date_str = today.isoformat()
    stamp = now.strftime("%H:%M:%S")

    rows = load_history()
    by_key = {(r.get("run_date"), r.get("category", "1G")): r for r in rows}
    if dates:
        known = dict(dates)
    else:
        known = {
            category: date.fromisoformat(str(row["processing_date"])[:10])
            for category, row in _latest_real_rows(rows).items()
        }
    added = 0
    for category, processing_date in known.items():
        lag_days = (today - processing_date).days
        existing = by_key.get((run_date_str, category))
        if existing is not None and not existing.get("carried_forward"):
            continue
        if existing is not None \
                and existing.get("processing_date") == processing_date.isoformat() \
                and existing.get("lag_days") == lag_days:
            continue
        if existing is not None:
            existing.update({
                "run_time": stamp,
                "processing_date": processing_date.isoformat(),
                "lag_days": lag_days,
                "lag_weeks": round(lag_days / 7, 2),
                "carried_forward": True,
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
        })
        added += 1
    if added:
        save_history(rows)
    return added


def main() -> None:
    print("Checking ISD stamp processing dates...")
    print(f"URL: {ISD_URL}")

    try:
        html, observed_at, source = fetch_isd_page()
        try:
            dates = find_all_stamp_dates(html)
        except RuntimeError as exc:
            if source == "archive":
                raise IsdFetchError(
                    f"the Internet Archive copy from "
                    f"{observed_at:%Y-%m-%d %H:%M} UTC does not contain the "
                    f"stamp table ({exc})") from exc
            raise

        row_date = observed_at.date()
        added = append_tracking_rows(dates, row_date, observed_at=observed_at)

        print()
        label = ("Internet Archive capture" if source == "archive"
                 else "live page")
        print(f"Source:  {label} observed "
              f"{observed_at.strftime('%d/%m/%Y %H:%M')}")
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
            print(f"JSON:    {carried} carried-forward row(s) written from "
                  f"the last known dates -> {DATA_FILE}")
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
    except requests.RequestException as exc:
        print(f"ERROR: Could not fetch the ISD website: {exc}", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    # Falling back to an older capture keeps recording what the archive saw,
    # but it cannot cover today. The morning attempts run before a capture
    # that can still cover the day, so "already recorded" is expected there
    # and exits 0; only the evening attempt (or a run after that capture
    # window) reports the missing day, so Cron Failure Alerts pages at most
    # once a day and only when the day is really lost.
    # A stale or unreadable archive already failed in fetch_isd_page().
    today_str = date.today().isoformat()
    real_today = any(
        row.get("run_date") == today_str and not row.get("carried_forward")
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
            carried = append_carried_forward_row(dates)
        except Exception as write_exc:  # never mask the missing-day alert
            carried = 0
            print(f"WARNING: could not write a carried-forward row: {write_exc}",
                  file=sys.stderr)
        if carried:
            print(f"JSON:    {carried} carried-forward row(s) written so "
                  f"{today_str} is not a hole -> {DATA_FILE}")
        if not is_final_attempt():
            print(
                f"SKIP: {reason} A later attempt after the ~09:00 or ~17:00 "
                f"UTC archive capture will record the day."
            )
            return
        print(
            f"ERROR: {reason} The series has a carried-forward row for the "
            f"day until ISD answers a plain request again or the archive "
            f"captures a newer copy. Check the page manually: {ISD_URL}",
            file=sys.stderr,
        )
        sys.exit(1)


if __name__ == "__main__":
    main()
