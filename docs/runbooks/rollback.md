# Rollback runbook

## When to roll back

Roll back when a deploy breaks a canonical page, the search endpoint, or the
official-file feeds, and a forward fix is not ready within the incident window.
A data problem alone is not a deploy rollback: use the D1 bookmark or the
correction ledger instead.

The deploy job now ends with `node tools/build/deploy-canary.mjs`, which checks the
served build marker, a page, the search advert, the manifest and one hashed
asset the page references. A red canary (for example a 404 on the script bundle)
means the uploaded tree is incomplete, so roll back rather than debug it live.

## 1. Confirm the last good deployment

```bash
npx wrangler pages deployment list --project-name=irishvisaupdatetracker
```

The newest deployment with a green smoke run is the target. Record its
deployment id and commit in the incident issue.

## 2. Roll back the Pages deployment

Use the Cloudflare dashboard (Pages → the project → Deployments → Rollback) or
the API:

```bash
curl -X POST \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/irishvisaupdatetracker/deployments/$DEPLOYMENT_ID/rollback" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
```

Do not push an empty commit as a rollback: it creates a new build and does not
restore the previous asset tree.

## 3. Data recovery, only if the data changed

- Read-only check: `node tools/qa/d1-restore-drill.mjs --counts` and
  `node tools/qa/d1-restore-drill.mjs --schema`.
- Do not create a scratch D1 database or import an export into one.
- Never restore production in place without a maintenance window and a
  recorded previous bookmark. The read-only checks and the token permissions
  are in `docs/runbooks/d1-restore.md` and `docs/database.md`.

## 4. Verify

```bash
SMOKE_BASE_URL=https://irishvisaupdatetracker.pages.dev node tools/qa/smoke-deploy.mjs
node tools/search/search-probe.mjs
node tools/qa/check-route-404.mjs
```

## 5. Record

Open or update an `incident` issue with: the failing deploy, the rollback
deployment, the data bookmark (if used), the smoke output, and the follow-up
fix. Keep the issue open until the fix is deployed and the monitor is green.

## Recovery time target

- Detect: on the failed deploy smoke, or by the next six-hour monitor run.
- Decide to roll back: within 15 minutes of confirmation.
- Roll back and verify: within 20 minutes of the decision.
- Record the incident and the follow-up: within 24 hours.

