/**
 * Cookie Consent Banner (GDPR/ePrivacy compliant)
 * Minimal banner that appears only when analytics cookies are not yet accepted.
 */

(function () {
  'use strict';

  const CONSENT_KEY = 'ivt_cookie_consent';
  const CONSENT_VERSION = 1;

  function getConsent() {
    try {
      const stored = localStorage.getItem(CONSENT_KEY);
      if (!stored) return null;
      const data = JSON.parse(stored);
      return data.version === CONSENT_VERSION ? data : null;
    } catch {
      return null;
    }
  }

  function setConsent(accepted) {
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify({
        version: CONSENT_VERSION,
        accepted,
        timestamp: new Date().toISOString(),
      }));
    } catch {
      // Ignore storage errors
    }
  }

  function loadAnalytics() {
    // GA4 is already loaded via gtag in site-chrome
    // Just enable page_view tracking
    if (typeof gtag === 'function') {
      gtag('config', 'G-XXXXXXXXXX', {
        anonymize_ip: true,
        send_page_view: true,
      });
    }
  }

  function createBanner() {
    const banner = document.createElement('div');
    banner.id = 'cookie-consent-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', 'Cookie consent');
    banner.innerHTML = `
      <div class="cookie-consent-content">
        <p>We use analytics cookies to understand how you use this site so we can improve it. <a href="/privacy#cookies" rel="noopener">Learn more</a>.</p>
        <div class="cookie-consent-actions">
          <button type="button" class="btn cookie-accept" data-consent="accept">Accept analytics</button>
          <button type="button" class="export-btn cookie-decline" data-consent="decline">Decline</button>
        </div>
      </div>
    `;

    banner.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-consent]');
      if (!btn) return;
      const accepted = btn.dataset.consent === 'accept';
      setConsent(accepted);
      if (accepted) loadAnalytics();
      banner.remove();
    });

    return banner;
  }

  function init() {
    const consent = getConsent();
    if (consent === null) {
      // No consent yet - show banner after a short delay
      setTimeout(() => {
        const main = document.querySelector('main');
        if (main) {
          main.insertAdjacentElement('beforebegin', createBanner());
        }
      }, 1000);
    } else if (consent.accepted) {
      loadAnalytics();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
