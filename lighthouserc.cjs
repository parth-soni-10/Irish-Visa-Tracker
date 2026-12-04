/**
 * Lighthouse CI budgets for the templates that carry the traffic.
 *
 * Run against the built static tree:
 *
 *   npm run lighthouse
 *
 * The .html paths are what the static server can serve directly; production
 * routes are the same documents without the extension.
 *
 * Two budgets, because two kinds of page. A content page is static HTML: it
 * should not move at all, so CLS is 0.02. The homepage is a hydrated shell
 * (scripts/index.js replaces the static fallback), so it keeps a little room
 * while the field gate covers what a lab run cannot see.
 */
const shared = {
  'categories:performance': ['error', { minScore: 0.85 }],
  'first-contentful-paint': ['error', { maxNumericValue: 2000 }],
  'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
  'total-blocking-time': ['error', { maxNumericValue: 300 }],
  'speed-index': ['error', { maxNumericValue: 3000 }],
  'resource-summary:script:size': ['error', { maxNumericValue: 300000 }],
  'resource-summary:stylesheet:size': ['error', { maxNumericValue: 250000 }],
  'resource-summary:total:size': ['error', { maxNumericValue: 1500000 }],
  // The homepage document is ~235 KB before the build injects the static
  // freshness banner and the inlined stylesheet. Anything past this means
  // something was duplicated into the HTML rather than loaded once.
  'resource-summary:document:size': ['error', { maxNumericValue: 320000 }],
};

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
        'http://localhost/visa.html',
        'http://localhost/new-delhi-visa-decisions.html',
        'http://localhost/help.html',
        'http://localhost/dublin-visa-decisions.html',
        'http://localhost/irish-visa-decisions-today.html',
        'http://localhost/reports.html',
        'http://localhost/data-study.html',
        'http://localhost/status.html',
      ],
      settings: {
        formFactor: 'mobile',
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
            ...shared,
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
          },
        },
        {
          matchingUrlPattern: '.*',
          assertions: {
            ...shared,
            // The previous 0.1 budget would have passed the 0.842 body shift
            // the field data recorded on /help.
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.02 }],
          },
        },
      ],
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci',
    },
  },
};
