# Known issues and limitations

These are deliberate limits, not a bug list. A specific correction belongs on
the [contact form](https://irishvisaupdatetracker.pages.dev/contact).

## Measurement

- **Cross-region API latency is sampled, not continuous.** `/api/search`
  returns the serving colo in `CF-Ray`; `node tools/latency-probe.mjs --samples
  60 --write` records p50/p95/p99 per observed colo. A single runner only sees
  the colo nearest to it, so a true regional comparison needs the probe run
  from more than one network. The weekly field gate covers page vitals, not the
  POST search path.

## Source availability

- **Dublin** publishes an HTML page. It is sometimes behind a Cloudflare
  challenge; the tracker then uses the newest usable archive capture or keeps
  the previous snapshot and says the source was unavailable.
- **Abu Dhabi, Abuja and Ankara** publish weekly PDFs. A due report can be late
  by a day or more; the status page marks it overdue rather than inventing one.
- **Beijing** publishes irregular snapshots. A repeated snapshot is not a new
  file.
- **New Delhi** publishes a cumulative file on weekdays. A row can be observed
  by the tracker before the next official file contains it; the result card
  labels that as a tracker observation.

## Data content

- The files do not contain visa category, nationality, refusal reason or
  applicant demographics. Anything about those would be unsupported.
- A number absent from the published list is **not** a refusal. It may be
  unpublished, handled by another office, or affected by a file gap or OCR
  error.
- Ankara rows are OCR-extracted from a scanned PDF; the tracker compares them
  with the report dates but OCR can still misread a number.
- Community timelines are self-selected and are shown only above a minimum
  sample. They are anecdotes, not a representative sample.

## Search and alerts

- Search covers the report windows listed on the page; a very recent decision
  may not appear yet.
- Telegram alerts need one office and a linked bot. Browser notifications are
  per device and need notification permission.
- A watch is stored in this browser unless it is linked to Telegram.

## Support

- Data corrections: acknowledged within three working days, resolved or
  explained within ten.
- Accessibility or security reports: acknowledged within two working days.
- There is no phone support and no individual immigration advice.
