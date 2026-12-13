/**
 * Page-speed budgets for the pull-request check (desktop).
 *
 * Only the home page runs at desktop settings: it is the page most desktop
 * readers land on, and one extra run keeps the job short. The six office pages
 * are content pages and are covered by the phone run.
 *
 *   npx lhci collect --config=lighthouserc.desktop.cjs
 *
 * The desktop profile is a fast, unthrottled connection with no CPU
 * slowdown, which is why the timing floors here are tighter than the phone
 * ones. Baseline measured 2026-12-13 on the tree built from `main`.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      numberOfRuns: 1,
      url: ['http://localhost/index.html'],
      settings: {
        formFactor: 'desktop',
        screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false },
        throttling: {
          rttMs: 40,
          throughputKbps: 10240,
          cpuSlowdownMultiplier: 1,
          requestLatencyMs: 0,
          downloadThroughputKbps: 0,
          uploadThroughputKbps: 0,
        },
        chromeFlags: '--no-sandbox',
      },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.85 }],
        'categories:accessibility': ['error', { minScore: 0.9 }],
        'categories:best-practices': ['error', { minScore: 0.9 }],
        'categories:seo': ['error', { minScore: 0.9 }],
        'first-contentful-paint': ['error', { maxNumericValue: 2000 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 3000 }],
        'total-blocking-time': ['error', { maxNumericValue: 400 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'speed-index': ['error', { maxNumericValue: 3000 }],
        'resource-summary:document:size': ['error', { maxNumericValue: 320000 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/desktop',
    },
  },
};
