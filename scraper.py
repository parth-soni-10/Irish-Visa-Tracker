"""
Irish Visa Decision Tracker - scraper for GitHub Actions
-----------------------------------------------------------
Reads the embassy's visa-decision file and upserts rows into
data/visa_decisions.json in this repo (committed by the workflow).

Every run, in priority order:
  1. If today is Saturday/Sunday -> upsert "Saturday/Sunday, Visa Office is
     closed", dated TODAY. Also backfill any empty days since the latest real
     data, so a missed weekday run can't leave a hole. Stop (no scrape).
  2. Else check the embassy's closure-dates page for today's date -> if listed,
     upsert "Embassy is closed today for <holiday name>", dated TODAY. Also
     backfill empty days as above. Stop (no scrape attempted).
  3. Else (a normal business day) -> attempt the real scrape. The file is
     cumulative, so it is reconciled against the local history: corrected
     decisions are updated, numbers no longer in the official file are
     removed, and genuinely new numbers are appended with today's date. This
     also runs when today already has rows, so a same-day correction is never
     skipped. If a file dated today (or later) is found, clear any stale
     placeholder for its date. Otherwise - the scrape failed, found nothing, or
     the site is still hosting an OLDER file (the file is cumulative and named
     after its last covered day, so an older file just means today's hasn't
     appeared yet) - upsert "Visa office hasn't uploaded any sheet until now,
     check back later, or come back tomorrow", dated TODAY. Every empty day
     after the latest file's date is backfilled too, so a missed run can never
     silently leave a hole in the dashboard.

New rows are dated with the day they were SCRAPED (today), not the date in
 the file's filename - so the daily summary always shows a day's count
 against that day, regardless of which cumulative file the decisions came
 from.

All placeholders use the same insert-or-overwrite mechanism (never duplicate,
always reflect the latest run's message). Once real data lands, its date's
placeholder is cleared automatically.

A gap alert runs on business days: if no genuinely new file has appeared for
GAP_ALERT_BUSINESS_DAYS consecutive business days, the run fails loudly. This
turns a silent site change/outage (which otherwise just writes "no file" rows
forever) into a visible GitHub Actions failure. An explicit upstream block
(403/404/429/503) is the exception: it is recorded as a gap, alerts, and lets
the rest of the pipeline publish the previous snapshot.

Flags (env vars, all optional):
  ENABLE_NO_UPLOAD_PLACEHOLDER "true" (default) or "false" - turns ALL of the
                                above placeholder mechanisms on/off at once.
  GAP_ALERT_BUSINESS_DAYS  "3" (default) - fail the run once no new file has
                                appeared for this many consecutive business
                                days (Mon-Fri, excluding listed closure dates),
                                so a site change or outage shows up as a red
                                GitHub Actions run instead of silent "no file"
                                rows. An explicit source block warns and keeps
                                the pipeline alive. "0" disables the check.
  ALERT_WEBHOOK_URL         unset (default) - set to a webhook URL to ALSO
                                fire an out-of-band notification outside GitHub
                                whenever the gap alert trips. Accepts Slack /
                                Teams / Discord / Telegram-bot / generic-email-
                                gateway webhook URLs; the payload is shaped to
                                the URL automatically. Webhook failures are
                                always non-fatal (an alert must never suppress
                                the real signal).
"""

import json
import re
import io
import hashlib
import os
import sys
import time
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

import requests
import pandas as pd
from dateutil import parser as dateparser

PAGE_URL = "https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/"
CLOSURE_DATES_URL = "https://www.ireland.ie/en/india/newdelhi/about/embassy-information/"
# Local JSON history (replaces the old Google Sheet backend): the scraper
# reads/writes these files and the workflow commits them; the dashboard
# fetches them as static assets. DATA_DIR is module-level (not inlined in
# path helpers) so tests can point it at a tmp dir.
DATA_DIR = Path(__file__).resolve().parent / "data"
HISTORY_FILENAME = "visa_decisions.json"
META_FILENAME = "visa_meta.json"
ENABLE_NO_UPLOAD_PLACEHOLDER = os.environ.get("ENABLE_NO_UPLOAD_PLACEHOLDER", "true").strip().lower() == "true"
# Optional out-of-band alert webhook. When set, a POST is fired the moment the
# gap alert trips (not a replacement for the red run - a complement to it).
# Works with any generic webhook (Slack/Teams/Discord/Telegram bot/email-gateway):
# the payload is adapted to the well-known formats automatically. Empty string = off.
ALERT_WEBHOOK_URL = os.environ.get("ALERT_WEBHOOK_URL", "").strip()


def _env_int(name, default):
    try:
        return int(os.environ.get(name, "").strip())
    except (TypeError, ValueError):
        return default


# Fail the run once this many consecutive business days (Mon-Fri, excluding
# listed closure dates) have passed without a genuinely new file. 0 disables.
GAP_ALERT_BUSINESS_DAYS = _env_int("GAP_ALERT_BUSINESS_DAYS", 3)


class SourceBlockedError(RuntimeError):
    """The official source refused or lost its page or decision file.

    A 403/404/429/503 from the CDN is an upstream availability problem, not a
    parser change. It becomes a recorded gap so the other offices and the build
    still run; the gap alert still records and notifies repeated blocks.
    """


class HistoryError(RuntimeError):
    """The local history file is unreadable or unusable.

    Raised instead of returning an empty list when the file exists but
    cannot be trusted (corrupt JSON, wrong shape): main() fails loudly
    rather than continuing with a fabricated empty baseline, which would
    duplicate history on the next write."""

NO_UPLOAD_MESSAGE = "Visa office hasn't uploaded any sheet until now, check back later, or come back tomorrow"
WEEKEND_MESSAGE = "Saturday/Sunday, Visa Office is closed"
# Never prune the local year's rows when the official snapshot is this much
# smaller than the history we already hold. That usually means a partial or
# broken parse, not a legitimate mass removal; updating matching rows is still
# safe, but deleting the rest is not.
MIN_SOURCE_COVERAGE = 0.8
# A successful HTTP fetch is not a successful ingest. Refuse a response that is
# too small, has an unexpected decision value, has no usable report date, or is
# older than the short late-publication window. This runs before any mutation,
# so the last good snapshot survives in main()'s finally block.
MIN_SOURCE_ROWS = _env_int("MIN_SOURCE_ROWS", 1000)
MAX_LATE_BUSINESS_DAYS = 3
# Raw fetches are committed under data/source-artifacts. Keep a bounded window
# per office so a daily file cannot grow the repository forever; the replay
# tool needs the exact bytes, not a parsed approximation.
SOURCE_ARTIFACTS_RETENTION = _env_int("SOURCE_ARTIFACTS_RETENTION", 30)

