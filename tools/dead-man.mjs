/**
 * Per-office freshness dead-man check.
 *
 * The uptime workflow and the Cloudflare Worker both run this, but only the
 * Worker is independent of GitHub's scheduler. The limit is the office's own
 * publication cadence plus one day of slack, not one flat age for every office.
 */

const DAY_MS = 86400000;

export function officeAgeDays(office, now = Date.now()) {
  const last = Date.parse(
    (office && (office.last_success_at || office.checked_at)) || ''
  );
  if (!Number.isFinite(last)) return Infinity;
  return Math.max(0, (now - last) / DAY_MS);
}

export function officeLimitDays(office) {
  const cadence = Number(office && office.cadence_days);
  return (Number.isFinite(cadence) && cadence > 0 ? cadence : 7) + 1;
}

/**
 * Offices whose last successful read is older than cadence + 1 day.
 *
 * A missing or unparsable timestamp is stale: a monitor that cannot prove a
 * recent read must not report the office as healthy.
 */
export function staleOffices(freshness, now = Date.now()) {
  return ((freshness && freshness.offices) || []).filter(
    (office) => officeAgeDays(office, now) > officeLimitDays(office)
  );
}

export function formatStaleOffice(office, now = Date.now()) {
  const age = officeAgeDays(office, now);
  const limit = officeLimitDays(office);
  const last = office && office.last_success_at ? office.last_success_at : 'never';
  const ageLabel = Number.isFinite(age) ? `${age.toFixed(1)}d` : 'unknown';
  return `${office && (office.name || office.slug) ? office.name || office.slug : 'unknown office'}: last success ${last}, age ${ageLabel} > limit ${limit}d`;
}
