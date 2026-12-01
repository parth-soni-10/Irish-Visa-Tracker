# Source contract runbook

The daily probe compares every office page/file with an accepted baseline. It
is an early warning, not a data source.

```bash
node tools/source-contract-probe.mjs
node tools/source-contract-probe.mjs --accept   # after review
```

`CONTRACT_REVIEWER` and `CONTRACT_REVIEW_REASON` are required for `--accept`; the
baseline records both, plus `contract_version`, hashes, bytes and row counts.
The run writes `data/source-contract-status.json` even when it fails, because a
failed probe must leave evidence.

## Reading the result

- `contract_violation`: a structural change or a missing accepted baseline.
  Create/append the `source-contract` GitHub issue, inspect the official page,
  and only then accept.
- `content_changes`: a harmless content drift (a count or date moved while the
  shape stayed valid). The probe logs it but does not fail the job.
- `unaccepted_baseline`: the probe has no hash/rows to compare. This is blind,
  not healthy.

## Recovery

```bash
node tools/source-contract-probe.mjs
CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" \
  node tools/source-contract-probe.mjs --accept
node tools/reliability.mjs --write
```

A contract change does not publish rows. Run the affected office scrape after
the contract is accepted, then the invariant gate.
