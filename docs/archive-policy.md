# Raw source archive policy

The raw PDF/ODS/HTML bytes are committed under `data/source-artifacts/` because
they are the evidence behind every published row. The archive is deliberately
not in R2 or D1: a clone of the repository is the complete audit trail, and the
replay job can run from a checkout without provider credentials.

## Current decision

**Keep the archive in Git, with hard caps, rather than introduce Git LFS or
rewrite history now.** The existing history is already in Git; moving new files
to LFS would not remove those bytes and would add a client dependency to every
clone and CI job. The archive is currently small because it is capped at 30
artifacts per office and 25 MiB per file.

This decision is reviewed when any of these is true:

- the archive exceeds **250 MiB**;
- one office reaches 30 artifacts and a new artifact would prune a report that
  is still the latest published report for an older month;
- a single source file exceeds 25 MiB;
- a clone or CI checkout takes materially longer because of the archive.

At that point the next step is **GitHub Releases for cold artifacts plus a
small index in Git**, not an in-place history rewrite. LFS remains an option
only if the project is willing to make LFS a required developer dependency.

## Caps and checks

- Retention is **30 artifacts per office**, newest by `first_seen_at`
  (`DEFAULT_RETENTION` in `tools/qa/source-artifacts.mjs`).
- A single artifact is limited to **25 MiB** by the Pages/file policy.
- `node tools/qa/archive-maintenance.mjs --restore` verifies every indexed file's
  size and SHA-256, reports orphan files, enforces the retention cap, and
  copies the latest artifact per office to a temporary directory for a restore
  test. It does not write unless `--apply` is passed.
- `.github/workflows/source-health.yml` runs the checksum/retention/restore
  check monthly (the `scrub` job). A corrupted artifact, a missing file, or an
  unrestorable latest artifact fails the job.
- The same workflow replays every retained artifact weekly (the `replay` job)
  and records `parser_version`, `replay_checksum` and `replay_status` in
  `data/source-artifacts/index.json`.

## Pruning and correction

Pruning never deletes the latest report for an office. A legitimate correction
keeps the previous artifact; `tools/qa/reconcile-source.mjs` writes an audit
record in `data/reconciliations/` and updates the ingest baseline only after a
named approver accepts the replay diff. Do not delete an artifact to bypass a
rejection: use the reconciliation path, so the correction has a reason,
artifact hash and approver.

## Restore

```bash
node tools/qa/archive-maintenance.mjs --restore
node tools/qa/replay-source.mjs --office abuja --sha <sha256>
node tools/qa/replay-archive.mjs --office abuja
```

A restore is successful only when the copied bytes hash to the indexed SHA-256
and replay with the current parser. A file that exists but cannot be replayed
is still an archive failure.
