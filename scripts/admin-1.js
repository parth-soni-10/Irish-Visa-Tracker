(function () {
    var token = document.getElementById('admin-token');
    var status = document.getElementById('admin-status');
    var funnelDays = document.getElementById('admin-funnel-days');
    var panels = {
      health: document.getElementById('admin-health'),
      quality: document.getElementById('admin-quality'),
      metrics: document.getElementById('admin-metrics'),
      latency: document.getElementById('admin-latency'),
      funnel: document.getElementById('admin-funnel'),
      errors: document.getElementById('admin-errors')
    };
    var summaries = {
      latency: document.getElementById('admin-latency-summary'),
      errors: document.getElementById('admin-errors-summary'),
      funnel: document.getElementById('admin-funnel-summary')
    };
    token.value = sessionStorage.getItem('admin-token') || '';

    function setStatus(text, kind) {
      status.textContent = text;
      status.className = 'admin-status' + (kind ? ' ' + kind : '');
    }

    function load() {
      var value = token.value.trim();
      if (!value) { setStatus('Enter an admin token first.', 'error'); return; }
      sessionStorage.setItem('admin-token', value);
      setStatus('Loading\u2026');
      var endpoints = ['health', 'quality', 'metrics', 'latency', 'funnel', 'errors'];
      Promise.all(endpoints.map(function (name) {
        var path = '/api/admin/' + name + (name === 'funnel' ? '?days=' + encodeURIComponent(funnelDays.value) : '');
        return fetch(path, { headers: { Authorization: 'Bearer ' + value } })
          .then(function (r) { return r.json().then(function (body) { return { name: name, ok: r.ok, body: body }; }); })
          .catch(function (e) { return { name: name, ok: false, body: { error: e.message } }; });
      })).then(function (results) {
        var failed = 0;
        results.forEach(function (result) {
          panels[result.name].textContent = JSON.stringify(result.body, null, 2);
          if (result.name === 'latency') summaries.latency.textContent = latencySummary(result);
          if (result.name === 'errors') summaries.errors.textContent = errorsSummary(result);
          if (result.name === 'funnel') summaries.funnel.textContent = funnelSummary(result);
          if (!result.ok) failed++;
        });
        setStatus(failed ? failed + ' endpoint(s) failed. Check the token and server logs.' : 'Dashboard loaded.', failed ? 'error' : 'ok');
      });
    }

    function latencySummary(result) {
      if (!result.ok) return result.body.error || 'Latency endpoint failed.';
      var body = result.body || {};
      if (body.p95Ms == null) return 'No search requests recorded in the last ' + (body.windowDays || 7) + ' day(s).';
      return 'p95 ' + body.p95Ms + ' ms against ' + body.targetMs + ' ms target \u00b7 ' +
        body.samples + ' sample(s) \u00b7 ' + body.failures + ' failure(s) \u00b7 ' +
        (body.withinTarget ? 'within target' : 'ABOVE target');
    }

    function errorsSummary(result) {
      if (!result.ok) return result.body.error || 'Client-error endpoint failed.';
      var count = Number(result.body && result.body.count) || 0;
      return count ? count + ' client error(s) in the last 7 days.' : 'No client errors in the last 7 days.';
    }

    function funnelSummary(result) {
      if (!result.ok) return result.body.error || 'Funnel endpoint failed.';
      var body = result.body || {};
      var health = body.health || {};
      var sessions = body.sessions || {};
      var cohort = body.cohort || {};
      var noResult = body.noResult || {};
      var activation = body.activation || {};
      var allOfficeNoResult = Number((noResult.byOffice || {})['all']) || 0;
      var coverage = health.sessionCoverage == null ? 'unknown' : health.sessionCoverage + '%';
      var flags = Array.isArray(health.flags) && health.flags.length
        ? ' \u00b7 ' + health.flags.join('; ')
        : ' \u00b7 no health flags';
      var cohortText = cohort.sessions
        ? ' \u00b7 cohort ' + cohort.searched + ' searched / ' + cohort.saved + ' saved / ' +
          cohort.clicked + ' clicked / ' + cohort.confirmed + ' confirmed'
        : '';
      var noResultText = noResult.total
        ? ' \u00b7 no-result ' + noResult.total + ' (' + allOfficeNoResult + ' all-office)'
        : '';
      var failureText = activation.deliveryFailed ? ' \u00b7 ' + activation.deliveryFailed + ' delivery failure(s)' : '';
      return 'Last ' + (body.windowDays || 30) + ' days \u00b7 ' +
        (health.eventTotal || 0) + ' events \u00b7 ' +
        (health.clientEvents || 0) + ' client events \u00b7 ' +
        coverage + ' coverage (' + (health.coverageStatus || 'unknown') + ') \u00b7 ' +
        (sessions.homepage_view || 0) + ' homepage sessions' + cohortText + noResultText + failureText + flags;
    }

    function api(path, options) {
      var opts = options || {};
      opts.headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + token.value.trim() });
      return fetch(path, opts);
    }

    document.getElementById('admin-trigger').addEventListener('click', function () {
      var action = document.getElementById('admin-action-status');
      var button = this;
      button.disabled = true;
      action.textContent = 'Dispatching workflow\u2026';
      action.className = 'admin-status';
      api('/api/admin/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embassy: document.getElementById('admin-embassy').value })
      }).then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
        .then(function (result) {
          action.textContent = result.ok ? (result.body.message || 'Dispatched.') : (result.body.error || 'Dispatch failed.');
          action.className = 'admin-status ' + (result.ok ? 'ok' : 'error');
        })
        .catch(function (error) { action.textContent = error.message; action.className = 'admin-status error'; })
        .finally(function () { button.disabled = false; });
    });

    document.getElementById('admin-token-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var result = document.getElementById('admin-token-result');
      var name = document.getElementById('admin-token-name');
      if (!name.value.trim()) return;
      api('/api/admin/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.value.trim(), expiresDays: 90 })
      }).then(function (r) { return r.json().then(function (body) { return { ok: r.ok, body: body }; }); })
        .then(function (response) {
          result.hidden = false;
          if (!response.ok) { result.textContent = response.body.error || 'Could not create token.'; return; }
          result.textContent = 'Copy this token now; it is shown once:\n\n' + response.body.token;
          name.value = '';
        })
        .catch(function (error) { result.hidden = false; result.textContent = error.message; });
    });

    document.getElementById('admin-refresh').addEventListener('click', load);
    funnelDays.addEventListener('change', load);
    document.getElementById('admin-clear').addEventListener('click', function () {
      sessionStorage.removeItem('admin-token');
      token.value = '';
      Object.keys(panels).forEach(function (key) { panels[key].textContent = 'Not loaded.'; });
      Object.keys(summaries).forEach(function (key) { summaries[key].textContent = 'Not loaded.'; });
      setStatus('Token cleared.');
    });
    if (token.value) load();
  })();
