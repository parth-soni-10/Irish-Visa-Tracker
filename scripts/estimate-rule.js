/* The one date-window rule for this site.
 *
 * Both the home watch panel and the six "when will I hear" pages call this
 * file. Do not copy the arithmetic into a page or into case-watch.js: a second
 * copy is how two screens start showing different dates for the same case.
 *
 * The rule is deliberately small. It counts whole weeks from the day the
 * applicant sent the documents. It uses the top of the office's published
 * range as the single expected date, and returns the full range as well.
 * It never guesses a figure. When the office publishes no average, it returns
 * null and the caller must say so plainly.
 */
(function (root) {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function parseDay(key) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var time = Date.UTC(year, month - 1, day);
    var date = new Date(time);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return null;
    }
    return time;
  }

  function dayKey(time) {
    return new Date(time).toISOString().slice(0, 10);
  }

  function addDays(key, days) {
    var base = parseDay(key);
    if (base == null || !Number.isFinite(days)) return '';
    return dayKey(base + Math.round(days) * 86400000);
  }

  function formatDate(key) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) return '';
    var month = MONTHS[Number(match[2]) - 1];
    return month ? Number(match[3]) + ' ' + month + ' ' + match[1] : '';
  }

  function estimateDates(submitted, lowWeeks, highWeeks) {
    var low = Number(lowWeeks);
    var high = Number(highWeeks);
    if (parseDay(submitted) == null || !Number.isFinite(low) || !Number.isFinite(high)) return null;
    if (low < 0 || high < low) return null;
    return {
      low: addDays(submitted, low * 7),
      high: addDays(submitted, high * 7),
      primary: addDays(submitted, high * 7),
      lowWeeks: low,
      highWeeks: high
    };
  }

  function windowFor(submitted, office) {
    var reference = office && office.reference;
    if (!reference) return null;
    return estimateDates(submitted, reference.low_weeks, reference.high_weeks);
  }

  root.EstimateRule = {
    parseDay: parseDay,
    dayKey: dayKey,
    addDays: addDays,
    formatDate: formatDate,
    estimateDates: estimateDates,
    windowFor: windowFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
