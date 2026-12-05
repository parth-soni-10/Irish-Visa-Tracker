# Community data moderation

The tracker publishes aggregate community wait times and keeps free-text
submissions private. This is how both are moderated.

## Aggregate wait times

- A group is published only when it has at least **10** submissions.
- Individual dates, notes and identifiers are never published.
- A submission with impossible dates (applied after decided, in the future, or
  before 2020) is dropped at ingest.
- A spam or duplicate wave is removed from the aggregate; the correction is
  noted in the public ledger when it changes a published number.

## Free-text submissions

- Read privately by the maintainer; never published verbatim without
  permission.
- Deleted seven days after arrival unless a correction is still being handled.
- A request to remove a message is honoured without asking why.
- Abuse, threats or personal data are removed and not forwarded.

## Source outages and gaps

- A missing official report is shown as a gap or overdue state, never as zero
  and never backfilled.
- A blocked source (for example a Cloudflare challenge) is recorded with its
  reason; the archive or the previous snapshot is used only when it is labelled.

## Escalation

A privacy, takedown or legal request goes to the maintainer before any public
reply, and is recorded in the `incident` issue only in anonymised form.
