/**
 * Cloudflare Pages injects the Web Analytics beacon at the edge while the Pages
 * project has Web Analytics enabled. The repository contains no snippet of its
 * own, so a page with no `beacon.min.js` means that project-level toggle is off
 * or the RUM site is no longer linked to the project. Without this check the
 * field gate silently starves: on 4 December 2026 the last beaconed pageview
 * was 16:55 UTC and every later visit went unmeasured.
 *
 * The RUM site's `auto_install` field is NOT the switch. On 8 December the
 * tracker's site record was identical in every configuration field to three
 * other Pages sites in the same account that all served the beacon, and all
 * four report `auto_install: false`.
 *
 * Read-only: nothing here changes the site or the Pages project.
 */
const CLOUDFLARE_BEACON = /static\.cloudflareinsights\.com\/beacon\.min\.js/gi;
const BEACON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const BEACON_FIX_HINT = 'Enable Web Analytics for the Pages project: Workers & Pages -> irishvisaupdatetracker ' +
  '-> Metrics -> Web Analytics (enable it, or re-link the RUM site), then redeploy. Do not add the manual snippet while ' +
  'the Pages project is injecting it: that double-counts pageviews';

/** How many beacon tags the HTML carries. Two would double-count pageviews. */
export function cloudflareBeaconCount(html) {
  return (String(html || '').match(CLOUDFLARE_BEACON) || []).length;
}

export function hasCloudflareBeacon(html) {
  return cloudflareBeaconCount(html) > 0;
}

/**
 * The one beacon rule both the deploy check and the tests read.
 *
 * `missing` is not fatal: only the dashboard can restore injection, and the
 * deploy that carries the fix must stay green. `duplicate` is fatal: Pages is
 * already injecting one, so a second tag is a repository mistake that
 * double-counts every visitor.
 */
export function beaconPolicy(count) {
  const tags = Number.isFinite(count) ? count : 0;
  if (tags === 1) return { state: 'present', present: true, fatal: false };
  if (tags > 1) {
    return {
      state: 'duplicate',
      present: true,
      fatal: true,
      detail: tags + ' beacon tags; Pages injects one already, so remove the manual snippet',
    };
  }
  return { state: 'missing', present: false, fatal: false, detail: 'MISSING; ' + BEACON_FIX_HINT };
}

/**
 * The `--check` verdict. A missing beacon starves the field gate; an unreadable
 * probe clears nothing either, so both fail the check.
 */
export function beaconVerdict({ present = false, error = null, registered = null } = {}) {
  if (error) return { ok: false, text: `Beacon: UNREADABLE — ${error}` };
  if (present) return { ok: true, text: 'Beacon: present — Pages is injecting the Web Analytics beacon.' };
  if (registered === false) {
    return {
      ok: false,
      text: 'Beacon: MISSING — no Web Analytics site is registered for this host, so no beacon can be injected. ' +
        `Register the host (Web Analytics -> Add a site) or correct its rule. ${BEACON_FIX_HINT}.`,
    };
  }
  // Only claim the RUM site is innocent when the probed host matched one.
  const cause = registered === true
    ? 'The RUM site record matches other Pages sites in this account that still inject, so the RUM site is not the cause. '
    : '';
  return {
    ok: false,
    text: 'Beacon: MISSING — Pages is not injecting the Web Analytics beacon, so no field rows arrive. ' +
      cause + `${BEACON_FIX_HINT}.`,
  };
}

export async function fetchBeacon(origin, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const url = new URL(origin);
  url.searchParams.set('__beacon_check', Date.now().toString(36));
  const response = await fetchImpl(url, {
    headers: { accept: 'text/html', 'user-agent': BEACON_UA },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return hasCloudflareBeacon(html);
}
