# Privacy impact assessment: community submissions

This is a working assessment for the community wait-time and timeline
submissions. It is not a legal opinion.

## What is collected

- Community wait-time form: office, visa type, applied date, decided date,
  outcome, and the derived days waited.
- Optional text forms: a name, optional email and a free-text message.
- No passport number, application number, PPS number or document upload is
  requested by the community forms.

## Why

To show privacy-safe aggregate wait times and to answer corrections and
feedback. The aggregate is published only above a minimum sample (`MIN_SAMPLE`
= 10) so one person's dates cannot be identified by subtraction.

## Where it is stored

- Wait-time rows: the D1 `wait_times` table, read live by `/api/wait-times`.
- Text forms: the D1 `submissions` table, read privately by the maintainer.
- No third-party analytics receives the text; conversion events carry only a
  fixed vocabulary, a device class and a random in-memory session key.

## Retention

- Text submissions and feedback: deleted seven days after arrival.
- Rate-limit counters: pruned after the configured short window.
- Conversion events: pruned by the retention workflow.
- Wait-time rows: kept as the aggregate history unless a removal is requested.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Small group re-identification | minimum sample, no individual rows |
| Spam or abuse | honeypot, per-IP budget, content heuristic |
| Accidental personal data in free text | form copy says not to send documents; rows are private and short-lived |
| Email exposure | optional, never published, deleted with the row |
| A request to remove a row | same contact form, reviewed before the next data deploy |

## Open items

- A legal review of the disclaimer and the retention wording (tracked
  separately).
- A per-jurisdiction review if the audience expands beyond the current offices.
