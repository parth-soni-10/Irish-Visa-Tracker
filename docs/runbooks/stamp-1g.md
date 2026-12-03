# Stamp 1G stream runbook

Data: `data/stamp_1g.json`. Workflow: `.github/workflows/track_1g.yml`.
The stream contract is in `data/stream-freshness.json`.

## Check

```bash
node tools/reliability.mjs --summary
node tools/dead-man.mjs
```

A row marked `carried_forward` is not a successful source read. The dead-man
requires a verified row for every completed UTC day; a carried row must
never satisfy the check. The Cloudflare monitor also probes `/data/stamp_1g.json` directly.

When the final attempt is blocked upstream (Cloudflare challenge, unusable
archive copy or unavailable Save Page Now) the tracker exits 0 and records the
attempt as `skipped` with its reason, so a red run means real breakage. The
monitor alerts as soon as one completed UTC day has no verified observation.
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
node tools/record-attempt.mjs --stream stamp-1g --outcome success
node tools/reliability.mjs --write
```

If the source is blocked, leave the last verified date in place and let the
stream record the skipped attempt (`ingest-attempts.json` carries the reason);
do not run the success recorder and do not fabricate a run date. The public
freshness warning must name the source problem, not just the age. A carried
day remains an unresolved gap until the official source is read.
