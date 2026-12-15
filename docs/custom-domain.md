# Custom domain decision and cutover

**Status: decided 5 December 2026 — stay on `pages.dev` until 28 November 2027.**
The site continues to serve from `https://irishvisaupdatetracker.pages.dev`. The
code side of a cutover remains ready, but no domain is bought and no origin
changes. The decision is reviewed on 28 May 2027 and again on 28 November 2027.

## Decision (5 December 2026)

**Stay on `pages.dev` for now.** The recommendation above to move before earned
links was not adopted because buying and attaching a domain needs a maintainer
payment and a registrar account, and the five office pages are still unknown to
Google. A move does not fix that crawl gap by itself. The cost of staying is the
shared-host trust ceiling; the cost of moving after rankings exist is higher, so
the review dates are firm.

Reopen the decision if any of these changes:

- The five office pages become indexed on `pages.dev`.
- The site earns a link from a university, a solicitor or a newsroom.
- A sponsor or grant covers the domain and the migration.
- Search Console shows a sitemap or trust problem that a custom domain fixes.

**4 December 2026 recheck:** all five sitemaps are still pending with zero
errors, and 15 of the 18 sampled URLs are still unknown to Google. Googlebot
crawled `/` on 2 December and `/data-study` on 4 December, but not the office
pages. The shared header lists all six office links as static links; the
shared-host/sitemap-fetch risk is unchanged.

## Recommendation

**Move now, before the first earned links.** Only three sampled URLs are indexed
(`/`, `/data-study` and `/dublin-visa-decisions`); the office pages have no
ranking history to preserve, and the new domain can inherit
the existing canonicals before outreach starts. The candidate is
`irishvisadecisiontracker.ie` if it is available; a close `.com` is the fallback.
Do not use a name that implies an official Government of Ireland service.

The alternative is a deliberate **stay on `pages.dev` until 28 November 2027**.
That is a valid choice, but record it and do not migrate after the office pages
start ranking. The expensive outcome is drifting into a move after links and
rankings exist.

| Path | Cost now | Main risk |
| --- | --- | --- |
| Move in the next two weeks | Registrar fee, one cutover, one Change of address | Temporary indexing noise while the six priority URLs are still unknown |
| Stay on `pages.dev` for a year | No fee, no migration | Shared-host trust and link equity stay capped; moving later is harder |

## Why move

The shared `pages.dev` host can produce sitemap fetch and trust problems, and
Search Console treats the property as one of many on a shared host. The
current state is **Pending**, not “couldn't fetch”: all five sitemaps have 0
errors, and Bing accepted the same host's sitemap. A custom domain gives the
site a stable, branded origin for canonicals, sitemaps, the press kit and
outreach. It does not fix indexing by itself: the priority URLs must still be
crawled.

## Decision criteria

1. **Trust and memorability.** Prefer a short `.ie` or `.com` that reads as an
   independent tracker, not as an official Government of Ireland service.
2. **No confusion with the official source.** Do not use `irishimmigration`,
   `irelandvisa` alone, or a name that implies the Department of Justice.
3. **Cost and control.** One registrar, auto-renew on, registrar lock on, and
   the same account that controls Cloudflare Pages.
4. **No SEO gamble.** The old `pages.dev` host keeps serving 301 redirects; do
   not delete it, and do not run both hosts with duplicate content.

Suggested pattern if no name is chosen yet: `irishvisadecisiontracker.ie`
(check availability before committing). Any name must pass the two rules above.

## Cutover checklist

1. Buy the domain and add it as a **custom domain** on the
   `irishvisaupdatetracker` Cloudflare Pages project. Wait for the certificate
   to show **Active**.
2. Build with the new canonical origin:

   ```bash
   SITE_ORIGIN=https://your-domain.example npm run build
   ```

   This rewrites canonicals, Open Graph URLs, JSON-LD, the sitemap index and
   the four family sitemaps through `tools/build/site-config.mjs`.
3. Set the Pages variable `PAGES_DEV_REDIRECT_ORIGIN=https://your-domain.example`.
   The router already answers GET/HEAD on `irishvisaupdatetracker.pages.dev`
   with a 301 to the same path and query. POST is deliberately not redirected.
4. Deploy and verify:

   ```bash
   npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
   node tools/qa/smoke-deploy.mjs
   curl -I https://irishvisaupdatetracker.pages.dev/new-delhi-visa-decisions
   ```

   The second command must return `301` with `Location:
   https://your-domain.example/new-delhi-visa-decisions`.
5. In Search Console, add the new property, keep the old property verified, and
   use **Settings → Change of address**. Submit the new `sitemap.xml` once.
   Do not mass-request indexing.
6. In Bing Webmaster Tools, add the new site, verify it, and submit
   `https://your-domain.example/sitemap.xml`. Keep IndexNow pointed at the new
   origin; the deploy workflow builds it from `SITE_ORIGIN`.
7. Update `APP_BASE_URL` (GitHub Actions variable), the Telegram channel link and
   any outreach templates that hard-code `pages.dev`.

## Rollback

Remove `PAGES_DEV_REDIRECT_ORIGIN`, rebuild without `SITE_ORIGIN`, and deploy.
The custom domain can stay attached but idle. Do not remove the old property
from Search Console during the change-of-address window.

## What is not automated

- Buying the domain or changing registrar nameservers.
- Clicking **Change of address** in Search Console.
- Confirming the certificate and DNS in the Cloudflare dashboard.

Those need the account owner. Everything else is a build variable and one
deploy.
