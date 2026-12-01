# Dublin runbook

Source: <https://www.irishimmigration.ie/visa-decisions/> (HTML table, live snapshot).
Schedule: Tuesday; see `data/embassy-config.json`.

Dublin is the office most likely to be challenged by a plain HTTP client. The
scraper tries the live page, then the newest Internet Archive capture, then Save
Page Now; it never accepts an older capture than the stored snapshot.

## Check

```bash
node tools/source-canary.mjs --office dublin
node tools/source-canary.mjs --office dublin --browser
node tools/scrape-embassies.mjs --office dublin
```

If the live page is a challenge page, the archive is the intended fallback. A
Save Page Now run is opt-in and rate-limited:

```bash
node tools/source-canary.mjs --office dublin --spn --confirm-spn
```

Do not loop that command; one capture per incident is enough. If the archive
capture is older than the stored snapshot, the run must fail rather than rewind.

## Recovery

```bash
node tools/replay-archive.mjs --office dublin
node tools/verify-data-invariants.mjs
npm run rebuild:pages
```
