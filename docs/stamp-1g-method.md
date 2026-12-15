# Stamp 1G: how the dates are sourced

One file, one job: `data/stamp_1g.json` holds one row per stamp category per run
date, all read from the official ISD page. This is the method those rows follow,
including what happens when the page cannot be read.

Source: <https://www.irishimmigration.ie/processing-times-and-decisions/>
(`ISD_URL` in `track_1g.py`).

## The normal path

`track_1g.yml` runs `python track_1g.py` up to seven times a day. Each run:

1. fetches the live page;
2. falls back to the newest Internet Archive capture when the live fetch fails;
3. archives the raw HTML it parsed under `data/source-artifacts/`;
4. parses every category's submission date and appends one row per category.

A row from this path is a **read**: it has no `carried_forward` flag and it
counts for the lag, the fit and the ETA.

## When the page cannot be read

The origin answers automated clients with a Cloudflare challenge (HTTP 403). The
archive is not an escape hatch for this origin: authenticated Save Page Now also
comes back `error:no-request` with HTTP 403, because the site blocks the
archive's crawler as well. Run 47185468466 recorded that, and it is why the
daily job still reports a blocked day instead of a date.

One thing is written on such a day, and it is not a read:

- **A carried-forward estimate.** The run records that the newest date we
  actually saw was still the newest one, and names the read it copies in the
  same write: `carried_forward: true` and
  `estimate_from: <run date of that read>`. The dashboard shows the label
  ("estimated from 2026-11-30") instead of a bare plateau.

The blocked run also labels any older carried row in the file that has no
`estimate_from`, so an estimate cannot exist without provenance. That guarantee
is part of the run; there is no separate backfill command to remember.

An estimate copies a real `processing_date` from a real read. It never invents a
date, never changes a verified row, never creates a day the pipeline did not
run, and is idempotent. It is deliberately not counted as a read, so a blocked
day still shows as a gap in freshness and in `data/known-gaps.json`.

## When a person reads the page

A headed browser passes the challenge, so a person can read the table and record
it. One command records the whole table, because the published page shows every
category at the same instant:

```bash
python track_1g.py \
  --manual-table "1G=2026-10-02;1, 1H=2026-10-04;2, 2A, 1A=2026-09-30;4=2026-10-13;Other=2026-10-20" \
  --manual-operator "freebuff-agent/local-browser" \
  --manual-note "read from the ISD submission-date table in a headed local browser; the origin returns HTTP 403 to automated clients and archive Save Page Now is blocked" \
  --manual-source-url "https://www.irishimmigration.ie/processing-times-and-decisions/"
```

`--manual-table` is separated by `;` because three category names contain
commas. The rows share one `run_time`, operator, note and source URL.

`--manual-processing-date` with `--manual-category` records a single category in
the same way. Add `--manual-run-date YYYY-MM-DD` only when recording a reviewed
read of an older day, such as an archived capture: the row keeps that run date,
so it fills the missing day instead of creating a row for today. A backdated
entry also requires `--manual-note` describing the evidence. The workflow
exposes the same value as its `run_date` input.

## Row protection

The write paths refuse to damage an existing read:

| Situation | Result |
| --- | --- |
| Manual table, and one category already has a real row that day | Nothing is written; the command exits 2 and names the category. A partial write would leave one day holding two different reads. |
| Manual table over a carried-forward estimate | The estimate is replaced and its `estimate_from` metadata is dropped. |
| Manual date older than the newest verified date for that category | Rejected; a manual read cannot rewind the series. |
| Manual date in the future | Rejected. |
| Manual run date in the past | Accepted only with a note naming the archived page or other evidence for that day. |
| Real automated read over a placeholder | Replaces it and clears `carried_forward`, `estimate_from`, `note` and `source_url`. |
| Automated or carried write over a real or manual row | Skipped. |
| Labelling estimates | Only rows that are already `carried_forward` and have a verified read before them; run automatically on every blocked day. |

A day with no run at all stays missing. The fix for that is a run, not a guess.

## Checks

```bash
python -m pytest test_track_1g.py -q
node tools/lib/dead-man.mjs
node tools/data/reliability.mjs --write
```

`docs/pending-work.md` tracks the days that remain reviewed gaps.
