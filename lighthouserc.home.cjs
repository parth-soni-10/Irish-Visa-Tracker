/**
 * Page-speed budgets for the hydrated home page (phone timings).
 *
 * The home page is the one page whose blocking time moves between runs on a
 * shared CI runner: the same tree measured 80 ms on a pull request and 1010 ms
 * on the main run minutes later, because scripts/index.js hydrates it and a
 * busy host stretches every long task. A single sample is therefore not a
 * measurement, and this run takes three. Lighthouse CI asserts the median of
 * them, which is why the job still finishes in under five minutes: only this
 * page repeats, the six office pages keep one run each.
 *
 * Performance only, for the same reason as `lighthouserc.phone.cjs`: the
 * accessibility, best-practices and SEO categories inject axe-core into the
 * page and their work counts toward blocking time.
 *
 *   npx lhci collect --config=lighthouserc.home.cjs
 *
 * Baseline measured on the tree built from main, 2026-12-13: performance 99,
 * LCP 0.78 s, blocking time 0.13 s, layout shift 0.000.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      numberOfRuns: 3,
      url: ['http://localhost/index.html'],
      settings: {
        formFactor: 'mobile',
        screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
        onlyCategories: ['performance'],
        chromeFlags: '--no-sandbox',
      },
    },
    assert: {
      // The default aggregation is the median of the three runs. The floor is
      // twice the nightly job's 300 ms, so a busy runner passes and a real
      // regression (a page that needs a second of main-thread time every run)
      // still fails.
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
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/home',
    },
  },
};
