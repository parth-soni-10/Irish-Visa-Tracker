# Contributing

The tracker is a static HTML/CSS/JS site with a small Cloudflare Pages Function
and a D1 database. The data is the product; a new feature never justifies an
invented row.

## Set up

```bash
npm ci --ignore-scripts
pip install -r requirements.txt
npm run build
npm test
```

The build writes `.pages-dist`. The Node suite reads it when
`SITE_HTML_BASE=.pages-dist` is set, which is what CI does.

## Data rules

- A missing official report is a **gap**, not zero and not a refusal.
- Never backfill a row, a decision date or a count that is not in an official
  artifact. Every archive entry carries a `checksum` and `source_file`.
- A manual data change needs an entry in `data/manual-corrections.json`; the
  build fails without one.
- Run `node tools/qa/verify-data-invariants.mjs --pages .pages-dist` after touching
  an office file.
- Data commits go through a PR opened by `tools/ops/publish-data-pr.sh`, not a
  direct push to `main`.

## Pull requests

- Required checks are `test` and `chrome`; the deeper accessibility, e2e,
  WebKit and Lighthouse suites run nightly and on manual dispatch.
- Keep public JSON shapes stable. The New Delhi tracker rows are
  `[date, applicationNumber, decision]` arrays.
- Personalized API responses must be `Cache-Control: no-store`.
- Run `npm run check:chrome`, `npm run lint:css` and `npm run lint:dead` when you
  touch shared markup or styles.

## Accessibility

The interaction suite covers keyboard, reflow, contrast and tab announcements:

```bash
npm run build
npx playwright test a11y-interaction-tests.js micro-ux-tests.js
```

Playwright starts its own server from `.pages-dist` on a free port and stops
it after the run. Set `E2E_BASE_URL` only to use a server you already started;
the run fails if that server does not serve the built tree.

## Privacy

Do not put an application number, passport number, email, IP address or free
text into an issue, a commit message or a log. The public correction and
feedback forms are the supported route for those details.
