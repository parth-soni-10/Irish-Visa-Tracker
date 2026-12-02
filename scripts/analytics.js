/**
 * Analytics & Conversion Tracking
 * Handles GA4 events for key user actions.
 */

(function () {
  'use strict';

  // Event names matching GA4 recommended events + custom
  const EVENTS = {
    // Search & Results
    SEARCH_STARTED: 'search_started',
    SEARCH_RESULTS: 'search_results',
    SEARCH_NO_RESULTS: 'search_no_results',

    // Watchlist
    WATCH_ADDED: 'watch_added',
    WATCH_REMOVED: 'watch_removed',

    // Alerts
    ALERT_CREATED: 'alert_created',
    ALERT_TELEGRAM_START: 'alert_telegram_start',
    ALERT_TELEGRAM_LINKED: 'alert_telegram_linked',
    ALERT_PUSH_ENABLED: 'alert_push_enabled',

    // Content Engagement
    REFUSAL_GUIDE_VIEW: 'refusal_guide_view',
    WAIT_TIME_SUBMIT: 'wait_time_submit',
    SEASONAL_GUIDE_VIEW: 'seasonal_guide_view',
    AGENT_WIDGET_EMBED: 'agent_widget_embed',

    // PWA
    PWA_INSTALL_PROMPT: 'pwa_install_prompt',
    PWA_INSTALLED: 'pwa_installed',

    // Content Pages
    ARTICLE_READ: 'article_read',
    SCROLL_DEPTH: 'scroll_depth',

    // Errors
    SEARCH_ERROR: 'search_error',
    API_ERROR: 'api_error',
  };

  // Send event to GA4
  function trackEvent(eventName, params = {}) {
    if (typeof gtag !== 'function') return;
    try {
      gtag('event', eventName, {
        ...params,
        page_path: window.location.pathname,
        page_title: document.title,
      });
    } catch (e) {
      // Fail silently
    }
  }

  // Track scroll depth milestones
  function trackScrollDepth() {
    let maxDepth = 0;
    const milestones = [25, 50, 75, 100];
    const tracked = new Set();

    window.addEventListener('scroll', () => {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const scrollPercent = docHeight > 0 ? Math.round((scrollTop / docHeight) * 100) : 0;

      for (const milestone of milestones) {
        if (scrollPercent >= milestone && !tracked.has(milestone)) {
          tracked.add(milestone);
          trackEvent(EVENTS.SCROLL_DEPTH, {
            scroll_depth: milestone,
            content_type: getContentType(),
          });
        }
      }
    }, { passive: true });
  }

  // Determine content type from page
  function getContentType() {
    const path = window.location.pathname;
    if (path.startsWith('/refusal-reasons')) return 'refusal_guide';
    if (path.startsWith('/wait-times')) return 'wait_times';
    if (path.startsWith('/seasonal')) return 'seasonal_guide';
    if (path.startsWith('/agent-widget')) return 'agent_widget';
    if (path.startsWith('/refusal-reasons')) return 'refusal_guide';
    if (path.startsWith('/daily-summaries') || path.startsWith('/decisions')) return 'decision_list';
    if (path.startsWith('/visa-processing-times') || path.startsWith('/stamp-1g') || path.startsWith('/employment-permit')) return 'processing_times';
    if (path.startsWith('/status') || path.startsWith('/reports')) return 'status_report';
    if (path.startsWith('/agent-widget')) return 'partner';
    return 'general';
  }

  // Track article read (when user reaches bottom of article)
  function trackArticleRead() {
    let articleTracked = false;
    const article = document.querySelector('main article, main .page, main .wrap, #visa-dash .bp-page-cover');
    if (!article) return;

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0.9 && !articleTracked) {
          articleTracked = true;
          trackEvent(EVENTS.ARTICLE_READ, {
            content_type: getContentType(),
            page_path: window.location.pathname,
          });
          observer.disconnect();
        }
      }
    }, { threshold: 0.9 });

    observer.observe(article);
  }

  // Track search interactions
  function trackSearch() {
    const searchInput = document.getElementById('landing-q') || document.getElementById('home-search');
    const searchForm = document.getElementById('landing-search') || document.getElementById('home-search-form');

    if (searchInput) {
      let hasTrackedStart = false;
      searchInput.addEventListener('input', () => {
        if (!hasTrackedStart && searchInput.value.trim().length >= 3) {
          hasTrackedStart = true;
          trackEvent(EVENTS.SEARCH_STARTED, {
            query_length: searchInput.value.length,
            source: 'landing',
          });
        }
      });
    }

    if (searchForm) {
      searchForm.addEventListener('submit', () => {
        const query = searchInput?.value?.trim() || '';
        trackEvent(EVENTS.SEARCH_RESULTS, {
          query_length: query.length,
          has_query: query.length > 0,
          source: 'landing',
        });
      });
    }
  }

  // Track watchlist actions
  function trackWatchlist() {
    document.addEventListener('click', (e) => {
      const watchBtn = e.target.closest('[data-lookup-watch], [data-home-noresult-watch]');
      if (watchBtn) {
        const isSaved = watchBtn.getAttribute('aria-pressed') === 'true';
        trackEvent(isSaved ? EVENTS.WATCH_REMOVED : EVENTS.WATCH_ADDED, {
          application_number: watchBtn.getAttribute('data-lookup-watch') || watchBtn.getAttribute('data-home-noresult-watch'),
          office: watchBtn.getAttribute('data-lookup-watch-office') || document.getElementById('landing-office')?.value || 'all',
        });
      }
    });
  }

  // Track alert actions
  function trackAlerts() {
    document.addEventListener('click', (e) => {
      const alertBtn = e.target.closest('[data-lookup-alert], [data-home-noresult-alert]');
      if (alertBtn) {
        trackEvent(EVENTS.ALERT_CREATED, {
          application_number: alertBtn.getAttribute('data-lookup-alert') || alertBtn.getAttribute('data-home-noresult-alert'),
          office: alertBtn.getAttribute('data-lookup-alert-office') || document.getElementById('landing-office')?.value || 'all',
          source: alertBtn.hasAttribute('data-home-noresult-alert') ? 'no_result' : 'result',
        });
      }

      const telegramBtn = e.target.closest('[data-pwa-install][data-pwa-source="telegram"]');
      if (telegramBtn) {
        trackEvent(EVENTS.ALERT_TELEGRAM_START, {
          application_number: telegramBtn.getAttribute('data-pwa-source'),
        });
      }
    });
  }

  // Track PWA install
  function trackPWA() {
    let deferredPrompt;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      trackEvent(EVENTS.PWA_INSTALL_PROMPT, { platform: 'android' });
    });

    window.addEventListener('appinstalled', () => {
      trackEvent(EVENTS.PWA_INSTALLED, { platform: 'android' });
    });

    // iOS - track dismiss of install nudge
    document.addEventListener('click', (e) => {
      if (e.target.matches('[data-pwa-dismiss]')) {
        trackEvent('pwa_install_dismissed', { platform: 'ios' });
      }
    });
  }

  // Track refusal guide views
  function trackRefusalGuides() {
    if (window.location.pathname.startsWith('/refusal-reasons')) {
      trackEvent(EVENTS.REFUSAL_GUIDE_VIEW, {
        office: window.location.pathname.split('/')[2] || 'index',
      });
    }
  }

  // Track wait time submissions
  function trackWaitTimes() {
    const form = document.getElementById('wait-time-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        const formData = new FormData(form);
        trackEvent(EVENTS.WAIT_TIME_SUBMIT, {
          office: formData.get('office'),
          visa_type: formData.get('visaType'),
          outcome: formData.get('outcome'),
          days_waited: parseInt(formData.get('daysWaited'), 10),
        });
      });
    }
  }

  // Track seasonal guide views
  function trackSeasonalGuides() {
    if (window.location.pathname.startsWith('/seasonal')) {
      trackEvent(EVENTS.SEASONAL_GUIDE_VIEW, {
        guide: window.location.pathname.split('/')[2] || 'index',
      });
    }
  }

  // Track agent widget embed
  function trackAgentWidget() {
    if (window.location.pathname.startsWith('/agent-widget')) {
      trackEvent(EVENTS.AGENT_WIDGET_EMBED, {});
    }
  }

  // Track errors
  function trackErrors() {
    window.addEventListener('error', (e) => {
      trackEvent(EVENTS.API_ERROR, {
        message: e.message,
        filename: e.filename,
        lineno: e.lineno,
        colno: e.colno,
      });
    });

    window.addEventListener('unhandledrejection', (e) => {
      trackEvent(EVENTS.API_ERROR, {
        message: e.reason?.message || String(e.reason),
        type: 'unhandled_rejection',
      });
    });
  }

  // Initialize all tracking
  function init() {
    // Analytics is optional; without gtag there is nothing to send.
    if (typeof gtag === 'undefined') return;

    trackScrollDepth();
    trackArticleRead();
    trackSearch();
    trackWatchlist();
    trackAlerts();
    trackPWA();
    trackRefusalGuides();
    trackWaitTimes();
    trackSeasonalGuides();
    trackAgentWidget();
    trackErrors();

    // Track initial page view
    trackEvent('page_view', {
      page_path: window.location.pathname,
      page_title: document.title,
      content_type: getContentType(),
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
