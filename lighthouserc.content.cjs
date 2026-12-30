/**
 * Phone performance budgets for the live content pages measured on 2026-12-30.
 *
 *   npx lhci collect --config=lighthouserc.content.cjs
 *
 * Covers the three pages that are not in the office/home budgets: /check,
 * /data-study and one daily decisions page. Each page runs twice and the
 * assertions use the median run, matching the live audit method.
 *
 * Measured live medians before the fixes on 2026-12-30 (412x823, mobile
 * throttling, performance only):
 *
 *   page                    performance  FCP     LCP     TBT   CLS    SI
 *   /check                  99           1.22 s  1.22 s  107   0      1.22 s
 *   /data-study             98           1.19 s  1.19 s  165   0.017  1.22 s
 *   /decisions/2026-12-22   99           0.97 s  0.97 s  129   0      0.97 s
 *
 * The limits below are set from those real numbers with enough room for a
 * shared CI runner while still catching a real regression.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
      numberOfRuns: 2,
      url: [
        'http://localhost/check.html',
        'http://localhost/data-study.html',
        'http://localhost/decisions/2026-12-22.html',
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
        'categories:performance': ['error', { minScore: 0.9 }],
        'first-contentful-paint': ['error', { maxNumericValue: 2200 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2200 }],
        'total-blocking-time': ['error', { maxNumericValue: 200 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.02 }],
        'speed-index': ['error', { maxNumericValue: 2200 }],
        'resource-summary:document:size': ['error', { maxNumericValue: 320000 }],
        // /data-study used to load Chart.js (about 67 KB compressed) before
        // first paint. Keep its initial scripts under this limit so the chart
        // library cannot silently return to the critical path.
        'resource-summary:script:size': ['error', { maxNumericValue: 60000 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/content',
    },
  },
};
