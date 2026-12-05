# URL retention decisions

The 2026-12-05 decision on the large generated URL families. The trigger in the
backlog was a Search Console per-URL export; this account has no GSC
credentials, so Cloudflare RUM path data is the available traffic evidence.

## Evidence

- Window: 2026-11-07 to 2026-12-05 (28 days), `irishvisaupdatetracker.pages.dev`.
- Totals: 5,490 pageviews and 2,410 visits.
- `/reports/new-delhi/2026-11-26` is in the top eight paths with 70 pageviews
  and 10 visits.
- No `/monthly-report/<month>`, `/reports/<office>` or `/decisions/<date>`
  path appears in the top fifteen.

## Decision

**Keep the four families.** Do not bulk-retire the 73 report permalinks, the
monthly archive pages, the six office report indexes or the dated decision
pages. A single report permalink with 70 views is enough to reject a bulk
retirement, and RUM only lists the top fifteen paths, so the rest are unknown
rather than proven unused.

## Revisit

Only after a Search Console export exists:

1. Rank each family by clicks and impressions.
2. If a family has no clicks and no internal links, redirect it to the surviving
   hub with a 301, update the sitemap and add the redirect to the 301 map test.
3. Never remove a page that still receives a click from search or a link from a
   live page.
