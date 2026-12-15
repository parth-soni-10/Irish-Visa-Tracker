## Summary

<!-- What changed, and why? Link the issue or run when one exists. -->

## Type of change

- [ ] User-facing site or Pages Function change
- [ ] Data or scraper change
- [ ] CI, workflow or documentation change
- [ ] Breaking public JSON/API shape (describe the migration below)

## Preview

Same-repository PRs receive a public, read-only Cloudflare Pages preview from
the `PR preview` workflow. The workflow updates one sticky comment on this PR.
Fork PRs are intentionally not previewed.

- [ ] I checked the preview at the sticky URL, or this is a docs/data-only
      change where the preview is not meaningful.
- [ ] The preview is read-only; no production D1 writes were attempted.

## Verification

- [ ] `npm run build`
- [ ] `node --test tests/*.test.mjs` (and Python tests when `*.py` changed
      or data ingestion changed)
- [ ] The two required checks (`test`, `chrome`) are green, or I explained
      why one is unavailable.

## Data and security

- [ ] No direct push to `main`; data workflows use
      `tools/ops/publish-data-pr.sh` and the protected PR gate.
- [ ] No secrets, `.env`, `.dev.vars`, preview credentials or generated
      test output were committed.
- [ ] New writes are not exposed from preview branches; the central
      `functions/_middleware.js` guard remains in force.
- [ ] Preview deployment is not listed as a required merge check.

## Deploy notes

Production deploys only from `main` through the Tests workflow. Do not connect
Cloudflare's Git integration or use an administrator bypass for a normal change.
See [branching and previews](docs/branching-and-previews.md).
