# Beijing runbook

Source: <https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/> (weekly PDF, cumulative).
Schedule: Monday; see `data/embassy-config.json`.

## Check

```bash
node tools/data/scrape-embassies.mjs --office beijing
node tools/qa/replay-archive.mjs --office beijing
```

A file whose period is older than the published snapshot is not a new report;
the manifest should say `no new report`, not overwrite newer rows. If the
manifest claims a report date that the file does not contain, use the replay
diff before doing anything else.

## Freshness incident

Check `data/freshness.json` for `observation_lag`; a long lag is normal for this
office. A stale stream with no attempt is a workflow problem; a successful
attempt with the same report date is a source-cadence gap.

## Recovery

```bash
node tools/qa/source-canary.mjs --office beijing
node tools/data/scrape-embassies.mjs --office beijing
npm run rebuild:pages
```
