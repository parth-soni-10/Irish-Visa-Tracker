# Abuja runbook

Source: <https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/> (weekly PDF).
Schedule: Sunday; see `data/embassy-config.json`.

## Check

```bash
node tools/scrape-embassies.mjs --office abuja
node tools/replay-archive.mjs --office abuja
```

Abuja has had long publication gaps. A source that is reachable but has no new
report is `no_new_report`, not `source_unavailable`; the public page should say
the report is overdue rather than imply a failed fetch. An official correction
that removes rows uses the audited reconciliation path.

## Recovery

```bash
node tools/source-canary.mjs --office abuja
node tools/reconcile-source.mjs --office abuja --sha <sha> --reason "official correction" --approver "name"
node tools/verify-data-invariants.mjs
npm run rebuild:pages
```
