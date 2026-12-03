# Safety-net activation runbook

The safety net is the GitHub Actions set plus an accepted contract baseline:
`monitor.yml` probes readiness, freshness, stream contracts and Stamp 1G every
six hours and also runs the funnel, latency and coverage checks, `alerts.yml`
runs hourly, and `scrape.yml` keeps the retention purge. There is no monitoring
Worker to deploy, so nothing here touches the Cloudflare account. Code alone is not protection until the contract baseline
is accepted and one real ingest succeeds.

## 1. Preflight (safe, local)

```bash
node tools/activation-preflight.mjs
node tools/verify-data-invariants.mjs
node --test tests/*.test.mjs
```

Resolve every `block`. A missing secret can only be verified in Cloudflare or
GitHub; this shell never prints a secret value.

## 2. Configure the GitHub secrets

No deploy step exists. The workflows need these repository secrets
(Settings → Secrets and variables → Actions):

```text
ALERT_WEBHOOK_URL      shared alert destination (optional)
ADMIN_DASHBOARD_TOKEN  admin token for the funnel and latency checks (required)
SCRAPER_CRON_SECRET    same value as the Pages secret; retention and alerts
IA_ACCESS_KEY          Save Page Now fallback for the final 1G attempt
IA_SECRET_KEY          Save Page Now fallback for the final 1G attempt
```

A missing secret must be verified in GitHub, never in this shell; nothing
here prints a secret value.

## 3. Prove the chain

1. Confirm the workflow run appears in the Actions tab and succeeds.
2. Confirm the raw artifact appears in `data/source-artifacts/index.json`.
3. Run `node tools/source-contract-probe.mjs` and confirm the accepted baseline.
4. Run `node tools/verify-data-invariants.mjs --require-official`.
5. Check the public `data/stream-freshness.json` and status page.
6. Run `node tools/monitor.mjs` and confirm it passes.

Only after all six is the safety net active. A saved URL or a successful
run alone is not proof.