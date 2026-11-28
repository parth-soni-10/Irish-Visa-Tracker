/**
 * Privacy-light browser failure beacon.
 *
 * Sends only a fixed failure kind and the current pathname. It deliberately
 * does not send the error message, stack, query string, application number or
 * any identifier, and it never interrupts the page.
 */
(function () {
  if (window.__visaErrorReporting) return;
  window.__visaErrorReporting = true;
  var reported = Object.create(null);

  function report(kind) {
    if (reported[kind]) return;
    reported[kind] = true;
    try {
      fetch('/api/client-errors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ kind: kind, path: location.pathname })
      }).catch(function () {});
    } catch (error) {
      // Reporting must never cause another failure.
    }
  }

  window.addEventListener('error', function (event) {
    if (event && event.target && event.target !== window && event.target.tagName) {
      if (/^(SCRIPT|LINK)$/.test(event.target.tagName)) report('chunk_load');
      return;
    }
    report('script_error');
  });

  window.addEventListener('unhandledrejection', function () {
    report('unhandled_rejection');
  });
})();
