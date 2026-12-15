(function() {
  'use strict';
  var WIDGET_ORIGIN = (function() {
    try { return new URL(document.currentScript.src).origin; }
    catch (error) { return 'https://irishvisaupdatetracker.pages.dev'; }
  })();
  var WIDGET_VERSION = '1.0.0';

  function createWidget(config) {
    var container = document.getElementById(config.containerId || 'ivt-widget');
    if (!container) {
      console.error('IVT Widget: container not found');
      return;
    }
    container.innerHTML = '';
    container.style.display = 'block';

    var iframe = document.createElement('iframe');
    iframe.src = WIDGET_ORIGIN + '/widget/search?' + new URLSearchParams({
      theme: config.theme || 'light',
      office: config.office || '',
      lang: config.lang || 'en',
      brand: config.brand || '',
      utm_source: config.utmSource || 'widget',
      utm_medium: 'embed',
      utm_campaign: config.utmCampaign || 'agent_widget'
    }).toString();
    iframe.title = 'Irish Visa Decision Tracker — check your decision';
    iframe.style.width = '100%';
    iframe.style.minHeight = config.height || '420px';
    iframe.style.border = '0';
    iframe.style.borderRadius = '8px';
    iframe.style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)';
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('allow', 'clipboard-write');
    container.appendChild(iframe);

    // Responsive height adjustment via postMessage
    window.addEventListener('message', function(event) {
      if (event.origin !== WIDGET_ORIGIN) return;
      if (event.data && event.data.type === 'ivt:resize') {
        iframe.style.minHeight = event.data.height + 'px';
      }
    });
  }

  // Auto-init from data attributes
  document.addEventListener('DOMContentLoaded', function() {
    var scripts = document.querySelectorAll('script[data-ivt-widget]');
    scripts.forEach(function(script) {
      var config = {
        containerId: script.getAttribute('data-container') || 'ivt-widget',
        theme: script.getAttribute('data-theme'),
        office: script.getAttribute('data-office'),
        lang: script.getAttribute('data-lang'),
        brand: script.getAttribute('data-brand'),
        utmSource: script.getAttribute('data-utm-source'),
        utmCampaign: script.getAttribute('data-utm-campaign'),
        height: script.getAttribute('data-height')
      };
      createWidget(config);
    });
  });

  // Expose for manual init
  window.IVTWidget = { create: createWidget };
})();