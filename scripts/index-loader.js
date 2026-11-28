/* Load the homepage's optional runtime after the first paint.
 *
 * Analytics charts, push subscriptions, schema refresh, service-worker
 * registration and the state observers are not needed to render or use the
 * tracker. The build folds them into /scripts/index-deferred.js and this tiny
 * loader requests that file once the page has finished loading. */
(function () {
  'use strict';

  var started = false;

  function load() {
    if (started) return;
    // In local development the source document already includes each optional
    // script, so there is no generated bundle to fetch.
    if (document.querySelector('script[data-deferred]')) return;
    started = true;

    var style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/styles/index-deferred.css';
    document.head.appendChild(style);

    var script = document.createElement('script');
    script.src = '/scripts/index-deferred.js';
    script.async = false;
    script.onerror = function () {
      // A failed optional bundle must not break the core tracker.
      if (window.console && window.console.warn) {
        window.console.warn('[tracker] optional scripts could not be loaded');
      }
    };
    document.body.appendChild(script);
  }

  if (document.readyState === 'complete') load();
  else window.addEventListener('load', load, { once: true });
})();
