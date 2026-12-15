/**
 * One rule for community wait-time figures.
 *
 * The form response and the six office pages both read summaries produced
 * here. A group below MIN_SHARES has no published middle or range: two
 * reports cannot describe an office. Do not copy this threshold into a page.
 *
 * The median is the true middle: for an even count it is the average of the
 * two middle waits, so a median can end in .5 days.
 */

export const MIN_SHARES = 10;

/** One anonymous share for one office from one browser per day. */
export const SHARE_LIMIT_PER_DAY = 1;

function sortedWaits(values) {
  return (Array.isArray(values) ? values : [])
    .map(Number)
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 1000)
    .sort((a, b) => a - b);
}

function medianOf(sorted) {
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Calculate the count, shortest, longest and true median. No publishing gate. */
export function calculateStats(values) {
  const sorted = sortedWaits(values);
  return {
    count: sorted.length,
    min: sorted.length ? sorted[0] : null,
    max: sorted.length ? sorted[sorted.length - 1] : null,
    median: medianOf(sorted),
  };
}

/**
 * Summarise a group for publication.
 *
 * status:
 *   empty - no shares
 *   few   - 1 to MIN_SHARES - 1 shares; figures are null
 *   ok    - MIN_SHARES or more shares; figures and an optional own position
 *
 * position counts the sorted waits, so below + same + above = count. When
 * ownWait is absent or invalid, position is null.
 */
export function summarise(values, ownWait) {
  const sorted = sortedWaits(values);
  const count = sorted.length;
  const base = { count, minimum: MIN_SHARES };

  if (count === 0) {
    return { ...base, status: 'empty', min: null, max: null, median: null, position: null };
  }
  if (count < MIN_SHARES) {
    return { ...base, status: 'few', min: null, max: null, median: null, position: null };
  }

  const own = Number(ownWait);
  let position = null;
  if (Number.isInteger(own) && own >= 0 && own <= 1000) {
    const below = sorted.filter((value) => value < own).length;
    const same = sorted.filter((value) => value === own).length;
    position = { below, same, above: count - below - same };
  }

  return {
    ...base,
    status: 'ok',
    min: sorted[0],
    max: sorted[count - 1],
    median: medianOf(sorted),
    position,
  };
}
