# Source contract runbook

The daily probe compares every office page/file with an accepted baseline. It
is an early warning, not a data source.

```bash
node tools/qa/source-contract-probe.mjs
node tools/qa/source-contract-probe.mjs --accept   # after review
node tools/qa/source-contract-probe.mjs --accept --office beijing  # one office only
```

`CONTRACT_REVIEWER` and `CONTRACT_REVIEW_REASON` are required for `--accept`; the
baseline records both, plus `contract_version`, hashes, bytes and row counts.
A reviewed `--accept` may clear a file-type or MIME-type transition, but the
row, marker and report-date checks still apply. An office can list
`acceptedExtensions` in `embassy-config.json` when its official page alternates
between equivalent formats the same parser reads (New Delhi `.ods` and `.xlsx`);
that transition is recorded as a content change and does not fail the probe. A blocked office and an office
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

## Publishing a recorded violation

A recorded violation must be able to land, so the suite accepts it as a record
rather than requiring a green probe. `source-health.yml` writes the status file
even when the probe fails and publishes it through the protected data PR; the tests
then enforce coherence (tools/qa/source-contract-status.mjs):

- `success` carries no `violations`, no `baseline_missing`, and an accepted baseline.
- `contract_violation` must name at least one violation. `baseline_accepted` must
  agree with `baseline_missing`, so a missing baseline is published as a violation,
  never as a success.

Publishing is not a pass. tools/data/reliability.mjs reads this file as the source-contract
stream meta and reports the stream as `failed` while the outcome is
`contract_violation`, so the tracker never looks healthy with a violation on record.
Review the official source, then accept it; `--accept` writes `success` and clears
the failure.

## Recovery

```bash
node tools/qa/source-contract-probe.mjs
CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" \
  node tools/qa/source-contract-probe.mjs --accept
node tools/data/reliability.mjs --write
```

A contract change does not publish rows. Run the affected office scrape after
the contract is accepted, then the invariant gate. If an office is blocked,
wait until its page is readable before reviewing that office; accepting other
changes meanwhile preserves its last accepted entry.

## When a scrape changes the file type

An office can start publishing a different official file - an ODS list replaced
by a PDF, or the reverse. The scraper picks its parser from the file type, so it
will not parse one that the accepted contract does not cover: it keeps that
office's last accepted snapshot, records the transition on the office, and the
run stays red for review. The other offices still publish, so one office's
transition no longer holds the day's data in an unmergeable PR.

That is the review gate working, not a data bug, and no office file needs
editing. Review the new official file, then accept it:

```bash
CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" \
  node tools/qa/source-contract-probe.mjs --accept --office <slug>
```

The next scrape ingests the new type and the manifest catches up. Until that
scrape runs the manifest keeps serving the last accepted file, and
`tests/source-contract-all-offices.test.mjs` allows exactly that: a contract
reviewed after that office's last fetch is a queue. A manifest that leads the
accepted contract - a file type already served without review - still fails.