_PLACEHOLDER_DECISIONS = {
    WEEKEND_MESSAGE,
    NO_UPLOAD_MESSAGE,
    "Visa office didn't upload any file.",
}  # known placeholder messages; holiday placeholders start with "Embassy is closed"

BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.ireland.ie/",
}


# ---------------- time helpers (now_ist is the single source of "current time",
# kept as its own function so tests can monkeypatch it) ----------------

def now_ist() -> datetime:
    return datetime.now(timezone(timedelta(hours=5, minutes=30)))



# ---------------- decision-file scraping (.ods / .xlsx) ----------------

# The office published a cumulative .ods for years and switched to .xlsx in
# November 2026. Both are accepted so a format change on the official page
# never silently stops ingestion.
DECISION_FILE_EXTENSIONS = ("ods", "xlsx")


def find_decisions_link():
    # The page sits behind a CDN that can serve a copy hours old. A unique
    # query string forces an origin fetch so a lagging edge can never hand a
    # run an older decision file than the one already on record.
    resp = requests.get(PAGE_URL, headers=BROWSER_HEADERS,
                        params={"_cb": int(time.time())}, timeout=30)
    print(f"Page fetch status: {resp.status_code} | length: {len(resp.text)}")
    if resp.status_code != 200:
        if resp.status_code in (403, 404, 429, 503):
            raise SourceBlockedError(
                f"Blocked fetching page - status {resp.status_code}")
        raise RuntimeError(f"Blocked fetching page - status {resp.status_code}")

    match = re.search(
        r'href=["\']([^"\']+\.(?:ods|xlsx))["\']', resp.text, re.IGNORECASE)
    if not match:
        match = re.search(
            r'(https?://[^\s"\'<>]+\.(?:ods|xlsx))', resp.text, re.IGNORECASE)
    if not match:
        raise RuntimeError(
            "No .ods/.xlsx decision file link found in page HTML - "
            "site markup may have changed.")

    href = match.group(1)
    if href.startswith("//"):
        href = "https:" + href
    elif href.startswith("/"):
        href = "https://www.ireland.ie" + href
    print(f"Found decision file: {href}")
    return href


def parse_date_from_filename(filename: str) -> str:
    """Extract an ISO date from the first 8 digits of the filename, falling back
    to today's date if no 8-digit stamp is present. Validates the result so a
    malformed filename (e.g. random digits from a UUID) can't push garbage into
    the history file."""
    digits = re.sub(r"[^0-9]", "", filename)
    stamp = digits[:8]
    if len(stamp) == 8:
        try:
            datetime.strptime(stamp, "%Y%m%d")
        except ValueError:
            return now_ist().strftime("%Y-%m-%d")
        return f"{stamp[0:4]}-{stamp[4:6]}-{stamp[6:8]}"
    return now_ist().strftime("%Y-%m-%d")


def _artifact_extension(url: str, content_type: str = "") -> str:
    suffix = Path(urlsplit(url).path).suffix.lower()
    if suffix in {".pdf", ".ods", ".xlsx", ".html", ".htm", ".csv", ".zip"}:
        return suffix
    kind = (content_type or "").lower()
    if "pdf" in kind:
        return ".pdf"
    if "spreadsheet" in kind or "excel" in kind:
        return ".xlsx"
    if "html" in kind:
        return ".html"
    return ".bin"


def _artifact_index_path(data_dir=None):
    return Path(data_dir or DATA_DIR) / "source-artifacts" / "index.json"


def _load_artifact_index(data_dir=None):
    path = _artifact_index_path(data_dir)
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        return {"artifacts": parsed.get("artifacts", [])}
    except (OSError, ValueError):
        return {"artifacts": []}


