/* Legacy tracker entry.
 *
 * Old bookmarks and external links use /?tracker=visa&tab=…, which used to
 * build the tracker shell after the main runtime loaded. The tracker now lives
 * at /visa with that shell in the served HTML, so move the browser there
 * before the app boots and keep the tab, view and query.
 *
 * This is an external file (the CSP forbids inline scripts) and is deliberately
 * tiny and cached. It only touches the legacy URLs; /visa and the landing page
 * are left alone.
 */
(function () {
  'use strict';

  var path = location.pathname;
  if (path !== '/' && path !== '/index.html') return;

  var params = new URLSearchParams(location.search);
  var tracker = params.get('tracker');
  var tab = params.get('tab');
  if (tracker !== 'visa' && !(tab && !tracker)) return;

  params.delete('tracker');
  var query = params.toString();
  location.replace('/visa' + (query ? '?' + query : '') + location.hash);
})();
