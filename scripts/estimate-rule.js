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

  /* Calendar months keep their day where the month is long enough, and clamp
   * at the end of a shorter month. One month from 31 January is 28/29 February,
   * not a week count. */
  function addMonths(key, months) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    var count = Number(months);
    if (!match || !Number.isFinite(count)) return '';
    var year = Number(match[1]);
    var month = Number(match[2]) - 1;
    var day = Number(match[3]);
    var base = new Date(Date.UTC(year, month, 1));
    var target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + Math.round(count), 1));
    var last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    return dayKey(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, last)));
  }

  /* Read the office's own words. A range can be "6-8 weeks", "within 6 to 8
   * weeks" or "up to 3 months". Months stay months: this function never turns
   * them into a week count. Open-ended values ("24 months plus", "12+")
   * return openEnded and produce no window. A text with no numbers returns
   * null, so the caller can say plainly that no range is published. */
  function parseOfficialWords(text) {
    var words = String(text == null ? '' : text).trim();
    if (!words) return null;
    var value = words.toLowerCase().replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim();
    if (/\bplus\b|\d\s*\+/.test(value)) {
      return { words: words, unit: '', lowAmount: null, highAmount: null, openEnded: true, noWeekCount: false };
    }
    var qualifier = '';
    if (/^up to\s+/.test(value)) qualifier = 'up to';
    else if (/^within\s+/.test(value)) qualifier = 'within';
    else if (/^(about|around|approximately|approx\.?)\s+/.test(value)) qualifier = 'about';
    value = value.replace(/^(up to|within|about|around|approximately|approx\.?)\s+/, '');
    var match = /^(\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*(\d+(?:\.\d+)?))?\s*(working days?|weeks?|months?|days?)\b/.exec(value);
    if (!match) return null;
    var unit = 'days';
    if (/working/.test(match[3])) unit = 'working-days';
    else if (/^week/.test(match[3])) unit = 'weeks';
    else if (/^month/.test(match[3])) unit = 'months';
    var low = Number(match[1]);
    var high = match[2] == null ? low : Number(match[2]);
    if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) return null;
    if (qualifier === 'up to') low = 0;
    return {
      words: words,
      unit: unit,
      lowAmount: low,
      highAmount: high,
      fromSubmission: qualifier === 'up to',
      hasRange: qualifier === 'up to' || match[2] != null,
      noWeekCount: unit === 'months',
      openEnded: false,
      qualifier: qualifier
    };
  }

  function addAmount(key, amount, unit) {
    var value = Number(amount);
    if (parseDay(key) == null || !Number.isFinite(value)) return '';
    if (unit === 'months') return addMonths(key, value);
    var days = unit === 'weeks' ? value * 7
      : unit === 'working-days' ? value / 5 * 7
        : value;
    return addDays(key, days);
  }

  /* A date range from parsed official words. Weeks and working days count in
   * days; months count in calendar months and keep noWeekCount set. */
  function estimateWords(submitted, parsed) {
    if (!parsed || parsed.openEnded) return null;
    if (parseDay(submitted) == null) return null;
    var low = addAmount(submitted, parsed.lowAmount, parsed.unit);
    var high = addAmount(submitted, parsed.highAmount, parsed.unit);
    if (!low || !high || high < low) return null;
    return {
      low: low,
      high: high,
      primary: high,
      words: parsed.words,
      unit: parsed.unit,
      lowAmount: parsed.lowAmount,
      highAmount: parsed.highAmount,
      noWeekCount: parsed.noWeekCount,
      single: low === high,
      fromSubmission: parsed.fromSubmission
    };
  }

  /* Find the office's own row for a visa type. The reference row stays the
   * single Visit figure used by windowFor(). A second figure for the same type
   * is ambiguous: return it, but never pick one. */
  function categoryFigureFor(office, visaType) {
    if (!office) return null;
    var type = String(visaType || '');
    if (office.reference && visaTypeFor(office.reference.category) === type) {
      return {
        reference: true,
        ambiguous: false,
        category: String(office.reference.category || ''),
        text: String(office.reference.text || ''),
        range: parseOfficialWords(office.reference.text)
      };
    }
    var rows = Array.isArray(office.categories) ? office.categories : [];
    var matches = [];
    rows.forEach(function (row) {
      if (!row || visaTypeFor(row.name) !== type) return;
      matches.push({ category: String(row.name || ''), text: String(row.text || '') });
    });
    if (!matches.length) return null;
    var texts = [];
    matches.forEach(function (row) {
      if (texts.indexOf(row.text) === -1) texts.push(row.text);
    });
    if (texts.length > 1) {
      return {
        reference: false,
        ambiguous: true,
        category: matches[0].category,
        text: texts.join('; '),
        texts: texts,
        range: null
      };
    }
    return {
      reference: false,
      ambiguous: false,
      category: matches[0].category,
      text: matches[0].text,
      range: parseOfficialWords(matches[0].text)
    };
  }

  /* A window from the office's own words for a non-reference visa type. It
   * returns null when the type has no row, the row is open-ended, or the text
   * names no range. The caller must then say plainly why no window is shown. */
  function wordsWindowFor(submitted, office, visaType) {
    var figure = categoryFigureFor(office, visaType);
    if (!figure || figure.reference || figure.ambiguous || !figure.range) return null;
    var window = estimateWords(submitted, figure.range);
    if (!window) return null;
    window.category = figure.category;
    window.officialText = figure.text;
    return window;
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
    addMonths: addMonths,
    estimateDates: estimateDates,
    parseOfficialWords: parseOfficialWords,
    estimateWords: estimateWords,
    categoryFigureFor: categoryFigureFor,
    wordsWindowFor: wordsWindowFor,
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