def _write_artifact_index(index, data_dir=None):
    path = _artifact_index_path(data_dir)
    text = json.dumps(index, ensure_ascii=False, indent=2) + "\n"
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _source_checksum(source_rows):
    digest = hashlib.sha256(
        json.dumps(sorted(source_rows.items()), ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    return digest[:16]


def _archive_source_artifact(office, url, content, fetched_at=None,
                             report_date=None, content_type=None, data_dir=None):
    """Store the exact fetched bytes before parsing and return the index entry.

    Deduplication is by (office, sha256), so a repeated identical download is a
    no-op. The archive is a hard failure: a parse must never be the only record
    of a source, or an OCR misread cannot be audited later.
    """
    if not content:
        raise ValueError("archive: refusing to store an empty response")
    sha = hashlib.sha256(content).hexdigest()
    index = _load_artifact_index(data_dir)
    for entry in index["artifacts"]:
        if entry.get("office") == office and entry.get("sha256") == sha:
            changed = False
            if report_date and entry.get("report_date") != report_date:
                entry["report_date"] = report_date
                changed = True
            if changed:
                _write_artifact_index(index, data_dir)
            return entry

    fetched_at = fetched_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    compact = fetched_at.replace("-", "").replace(":", "")
    relative = "/".join([
        "source-artifacts", office,
        f"{compact}-{sha}{_artifact_extension(url, content_type)}",
    ])
    absolute = Path(data_dir or DATA_DIR) / relative
    absolute.parent.mkdir(parents=True, exist_ok=True)
    if not absolute.exists():
        absolute.write_bytes(content)

    entry = {
        "office": office,
        "sha256": sha,
        "bytes": len(content),
        "content_type": content_type,
        "url": url,
        "fetched_at": fetched_at,
        "report_date": report_date,
        "source_checksum": None,
        "file": relative,
        "first_seen_at": fetched_at,
    }
    index["artifacts"].append(entry)

    office_entries = [e for e in index["artifacts"] if e.get("office") == office]
    if len(office_entries) > SOURCE_ARTIFACTS_RETENTION:
        keep = {
            e.get("sha256") for e in sorted(
                office_entries,
                key=lambda e: str(e.get("first_seen_at") or ""),
                reverse=True,
            )[:SOURCE_ARTIFACTS_RETENTION]
        }
        for entry in office_entries:
            if entry.get("sha256") not in keep:
                try:
                    (Path(data_dir or DATA_DIR) / entry["file"]).unlink()
                except OSError:
                    pass
        index["artifacts"] = [
            e for e in index["artifacts"]
            if e.get("office") != office or e.get("sha256") in keep
        ]

    _write_artifact_index(index, data_dir)
    return entry


def _annotate_source_artifact(office, sha, report_date=None, source_checksum=None, data_dir=None):
    index = _load_artifact_index(data_dir)
    for entry in index["artifacts"]:
        if entry.get("office") != office or entry.get("sha256") != sha:
            continue
        changed = False
        if report_date and entry.get("report_date") != report_date:
            entry["report_date"] = report_date
            changed = True
        if source_checksum and entry.get("source_checksum") != source_checksum:
            entry["source_checksum"] = source_checksum
            changed = True
        if changed:
            _write_artifact_index(index, data_dir)
        return entry
    return None


def download_and_parse_decisions(file_url: str):
    filename = file_url.split("/")[-1].split("?")[0]
    resp = requests.get(file_url, headers=BROWSER_HEADERS, timeout=60)
    print(f"Decision-file fetch status: {resp.status_code} | bytes: {len(resp.content)}")
    if resp.status_code != 200:
        if resp.status_code in (403, 404, 429, 503):
            raise SourceBlockedError(
                f"Blocked fetching decision file - status {resp.status_code}")
        raise RuntimeError(
            f"Blocked fetching decision file - status {resp.status_code}")

    artifact = _archive_source_artifact(
        "new-delhi", file_url, resp.content,
        report_date=parse_date_from_filename(filename),
        content_type=resp.headers.get("Content-Type"),
    )

    # pandas needs a different engine per container: odf for .ods, openpyxl
    # for .xlsx. Picking it from the filename keeps both formats working.
    engine = "openpyxl" if filename.lower().endswith(".xlsx") else "odf"
    raw = pd.read_excel(io.BytesIO(resp.content), engine=engine, header=None)
    header_row_idx = find_header_row(raw)
    print(f"Detected header row at index {header_row_idx}: {list(raw.iloc[header_row_idx])}")

    df = raw.iloc[header_row_idx + 1:].copy()
    df.columns = raw.iloc[header_row_idx]
    df = df.reset_index(drop=True)
    return filename, df, artifact


def find_header_row(raw: pd.DataFrame, scan_rows: int = 25) -> int:
    for i in range(min(scan_rows, len(raw))):
        row_vals = [str(v).lower() for v in raw.iloc[i].tolist()]
        app_cols = [j for j, v in enumerate(row_vals) if ("irl" in v or "application" in v)]
        dec_cols = [j for j, v in enumerate(row_vals) if ("decision" in v or "outcome" in v)]
        # Header row needs application-id and decision markers in DISTINCT cells.
        if app_cols and dec_cols and set(app_cols) != set(dec_cols):
            return i
    raise RuntimeError(
        f"Could not find a header row containing both an IRL/application marker "
        f"and a decision marker in separate cells within the first {scan_rows} rows. First rows:\n"
        + str(raw.head(scan_rows))
    )


def detect_columns(df: pd.DataFrame):
    app_col = decision_col = None
    for col in df.columns:
        s = str(col).lower()
        if app_col is None and ("irl" in s or "application" in s):
            app_col = col
        if decision_col is None and ("decision" in s or "outcome" in s):
            decision_col = col
    return app_col, decision_col


def looks_like_header(irl: str, decision: str) -> bool:
    i, d = irl.lower(), decision.lower()
    return i in ("application number", "irl", "irl number") or d in ("decision", "outcome")


# ---------------- closure-dates holiday check ----------------

def strip_tags(html: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)).strip()


def extract_closure_section(html: str, year: int) -> str:
    """Isolate the HTML for this year's closure-dates section if we can find its
    anchor id; otherwise fall back to scanning the whole page (safe, just noisier)."""
    match = re.search(
        rf'id=["\']closure-dates-{year}["\'](.*?)(?=id=["\']closure-dates-\d{{4}}["\']|$)',
        html, re.IGNORECASE | re.DOTALL,
    )
    if match:
        return match.group(1)
    print(f"Could not find a 'closure-dates-{year}' anchor on the page - "
          f"scanning the entire page as a fallback (may be slower/noisier).")
    return html


def extract_candidate_lines(section_html: str):
    """Table rows are the primary markup for the closure-dates listing, with
    list markup as a fallback (some sections render it as a list), then cells,
    then sentence-splitting plain text.

    <tr> MUST come first: the captured section can contain unrelated <li>
    markup (footer/nav links), and picking those up first would shadow the
    real closure table entirely (that is exactly what happened - the closure
    rows were never scanned, so no holiday ever matched)."""
    items = re.findall(r"<tr[^>]*>(.*?)</tr>", section_html, re.IGNORECASE | re.DOTALL)
    if not items:
        items = re.findall(r"<li[^>]*>(.*?)</li>", section_html, re.IGNORECASE | re.DOTALL)
    if not items:
        items = re.findall(r"<td[^>]*>(.*?)</td>", section_html, re.IGNORECASE | re.DOTALL)
    if not items:
        text = strip_tags(section_html)
        items = re.split(r"(?<=[.;\n])\s+", text)
    return [strip_tags(i).strip() for i in items if strip_tags(i).strip()]


_MONTH_NAMES = {m.lower(): i for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July",
     "August", "September", "October", "November", "December"], start=1)}
_MONTH_ABBR = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
               "jul": 7, "aug": 8, "sep": 9, "sept": 9, "oct": 10,
               "nov": 11, "dec": 12}


def _parse_month(word: str):
    """Full or abbreviated month name -> month number (1-12), else None."""
    w = word.lower()
    if w in _MONTH_NAMES:
        return _MONTH_NAMES[w]
    return _MONTH_ABBR.get(w[:3])


