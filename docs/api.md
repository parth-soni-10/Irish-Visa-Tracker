# Public API for agents

The tracker has no key and no account for the read-only surfaces. JSON responses
are `application/json; charset=utf-8`; personalized or dynamic responses are
`Cache-Control: no-store`.

## Health and configuration

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/api/health` | status, build commit and data freshness summary |
| GET | `/api/config` | public channel URLs and the VAPID public key |
| GET | `/api/search` | search modes, filters, sort options, provenance fields |

## Search

`POST /api/search` with a JSON body:

```json
{ "query": "12345678", "mode": "hybrid", "limit": 20, "offset": 0 }
```

- `mode`: `fuzzy`, `nearest`, `filter` or `hybrid`.
- `filters`: `embassy`, `visa_type`, `decision`, date ranges, `country`,
  `number_range`.
- `limit`: 1–100 (default 20); `offset` from 0.
- A single 6–12 digit number is edge-cached for 60 seconds; every other query is
  `no-store`.
- Rate limit: 300 requests per client per minute. A 429 carries `Retry-After`.
- Each result carries `source_kind`, `source_label`, `official_report_date`,
  `observed_date`, `checksum`, `date_confidence`, `last_success_at` and the
  official source file or page.

## Reports

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/api/reports/monthly?month=YYYY-MM` | one month of dated decisions |
| GET | `/api/reports/changes?days=7` | the newest file per office and what changed |
| GET | `/api/reports/corrections` | the public correction ledger |

The digest endpoints (`/api/digest/preview`, `/api/digest/send`) are not public:
they require `X-Cron-Secret` and are called by the scheduled workflows.

## Feeds and files

- `GET /feed.xml` — RSS of official files.
- `GET /official-file-feed.json` — JSON Feed 1.1, with `_data_as_of`.
- `GET /data/data_manifest.json` — one record per office.
- `GET /data/reports/index.json` — dated reports with checksums.
- `GET /data/freshness.json` — per-office freshness and lag.
- `GET /data/embassy-<office>.json` — the latest decision file.
- `GET /llms.txt` and every page’s Markdown twin — an agent-readable summary.

## Errors

```json
{ "success": false, "error": "query must be a string." }
```

A 400 means the request is wrong, a 404 means the path is not public, a 429 means
the client budget is exhausted, and a 5xx is a tracker failure. Never retry a 4xx
without changing the request.
