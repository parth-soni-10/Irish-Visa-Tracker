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
 *
 * A figure belongs to one visa type. figureFor() names that type and says
 * whether it matches the visitor's type; windowFor() returns a window only
 * when the two match. Never present the Visit row as a Study time.
 */
(function (root) {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var VISA_TYPES = [
    { key: 'study', label: 'Study' },
    { key: 'visit', label: 'Visit / Tourist' },
    { key: 'business', label: 'Business / Conference' },
    { key: 'employment', label: 'Employment / Work' },
    { key: 'join-family', label: 'Join Family' },
    { key: 'other', label: 'Other' }
  ];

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

  /* The site's visa type for an office's published category name. */
  function visaTypeFor(category) {
    var value = String(category || '').toLowerCase();
    if (value.indexOf('visit') > -1 || value.indexOf('tourist') > -1) return 'visit';
    if (value.indexOf('study') > -1) return 'study';
    if (value.indexOf('business') > -1 || value.indexOf('conference') > -1) return 'business';
    if (value.indexOf('employ') > -1 || value.indexOf('work') > -1) return 'employment';
    if (value.indexOf('family') > -1) return 'join-family';
    return 'other';
  }

  function visaLabel(type) {
    for (var i = 0; i < VISA_TYPES.length; i += 1) {
      if (VISA_TYPES[i].key === type) return VISA_TYPES[i].label;
    }
    return '';
  }

  function isVisaType(type) {
    return Boolean(visaLabel(type));
  }

  /* "6-8 weeks" reads as "6 to 8 weeks" beside the type it belongs to. */
  function figureText(figure) {
    var text = String((figure && figure.text) || '');
    return text.replace(/^(\d+)\s*[-\u2013]\s*(\d+)\s+(.+)$/, '$1 to $2 $3');
  }

  /* The office's published figure and the visa type it is for. */
  function figureFor(office, visaType) {
    var reference = office && office.reference;
    if (!reference) return null;
    var low = Number(reference.low_weeks);
    var high = Number(reference.high_weeks);
    if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return null;
    var type = visaTypeFor(reference.category);
    return {
      visaType: type,
      category: String(reference.category || ''),
      text: String(reference.text || ''),
      lowWeeks: low,
      highWeeks: high,
      matches: type === String(visaType || '')
    };
  }

  /* "Visit applications: 6 to 8 weeks". Empty when no figure is published. */
  function figureLabel(office, visaType) {
    var figure = figureFor(office, visaType);
    if (!figure) return '';
    return figure.category + ' applications: ' + figureText(figure);
  }

  /* A window only for the type the published figure belongs to. */
  function windowFor(submitted, office, visaType) {
    var figure = figureFor(office, visaType);
    if (!figure || !figure.matches) return null;
    return estimateDates(submitted, figure.lowWeeks, figure.highWeeks);
  }

  root.EstimateRule = {
    parseDay: parseDay,
    dayKey: dayKey,
    addDays: addDays,
    formatDate: formatDate,
    estimateDates: estimateDates,
    windowFor: windowFor,
    visaTypes: function () { return VISA_TYPES.map(function (type) { return { key: type.key, label: type.label }; }); },
    visaTypeFor: visaTypeFor,
    visaLabel: visaLabel,
    isVisaType: isVisaType,
    figureText: figureText,
    figureFor: figureFor,
    figureLabel: figureLabel
  };
})(typeof window !== 'undefined' ? window : globalThis);