def _dates_in_line(line: str):
    """Yield every (day, month) date a closure line mentions, expanding ranges
    like '13 & 14 August' into BOTH days. dateparser keeps only one end of a
    range (and mangles the year), so ranges are handled explicitly here."""
    for m in re.finditer(
        r"\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:&|and|,|\u2013|\u2014|-)\s*"
        r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\b",
        line, re.IGNORECASE,
    ):
        month = _parse_month(m.group(3))
        if month:
            yield int(m.group(1)), month
            yield int(m.group(2)), month
    for m in re.finditer(
        r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\b",
        line, re.IGNORECASE,
    ):
        month = _parse_month(m.group(2))
        if month:
            yield int(m.group(1)), month


def _holiday_name(line: str) -> str:
    """Best-effort holiday name from a closure row: the row text with the date
    tokens removed. Handles single dates and ranges ('13 & 14 August') alike."""
    cleaned = re.split(
        r"\b\d{1,2}(?:st|nd|rd|th)?\s*(?:&|and|,|\u2013|\u2014|-)\s*\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\b"
        r"|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\b",
        line,
    )[0]
    return cleaned.strip(" -\u2013\u2014:,") or "Public Holiday"


def check_holiday(today_dt: datetime):
    """Returns a holiday name string if today is a listed embassy closure date,
    else None. Never raises - any parsing failure just means 'not a holiday',
    the safest default (falls through to the normal scrape attempt).

    Matching is two-pass: explicit (day, month) extraction handles the
    structured closure table (including ranges like "13 & 14 August" that
    dateparser mangles); dateparser remains as a fallback for prose formats."""
    try:
        resp = requests.get(CLOSURE_DATES_URL, headers=BROWSER_HEADERS, timeout=30)
        print(f"Closure-dates page fetch status: {resp.status_code} | length: {len(resp.text)}")
        if resp.status_code != 200:
            print("Could not fetch closure-dates page - treating as 'not a holiday'.")
            return None

        section = extract_closure_section(resp.text, today_dt.year)
        lines = extract_candidate_lines(section)
        print(f"Closure-dates: scanning {len(lines)} candidate lines for {today_dt.strftime('%d %B %Y')}.")

        for line in lines:
            for day, month in set(_dates_in_line(line)):
                if month == today_dt.month and day == today_dt.day:
                    name = _holiday_name(line)
                    print(f"Holiday match: {line!r} -> {name!r}")
                    return name

        # Fallback for prose formats the structured extraction can't cover.
        for line in lines:
            try:
                parsed, tokens = dateparser.parse(line, fuzzy_with_tokens=True, dayfirst=True)
            except (ValueError, OverflowError, TypeError):
                continue
            if parsed is not None and parsed.month == today_dt.month and parsed.day == today_dt.day:
                name = _holiday_name(line) or "Public Holiday"
                print(f"Holiday match (dateparser): {line!r} -> {name!r}")
                return name

        print("No closure-date match found for today.")
        return None
    except Exception as e:
        print(f"check_holiday() failed unexpectedly ({e}) - treating as 'not a holiday'.")
        return None


def _closure_dates(year):
    """Set of (month, day) closure dates listed for ``year`` on the embassy's
    closure-dates page. Returns an empty set if the page can't be fetched or
    parsed, which makes the gap alert treat weekdays as business days - the
    conservative direction when a site change/outage is suspected."""
    dates = set()
    try:
        resp = requests.get(CLOSURE_DATES_URL, headers=BROWSER_HEADERS, timeout=30)
        if resp.status_code == 200:
            section = extract_closure_section(resp.text, year)
            for line in extract_candidate_lines(section):
                for day, month in _dates_in_line(line):
                    dates.add((month, day))
    except requests.exceptions.RequestException as e:
        print(f"Could not fetch closure-dates page for gap alert ({e}) - "
              f"treating weekdays as business days.")
    return dates


# ---------------- local JSON history (data/visa_decisions.json) ----------------

def _history_path():
    return DATA_DIR / HISTORY_FILENAME


def _meta_path():
    return DATA_DIR / META_FILENAME



def _validate_history_rows(rows):
    """Reject a successful but unusable response before any write is attempted."""
    if not isinstance(rows, list):
        raise ValueError(f"Expected a JSON list of rows, got {type(rows).__name__}")
    for index, row in enumerate(rows):
        if not isinstance(row, (list, tuple)) or len(row) < 3:
            raise ValueError(
                f"Invalid row at index {index}: expected [date, irl, decision], got {row!r}"
            )
        if any(value is not None and not isinstance(value, str) for value in row[:3]):
            raise ValueError(
                f"Invalid row at index {index}: date, IRL and decision must be strings"
            )
    return rows


def load_history():
    """Read [date, irl, decision] rows from the repo JSON history file.

    A missing file means no data yet (first run, or pre-migration) and
    returns []. A present-but-unusable file raises HistoryError - main()
    fails loudly instead of continuing with a fabricated empty baseline,
    which would duplicate history on write.
    """
    path = _history_path()
    if not path.exists():
        return []
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise HistoryError(f"cannot read {path}: {e}")
    try:
        return _validate_history_rows(rows)
    except ValueError as e:
        raise HistoryError(str(e))


def _write_text_if_changed(path, text):
    """Write only when bytes change, so a no-op run leaves git untouched."""
    try:
        if path.exists() and path.read_text(encoding="utf-8") == text:
            return False
    except OSError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return True


def save_history(rows):
    """Persist rows in append order (the dashboard sorts by date itself)."""
    _write_text_if_changed(
        _history_path(),
        json.dumps(rows, ensure_ascii=False, indent=1) + "\n",
    )


def push_new_rows(rows, new_rows):
    """Append {date, irl, decision} dicts as [date, irl, decision] arrays.

    The same (date, IRL) pair is refused rather than appended twice. This makes
    a retried run idempotent even if reconcile_rows hands over a duplicate.
    """
    existing = {(str(r[0]), str(r[1])) for r in rows if len(r) >= 2}
    for r in new_rows:
        key = (str(r["date"]), str(r["irl"]))
        if key in existing:
            continue
        rows.append([r["date"], r["irl"], r["decision"]])
        existing.add(key)


