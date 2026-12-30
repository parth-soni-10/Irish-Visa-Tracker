# Design system

This site uses **IBM Carbon** as its design system. Read this file before changing page CSS or adding a component. The reusable token values live in [`styles/design-tokens.css`](styles/design-tokens.css) and are imported by every page during the build. A glass-style or "nice idea" value is not permission to leave the system; add a documented site-own exception or use a Carbon token.

The site is older than this document. Its current pages must not change appearance as a result of this system. Existing values are therefore kept exactly: the token file has one primitive token per exact existing value (`--iv-color-171717: #171717`, `--iv-space-8px: 8px`, and so on), and those tokens replace the literals in the stylesheets without changing a pixel. New work follows the Carbon rules below; existing site-own values are marked **frozen** until a separate visual change is approved.

## Carbon rules this site follows

Carbon references used (read from IBM Carbon's documentation):

- Typography: <https://carbondesignsystem.com/elements/typography/overview/>
- Spacing: <https://carbondesignsystem.com/elements/spacing/overview/>
- 2x Grid: <https://carbondesignsystem.com/elements/2x-grid/overview/>
- Color: <https://carbondesignsystem.com/elements/color/overview/>
- Motion: <https://carbondesignsystem.com/elements/motion/overview/>
- Radius tokens (Carbon v11/layout scale): `0`, `2`, `4`, `8`, `16`, `24 px`

### Type

- **Carbon family:** IBM Plex Sans, weights Light (300), Regular (400), SemiBold (600). The site already loads IBM Plex Sans for body text and keeps that.
- **Carbon type scale:** 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 54, 60, 68, 76, 84, 92 px. New text sizes must use one of these steps. Headings use the Carbon heading styles; UI labels, tables and controls use the productive styles.
- **Carbon spacing steps:** 2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 160 px (`--iv-space-2px` ... `--iv-space-160px`). New padding, margin and gap values must use a Carbon step. Do not introduce a new one-off step.
- **Site-own typography (frozen):** Chakra Petch for display/cover headings, IBM Plex Mono for data and metadata, and the existing dashboard font stacks stay. Existing sizes outside the Carbon scale (for example 10.5, 11.5, 12.5, 13, 13.5, 15, 17 px and the rem/em sizes in the dashboard and blueprint) stay exactly as they are; they are tokenised as `--iv-font-size-*` so they can be migrated later without a visual change. Existing weights 500/600/700/800 also stay where already used; new components use Carbon 300/400/600.

### Spacing and layout grid

- **Carbon 2x Grid:** 8 px mini-unit, 16 px gutter/padding, 4 columns at small (320 px), 8 at medium (672 px), 16 at large (1056 px), 16 at xlarge (1312 px), max width 1584 px. Use Carbon grid rules for new layouts.
- **Site-own layout (frozen):** the existing container `--bp-container: 1240px`, reading width `--bp-reading: 860px`, existing breakpoints, phone bottom-bar and safe-area rules stay unchanged. The phone layout must stay as it is. Layout dimensions such as container widths, reading widths and chart heights are geometry, not spacing, and stay as local values until a layout change is approved.

### Colour

- **Carbon roles:** role tokens describe background, text, secondary text, muted text, raised surface, border, strong border, accent, link and focus. Both themes are defined in `styles/design-tokens.css` under `:root` (light) and `html[data-theme="dark"]` (dark). Carbon's light theme uses White/Gray 10 surfaces and Gray 100 text; dark uses Gray 90/100 surfaces and Gray 10 text. New components must use the role tokens, never a raw hex.
- **Carbon focus:** a visible 2 px focus indicator with sufficient contrast. Carbon uses Blue 60 (`#0f62fe`) in light and White (`#ffffff`) in dark. New controls use `--iv-role-focus`; existing focus outlines keep their current colour so pages do not change (see below).
- **Carbon links:** Blue 60 in light, Blue 40 (`#78a9ff`) in dark when a new link needs an explicit role colour. Existing site links keep their current inherited/tonal colour and underline treatment; changing them is a separate visual change.
- **Site-own colour values (frozen):** the existing green/amber/red semantic palette, the blueprint paper look (`oklch(97.4% 0.006 240)` light), cover navy (`#00285c` light, `#00081d` dark), the dark dashboard navy tile `#0b1220`, and every colour already used in the stylesheets stay as they render today. Each exact value has a primitive token (`--iv-color-<value>`), and existing local tokens (for example `--ink`, `--sc-ink`, `--bp-paper`) now point at those primitives. This keeps both themes byte-for-byte the same on screen. The dark theme uses the tinted near-black palette in the role table above (blue-tinted `#07121b` page, lightness steps `#0d1c29` and `#132536` for raised surfaces and menus, dimmer nav `#050d14`, softened state colours).
- **Theme switch:** the site uses `data-theme="dark"` on `<html>` (set by the shared chrome script from the `visa-theme` preference) and `color-scheme`. Role tokens follow that selector. Do not add a second theme selector or override a role with a raw value.

Light role values in this site (same colours as today):

| Role | Light | Dark |
| --- | --- | --- |
| `--iv-role-bg` | `#ffffff` | `#07121b` |
| `--iv-role-text` | `#171717` | `#e6edf3` |
| `--iv-role-text-secondary` | `#525252` | `#b3c2cf` |
| `--iv-role-text-muted` | `#737373` | `#90a2b3` |
| `--iv-role-surface-raised` | `#fafafa` | `#0d1c29` |
| `--iv-role-border` | `#e5e5e5` | `#1e3244` |
| `--iv-role-border-strong` | `#d4d4d4` | `#304960` |
| `--iv-role-accent` | `#0f7a43` | `#7ac79a` |
| `--iv-role-link` | `#0f62fe` | `#8eb4dc` |
| `--iv-role-focus` | `#0f62fe` | `#ffffff` |
| `--iv-role-paper` | `oklch(97.4% 0.006 240)` | `#07121b` |
| `--iv-role-cover` | `#00285c` | `#00081d` |
| `--iv-role-navy-tile` | `#0b1220` | `#0b1220` |

The blueprint paper look, cover colours and navy tile are **this site's own**, not Carbon palette values; they are kept because they are the site's identity and must not change in a token migration.

### Radius

- **Carbon:** v11 components are predominantly sharp (0); the layout/latest scale offers `0`, `2`, `4`, `8`, `16`, `24 px`. Use those steps for new work.
- **Site-own (frozen):** existing radii — including 3, 6, 7, 9, 10, 12, 14, 20, 99, 100, 999 px, `50%`, `0.5rem` and multi-corner values — stay exactly as they render. They are available as `--iv-radius-*` tokens. The common table/control/container values remain `--r-container` and `--r-control` (which now resolve to the radius primitives). Zero values (`0`, `0px`) stay as written; they are not an arbitrary radius.

### Borders and elevation

- **Carbon:** borders are thin and quiet; 1 px is the base border width, 2 px is for emphasis and focus. New borders use the border role tokens and `--iv-border-width-1px` / `--iv-border-width-2px`. Elevation is restrained; do not add decorative drop shadows.
- **Site-own (frozen):** existing 1.5 px and 3 px border widths and every existing `box-shadow`/`text-shadow` value stay exactly. Each shadow value has a `--iv-shadow-NN` token (`--iv-shadow-01` ... `--iv-shadow-34`). Borders use the existing border role aliases (`--border`, `--bp-rule`, `--sc-border` and so on), which resolve to the colour primitives.

### Focus and links

- Use `:focus-visible` for keyboard focus with a 2 px outline and at least 2 px offset. Existing site rules (`outline: 2px solid var(--ink)`, `var(--green)`, `var(--sc-accent)`, and the print `Highlight` fallback) keep their current colours and offsets so no page changes. New controls should use `--iv-role-focus`; do not remove the outline or replace it with a shadow-only state.
- Skip links, phone tap targets (minimum 44 px) and the existing `:focus-visible` rules are unchanged. The "not an approval rate" note and all estimate labelling are content, not styling, and must not be edited by design work.

### Motion and reduced motion

- **Carbon durations:** fast-01 70 ms, fast-02 110 ms, moderate-01 150 ms, moderate-02 240 ms, slow-01 400 ms, slow-02 700 ms. **Carbon easing:** standard productive `cubic-bezier(0.2, 0, 0.38, 0.9)`, standard expressive `cubic-bezier(0.4, 0.14, 0.3, 1)`. These are in `styles/design-tokens.css` as `--iv-motion-*`. New motion uses them and stays short and purposeful; use productive motion for task UI.
- **Site-own (frozen):** the existing `--bp-motion-*` durations (120/150/180/250/500 ms), existing keyframe timings, reveal stagger and view-transition durations stay as they are so nothing changes visually. Existing `@media (prefers-reduced-motion: reduce)` rules stay in place. Every animation or transition must have a reduced-motion path that removes or simplifies it, and content must never depend on motion to be usable.

## Tokens and the guard

`styles/design-tokens.css` is the single reusable token file. The build adds `<link rel="stylesheet" href="/styles/design-tokens.css">` before the first stylesheet on every HTML page, bundles/inlines it where the build already inlines shared CSS, and versions it like other `/styles/` assets. Do not link it by hand in page templates.

Primitive tokens use short indexed names so thousands of `var()` references fit the CSS byte budget. Each token keeps one exact value (the value is printed beside it in `styles/design-tokens.css`), so a replacement is provably exact:

- `--cN` — every exact colour literal (`--cN: #171717`, `--cN: oklch(...)`, and so on)
- `--sN` — every exact spacing/outline-offset dimension (`--sN: 8px`, including negative values and percentages)
- `--tN` — every exact font size (`--tN: 13px`, including rem/em/pt values)
- `--rN` — every exact nonzero radius (`--rN: 6px`, `--rN: 50%`)
- `--bN` — every exact nonzero border/outline width (`--bN: 1px`)
- `--eN` — every exact existing shadow value
- `--iv-motion-*` — Carbon motion tokens
- `--iv-role-*` — light/dark colour roles (they alias `--cN` primitives and do not change existing CSS output)

The digits are assigned in sorted-value order. Do not renumber them by hand: add a new token at the end of its group and use it. Existing legacy aliases (`--ink`, `--sc-ink`, `--bp-paper`, `--r-control`, and so on) remain component aliases that point at primitives.

Run `node tools/qa/design-system-guard.mjs` (also part of `npm test` via `tests/design-system-guard.test.mjs`). It fails when a page stylesheet uses a raw colour, spacing, font size, radius, shadow or border width that has a token. To add a new value, first add its token to `styles/design-tokens.css` (or reuse an existing Carbon step) and then use `var(--iv-...)` in the page stylesheet; do not add a raw value with a matching token. `styles/design-tokens.css` itself is the only CSS file allowed to hold raw primitive values.

### Values left raw and why

These are deliberately not tokenised because doing so would not preserve meaning or behaviour without a visual change:

- **Fluid/context units:** `vw`, `vh`, `dvh`, `svh`, percentages used for geometry, and `env(safe-area-inset-*)` in `clamp()`/`calc()`/`max()` layout formulas. They depend on the viewport/safe area at runtime, not a fixed scale step.
- **Physical print margins:** `14mm` and `10mm` in print rules. They are physical paper measurements, not screen spacing.
- **Component geometry:** widths, heights, min-heights, container/reading widths, chart heights (`--bp-container`, `--bp-reading`, `--ac-height`), positioning offsets (`top/right/bottom/left`), transform distances, gradient stops, line heights, letter spacing, opacity and z-index. These are not spacing, type-size, radius, shadow, border or colour tokens.
- **Zero and keywords:** `0`, `0px`, `auto`, `none`, `inherit`, `currentColor`, `transparent`, `Highlight` and similar keywords; zero or keyword values are not arbitrary values and stay readable.
- **Mix ratios:** percentages inside `color-mix(...)` (for example `45%`) and `rgba(...)` alpha values are part of a colour expression, not independent spacing/colour tokens; the colour literal itself is tokenised where it exists.
- **Motion literals:** existing animation/transition durations and keyframe offsets in page CSS are frozen site-own values (see Motion); they are not replaced in this token migration. New motion should use `--iv-motion-*`.
- **Quoted strings and data URLs:** colours or lengths inside strings, `url(...)` data URIs and SVG payloads are asset content, not CSS values.
- **Font stacks and weights:** font-family stacks, numeric weights and line-height ratios stay as written; they are not on the spacing/colour/radius/shadow/border token scale.
