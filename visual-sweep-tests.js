/**
 * Wide-viewport visual sweep.
 *
 * Runs every page in the built sitemap at the tablet/laptop/desktop widths
 * (1024, 1280, 1920) and checks what those widths can break:
 *   - horizontal page overflow (the page must not scroll sideways)
 *   - clipped text that is NOT inside an intentionally scrollable table
 *   - overlapping top-level blocks (a rough alignment guard)
 *
 * Touch-target size (>= 44px) and iOS input zoom are deliberately phone
 * concerns: blueprint.css only raises controls to 44px under
 * `@media (max-width: 760px)`, so asserting them at 1024+ would report the
 * desktop design as a bug. Those live in mobile-layout-tests.js.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:8788';

function readSitemapRoutes() {
  const dist = process.env.SITE_HTML_BASE || '.pages-dist';
  const families = ['offices', 'decisions', 'pages', 'reports'];
  const routes = new Set();
  for (const family of families) {
    const file = path.resolve(dist, `sitemap-${family}.xml`);
    if (!fs.existsSync(file)) continue;
    const xml = fs.readFileSync(file, 'utf8');
    for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      try {
        const u = new URL(match[1]);
        routes.add(u.pathname);
      } catch {
        /* ignore malformed */
      }
    }
  }
  return [...routes].sort();
}

// Fallback sample if the sitemaps are missing (e.g. before a build).
const FALLBACK_ROUTES = [
  '/', '/status', '/daily-summaries', '/visa-processing-times', '/contact',
  '/help', '/about', '/privacy', '/terms', '/corrections', '/feedback', '/data',
  '/data-study', '/press', '/embed', '/whats-new', '/all-pages',
  '/refusal-reasons', '/wait-times', '/seasonal', '/stamp-1g-processing-dates',
  '/employment-permit-processing-dates', '/new-delhi-visa-decisions',
  '/beijing-visa-decisions', '/dublin-visa-decisions', '/abu-dhabi-visa-decisions',
  '/abuja-visa-decisions', '/ankara-visa-decisions', '/reports', '/monthly-report',
];

const SWEEP_ROUTES = readSitemapRoutes();
const ROUTES = SWEEP_ROUTES.length ? SWEEP_ROUTES : FALLBACK_ROUTES;

const VIEWPORTS = [
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'desktop', width: 1920, height: 1080 },
];

test.describe.configure({ retries: 1 });
test.use({ serviceWorkers: 'block' });

test(`sitemap exposes the full route set (${ROUTES.length} pages)`, () => {
  // A clean source checkout has no .pages-dist yet; the fallback sample is
  // intentional there. A built tree must expose the full sitemap.
  if (!SWEEP_ROUTES.length) return;
  expect(ROUTES.length).toBeGreaterThan(140);
});

for (const viewport of VIEWPORTS) {
  test.describe(`Visual sweep @ ${viewport.width}x${viewport.height} (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of ROUTES) {
      test(`${route} — no overflow or clipped text`, async ({ page }) => {
        test.setTimeout(60000);
        await page.goto(BASE_URL + route, { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
        await page.waitForTimeout(150);

        const result = await page.evaluate((vw) => {
          const visible = (element) => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
          };

          // The page sets overflow-x: clip on html/body as a backstop, which can
          // hide real overflow. Keep the document check AND look for in-flow
          // elements whose box crosses the viewport edge.
          const overflow = document.documentElement.scrollWidth > innerWidth + 1;

          const inScrollableAncestor = (el) => {
            let p = el;
            while (p && p !== document.body) {
              const s = getComputedStyle(p);
              if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true;
              p = p.parentElement;
            }
            return false;
          };
          const edgeSel = 'main p, main li, main td, main th, main h1, main h2, main h3, main h4, main a, main button, main select, main input, main img, main table, main pre, main code, main dt, main dd, main label';
          const edgeOverflow = [...document.querySelectorAll(edgeSel)]
            .filter((el) => {
              const s = getComputedStyle(el);
              if (s.display === 'none' || s.visibility === 'hidden') return false;
              if (s.position === 'absolute' || s.position === 'fixed') return false;
              const r = el.getBoundingClientRect();
              if (!r.width || !r.height) return false;
              if (inScrollableAncestor(el)) return false;
              return r.right > innerWidth + 1 || r.left < -1;
            })
            .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 40), text: (el.textContent || '').trim().slice(0, 50) }));

          // Clipped text outside an intentional horizontal-scroll table.
          const inScrollableTable = (el) => {
            let wrap = el.closest('.table-wrap, .compare-table-wrap');
            if (!wrap) {
              const table = el.closest('table');
              if (table) wrap = table.closest('.table-wrap, .compare-table-wrap');
            }
            return wrap && getComputedStyle(wrap).overflowX === 'auto';
          };
          const textEls = [...document.querySelectorAll(
            'main p, main li, main td, main th, main h1, main h2, main h3, main h4, main span, main a, main button, main label, main dt, main dd'
          )].filter(visible);
          const clippedText = textEls
            .filter((el) => {
              if (inScrollableTable(el)) return false;
              if (el.closest('.visually-hidden, [aria-hidden="true"]')) return false;
              const style = getComputedStyle(el);
              return el.scrollWidth > el.clientWidth + 2
                || (style.overflow === 'hidden' && style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth);
            })
            .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 40), text: (el.textContent || '').slice(0, 60) }));

          // Overlapping top-level blocks (rough):
          const blocks = [...document.querySelectorAll('main > *')].filter(visible);
          let overlapping = 0;
          for (let i = 0; i < blocks.length; i++) {
            for (let j = i + 1; j < blocks.length; j++) {
              const a = blocks[i].getBoundingClientRect();
              const b = blocks[j].getBoundingClientRect();
              if (a.width && a.height && b.width && b.height) {
                const hit = !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
                if (hit) overlapping++;
              }
            }
          }

          return { vw, overflow, edgeOverflow, clippedText, overlapping };
        }, viewport.width);

        expect(result.overflow, `${route} overflows horizontally at ${viewport.width}px`).toBe(false);
        expect(result.edgeOverflow, `${route} elements past the viewport edge: ${JSON.stringify(result.edgeOverflow)}`).toEqual([]);
        expect(result.clippedText, `${route} clipped text: ${JSON.stringify(result.clippedText)}`).toEqual([]);
        expect(result.overlapping, `${route} overlapping main blocks`).toBeLessThan(5);
      });
    }
  });
}
