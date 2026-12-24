/* Watch one application in this browser.
 *
 * The number, office, visa type and posting date are stored in localStorage
 * only. The script never puts the number in a URL, the page title, a meta tag
 * or an analytics call. It reads the office's public decision file and the published
 * processing times, compares them with what this browser saw last time, and
 * shows what changed. Nothing is sent to the tracker's server. */
(function (root) {
  'use strict';

  var KEY = 'visa-case-watch';
  var FIGURES_URL = '/data/processing-times.json';
  var FRESHNESS_URL = '/data/freshness.json';
  var OFFICES = [
    { slug: 'new-delhi', name: 'New Delhi' },
    { slug: 'beijing', name: 'Beijing' },
    { slug: 'dublin', name: 'Dublin' },
    { slug: 'abu-dhabi', name: 'Abu Dhabi' },
    { slug: 'abuja', name: 'Abuja' },
    { slug: 'ankara', name: 'Ankara' }
  ];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var figuresPromise = null;
  var paintToken = 0;
  var shownChange = null;
  var shownKey = '';

  function digits(value) {
    return String(value == null ? '' : value).replace(/\D/g, '');
  }

  function normalizeNumber(value) {
    var clean = digits(value);
    return /^0+$/.test(clean) ? clean : clean.replace(/^0+/, '');
  }

  function officeName(slug) {
    for (var i = 0; i < OFFICES.length; i += 1) {
      if (OFFICES[i].slug === slug) return OFFICES[i].name;
    }
    return String(slug || '');
  }

  function validOffice(slug) {
    for (var i = 0; i < OFFICES.length; i += 1) {
      if (OFFICES[i].slug === slug) return true;
    }
    return false;
  }

  function parseDay(key) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) return null;
    var time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isFinite(time) ? time : null;
  }

  function dayKey(time) {
    return new Date(time).toISOString().slice(0, 10);
  }

  function todayKey(now) {
    var value = now == null ? Date.now() : now;
    return dayKey(value instanceof Date ? value.getTime() : Number(value));
  }

  function formatDate(key) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) return '';
    var month = MONTHS[Number(match[2]) - 1];
    return month ? Number(match[3]) + ' ' + month + ' ' + match[1] : '';
  }

  function maskNumber(value) {
    var clean = normalizeNumber(value);
    return clean.length > 4 ? '\u2022\u2022\u2022\u2022 ' + clean.slice(-4) : clean;
  }

  // One shared rule with the office "when will I hear" pages. Never copy the
  // arithmetic here; see scripts/estimate-rule.js.
  function estimateDates(submitted, lowWeeks, highWeeks) {
    if (!root.EstimateRule) return null;
    return root.EstimateRule.estimateDates(submitted, lowWeeks, highWeeks);
  }

  // A window is returned only for the visa type its published figure names.
  function windowFor(submitted, office, visaType) {
    if (!root.EstimateRule) return null;
    return root.EstimateRule.windowFor(submitted, office, visaType);
  }

  /* Compare the office view stored in this browser with the one just loaded.
   * Returns null when nothing a reader should be told about has changed. */
  function detectChange(name, previous, current) {
    if (!current || typeof current !== 'object') return null;
    var before = previous && typeof previous === 'object' ? previous : null;
    var beforeWeeks = before && typeof before.weeks === 'number' ? before.weeks : null;
    var afterWeeks = typeof current.weeks === 'number' ? current.weeks : null;

    if (beforeWeeks != null && afterWeeks != null && beforeWeeks !== afterWeeks) {
      return {
        kind: 'figure',
        text: 'New figures today: ' + name + ' is now ' + afterWeeks +
          ' weeks, was ' + beforeWeeks + '.'
      };
    }

    var beforeReport = before && before.reportDate ? String(before.reportDate).slice(0, 10) : '';
    var afterReport = current.reportDate ? String(current.reportDate).slice(0, 10) : '';
    if (beforeReport && afterReport && afterReport > beforeReport) {
      return {
        kind: 'report',
        text: 'New office file: ' + formatDate(afterReport) + ' (was ' + formatDate(beforeReport) + ').' +
          (afterWeeks != null ? ' The published time is still ' + afterWeeks + ' weeks.' : '')
      };
    }
    return null;
  }

  function matchDecision(number, rows) {
    var wanted = normalizeNumber(number);
    if (!wanted) return null;
    for (var i = 0; i < (rows || []).length; i += 1) {
      var row = rows[i];
      var rowNumber = '';
      var date = '';
      var decision = '';
      if (Array.isArray(row)) {
        date = row[0];
        rowNumber = row[1];
        decision = row[2];
      } else if (row && typeof row === 'object') {
        date = row.date;
        rowNumber = row.number || row.application_number || row.irl;
        decision = row.decision;
      } else {
        continue;
      }
      if (normalizeNumber(rowNumber) === wanted) {
        return { date: String(date || '').slice(0, 10), decision: String(decision || '') };
      }
    }
    return null;
  }

  function decisionsFromPayload(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.decisions)) return payload.decisions;
    return [];
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function readCase() {
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || typeof raw !== 'object') return null;
      var number = normalizeNumber(raw.number);
      if (!number || number.length < 6 || number.length > 12) return null;
      if (!validOffice(raw.office)) return null;
      if (!parseDay(raw.submitted)) return null;
      // Older saves did not ask for a visa type. They were always shown the
      // Visit row, so keep that type and label it plainly.
      var visa = String(raw.visa || '');
      if (!root.EstimateRule || !root.EstimateRule.isVisaType(visa)) visa = 'visit';
      return {
        number: number,
        office: raw.office,
        visa: visa,
        submitted: String(raw.submitted).slice(0, 10),
        weeks: typeof raw.weeks === 'number' ? raw.weeks : null,
        lowWeeks: typeof raw.lowWeeks === 'number' ? raw.lowWeeks : null,
        reportDate: raw.reportDate ? String(raw.reportDate).slice(0, 10) : '',
        checkedAt: raw.checkedAt || ''
      };
    } catch (error) {
      return null;
    }
  }

  function writeCase(value) {
    try {
      localStorage.setItem(KEY, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function forgetCase() {
    try { localStorage.removeItem(KEY); } catch (error) { /* private mode */ }
  }

  function caseKey(item) {
    return item ? item.office + '|' + item.number + '|' + item.submitted : '';
  }

  function fetchJson(url, cacheMode) {
    return fetch(url, { cache: cacheMode || 'no-store' }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    });
  }

  function loadFigures() {
    if (!figuresPromise) {
      figuresPromise = fetchJson(FIGURES_URL).catch(function () {
        figuresPromise = null;
        return null;
      });
    }
    return figuresPromise;
  }

  // freshness.js also reads this file. One shared promise keeps the page to a
  // single request, the same rule that removed the duplicate /status fetch.
  function loadFreshness() {
    if (!root.__freshnessPayload) {
      root.__freshnessPayload = fetch(FRESHNESS_URL, { cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      });
      root.__freshnessPayload.catch(function () { root.__freshnessPayload = null; });
    }
    return root.__freshnessPayload;
  }

  function officeFreshness(payload, slug) {
    var offices = (payload && payload.offices) || [];
    for (var i = 0; i < offices.length; i += 1) {
      if (offices[i] && offices[i].slug === slug) return offices[i];
    }
    return null;
  }

  function decisionFileFor(slug) {
    return slug === 'new-delhi' ? '/data/visa_decisions.json' : '/data/embassy-' + slug + '.json';
  }

  function loadStatus(item) {
    // Revalidate the large decision file instead of forcing a full download on
    // every visit. The data route carries a short cache, so a 304 is enough.
    return fetchJson(decisionFileFor(item.office), 'no-cache').then(function (payload) {
      return matchDecision(item.number, decisionsFromPayload(payload));
    });
  }

  function figureFor(figures, slug) {
    var office = figures && figures.offices && figures.offices[slug];
    return office || null;
  }

  function officeOptions(selected) {
    return OFFICES.map(function (office) {
      return '<option value="' + esc(office.slug) + '"' +
        (office.slug === selected ? ' selected' : '') + '>' + esc(office.name) + '</option>';
    }).join('');
  }

  function visaOptions(selected) {
    var types = root.EstimateRule ? root.EstimateRule.visaTypes() : [];
    return types.map(function (type) {
      return '<option value="' + esc(type.key) + '"' +
        (type.key === selected ? ' selected' : '') + '>' + esc(type.label) + '</option>';
    }).join('');
  }

  /* The edit form keeps the number: only the office, visa type and date change.
   * It is rendered inside the saved case, so the saved item stays where it is. */
  function editFormHTML(item) {
    return '<form class="case-watch-form case-watch-edit-form" id="case-watch-edit-form" hidden novalidate autocomplete="off">' +
      '<div class="case-watch-field"><label for="case-watch-edit-office">Visa office</label>' +
      '<select id="case-watch-edit-office">' + officeOptions(item.office) + '</select></div>' +
      '<div class="case-watch-field"><label for="case-watch-edit-visa">Visa type</label>' +
      '<select id="case-watch-edit-visa">' + visaOptions(item.visa) + '</select></div>' +
      '<div class="case-watch-field"><label for="case-watch-edit-date">Date you sent your documents</label>' +
      '<input type="date" id="case-watch-edit-date" value="' + esc(item.submitted) + '" min="2020-01-01" max="' + esc(todayKey()) + '" required></div>' +
      '<div class="case-watch-actions">' +
        '<button class="btn" type="submit" id="case-watch-edit-save">Save</button>' +
        '<button class="btn secondary" type="button" id="case-watch-edit-cancel">Cancel</button>' +
      '</div>' +
      '<p class="case-watch-status note" id="case-watch-edit-status" role="status" aria-live="polite"></p>' +
      '</form>';
  }

  /* Validate an edit and return the updated saved case. It keeps the number
   * and resets the observed figures, because a new office or visa type starts
   * a new comparison. Null means the form values are not usable. */
  function applyEdit(item, values) {
    if (!item) return null;
    var office = values && values.office;
    var visa = values && values.visa;
    var submitted = values && values.submitted;
    if (!validOffice(office)) return null;
    if (!root.EstimateRule || !root.EstimateRule.isVisaType(visa)) return null;
    if (!parseDay(submitted) || submitted > todayKey() || submitted < '2020-01-01') return null;
    return {
      number: item.number,
      office: office,
      visa: visa,
      submitted: submitted,
      weeks: null,
      lowWeeks: null,
      reportDate: '',
      checkedAt: ''
    };
  }

  function saveEditedCase(item, values) {
    var next = applyEdit(item, values);
    if (!next) return null;
    return writeCase(next) ? next : null;
  }

  function bindEdit(box, item) {
    var button = box.querySelector('#case-watch-edit');
    var form = box.querySelector('#case-watch-edit-form');
    var cancel = box.querySelector('#case-watch-edit-cancel');
    if (!button || !form) return;
    button.addEventListener('click', function () {
      form.hidden = false;
      var office = form.querySelector('#case-watch-edit-office');
      if (office) office.focus();
    });
    if (cancel) {
      cancel.addEventListener('click', function () {
        form.hidden = true;
        var status = form.querySelector('#case-watch-edit-status');
        if (status) status.textContent = '';
        button.focus();
      });
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var status = form.querySelector('#case-watch-edit-status');
      var office = form.querySelector('#case-watch-edit-office');
      var visa = form.querySelector('#case-watch-edit-visa');
      var date = form.querySelector('#case-watch-edit-date');
      var saved = saveEditedCase(item, {
        office: office ? office.value : '',
        visa: visa ? visa.value : '',
        submitted: date ? date.value : ''
      });
      if (!saved) {
        if (status) status.textContent = 'Choose an office and visa type, and enter a valid date that is not in the future.';
        return;
      }
      shownKey = '';
      shownChange = null;
      paint();
      var heading = document.getElementById('case-watch-title');
      if (heading) heading.focus();
    });
  }

  function renderPanel(box, item, figures, fresh, status, statusError) {
    var office = figureFor(figures, item.office);
    var name = (office && office.name) || (fresh && fresh.name) || officeName(item.office);
    var rule = root.EstimateRule;
    var visaText = rule ? rule.visaLabel(item.visa) : String(item.visa || '');
    var official = rule ? rule.figureFor(office, item.visa) : null;
    var weeks = official ? official.highWeeks : null;
    var lowWeeks = official ? official.lowWeeks : null;
    var estimate = rule && official && official.matches ? windowFor(item.submitted, office, item.visa) : null;
    // Other visa types can still have their own published words. Read those
    // before falling back to "no time published". Months stay months.
    var words = rule && rule.wordsWindowFor ? rule.wordsWindowFor(item.submitted, office, item.visa) : null;
    var wordsFigure = rule && rule.categoryFigureFor ? rule.categoryFigureFor(office, item.visa) : null;
    var reportDate = fresh && fresh.report_date ? String(fresh.report_date).slice(0, 10) : '';

    var current = { weeks: weeks, reportDate: reportDate };
    if (shownKey !== caseKey(item)) {
      shownKey = caseKey(item);
      shownChange = null;
    }
    if (!shownChange) shownChange = detectChange(name, item, current);

    var timeText;
    var timeNote;
    var categoryLink = office ? ' <a href="' + esc(office.source_url) + '" rel="noopener">Check every category</a>.' : '';
    if (official && official.matches) {
      timeText = esc(rule.figureLabel(office, item.visa));
      timeNote = 'Usual time, not a guarantee.' + categoryLink;
    } else if (words) {
      timeText = esc(wordsFigure.category) + ' applications: ' + esc(rule.figureText({ text: wordsFigure.text }));
      timeNote = (words.noWeekCount
        ? 'The office words are used as published. No week count is added.'
        : 'The office words are used as published.') + categoryLink;
    } else if (wordsFigure && wordsFigure.ambiguous) {
      timeText = 'More than one ' + esc(visaText) + ' time published';
      timeNote = 'The office lists ' + esc(wordsFigure.texts.join('; ')) +
        '. This page does not pick one for you.' + categoryLink;
    } else if (wordsFigure) {
      timeText = esc(wordsFigure.category) + ' applications: ' + esc(rule.figureText({ text: wordsFigure.text }));
      timeNote = 'Those words name no usable date range, so this page shows no window.' + categoryLink;
    } else if (official) {
      timeText = 'No ' + esc(visaText) + ' time published';
      timeNote = 'The only figure this site holds is ' + esc(rule.figureLabel(office, item.visa)) +
        '. That is not a ' + esc(visaText) + ' time, so this page shows no window for ' + esc(visaText) + '.' + categoryLink;
    } else {
      timeText = 'Not published';
      timeNote = esc((office && office.note) || 'This office does not publish an average time.');
      if (office && office.queue_url) {
        timeNote += ' <a href="' + esc(office.queue_url) + '" rel="noopener">Open the queue</a>.';
      }
    }
    timeNote += ' <a href="/when-will-i-hear-' + esc(item.office) + '">See the full ' + esc(name) + ' time page</a>.';

    var estimateHTML;
    if (estimate) {
      estimateHTML = '<strong>' + esc(formatDate(estimate.low)) +
        (estimate.low !== estimate.high ? ' to ' + esc(formatDate(estimate.high)) : '') + '</strong>' +
        '<span class="case-watch-note">Counted from the date you sent your documents, using the top of the published range.</span>';
    } else if (words) {
      estimateHTML = '<strong>' + esc(formatDate(words.low)) +
        (words.low !== words.high ? ' to ' + esc(formatDate(words.high)) : '') + '</strong>' +
        '<span class="case-watch-note">The office says “' + esc(words.words) + '”. ' +
        (words.noWeekCount
          ? 'Counted in calendar months from the date you sent your documents. Official words, no week count.'
          : 'Counted from the date you sent your documents.') + '</span>';
    } else if (wordsFigure && wordsFigure.ambiguous) {
      estimateHTML = '<strong>No single estimate</strong><span class="case-watch-note">The office lists more than one ' +
        esc(visaText) + ' figure (' + esc(wordsFigure.texts.join('; ')) +
        '). This page does not choose one for you.</span>';
    } else if (wordsFigure && wordsFigure.range && wordsFigure.range.openEnded) {
      estimateHTML = '<strong>No estimate</strong><span class="case-watch-note">The office says “' +
        esc(wordsFigure.text) + '”. That is a minimum, not a range with an upper date, so no window is shown.</span>';
    } else if (wordsFigure) {
      estimateHTML = '<strong>No estimate</strong><span class="case-watch-note">The office words “' +
        esc(wordsFigure.text) + '” name no date range, so the page does not make one up.</span>';
    } else if (official) {
      estimateHTML = '<strong>No estimate</strong><span class="case-watch-note">The office figure is for ' +
        esc(official.category) + ' applications, not ' + esc(visaText) + '. This site does not use one visa type’s time for another.</span>';
    } else {
      estimateHTML = '<strong>No estimate</strong><span class="case-watch-note">The office publishes no average to count from.</span>';
    }

    var statusHTML;
    if (statusError) {
      statusHTML = 'Could not read the office file now. <span class="case-watch-note">The average above still applies.</span>';
    } else if (status === undefined) {
      statusHTML = 'Checking the office file\u2026';
    } else if (status) {
      var tone = /^approved$/i.test(status.decision) ? 'ok' : 'critical';
      statusHTML = '<span class="pill ' + tone + '">' + esc(status.decision || 'Decision') + '</span>' +
        (status.date ? ' &middot; recorded <time datetime="' + esc(status.date) + '">' + esc(formatDate(status.date)) + '</time>' : '') +
        '<span class="case-watch-note">The outcome is published by the office. The date is the report or record date, not a personal decision date.</span>';
    } else {
      statusHTML = 'Not in the office\'s latest published list yet. <span class="case-watch-note">A missing number is not a refusal.</span>';
    }

    var changeHTML = shownChange
      ? '<p class="case-watch-change" role="status">' + esc(shownChange.text) + '</p>'
      : '';

    box.innerHTML =
      '<div class="case-watch-saved">' +
        '<div class="case-watch-top">' +
          '<div>' +
          '<h3>' + esc(name) + ' &middot; application ending ' + esc(normalizeNumber(item.number).slice(-4)) + '</h3></div>' +
          '<div class="case-watch-top-actions">' +
            '<button type="button" class="case-watch-edit" id="case-watch-edit">Edit</button>' +
            '<button type="button" class="case-watch-forget" id="case-watch-forget">Forget my number</button>' +
          '</div>' +
        '</div>' +
        editFormHTML(item) +
        changeHTML +
        '<dl class="case-watch-facts">' +
          '<div><dt>Office</dt><dd>' + esc(name) + '</dd></div>' +
          '<div><dt>Visa type</dt><dd>' + esc(visaText) + '</dd></div>' +
          '<div><dt>Documents sent</dt><dd>' + esc(formatDate(item.submitted)) + '</dd></div>' +
          '<div><dt>Published processing time</dt><dd>' + timeText +
            '<span class="case-watch-note">' + timeNote + '</span></dd></div>' +
          '<div><dt>Estimated decision</dt><dd>' + estimateHTML + '</dd></div>' +
          '<div><dt>Latest office file</dt><dd>' + (reportDate
            ? '<time datetime="' + esc(reportDate) + '">' + esc(formatDate(reportDate)) + '</time>'
            : 'Not available now') + '</dd></div>' +
          '<div><dt>Your number in the published list</dt><dd>' + statusHTML + '</dd></div>' +
        '</dl>' +
        '<p class="case-watch-disclaimer">Published figures are office averages. This site cannot see the progress of your individual case. A decision appears only when the office publishes your number.</p>' +
        '<p class="case-watch-privacy">The number is stored in this browser only. It is not sent to a server, a log, analytics or a URL.</p>' +
      '</div>';

    var forget = box.querySelector('#case-watch-forget');
    if (forget) forget.addEventListener('click', forgetAndReset);
    bindEdit(box, item);

    // Only advance the baseline with values that actually loaded. A failed
    // freshness or figures request must not wipe what this browser last saw.
    var changed = false;
    if (office && (item.weeks !== weeks || item.lowWeeks !== lowWeeks)) {
      item.weeks = weeks;
      item.lowWeeks = lowWeeks;
      changed = true;
    }
    if (reportDate && item.reportDate !== reportDate) {
      item.reportDate = reportDate;
      changed = true;
    }
    if (changed) {
      item.checkedAt = new Date().toISOString();
      writeCase(item);
    }
  }

  function forgetAndReset() {
    forgetCase();
    shownChange = null;
    shownKey = '';
    var panel = document.getElementById('case-watch-panel');
    var form = document.getElementById('case-watch-form');
    var status = document.getElementById('case-watch-form-status');
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = '';
    }
    if (form) {
      form.hidden = false;
      try { form.reset(); } catch (error) { /* no form controls */ }
      var number = document.getElementById('case-watch-number');
      if (number) {
        number.value = '';
        number.focus();
      }
    }
    if (status) status.textContent = 'Forgotten. Nothing about the application is left in this browser.';
  }

  function paint() {
    var container = document.getElementById('case-watch');
    if (!container) return;
    var form = document.getElementById('case-watch-form');
    var panel = document.getElementById('case-watch-panel');
    if (!form || !panel) return;
    var item = readCase();
    if (!item) {
      form.hidden = false;
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }
    form.hidden = true;
    panel.hidden = false;
    var token = ++paintToken;
    if (!panel.querySelector('.case-watch-saved')) {
      panel.innerHTML = '<p class="case-watch-loading visually-hidden" role="status">Checking this browser and the latest office file\u2026</p>' +
        '<div class="skel-wrap" aria-hidden="true"><div class="skel skel-row skel-w70"></div><div class="skel skel-row skel-w55"></div><div class="skel skel-row skel-w65"></div></div>';
    }

    var status;
    var statusError = false;
    var figures = null;
    var fresh = null;
    var figuresReady = false;
    function repaint() {
      if (!figuresReady) return;
      if (token !== paintToken || caseKey(readCase()) !== caseKey(item)) return;
      renderPanel(panel, item, figures, fresh, status, statusError);
    }

    Promise.all([loadFigures(), loadFreshness().catch(function () { return null; })]).then(function (values) {
      figures = values[0];
      fresh = officeFreshness(values[1], item.office);
      figuresReady = true;
      repaint();
    }).catch(function () {
      figuresReady = true;
      repaint();
    });

    loadStatus(item).then(function (found) {
      status = found;
      repaint();
    }).catch(function () {
      status = null;
      statusError = true;
      repaint();
    });
  }

  function bindForm() {
    var form = document.getElementById('case-watch-form');
    if (!form || form.dataset.caseWatch === '1') return;
    form.dataset.caseWatch = '1';
    var date = document.getElementById('case-watch-date');
    if (date) {
      date.max = todayKey();
      date.min = '2020-01-01';
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var numberField = document.getElementById('case-watch-number');
      var officeField = document.getElementById('case-watch-office');
      var visaField = document.getElementById('case-watch-visa');
      var dateField = document.getElementById('case-watch-date');
      var status = document.getElementById('case-watch-form-status');
      var number = normalizeNumber(numberField && numberField.value);
      var office = officeField ? officeField.value : '';
      var visa = visaField ? visaField.value : '';
      var submitted = dateField ? dateField.value : '';
      if (!number || number.length < 6 || number.length > 12) {
        if (status) status.textContent = 'Enter the 6 to 12 digits from your application number.';
        if (numberField) numberField.focus();
        return;
      }
      if (!validOffice(office)) {
        if (status) status.textContent = 'Choose the office that has your application.';
        if (officeField) officeField.focus();
        return;
      }
      if (!root.EstimateRule || !root.EstimateRule.isVisaType(visa)) {
        if (status) status.textContent = 'Choose your visa type. The time depends on it.';
        if (visaField) visaField.focus();
        return;
      }
      if (!parseDay(submitted) || submitted > todayKey() || submitted < '2020-01-01') {
        if (status) status.textContent = 'Enter the date you sent your documents. It cannot be in the future.';
        if (dateField) dateField.focus();
        return;
      }
      var saved = writeCase({
        number: number,
        office: office,
        visa: visa,
        submitted: submitted,
        weeks: null,
        lowWeeks: null,
        reportDate: '',
        checkedAt: ''
      });
      if (!saved) {
        if (status) status.textContent = 'Could not save this case in this browser. Private mode may block storage.';
        return;
      }
      if (numberField) numberField.value = '';
      if (status) status.textContent = '';
      shownKey = '';
      shownChange = null;
      paint();
      var heading = document.getElementById('case-watch-title');
      if (heading) heading.focus();
    });
  }

  function mount() {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('case-watch')) return;
    bindForm();
    paint();
  }

  root.CaseWatch = {
    mount: mount,
    readCase: readCase,
    applyEdit: applyEdit,
    saveEditedCase: saveEditedCase,
    detectChange: detectChange,
    estimateDates: estimateDates,
    windowFor: windowFor,
    matchDecision: matchDecision,
    decisionsFromPayload: decisionsFromPayload,
    normalizeNumber: normalizeNumber,
    maskNumber: maskNumber,
    formatDate: formatDate
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount);
    } else {
      mount();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
