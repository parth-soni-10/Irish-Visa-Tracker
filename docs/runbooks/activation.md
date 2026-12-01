# Safety-net activation runbook

The monitoring Worker is configured but not deployed. The code is not
protection until the Worker is deployed, its secrets exist, the contract
baseline is accepted and one real ingest succeeds. This runbook is deliberately
explicit about the production step.

## 1. Preflight (safe, local)

```bash
node tools/activation-preflight.mjs
node tools/verify-data-invariants.mjs
node --test tests/*.test.mjs
```

Resolve every `block`. A missing secret can only be verified in Cloudflare or
GitHub; this shell never prints a secret value.

## 2. Fix the Worker plan and schedule

`monitoring/wrangler.toml` currently has five cron triggers, within Workers
Free's five-trigger limit, so no dispatch slot needs to be dropped. `logpush =
true` still requires Workers Paid. Do not deploy a config that silently loses a
dispatch slot.

## 3. Deploy only with authorization

This repository's policy is no deploy without explicit user authorization.
When authorized, the commands are:

```bash
npx wrangler deploy --config monitoring/wrangler.toml
npx wrangler secret put GITHUB_DISPATCH_TOKEN --config monitoring/wrangler.toml
npx wrangler secret put ALERT_WEBHOOK_URL --config monitoring/wrangler.toml
npx wrangler secret put ALERTS_CRON_SECRET --config monitoring/wrangler.toml
npx wrangler secret put MONITOR_READ_SECRET --config monitoring/wrangler.toml
```

The D1 binding is in the config; deploy creates/attaches the heartbeat table on
the first invocation.

## 4. Prove the chain

1. Wait for `/heartbeats` to show an `invocation` row, then a `dispatch` row.
2. Confirm GitHub accepted the dispatch and the workflow run appears.
3. Confirm the raw artifact appears in `data/source-artifacts/index.json`.
4. Run `node tools/source-contract-probe.mjs` and confirm the accepted baseline.
5. Run `node tools/verify-data-invariants.mjs --require-official`.
6. Capture `GET /heartbeats` into `data/dispatch-heartbeat.json`.
7. Check the public `data/stream-freshness.json` and status page.

Only after all seven is the safety net active. A saved URL or a successful
deploy alone is not proof.
