(function () {
  'use strict';

  var THEME_KEY = 'visa-theme';
  var menus = Array.prototype.slice.call(
    document.querySelectorAll('details.sitebar-menu, details.sitebar-prefs')
  );

  function close(menu, restoreFocus) {
    if (!menu.open) return;
    menu.open = false;
    if (restoreFocus) {
      var summary = menu.querySelector('summary');
      if (summary) summary.focus();
    }
  }

  document.addEventListener('click', function (event) {
    menus.forEach(function (menu) {
      if (menu.open && !menu.contains(event.target)) close(menu, false);
    });
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    menus.forEach(function (menu) {
      if (!menu.open) return;
      event.preventDefault();
      close(menu, true);
    });
  });

  menus.forEach(function (menu) {
    menu.addEventListener('toggle', function () {
      if (!menu.open) return;
      menus.forEach(function (other) {
        if (other !== menu) close(other, false);
      });
    });
  });

  function readTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch (error) {
      return 'light';
    }
  }

  function applyTheme(theme, notify) {
    var dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0b1220' : '#ffffff');
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      var button = buttons[i];
      button.setAttribute('aria-pressed', dark ? 'true' : 'false');
      // Keep the current visible label (Light/Dark) in the accessible name so
      // voice-control users can refer to the button by what they see.
      button.setAttribute('aria-label', dark
        ? 'Dark theme. Switch to light theme.'
        : 'Light theme. Switch to dark theme.');
      var label = button.querySelector('[data-theme-label]');
      if (label) label.textContent = dark ? 'Dark' : 'Light';
      // The icon matches the current theme: a sun in light mode, a moon in dark.
      var sun = button.querySelector('.sitebar-pref-icon-sun');
      var moon = button.querySelector('.sitebar-pref-icon-moon');
      if (sun) sun.toggleAttribute('hidden', dark);
      if (moon) moon.toggleAttribute('hidden', !dark);
      if (notify) {
        var shown = dark ? moon : sun;
        if (shown && !matchMedia('(prefers-reduced-motion: reduce)').matches) shown.animate([{opacity:0,filter:'blur(3px)'},{opacity:1,filter:'blur(0)'}],{duration:160,easing:'ease-out'});
      }
    }
    if (notify) {
      document.dispatchEvent(new CustomEvent('visa:themechange', { detail: { theme: dark ? 'dark' : 'light' } }));
    }
  }

  function initTheme() {
    // One theme choice for the whole site. The dashboard applies its own
    // scoped theme from this same preference; every other page uses the
    // shared dark palette in pages.css / monthly-report.css.
    applyTheme(readTheme(), false);
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(THEME_KEY, next); } catch (error) { /* private mode */ }
        if (!matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches || !document.startViewTransition) { applyTheme(next, true); return; }
        var rect = this.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, root = document.documentElement;
        try {
          var tr = document.startViewTransition(function () { applyTheme(next, true); });
          tr.ready.then(function () { root.animate({ clipPath: ['circle(0 at ' + x + 'px ' + y + 'px)', 'circle(' + Math.hypot(innerWidth, innerHeight) + 'px at ' + x + 'px ' + y + 'px)'] }, { duration: 220, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }); }).catch(function () {});
        } catch (error) { applyTheme(next, true); }
      });
    }
  }

  document.documentElement.classList.add('ui');
  initTheme();

  // Plain copy-link button. The build writes the page URL into data-copy-url,
  // so this copies the real page without a third-party widget or script.
  document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-copy-url]') : null;
    if (!button) return;
    var url = button.getAttribute('data-copy-url') || '';
    if (!url) return;
    var label = button.getAttribute('data-copy-label') || button.textContent;
    var scope = button.closest ? button.closest('[data-share-links]') : button.parentNode;
    var status = scope && scope.querySelector ? scope.querySelector('[data-copy-status]') : null;
    function showState(ok) {
      button.textContent = ok ? 'Copied' : 'Copy failed';
      button.setAttribute('data-copy-state', ok ? 'copied' : 'failed');
      if (status) {
        status.textContent = ok
          ? 'Link copied to clipboard.'
          : 'Copy failed. Copy the link from the address bar.';
      }
      window.setTimeout(function () {
        button.textContent = label;
        button.removeAttribute('data-copy-state');
        if (status) status.textContent = '';
      }, 2000);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { showState(true); }, function () { showState(false); });
      return;
    }
    var area = document.createElement('textarea');
    area.value = url;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var copied = false;
    try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
    area.remove();
    showState(copied);
  });

  // Print styles replace the site chrome with the page itself. The timestamp
  // is stamped onto the body so the print-only header can show when the copy
  // was made, including when the print dialog opens long after page load.
  function stampPrintDate() {
    try {
      document.body.setAttribute('data-print-date', new Date().toLocaleDateString('en-IE', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      }));
    } catch (error) { /* printing still works without the date */ }
  }
  stampPrintDate();
  window.addEventListener('beforeprint', stampPrintDate);

  // Give the content pages the same cover language as the tracker without
  // asking 38 hand-maintained documents to repeat the wrapper. The cover is
  // an enhancement: the heading and lede remain the same elements, in the same
  // reading order, and the page is fully readable if this script never runs.
  function wrapPageCover() {
    if (document.querySelector('.bp-page-cover')) return;
    var main = document.querySelector('main.page');
    var monthly = false;
    if (!main) {
      main = document.querySelector('main.wrap');
      monthly = !!main;
    }
    if (!main) return;

    var children = Array.prototype.slice.call(main.children);
    var head = children.filter(function (node) { return node.tagName === 'H1'; })[0];
    if (!head) return;

    var endClass = monthly ? 'note' : 'page-lede';
    var end = null;
    for (var i = children.indexOf(head); i < children.length; i++) {
      if (children[i].classList && children[i].classList.contains(endClass)) {
        end = children[i];
        break;
      }
    }
    if (!end) end = head;
    var last = children.indexOf(end);
    if (last < 0) return;

    var cover = document.createElement('div');
    cover.className = 'bp-page-cover';
    cover.setAttribute('data-bp-cover', '');
    main.insertBefore(cover, children[0]);
    for (var j = 0; j <= last; j++) cover.appendChild(children[j]);

  }

  wrapPageCover();

  // ---- Motion polish -----------------------------------------------------
  // One place for the shared motion: below-the-fold reveals, KPI count-up and
  // the View Transitions helper used by the tracker's tab and filter redraws.
  // Everything is off when prefers-reduced-motion: reduce matches, and every
  // effect is an enhancement: no class is added without this script.
  var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var motionUpdating = false;
  var revealObserver = null;
  var countObserver = null;
  var REVEAL_SELECTOR = 'main section, main .tracker-grid, main .landing-guides, main .landing-alert-line, main .landing-foot, .latest-official, .office-directory';
  var COUNT_SELECTOR = '.status-card strong, .status-metric strong, .status-kpis strong, #stat-decisions, #stat-approval, .card .value';

  function motionReduced() {
    return !!(motionQuery && motionQuery.matches);
  }

  function runViewTransition(update) {
    if (motionUpdating || motionReduced() || typeof document.startViewTransition !== 'function') {
      return update();
    }
    try {
      var transition = document.startViewTransition(function() {
        motionUpdating = true;
        try {
          return update();
        } finally {
          motionUpdating = false;
        }
      });
      return transition && transition.updateCallbackDone ? transition.updateCallbackDone : update();
    } catch (error) {
      return update();
    }
  }

  function parseCount(text) {
    var trimmed = String(text == null ? '' : text).trim();
    if (!/^\d[\d,]*(?:\.\d+)?%?$/.test(trimmed)) return null;
    var raw = trimmed.replace(/[,%]/g, '');
    var value = Number(raw);
    if (!isFinite(value)) return null;
    return {
      text: trimmed,
      value: value,
      decimals: (raw.split('.')[1] || '').length,
      grouped: trimmed.indexOf(',') !== -1,
      percent: /%$/.test(trimmed)
    };
  }

  function formatCount(value, spec) {
    var text = spec.grouped
      ? value.toLocaleString('en-US', {
          minimumFractionDigits: spec.decimals,
          maximumFractionDigits: spec.decimals
        })
      : value.toFixed(spec.decimals);
    return text + (spec.percent ? '%' : '');
  }

  function countElement(el) {
    if (el.hasAttribute('data-bp-counted')) return;
    var spec = parseCount(el.textContent);
    if (!spec || !spec.value) {
      el.setAttribute('data-bp-counted', '1');
      return;
    }
    el.setAttribute('data-bp-counted', '1');
    if (motionReduced()) return;
    var live = el.closest ? el.closest('[aria-live]') : null;
    var previousBusy = live ? live.getAttribute('aria-busy') : null;
    if (live) live.setAttribute('aria-busy', 'true');
    var start = null;
    var duration = 300;
    function finish() {
      el.textContent = spec.text;
      if (live) {
        if (previousBusy === null) live.removeAttribute('aria-busy');
        else live.setAttribute('aria-busy', previousBusy);
      }
    }
    function frame(now) {
      if (start === null) start = now;
      var progress = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      var step = Math.pow(10, spec.decimals);
      el.textContent = formatCount(Math.round(spec.value * eased * step) / step, spec);
      if (progress < 1) window.requestAnimationFrame(frame);
      else finish();
    }
    if (typeof window.requestAnimationFrame !== 'function') {
      finish();
      return;
    }
    window.requestAnimationFrame(frame);
  }

  function revealElement(el) {
    if (el.hasAttribute('data-bp-revealed')) return;
    el.setAttribute('data-bp-revealed', '1');
    el.classList.add('bp-reveal');
    var done = false;
    function clear() {
      if (done) return;
      done = true;
      el.classList.remove('bp-reveal');
      el.removeEventListener('animationend', onEnd);
    }
    function onEnd(event) {
      if (event.target === el) clear();
    }
    el.addEventListener('animationend', onEnd);
    window.setTimeout(clear, 700);
  }

  function ensureMotionObservers() {
    if (revealObserver || countObserver || !('IntersectionObserver' in window)) return;
    revealObserver = new IntersectionObserver(function(entries) {
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].isIntersecting) continue;
        revealObserver.unobserve(entries[i].target);
        revealElement(entries[i].target);
      }
    }, { rootMargin: '0px 0px -40px 0px', threshold: 0 });
    countObserver = new IntersectionObserver(function(entries) {
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].isIntersecting) continue;
        countObserver.unobserve(entries[i].target);
        countElement(entries[i].target);
      }
    }, { rootMargin: '0px 0px -40px 0px', threshold: 0 });
  }

  function prepareReveal(el) {
    if (!el.isConnected || el.hasAttribute('data-bp-motion')) return;
    var rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    el.setAttribute('data-bp-motion', '1');
    if (rect.top < (window.innerHeight || document.documentElement.clientHeight || 0)) {
      // Already on screen (or above it): no entrance animation.
      el.setAttribute('data-bp-revealed', '1');
      return;
    }
    revealObserver.observe(el);
  }

  function prepareCount(el) {
    if (!el.isConnected || el.hasAttribute('data-bp-motion')) return;
    if (!parseCount(el.textContent)) return;
    var rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    el.setAttribute('data-bp-motion', '1');
    var viewport = window.innerHeight || document.documentElement.clientHeight || 0;
    if (rect.top < viewport) {
      if (rect.bottom > 0) {
        window.requestAnimationFrame(function() { countElement(el); });
      } else {
        el.setAttribute('data-bp-counted', '1');
      }
      return;
    }
    countObserver.observe(el);
  }

  function scanMotion(root) {
    if (motionReduced() || !('IntersectionObserver' in window)) return;
    ensureMotionObservers();
    if (!revealObserver || !countObserver) return;
    var scope = root && root.querySelectorAll ? root : document;
    var reveals = [];
    var counts = [];
    if (scope !== document && scope.nodeType === 1 && scope.matches) {
      if (scope.matches(REVEAL_SELECTOR)) reveals.push(scope);
      if (scope.matches(COUNT_SELECTOR)) counts.push(scope);
    }
    reveals = reveals.concat(Array.prototype.slice.call(scope.querySelectorAll(REVEAL_SELECTOR)));
    counts = counts.concat(Array.prototype.slice.call(scope.querySelectorAll(COUNT_SELECTOR)));
    for (var i = 0; i < reveals.length; i++) prepareReveal(reveals[i]);
    for (var j = 0; j < counts.length; j++) prepareCount(counts[j]);
  }

  function startMotion() {
    if (motionReduced()) return;
    scanMotion(document);
    if (!window.MutationObserver) return;
    var scheduled = false;
    var pending = [];
    new MutationObserver(function(records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1) pending.push(added[j]);
        }
      }
      if (!pending.length || scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(function() {
        scheduled = false;
        var batch = pending;
        pending = [];
        for (var k = 0; k < batch.length; k++) {
          if (batch[k].isConnected) scanMotion(batch[k]);
        }
      });
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.body) startMotion();
  else document.addEventListener('DOMContentLoaded', startMotion);

  window.IVTMotion = {
    run: runViewTransition,
    refresh: function(root) { scanMotion(root || document); },
    reduced: motionReduced
  };
})();
