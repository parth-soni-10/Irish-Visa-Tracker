# Funding and sustainability plan

## Decision (5 December 2026)

The tracker stays free, independent and ad-free. It does not sell placement,
rankings or applicant data, and it does not add tracking to fund itself. If a
donation channel is enabled later, it is unrestricted and clearly marked; no
feature is paywalled.

## Current cost model

| Surface | Plan | Why it is affordable |
| --- | --- | --- |
| Cloudflare Pages | free tier | direct upload, one production deployment per merge |
| Pages Functions | free tier | static data and short responses; exact-number search is edge-cached |
| D1 | free tier | alerts, feedback, rate limits; rows pruned by age |
| GitHub Actions | public repository minutes | scheduled data and monitor workflows |
| Domain | registrar fee only if a custom domain is bought | the site currently serves from `*.pages.dev` |

The planning limits live in `data/cost-budget.json`; `node tools/ops/cost-guard.mjs
--usage usage.json` warns at 80% and fails when over. No usage export exists yet,
so the guard reports `insufficient` rather than a false zero.

## Funding options, in order

1. **Unrestricted donations.** A GitHub Sponsors or one-off link, if the
   maintainer enables one. No donor gets data, ranking or editorial influence.
2. **Small grants.** Journalism/data or civic-tech grants for a named piece of
   work (for example a pre-2026 archive or accessibility audit). The grant and
   its output are disclosed on `/about`.
3. **In-kind hosting.** Current provider free tiers; no paid sponsorship needed.
4. **Not used:** advertising, lead generation, paid placement, selling
   applicant data, or charging for alerts.

## What the money would buy

- A custom domain and its renewal.
- A legal review of the disclaimers (`docs/legal-review-packet.md`).
- A paid accessibility audit if the maintainer cannot complete the manual pass.
- Archive storage for pre-2026 history if a real archive is assembled.

## Risks

| Risk | Mitigation |
| --- | --- |
| Provider limit change | the cost guard and `docs/build-minutes.md` review |
| Maintainer time | the data pipeline is automated; the monthly report records what changed |
| Sponsor pressure | the funding policy is public and the correction ledger is independent |
| Source change or block | per-office status, archive fallback and a documented gap |

## Review

Review this plan quarterly with the cost review. A funding change is recorded
here before it is announced, and a grant or sponsor is named on `/about` when it
is accepted.
