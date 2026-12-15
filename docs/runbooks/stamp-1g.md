# Stamp 1G stream runbook

Data: `data/stamp_1g.json`. Workflow: `.github/workflows/track_1g.yml`.
The stream contract is in `data/stream-freshness.json`.

## Check

```bash
node tools/data/reliability.mjs --summary
node tools/ops/monitor.mjs   # live production check; needs network access
```

A row marked `carried_forward` is not a successful source read. The dead-man
requires a verified row within ISD's weekly update cadence; a carried row must
never satisfy the check. The GitHub Consolidated Monitor also probes
`/data/stamp_1g.json` directly.

ISD updates the renewal table weekly, normally on Monday. Carried-forward rows
between updates are expected and do not fail the monitor. The stream is stale
only when the newest verified read is older than seven days plus one day of
slack.

When an attempt is blocked upstream (Cloudflare challenge, unusable archive
copy or unavailable Save Page Now) and writes only carried rows, the tracker
exits 0 and records the attempt as `skipped` with its reason, even before the
final 18:10 attempt. That keeps the ledger from claiming a successful read. A
red run means real breakage; the monitor alerts when a weekly update has been
missed.
Red is reserved for real breakage such as a parser failure, a write error or a network exception.

## Recovery

```bash
python track_1g.py
git diff -- data/stamp_1g.json
```

Dispatch the workflow if you want its retry ladder instead:

```bash
gh workflow run track_1g.yml --ref main
```

Only after `track_1g.py` records a verified observation (not `carried_forward`):

```bash
node tools/data/record-attempt.mjs --stream stamp-1g --outcome success
node tools/data/reliability.mjs --write
```

If the source is blocked, leave the last verified date in place and let the
stream record the skipped attempt (`ingest-attempts.json` carries the reason);
do not run the success recorder and do not fabricate a run date. The public
freshness warning must name the source problem, not just the age. A carried
day remains an unresolved gap until the official source is read.
