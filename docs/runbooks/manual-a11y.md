# Manual accessibility pass

Item 96 is the human pass on **search → result → alert → status**. Automated
axe runs cannot check a screen reader's announcement order, a real 200% zoom,
Windows High Contrast or a focus trap in the mobile menu.

## Run the evidence script

Start the build locally, then:

```bash
npx wrangler pages dev .pages-dist --port 8788
AUDIT_BASE_URL=http://127.0.0.1:8788 node tools/qa/a11y-manual-check.mjs
```

Against production:

```bash
node tools/qa/a11y-manual-check.mjs --base https://irishvisaupdatetracker.pages.dev
```

It writes `docs/a11y/manual-YYYY-MM-DD.md` with the first tab stops, whether
the skip link is first, whether focus moved to the result heading, and 200% zoom
and forced-colour screenshots. It exits non-zero if a recorded check fails.

## Complete the human list

Record the result in the same file:

- Tab through search → result → save/alert → status. No trap; focus returns to
  the control that opened a panel.
- Escape closes the mobile menu and restores focus to the opener.
- A screen reader announces the result count, the result heading and errors.
- 200% zoom (1280 → 640 CSS px) and 320 px: no clipping, no horizontal page
  scroll, every control reachable.
- Windows High Contrast: approved/refused states are distinguishable without
  colour.
- Reduced motion: tab switches and charts do not animate.
- Alert prompt: the A/B copy is understandable and the permission request is
  preceded by an explanation.

## Sign-off

The evidence script writes the report with the outcome
`Result: pending — automated evidence only`. That is **not** a pass: it only
records the tab order, focus target, zoom and forced-colour evidence. After
the human list above, replace the block at the bottom of
`docs/a11y/manual-YYYY-MM-DD.md` and record exactly one outcome:

```text
Reviewed by: <name>
Date: <YYYY-MM-DD>
Browser / screen reader: <browser and screen reader>
Result: pass | pass with notes | fail
Notes: <the follow-up issue, for pass with notes>
```

`pass` is only valid when every box above was checked by that person;
`pass with notes` must name the follow-up issue. Re-running the evidence
script keeps a recorded sign-off instead of overwriting it, so the outcome is
not lost. Do not delete the report; it is the evidence that the pass happened.
