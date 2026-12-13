/**
 * Page-speed budgets for the pull-request check (phone timings).
 *
 * The Lighthouse workflow runs this against the built tree, so it measures the
 * exact files the deploy uploads:
 *
 *   npx lhci collect --config=lighthouserc.phone.cjs
 *
 * Seven pages: the home page and the six office pages, at phone settings,
 * because most readers arrive on a phone.
 *
 * Performance only, on purpose. Lighthouse's accessibility, best-practices and
 * SEO categories inject axe-core into the page and run several passes. That
 * work lands inside the trace, so total blocking time on the hydrated home page
 * read 1155 ms with every category on and under 300 ms with performance alone
 * on the same runner (`Tests` nightly). Timings must come from the run without
 * that injected work; `lighthouserc.quality.cjs` grades the three quality
 * categories separately.
 *
 * Baseline measured on the tree built from main, 2026-12-13: the six office
 * pages scored 100 and painted in 0.76–0.95 s with 1–60 ms blocking time; the
 * home page scored 99 locally and hydrates scripts/index.js. The floors below
 * sit under the nightly job's proven limits (0.85 score, 300 ms blocking).
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      // One run per page keeps the job inside its five-minute budget. The
      // floors carry the noise margin that a median-of-three would supply.
      numberOfRuns: 1,
      url: [
        'http://localhost/index.html',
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
      // First matching pattern wins.
      assertMatrix: [
        {
          matchingUrlPattern: '.*/index\\.html$',
          assertions: {
            'categories:performance': ['error', { minScore: 0.85 }],
            'first-contentful-paint': ['error', { maxNumericValue: 3000 }],
            'largest-contentful-paint': ['error', { maxNumericValue: 4000 }],
            'total-blocking-time': ['error', { maxNumericValue: 600 }],
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
            'speed-index': ['error', { maxNumericValue: 4000 }],
            'resource-summary:document:size': ['error', { maxNumericValue: 320000 }],
          },
        },
        {
          matchingUrlPattern: '.*',
          assertions: {
            'categories:performance': ['error', { minScore: 0.85 }],
            'first-contentful-paint': ['error', { maxNumericValue: 3000 }],
            'largest-contentful-paint': ['error', { maxNumericValue: 4000 }],
            'total-blocking-time': ['error', { maxNumericValue: 600 }],
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.02 }],
            'speed-index': ['error', { maxNumericValue: 4000 }],
            'resource-summary:document:size': ['error', { maxNumericValue: 320000 }],
          },
        },
      ],
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/phone',
    },
  },
};
