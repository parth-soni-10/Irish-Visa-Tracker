# Manual closeout

The code and artifacts are done. These are the remaining actions that need a
person, an account or a signature. Work them in this order; each one is
independent.

## 1. Sign the accessibility checklist

- [ ] Read `docs/a11y/manual-2026-12-05.md` and `docs/runbooks/manual-a11y.md`.
- [ ] Screen reader: VoiceOver (macOS/iOS) or NVDA (Windows) through the
      skip link, the search form, the tabs, the saved-application list and the
      alert form.
- [ ] 200% browser zoom and 400% reflow at 320 px.
- [ ] Forced colours and high contrast.
- [ ] `prefers-reduced-motion` (the tab fade and hero motion stop).
- [ ] Record the date and any finding in `docs/a11y/manual-2026-12-05.md`, then
      replace its `Result: pending — automated evidence only` line with `pass`,
      `pass with notes` or `fail`.

The automated gate (`npm run audit:a11y`, `chrome` workflow) already passes;
this is the human sign-off the file asks for.

## 2. Deposit the Zenodo bundle

- [ ] Run `npm run zenodo:bundle -- --tar` to stage the latest snapshot under
      `.cache/zenodo/<snapshot>/` and check `SHA256SUMS`.
- [ ] Upload the `zenodo-<snapshot>.tar.gz` bundle to Zenodo with the metadata
      in `DEPOSIT.md`.
- [ ] Set `doi` and `doiUrl` in `data/dataset-identity.json` from the deposit.
- [ ] Run `node tools/lib/doi-readiness.mjs` and confirm it reports deposited.

The bundle is staged locally only; it is intentionally not committed.

## 3. Request indexing for the five office pages

- [ ] In Search Console, use **URL Inspection → Request indexing** for:
      `/new-delhi-visa-decisions`, `/beijing-visa-decisions`,
      `/abu-dhabi-visa-decisions`, `/abuja-visa-decisions`,
      `/ankara-visa-decisions`.
- [ ] Re-inspect on 2026-12-19. If any is still "URL is unknown to Google",
      treat it as crawl demand and work `docs/link-building.md` rather than
      changing the pages.
- [ ] Record the result in `docs/pending-work.md`.

The pages return 200 with a self-canonical, are in `sitemap-offices.xml`, and
are linked from `/` and the sibling office pages. Bing already accepted all
five; IndexNow ran on the 5 December deploy.

## 4. Send the outreach drafts

- [ ] Review `docs/outreach/drafts-2026-12-05.md` for ICOS, IUA and UCD.
- [ ] Send each from the project address, then set its status with
      `node tools/data/outreach-status.mjs --write`.
- [ ] Do not promise a result, a review or a partnership in the copy.

## 5. Optional channels

- [ ] Add `BLUESKY_*` or `MASTODON_*` secrets to let the daily social draft
      post; without them the job records a skip.
- [ ] Publish `docs/newsletter/2026-12.md` through the chosen channel.
- [ ] Deposit needs a Zenodo account; social and newsletter need their
      platform credentials. Do not invent either.

## Verification after the manual work

```sh
node tools/lib/doi-readiness.mjs
node tools/data/outreach-status.mjs
npm run audit:a11y
npm run test
```

No production secret should be rotated as part of this list.
