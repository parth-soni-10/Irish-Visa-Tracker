# Outreach plan: universities, solicitors and communities

The goal is a handful of durable references, not a mailing list. Every target
is opened and read before a message is sent, and the message quotes one finding
that the page does not already have. `data/outreach-targets.json` is the record;
`tools/ops/outreach-packet.mjs` drafts a packet from the current monthly report.

## Cadence

| Track | Target | Cadence | What to send |
| --- | --- | --- | --- |
| University international offices | UCD, Trinity, UL, IUA, ICOS | one per month | a short note on the office-level decision and refusal shares behind the visa guidance, plus the monthly report link |
| Immigration solicitors | Law Society directory, Immigrant Council | one per quarter | a methodology note and the correction route; no link request |
| Diaspora and applicant communities | forums and community sites already covering Irish visas | one per month | one specific finding (for example the New Delhi refusal share) with the file date, not a general promotion |

## Rules

- Open the page first. If it no longer covers the topic, record `stale` and do
  not send.
- Never reuse one finding across two targets in the same month; the packet
  assigns a distinct finding per target.
- A draft is not a sent email. Update `status` and `checkedOn` after sending.
- No scraped lists, no bulk mail, no follow-up sequence. One message, then move
  on.
- Do not include an applicant number, name, email or case detail. The public
  files carry none, and the outreach message should not either.
- A solicitor or university can explain a decision; the tracker cannot. Say so
  plainly.

## After a reply

A correction or a useful question goes into `docs/faq-intake.md` (see the FAQ
intake tool). A link is recorded in `data/link-reclamation.json` only after the
page is live and the link resolves.

## Review

The packet is generated monthly with:

```bash
node tools/ops/outreach-packet.mjs --write
```

Review the six original targets each quarter for a changed page or a changed
figure. Remove a target that never replied after two attempts rather than
keeping a dead list.
