/* Office page date picker.
 *
 * The picker opens the dated report page for the chosen date, but only when
 * that page exists in the link list. A date with no report gets a message and
 * no navigation, so the form never sends a reader to a missing URL.
 */
(function () {
  'use strict';

  var picks = document.querySelectorAll('[data-office-date-picker]');
  if (!picks.length) return;

  function pad(value) { return String(value).padStart(2, '0'); }

  Array.prototype.forEach.call(picks, function (picker) {
    var form = picker.querySelector('[data-office-date-form]');
    var input = picker.querySelector('[data-office-date-input]');
    var status = picker.querySelector('[data-office-date-status]');
    if (!form || !input) return;

    var links = {};
    Array.prototype.forEach.call(picker.querySelectorAll('.office-date-list a[href]'), function (link) {
      var href = link.getAttribute('href') || '';
      var match = href.match(/^\/reports\/[a-z0-9-]+\/(\d{4}-\d{2}-\d{2})$/);
      if (match) links[match[1]] = href;
    });

    var dates = Object.keys(links).sort();
    var count = dates.length;
    if (!count) return;

    function message() {
      var value = String(input.value || '');
      var match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) {
        status.textContent = 'Choose a report date, or pick one from the list below.';
        return '';
      }
      var date = match[1] + '-' + match[2] + '-' + match[3];
      if (!links[date]) {
        status.textContent = 'No report was published on that date. The list below shows all ' + count + ' report dates.';
        return '';
      }
      status.textContent = '';
      return links[date];
    }

    input.addEventListener('input', message);
    form.addEventListener('submit', function (event) {
      var href = message();
      if (!href) {
        event.preventDefault();
        status.focus && status.focus();
        return;
      }
      event.preventDefault();
      window.location.assign(href);
    });
  });
})();
