/**
 * The site's canonical origin.
 *
 * Every generated canonical, Open Graph URL, JSON-LD @id and sitemap entry
 * should come from here. The default is the current pages.dev deployment;
 * setting `SITE_ORIGIN` during a build moves all generated output to a custom
 * domain without a second code change.
 *
 *   SITE_ORIGIN=https://example.ie npm run build
 *
 * An invalid value fails the run. A mistyped custom domain must not fall back
 * to the pages.dev origin in silence and publish canonicals to the old host.
 */

export const DEFAULT_SITE_ORIGIN = 'https://irishvisaupdatetracker.pages.dev';

export function siteOrigin(env = process.env) {
  const raw = String(env.SITE_ORIGIN || env.SITE_URL || '').trim();
  if (!raw) return DEFAULT_SITE_ORIGIN;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`SITE_ORIGIN is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`SITE_ORIGIN must be an https origin with no path, query or credentials: ${raw}`);
  }
  return url.origin;
}

export const SITE_ORIGIN = siteOrigin();
