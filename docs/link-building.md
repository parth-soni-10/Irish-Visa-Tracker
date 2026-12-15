# Earning links without spamming

The site has more crawlable pages than it has external reasons to crawl them.
Sitemaps and IndexNow tell engines what exists; a link tells them someone else
vouches for it. This file is the repeatable, low-volume version of that work.

## 1. Reclaim mentions first (cheapest, highest conversion)

`tools/qa/link-reclamation.mjs` checks pages that already name the project but may
not link it.

Baseline, 25 November 2026: Bing Webmaster Tools reported **no known inbound
links**. Reclamation therefore has nothing to fix yet; the list below stays
empty until a mention is found, and the work in sections 2–4 is what creates
the first mentions worth reclaiming.

28 November 2026 check: `npm run audit:links` still has no candidate URLs and
the baseline remains zero known inbound links. Do not add the editorial targets
below to this file; they do not mention the project yet.

```bash
# 1. Find candidates: search for the exact name, the study title and the host.
#    Add only pages you have opened and seen mention the project.
#    Example searches: "Irish Visa Decision Tracker", "Irish Visa Update Tracker",
#    "irishvisaupdatetracker.pages.dev", "published visa decisions by office"

# 2. Record them in data/link-reclamation.json
#    { "candidates": ["https://example.org/article"] }

npm run audit:links
npm run audit:links -- --out=link-report.json
```

Statuses:

- `linked` — nothing to do.
- `unlinked` — the page names the project without a link. This is the only
  status worth an email, and the email is short: quote the sentence, give the
  exact URL, offer a correction if the figure is wrong.
- `unreachable` — never treat as a missing link; retry later.
- `none` — the candidate list is wrong or the page changed. Remove it.

Candidates are added by hand on purpose. The tool cannot find mentions itself,
and a scraped list of unrelated pages would produce exactly the mass mailing
that damages a project like this.

## 2. Editorial links, one finding at a time

The office pages now carry an analysis section (publication cadence, approval
share across the archived series, largest and smallest file, and what the file
cannot tell you). Lead with one sentence from it:

> New Delhi's cumulative file grew by N decisions between 20 and 23 November,
> while Beijing's only published snapshot is dated 1 November.

Targets, in order of fit:

1. University international offices and student unions with Ireland pages.
2. Immigration solicitors and advisers who already publish processing-time
   guides and need a source for decision volume.
3. Student newspapers and data-journalism classes covering Irish study visas.
4. Migration researchers who need a citable record of published decision files.

Rules that keep it honest:

- One email per recipient, and only where the page already covers Irish visas
  or immigration data.
- Never describe the tracker as official, and never offer a prediction for an
  individual application.
- Offer the badge (`/embed`) or a chart, not a "please link to us" request.
- If a page already links the site, do not ask again.

## 2a. Verified targets, 25 November 2026

## 2b. Lead with the data study

The best link asset is `/data-study`, not the homepage. It carries the six
office approval shares, publication volume, New Delhi file growth, the method
note and CSV downloads. Use it when a page already covers approval rates,
refusals or office comparisons; use a monthly finding when the page is about
one month's volume.

The ready-to-send data-study pitch and the channel rules are in
[`docs/outreach/2026-11.md`](outreach/2026-11.md#link-magnet-approval-rates-by-office).
Start with communities where the project already participates, then university
international offices and consultants whose pages already publish visa
guidance. Ask a subreddit or Telegram admin before posting; do not cross-post.
Five relevant links is the target, and a nofollow community link still counts
as a discovery signal, not as authority.

Each page below was opened and seen to cover Irish visa decisions, processing
queues or international-student visa refusals. None had been contacted on that
date, and Bing knew of no inbound link from any of them. One email each, with
the finding that fits that page; do not reuse one paragraph across the list.

| Target | Page | Why it fits | Status |
| --- | --- | --- | --- |
| College Tribune | https://www.collegetribune.ie/irish-universities-to-lose-millions-from-student-visa-rejections/ | FOI piece on 2026 refusals at Galway, TU Dublin and MTU; office-level refusal share is the missing denominator | Draft prepared 28 Nov; not sent |
| RTÉ | https://www.rte.ie/news/education/2026/1115/1599304-international-students-visa-refusals/ | €8m loss story on the same refusal rise; per-office decision volume shows where it concentrates | Draft prepared 28 Nov; not sent |
| ICOS | https://www.internationalstudents.ie/ | Advice and policy body for international students; publishes on visa refusals and refunds | Draft prepared 28 Nov; not sent |
| IUA | https://www.iua.ie/for-students/international-students/ | Student-facing visa guidance with no decision-volume data | Draft prepared 28 Nov; not sent |
| Stampwise | https://stampwise.ie/processing-times/visas | Publishes ISD queue positions by visa type; the tracker holds the decision side of the same queues | Draft prepared 28 Nov; not sent |
| The Mentors Circle | https://thementorscircle.com/blogs/post/ireland-student-visa-processing-time-real-data-2026 | Runs its own analysis of the New Delhi decision files; a peer, so ask for a methodology cross-reference, never a citation request | Draft prepared 28 Nov; not sent |

Two sites publish the same decision lists as a product —
`citizenshipcalculator.com/visa-decisions` and `snifox.com/trends-report`. They
are competitors, not prospects. Do not send them outreach.

The six target-specific drafts are in
[`docs/outreach/2026-11.md`](outreach/2026-11.md). Each one leads with a
different published finding and an ask that fits that page. Recheck the page and
the current figure before sending; a draft is not a contact.

Official sources (`irishimmigration.ie`, `ireland.ie`) are the record the tracker
cites. They do not link out to independent trackers, so they are never targets.

## 3. Monthly story package

`/monthly-report` carries a package for the current month: a headline finding, a
publication-ready paragraph, the method note, the pitch text and the CSV links.
One pitch per month to a small list is enough; sending the same package weekly
turns a data source into noise.

The package is rebuilt from the latest official files, so quote it from the page
rather than from an old email. The monthly permalink
(`/monthly-report/YYYY-MM`) is the stable URL once the month closes.

Generate the monthly editorial packet with:

```bash
npm run outreach:packet
```

It writes `docs/outreach/YYYY-MM.md` from the same figures as the public report,
includes the six target drafts and the student offer, and leaves every status as
`draft`. It sends nothing.

## 4. Partner with a class or student newsroom

The public offer now sits at
[`/press#student-newsrooms`](https://irishvisaupdatetracker.pages.dev/press#student-newsrooms):
the dataset, method note, named contact and the request for a source citation
rather than copy approval. One class or student newsroom per month. A published
student analysis is a relevant link and a third-party description of the data in
one step.

## 5. What not to do

- No paid links, link networks or reciprocal-link schemes.
- No comment spam, forum drop-links or unsolicited bulk email.
- No "SEO guest post" offers that require a keyword-stuffed article.
- No claim that a link was earned until it is live and checked.

## Measure

Track only what the tools can see:

- `npm run audit:discovery` — sitemap families, report permalinks, date pages.
- Search Console / Bing — per-family indexed counts (the split sitemaps make
  this readable).
- `npm run audit:links` — linked vs unlinked mentions over time.

Referral traffic and brand-search volume are the outcomes; a link count is not.
