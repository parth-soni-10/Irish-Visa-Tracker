/* Render the product-metrics artifact on /status.
 *
 * The data is an export of privacy-light conversion events. An empty artifact
 * says "unmeasured", not zero, so a quiet week cannot look like a collapse. */
(function () {
  'use strict';

  var box = document.getElementById('product-metrics-summary');
  if (!box) return;
  var note = document.getElementById('product-metrics-note');

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pct(value) {
    return value == null ? 'unmeasured' : value + '%';
  }

  function render(data) {
    var metrics = (data && data.metrics) || {};
    if (!data || data.status !== 'ok') {
      box.innerHTML = '<h3>No conversion events exported for this build.</h3>' +
        '<p>The metric is unmeasured, not zero. Export the event table and run ' +
        '<code>node tools/data/product-metrics.mjs --input events.json --write</code> to fill this card.</p>';
      return;
    }
    var week = (data.week_over_week && data.week_over_week.rows) || [];
    var drops = (data.week_over_week && data.week_over_week.drops) || [];
    box.innerHTML =
      '<h3>Search funnel, last export</h3>' +
      '<dl>' +
      '<div><dt>Sessions with a search</dt><dd>' + esc(metrics.sessions) + '</dd></div>' +
      '<div><dt>No-result recovery</dt><dd>' + esc(pct(metrics.recovery_rate)) + ' (' + esc(metrics.recovered_no_result) + '/' + esc(metrics.no_result_sessions) + ')</dd></div>' +
      '<div><dt>Abandonment</dt><dd>' + esc(pct(metrics.abandonment_rate)) + ' (' + esc(metrics.abandoned) + ')</dd></div>' +
      '<div><dt>Time to first result</dt><dd>p50 ' + esc(metrics.time_to_result.p50_seconds == null ? 'unmeasured' : metrics.time_to_result.p50_seconds + ' s') +
        ' &middot; p95 ' + esc(metrics.time_to_result.p95_seconds == null ? 'unmeasured' : metrics.time_to_result.p95_seconds + ' s') + '</dd></div>' +
      '<div><dt>Alert prompt A/B</dt><dd>A ' + esc(metrics.alert_prompt_variant.a) + ' &middot; B ' + esc(metrics.alert_prompt_variant.b) + '</dd></div>' +
      '</dl>' +
      (drops.length
        ? '<p class="contact-form-status is-error">Week-over-week drop: ' + drops.map(function (row) { return esc(row.event) + ' (' + esc(row.change_pct) + '%)'; }).join(', ') + '</p>'
        : '<p class="small-note">No watched event dropped by 25% week over week on a baseline of at least 10.</p>');
    if (note && data.generated_at) {
      note.textContent = 'A rate over fewer than 10 sessions is a direction, not a result. Last export ' +
        new Date(data.generated_at).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' }) + '.';
    }
  }

  fetch('/data/product-metrics.json', { headers: { Accept: 'application/json' } })
    .then(function (response) {
      if (!response.ok) throw new Error('metrics unavailable');
      return response.json();
    })
    .then(render)
    .catch(function () {
      box.innerHTML = '<p>Product metrics are unavailable right now. The site itself is unaffected.</p>';
    });
})();
