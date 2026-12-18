/* Paged list of every stored decision on an office page.
 *
 * The office's official table publishes only its newest rows, while the
 * tracker's stored file keeps the rows read from earlier files. This widget
 * loads that file on demand and pages through all of it, so a visitor can
 * reach every stored row without a search. Other office pages do not carry
 * the hook, so this file does nothing there.
 */
(function () {
  'use strict';

  var root = document.querySelector('[data-office-decisions]');
  if (!root) return;

  var src = root.getAttribute('data-office-decisions-src') || '';
  var previewSrc = root.getAttribute('data-office-decisions-preview-src') || '';
  var officeSlug = root.getAttribute('data-office-decisions') || '';
  var startButton = root.querySelector('[data-office-decisions-start]');
  var sizeSelect = root.querySelector('[data-office-decisions-size]');
  var countNode = root.querySelector('[data-office-decisions-count]');
  var summaryNode = root.querySelector('[data-office-decisions-summary]');
  var tableWrap = root.querySelector('[data-office-decisions-table]');
  var tbody = root.querySelector('[data-office-decisions-rows]');
  var moreWrap = root.querySelector('[data-office-decisions-more]');
  if (!src || !startButton || !sizeSelect || !tbody || !tableWrap) return;

  var rows = null;
  var total = 0;
  var limit = readPageSize();
  var loading = false;
  var fullLoaded = false;
  var previewStarted = false;

  function readPageSize() {
    var value = Number(sizeSelect.value);
    return Number.isFinite(value) && value > 0 ? value : 100;
  }

  function group(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function isoDay(value) {
    var raw = String(value || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  }

  function dateCell(value) {
    var day = isoDay(value);
    if (!day) return '<td class="mono">&#8212;</td>';
    var text = day;
    try {
      text = new Date(day + 'T00:00:00Z').toLocaleDateString('en-IE', {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
      });
    } catch (error) { /* keep the ISO day */ }
    return '<td class="mono"><time datetime="' + day + '">' + escapeHtml(text) + '</time></td>';
  }

  function normalize(list) {
    var out = [];
    for (var index = 0; index < list.length; index += 1) {
      var row = list[index];
      if (!row) continue;
      var date, number, decision;
      if (Array.isArray(row)) {
        date = row[0]; number = row[1]; decision = row[2];
      } else {
        date = row.date; number = row.number || row.irl; decision = row.decision;
      }
      if (!number || !decision) continue;
      out.push({ date: isoDay(date), number: String(number), decision: String(decision) });
    }
    // Newest first, then the highest application number, so the order is stable
    // between builds of the same file.
    out.sort(function (a, b) {
      var byDate = b.date.localeCompare(a.date);
      return byDate || b.number.localeCompare(a.number);
    });
    return out;
  }

  function paint() {
    var shown = rows.slice(0, limit);
    var html = '';
    for (var index = 0; index < shown.length; index += 1) {
      html += '<tr>' + dateCell(shown[index].date) +
        '<td class="mono">' + escapeHtml(shown[index].number) + '</td>' +
        '<td>' + escapeHtml(shown[index].decision) + '</td></tr>';
    }
    tbody.innerHTML = html;
    if (countNode) {
      countNode.textContent = 'Showing ' + group(shown.length) + ' of ' +
        group(total || rows.length) + ' stored decisions.';
    }
    if (moreWrap) {
      var remaining = rows.length - shown.length;
      moreWrap.innerHTML = remaining > 0
        ? '<button type="button" class="btn secondary" data-office-decisions-more-button>Show ' +
            group(Math.min(limit, remaining)) + ' more</button>'
        : '';
    }
  }

  function fail(background) {
    loading = false;
    startButton.disabled = false;
    startButton.textContent = rows ? 'Try loading all stored decisions' : 'Load the list';
    if (countNode) {
      countNode.textContent = background && rows
        ? 'Showing the newest stored decisions. The full list did not load; use the button to retry.'
        : 'The stored list could not load. Open ' + src + ' to read the data file.';
    }
  }

  function load(background) {
    if (loading) return;
    if (rows && fullLoaded) {
      tableWrap.hidden = false;
      paint();
      return;
    }
    loading = true;
    startButton.disabled = true;
    if (!background) {
      startButton.textContent = rows ? 'Loading all stored decisions\u2026' : 'Loading the list\u2026';
      if (countNode) countNode.textContent = 'Loading the stored decisions\u2026';
    }
    fetch(src, { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        var list = Array.isArray(data) ? data : (data && Array.isArray(data.decisions) ? data.decisions : []);
        rows = normalize(list);
        if (!rows.length) {
          rows = null;
          fail();
          return;
        }
        limit = readPageSize();
        total = rows.length;
        fullLoaded = true;
        tableWrap.hidden = false;
        startButton.hidden = true;
        if (summaryNode) summaryNode.textContent = group(rows.length) + ' stored decisions.';
        paint();
        loading = false;
      })
      .catch(function () { fail(background); });
  }

  function paintPreview(data) {
    if (loading || fullLoaded || rows) return;
    var office = data && data.offices ? data.offices[officeSlug] : null;
    if (!office || !Array.isArray(office.rows)) return;
    var list = normalize(office.rows);
    if (!list.length) return;
    rows = list;
    total = Number(office.total) || list.length;
    limit = readPageSize();
    tableWrap.hidden = false;
    if (summaryNode) summaryNode.textContent = group(total) + ' stored decisions.';
    if (rows.length >= total) {
      fullLoaded = true;
      startButton.hidden = true;
    } else {
      startButton.textContent = 'Load all ' + group(total) + ' stored decisions';
    }
    paint();
    if (!fullLoaded) load(true);
  }

  function loadPreview() {
    if (!previewSrc || !officeSlug || previewStarted || loading || fullLoaded || rows) return;
    previewStarted = true;
    fetch(previewSrc, { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(paintPreview)
      .catch(function () { /* keep the full-list button as the fallback */ });
  }

  function afterFirstPaint(callback) {
    if (document.readyState === 'complete') setTimeout(callback, 0);
    else window.addEventListener('load', function () { setTimeout(callback, 0); }, { once: true });
  }

  startButton.addEventListener('click', load);
  afterFirstPaint(loadPreview);

  sizeSelect.addEventListener('change', function () {
    limit = readPageSize();
    if (rows) paint();
  });

  if (moreWrap) {
    moreWrap.addEventListener('click', function (event) {
      var button = event.target && event.target.closest
        ? event.target.closest('[data-office-decisions-more-button]')
        : null;
      if (!button || !rows) return;
      limit += readPageSize();
      paint();
    });
  }
})();
