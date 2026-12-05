# Manual accessibility pass

Item 96 is the human pass on **search → result → alert → status**. Automated
axe runs cannot check a screen reader's announcement order, a real 200% zoom,
Windows High Contrast or a focus trap in the mobile menu.

## Run the evidence script

Start the build locally, then:

```bash
npx wrangler pages dev .pages-dist --port 8788
AUDIT_BASE_URL=http://127.0.0.1:8788 node tools/a11y-manual-check.mjs
```

Against production:

```bash
node tools/a11y-manual-check.mjs --base https://irishvisaupdatetracker.pages.dev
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

At the bottom of the report, add:

```text
Reviewed by: <name>
Date:
Browser / screen reader:
Result: pass | pass with notes | fail
Notes:
```

A pass with notes must list the follow-up issue. Do not delete the report; it is
the evidence that the pass happened.
