# Custom domain decision and cutover

**Status: decision pending.** The site still serves from
`https://irishvisaupdatetracker.pages.dev`. The code side of the cutover is
already in place; the remaining step is choosing, buying and attaching a domain.

## Why move

The shared `pages.dev` host is the reason Search Console reports sitemap
“couldn't fetch” conditions and treats the property as one of many on a shared
host. A custom domain gives the site a stable, branded origin for canonicals,
sitemaps, the press kit and outreach. It does not fix indexing by itself: the
priority URLs must still be crawled.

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
   the four family sitemaps through `tools/site-config.mjs`.
3. Set the Pages variable `PAGES_DEV_REDIRECT_ORIGIN=https://your-domain.example`.
   The router already answers GET/HEAD on `irishvisaupdatetracker.pages.dev`
   with a 301 to the same path and query. POST is deliberately not redirected.
4. Deploy and verify:

   ```bash
   npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
   node tools/smoke-deploy.mjs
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