def validate_source_shape(source_rows, fetch_date, existing_rows, today_dt):
    """Reject a 200 response that cannot be the official cumulative file.

    The existing rows are passed so a future check can compare identity, but
    the hard total/date checks live in validate_cumulative_source().
    """
    if len(source_rows) < MIN_SOURCE_ROWS:
        raise ValueError(
            f"source shape: only {len(source_rows)} decision rows "
            f"(minimum {MIN_SOURCE_ROWS})"
        )
    bad = {
        str(decision).strip()
        for decision in source_rows.values()
        if str(decision).strip().lower() not in {"approved", "refused"}
    }
    if bad:
        raise ValueError(f"source shape: unexpected decisions {sorted(bad)[:5]}")
    if not fetch_date:
        raise ValueError("source shape: no report date in the filename")
    if fetch_date > today_dt.date().isoformat():
        raise ValueError(f"source shape: future report date {fetch_date}")
    latest_allowed = today_dt.date() - timedelta(days=MAX_LATE_BUSINESS_DAYS)
    if fetch_date < latest_allowed.isoformat():
        raise ValueError(
            f"source shape: report {fetch_date} is older than the allowed "
            f"window ({latest_allowed.isoformat()})"
        )


def _stored_file_date():
    """The report date from the previous run's meta, if it is readable.

    History rows are stamped with the scrape date, not the file's report date,
    so they cannot prove whether a new file moved backwards. The meta file
    records the previous fileDate explicitly.
    """
    try:
        meta = json.loads((DATA_DIR / META_FILENAME).read_text(encoding="utf-8"))
        value = meta.get("fileDate")
        return value if isinstance(value, str) and value else None
    except (OSError, ValueError, TypeError):
        return None


def validate_cumulative_source(existing_rows, source_rows, fetch_date,
                               stored_report_date=None):
    """Refuse a cumulative file that moves the year or the report date back.

    The file is authoritative, but a smaller file is usually a partial parse,
    not a legitimate correction. A genuinely corrected file that removes an
    IRL now needs manual reconciliation instead of silently pruning history.
    """
    source_year = (fetch_date or "")[:4]
    if source_year:
        existing_in_year = [
            row for row in existing_rows
            if not _is_placeholder_row(row)
            and str(row[0]).startswith(source_year)
        ]
        if existing_in_year and len(source_rows) < len(existing_in_year):
            raise ValueError(
                f"cumulative regression: {len(source_rows)} source rows < "
                f"{len(existing_in_year)} stored rows; refusing the write"
            )
    if fetch_date and stored_report_date and fetch_date < stored_report_date:
        raise ValueError(
            f"cumulative regression: report {fetch_date} < stored "
            f"{stored_report_date}; refusing the write"
        )


def reconcile_rows(existing_rows, source_rows, scrape_date, source_year=None):
    """Apply a cumulative official snapshot to the local history.

    The embassy file is not an append-only feed: an application can move from
    Refused to Approved, and occasionally a number disappears from the revised
    file. Updating only on new IRLs would preserve the old decision forever.

    Only rows in ``source_year`` are compared, so importing a new year's
    cumulative file cannot delete prior years. Placeholder rows are preserved.
    Removals are skipped when the source looks suspiciously small (see
    MIN_SOURCE_COVERAGE), which protects against a partial parse wiping the
    history.

    Returns ``(new_rows, corrected_count, removed_count, prune_skipped)``.
    """
    source_year = source_year or str(scrape_date)[:4]
    if not re.fullmatch(r"\d{4}", str(source_year)):
        return [], 0, 0, True

    existing_in_year = [
        r for r in existing_rows
        if not _is_placeholder_row(r) and str(r[0]).startswith(source_year)
    ]
    prune = len(source_rows) >= len(existing_in_year) * MIN_SOURCE_COVERAGE

    kept = []
    corrected = 0
    removed = 0
    for row in existing_rows:
        if _is_placeholder_row(row):
            kept.append(row)
            continue
        if not str(row[0]).startswith(source_year):
            kept.append(row)
            continue

        number = str(row[1]).strip()
        if number in source_rows:
            decision = source_rows[number]
            if row[2] != decision:
                row[2] = decision
                corrected += 1
            kept.append(row)
        elif prune:
            removed += 1
        else:
            kept.append(row)

    existing_rows[:] = kept

    seen = {str(r[1]).strip() for r in existing_rows if not _is_placeholder_row(r)}
    new_rows = [
        {"date": scrape_date, "irl": number, "decision": decision}
        for number, decision in source_rows.items()
        if number not in seen
    ]
    if new_rows:
        push_new_rows(existing_rows, new_rows)

    return new_rows, corrected, removed, not prune


def set_no_file_placeholder(rows, date_str, message):
    """Insert-or-overwrite (never duplicates) the placeholder row for date_str."""
    key = "NO_FILE_" + date_str
    for r in rows:
        if r[1] == key:
            r[2] = message
            return
    rows.append([date_str, key, message])


def clear_no_file_placeholder(rows, date_str):
    """Remove a stale placeholder for date_str, if one exists. No-op if not."""
    rows[:] = [r for r in rows
               if not (r[0] == date_str and str(r[1]).startswith("NO_FILE_"))]


def update_meta(meta):
    """Best-effort: store the run-status object for the dashboard.

    Local file write replaces the old ?action=meta POST; still non-fatal -
    the history data is the source of truth, not the meta file. If every field
    except lastRunAt is unchanged, keep the old timestamp so a no-op rerun is
    byte-identical.
    """
    try:
        next_meta = dict(meta)
        try:
            previous = json.loads(_meta_path().read_text(encoding="utf-8"))
            if isinstance(previous, dict):
                previous_without = {k: v for k, v in previous.items() if k != "lastRunAt"}
                next_without = {k: v for k, v in next_meta.items() if k != "lastRunAt"}
                if previous.get("lastRunAt") and previous_without == next_without:
                    next_meta["lastRunAt"] = previous["lastRunAt"]
        except (OSError, ValueError):
            pass
        _write_text_if_changed(
            _meta_path(),
            json.dumps(next_meta, ensure_ascii=False, indent=1) + "\n",
        )
    except OSError as e:
        print(f"Update meta failed ({e}) - continuing (non-fatal).")


