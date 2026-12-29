import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  PRIORITY_ROUTES,
  assessBotResponse,
  auditSearchBots,
  defaultAuditPaths,
  findMissingLinks,
  isExpectedRedirect,
  officeRoutes,
  requiredInternalLinks,
} from '../tools/qa/audit-search-bots.mjs';

test("a normal HTML response passes the bot check (+2 more)", async () => {
  await (async () => {
  const result = assessBotResponse({
    pathname: '/irish-visa-decisions-today',
    status: 200,
    contentType: 'text/html; charset=utf-8',
    cfMitigated: '',
    body: '<!doctype html><html><body>Decisions</body></html>',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
})();
  await (async () => {
  const result = assessBotResponse({
    pathname: '/',
    status: 403,
    contentType: 'text/html',
    cfMitigated: 'challenge',
    body: '<html><title>Just a moment...</title></html>',
  });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.includes('Cloudflare challenge')));
})();
  await (async () => {
  const sitemap = assessBotResponse({
    pathname: '/sitemap.xml',
    status: 200,
    contentType: 'text/html',
    cfMitigated: '',
    body: '<html>not a sitemap</html>',
  });
  assert.equal(sitemap.ok, false);
  assert.ok(sitemap.issues.some((issue) => issue.includes('content type')));
  assert.ok(sitemap.issues.some((issue) => issue.includes('urlset')));

  const key = assessBotResponse({
    pathname: '/abc123.txt',
    status: 200,
    contentType: 'text/plain',
    cfMitigated: '',
    body: 'wrong-key\n',
    key: 'abc123',
  });
  assert.equal(key.ok, false);
  assert.ok(key.issues.some((issue) => issue.includes('does not match')));
})();
});

