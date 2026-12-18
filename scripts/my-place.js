(function (root) {
  'use strict';

  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isIsoDate(value) {
    var raw = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    var date = new Date(raw + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
  }

  function weekStart(value) {
    if (!isIsoDate(value)) return '';
    var date = new Date(value + 'T00:00:00Z');
    var day = date.getUTCDay();
    var offset = day === 0 ? 6 : day - 1;
    date.setUTCDate(date.getUTCDate() - offset);
    return date.toISOString().slice(0, 10);
  }

  function monthKey(value) {
    return isIsoDate(value) ? String(value).slice(0, 7) : '';
  }

  function periodKey(mode, date) {
    if (!isIsoDate(date)) return '';
    if (mode === 'week') return weekStart(date);
    if (mode === 'month') return monthKey(date);
    return date;
  }

  function resolvePeriod(data, officeSlug, mode, date) {
    var safeMode = mode === 'week' || mode === 'month' ? mode : 'exact';
    var offices = (data && data.offices) || [];
    var office = null;
    for (var i = 0; i < offices.length; i += 1) {
      if (offices[i].slug === officeSlug) { office = offices[i]; break; }
    }
    var key = periodKey(safeMode, date);
    if (!office || !key) {
      return { office: office, mode: safeMode, key: key, total: 0, approved: 0, refused: 0, sufficient: false, missing: !office || !key };
    }
    var bucket = (office[safeMode] && office[safeMode][key]) || { total: 0, approved: 0, refused: 0 };
    var minSample = Number(data.minSample) || 50;
    return {
      office: office,
      mode: safeMode,
      key: key,
      total: bucket.total,
      approved: bucket.approved,
      refused: bucket.refused,
      sufficient: bucket.total >= minSample,
      minSample: minSample,
      missing: false,
      date: date,
    };
  }

  function longDate(value) {
    if (!isIsoDate(value)) return String(value || '');
    var parts = value.split('-');
    var date = new Date(value + 'T00:00:00Z');
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    return Number(parts[2]) + ' ' + months[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function periodLabel(mode, key, date) {
    if (mode === 'month') {
      var parts = String(key).split('-');
      var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
        'August', 'September', 'October', 'November', 'December'];
      return (months[Number(parts[1]) - 1] || parts[1]) + ' ' + parts[0];
    }
    if (mode === 'week') {
      var start = new Date(key + 'T00:00:00Z');
      var end = new Date(start.getTime() + 6 * 86400000);
      return 'Week ' + longDate(key) + ' to ' + longDate(end.toISOString().slice(0, 10));
    }
    return longDate(date);
  }

  function pct(part, total) {
    if (!total) return '0.0%';
    return ((part / total) * 100).toFixed(1) + '%';
  }

  function num(value) {
    return (Number(value) || 0).toLocaleString('en-IE');
  }

  function buildResultMarkup(data, selection) {
    var result = resolvePeriod(data, selection.office, selection.mode, selection.date);
    if (result.missing) {
      return '<p class="mp-empty"><strong>Choose an office and a valid date.</strong></p>' +
        '<p class="small-note">The lookup shows stored official decision records for the period you choose.</p>';
    }
    var officeName = result.office.name;
    var label = periodLabel(result.mode, result.key, result.date);
    if (!result.sufficient) {
      var count = result.total;
      var detail = count > 0
        ? 'This period has ' + num(count) + ' stored decision record' + (count === 1 ? '' : 's') + '. A summary is shown only at ' + num(result.minSample) + ' or more records.'
        : 'No stored decision records fall in this period for ' + esc(officeName) + '.';
      return '<p class="mp-period"><strong>' + esc(officeName) + '</strong> &middot; ' + esc(label) + '</p>' +
        '<div class="callout"><p><strong>Not enough data for this period yet.</strong></p><p>' + detail + '</p></div>' +
        '<p class="small-note">Historic official decision data only. This is not a prediction or advice, and it cannot say when a specific application will be decided.</p>';
    }
    var approvedShare = pct(result.approved, result.total);
    return '<p class="mp-period"><strong>' + esc(officeName) + '</strong> &middot; ' + esc(label) + '</p>' +
      '<div class="mp-cards">' +
        '<div class="mp-card"><span class="mp-card-label">Stored decision records</span><strong>' + num(result.total) + '</strong></div>' +
        '<div class="mp-card"><span class="mp-card-label">Approved</span><strong>' + num(result.approved) + '</strong></div>' +
        '<div class="mp-card"><span class="mp-card-label">Refused</span><strong>' + num(result.refused) + '</strong></div>' +
        '<div class="mp-card"><span class="mp-card-label">Approved share</span><strong>' + approvedShare + '</strong><span class="mp-card-note">Base: ' + num(result.total) + ' stored records</span></div>' +
      '</div>' +
      '<dl class="mp-missing">' +
        '<div><dt>Share of applications decided</dt><dd>Not available: official files do not store application or submission dates.</dd></div>' +
        '<div><dt>Median days from application to decision</dt><dd>Not calculated: no application date is stored.</dd></div>' +
      '</dl>' +
      '<p class="small-note">Historic data from official published decisions. It is not a prediction or advice and cannot say when a specific application will be decided. ' +
      'The period is based on the ' + esc(result.office.dateBasisLabel || 'date recorded in the official file') + '.</p>';
  }

  function init(doc) {
    var form = doc.getElementById('my-place-form');
    var dataNode = doc.getElementById('my-place-data');
    var resultNode = doc.getElementById('my-place-result');
    if (!form || !dataNode || !resultNode) return null;
    var data;
    try {
      data = JSON.parse(dataNode.textContent || '{}');
    } catch (error) {
      resultNode.innerHTML = '<p class="mp-empty"><strong>The lookup data could not be read.</strong></p>';
      return null;
    }
    var officeSelect = doc.getElementById('mp-office');
    var dateInput = doc.getElementById('mp-date');
    var windowSelect = doc.getElementById('mp-window');
    var rangeNode = doc.getElementById('mp-range');
    if (!officeSelect || !dateInput || !windowSelect) return null;

    function officeFor(slug) {
      var offices = data.offices || [];
      for (var i = 0; i < offices.length; i += 1) {
        if (offices[i].slug === slug) return offices[i];
      }
      return null;
    }

    function syncOffice() {
      var office = officeFor(officeSelect.value);
      if (!office) return;
      if (office.minDate) dateInput.min = office.minDate;
      if (office.maxDate) dateInput.max = office.maxDate;
      if (rangeNode) {
        rangeNode.textContent = office.minDate === office.maxDate
          ? longDate(office.minDate)
          : longDate(office.minDate) + ' to ' + longDate(office.maxDate);
      }
      if (!dateInput.value || dateInput.value < office.minDate || dateInput.value > office.maxDate) {
        dateInput.value = office.maxDate || '';
      }
    }

    function render() {
      resultNode.innerHTML = buildResultMarkup(data, {
        office: officeSelect.value,
        mode: windowSelect.value,
        date: dateInput.value,
      });
    }

    officeSelect.addEventListener('change', function () {
      syncOffice();
      render();
    });
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      render();
    });
    syncOffice();
    render();
    return { render: render, syncOffice: syncOffice };
  }

  root.IVMyPlace = {
    isIsoDate: isIsoDate,
    weekStart: weekStart,
    monthKey: monthKey,
    periodKey: periodKey,
    resolvePeriod: resolvePeriod,
    periodLabel: periodLabel,
    buildResultMarkup: buildResultMarkup,
    init: init,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { init(document); });
    } else {
      init(document);
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
