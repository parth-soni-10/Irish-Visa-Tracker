# Public API for agents

The tracker has no key and no account for the read-only surfaces. JSON responses
are `application/json; charset=utf-8`; personalized or dynamic responses are
`Cache-Control: no-store`.

## Health and configuration

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/api/health` | status, build commit and data freshness summary |
| GET | `/api/config` | public channel URLs and brand settings |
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

## Natural-language questions

`POST /api/ask` with `{ "question": "approved decisions in New Delhi last month", "limit": 10 }`.

The endpoint is rule-based, not a model. It maps office names, decision words,
a 6+ digit number and common date phrases to the search filters, then returns:

- `interpretation` - the filters it read, in plain words;
- `results` - the same row shape as `/api/search`, capped at 20;
- `citations` - one entry per official file, with `source_url` and `checksum`;
- `answer` - a sentence built only from the returned rows.

`GET /api/ask` describes the endpoint. It never claims a fact the published
files cannot support; if no row matches it says so. Rate limit: 120 requests per
client per minute. The response carries an `ETag`; send `If-None-Match` to get a
`304` when the answer is unchanged. `tests/evals/ask-evals.json` is the eval set
and `tests/ask-evals.test.mjs` runs it.

## Verified summaries

`GET /data/verified-summaries.json` contains one statement per office and for the
latest month. Each statement is assembled from the manifest, the office file and
the monthly aggregator, and carries the date, source and checksum. Regenerate it
with `node tools/data/verified-summaries.mjs --write`.

## Model Context Protocol

`node tools/search/mcp-server.mjs` (or `npm run mcp`) is a read-only stdio MCP server
with three tools - `get_freshness`, `search_decisions` and `get_reports` - and
the resources `tracker://freshness` and `tracker://reports`. It reads the same
committed data files and never writes.

## Caching

`/api/search` and `/api/ask` return an `ETag` over the response body. A client
that sends `If-None-Match` with the current value gets a `304` and no body.
Dynamic and personalized responses stay `Cache-Control: no-store`; the 60-second
edge cache for an exact number lookup is unchanged.

## Feeds and files

- `GET /feed.xml` — RSS of official files.
- `GET /official-file-feed.json` — JSON Feed 1.1, with `_data_as_of`.
- `GET /data/data_manifest.json` — one record per office.
- `GET /data/reports/index.json` — distinct dated reports with checksums. Repeated checks of an unchanged Dublin snapshot are one entry, and every listed date has a generated report page and sitemap URL.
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