test("a redirect is reported even when the final response is 200 (+2 more)", async () => {
  await (async () => {
  const report = await auditSearchBots({
    base: 'https://example.test',
    paths: ['/'],
    bots: [{ name: 'Bingbot', userAgent: 'test-bingbot' }],
    key: '',
    fetchImpl: async () => {
      const response = new Response('<html><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
      Object.defineProperty(response, 'redirected', { value: true });
      Object.defineProperty(response, 'url', { value: 'https://elsewhere.test/' });
      return response;
    },
  });
  assert.equal(report.failures.length, 1);
  assert.ok(report.failures[0].issues.some((issue) => issue.includes('redirected to https://elsewhere.test/')));
})();
  await (async () => {
  const routes = ['/new-delhi-visa-decisions', '/beijing-visa-decisions'];
  assert.deepEqual(requiredInternalLinks('/', routes), routes);
  assert.deepEqual(
    requiredInternalLinks('/new-delhi-visa-decisions', routes),
    ['/beijing-visa-decisions', '/irish-visa-decisions-today'],
  );
  assert.deepEqual(requiredInternalLinks('/about', routes), []);
  assert.deepEqual(requiredInternalLinks('/', []), []);

  const html = '<a href="/new-delhi-visa-decisions">New Delhi</a>';
  assert.deepEqual(findMissingLinks(html, routes), ['/beijing-visa-decisions']);
  // The markdown alternate is not the page link Googlebot needs to follow.
  assert.equal(findMissingLinks('<a href="/new-delhi-visa-decisions.md">md</a>', ['/new-delhi-visa-decisions']).length, 1);
})();
  await (async () => {
  const report = await auditSearchBots({
    base: 'https://example.test',
    paths: ['/'],
    bots: [{ name: 'Googlebot', userAgent: 'test-googlebot' }],
    key: '',
    routes: ['/new-delhi-visa-decisions'],
    fetchImpl: async () => new Response(
      '<html><body><script>const links=["/new-delhi-visa-decisions"]</script></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } },
    ),
  });
  assert.equal(report.failures.length, 1);
  assert.ok(report.failures[0].issues.some((issue) => issue.includes('missing crawlable link to /new-delhi-visa-decisions')));
  assert.deepEqual(report.failures[0].missingLinks, ['/new-delhi-visa-decisions']);
})();
});

test("the audited office list comes from the manifest (+1 more)", async () => {
  await (async () => {
  const manifest = JSON.parse(await readFile(new URL('../data/data_manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(
    officeRoutes(),
    manifest.offices.map((office) => `/${office.slug}-visa-decisions`),
  );
})();
  await (async () => {
  const seen = [];
  const report = await auditSearchBots({
    base: 'https://example.test',
    paths: ['/', '/sitemap.xml'],
    bots: [
      { name: 'Bingbot', userAgent: 'test-bingbot' },
      { name: 'YandexBot', userAgent: 'test-yandexbot' },
    ],
    key: '',
    fetchImpl: async (url, options) => {
      seen.push({ url, userAgent: options.headers['user-agent'] });
      if (url.endsWith('/sitemap.xml')) {
        return new Response('<urlset><url><loc>https://example.test/</loc></url></urlset>', {
          status: 200,
          headers: { 'content-type': 'application/xml' },
        });
      }
      return new Response('<html><body>ok</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    },
  });
  assert.equal(report.failures.length, 0);
  assert.equal(report.results.length, 4);
  assert.deepEqual(seen.map((item) => item.userAgent), ['test-bingbot', 'test-bingbot', 'test-yandexbot', 'test-yandexbot']);
})();
});

test("the default bot audit covers the sitemap index, live children and the priority queue", () => {
  const paths = defaultAuditPaths('');
  for (const route of [
    '/sitemap.xml',
    '/sitemap-offices.xml',
    '/sitemap-pages.xml',
    '/sitemap-decisions.xml',
  ]) {
    assert.ok(paths.includes(route), `bot audit is missing ${route}`);
  }
  assert.ok(!paths.includes('/sitemap-reports.xml'), 'the empty dated-report sitemap is not audited');
  assert.deepEqual(PRIORITY_ROUTES, [
    '/irish-visa-decisions-today',
    '/daily-summaries',
    '/visa-processing-times',
    '/stamp-1g-processing-dates',
    '/monthly-report',
    '/reports',
  ]);
  for (const route of PRIORITY_ROUTES) {
    assert.ok(paths.includes(route), `bot audit is missing ${route}`);
  }
});

test("the intentional all-pages redirect is not a bot failure", async () => {
  assert.equal(isExpectedRedirect('/all-pages', 'https://example.test/', 'https://example.test'), true);
  assert.equal(isExpectedRedirect('/all-pages', 'https://evil.example/', 'https://example.test'), false);
  assert.equal(isExpectedRedirect('/all-pages', 'https://example.test/elsewhere', 'https://example.test'), false);
  assert.equal(isExpectedRedirect('/after-approval', 'https://example.test/', 'https://example.test'), false);

  const report = await auditSearchBots({
    base: 'https://example.test',
    paths: ['/all-pages'],
    bots: [{ name: 'Googlebot', userAgent: 'test-googlebot' }],
    key: '',
    fetchImpl: async () => {
      const response = new Response('<html><body>Home</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
      Object.defineProperty(response, 'redirected', { value: true });
      Object.defineProperty(response, 'url', { value: 'https://example.test/' });
      return response;
    },
  });
  assert.equal(report.failures.length, 0);
});

test("noindex responses fail the bot check unless the route is intentionally excluded", () => {
  const base = {
    pathname: '/new-delhi-visa-decisions',
    status: 200,
    contentType: 'text/html; charset=utf-8',
    cfMitigated: '',
    body: '<html><body>Decisions</body></html>',
  };
  const header = assessBotResponse({ ...base, xRobotsTag: 'noindex, follow' });
  assert.equal(header.ok, false);
  assert.ok(header.issues.some((issue) => issue.includes('noindex')));

  const meta = assessBotResponse({
    ...base,
    body: '<html><head><meta name="robots" content="noindex, follow"></head><body>Decisions</body></html>',
  });
  assert.equal(meta.ok, false);
  assert.ok(meta.issues.some((issue) => issue.includes('noindex')));

  const visa = assessBotResponse({ ...base, pathname: '/visa', xRobotsTag: 'noindex, follow' });
  assert.equal(visa.ok, true);
});
