# Legal review packet

**Status: prepared, not reviewed.** This packet gathers the current wording and
the specific questions for a solicitor. It is not a legal opinion and does not
claim that a review has happened.

## What the site says now

- `/about`, `/terms`, `/privacy` and every guide carry the line that the tracker
  is independent and unofficial, is not affiliated with the Embassy of Ireland,
  ISD, DETE or VFS Global, and is not immigration advice.
- `/approved-or-refused` explains that a refusal is a decision on one
  application, that appeal rights depend on the visa type and the decision, and
  that short-stay appeal rights changed on 1 June 2026.
- `/data` states that the underlying decisions remain the offices' publications
  and that the tracker's compilation may be reused with attribution.
- `/contact` explains the correction route. The correction ledger is public.
- `/privacy` describes the device-only watchlist and the anonymous community
  submissions. `docs/privacy-impact.md` is the working assessment.

## Questions for the reviewer

1. **Accuracy and attribution.** The tracker republishes rows from official
   files and labels tracker observations separately. Is the current disclaimer
   sufficient for a row that is later corrected by the office, or is a
   per-row correction notice required?
2. **Refusal guidance.** Are the appeal and review statements (including the
   1 June 2026 short-stay change) framed safely, or do they read as legal
   advice? What wording would make the "check your letter and the office"
   caveat unambiguous?
3. **Community submissions.** `docs/privacy-impact.md` treats wait-time dates
   as anonymous and keeps free-text messages private for seven days. Is that a
   valid basis, and is the seven-day retention appropriate?
4. **Analytics.** The site uses Cloudflare Web Analytics and a privacy-light
   conversion event with a fixed vocabulary, no cookie and an in-memory session
   key. Does this need a consent banner in Ireland/the EU?
5. **User-provided wait times.** A community wait time on `/wait-times` is an anecdote,
   not a statistical sample, and is labelled as such. What moderation or takedown
   wording should accompany it?
6. **Third-party links.** The site links to official offices, VFS Global and the
   Ombudsman. Is the current "external link" disclaimer sufficient?
7. **Liability.** Is the current limitation wording in `/terms` adequate for a
   free, unofficial information service, and does it need a jurisdiction clause?
8. **Takedown.** `docs/moderation.md` promises removal on request without
   asking why. Does that conflict with any record-keeping duty?

## Evidence to send with the review

- `docs/privacy-impact.md` (data map, retention, risks).
- `docs/moderation.md` (moderation and takedown).
- `docs/retention.md` and `docs/archive-policy.md` (what is kept and for how
  long).
- `docs/data-citation.md` (licence and attribution).
- `docs/outreach-plan.md` (no bulk mail or scraped lists).
- The current `/privacy`, `/terms`, `/about` and `/approved-or-refused` pages.

## After the review

Record the reviewer, date, scope and any required wording change here. Do not
mark the item complete until that record exists. A change to the disclaimers
gets a new `contentDates` entry and a sitemap lastmod.
