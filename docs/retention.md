# Data retention

Retention is enforced by `tools/d1-retention.mjs` (direct D1) and
`POST /api/admin/retention` (fallback). Both apply the same windows. The daily
purge is part of the scrape workflow; `retention.yml` is a manual re-run.

| Table | Data | Window | Setting | Why |
| --- | --- | --- | --- | --- |
| `submissions` (`feedback`, `suggestions`, `corrections`) | Name, optional reply address, message | 7 days | `FEEDBACK_RETENTION_DAYS` (code) | Hand-written feedback is read, acted on, then deleted. |
| `conversion_events` | Fixed event name, page-session key, device/office/source | 180 days | `RETENTION_DAYS` | Funnel trends need a half-year; no personal data is stored. |
| `rate_limits` | Fixed-window counters | 48 hours | `RATE_LIMIT_RETENTION_HOURS` | The longest window is one hour. |
| `api_metrics` | Endpoint, status, duration | 90 days | `API_METRICS_RETENTION_DAYS` | Long enough to compare releases, short enough to bound rows. |
| `client_errors` | Fixed failure kind + pathname | 30 days | `CLIENT_ERROR_RETENTION_DAYS` | Debugging window only. |
| `admin_audit` | Admin route, method, outcome, token identity, caller IP | 90 days | `ADMIN_AUDIT_RETENTION_DAYS` (code) | Answers who touched the admin API and when; pruned by its own writer rather than the daily purge. |

Never deleted by this job: timeline submissions (they feed the public community
aggregate), `prediction_feedback`, `wait_times`, `push_subscriptions`,
`telegram_subscriptions`, `admin_tokens`, and the official decision files.

## Rules for a new table

1. Every table that stores a visitor-supplied value must declare an owner, a
   retention window and the job that enforces it in this file before it ships.
2. A retention job must count before deleting and fail when fewer rows were
   deleted than counted. A silent zero-row purge is a failure, not a pass.
3. Deleting on submission is not retention: the row that must expire is the one
   nothing new follows, so expiry belongs on a schedule.
4. `api_metrics` and `client_errors` are aggregate/operational only. Do not add
   query strings, application numbers, IP addresses or free text to them.

## Verification

```bash
node --test tests/d1-retention.test.mjs
node tools/d1-retention.mjs   # needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
```

The test proves the counts, the fail-closed behaviour and that a short delete
fails the run.
