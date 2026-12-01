# Community timelines stream runbook

Data: `data/community_timelines.json` and `data/community_timelines_meta.json`.
Workflow: `.github/workflows/timelines.yml`.

## Check

```bash
node tools/reliability.mjs --summary
```

The stream is `stale` when its last successful sync is older than its cadence.
A submission-only change is not necessarily a sync success; use the workflow
outcome and the meta file. An empty queue is a valid successful sync, not a
missing data file.

## Recovery

Run the workflow manually. If the upstream queue is unavailable, record
`source_unavailable` with the reason and leave the last snapshot untouched.
Do not publish a partial sync as if it were complete.

```bash
node tools/record-attempt.mjs --stream community-timelines --outcome success
node tools/reliability.mjs --write
```
