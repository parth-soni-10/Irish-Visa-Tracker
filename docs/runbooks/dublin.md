# Dublin runbook

Source: <https://www.irishimmigration.ie/visa-decisions/> (HTML table, live snapshot).
Schedule: Tuesday; see `embassy-config.json` (repository root).

Dublin is the office most likely to be challenged by a plain HTTP client. The
scraper first tries the plain HTTP live read. When that response is a
Cloudflare challenge (HTTP 403 or challenge page markers), it renders the same
URL in headless Chromium (Playwright), waits for the challenge to clear and the
real Dublin decisions table to appear, then parses the rendered HTML through
the saved-page path with the same parser, SHA-256 source archive and
`capture_mode` handling (`capture_mode: "browser"`). If Chromium is unavailable,
the challenge does not clear, or the table is not found, it keeps the previous
snapshot and records the source error; the existing Internet Archive and Save
Page Now fallback still runs before the office is marked unavailable and never
accepts an older capture than the stored snapshot.

## Check

```bash
node tools/qa/source-canary.mjs --office dublin
node tools/qa/source-canary.mjs --office dublin --browser
node tools/data/scrape-embassies.mjs --office dublin
```

If the live page is a challenge page, the archive is the intended fallback. A
Save Page Now run is opt-in and rate-limited:

```bash
node tools/qa/source-canary.mjs --office dublin --spn --confirm-spn
```

Do not loop that command; one capture per incident is enough. If the archive
capture is older than the stored snapshot, the run must fail rather than rewind.

## When the live page is challenged

The 403 is a Cloudflare challenge served to ordinary HTTP clients, not a
runner-only quirk: the WordPress JSON API, the feed, the sitemap and the
translated paths (`/de/`, `/fr/`, `/es/`, `/ga/`) all answer 403. Do not build
a way around the challenge: no cookie harvesting, no replaying a browser
clearance cookie, no third-party proxy. The scraper only renders the public
page once in headless Chromium and accepts its HTML when the challenge clears
and the decision table is present; a challenged page is never stored as data.

If a runner still gets the challenge page, the permitted route is a copy saved
by a person. Open
<https://www.irishimmigration.ie/visa-decisions/> in a normal browser, where the
challenge is solved for you, save the page (Ctrl+S, "Webpage, HTML only") and
ingest that exact file with the time you saved it:

```bash
node tools/data/scrape-embassies.mjs --office dublin \
  --saved-page ~/Downloads/visa-decisions.html \
  --captured-at 2026-12-02T10:30:00Z
```

The decisions table is paginated in the browser at ten rows, but the page's own
HTML carries the whole table (4,848 rows on 30 November 2026), so a
"Webpage, HTML only" save is complete while a copy of the rendered page is not.
The ingest refuses a saved page whose decision rows are under half the stored
snapshot and says so, rather than publishing a ten-decision Dublin report. If
that message appears, re-save with Ctrl+S instead of copying the rendered page. If
ISD really did publish a much smaller table, confirm that in the browser and add
`--allow-smaller-capture` to the command below.

The ingest makes no network request. It parses the saved bytes with the same
Dublin parser, required markers and minimum row count as a live read, archives
the file and its SHA-256 under `data/source-artifacts`, and records
`capture_mode: "saved-page"` plus a note naming the capture time. The
headless Chromium fallback uses this same parse, archive and capture-mode path
with `capture_mode: "browser"` and a note naming the challenged live fetch and
the render time. A capture
older than the stored snapshot, or an earlier same-day save, is a successful
no-op: the snapshot and its timestamps stay as they are and Dublin is not
marked unavailable, so a stale download cannot rewind the site. A newer save
whose decision list is unchanged advances only the check time and keeps the
stored report date and row dates, so re-saving the page does not rewrite
history. The page's own `updated:` line describes ISD's publication; the
tracker dates Dublin by the check, as it does for an archive capture.

The ingest only writes data files. Rebuild the public pages and check the
invariants before publishing, as in Recovery:

```bash
npm run rebuild:pages
node tools/qa/verify-data-invariants.mjs
```

A saved copy is for the official page as published; if you only have totals
rather than the page, use the manual corrections ledger instead, and never
hand-edit `data/embassy-dublin.json`.

## Recovery

Replay needs a retained source artifact, and Dublin has none yet: the office has
not fetched successfully since artifact retention began on 2026-12-01, so the
index holds artifacts for the other five offices only. The command below starts
reporting once an accepted capture (live, archive or saved page) is archived.

```bash
node tools/qa/replay-archive.mjs --office dublin
node tools/qa/verify-data-invariants.mjs
npm run rebuild:pages
```

## Source-access decision

As of 2026-12-04, the 1 December live page remains Cloudflare-challenged and no
usable 1 December archive capture exists; the CDX index shows only a 3 December
challenge capture. The decision is to request an ISD allowlist or an official
feed for the tracker rather than infer or backfill applicant rows. Until either
arrives, the interim path is a verified saved copy ingested with
`--saved-page` (above): a person reads the official page once, and the tracker
validates, archives and dates that copy. Without such a copy the stored
snapshot stays at 30 November (4,848 decisions) and the gap is reported; do not
hand-edit the office file to clear a freshness gate.

### Request draft (not sent)

No request has been sent. The intended recipient is the Irish Immigration
Service Delivery contact route published on <https://www.irishimmigration.ie/>
(the visa decisions page links to it); the owner is the repository maintainer.
Confirm the current contact address before sending.

> Hello,
>
> I maintain Irish Visa Tracker, a small non-commercial site that reports the
> published visa decision totals for each Irish visa office. The Dublin visa
> decisions page is behind a Cloudflare challenge for ordinary HTTP clients, so
> the tracker currently relies on Internet Archive captures and cannot verify
> the weekly figures directly.
>
> Could you confirm whether the visa decisions page can be allowlisted for this
> use, or whether ISD publishes the Dublin decision totals as a file or feed? I
> can provide the tracker's egress address and follow any usage conditions you
> require. The tracker only reads the published totals; it does not republish
> applicant-level rows.
>
> Thank you.
