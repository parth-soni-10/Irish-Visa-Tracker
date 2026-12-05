# Source contract runbook

The daily probe compares every office page/file with an accepted baseline. It
is an early warning, not a data source.

```bash
node tools/source-contract-probe.mjs
node tools/source-contract-probe.mjs --accept   # after review
node tools/source-contract-probe.mjs --accept --office beijing  # one office only
```

`CONTRACT_REVIEWER` and `CONTRACT_REVIEW_REASON` are required for `--accept`; the
baseline records both, plus `contract_version`, hashes, bytes and row counts.
A reviewed `--accept` may clear a file-type or MIME-type transition, but the
row, marker and report-date checks still apply. A blocked office and an office
that needs OCR are carried forward from the previous baseline rather than
recorded with missing data. `--office <slug>` limits the rewritten entries to
that office; all others carry their previous reviewed entries forward. The run
writes `data/source-contract-status.json` even when it fails, because a failed
probe must leave evidence.

## Reading the result

- `contract_violation`: a structural change or a missing accepted baseline.
  Create/append the `source-contract` GitHub issue, inspect the official page,
  and only then accept.
- `content_changes`: a harmless content drift (a count or date moved while the
  shape stayed valid). The probe logs it but does not fail the job.
- `blocked`: an upstream office page/file (or its archive copy) returned
  403/404/429/503. This is an availability warning, not a contract violation;
  the probe stays green and writes the blocked office into the status file.
  `--accept` carries that office's previous baseline entry forward, so a
  temporary block cannot erase it.
- `source_fallbacks`: offices that answered with a page or archive note instead
  of a fresh file (for example a Dublin archive capture). This is diagnostic
  evidence in the status file; it does not change the outcome.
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
the contract is accepted, then the invariant gate. If an office is blocked,
wait until its page is readable before reviewing that office; accepting other
changes meanwhile preserves its last accepted entry.

## When a scrape changes the file type

An office can start publishing a different official file - an ODS list replaced
by a PDF, or the reverse. The scrape commits the new observation, but
`data/source-contracts.json` still describes the accepted old shape, so
`tests/source-contract-all-offices.test.mjs` fails because the served
`source_file` and the accepted `file_extension` disagree.

That is the review gate working, not a data bug, and it stays red until a human
accepts the change. The daily probe records the transition and opens an issue but
never accepts it on its own. The scrape's `Check the accepted source contracts`
step fails with that explanation before the full suite runs.

Review the new official file, then:

```bash
CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" \
  node tools/source-contract-probe.mjs --accept --office <slug>
```

The observation is still published: the publish step runs on `always()`, so a
contract transition does not throw away the day's data.
