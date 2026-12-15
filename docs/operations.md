# Operations review

A short monthly pass over the things that cost money or hide failures. It is a
checklist, not an automation: the numbers come from Cloudflare and D1, and a
human decides whether they are acceptable.

## D1 query volume

- Check the D1 dashboard's queries-per-day for `irish-visa-tracker-submissions`.
- The hot paths are `/api/search` (read), the alert runner (read/write) and the
  retention purge (delete). A jump with no traffic jump usually means a missing
  cache or a retry loop.
- `node tools/lib/schema-inventory.mjs` lists the active tables; a legacy table in
  the list is a cleanup item.

## Cache hit ratio

- Cloudflare dashboard → Caching → Analytics. Static assets should be close to
  100% hit; HTML revalidates; `/api/*` is `no-store` except a number-only search.
- `node tools/ops/cloudflare-analytics.mjs --days=28 --by=path,element` shows the
  RUM side and the slowest paths.

## Worker CPU and latency

- The structured request log carries `duration_ms` per API request. The SLO is
  p95 < 1 s and p99 < 3 s for search.
- A CPU-limit error in the logs is a deploy-blocking incident, not a warning.

## Logs and retention

- Pages Function logs are retained by Cloudflare's plan; the tracker does not
  copy them anywhere. They contain path, method, status and duration only.
- `rate_limits`, `conversion_events`, `client_errors` and feedback rows are
  pruned by `tools/ops/retention-purge.sh`; the schedule is documented in
  `docs/retention.md`.
- If a log line ever contains a query string or a body, that is a bug: the
  privacy test in `tests/log-privacy.test.mjs` exists to catch it.

## Uptime budget

- The monthly availability target is in `docs/slo.md` (99.5% HTML, 99.0% search).
- Report the month's uptime and error-budget spend in the monthly digest or the
  incident issue. A month over budget needs a named follow-up, not just a note.

## When to escalate

| Signal | Action |
| --- | --- |
| Source 403 for more than one run | use the archive fallback, open an `incident` issue |
| Search p95 over 3 s for a day | check D1 and the index size, then the deploy window |
| D1 query volume doubles with flat traffic | look for a retry loop or a cache miss |
| Cost or CPU near the plan limit | reduce the hot path before adding a feature |
