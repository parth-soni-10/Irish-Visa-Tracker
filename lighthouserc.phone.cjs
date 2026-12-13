/**
 * Page-speed budgets for the pull-request check (phone).
 *
 * The Lighthouse workflow runs this against the built tree, so it measures the
 * exact files the deploy uploads:
 *
 *   npx lhci collect --config=lighthouserc.phone.cjs
 *
 * Seven pages: the home page and the six office pages. Phone first, because
 * most readers arrive on a phone. The baseline numbers below were measured on
 * 2026-12-13 against the tree built from `main`; the floor sits below them so a
 * noisy runner does not turn the check red, while a real drop still fails.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      // One run per page keeps the job inside its five-minute budget. The
      // floor below carries the noise margin that a median-of-three would
      // otherwise supply.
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
            'categories:accessibility': ['error', { minScore: 0.9 }],
            'categories:best-practices': ['error', { minScore: 0.9 }],
            'categories:seo': ['error', { minScore: 0.9 }],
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
            'categories:accessibility': ['error', { minScore: 0.9 }],
            'categories:best-practices': ['error', { minScore: 0.9 }],
            'categories:seo': ['error', { minScore: 0.9 }],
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
