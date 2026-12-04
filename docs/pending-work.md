# Pending and blocked work

Last updated: 2026-12-04. One row per item that is known to be unfinished, with
what it is waiting on. An item leaves this file when it is done or when it
becomes a tracked issue; this is a record of the gaps, not a backlog promise.

## Blocked on a credential

| Item | Why it is open | Next action |
| --- | --- | --- |
| Monitor failures reach no human out of band | `ALERT_WEBHOOK_URL` is unset, so a failed `monitor.yml` run only opens an issue (issue #25). If nobody reads issues, a red monitor is silent. | Set the secret, then prove it with a synthetic monitor failure before closing #25. |
| D1 restore drill | Needs a D1-authorized credential. The drill has not been executed against a non-production database. | `npm run db:restore-drill` with a D1-capable token, record row counts, then write the result into `docs/runbooks/d1-restore.md`. |
| Production schema inventory, then legacy removal | The local snapshot still contains `users`, `user_sessions`, `email_subscriptions`, `watchlists`, `saved_searches` and the employer tables that no current code creates. Production was never inspected, so nothing was dropped. | `npm run db:inventory` against production, take a backup, then remove dead code and tables in one reviewed change. |

## Blocked on a decision

| Item | Why it is open | Next action |
| --- | --- | --- |
| Admin bootstrap token rotation | Failed attempts are now throttled and every call is audited, but `ADMIN_DASHBOARD_TOKEN` is still the bootstrap value and there is no Cloudflare Access in front of `/api/admin/*`. | With authorization: create a named token, deploy, confirm access, revoke the bootstrap value. |
| SheetJS risk sign-off | A decision record exists at `docs/security/xlsx-risk.md`; it is accepted in scope but not signed, and the advisory has no fix. | Maintainer review before 2027-03-04. |
| Community timelines vs wait times | Community timelines has 1 row with a null `generated_at`; local `wait_times` has 0 rows. Two contribution surfaces, neither with real data. | Keep one privacy-gated surface with a minimum-sample rule, or retire both. |
| Browser push | One subscriber, one denied permission. Delivery has never been proven on a real device. | Test a real subscription end to end, or remove the UI and route. |

## Waiting on time or a measurement

| Item | Why it is open | Next action |
| --- | --- | --- |
| Search p95 after the hot-path change | The seven-day window is still dominated by pre-deploy traffic, so the post-change reading is a lagging indicator. On `main` the window is fixed at seven days. A client-side check after the 2026-12-04 deploy measured p50 62 ms and p95 88 ms over 25 `/api/search` requests, including TLS. | Re-read `/api/admin/latency` after 2026-12-05 06:42Z and report only the rolled window. |
| Python coverage floor | Done: measured 76.3% on Python 3.11 and the required job now fails below 74% for `scraper`, `track_1g`, `track_permits` and `sync_timelines`. | — |

## Known gaps without an owner yet

| Item | Detail |
| --- | --- |
| Five office pages are unknown to Google | New Delhi, Beijing, Abu Dhabi, Abuja and Ankara return 200 and are listed in `sitemap-offices.xml`, but URL Inspection reports "URL is unknown to Google". Only the homepage and Dublin are indexed. The homepage has linked all five since #79, so the internal-link work is done and what remains is Google's crawl. Recorded in `docs/search-console.md`. |
| Stamp 1G (issue #5) | 4 December was read from the official table in a headed browser and recorded as five manual observations; 1 and 3 December are still reviewed gaps from the ledger and now carry explicit `estimate` rows naming the 30 November / 2 December read they copy, so no day is blank and none is mistaken for a read. The method is written down in `docs/stamp-1g-method.md`. The origin returns HTTP 403 to every automated client, so the daily job cannot read it by itself. |
| Archive capture of `irishimmigration.ie` | Save Page Now is authenticated in CI, but the archive is blocked by the same challenge: run 47185468466 recorded `error:no-request` with `HTTP status=403`. Authenticated SPN is therefore a real path for other sources, not a fix for this origin. |
| `xlsx` dependency advisories | GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9 remain in `npm audit` with no fix; Dependabot, CodeQL and Actions pinning were named in the plan but are not in place. |

## Known, deliberately unchanged

- `/api/health` probes now write `api_metrics` rows, so a table-wide sample
  count includes health checks. Search p95 is unaffected.
- `handleScraperHealth` calls `daysSince()` twice for the same office. No
  behaviour change; left alone to keep the diff reviewable.
- `__searchInternals` and `percentile()` are exported for tests and the bench
  only, not for production callers.
