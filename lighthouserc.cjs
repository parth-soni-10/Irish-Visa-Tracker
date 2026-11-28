/**
 * Lighthouse CI budgets for the three templates that carry the most traffic.
 *
 * Run against the built static tree on a pull request:
 *
 *   npm run lighthouse
 *
 * The .html paths are what the static server can serve directly; production
 * routes are the same documents without the extension. Budgets are deliberately
 * a little above the current lab baseline so a regression fails without turning
 * normal run-to-run noise into a red build.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      // Median of three, not a single sample: TBT on a shared CI runner moves
      // by tens of milliseconds between runs, and one noisy sample should not
      // turn the budget into a coin flip.
      numberOfRuns: 3,
      url: [
        'http://localhost/index.html',
        'http://localhost/new-delhi-visa-decisions.html',
        'http://localhost/reports.html',
      ],
      settings: {
        formFactor: 'mobile',
        onlyCategories: ['performance'],
        chromeFlags: '--no-sandbox',
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.85 }],
        'first-contentful-paint': ['error', { maxNumericValue: 2000 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
        // The office cover is wrapped client-side by the shared chrome, which
        // costs about 0.13 on this lab run. The budget below catches a real
        // regression while the cover is moved into the build separately.
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.15 }],
        'total-blocking-time': ['error', { maxNumericValue: 300 }],
        'speed-index': ['error', { maxNumericValue: 3000 }],
        'resource-summary:script:size': ['error', { maxNumericValue: 520000 }],
        'resource-summary:stylesheet:size': ['error', { maxNumericValue: 340000 }],
        'resource-summary:total:size': ['error', { maxNumericValue: 1500000 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci',
    },
  },
};
