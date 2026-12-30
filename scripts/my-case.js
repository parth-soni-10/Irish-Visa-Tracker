/* My case: a device-only view of saved applications, search history,
 * decision dates, a bulk re-check and an appeal-deadline calculator.
 *
 * Storage keys are the tracker's own so the Saved tab and this page see the
 * same list. Only the number lookup leaves the device; nothing is uploaded and
 * no result is stored on the server. */
(function () {
  'use strict';

  var WATCH_KEY = 'visa-watchlist';
  var RECENT_KEY = 'visa-recent-searches';
  var SAVED_KEY = 'visa-saved-searches';
  var MAX_BULK = 20;
  var OFFICE_NAMES = {
    'new-delhi': 'New Delhi',
    beijing: 'Beijing',
    dublin: 'Dublin',
    'abu-dhabi': 'Abu Dhabi',
    abuja: 'Abuja',
    ankara: 'Ankara',
    all: 'All offices'
  };

  function read(key, fallback) {
    try {
      var raw = JSON.parse(localStorage.getItem(key) || 'null');
      return raw == null ? fallback : raw;
    } catch (error) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function digits(value) {
    return String(value == null ? '' : value).replace(/\D/g, '');
  }

  function officeName(slug) {
    return OFFICE_NAMES[slug] || String(slug || '');
  }

  function formatDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '';
    var parsed = new Date(String(value) + 'T00:00:00Z');
    if (isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  function lookup(number, office) {
    var body = { query: String(number), limit: 5, mode: 'hybrid' };
    if (office && office !== 'all') body.office = office;
    return fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    }).then(function (response) {
      if (!response.ok) throw new Error('lookup failed');
      return response.json();
    }).then(function (payload) {
      var wanted = digits(number);
      var rows = (payload && payload.results) || [];
      var hit = rows.filter(function (row) {
        return digits(row.number) === wanted;
      })[0];
      if (!hit) return null;
      return {
        number: hit.number,
        decision: hit.decision,
        date: hit.date,
        office: hit.embassy || office,
        source: hit.source_label || ''
      };
    }).catch(function () {
      return null;
    });
  }

  function watchRows(list) {
    return (list || []).map(function (item) {
      if (typeof item === 'string') return { number: item, office: 'new-delhi' };
      if (!item || typeof item !== 'object') return null;
      return {
        number: item.number || item.application_number || '',
        office: item.office || item.embassy_slug || 'all',
        nickname: item.nickname || ''
      };
    }).filter(function (item) { return item && item.number; });
  }

  function renderWatchlist(results) {
    var box = document.getElementById('my-case-watchlist');
    if (!box) return;
    var list = watchRows(read(WATCH_KEY, []));
    if (!list.length) {
      box.innerHTML = '<p class="case-empty">No applications saved on this device yet. Search a number on the <a href="/visa">tracker</a> and choose Save to watchlist.</p>';
      return;
    }
    box.innerHTML = list.map(function (item) {
      var key = item.office + '|' + digits(item.number);
      var result = results && results[key];
      var state = result === undefined ? 'not checked'
        : result === null ? 'not in the current files'
          : result.decision + ' on ' + formatDate(result.date);
      var statusClass = result === null ? 'is-pending' : result ? 'is-ok' : '';
      return '<article class="case-row">' +
        '<div><strong>' + esc(item.number) + '</strong>' +
        (item.nickname ? ' <span class="case-nick">' + esc(item.nickname) + '</span>' : '') + '</div>' +
        '<div class="case-meta">' + esc(officeName(item.office)) + '</div>' +
        '<div class="case-status ' + statusClass + '">' + esc(state) + '</div>' +
        '</article>';
    }).join('');
  }

  function renderTimeline(results) {
    var list = document.getElementById('my-case-timeline');
    if (!list) return;
    var entries = [];
    var items = watchRows(read(WATCH_KEY, []));
    items.forEach(function (item) {
      var key = item.office + '|' + digits(item.number);
      var result = results && results[key];
      if (result && result.date) entries.push({ date: result.date, ...result, label: item.nickname || item.number });
    });
    entries.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    if (!entries.length) {
      list.innerHTML = '<li class="case-empty">No decision dates to show yet. Re-check the saved applications above.</li>';
      return;
    }
    list.innerHTML = entries.map(function (entry) {
      return '<li><time datetime="' + esc(entry.date) + '">' + esc(formatDate(entry.date)) + '</time> ' +
        '<strong>' + esc(entry.decision) + '</strong> &middot; ' + esc(entry.number) +
        ' <span class="case-meta">' + esc(officeName(entry.office)) + '</span></li>';
    }).join('');
  }

  function recheckAll() {
    var button = document.getElementById('my-case-recheck');
    var status = document.getElementById('my-case-recheck-status');
    var list = watchRows(read(WATCH_KEY, []));
    if (!list.length) {
      if (status) status.textContent = 'Save an application first.';
      return;
    }
    if (button) button.disabled = true;
    if (status) status.textContent = 'Checking ' + list.length + ' saved application' + (list.length === 1 ? '' : 's') + '\u2026';
    var results = {};
    Promise.all(list.map(function (item) {
      return lookup(item.number, item.office).then(function (result) {
        results[item.office + '|' + digits(item.number)] = result;
      });
    })).then(function () {
      renderWatchlist(results);
      renderTimeline(results);
      var found = Object.keys(results).filter(function (key) { return results[key]; }).length;
      if (status) status.textContent = 'Checked ' + list.length + '; ' + found + ' matched a current file.';
    }).finally(function () {
      if (button) button.disabled = false;
    });
  }

  function linkFor(query, office) {
    var params = new URLSearchParams();
    params.set('q', query);
    if (office && office !== 'all') params.set('office', office);
    return '/visa?' + params.toString();
  }

  function renderRecent() {
    var box = document.getElementById('my-case-recent');
    if (!box) return;
    var recent = read(RECENT_KEY, []);
    if (!Array.isArray(recent) || !recent.length) {
      box.innerHTML = '<p class="case-empty">No recent searches on this device.</p>';
      return;
    }
    box.innerHTML = recent.map(function (term) {
      return '<a class="case-chip" href="' + esc(linkFor(term, 'all')) + '">' + esc(term) + '</a>';
    }).join('');
  }

  function renderSaved() {
    var list = document.getElementById('my-case-saved-list');
    if (!list) return;
    var saved = read(SAVED_KEY, []);
    if (!Array.isArray(saved) || !saved.length) {
      list.innerHTML = '<li class="case-empty">No saved searches yet.</li>';
      return;
    }
    list.innerHTML = saved.map(function (entry, index) {
      return '<li><a href="' + esc(linkFor(entry.query, entry.office)) + '">' + esc(entry.query) + '</a> ' +
        '<span class="case-meta">' + esc(officeName(entry.office)) + '</span> ' +
        '<button type="button" class="case-remove" data-remove="' + index + '" aria-label="Remove saved search ' + esc(entry.query) + '">Remove</button></li>';
    }).join('');
  }

  function wireSaved() {
    var form = document.getElementById('my-case-saved-form');
    if (!form) return;
    var ignoreSubmitUntil = 0;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (Date.now() < ignoreSubmitUntil) return;
      var query = document.getElementById('my-case-saved-query');
      var office = document.getElementById('my-case-saved-office');
      var status = document.getElementById('my-case-saved-status');
      var value = (query && query.value || '').trim();
      if (!value) {
        if (status) status.textContent = 'Enter a number or term.';
        return;
      }
      var saved = read(SAVED_KEY, []);
      if (!Array.isArray(saved)) saved = [];
      saved = saved.filter(function (entry) { return !(entry.query === value && entry.office === office.value); });
      saved.unshift({ query: value, office: office.value });
      write(SAVED_KEY, saved.slice(0, 10));
      ignoreSubmitUntil = Date.now() + 400;
      if (status) status.textContent = 'Saved on this device.';
      if (query) query.value = '';
      renderSaved();
    });
    var list = document.getElementById('my-case-saved-list');
    if (list) {
      list.addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('[data-remove]') : null;
        if (!button) return;
        var index = Number(button.getAttribute('data-remove'));
        var saved = read(SAVED_KEY, []);
        if (!Array.isArray(saved) || !Number.isInteger(index) || index < 0 || index >= saved.length) return;
        var removed = saved[index];
        saved.splice(index, 1);
        write(SAVED_KEY, saved);
        renderSaved();
        var status = document.getElementById('my-case-saved-status');
        var label = removed && removed.query ? String(removed.query) : '';
        var remaining = list.querySelectorAll('[data-remove]');
        if (status) {
          status.textContent = (label ? 'Removed saved search ' + label + '.' : 'Removed saved search.')
            + (remaining.length ? '' : ' No saved searches left.');
        }
        // Keep keyboard focus in the list after the row is rebuilt; when the
        // last saved search goes, move to the field that adds a new one.
        var next = remaining[Math.min(index, remaining.length - 1)];
        var queryField = document.getElementById('my-case-saved-query');
        if (next && typeof next.focus === 'function') next.focus();
        else if (queryField && typeof queryField.focus === 'function') queryField.focus();
      });
    }
  }

  function renderBulk(resultats) {
    var box = document.getElementById('my-case-bulk-results');
    if (!box) return;
    if (!resultats || !resultats.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = resultats.map(function (entry) {
      var text = entry.result
        ? entry.result.decision + ' on ' + formatDate(entry.result.date) + ' (' + officeName(entry.result.office) + ')'
        : 'not in the current files';
      return '<article class="case-row"><div><strong>' + esc(entry.number) + '</strong></div>' +
        '<div class="case-status ' + (entry.result ? 'is-ok' : 'is-pending') + '">' + esc(text) + '</div></article>';
    }).join('');
  }

  function wireBulk() {
    var form = document.getElementById('my-case-bulk-form');
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var field = document.getElementById('my-case-bulk-numbers');
      var status = document.getElementById('my-case-bulk-status');
      var numbers = String(field && field.value || '')
        .split(/[\s,;]+/)
        .map(function (value) { return value.trim(); })
        .filter(Boolean)
        .filter(function (value, index, all) { return all.indexOf(value) === index; })
        .slice(0, MAX_BULK);
      if (!numbers.length) {
        if (status) status.textContent = 'Paste at least one number.';
        return;
      }
      if (status) status.textContent = 'Checking ' + numbers.length + ' number' + (numbers.length === 1 ? '' : 's') + '\u2026';
      Promise.all(numbers.map(function (number) {
        return lookup(number, 'all').then(function (result) {
          return { number: number, result: result };
        });
      })).then(function (results) {
        renderBulk(results);
        var found = results.filter(function (entry) { return entry.result; }).length;
        var message = 'Checked ' + numbers.length + '; ' + found + ' matched.';
        var save = document.getElementById('my-case-bulk-save');
        if (save && save.checked && found) {
          var list = watchRows(read(WATCH_KEY, []));
          var seen = Object.create(null);
          list.forEach(function (item) { seen[item.office + '|' + digits(item.number)] = true; });
          var added = 0;
          results.forEach(function (entry) {
            if (!entry.result || list.length >= 10) return;
            var office = entry.result.office || 'new-delhi';
            var key = office + '|' + digits(entry.result.number);
            if (seen[key]) return;
            seen[key] = true;
            list.push({ number: entry.result.number, office: office });
            added += 1;
          });
          write(WATCH_KEY, list.slice(0, 10));
          renderWatchlist(null);
          message += ' Saved ' + added + ' new application' + (added === 1 ? '' : 's') + '.';
        }
        if (status) status.textContent = message;
      });
    });
  }

  function wireAppeal() {
    var form = document.getElementById('my-case-appeal-form');
    if (!form) return;
    var dateField = document.getElementById('my-case-appeal-date');
    var today = new Date().toISOString().slice(0, 10);
    if (dateField) dateField.max = today;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var output = document.getElementById('my-case-appeal-result');
      var days = Number(document.getElementById('my-case-appeal-days').value);
      var decision = dateField ? dateField.value : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(decision) || !Number.isFinite(days) || days < 1) {
        if (output) output.textContent = 'Enter the decision date and the number of days from your letter.';
        return;
      }
      var start = new Date(decision + 'T00:00:00Z');
      var deadline = new Date(start.getTime() + days * 86400000);
      var midnight = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
      var left = Math.round((deadline.getTime() - midnight.getTime()) / 86400000);
      var label = left > 0 ? left + ' day' + (left === 1 ? '' : 's') + ' remaining'
        : left === 0 ? 'the deadline is today'
          : Math.abs(left) + ' day' + (Math.abs(left) === 1 ? '' : 's') + ' past';
      if (output) {
        output.innerHTML = 'Deadline: <strong>' + esc(formatDate(deadline.toISOString().slice(0, 10))) +
          '</strong> (' + esc(String(days)) + ' days after the decision) &middot; ' + esc(label) + '.';
      }
    });
  }

  function start() {
    renderWatchlist(null);
    renderTimeline(null);
    renderRecent();
    renderSaved();
    wireSaved();
    wireBulk();
    wireAppeal();
    var button = document.getElementById('my-case-recheck');
    if (button) button.addEventListener('click', recheckAll);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
