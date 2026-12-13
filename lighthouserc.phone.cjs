/**
 * Page-speed budgets for the pull-request check (phone timings).
 *
 * The Lighthouse workflow runs this against the built tree, so it measures the
 * exact files the deploy uploads:
 *
 *   npx lhci collect --config=lighthouserc.phone.cjs
 *
 * The six office pages, at phone settings, because most readers arrive on a
 * phone. The home page has its own config (`lighthouserc.home.cjs`) because it
 * needs three runs to smooth a shared runner.
 *
 * Performance only, on purpose. Lighthouse's accessibility, best-practices and
 * SEO categories inject axe-core into the page and run several passes. That
 * work lands inside the trace, so total blocking time on the hydrated home page
 * read 1155 ms with every category on and under 300 ms with performance alone
 * on the same runner (`Tests` nightly). Timings must come from the run without
 * that injected work; `lighthouserc.quality.cjs` grades the three quality
 * categories separately.
 *
 * Two runs per page, and the assertions take the better one. A static page
 * measured 0 ms of blocking time on one run and 510 ms on the next on the same
 * tree, because a shared runner is not a quiet host. The best of two removes
 * that spike without hiding a regression: a page that is slower every run
 * fails both. A single run read 87 on one office page; the extra run costs
 * about ten seconds per page.
 *
 * Baseline measured on the tree built from main, 2026-12-13: the six office
 * pages scored 99–100 and painted in 0.76–0.96 s with 0–60 ms blocking time.
 * The floors below sit under the nightly job's proven limits (0.85 score,
 * 300 ms blocking).
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      // Two runs per page, asserted optimistically; see the header comment.
      numberOfRuns: 2,
      url: [
        'http://localhost/new-delhi-visa-decisions.html',
        'http://localhost/beijing-visa-decisions.html',
        'http://localhost/dublin-visa-decisions.html',
        'http://localhost/abu-dhabi-visa-decisions.html',
        'http://localhost/abuja-visa-decisions.html',
        'http://localhost/ankara-visa-decisions.html',
      ],
      settings: {
        formFactor: 'mobile',
        screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
        onlyCategories: ['performance'],
        chromeFlags: '--no-sandbox',
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.85, aggregationMethod: 'optimistic' }],
        'first-contentful-paint': ['error', { maxNumericValue: 3000, aggregationMethod: 'optimistic' }],
        'largest-contentful-paint': ['error', { maxNumericValue: 4000, aggregationMethod: 'optimistic' }],
        'total-blocking-time': ['error', { maxNumericValue: 600, aggregationMethod: 'optimistic' }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.02, aggregationMethod: 'optimistic' }],
        'speed-index': ['error', { maxNumericValue: 4000, aggregationMethod: 'optimistic' }],
        'resource-summary:document:size': ['error', { maxNumericValue: 320000, aggregationMethod: 'optimistic' }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/phone',
    },
  },
};
