# Idempotency and duplicate-write guards

Every write path is expected to produce one stored row and at most one outbound
message or email when the same request is retried or two requests arrive in the
same millisecond. The durable primary key is `idempotency_keys` (migration 9,
`PRIMARY KEY (scope, key)`); existing unique keys and atomic SQL claims cover
the rest. `tests/idempotency.test.mjs` fires each server path twice in the same
tick against a real in-memory SQLite database shaped by the migrations, with the
provider delayed so both calls overlap. `tests/idempotency-client.test.mjs` runs
the browser submit/save handlers twice.

## Server write paths

| Path | Where it writes | Guard | Regression test |
| --- | --- | --- | --- |
| `POST /contact` (suggestions, corrections, feedback) | `submissions` row and one operator Telegram DM via `notifyFeedback` | Browser sends a per-attempt `submission_id`; router claims scope `contact_form` before the rate limit and insert, releases on failure. No-JS/old clients get a single conditional `INSERT ... SELECT ... WHERE NOT EXISTS` matching the same form+fields in the last 10s. | `tests/idempotency.test.mjs` (with and without token), `tests/idempotency-client.test.mjs` |
| `POST /api/wait-times` | `wait_times` row | Durable `wait-share-<office>` limit of 1 per IP per day uses atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING count`; one concurrent request wins and the other gets 429 `already-shared-today`. Client form also ignores a submit while one is sending. | `tests/idempotency.test.mjs` |
| `POST /api/events` | `conversion_events` row | Browser events use one conditional insert that collapses the same event/source/application/device/office/session inside one second; server-side events use a plain insert because their upstream claim (webhook update, alert claim) is the idempotency boundary. | `tests/idempotency.test.mjs` |
| `POST /api/client-errors` | `client_errors` row | Conditional insert collapses the same kind+path within 10 seconds. | `tests/idempotency.test.mjs` |
| `POST /api/alerts/email` | `rate_limits` counters and Mailjet send; address is never stored | Browser sends a per-payload `request_id`; server claims scope `email_alert` before the daily IP limit and releases on validation/report/rate-limit/provider failure. Older no-token clients are also coalesced in-isolate. | `tests/idempotency.test.mjs`, `tests/idempotency-client.test.mjs` |
| `POST /api/telegram/start` | `telegram_links` row | One conditional `INSERT ... SELECT ... WHERE NOT EXISTS` reuses an unexpired unlinked token for the same application+office; concurrent double-clicks get the same token and one row. | `tests/idempotency.test.mjs` |
| `POST /api/telegram/webhook` | Telegram links, subscriptions, preferences, office subscriptions, feedback chats; Telegram replies; `alert_telegram_linked` event | Claims `telegram_update` scope by `update_id` before any side effect and releases on thrown failure. Consumes a link token with an atomic `UPDATE ... WHERE linked_at IS NULL`, so two chats/retries cannot both link it. | `tests/idempotency.test.mjs` |
| `POST /api/alerts/run` | Telegram immediate/office/digest sends; subscription dates, preference date, delivery events | Atomic conditional `UPDATE` claims the decision date, office report date, or digest preference before calling Telegram; a failed send restores the previous value so the next run retries. | `tests/idempotency.test.mjs` |
| `POST /api/telegram/broadcast` | Channel post and `telegram_official_announcements` row | `INSERT OR IGNORE` on `entry_id` is the claim before posting; a rejected post deletes the row for retry. | `tests/idempotency.test.mjs` |
| `POST /api/digest/send` | Channel post and `digest_broadcasts` row | `INSERT OR IGNORE` on `month` is the claim before posting; a failed send deletes the claim for retry. | `tests/idempotency.test.mjs` |
| Shared rate limiter | `rate_limits` upsert | Single atomic upsert with `RETURNING count`; concurrent hits keep every increment. | `tests/idempotency.test.mjs` |
| Schema bootstrap | `schema_migrations` and DDL | In-flight promise cache per isolate, idempotent DDL/`IGNORE` ledger; concurrent first runs apply each migration once. | `tests/idempotency.test.mjs` |

`POST /api/predict/feedback` is retired (410) and writes nothing. Search, ask,
predict, checklist and VFS endpoints are read-only (the shared API limiter only
updates its own counter). Preview deployments block every mutating route in
`_middleware.js`.

## Scheduled workflows and client saves

- GitHub scheduled workflows serialize their own writers with concurrency
  groups (`alerts.yml` `decision-alerts`, `announcements.yml`
  `monthly-digest`, data/writer groups in scrape/track/source-health/coverage).
  The server claims above are still the guard when a workflow retry or a
  concurrent manual dispatch reaches the endpoint at the same time.
- Client localStorage saves are last-write/merge writes: `office-pins.js`
  sanitizes and overwrites one key, `my-case.js` saved searches dedupe by
  query+office (and ignore a submit within 400ms of a save), `index.js`
  recent searches filter the same term before unshifting and `addWatchItem`
  rejects a duplicate office+number, and `case-watch.js` overwrites one case
  record. `tests/idempotency-client.test.mjs` fires the submit handlers twice.
- Operator DM delivery is one message per stored submission row; because a
  duplicate form post is rejected before insert, it cannot trigger a second DM.