def saved_closure_dates(year):
    """Closure dates (month, day) already stored for ``year`` in the meta file.

    Weekend and holiday runs never fetch the closure-dates page, so they must
    carry the last recorded list forward instead of overwriting it with an
    empty one. Also used as a fallback when the page cannot be fetched.
    """
    try:
        meta = json.loads(_meta_path().read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return set()
    dates = set()
    for value in meta.get("closureDates") or []:
        if not isinstance(value, str) or len(value) < 10:
            continue
        try:
            if int(value[:4]) == year:
                dates.add((int(value[5:7]), int(value[8:10])))
        except ValueError:
            continue
    return dates


def _run_meta(today_dt, existing_irl, new_rows=(), fetch_date=None, file_rows=None,
              ok=True, closure_dates=None):
    """The run-status object stored via ?action=meta for the dashboard's health
    card, reconciliation line and closure calendar. Pure data - no I/O."""
    return {
        # Explicit offset for machine readers: today_dt is New Delhi wall time,
        # and a naive timestamp made UTC consumers guess.
        "lastRunAt": today_dt.strftime("%Y-%m-%dT%H:%M:%S") + "+05:30",
        "sheetRows": len(existing_irl),
        "newRows": len(new_rows),
        "fileDate": fetch_date,
        "fileRows": file_rows,
        "ok": ok,
        "closureDates": sorted(
            f"{today_dt.year:04d}-{m:02d}-{d:02d}" for m, d in (closure_dates or ())),
    }


def send_webhook_alert(message):
    """Fire an out-of-band notification when the gap alert trips.

    Adapts the payload to the well-known webhook formats by host so a single
    URL works with Slack, Teams, Discord, a Telegram bot, or a plain generic/
    email-gateway endpoint:

      * hooks.slack.com            -> text block (Slack)
      * webhook.office.com         -> MessageCard with Text (Microsoft Teams)
      * discord.com/api/webhooks   -> content (Discord)
      * api.telegram.org/...botN/sendMessage -> chat_id + text (Telegram)
      * anything else              -> {"text": ...} generic fallback

    Completely best-effort and NEVER fatal: a webhook outage (network error,
    non-2xx, bad JSON) is logged but must not suppress the real signal. A
    genuine gap still fails the run; an explicit source block warns and lets
    the pipeline continue. Only sends when ``ALERT_WEBHOOK_URL`` is configured.
    """
    if not ALERT_WEBHOOK_URL:
        return
    host = urlsplit(ALERT_WEBHOOK_URL).netloc.lower()
    data = None
    if "hooks.slack.com" in host:
        data = {"text": message}
    elif "teams.microsoft.com" in host or "webhook.office.com" in host:
        data = {"@type": "MessageCard", "@context": "http://schema.org/extensions",
                "summary": "Visa tracker gap alert", "text": message}
    elif "discord.com" in host:
        data = {"content": message, "username": "Visa Decision Tracker"}
    elif "api.telegram.org" in host:
        # chat_id carried in the URL via ?chat_id=. If absent, the bot simply
        # won't deliver and we fall back to the console message below.
        query = parse_qs(urlsplit(ALERT_WEBHOOK_URL).query)
        data = {"chat_id": query.get("chat_id", [""])[0], "text": message}
    else:
        data = {"text": message}
    try:
        resp = requests.post(ALERT_WEBHOOK_URL, json=data, timeout=30)
        if resp.status_code >= 300:
            print(f"Alert webhook returned {resp.status_code} - alert not delivered "
                  f"(non-fatal; text below).")
        else:
            print("Alert webhook sent successfully.")
    except requests.exceptions.RequestException as e:
        print(f"Alert webhook failed to send ({e}) - non-fatal; the gap "
              f"diagnosis above is still the signal.")



def _is_placeholder_row(row):
    """Return True if a [date, irl, decision] row looks like a placeholder
    rather than real visa-decision data."""
    decision = (row[2] or "").strip()
    irl = (row[1] or "").strip()
    # Legacy placeholders can contain digits in their synthetic key, e.g.
    # NO_FILE_UPLOADED_2026-07-15. Check the key before the digit heuristic.
    if irl.startswith("NO_FILE_"):
        return True
    # Known placeholder messages
    if decision in _PLACEHOLDER_DECISIONS:
        return True
    if decision.startswith("Embassy is closed"):
        return True
    # Real IRL numbers contain "IRL" or digits; placeholders have neither
    if irl and ("IRL" in irl.upper() or any(ch.isdigit() for ch in irl)):
        return False
    return True


def _latest_real_date(existing_rows):
    """Newest date that has real (non-placeholder) data, or None if none."""
    dates = []
    for r in existing_rows:
        if _is_placeholder_row(r) or not isinstance(r[0], str):
            continue
        try:
            datetime.strptime(r[0], "%Y-%m-%d")
        except ValueError:
            continue
        dates.append(r[0])
    return max(dates) if dates else None


def _latest_file_date(existing_rows, fetch_date=None):
    """The newest file date we know of this run: today's downloaded file (if
    any) or the latest real-data date already in the sheet, whichever is
    newer. None if we have no real data and no file at all."""
    latest = _latest_real_date(existing_rows)
    if fetch_date and (latest is None or fetch_date > latest):
        return fetch_date
    return latest


def _count_stale_business_days(latest_date_str, today_dt, closure_dates):
    """Number of business days (Mon-Fri, excluding listed embassy closure
    dates) strictly after ``latest_date_str`` through today. This is how many
    days the office could have published a file but, as far as we know,
    hasn't."""
    try:
        start = (datetime.strptime(latest_date_str, "%Y-%m-%d") + timedelta(days=1)).date()
    except (TypeError, ValueError):
        return 0
    count = 0
    cursor = start
    end = today_dt.date()
    while cursor <= end:
        if cursor.weekday() < 5 and (cursor.month, cursor.day) not in closure_dates:
            count += 1
        cursor += timedelta(days=1)
    return count


def _backfill_missing_days(existing_rows, today_dt, anchor=None, skip_date=None):
    """Upsert a placeholder for every date after ``anchor`` through today that
    has no row yet (real or placeholder). ``anchor`` defaults to the newest
    real-data date on record. Weekends get the closed-office message, other
    days the no-upload message.

    Idempotent: dates that already have a row are left untouched, so repeated
    runs never duplicate or rewrite placeholders. This is what guarantees a
    missed run (or a stale-file day like Aug 12-14 2026) can never leave a
    silent hole in the daily summary."""
    if anchor is None:
        anchor = _latest_real_date(existing_rows)
    if not anchor:
        return
    try:
        start = (datetime.strptime(anchor, "%Y-%m-%d") + timedelta(days=1)).date()
    except ValueError:
        return
    existing_dates = {r[0] for r in existing_rows}
    cursor = start
    end = today_dt.date()
    while cursor <= end:
        date_str = cursor.strftime("%Y-%m-%d")
        if date_str != skip_date and date_str not in existing_dates:
            message = WEEKEND_MESSAGE if cursor.weekday() in (5, 6) else NO_UPLOAD_MESSAGE
            print(f"Backfilling placeholder for {date_str}: {message!r}")
            set_no_file_placeholder(existing_rows, date_str, message)
            existing_dates.add(date_str)
        cursor += timedelta(days=1)


# ---------------- main ----------------

def main():
    """Load history, run, always persist - even on failure paths, so
    placeholders written before a gap-alert exit are not lost."""
    try:
        existing_rows = load_history()
    except HistoryError as e:
        # Never continue with an empty/fabricated baseline: that could
        # duplicate history on write. A failed run is safer.
        print(f"ERROR: {e}")
        sys.exit(1)
    print(f"Loaded {len(existing_rows)} history rows from {_history_path()}.")
    try:
        code = _run(existing_rows)
    finally:
        save_history(existing_rows)
    if code:
        sys.exit(code)


def _run(existing_rows):
    today_dt = now_ist()
    today_ist = today_dt.strftime("%Y-%m-%d")

    existing_irl = {r[1] for r in existing_rows if not _is_placeholder_row(r)}
    today_real = [r for r in existing_rows if r[0] == today_ist and not _is_placeholder_row(r)]

    # --- Priority 1: weekend ---
    weekday = today_dt.weekday()  # Monday=0 ... Sunday=6
    if weekday in (5, 6):
        print(f"Today ({today_ist}) is a weekend - no scrape attempted.")
        if ENABLE_NO_UPLOAD_PLACEHOLDER:
            if today_real:
                print(f"Real data already present for {today_ist} - not writing a weekend placeholder.")
            else:
                set_no_file_placeholder(existing_rows, today_ist, WEEKEND_MESSAGE)
            # Heal any weekday gaps left by missed runs.
            _backfill_missing_days(existing_rows, today_dt, skip_date=today_ist)
        else:
            print("ENABLE_NO_UPLOAD_PLACEHOLDER is false - skipping placeholder.")
        update_meta(_run_meta(today_dt, existing_irl,
                              closure_dates=saved_closure_dates(today_dt.year)))
        return

    # --- Priority 2: public holiday per embassy closure-dates page ---
    holiday_name = check_holiday(today_dt)
    if holiday_name:
        print(f"Today ({today_ist}) is a listed closure date: {holiday_name!r} - no scrape attempted.")
        if ENABLE_NO_UPLOAD_PLACEHOLDER:
            if today_real:
                print(f"Real data already present for {today_ist} - not writing a holiday placeholder.")
            else:
                set_no_file_placeholder(existing_rows, today_ist, f"Embassy is closed today for {holiday_name}")
            # Heal any gaps left by missed runs.
            _backfill_missing_days(existing_rows, today_dt, skip_date=today_ist)
        else:
            print("ENABLE_NO_UPLOAD_PLACEHOLDER is false - skipping placeholder.")
        update_meta(_run_meta(today_dt, existing_irl,
                              closure_dates=saved_closure_dates(today_dt.year)))
        return

    # --- Priority 3: normal business day, attempt the real scrape ---
    scrape_failed = False
    source_blocked = False
    new_rows = []
    fetch_date = None  # date embedded in the downloaded file's name - used for
                       # staleness/placeholder decisions only; rows are dated today
    file_rows = None   # decision rows in the latest file - for the reconciliation line
    artifact = None    # exact fetched bytes, archived before parsing
    try:
        decisions_url = find_decisions_link()
        downloaded = download_and_parse_decisions(decisions_url)
        # Older tests and fixtures return (filename, df); production returns
        # the archive entry as a third value.
        if len(downloaded) == 3:
            filename, df, artifact = downloaded
        else:
            filename, df = downloaded
            artifact = None
        fetch_date = parse_date_from_filename(filename)
        file_rows = len(df)

        app_col, decision_col = detect_columns(df)
        if not app_col or not decision_col:
            raise RuntimeError(f"Could not detect columns. Headers seen: {list(df.columns)}")

        print(f"{len(existing_irl)} existing IRL numbers already on record.")

        source_rows = {}
        for _, r in df.iterrows():
            irl = str(r[app_col]).strip()
            decision = str(r[decision_col]).strip()
            if (not irl or irl.lower() == "nan"
                    or not decision or decision.lower() == "nan"):
                continue
            if looks_like_header(irl, decision):
                continue
            source_rows[irl] = decision

        if artifact:
            _annotate_source_artifact(
                "new-delhi", artifact["sha256"],
                report_date=fetch_date,
                source_checksum=_source_checksum(source_rows),
            )

        # Validate before reconcile_rows mutates existing_rows. A failure keeps
        # the last good snapshot and marks the run failed in meta.
        validate_source_shape(source_rows, fetch_date, existing_rows, today_dt)
        validate_cumulative_source(
            existing_rows, source_rows, fetch_date, _stored_file_date())

        new_rows, corrected, removed, prune_skipped = reconcile_rows(
            existing_rows, source_rows, today_ist,
            source_year=(fetch_date or today_ist)[:4],
        )
        existing_irl = {r[1] for r in existing_rows if not _is_placeholder_row(r)}
        existing_irl.update(r["irl"] for r in new_rows)
        today_real = [
            r for r in existing_rows
            if r[0] == today_ist and not _is_placeholder_row(r)
        ]

        print(f"{len(new_rows)} new rows to push (out of {len(df)} rows in file); "
              f"{corrected} corrected, {removed} removed.")
        if prune_skipped and source_rows:
            print(f"Source has only {len(source_rows)} decisions - skipping "
                  f"removals to avoid a partial-parse wipe.")
        if not new_rows and not corrected and not removed:
            print("File fetched fine, history already matches the official snapshot.")

    except SourceBlockedError as e:
        source_blocked = True
        print(f"Source blocked: {e} - keeping the previous snapshot and recording a gap.")
    except Exception as e:
        scrape_failed = True
        print(f"Scrape step failed: {e}")

    if ENABLE_NO_UPLOAD_PLACEHOLDER:
        # The embassy's file is CUMULATIVE ("decisions made from 1 January to
        # <date>") and named after its last covered day, published the
        # following morning. "No file for date X" is therefore true for every
        # X strictly after the latest file's date - even when the site still
        # hosts, and we successfully parse, an older file. Treating a stale
        # file as success used to silently drop the day's placeholder, leaving
        # whole days with no row in the dashboard (Aug 12-14 2026).
        if new_rows:
            # Real data landed and is stamped with today's date - today is not
            # a "no file" day. Clear any stale placeholder for it.
            print(f"Real data for {today_ist} pushed ({len(new_rows)} rows) - "
                  f"clearing any stale placeholder for {today_ist}.")
            clear_no_file_placeholder(existing_rows, today_ist)
        elif fetch_date is None:
            # Scrape failed outright - we can't see the latest file, so at
            # minimum make sure today's placeholder exists. If today already
            # has real rows, preserve them instead of adding a conflicting
            # "no file" placeholder.
            if today_real:
                print(f"No file found this run, but real data already exists for {today_ist} - not adding a placeholder.")
            else:
                print(f"No file found this run - upserting placeholder for {today_ist}.")
                set_no_file_placeholder(existing_rows, today_ist, NO_UPLOAD_MESSAGE)
        elif fetch_date < today_ist:
            # A stale file was scraped but had nothing new (its decisions were
            # already recorded). Today's file hasn't been published yet, so
            # today gets the no-upload note and every empty gap day from the
            # latest file's date through today is backfilled too - a missed
            # run can never silently leave a hole in the daily summary.
            print(f"Latest file ({fetch_date}) predates today ({today_ist}) - "
                  f"ensuring placeholders for every gap day.")
            _backfill_missing_days(existing_rows, today_dt, anchor=fetch_date)
        else:
            # File dated today (or later) is live - no placeholder needed.
            print(f"File for {fetch_date} found - clearing any stale placeholder for {fetch_date}.")
            clear_no_file_placeholder(existing_rows, fetch_date)
    else:
        print("ENABLE_NO_UPLOAD_PLACEHOLDER is false - skipping placeholder.")

    # The closure page feeds both the gap alert below and the dashboard's
    # closure calendar, so fetch it once per run. If the page is unreachable,
    # keep the dates already recorded rather than erasing them.
    closure_dates = _closure_dates(today_dt.year) or saved_closure_dates(today_dt.year)

    # --- Gap alert: a site change or publication outage can make the scraper
    # quietly write "no file yet" every day while the run still reports
    # success. Fail loudly once no genuinely-new file has appeared for 3+
    # consecutive business days, so a broken decision-file link pattern or an
    # unreachable embassy page shows up as a red run instead of silent gaps.
    # A source that explicitly blocked us is different: alert, but keep the
    # pipeline alive so the existing snapshot can still be built and published.
    if GAP_ALERT_BUSINESS_DAYS > 0:
        latest_file_date = _latest_file_date(existing_rows, fetch_date)
        if latest_file_date:
            stale_days = _count_stale_business_days(latest_file_date, today_dt, closure_dates)
            if stale_days >= GAP_ALERT_BUSINESS_DAYS:
                # Say what this run actually observed: if we reached the page and
                # downloaded its newest decision file fine, the diagnosis is a late upload,
                # not a broken scraper - don't send the maintainer hunting for a
                # markup change that isn't there (embassy late upload, 2026-10-08).
                if source_blocked:
                    diagnosis = (
                        "The upstream source blocked or withheld the decision file "
                        "this run. The previous snapshot is still published; if the "
                        "block persists, check the source and archive fallback."
                    )
                elif fetch_date is not None and not scrape_failed:
                    diagnosis = (
                        f"The embassy page was reachable this run and its latest "
                        f"decision file downloaded fine - the office simply hasn't "
                        f"published a newer file since. A late upload usually "
                        f"resolves itself; if this persists, check the visa-"
                        f"decisions page manually."
                    )
                else:
                    diagnosis = (
                        "This usually means the embassy page markup changed or "
                        "the site is unreachable. Verify the decision-file link "
                        "pattern in find_decisions_link() and the live page."
                    )
                message = (
                    f"ALERT: no new visa-decisions file has appeared for {stale_days} "
                    f"consecutive business days (latest file dated {latest_file_date}; "
                    f"today is {today_ist}). {diagnosis} (Set "
                    f"GAP_ALERT_BUSINESS_DAYS=0 to disable this check.)"
                )
                print(message)
                if os.environ.get("GITHUB_ACTIONS") == "true":
                    level = "warning" if source_blocked else "error"
                    print(f"::{level}::{message}")
                # Push the alert outside GitHub too, so it isn't missed if
                # nobody is watching the Actions tab. Best-effort by design.
                send_webhook_alert(message)
                if not source_blocked:
                    return 1

    # --- Store run status for the dashboard (?action=meta) ---
    # The health card, "fully synced" line and closure calendar on Home all
    # render from this object, so a run only ends after it is recorded.
    # A rejected file must not become the next run's monotonic baseline: only
    # a successful parse may advance the stored source report date.
    meta_fetch_date = None if scrape_failed or source_blocked else fetch_date
    update_meta(_run_meta(today_dt, existing_irl, new_rows, meta_fetch_date, file_rows,
                          ok=not scrape_failed and not source_blocked, closure_dates=closure_dates))

    if scrape_failed:
        return 1


if __name__ == "__main__":
    main()
