/*
 * The date form on the six "when will I hear" pages.
 *
 * It reads the office's own record from the JSON block in the page, then calls
 * EstimateRule — the same file the home watch panel calls. It never contains
 * its own week arithmetic.
 */
(function () {
  'use strict';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mount() {
    var dataNode = document.getElementById('when-office');
    var form = document.querySelector('[data-when-form]');
    if (!dataNode || !form) return;
    var office;
    try {
      office = JSON.parse(dataNode.textContent);
    } catch (error) {
      return;
    }
    var input = form.querySelector('input[type="date"]');
    var result = document.querySelector('[data-when-result]');
    if (!input || !result) return;
    var today = new Date().toISOString().slice(0, 10);
    input.max = today;

    function fail(message) {
      input.setAttribute('aria-invalid', 'true');
      result.innerHTML = '<strong>' + esc(message) + '</strong>' +
        '<span class="when-result-note">Use the date on your receipt or acknowledgement. It cannot be in the future.</span>';
      input.focus();
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var value = input.value;
      if (!window.EstimateRule || !window.EstimateRule.parseDay(value) || value > today) {
        fail('Enter the date you sent your documents.');
        return;
      }
      input.removeAttribute('aria-invalid');

      if (!office.reference) {
        var count = Number(office.throughputCount);
        var hasCount = office.throughputCount != null && Number.isFinite(count);
        var why;
        var countText;
        if (office.throughputKind === 'newest') {
          why = 'Dublin publishes queue dates, not a processing time in weeks.';
          countText = hasCount
            ? ' The newest Tuesday file lists ' + count.toLocaleString('en-IE') +
              ' decisions. A four-week total is not available.'
            : '';
        } else {
          why = esc(office.name) + ' publishes no official average processing time.';
          countText = hasCount
            ? ' In the ' + esc(office.throughputPeriod || 'last four weeks') + ', it published ' +
              count.toLocaleString('en-IE') + ' decisions.'
            : '';
        }
        result.innerHTML = '<strong>No window can be shown.</strong>' +
          '<span class="when-result-note">' + why + countText +
          ' The page does not make up a window.</span>';
        return;
      }

      var estimate = window.EstimateRule.windowFor(value, office);
      if (!estimate) {
        fail('The published figure could not be used for that date.');
        return;
      }
      var range = estimate.low === estimate.high
        ? window.EstimateRule.formatDate(estimate.low)
        : window.EstimateRule.formatDate(estimate.low) + ' to ' + window.EstimateRule.formatDate(estimate.high);
      result.innerHTML = '<strong>' + esc(range) + '</strong>' +
        '<span class="when-result-note">If you sent your documents on ' +
        esc(window.EstimateRule.formatDate(value)) + ', this is the published window of ' +
        esc(office.reference.text) + ' for a ' + esc(office.reference.category.toLowerCase()) +
        ' visa. It counts whole weeks from that date; the later date is the top of the published range. It is not a guarantee.</span>' +
        '<span class="when-result-note">Same rule as the home watch panel. Source: <a href="' +
        esc(office.sourceUrl) + '" target="_blank" rel="noopener noreferrer">official ' +
        esc(office.name) + ' page</a>.</span>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
