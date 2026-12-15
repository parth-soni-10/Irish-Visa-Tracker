/**
 * Merge the latest weekly report into an office's cumulative archive.
 *
 * Abu Dhabi, Abuja and Ankara publish one weekly PDF at a time, while their
 * checked-in JSON files keep every report date. Application numbers are stable,
 * so the latest row wins when a number is published again.
 */
export function mergeDecisionHistory(existing, incoming) {
  const byKey = new Map();
  const keyByNumber = new Map();

  const keyFor = (row) => {
    const number = String(row && row.number != null ? row.number : '').trim();
    if (!number) return null;
    return `${String(row && row.date || '')}|${number}`;
  };

  for (const row of Array.isArray(existing) ? existing : []) {
    const key = keyFor(row);
    if (!key) continue;
    byKey.set(key, row);
    keyByNumber.set(String(row.number).trim(), key);
  }
  for (const row of Array.isArray(incoming) ? incoming : []) {
    const key = keyFor(row);
    if (!key) continue;
    const number = String(row.number).trim();
    const previousKey = keyByNumber.get(number);
    // A number is stable across reports. If the same number reappears under a
    // new date, move it rather than keeping both rows; independent copies of
    // the same (date, number) still collapse to one.
    if (previousKey && previousKey !== key) byKey.delete(previousKey);
    byKey.set(key, row);
    keyByNumber.set(number, key);
  }

  return [...byKey.values()].sort((a, b) => {
    const date = String(a && a.date || '').localeCompare(String(b && b.date || ''));
    if (date) return date;
    return String(a && a.number || '').localeCompare(String(b && b.number || ''), undefined, {
      numeric: true,
    });
  });
}
