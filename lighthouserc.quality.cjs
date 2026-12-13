/**
 * Web quality scores for the pull-request check.
 *
 * The timing run in `lighthouserc.phone.cjs` keeps performance only, because
 * the accessibility, best-practices and SEO categories inject axe-core into the
 * page and inflate its blocking time. This run carries those three categories
 * and asserts only their scores, so each number comes from the measurement that
 * suits it.
 *
 *   npx lhci collect --config=lighthouserc.quality.cjs
 *
 * Baseline measured 2026-12-13 on the tree built from main: accessibility 100,
 * best practices 96 and SEO 100 on the home page and the six office pages. The
 * floor of 90 leaves room for one new failing audit without hiding a real drop.
 */
module.exports = {
  ci: {
    collect: {
      staticDistDir: './.pages-dist',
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
        onlyCategories: ['accessibility', 'best-practices', 'seo'],
        chromeFlags: '--no-sandbox',
      },
    },
    assert: {
      assertions: {
        'categories:accessibility': ['error', { minScore: 0.9 }],
        'categories:best-practices': ['error', { minScore: 0.9 }],
        'categories:seo': ['error', { minScore: 0.9 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci/quality',
    },
  },
};
