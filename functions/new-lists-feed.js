/**
 * The feed of newest decision lists, one item per office.
 *
 * `/feed.xml` is the official-file feed: one item per published report, linked
 * to the office's own file. This is the other feed the site needs after the
 * December 2026 spam update: a short feed of what each office last published,
 * newest first, linked to the office page a reader can use. It reads the same
 * freshness data the office pages read, so an item can never disagree with the
 * page it links to.
 */

const DEFAULT_SITE = 'https://irishvisaupdatetracker.pages.dev';
const LONG_DATE = new Intl.DateTimeFormat('en-IE', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

function longDate(value) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? String(value) : LONG_DATE.format(date);
}

function num(value) {
  return Number(value || 0).toLocaleString('en-IE');
}

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function officeRoute(office) {
  return `/${office.slug}-visa-decisions`;
}

export function buildNewListsFeed(freshness, { baseUrl = DEFAULT_SITE } = {}) {
  const offices = (Array.isArray(freshness && freshness.offices) ? freshness.offices : [])
    .filter((office) => office && office.slug && office.report_date && office.decisions != null)
    .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date))
      || String(a.name || a.slug).localeCompare(String(b.name || b.slug)));
  const entries = offices.map((office) => {
    const reportDate = String(office.report_date).slice(0, 10);
    return {
      id: `new-lists:${office.slug}:${reportDate}`,
      office: office.name || office.slug,
      slug: office.slug,
      report_date: reportDate,
      decisions: Number(office.decisions) || 0,
      url: `${baseUrl}${officeRoute(office)}`,
    };
  });
  const newest = entries.length ? entries[0].report_date : null;
  return { base_url: baseUrl, newest_report_date: newest, entries };
}

function itemTitle(entry) {
  return `${entry.office}: ${num(entry.decisions)} decisions, report dated ${longDate(entry.report_date)}`;
}

function itemDescription(entry) {
  return `Office: ${entry.office}. Report date: ${longDate(entry.report_date)}. `
    + `Decisions in the list: ${num(entry.decisions)}. `
    + `Open the ${entry.office} office page: ${entry.url}`;
}

export function buildNewListsRss(feed) {
  const base = feed.base_url;
  const items = feed.entries.map((entry) => [
    '    <item>',
    `      <title>${xmlEscape(itemTitle(entry))}</title>`,
    `      <link>${xmlEscape(entry.url)}</link>`,
    `      <guid isPermaLink="false">${xmlEscape(entry.id)}</guid>`,
    `      <pubDate>${xmlEscape(new Date(`${entry.report_date}T00:00:00Z`).toUTCString())}</pubDate>`,
    `      <category>${xmlEscape(entry.office)}</category>`,
    `      <description>${xmlEscape(itemDescription(entry))}</description>`,
    '    </item>',
  ].join('\n')).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Irish visa newest decision lists, by office</title>',
    `    <link>${xmlEscape(`${base}/irish-visa-decisions-today`)}</link>`,
    '    <description>Newest published decision list per Irish visa office, newest first, with its report date and decision count.</description>',
    '    <language>en</language>',
    `    <lastBuildDate>${xmlEscape(new Date(`${feed.newest_report_date || '1970-01-01'}T00:00:00Z`).toUTCString())}</lastBuildDate>`,
    `    <atom:link href="${xmlEscape(`${base}/feed`)}" rel="self" type="application/rss+xml"/>`,
    items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

async function loadJson(env, request, path) {
  const url = new URL(path, request.url);
  try {
    if (env && env.ASSETS) {
      const response = await env.ASSETS.fetch(new Request(url, { headers: { Accept: 'application/json' } }));
      if (response.ok) return await response.json();
    }
  } catch (error) {
    console.warn(`New lists feed asset read failed for ${path}:`, error.message);
  }
  try {
    const response = await fetch(url);
    if (response.ok) return await response.json();
  } catch (error) {
    console.warn(`New lists feed fetch failed for ${path}:`, error.message);
  }
  return null;
}

export async function newListsFeedResponse(env, request) {
  const freshness = await loadJson(env, request, '/data/freshness.json');
  const baseUrl = env.APP_BASE_URL || new URL(request.url).origin;
  const body = buildNewListsRss(buildNewListsFeed(freshness, { baseUrl }));
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=900, s-maxage=900',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
