# Abu Dhabi runbook

Source: <https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/> (weekly PDF).
Schedule: Friday; see `data/embassy-config.json`.

## Check

```bash
node tools/data/scrape-embassies.mjs --office abu-dhabi
node tools/qa/replay-archive.mjs --office abu-dhabi
```

The newest upload can be labelled with a later period than the file contains.
The manifest records the observed content date and the gap; do not relabel it to
match the page. A monotonic rejection is a review candidate, not a reason to
edit the file.

## Recovery

```bash
node tools/qa/source-canary.mjs --office abu-dhabi
node tools/qa/reconcile-source.mjs --office abu-dhabi --sha <sha> --reason "official correction" --approver "name"
npm run rebuild:pages
```
