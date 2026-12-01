# Stamp 1G stream runbook

Data: `data/stamp_1g.json`. Workflow: `.github/workflows/track_1g.yml`.
The stream contract is in `data/stream-freshness.json`.

## Check

```bash
node tools/reliability.mjs --summary
node tools/dead-man.mjs
```

A row marked `carried_forward` is not a successful source read. The dead-man
requires two consecutive verified days; a carried row must never satisfy the
check. The Cloudflare monitor also probes `/data/stamp_1g.json` directly.

## Recovery

```bash
node tools/track-1g.mjs
node tools/record-attempt.mjs --stream stamp-1g --outcome success
node tools/reliability.mjs --write
```

If the source is blocked, leave the last verified date in place and let the
stream show `source_unavailable`; do not fabricate a run date. The public
freshness warning must name the source problem, not just the age.
