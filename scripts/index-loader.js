/* Load the homepage's optional runtime after the first paint.
 *
 * Analytics charts, push subscriptions, schema refresh, service-worker
 * registration and the state observers are not needed to render or use the
 * tracker. The build folds them into /scripts/index-deferred.js and this tiny
 * loader requests that file once the page has finished loading.
 *
 * The build also splits the inlined stylesheet: rules that style a tab surface
 * no static shell renders (results, history, saved, alerts, tools) are written
 * to a hashed stylesheet and linked from data-late-css on <html>. Those rules
 * are only needed after an interaction, so they arrive after first paint. */
(function () {
  'use strict';

  var started = false;
  var lazyRequests = Object.create(null);

  // Scripts marked data-lazy stay inert in the document until the section
  // that needs them is near the viewport or the visitor interacts with it.
  // The build writes each group to /scripts/index-lazy-<name>.js.
  function loadLazy(name) {
    if (!name) return Promise.resolve();
    if (lazyRequests[name]) return lazyRequests[name];
    var inert = document.querySelector('script[data-bundle-lazy="' + name + '"]');
    if (!inert) return Promise.resolve();
    lazyRequests[name] = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = inert.getAttribute('src');
      script.async = false;
      script.onload = function () { resolve(); };
      script.onerror = function () {
        lazyRequests[name] = null;
        reject(new Error('lazy script failed: ' + name));
      };
      inert.parentNode.insertBefore(script, inert);
    });
    return lazyRequests[name];
  }
  window.__ivLoadLazy = loadLazy;

  function load() {
    if (started) return;
    // In local development the source document already includes each optional
    // script, so there is no generated bundle to fetch.
    if (document.querySelector('script[data-deferred]')) return;
    started = true;

    var loader = document.currentScript || document.querySelector('script[src*="index-loader.js"]');
    var version = loader && (loader.src.match(/[?&]v=([^&]+)/) || [])[1];
    function assetUrl(pathname) {
      return pathname + (version ? '?v=' + encodeURIComponent(version) : '');
    }

    var late = document.documentElement.getAttribute('data-late-css');
    if (late) {
      var extras = document.createElement('link');
      extras.rel = 'stylesheet';
      extras.href = late;
      document.head.appendChild(extras);
    }

    var style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = assetUrl('/styles/index-deferred.css');
    document.head.appendChild(style);

    var script = document.createElement('script');
    script.src = assetUrl('/scripts/index-deferred.js');
    script.async = false;
    script.onerror = function () {
      // A failed optional bundle must not break the core tracker.
      if (window.console && window.console.warn) {
        window.console.warn('[tracker] optional scripts could not be loaded');
      }
    };
    document.body.appendChild(script);
  }

  // The served HTML ships the core bundle as an inert data block
  // (type="text/plain"), so the browser does not request it before the first
  // paint. Every request that completes before the largest contentful paint is
  // render-blocking work on a slow device, which is why /visa measured a
  // simulated LCP of ~2.7 s even though its shell paints in under 600 ms.
  // Swap the real script in as soon as the first contentful paint happened.
  function startCore() {
    var inert = document.querySelector('script[data-bundle-late]');
    if (!inert) return;
    var script = document.createElement('script');
    script.src = inert.getAttribute('src');
    script.defer = true;
    inert.parentNode.replaceChild(script, inert);
  }

  // Run once the first paint is on screen. A hidden tab or a blocked observer
  // must not leave the tracker without its runtime, so a timer is the floor.
  function afterFirstPaint(callback) {
    var done = false;
    function run() {
      if (done) return;
      done = true;
      callback();
    }
    try {
      if (window.PerformanceObserver) {
        var observer = new PerformanceObserver(function (list) {
          var entries = list.getEntries();
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].name === 'first-contentful-paint') {
              observer.disconnect();
              window.requestAnimationFrame(run);
              return;
            }
          }
        });
        observer.observe({ type: 'paint', buffered: true });
      }
    } catch (error) { /* fall through to the timer */ }
    window.setTimeout(run, 1200);
  }

  afterFirstPaint(function () {
    startCore();
    if (document.readyState === 'complete') load();
    else window.addEventListener('load', load, { once: true });
  });
})();
