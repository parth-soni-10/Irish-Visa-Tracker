/* Load the below-the-fold stylesheet after the first screen has painted.
 *
 * The office pages inline only the rules that style the header, cover, search
 * and office strip. The rules for the report tables, analysis, FAQ and footer
 * travel in one shared stylesheet. Loading that sheet after the load event
 * keeps it off the first-paint path while still giving the full page the same
 * look once it arrives.
 *
 * With JavaScript off, the page carries a <noscript> link to the same sheet.
 */
(function () {
  'use strict';

  var href = document.documentElement.getAttribute('data-late-css');
  if (!href) return;

  var started = false;

  function load() {
    if (started) return;
    started = true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }

  function afterPaint() {
    window.requestAnimationFrame(function () {
      window.setTimeout(load, 0);
    });
  }

  if (document.readyState === 'complete') afterPaint();
  else window.addEventListener('load', afterPaint, { once: true });
})();
