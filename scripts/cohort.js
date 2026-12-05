/* Fill the community cohort table on /data.
 *
 * The file is generated at build time from community wait-time reports. A
 * group below the minimum sample is rendered as "insufficient data", never as
 * zero, and an empty dataset gets an explicit empty state. */
(function () {
  'use strict';

  var table = document.getElementById('cohort-table');
  if (!table) return;
  var body = table.tBodies[0];
  var note = document.getElementById('cohort-note');

  function percent(value) {
    return value == null ? 'Insufficient data' : value.toFixed(1) + '%';
  }

  function officeName(office) {
    return String(office || '')
      .split('-')
      .map(function (part) { return part.charAt(0).toUpperCase() + part.slice(1); })
      .join(' ');
  }

  function render(data) {
    var offices = (data && data.offices) || [];
    var published = offices.filter(function (office) {
      return office.status === 'ok';
    });
    if (!published.length) {
      body.innerHTML = '<tr><td colspan="5">No community group has reached the ' +
        (data && data.minimum_sample ? data.minimum_sample : 10) +
        '-report minimum yet. The official files do not carry an application date, so this table stays empty until reports arrive.</td></tr>';
      return;
    }
    body.innerHTML = published.map(function (office) {
      return '<tr>' +
        '<th scope="row">' + officeName(office.office) + '</th>' +
        '<td>' + office.samples + '</td>' +
        '<td>' + percent(office.within_30) + '</td>' +
        '<td>' + percent(office.within_60) + '</td>' +
        '<td>' + percent(office.within_90) + '</td>' +
        '</tr>';
    }).join('');
    if (note && data && data.generated_at) {
      note.textContent = 'A group with fewer than ' + data.minimum_sample +
        ' reports is shown as insufficient data, never as zero. Last built ' +
        new Date(data.generated_at).toLocaleDateString('en-IE', {
          day: 'numeric', month: 'short', year: 'numeric'
        }) + '.';
    }
  }

  fetch('/data/cohort-analysis.json', { headers: { Accept: 'application/json' } })
    .then(function (response) {
      if (!response.ok) throw new Error('cohort data unavailable');
      return response.json();
    })
    .then(render)
    .catch(function () {
      body.innerHTML = '<tr><td colspan="5">Community cohort data is unavailable right now. The official decision files are unaffected.</td></tr>';
    });
})();
