(function() {
            // Static data files committed by the scraper workflow - no backend,
            // no secrets, no configuration. Same shape the Apps Script API
            // used to serve, so every render path below is untouched.
            const VISA_DATA_URL = 'data/visa_decisions.json';
            // Columnar build of the same rows: a third of the transfer and a
            // much smaller JSON.parse for the History and Saved tabs.
            const VISA_COMPACT_URL = 'data/visa_compact.json';
            const VISA_PREVIEW_URL = 'data/search_preview.json';
            const VISA_META_URL = 'data/visa_meta.json';
            const TRACKING_STARTED = '2026-07-13';
            const EXCLUDE_FROM_AVERAGES = '2026-07-12';
            const CACHE_FRESH_MS = 5 * 60 * 1000;
            const NO_UPLOAD_MESSAGE = "Visa office hasn't uploaded any sheet until now, check back later, or come back tomorrow";
            const WEEKEND_MESSAGE = "Saturday/Sunday, Visa Office is closed";
            const WATCH_OFFICE_NAMES = {
                'new-delhi': 'New Delhi', beijing: 'Beijing', dublin: 'Dublin',
                'abu-dhabi': 'Abu Dhabi', abuja: 'Abuja', ankara: 'Ankara'
            };
            const WATCH_OFFICES = Object.keys(WATCH_OFFICE_NAMES);
            const WATCH_LIMIT = 10;
            const OFFICE_ARCHIVE_PREFIX = 'data/embassy-';
            const DATA_MANIFEST_URL = 'data/data_manifest.json';
            const FRESHNESS_URL = 'data/freshness.json';
            const OFFLINE_INDEX_URL = 'data/search_fallback.json';
            // The build injects the homepage <title> with the newest official file
            // date and its decision count. Keep that value: the landing page must
            // not swap a data-rich snippet for a generic one when it renders,
            // because the title a search engine shows is the rendered DOM's.
            const LANDING_TITLE = document.title;
            const OFFICE_SOURCE_URLS = {
                'new-delhi': 'https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/',
                beijing: 'https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/',
                dublin: 'https://www.irishimmigration.ie/visa-decisions/',
                'abu-dhabi': 'https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/',
                abuja: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/',
                ankara: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/'
            };
            const OFFICE_COVERAGE = {
                'new-delhi': 'Daily published decisions',
                beijing: 'Latest published snapshot',
                dublin: 'Latest published snapshot',
                'abu-dhabi': 'Dated weekly reports',
                abuja: 'Dated weekly reports',
                ankara: 'Dated weekly reports'
            };
            // Boot-time device-capability detector. Runs once at the top of
            // the IIFE (the page is already parsing this script which lives
            // at the end of <body>, so document.body exists). Sets:
            //   body[data-env]      = "desktop" | "touch" | "hybrid"
            //   body[data-canHover] = "1" or "0"
            // so the CSS layer can target them. Listens for capability
            // change (e.g. external mouse/keyboard plugged into iPad) so
            // the data attributes update without a reload.
            (function() {
                function detect() {
                    var hov = window.matchMedia && window.matchMedia('(hover: hover)').matches;
                    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
                    var env = (hov && !coarse) ? 'desktop' : coarse ? 'touch' : 'hybrid';
                    var b = document.body;
                    if (b) {
                        b.dataset.env = env;
                        b.dataset.canHover = hov ? '1' : '0';
                    }
                }
                detect();
                var mqH = window.matchMedia && window.matchMedia('(hover: hover)');
                var mqP = window.matchMedia && window.matchMedia('(pointer: coarse)');
                if (mqH && mqH.addEventListener) mqH.addEventListener('change', detect);
                if (mqP && mqP.addEventListener) mqP.addEventListener('change', detect);
            })();

            // ===== LazyLoader: on-demand loading of heavy libraries =====
            // Provides promise-based loading with deduplication and error handling
            const LazyLoader = (function() {
                const loaded = new Map();
                const loading = new Map();

                function loadScript(src, globalVar) {
                    // Always hand back a promise: cached loads store the resolved value,
                    // and callers can chain .then on the result.
                    if (loaded.has(src)) return Promise.resolve(loaded.get(src));
                    if (loading.has(src)) return loading.get(src);

                    const promise = new Promise((resolve, reject) => {
                        if (document.querySelector('script[src="' + src + '"]')) {
                            // Script already in DOM, wait for it to be ready
                            const checkReady = setInterval(() => {
                                if (globalVar && window[globalVar]) {
                                    clearInterval(checkReady);
                                    resolve(window[globalVar]);
                                } else if (!globalVar) {
                                    clearInterval(checkReady);
                                    resolve();
                                }
                            }, 50);
                            return;
                        }

                        const script = document.createElement('script');
                        script.src = src;
                        script.async = true;
                        script.onload = () => {
                            if (globalVar && window[globalVar]) {
                                resolve(window[globalVar]);
                            } else {
                                resolve();
                            }
                        };
                        script.onerror = (err) => reject(new Error('Failed to load ' + src));
                        document.head.appendChild(script);
                    });

                    loading.set(src, promise);
                    promise.then(
                        (val) => { loaded.set(src, val); loading.delete(src); },
                        (err) => { loading.delete(src); throw err; }
                    );
                    return promise;
                }

                return {
                    // SheetJS (xlsx) for Excel export
                    xlsx: () => loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'XLSX'),

                    // jsPDF for PDF export
                    jspdf: () => loadScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', 'jspdf'),

                    // jsPDF autoTable plugin
                    jspdfAutotable: () => loadScript('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.1/dist/jspdf.plugin.autotable.min.js'),

                    // Generic script loader
                    load: (src, globalVar) => loadScript(src, globalVar),

                    // Check if already loaded
                    isLoaded: (src) => loaded.has(src),

                    // Preload multiple libraries in parallel
                    preload: (...sources) => Promise.all(sources.map(([src, globalVar]) => loadScript(src, globalVar)))
                };
            })();

            const root = document.getElementById('visa-dash');
            let cache = null;
            let dataComplete = false;
            let previewMeta = null;
            let previewPromise = null;
            let dataVersion = 0;
            let datasetModel = null;
            let pastLayoutCache = null;
            let pastRowsCache = null;

            // WCAG: scrollable regions must be keyboard-focusable (Safari).
            function ensureScrollableFocusable() {
                document.querySelectorAll('#visa-dash .table-wrap').forEach(function(el) {
                    if (el.getAttribute('tabindex') === null) {
                        el.setAttribute('tabindex', '0');
                        el.setAttribute('role', 'region');
                        if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', 'Results table');
                    }
                });
            }
            let cacheFetchedAt = null;
            let dataPromise = null;
            function readStoredTheme() {
                try {
                    return localStorage.getItem('visa-theme') === 'dark' ? 'dark' : 'light';
                } catch (error) {
                    return 'light';
                }
            }
            let theme = readStoredTheme();

            // One random page-session key, held only in memory. It lets the
            // funnel count one visit without a persistent cookie or profile.
            var pageSessionId = (function () {
                try {
                    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
                        return window.crypto.randomUUID();
                    }
                } catch (error) { /* fall through */ }
                return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
            })();

            // A stable 50/50 bucket for copy experiments. It is derived from the
            // in-memory page-session key, so a visitor sees one variant for the
            // visit and there is no persistent assignment or cookie.
            function abVariant() {
                var id = String(pageSessionId || '');
                var hash = 2166136261;
                for (var index = 0; index < id.length; index += 1) {
                    hash ^= id.charCodeAt(index);
                    hash = Math.imul(hash, 16777619);
                }
                return (hash >>> 0) % 2 === 0 ? 'a' : 'b';
            }

            function trackConversion(event, source, office) {                var payload = {
                    event: event,
                    source: source || 'web',
                    session_id: pageSessionId,
                    device: (document.body && document.body.dataset.env === 'touch') ||
                        (window.matchMedia && window.matchMedia('(max-width: 760px)').matches)
                        ? 'mobile' : 'desktop'
                };
                var selectedOffice = office || homeSearchOffice || 'all';
                if (selectedOffice === 'all' || WATCH_OFFICES.indexOf(selectedOffice) !== -1) {
                    payload.office = selectedOffice;
                }
                var payloadJson = JSON.stringify(payload);
                if (navigator.sendBeacon) {
                    try {
                        // A text/plain beacon is CORS-safelisted and avoids a
                        // preflight failure mode on older browsers. The event
                        // endpoint parses JSON regardless of content type.
                        if (navigator.sendBeacon('/api/events', new Blob([payloadJson], { type: 'text/plain;charset=UTF-8' }))) return;
                    } catch { /* fall through to fetch */ }
                }
                fetch('/api/events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: payloadJson,
                    keepalive: true
                }).catch(function() {});
            }
            var _searchStartedTracked = false;
            var _lastApplicationSearch = '';
            var _lastApplicationSearchAt = 0;
            var _noResultTimer = null;
            var _alertCtaTracked = Object.create(null);

            // A valid application search must always have a started event, even
            // when the number arrives by paste, autofill or a prefilled URL.
            function trackSearchStarted(source, office) {
                if (_searchStartedTracked) return;
                _searchStartedTracked = true;
                trackConversion('search_started', source, office);
            }

            // Enter fires both keydown and submit. Count the committed search
            // once, while still allowing the same number to be searched again
            // later in the session.
            function trackApplicationSearch(term, source, office) {
                var number = normalizeIRL(term || '');
                if (number.length < 6) return;
                var key = number + '|' + (office || 'all');
                var now = Date.now();
                if (key === _lastApplicationSearch && now - _lastApplicationSearchAt < 2000) return;
                _lastApplicationSearch = key;
                _lastApplicationSearchAt = now;
                trackSearchStarted(source, office);
                trackConversion('application_search', source, office);
            }

            function cancelNoResultTracking() {
                if (!_noResultTimer) return;
                clearTimeout(_noResultTimer);
                _noResultTimer = null;
            }

            // Debounced lookups repaint as the visitor types. Wait for the term
            // to settle before recording a no-result, so one search cannot emit
            // an event for every prefix.
            function scheduleNoResultTracking(term, source, office) {
                var number = normalizeIRL(term || '');
                if (number.length < 6) return;
                cancelNoResultTracking();
                _noResultTimer = setTimeout(function() {
                    _noResultTimer = null;
                    trackConversion('search_no_result', source, office);
                }, 1000);
            }

            // The result and no-result cards both contain an alert CTA. Record
            // one view per search, not one per card or per repaint.
            function trackAlertCtaView(term, source, office) {
                var number = normalizeIRL(term || '');
                if (number.length < 4) return;
                var key = source + '|' + number + '|' + (office || 'all');
                if (_alertCtaTracked[key]) return;
                _alertCtaTracked[key] = true;
                trackConversion('alert_cta_view', source, office);
            }
            function alertStatusElement(trigger) {
                if (trigger && trigger.closest) {
                    var watch = trigger.closest('[data-watch-notify]');
                    if (watch) return watch.querySelector('[data-watch-notify-status]');
                    var empty = trigger.closest('.home-lookup-empty');
                    if (empty) return ensureLiveStatus(empty.querySelector('.home-noresult-notify'), 'home-noresult-status', 'data-home-noresult-status');
                    var card = trigger.closest('.lookup-result-card');
                    if (card) return resultStatusEl(card);
                }
                return document.getElementById('alert-status');
            }

            // An empty live region is noise in the accessibility tree and in a
            // screen reader's landmark list, so each status box is created the
            // first time it has something to say.
            function ensureLiveStatus(container, className, dataAttr) {
                if (!container) return null;
                var el = container.querySelector('[' + dataAttr + ']');
                if (!el) {
                    el = document.createElement('div');
                    el.className = className;
                    el.setAttribute(dataAttr, '');
                    el.setAttribute('role', 'status');
                    el.setAttribute('aria-live', 'polite');
                    container.appendChild(el);
                }
                return el;
            }
            function resultStatusEl(card) {
                return ensureLiveStatus(card, 'lookup-result-status', 'data-lookup-action-status');
            }
            function noResultStatusEl() {
                var notify = document.querySelector('.home-noresult-notify');
                return ensureLiveStatus(notify, 'home-noresult-status', 'data-home-noresult-status');
            }

            function setAlertStatus(element, text, isError) {
                if (!element) return;
                element.textContent = text;
                element.classList.toggle('is-error', Boolean(isError));
            }

            async function openAlertFallback(number, office, message) {
                await switchTab('alerts');
                if (activeTab !== 'alerts') return;
                var form = document.getElementById('alert-form');
                if (!form) return;
                var app = form.querySelector('input[name="application_number"]');
                var embassy = form.querySelector('select[name="embassy"]');
                if (app) app.value = number;
                if (embassy) {
                    embassy.value = office;
                    embassy.dispatchEvent(new Event('change', { bubbles: true }));
                }
                var alertStatus = document.getElementById('alert-status');
                if (alertStatus && message) setAlertStatus(alertStatus, message, true);
                form.scrollIntoView({ behavior: 'smooth', block: 'center' });
                var focus = form.querySelector('#telegram-alert-btn');
                if (focus) focus.focus({ preventScroll: true });
            }

            // Poll only the token this browser just created. The endpoint never
            // returns the application number or Telegram identity.
            async function pollTelegramLink(token, number, source, office, statusEl) {
                if (!token) return;
                var deadline = Date.now() + 90000;
                while (Date.now() < deadline) {
                    await new Promise(function(resolve) { setTimeout(resolve, 2500); });
                    try {
                        var response = await fetch('/api/telegram/link/status?token=' + encodeURIComponent(token), {
                            headers: { Accept: 'application/json' }
                        });
                        var data = await response.json().catch(function() { return {}; });
                        if (data.status === 'linked') {
                            trackConversion('alert_telegram_link_confirmed', source, office);
                            setAlertStatus(statusEl, 'Telegram alerts are linked for ' + number + '. Only decisions published after this link will alert.');
                            return;
                        }
                        if (data.status === 'expired' || data.status === 'unknown') {
                            setAlertStatus(statusEl, 'This link expired. Try Telegram alerts again.', true);
                            return;
                        }
                    } catch (error) { /* the status is advisory; keep waiting */ }
                }
            }
            window.__IVT_TELEGRAM_POLL__ = pollTelegramLink;

            async function openAlertForResult(number, office, source, trigger) {
                if (!number) return;
                var safeOffice = WATCH_OFFICES.indexOf(office) !== -1 ? office : 'new-delhi';
                var label = source || 'lookup_result';
                var statusEl = alertStatusElement(trigger);
                trackConversion('alert_telegram_click', label, safeOffice);
                setAlertStatus(statusEl, 'Opening Telegram\u2026');
                // Open the tab during the click; a tab opened after the fetch
                // below is treated as a popup by most browsers.
                var pendingTab = null;
                try { pendingTab = window.open('about:blank', '_blank'); } catch (error) {}
                try {
                    var response = await fetch('/api/telegram/start', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ application_number: number, embassy: safeOffice })
                    });
                    var data = await response.json().catch(function() { return {}; });
                    if (!response.ok || !data.url) {
                        if (pendingTab) pendingTab.close();
                        await openAlertFallback(number, safeOffice, data.error || 'Telegram alerts are not available yet. Use the form below.');
                        return;
                    }
                    if (pendingTab) {
                        try {
                            pendingTab.opener = null;
                            pendingTab.location.href = data.url;
                        } catch (error) {
                            pendingTab = null;
                        }
                    }
                    trackConversion('alert_telegram_opened', label, safeOffice);
                    if (pendingTab) {
                        setAlertStatus(statusEl, 'Press Start in Telegram to finish linking ' + number + '.');
                    } else if (statusEl) {
                        statusEl.innerHTML = 'Open Telegram to finish linking. <a href="' + escapeHtml(data.url) +
                            '" target="_blank" rel="noopener">Open Telegram</a>';
                        statusEl.classList.remove('is-error');
                    }
                    pollTelegramLink(data.token, number, label, safeOffice, statusEl);
                } catch (error) {
                    if (pendingTab) pendingTab.close();
                    await openAlertFallback(number, safeOffice, 'Could not reach Telegram. Use the form below.');
                }
            }

            // ---------------- URL state (deep-linkable views) ----------------
            // Tabs, the Home search term, and the Past date filter live in the
            // query string, so every view can be bookmarked/shared and survives
            // reloads. Tab switches push history entries; search/date updates
            // replace the current one (no per-keystroke history spam).
            const TABS = [
                { id: 'search', label: 'Search', icon: 'search' },
                { id: 'history', label: 'History', icon: 'calendar-days' },
                { id: 'alerts', label: 'Alerts', icon: 'bell' },
                { id: 'saved', label: 'Saved', icon: 'bookmark' },
                { id: 'tools', label: 'Guides', icon: 'wrench' },
            ];
            const KNOWN_TABS = TABS.map(function(tab) { return tab.id; });
            // Old bookmarks keep working after the eight-tab layout was
            // collapsed into six applicant-facing tabs.
            const LEGACY_TAB_ALIASES = {
                home: 'search',
                daily: 'history',
                past: 'history',
                suggest: 'alerts',
                suggestions: 'alerts',
                watchlist: 'saved',
                analytics: 'search',
                checklist: 'tools'
            };
            const TAB_VIEWS = { history: ['daily', 'past'], tools: ['checklist', 'vfs'] };
            function resolveTabView(tab, requested, legacyTab) {
                if ((TAB_VIEWS[tab] || []).indexOf(requested) !== -1) return requested;
                if (tab === 'history') return legacyTab === 'past' ? 'past' : 'daily';
                if (tab === 'tools') return 'checklist';
                return '';
            }
            // Top-level tracker: 'home' is the landing screen with the two
            // tracker cards, 'visa' the embassy-decisions tracker, '1g' the
            // Stamp 1G processing-date tracker. Old shared links carry only
            // ?tab=… - those resolve to 'visa' so nothing breaks.
            const KNOWN_TRACKERS = ['home', 'visa', '1g', 'permits'];
            // Which decisions the Past table can be narrowed to. Declared before
            // readUrlState() runs, because the reader restores it from the URL.
            const PAST_STATUSES = ['all', 'accepted', 'rejected'];

            function readUrlState() {
                const p = new URLSearchParams(location.search);
                const requestedTab = p.get('tab') || '';
                const tab = LEGACY_TAB_ALIASES[requestedTab] || requestedTab;
                const shellEl = document.querySelector('[data-tracker-shell]');
                const shellTracker = shellEl ? shellEl.getAttribute('data-tracker-shell') : '';
                const tracker = p.get('tracker');
                let resolved = 'home';
                if (tracker && KNOWN_TRACKERS.indexOf(tracker) !== -1) resolved = tracker;
                else if (shellTracker && KNOWN_TRACKERS.indexOf(shellTracker) !== -1) resolved = shellTracker;
                else if (tab && KNOWN_TABS.indexOf(tab) !== -1) resolved = 'visa';
                const requestedOffice = p.get('office');
                return {
                    tracker: resolved,
                    tab: KNOWN_TABS.indexOf(tab) !== -1 ? tab : 'search',
                    view: resolveTabView(tab, p.get('view'), requestedTab),
                    q: (p.get('q') || '').slice(0, 200),
                    office: WATCH_OFFICES.indexOf(requestedOffice) !== -1 ? requestedOffice : 'all',
                    date: (p.get('date') || '').slice(0, 10),
                    status: PAST_STATUSES.indexOf(p.get('status')) !== -1 ? p.get('status') : 'all'
                };
            }
            window.__IVT_TRACK__ = trackConversion;

            // An outbound click on an official source is the clearest signal
            // that a reader followed the guidance. Record the source family
            // only: never the URL, the application number or the page text.
            document.addEventListener('click', function (event) {
                var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
                if (!link) return;
                var href = link.getAttribute('href') || '';
                if (!/^https?:\/\//i.test(href)) return;
                try {
                    var host = new URL(href).hostname;
                    if (host === location.hostname) return;
                    var source = /(^|\.)irishimmigration\.ie$/i.test(host) ? 'isd'
                        : /(^|\.)vfsglobal\.com$/i.test(host) ? 'vfs'
                        : /(^|\.)ireland\.ie$/i.test(host) ? 'ireland_ie'
                        : '';
                    if (source) trackConversion('official_source_click', source);
                } catch (error) { /* a malformed href is not worth reporting */ }
            }, { passive: true });
            function syncUrl(mode) {
                const p = new URLSearchParams();
                if (activeTracker === 'visa') {
                    // /visa keeps a clean URL; only the legacy query entry
                    // needs the tracker parameter.
                    if (!document.querySelector('[data-tracker-shell]')) p.set('tracker', 'visa');
                    p.set('tab', activeTab);
                    if ((activeTab === 'history' || activeTab === 'tools') && activeView) p.set('view', activeView);
                    if (homeSearchTerm) p.set('q', homeSearchTerm);
                    if (homeSearchOffice !== 'all') p.set('office', homeSearchOffice);
                    if (activeTab === 'history' && activeView === 'past' && pastDateFilter) p.set('date', pastDateFilter);
                    if (activeTab === 'history' && activeView === 'past' && pastStatusFilter !== 'all') p.set('status', pastStatusFilter);
                } else if (activeTracker === '1g') {
                    p.set('tracker', '1g');
                } else if (activeTracker === 'permits') {
                    p.set('tracker', 'permits');
                }
                // Landing ('home') keeps a clean URL with no params.
                const qs = p.toString();
                history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', location.pathname + (qs ? '?' + qs : ''));
            }
            const urlState = readUrlState();
            let activeTracker = urlState.tracker;
            let activeTab = urlState.tab;
            let activeView = urlState.view;
            let homeSearchTerm = urlState.q;
            let homeSearchOffice = urlState.office;
            let homeLookupSeq = 0;
            let tabPaintSeq = 0;
            let pastDateFilter = urlState.date;
            // Kept beside the date filter: the two narrow the same rows and share
            // the URL - ?tab=past&status=accepted&date=2026-10-01.
            let pastStatusFilter = urlState.status;
            let pastPageSize = 100;
            let pastVisibleLimit = 100;
            let dailyVisibleLimit = 21;
            const DAILY_PAGE_SIZE = 21;

            // ---- visit tracking + stale-data state ----
            let lastVisitAt = 0;
            try { lastVisitAt = Number(localStorage.getItem('visa-last-visit') || '0') || 0; } catch (error) { /* private mode */ }
            let visited = false;
            let staleAt = null; // data being shown is from this timestamp (live refresh failed)
            let dataLoadError = false;
            let officeWatchData = Object.create(null);
            // Change badges are computed once per page visit, then the stored
            // baseline is advanced. A later repaint in the same visit keeps the
            // badge instead of silently dropping it.
            let watchVisitChanges = Object.create(null);
            const WATCH_SEEN_KEY = 'visa-watchlist-seen';
            let officeWatchPromises = Object.create(null);
            let officeLookupMeta = null;
            let officeLookupMetaPromise = null;
            // Distinguished from an empty manifest: a failed manifest must not
            // render as "all six reports current".
            let officeLookupMetaFailed = false;
            let offlineSearchIndex = null;
            let offlineSearchIndexPromise = null;

            // The search tab is the front door. History, Alerts, Saved and Tools
            // live in a separate chunk and are requested only when one is opened.
            let tabsPromise = null;
            function tabsScriptURL() {
                var core = document.querySelector('script[src*="index-bundle.js"]');
                var version = core && (core.src.match(/[?&]v=([^&]+)/) || [])[1];
                return '/scripts/index-tabs.js' + (version ? '?v=' + version : '');
            }
            function ensureTabs() {
                if (window.__IVT_TABS__) return Promise.resolve(window.__IVT_TABS__);
                if (tabsPromise) return tabsPromise;
                tabsPromise = LazyLoader.load(tabsScriptURL()).then(function() {
                    if (!window.__IVT_TABS__) throw new Error('Tab UI failed to initialise');
                    return window.__IVT_TABS__;
                }).catch(function(error) {
                    tabsPromise = null;
                    throw error;
                });
                return tabsPromise;
            }

            // The first visit to History or Saved costs the 100 KB tab chunk and
            // the 2.3 MB decision file, both behind a skeleton: about a second
            // on a fast connection and much worse on mobile. Warm whichever tab
            // the pointer, focus or finger is already heading for, so the click
            // lands on a painted panel instead of a placeholder.
            var primedTabs = Object.create(null);
            function primeTab(tabId) {
                if (!tabId || primedTabs[tabId] === 'done') return;
                if (primedTabs[tabId] === 'started') return;
                primedTabs[tabId] = 'started';
                var work = ensureTabs();
                if (tabId === 'history' || tabId === 'saved') {
                    work = work.then(function() { return loadData(); });
                }
                work.then(function() { primedTabs[tabId] = 'done'; }, function() {
                    // A failed warm-up must not stick: the real click retries it.
                    primedTabs[tabId] = null;
                });
            }
            function tabIdFromEvent(event) {
                var target = event.target;
                if (!target || !target.closest) return null;
                var pill = target.closest('#visa-dash .navpill[data-tab]');
                if (pill) return pill.getAttribute('data-tab');
                // The narrow layout swaps the pills for a select; focusing it is
                // the same signal that a section is about to be opened.
                var picker = target.closest('#tracker-section');
                return picker ? picker.value : null;
            }
            // The chunk is 100 KB; the decision file is 2.26 MB. A pointer that
            // only passes over a pill should not pay for the second, so the
            // data warm waits for a short dwell and is cancelled on pointerout.
            var primeTimer = null;
            function primeFromEvent(event) {
                var tabId = tabIdFromEvent(event);
                if (!tabId) return;
                ensureTabs().catch(function() { /* the click retries */ });
                if (tabId !== 'history' && tabId !== 'saved') return;
                if (primedTabs[tabId] === 'done') return;
                if (primeTimer) clearTimeout(primeTimer);
                primeTimer = setTimeout(function() {
                    primeTimer = null;
                    primeTab(tabId);
                }, 150);
            }
            function cancelPrime() {
                if (primeTimer) {
                    clearTimeout(primeTimer);
                    primeTimer = null;
                }
            }
            document.addEventListener('pointerover', primeFromEvent, { passive: true });
            document.addEventListener('pointerout', cancelPrime, { passive: true });
            document.addEventListener('focusin', primeFromEvent);
            document.addEventListener('touchstart', primeFromEvent, { passive: true });

            // No hover on a phone, so touching the pill is already too late. Warm
            // the 100 KB tab chunk once the first paint is done, unless the
            // visitor asked to save data or is on a slow connection. The 2.3 MB
            // decision file is only fetched on real intent: warming that for
            // everyone would cost more than the tab it saves.
            function primeQuietly() {
                var connection = navigator.connection || navigator.mozConnection
                    || navigator.webkitConnection;
                if (connection && (connection.saveData
                        || connection.effectiveType === 'slow-2g'
                        || connection.effectiveType === '2g'
                        || connection.effectiveType === '3g')) return;
                ensureTabs().catch(function() { /* the click retries */ });
            }
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(primeQuietly, { timeout: 4000 });
            } else {
                setTimeout(primeQuietly, 2500);
            }

            function classify(decision) {
                const s = (decision || '').toLowerCase();
                if (/(approv|grant|accept|issu)/.test(s)) return 'accepted';
                if (/(refus|reject|deny|denied)/.test(s)) return 'rejected';
                return 'other';
            }

            // A "placeholder" row is a notice the scraper writes for a date that
            // has no decisions file yet (or the office is closed) - NOT an
            // application. The scraper keys them with an IRL of "NO_FILE_<date>";
            // message-based checks catch any older/odd rows as a fallback.
            function isPlaceholderRow(r) {
                if (!r) return false;
                const irl = String(r.irl || '').trim();
                const decision = String(r.decision || '').trim();
                if (irl.indexOf('NO_FILE_') === 0) return true;
                if (decision === NO_UPLOAD_MESSAGE || decision === WEEKEND_MESSAGE) return true;
                if (decision.indexOf('Embassy is closed') === 0) return true;
                return false;
            }

            // Real application rows only (filters placeholder notices out).
            function realRows(list) {
                return (list || []).filter(function(r) { return !r._placeholder; });
            }

            function placeholderIcon() {
                return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M12 11v5"/></svg>';
            }

            function placeholderNote(message) {
                return '<span class="ph-msg">' + placeholderIcon() + '<span>' +
                    escapeHtml(message || 'No update for this date') + '</span></span>';
            }

            // Precompute status + cell HTML once per row at fetch time so render
            // paths become pure filter + string concatenation (no regex per keystroke).
            function preloadRow(r) {
                if (r._preloaded) return r;
                r._preloaded = true;
                const c = classify(r.decision);
                r._status = c;
                r._pillClass = c === 'accepted' ? 'green' : c === 'rejected' ? 'red' : 'amber';
                r._placeholder = isPlaceholderRow(r);

                // Row HTML is deliberately built only for rows that are actually
                // painted; preloading stays to classification and status.
                return r;
            }

            // Classifying 40k+ rows in one pass is a half-second main-thread
            // task on a throttled phone, and it lands right after the click that
            // asked for the history. Yielding between batches keeps each task
            // short so the next tap stays responsive while the table fills.
            async function preloadRowsProgressively(raw) {
                const CHUNK = 500;
                const rows = new Array(raw.length);
                const builder = createDatasetModelBuilder(dataVersion + 1);
                for (let start = 0; start < raw.length; start += CHUNK) {
                    const end = Math.min(start + CHUNK, raw.length);
                    for (let i = start; i < end; i++) {
                        const r = raw[i];
                        rows[i] = preloadRow(Array.isArray(r) ? { date: r[0], irl: r[1], decision: r[2] } : r);
                        builder.add(rows[i]);
                    }
                    // scheduler.yield() continues without the nested-timer
                    // floor, so 90 slices of 500 rows no longer cost a
                    // clamped 4 ms each on a throttled phone.
                    if (end < raw.length) await yieldToMain();
                }
                return { rows: rows, model: builder.finish(rows) };
            }

            function rowHTML(r) {
                var dateLabel = humanDate(r.date);
                var dateCell = '<time datetime="' + escapeHtml(r.date) + '">' + escapeHtml(dateLabel) + '</time>';
                if (r._placeholder) {
                    // Notice rows render their message, not an application number.
                    return '<tr class="ph-row"><td class="mono">' + dateCell + '</td><td colspan="2">' +
                        placeholderNote(r.decision) + '</td></tr>';
                }
                return '<tr><td class="mono">' + dateCell + '</td><td class="mono">' + r.irl +
                    '</td><td><span class="pill ' + r._pillClass + '">' + (r.decision || '-') + '</span></td></tr>';
            }

            function escapeHtml(value) {
                return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
                    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
                }[ch]));
            }

            const _pctFmt = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
            function fmtPct(n) { return isFinite(n) ? _pctFmt.format(n) : '-'; }
            // Dates follow the selected language, while English keeps the
            // site's existing en-IE day-month-year order.
            const DATE_LOCALES = { en: 'en-IE', hi: 'hi-IN', zh: 'zh-CN', ar: 'ar', tr: 'tr-TR', fr: 'fr-FR', es: 'es-ES', ur: 'ur-PK' };
            function displayLocale() {
                var lang = (window.getLanguage && window.getLanguage()) || document.documentElement.lang || 'en';
                return DATE_LOCALES[lang] || 'en-IE';
            }
            function humanDate(value) { return lookupFormatDate(value) || String(value || ''); }
            function weekdayLong(dateStr) {
                const d = new Date(dateStr + 'T00:00:00');
                return d.toLocaleDateString(displayLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
            }

            // ---- Timezone display helpers ----
            // The shared time-mode module defaults to UTC and can switch every
            // clock to local time. New Delhi schedule times are wall-clock
            // values in Asia/Kolkata; the module converts them through Intl so
            // offset and daylight-saving rules stay current.
            const NEW_DELHI_UPDATE_HOUR = 11;
            const NEW_DELHI_UPDATE_MINUTE = 0;
            const NEW_DELHI_FOLLOW_UP_MINUTE = 15;

            // All clock KPIs go through the shared time-mode module. It renders
            // <time> nodes that can switch between UTC and the visitor's local
            // zone in place, without rebuilding the current tab or results.
            function fallbackTime(value, preset) {
                const date = value instanceof Date ? value : new Date(value);
                if (Number.isNaN(date.getTime())) return 'Not recorded';
                const format = preset === 'time'
                    ? { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23' }
                    : { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23' };
                return date.toLocaleString(displayLocale(), format) + ' UTC';
            }
            function timeNode(value, preset) {
                return window.IVTimeMode
                    ? window.IVTimeMode.node(value, preset)
                    : escapeHtml(fallbackTime(value, preset));
            }
            function newDelhiTimeNode(value, preset) {
                return window.IVTimeMode
                    ? window.IVTimeMode.newDelhiNode(value, preset)
                    : escapeHtml(String(value || 'Not recorded'));
            }
            function scheduleTimeNode(hour, minute, preset) {
                if (window.IVTimeMode) return window.IVTimeMode.scheduleNode(hour, minute, preset || 'time');
                return escapeHtml(String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ' IST');
            }
            function newDelhiNow() {
                return window.IVTimeMode && window.IVTimeMode.newDelhiParts
                    ? window.IVTimeMode.newDelhiParts(new Date())
                    : null;
            }

            // ---- Home status lines: publish-time awareness + since-last-visit ----
            // New Delhi's reporting day and schedule are evaluated in its own
            // wall clock, then displayed in the zone selected by the visitor.
            function publishStatusHTML(rows) {
                const newDelhiNowValue = newDelhiNow();
                if (!newDelhiNowValue) return '';
                const newDelhiDate = newDelhiNowValue.date;
                const wd = newDelhiNowValue.weekdayIndex;
                if (wd === 0 || wd === 6) {
                    return '<div class="status-line">New Delhi office closed today (' + weekdayLong(newDelhiDate) +
                        ', New Delhi time). The next file is expected Monday after <strong>' +
                        scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_UPDATE_MINUTE) + '</strong>.</div>';
                }
                const todayReal = rows.filter(r => !r._placeholder && r.date === newDelhiDate);
                const todayCount = (!dataComplete && previewMeta && previewMeta.latest_day === newDelhiDate)
                    ? Number(previewMeta.latest_day_total) || todayReal.length
                    : todayReal.length;
                if (todayCount) {
                    return '<div class="status-line pub-live">Today\u2019s file: <strong>published</strong>, ' +
                        todayCount + ' decision' + (todayCount === 1 ? '' : 's') + ' recorded today.</div>';
                }
                const now = new Date();
                const newDelhiMinutes = newDelhiNowValue.hour * 60 + newDelhiNowValue.minute;
                if (newDelhiMinutes < NEW_DELHI_UPDATE_HOUR * 60 + NEW_DELHI_UPDATE_MINUTE) {
                    return '<div class="status-line">Today\u2019s file: <strong>expected at ' +
                        scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_UPDATE_MINUTE) +
                        '</strong> (now ' + timeNode(now, 'time') + ').</div>';
                }
                return '<div class="status-line pub-late">Today\u2019s file: <strong>not published yet</strong>. ' +
                    'It usually appears by ' + scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_UPDATE_MINUTE) +
                    '; check back after ' + scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_FOLLOW_UP_MINUTE) + '.</div>';
            }
            function newDelhiDateStr(ts) {
                const parts = window.IVTimeMode && window.IVTimeMode.newDelhiParts
                    ? window.IVTimeMode.newDelhiParts(new Date(ts))
                    : null;
                if (parts) return parts.date;
                // Fallback for a page that loaded before the shared module.
                const d = new Date(ts);
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                return d.getFullYear() + '-' + m + '-' + day;
            }
            function sinceBannerHTML(rows) {
                // The first-paint preview cannot tell what is new since a visit;
                // only the full history may make that claim.
                if (!dataComplete || !lastVisitAt) return '';
                // Format the cutoff once. Calling newDelhiDateStr() inside the
                // predicate rebuilt an Intl formatter for all 40k+ rows, which
                // was a 2 s task on a throttled phone for every returning
                // visitor who opened the Search tab.
                const lastVisitDate = newDelhiDateStr(lastVisitAt);
                const fresh = rows.filter(r => !r._placeholder && r.date > lastVisitDate);
                if (!fresh.length) return '';
                const refused = fresh.filter(r => classify(r.decision) === 'rejected').length;
                const when = timeNode(lastVisitAt, 'weekday');
                return '<div class="status-line pub-live">Since you last checked (' + when + '): <strong>' + fresh.length +
                    ' new decision' + (fresh.length === 1 ? '' : 's') + '</strong>' +
                    (refused ? ' \u00b7 ' + refused + ' refused' : '') +
                    '. <a href="/visa?tab=history&amp;view=daily">See the latest day</a></div>';
            }
            function markVisited() {
                if (!dataComplete || visited || !cache || !cache.length) return;
                visited = true;
                lastVisitAt = Date.now();
                try { localStorage.setItem('visa-last-visit', String(lastVisitAt)); } catch (e) { /* private mode */ }
            }

            // ---- last-known-good cache: survive backend hiccups ----
            // The latest successful fetch is snapshotted to localStorage so a
            // failed refresh shows real (stale) data with a banner instead of an
            // empty page. The history JSON is ~2.1MB and grows daily: stored
            // plain it would brush the ~5MB localStorage quota within months,
            // after which the write would throw and fail SILENTLY forever - the
            // fallback would quietly die. So the snapshot is gzipped with the
            // native CompressionStream (~10x smaller, ~200KB today) and base64'd
            // before storing. Browsers without CompressionStream fall back to
            // the plain legacy key, which restoreSnapshot still reads.
            const SNAPSHOT_GZ_KEY = 'visa-cache-gz';
            const SNAPSHOT_PLAIN_KEY = 'visa-cache';
            let snapshotSeq = 0;
            function bytesToBase64(bytes) {
                let bin = '';
                for (let i = 0; i < bytes.length; i += 0x8000) {
                    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
                }
                return btoa(bin);
            }
            function base64ToBytes(b64) {
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                return bytes;
            }
            async function persistSnapshot(raw) {
                const json = JSON.stringify({ fetchedAt: Date.now(), rows: raw });
                try {
                    if (typeof CompressionStream !== 'undefined') {
                        const buf = await new Response(new Blob([json]).stream()
                            .pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
                        localStorage.setItem(SNAPSHOT_GZ_KEY, bytesToBase64(new Uint8Array(buf)));
                        // Legacy plain copy (bigger, older shape) is redundant now.
                        localStorage.removeItem(SNAPSHOT_PLAIN_KEY);
                    } else {
                        localStorage.setItem(SNAPSHOT_PLAIN_KEY, json);
                    }
                } catch (e) {
                    // Quota / private mode: keep the previous snapshot and make
                    // the failure visible instead of swallowing it.
                    console.warn('persistSnapshot failed - keeping previous snapshot:', e);
                }
            }
            // Stringifying and compressing 2.1 MB of rows is a second long task
            // right after the fetch. The snapshot is only a last-known-good
            // fallback, so it can wait for idle instead of competing with the
            // interaction that follows the load.
            function scheduleSnapshot(raw) {
                // Stringifying and compressing the history is still a main-
                // thread task even though it waits for idle. Do not start it
                // during the initial load or immediately after a tap: wait for
                // the first interaction (plus a short quiet period) and fall
                // back to a late timer for readers who never interact.
                const seq = ++snapshotSeq;
                let finished = false;
                const events = ['pointerdown', 'keydown', 'touchstart'];
                const cleanup = function() {
                    events.forEach(function(name) { window.removeEventListener(name, afterInteraction); });
                };
                const save = function() {
                    if (seq !== snapshotSeq) return;
                    persistSnapshot(raw);
                };
                const run = function() {
                    if (finished || seq !== snapshotSeq) return;
                    finished = true;
                    cleanup();
                    if (typeof requestIdleCallback === 'function') {
                        requestIdleCallback(save, { timeout: 4000 });
                    } else {
                        setTimeout(save, 0);
                    }
                };
                const afterInteraction = function() {
                    cleanup();
                    // Leave the interaction's own paint and network work alone.
                    setTimeout(run, 2500);
                };
                events.forEach(function(name) {
                    window.addEventListener(name, afterInteraction, { once: true, passive: true });
                });
                setTimeout(run, 15000);
            }
            async function restoreSnapshot() {
                try {
                    const gz = localStorage.getItem(SNAPSHOT_GZ_KEY);
                    if (gz) {
                        const text = await new Response(new Blob([base64ToBytes(gz)]).stream()
                            .pipeThrough(new DecompressionStream('gzip'))).text();
                        const snap = JSON.parse(text);
                        if (snap && Array.isArray(snap.rows) && snap.rows.length) return snap;
                    }
                } catch (e) { /* corrupted/unsupported - fall through to legacy key */ }
                try {
                    const snap = JSON.parse(localStorage.getItem(SNAPSHOT_PLAIN_KEY) || 'null');
                    if (snap && Array.isArray(snap.rows) && snap.rows.length) return snap;
                } catch (e) { /* corrupted */ }
                return null;
            }
            function staleBannerHTML() {
                if (!staleAt) return '';
                const when = timeNode(staleAt, 'short');
                return '<div class="stale-banner" aria-live="polite">Showing data from ' + when +
                    '. Live refresh failed.' +
                    '<button type="button" class="stale-retry" id="stale-retry">Retry now</button></div>';
            }

            // ---- scraper health card (?action=meta) ----
            // The scraper stores a small run-status object after every run;
            // the card renders the last-scrape time, a sheet-vs-file
            // reconciliation line, and the embassy's closure calendar. Absent
            // or unreachable meta (older backend) just hides the card.
            let metaData = null;

            function fmtISTStamp(s) {
                // The scraper stores an IST wall clock; the shared formatter
                // converts it to the selected display zone.
                return newDelhiTimeNode(s, 'short');
            }
            function fmtClosureDates(dates) {
                const parse = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d, dt: new Date(Date.UTC(y, m - 1, d)) }; };
                const dayNum = p => p.dt.toLocaleDateString(displayLocale(), { day: 'numeric', timeZone: 'UTC' });
                const month = p => p.dt.toLocaleDateString(displayLocale(), { month: 'short', timeZone: 'UTC' });
                const parts = [];
                let i = 0;
                while (i < dates.length) {
                    let j = i;
                    while (j + 1 < dates.length && (parse(dates[j + 1]).dt - parse(dates[j]).dt) === 86400000) j++;
                    const a = parse(dates[i]), b = parse(dates[j]);
                    if (j === i) parts.push(dayNum(a) + ' ' + month(a));
                    else if (a.m === b.m) parts.push(dayNum(a) + '\u2013' + dayNum(b) + ' ' + month(b));
                    else parts.push(dayNum(a) + ' ' + month(a) + ' \u2013 ' + dayNum(b) + ' ' + month(b));
                    i = j + 1;
                }
                if (!parts.length) return '';
                // The year appeared nowhere in the old list, so "1 Jan 26 Jan
                // 2 Feb" read as a run of numbers. One year at the end is enough
                // while every date shares it.
                const years = dates.map(iso => String(iso).slice(0, 4));
                const sameYear = years.every(year => year === years[0]);
                const year = sameYear ? ' ' + years[0] : '';
                const last = parts.pop() + year;
                return parts.length ? parts.join(', ') + ' and ' + last : last;
            }
            // The decision count, the meta card and the SEO block all want the
            // same tiny file; one shared promise means one request, not four.
            function visaMeta() {
                if (!window.__ivVisaMeta) {
                    window.__ivVisaMeta = fetch(VISA_META_URL, { cache: 'no-store' })
                        .then(function (res) { return res.ok ? res.json() : null; })
                        .catch(function () { return null; });
                }
                return window.__ivVisaMeta;
            }
            async function loadMeta() {
                try {
                    const m = await visaMeta();
                    if (m && typeof m === 'object' && m.lastRunAt) metaData = m;
                } catch (e) { /* pre-migration or outage - card stays hidden */ }
                renderMetaCard();
            }
            function renderMetaCard() {
                const box = document.getElementById('meta-box');
                if (!box || !metaData) return;
                const m = metaData;
                const html = [];
                const newDelhiNowValue = newDelhiNow();
                const today = newDelhiNowValue ? newDelhiNowValue.date : '';
                const isToday = Boolean(today) && String(m.lastRunAt).slice(0, 10) === today;
                let dot = 'ok', health;
                if (m.ok === false) {
                    dot = 'bad';
                    health = 'Last updated check <strong>failed</strong> (' + fmtISTStamp(m.lastRunAt) + ')';
                } else if (isToday) {
                    health = 'Last updated: <strong>' + fmtISTStamp(m.lastRunAt) + '</strong>' +
                        (m.newRows ? ' \u00b7 <strong>' + m.newRows + ' new</strong> rows' : ' \u00b7 no new rows');
                } else {
                    dot = 'stale';
                    const weekend = newDelhiNowValue && (newDelhiNowValue.weekdayIndex === 0 || newDelhiNowValue.weekdayIndex === 6);
                    health = 'Last updated: <strong>' + fmtISTStamp(m.lastRunAt) + '</strong>. ' +
                        (weekend ? 'The office is closed today (weekend).' : 'Nothing recorded today yet.');
                }
                health += ' \u00b7 Next expected New Delhi update: a weekday around ' +
                    scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_UPDATE_MINUTE) + '.';
                html.push('<div class="meta-line"><span class="meta-dot ' + dot + '" aria-hidden="true"></span><span>' + health + '</span></div>');
                const latestDataDate = (cache || []).reduce(function(latest, row) {
                    return row && !row._placeholder && row.date && row.date > latest ? row.date : latest;
                }, '');
                // Keep the count canonical while only the ten-row preview is
                // loaded; otherwise the meta line says "10" next to a 43,599
                // headline. The full history is for browsing, not the count.
                const dataRows = previewMeta && previewMeta.total
                    ? Number(previewMeta.total)
                    : (cache || []).filter(function(row) { return row && !row._placeholder; }).length;
                if (m.fileRows && m.sheetRows && (!latestDataDate || m.fileDate === latestDataDate)) {
                    const synced = m.sheetRows >= m.fileRows;
                    html.push('<div class="meta-line">Recorded <strong>' + m.sheetRows + '</strong> of <strong>' + m.fileRows +
                        '</strong> decisions in the latest file' + (m.fileDate ? ' (dated ' + humanDate(m.fileDate) + ')' : '') +
                        (synced ? '. Fully synced.' : '. ' + (m.fileRows - m.sheetRows) + ' still missing.') + '</div>');
                } else if (latestDataDate) {
                    // The scraper meta can lag the decisions file by a run. Show
                    // the actual newest row rather than pairing a stale file date
                    // with a newer sheet count.
                    // Pair each count with the file that actually contains it:
                    // the official file count and any newer tracker-only rows
                    // are different things and must not read as one total.
                    var officialCount = previewMeta && previewMeta.total
                        ? Number(previewMeta.total) : Number(dataRows);
                    var officialDate = m.fileDate || '';
                    var observedDay = previewMeta && previewMeta.latest_day ? String(previewMeta.latest_day) : '';
                    var observedCount = previewMeta && previewMeta.latest_day_total
                        ? Number(previewMeta.latest_day_total) : 0;
                    var line = officialDate && observedDay && observedDay > officialDate && observedCount
                        ? 'Official file: <strong>' + officialCount.toLocaleString('en-IE') + '</strong> decisions (dated ' +
                            humanDate(officialDate) + '). Tracker observations: <strong>' +
                            observedCount.toLocaleString('en-IE') + '</strong> rows dated ' + humanDate(observedDay) +
                            ', not yet in an official file.'
                        : 'Tracker contains <strong>' + officialCount.toLocaleString('en-IE') +
                            '</strong> published decisions, latest dated <strong>' + humanDate(latestDataDate) + '</strong>.';
                    html.push('<div class="meta-line">' + line + '</div>');
                }
                if (m.closureDates && m.closureDates.length) {
                    html.push('<div class="meta-line">Office closed: ' + escapeHtml(fmtClosureDates(m.closureDates)) + '</div>');
                }
                box.innerHTML = '<div class="meta-card">' + html.join('') + '</div>';
            }

            function localIsoDate(date) {
                return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') +
                    '-' + String(date.getDate()).padStart(2, '0');
            }

            // One read-only summary per dataset. Every tab uses this instead of
            // re-filtering and re-grouping the full history on each paint.
            //
            // The builder lets loadData() fill the same model while it already
            // walks the rows in slices. Building it in one pass after the fetch
            // was a 600 ms task on a throttled phone, and it landed on the first
            // click that needed the model (the Search tab) - exactly the
            // interaction INP charges for.
            function createDatasetModelBuilder(version) {
                const byDateMap = new Map();
                const real = [];
                const realByDate = new Map();
                const acceptedByDate = new Map();
                const rejectedByDate = new Map();
                let accepted = 0;
                let rejected = 0;
                let last7 = 0;
                let last7Accepted = 0;
                let last30 = 0;
                let last30Accepted = 0;
                let thisWeek = 0;
                let previousWeek = 0;

                // Decision rows are dated in New Delhi, so rolling windows
                // must use that wall-clock date rather than the visitor's local
                // date. A visitor in Los Angeles can otherwise gain or lose a
                // day at the window boundary.
                const newDelhiToday = newDelhiNow();
                const today = newDelhiToday
                    ? newDelhiToday.date
                    : localIsoDate(new Date());
                function cutoff(days) {
                    const d = new Date(today + 'T00:00:00Z');
                    d.setUTCDate(d.getUTCDate() - days);
                    return d.toISOString().slice(0, 10);
                }
                const cutoff7 = cutoff(7);
                const cutoff14 = cutoff(14);
                const cutoff30 = cutoff(30);

                function add(r) {
                    if (!byDateMap.has(r.date)) byDateMap.set(r.date, []);
                    byDateMap.get(r.date).push(r);
                    if (r._placeholder) return;
                    real.push(r);
                    if (!realByDate.has(r.date)) {
                        realByDate.set(r.date, []);
                        acceptedByDate.set(r.date, 0);
                        rejectedByDate.set(r.date, 0);
                    }
                    realByDate.get(r.date).push(r);
                    if (r._status === 'accepted') {
                        acceptedByDate.set(r.date, acceptedByDate.get(r.date) + 1);
                        accepted += 1;
                        if (r.date > cutoff7) last7Accepted += 1;
                        if (r.date > cutoff30) last30Accepted += 1;
                    } else if (r._status === 'rejected') {
                        rejectedByDate.set(r.date, rejectedByDate.get(r.date) + 1);
                        rejected += 1;
                    }
                    if (r.date > cutoff7) {
                        last7 += 1;
                        thisWeek += 1;
                    } else if (r.date > cutoff14) {
                        previousWeek += 1;
                    }
                    if (r.date > cutoff30) last30 += 1;
                }

                function finish(rows) {
                    const byDate = [...byDateMap.entries()].sort((a, b) => b[0].localeCompare(a[0]));
                    let latestRealDay = null;
                    let latestCount = 0;
                    let previousRealCount = 0;
                    let averageSum = 0;
                    let averageDays = 0;
                    for (const entry of byDate) {
                        const count = realByDate.get(entry[0]) ? realByDate.get(entry[0]).length : 0;
                        if (count) {
                            if (!latestRealDay) {
                                latestRealDay = entry;
                                latestCount = count;
                            } else if (!previousRealCount) {
                                previousRealCount = count;
                            }
                            if (entry[0] !== EXCLUDE_FROM_AVERAGES) {
                                averageSum += count;
                                averageDays += 1;
                            }
                        }
                    }
                    const latestDay = byDate.length ? byDate[0] : null;
                    const latestPlaceholder = latestDay && !(realByDate.get(latestDay[0]) || []).length
                        ? latestDay[1][0] : null;
                    return {
                        version,
                        rows,
                        byDate,
                        byDateMap,
                        real,
                        realByDate,
                        acceptedByDate,
                        rejectedByDate,
                        total: real.length,
                        accepted,
                        rejected,
                        last7,
                        last7Accepted,
                        last30,
                        last30Accepted,
                        thisWeek,
                        previousWeek,
                        wow: previousWeek ? (thisWeek - previousWeek) / previousWeek : null,
                        averageDaily: averageDays ? averageSum / averageDays : 0,
                        latestDay,
                        latestRealDay,
                        latestCount,
                        previousRealCount,
                        latestPlaceholder
                    };
                }

                return { add: add, finish: finish };
            }

            function buildDatasetModel(rows, version) {
                const builder = createDatasetModelBuilder(version);
                for (const r of rows) builder.add(r);
                return builder.finish(rows);
            }

            function getDatasetModel(rows) {
                if (datasetModel && datasetModel.version === dataVersion && datasetModel.rows === rows) return datasetModel;
                datasetModel = buildDatasetModel(rows || [], dataVersion);
                return datasetModel;
            }

            function invalidateDataModels() {
                datasetModel = null;
                pastLayoutCache = null;
                pastRowsCache = null;
            }

            // First paint: ten rows and the manifest count instead of the whole
            // 2.3MB history. History and Saved ask for loadData() explicitly.
            async function loadPreview() {
                // Full data and the ten-row preview both write `cache`. Once the
                // full history is complete it is authoritative; a preview that
                // resolves later must not replace 34 days with ten rows.
                if (dataComplete && cache !== null) return cache;
                if (cache !== null && cache.length) return cache;
                if (previewPromise) return previewPromise;
                previewPromise = (async () => {
                    try {
                        const res = await fetch(VISA_PREVIEW_URL, { cache: 'no-store' });
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        const payload = await res.json();
                        if (!payload || !Array.isArray(payload.rows)) throw new Error('bad payload');
                        // loadData() may have finished while this request was in
                        // flight. Keep its full rows rather than overwriting them.
                        if (dataComplete && cache !== null) return cache;
                        previewMeta = payload;
                        cache = payload.rows.map(r => preloadRow(Array.isArray(r) ? { date: r[0], irl: r[1], decision: r[2] } : r));
                        cache.sort((a, b) => b.date.localeCompare(a.date));
                        cacheFetchedAt = Date.now();
                        dataVersion += 1;
                        invalidateDataModels();
                    } catch (e) {
                        console.warn('loadPreview failed, loading full data:', e);
                        await loadData();
                    } finally {
                        previewPromise = null;
                    }
                    return cache;
                })();
                return previewPromise;
            }

            // History and Saved need every row, and the published dataset is
            // 2.4 MB. Prefer the compact columnar build (decoded back to the
            // same [date, number, decision] rows) and fall back to the full
            // file if it is missing, stale or malformed.
            async function fetchVisaRows() {
                try {
                    // scripts/visa-compact.js owns the request, so a URL that
                    // already names History or Saved started it before this
                    // bundle finished executing.
                    const compact = window.IVVisaCompact;
                    if (compact && typeof compact.rows === 'function') {
                        const rows = await compact.rows();
                        if (Array.isArray(rows) && rows.length) return rows;
                        throw new Error('empty compact payload');
                    }
                    const compactRes = await fetch(VISA_COMPACT_URL);
                    if (!compactRes.ok) throw new Error('HTTP ' + compactRes.status);
                    const payload = await compactRes.json();
                    const decode = compact && compact.decode;
                    if (typeof decode !== 'function') throw new Error('decoder unavailable');
                    return decode(payload);
                } catch (compactError) {
                    console.warn('Compact history unavailable, loading the full file:', compactError);
                    const res = await fetch(VISA_DATA_URL);
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const raw = await res.json();
                    if (!Array.isArray(raw)) throw new Error('bad payload');
                    return raw;
                }
            }

            async function loadData(options) {
                const force = options && options.force;
                // Return cached data only if it's still fresh AND we're not forcing a refresh.
                if (!force && dataComplete && cache !== null && cacheFetchedAt && (Date.now() - cacheFetchedAt < CACHE_FRESH_MS)) return cache;
                if (dataPromise) return dataPromise;
                dataPromise = (async () => {
                    try {
                        const raw = await fetchVisaRows();
                        if (!raw.length) throw new Error('bad payload');
                        staleAt = null;
                        dataLoadError = false;
                        // Pre-compute classify + row HTML once per row, then sort by
                        // date desc so render paths are pure filter + string concat.
                        const built = await preloadRowsProgressively(raw);
                        cache = built.rows;
                        cache.sort((a, b) => b.date.localeCompare(a.date));
                        dataComplete = true;
                        cacheFetchedAt = Date.now();
                        dataVersion += 1;
                        invalidateDataModels();
                        built.model.version = dataVersion;
                        datasetModel = built.model;
                        // The full history is parsed and painted first; the
                        // fallback snapshot now waits for an interaction or a
                        // late idle window instead of competing with preload.
                        scheduleSnapshot(raw);
                    } catch (e) {
                        console.warn('loadData failed:', e);
                        dataLoadError = true;
                        const snap = await restoreSnapshot();
                        if (snap) {
                            cache = snap.rows.map(r => preloadRow(Array.isArray(r) ? { date: r[0], irl: r[1], decision: r[2] } : r));
                            cache.sort((a, b) => b.date.localeCompare(a.date));
                            dataComplete = true;
                            cacheFetchedAt = snap.fetchedAt;
                            staleAt = snap.fetchedAt;
                            dataVersion += 1;
                            invalidateDataModels();
                        } else if (cache === null) cache = [];
                    } finally {
                        dataPromise = null;
                        if (document.getElementById('watch-local-rows')) paintWatchlist();
                    }
                    return cache;
                })();
                return dataPromise;
            }

            function searchIcon() {
                return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';
            }

            function officeName(slug) {
                // "All six offices" is a search/watch scope, not an office, so it
                // is kept out of WATCH_OFFICE_NAMES (whose keys are the six).
                if (slug === 'all') return 'All six offices';
                return WATCH_OFFICE_NAMES[slug] || slug || '';
            }

            // Visa applicants are targeted by payment, OTP and fake-agent scams.
            // Keep this notice on every result, checklist and alert surface; the
            // tracker itself never needs a passport copy, payment or one-time code.
            function safetyNoticeHTML() {
                var sources = WATCH_OFFICES.map(function(office) {
                    var url = OFFICE_SOURCE_URLS[office];
                    return url
                        ? '<li><a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' +
                            escapeHtml(WATCH_OFFICE_NAMES[office]) + '</a></li>'
                        : '';
                }).join('');
                return '<aside class="safety-notice" role="note" aria-label="Fraud warning">' +
                    '<p class="safety-lead"><strong>This tracker will never ask for payment, OTPs, or passport copies.</strong> ' +
                    'A decision is published by the visa office, not released by a “helper”. Do not pay anyone to reveal a decision ' +
                    'or to speed up an application.</p>' +
                    '<details class="safety-sources"><summary>Check an official office source</summary>' +
                    '<p>Confirm the application and decision on the office’s own page, or with the VFS centre that handled your application.</p>' +
                    '<ul>' + sources + '</ul></details>' +
                    '</aside>';
            }

            function officeOptionsHTML(selected) {
                selected = selected === 'all' || WATCH_OFFICES.indexOf(selected) !== -1 ? selected : 'all';
                return '<option value="all"' + (selected === 'all' ? ' selected' : '') +
                    '>All six offices</option>' +
                    WATCH_OFFICES.map(function(office) {
                        var meta = officeLookupMeta && officeLookupMeta[office];
                        var fresh = meta && meta.freshness;
                        var reportDate = fresh ? fresh.report_date : (meta ? meta.report_date : '');
                        var date = reportDate ? lookupFormatDate(reportDate) : '';
                        return '<option value="' + escapeHtml(office) + '"' +
                            (selected === office ? ' selected' : '') + '>' +
                            escapeHtml(officeName(office)) + (date ? ' — ' + escapeHtml(date) : '') +
                            (fresh && fresh.attention ? ' (stale)' : '') + '</option>';
                    }).join('');
            }

            // The manifest arrives after first paint. Refresh the office
            // labels so the selector shows each office's report date before a
            // search, not only after a miss.
            function refreshOfficeSelects() {
                ['home-office', 'landing-office'].forEach(function(id) {
                    var select = document.getElementById(id);
                    if (!select) return;
                    var value = select.value || 'all';
                    select.innerHTML = officeOptionsHTML(value);
                });
            }

            // One sentence, same numbers everywhere. The generated freshness
            // file already carries the report date, newest decision date,
            // count and checked time, so this only adds the badge label.
            function homeFreshnessCopyHTML() {
                var meta = officeLookupMeta && officeLookupMeta['new-delhi'];
                var fresh = meta && meta.freshness;
                if (fresh) {
                    return fresh.summary + ' · ' + fresh.status_label + '.' +
                        (fresh.observation_note ? ' ' + fresh.observation_note : '');
                }
                if (meta && meta.report_date) {
                    return 'New Delhi — report ' + lookupFormatDate(meta.report_date) + ' · ' +
                        (Number(meta.decisions) || 0).toLocaleString('en-IE') + ' decisions.';
                }
                return 'New Delhi decisions load with the tracker.';
            }

            function paintHomeFreshness() {
                var el = document.getElementById('home-freshness-copy');
                if (el) el.innerHTML = homeFreshnessCopyHTML();
                paintSiteFreshnessBanner();
            }

            // A single banner for the six-office tracker when any office is in
            // error or has passed a scheduled publication window. The details
            // stay on /status; this only stops a search reading as uniformly
            // current.
            function siteFreshnessIssues() {
                var meta = officeLookupMeta || {};
                return Object.keys(meta).map(function(slug) { return meta[slug]; }).filter(function(office) {
                    var fresh = office && office.freshness;
                    // `attention` is the freshness model's single "do not call
                    // this current" flag: it covers error, a non-official
                    // status, overdue and stale. Checking only three of those
                    // let a partial or unknown office read as all-current.
                    return Boolean(fresh && (fresh.attention || fresh.status === 'error' || fresh.overdue || fresh.stale));
                });
            }

            function siteFreshnessBannerHTML() {
                var issues = siteFreshnessIssues();
                if (!issues.length) return '';
                // The warning sits above the search box, which is the reason the
                // visitor is here. On a phone one paragraph per stale office
                // pushed the number field below the fold, so the same text is a
                // summary row that opens on tap. It is still open by default on
                // a wide screen, where the height costs nothing.
                return '<details class="site-freshness-details">' +
                    '<summary><strong>Some search results may be incomplete.</strong>' +
                    '<span class="site-freshness-count">' + issues.length +
                    (issues.length === 1 ? ' office' : ' offices') + ' flagged</span></summary>' +
                    '<div class="site-freshness-body">' +
                    '<ul class="site-freshness-list">' + issues.map(function(office) {
                        var impact = officeSearchImpact(office.slug, office);
                        return '<li>' + escapeHtml(impact) +
                            ' <a href="/' + escapeHtml(office.slug) + '-visa-decisions">' +
                            escapeHtml(officeName(office.slug)) + ' visa decisions</a></li>';
                    }).join('') + '</ul>' +
                    '<p>Check the office page before assuming a decision is not published. ' +
                    '<a href="/status">See what each office covers</a>.</p>' +
                    '</div></details>';
            }

            // The banner is part of the shell, not something injected after it.
            // It used to be hidden until the office manifest resolved, then its
            // 55px summary row pushed the tab bar and #tab-body down 71px (field
            // CLS 0.04 on direct tracker loads; the late <li> was also the LCP
            // element at 11.7s). A one-line "checking" placeholder reserves the
            // row, so the warning or the all-current line replaces text in place.
            function paintSiteFreshnessBanner() {
                var el = document.getElementById('site-freshness-banner');
                if (!el) return;
                el.classList.remove('is-checking', 'is-current', 'is-unavailable');
                if (!officeLookupMeta && !officeLookupMetaFailed) {
                    el.classList.add('is-checking');
                    el.innerHTML = '<p class="site-freshness-current">Checking office report freshness…</p>';
                    el.hidden = false;
                    return;
                }
                if (officeLookupMetaFailed) {
                    el.classList.add('is-unavailable');
                    el.innerHTML = '<p class="site-freshness-current">Office report freshness is unavailable. <a href="/status">Check data status</a></p>';
                    el.hidden = false;
                    return;
                }
                var html = siteFreshnessBannerHTML();
                if (!html) {
                    el.classList.add('is-current');
                    html = '<p class="site-freshness-current">All six office reports current.</p>';
                }
                el.innerHTML = html;
                el.hidden = false;
                // Keep the detail list closed on every viewport. Opening it on
                // desktop made its <li> text the LCP element (field p95 2,548 ms)
                // after the banner was injected; the summary still names the
                // number of late offices and opens on tap.
            }

            // The landing page keeps freshness in a single pre-reserved line.
            // Injecting the full warning above the search form made it the LCP
            // candidate and pushed the form, cards and overview down (CLS).
            // Detail stays one click away on /status; this only updates text in
            // place, so it cannot create a late, oversized paint or a shift.
            function paintLandingFreshness() {
                var el = document.getElementById('landing-freshness');
                if (!el) return;
                if (officeLookupMetaFailed) {
                    paintLandingFreshnessUnavailable();
                    return;
                }
                var issues = siteFreshnessIssues();
                // Name the office. "One office report is stale" made the visitor
                // open /status to learn which one the very next screen states.
                var label = 'All six office reports current';
                if (issues.length) {
                    var names = issues.map(function(office) { return officeName(office.slug); });
                    var allOverdue = issues.every(function(office) {
                        return office.freshness && office.freshness.overdue;
                    });
                    // Keep the copy honest for a partial or unknown office: it is
                    // flagged, not "stale", when it is neither stale nor overdue.
                    var allStale = issues.every(function(office) {
                        return office.freshness && office.freshness.stale && !office.freshness.overdue;
                    });
                    var words = allOverdue ? 'overdue' : allStale ? 'stale' : 'flagged';
                    if (names.length === 1) {
                        label = names[0] + ' report ' + words;
                    } else if (names.length === 2) {
                        label = names[0] + ' and ' + names[1] + ' reports ' + words;
                    } else {
                        label = names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' reports ' + words;
                    }
                }
                var nd = officeLookupMeta && officeLookupMeta['new-delhi'];
                var window = nd && nd.freshness ? freshnessWindowText(nd.freshness, 'new-delhi') : '';
                el.classList.toggle('is-warn', issues.length > 0);
                el.innerHTML = escapeHtml(label) +
                    (window ? ' · <strong>' + window + '</strong>' : '') +
                    ' · <a href="/status">Check data status</a>';
            }

            function paintLandingFreshnessUnavailable() {
                var el = document.getElementById('landing-freshness');
                if (!el) return;
                el.classList.add('is-warn');
                el.innerHTML = 'Report freshness unavailable · <a href="/status">Check data status</a>';
            }

            function morphHero() {
                var hero = document.getElementById('hero');
                if (!hero || window._heroHasRendered) return;
                window._heroHasRendered = true;
                var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                if (prefersReduced) {
                    hero.style.opacity = '1';
                    return;
                }
                requestAnimationFrame(function() {
                    requestAnimationFrame(function() {
                        hero.style.opacity = '1';
                    });
                });
            }

            var _searchDebounce = null;

            function wireTabListeners() {
                ensureScrollableFocusable();
                if (document.getElementById('search-form')) wireSearchForm();
                var historySwitch = document.getElementById('tab-body');
                if (historySwitch) {
                    historySwitch.onclick = function(e) {
                        var historyBtn = e.target.closest && e.target.closest('[data-history-view]');
                        if (historyBtn) {
                            activeView = historyBtn.getAttribute('data-history-view');
                            switchTab('history');
                            return;
                        }
                        var toolsBtn = e.target.closest && e.target.closest('[data-tools-view]');
                        if (toolsBtn) {
                            activeView = toolsBtn.getAttribute('data-tools-view');
                            switchTab('tools');
                            return;
                        }
                        var advancedLink = e.target.closest && e.target.closest('[data-open-advanced]');
                        if (advancedLink) {
                            var advanced = document.getElementById('advanced-search');
                            if (advanced) advanced.open = true;
                            return;
                        }
                        var showMore = e.target.closest && e.target.closest('#past-show-more-btn');
                        if (showMore) {
                            pastVisibleLimit += pastPageSize;
                            paintPastRows();
                            return;
                        }
                        var dailyMore = e.target.closest && e.target.closest('[data-daily-show-more]');
                        if (dailyMore) {
                            dailyVisibleLimit += DAILY_PAGE_SIZE;
                            var dailyView = document.getElementById('daily-view');
                            if (dailyView && cache) dailyView.innerHTML = renderDailySummary(cache);
                            return;
                        }
                    };
                }
                var homeSearchEl = document.getElementById('home-search');
                if (homeSearchEl) {
                    homeSearchEl.addEventListener('input', function(e) {
                        tidyLookupInput(e.target);
                        homeSearchTerm = e.target.value;
                        paintSearchFormat(e.target, '[data-home-search-format]');
                        if (homeSearchTerm.trim()) {
                            trackSearchStarted('home_' + homeSearchOffice, homeSearchOffice);
                        }
                        var clearBtn = document.getElementById('home-search-clear');
                        if (clearBtn && !clearBtn.getAttribute('data-tu-state')) clearBtn.hidden = !homeSearchTerm.trim();
                        // Debounce so rapid typing coalesces into a single repaint.
                        if (_searchDebounce) clearTimeout(_searchDebounce);
                        _searchDebounce = setTimeout(function() {
                            _searchDebounce = null;
                            if (activeTab === 'search') runHomeLookup();
                            syncUrl('replace');
                        }, 150);
                    });
                    // A committed search (Enter or leaving the field) is kept in
                    // the "Recent:" chips below the search bar.
                    homeSearchEl.addEventListener('keydown', function(e) {
                        if (e.key === 'Enter') {
                            if (_searchDebounce) {
                                clearTimeout(_searchDebounce);
                                _searchDebounce = null;
                            }
                            saveRecentSearch(homeSearchTerm);
                            refreshRecentChips();
                            if (homeSearchTerm.trim().length >= 6) trackApplicationSearch(homeSearchTerm, 'home_' + homeSearchOffice, homeSearchOffice);
                            else if (homeSearchTerm.trim()) trackConversion('search_invalid_format', 'home_' + homeSearchOffice, homeSearchOffice);
                        }
                    });
                    homeSearchEl.addEventListener('blur', function() {
                        saveRecentSearch(homeSearchTerm);
                        refreshRecentChips();
                    });
                    // Don't pop the keyboard on touch devices (env detector sets
                    // body[data-env="touch"]); desktop keeps the search focused.
                    if (homeSearchTerm.trim()) paintSearchFormat(homeSearchEl, '[data-home-search-format]');
                    if (activeTab === 'search' && document.body.dataset.env !== 'touch') {
                        // Keep the desktop focus, but never scroll the page to
                        // it: on a short window the input sits below the fold and
                        // focusing it moved the header off-screen on load.
                        homeSearchEl.focus({ preventScroll: true });
                        homeSearchEl.setSelectionRange(homeSearchEl.value.length, homeSearchEl.value.length);
                    }
                    if (homeSearchTerm.trim()) runHomeLookup();
                }
                var homeLookupForm = document.getElementById('home-lookup-form');
                if (homeLookupForm) homeLookupForm.addEventListener('submit', function(e) {
                    e.preventDefault();
                    // Enter submits the form; cancel the input debounce so it
                    // cannot issue a second lookup and repaint over the result.
                    if (_searchDebounce) {
                        clearTimeout(_searchDebounce);
                        _searchDebounce = null;
                    }
                    var submitted = document.getElementById('home-search');
                    tidyLookupInput(submitted);
                    if (submitted) homeSearchTerm = submitted.value;
                    if (!homeSearchTerm.trim()) {
                        var emptyInput = document.getElementById('home-search');
                        if (emptyInput) emptyInput.focus();
                        return;
                    }
                    saveRecentSearch(homeSearchTerm);
                    refreshRecentChips();
                    if (homeSearchTerm.trim().length >= 6) trackApplicationSearch(homeSearchTerm, 'home_' + homeSearchOffice, homeSearchOffice);
                    else trackConversion('search_invalid_format', 'home_' + homeSearchOffice, homeSearchOffice);
                    runHomeLookup();
                    syncUrl('replace');
                });
                var pasteButton = document.getElementById('home-paste');
                if (pasteButton) pasteButton.addEventListener('click', function() {
                    var status = document.getElementById('home-lookup-status');
                    if (!navigator.clipboard || !navigator.clipboard.readText) {
                        if (status) status.textContent = 'Clipboard access is blocked. Paste with Ctrl+V.';
                        return;
                    }
                    navigator.clipboard.readText().then(function(text) {
                        var input = document.getElementById('home-search');
                        if (!input) return;
                        input.value = text;
                        tidyLookupInput(input);
                        input.focus();
                        if (status) status.textContent = 'Pasted. Press Enter or Search all offices.';
                    }).catch(function() {
                        if (status) status.textContent = 'Clipboard access was blocked. Paste with Ctrl+V.';
                    });
                });
                // `/` focuses the number field and Escape clears it when the
                // visitor is already in the field. Neither shortcut fires while
                // another control has focus.
                document.addEventListener('keydown', function(event) {
                    var active = document.activeElement;
                    var typing = active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
                    if (event.key === '/' && !typing) {
                        var input = document.getElementById('home-search');
                        if (input) {
                            event.preventDefault();
                            input.focus();
                        }
                    }
                    if (event.key === 'Escape' && active && active.id === 'home-search') {
                        active.value = '';
                        homeSearchTerm = '';
                        var box = document.getElementById('home-lookup-results');
                        if (box) box.innerHTML = '';
                        active.blur();
                    }
                });
                var homeOfficeEl = document.getElementById('home-office');
                if (homeOfficeEl) homeOfficeEl.addEventListener('change', function(e) {
                    var nextOffice = e.target.value;
                    homeSearchOffice = nextOffice === 'all' || WATCH_OFFICES.indexOf(nextOffice) !== -1
                        ? nextOffice : 'all';
                    trackConversion('office_selected', 'home_' + homeSearchOffice, homeSearchOffice);
                    if (homeSearchTerm.trim()) runHomeLookup();
                    syncUrl('replace');
                });
                var lookupResults = document.getElementById('home-lookup-results');
                if (lookupResults) lookupResults.onclick = function(e) {
                    var target = e.target && e.target.closest ? e.target : null;
                    var retry = target && target.closest('[data-home-retry]');
                    if (retry) {
                        runHomeLookup();
                        return;
                    }
                    var feedbackBtn = target && target.closest('[data-lookup-feedback]');
                    if (feedbackBtn) {
                        var useful = feedbackBtn.getAttribute('data-lookup-feedback') === 'yes';
                        trackConversion(useful ? 'search_result_useful' : 'search_result_not_useful', 'lookup_result');
                        var feedbackWrap = feedbackBtn.closest('[data-lookup-feedback-wrap]');
                        if (feedbackWrap) {
                            feedbackWrap.querySelectorAll('button').forEach(function(button) { button.disabled = true; });
                            var feedbackStatus = ensureLiveStatus(feedbackWrap, 'note2', 'data-lookup-feedback-status');
                            if (feedbackStatus) feedbackStatus.textContent = 'Thanks — recorded. No application number is sent.';
                        }
                        return;
                    }
                    var shareBtn = target && target.closest('[data-lookup-share]');
                    if (shareBtn) {
                        shareLookupResult(shareBtn);
                        return;
                    }
                    var safeShareBtn = target && target.closest('[data-lookup-share-safe]');
                    if (safeShareBtn) {
                        shareLookupSummary(safeShareBtn);
                        return;
                    }
                    var copyNumberBtn = target && target.closest('[data-lookup-copy]');
                    if (copyNumberBtn) {
                        copyLookupNumber(copyNumberBtn);
                        return;
                    }
                    var printBtn = target && target.closest('[data-lookup-print]');
                    if (printBtn) {
                        // The print stylesheet stamps the copy date (site-chrome.js).
                        window.print();
                        return;
                    }
                    var watchBtn = target && target.closest('[data-lookup-watch]');
                    if (watchBtn) {
                        handleLookupWatch(watchBtn);
                        return;
                    }
                    var alertBtn = target && target.closest('[data-lookup-alert]');
                    if (alertBtn) {
                        openAlertForResult(
                            alertBtn.getAttribute('data-lookup-alert'),
                            alertBtn.getAttribute('data-lookup-alert-office'),
                            'lookup_result',
                            alertBtn
                        );
                        return;
                    }
                    var another = target && target.closest('[data-lookup-another]');
                    if (another) {
                        focusLookupInput();
                        return;
                    }
                    var noResultWatch = target && target.closest('[data-home-noresult-watch]');
                    if (noResultWatch) {
                        handleNoResultWatch(noResultWatch);
                        return;
                    }
                    var noResultAlert = target && target.closest('[data-home-noresult-alert]');
                    if (noResultAlert) {
                        handleNoResultAlert(noResultAlert);
                        return;
                    }
                    var allOffices = target && target.closest('[data-home-office-all]');
                    if (!allOffices) return;
                    homeSearchOffice = 'all';
                    var officeSelect = document.getElementById('home-office');
                    if (officeSelect) officeSelect.value = 'all';
                    runHomeLookup();
                    syncUrl('replace');
                };
                if (lookupResults) lookupResults.onchange = function(e) {
                    var select = e.target && e.target.closest ? e.target.closest('[data-home-noresult-office]') : null;
                    if (!select) return;
                    var watchBtn = lookupResults.querySelector('[data-home-noresult-watch]');
                    if (watchBtn) noResultWatchButtonState(watchBtn, watchBtn.getAttribute('data-home-noresult-watch'));
                };
                var dateFilterEl = document.getElementById('past-date-filter');
                if (dateFilterEl) dateFilterEl.addEventListener('change', function(e) {
                    pastDateFilter = e.target.value;
                    pastVisibleLimit = pastPageSize;
                    // Toggle .has-filter on the datefilter wrapper so the X clear
                    // button appears/disappears WITHOUT re-rendering the whole
                    // past layout (the button is always in the DOM, just hidden).
                    if (dateFilterEl.parentElement) {
                        dateFilterEl.parentElement.classList.toggle('has-filter', !!pastDateFilter);
                    }
                    if (activeTab === 'history' && activeView === 'past') paintPastRows();
                    syncUrl('replace');
                });
                var statusHost = document.getElementById('past-status-filter');
                if (statusHost) {
                    statusHost.addEventListener('change', function() {
                        pastStatusFilter = PAST_STATUSES.indexOf(statusHost.value) === -1 ? 'all' : statusHost.value;
                        pastVisibleLimit = pastPageSize;
                        paintPastRows();
                        syncUrl('replace');
                    });
                }
                var pageSizeEl = document.getElementById('past-page-size');
                if (pageSizeEl) pageSizeEl.addEventListener('change', function(e) {
                    var next = Number(e.target.value);
                    pastPageSize = [50, 100, 250, 500].indexOf(next) !== -1 ? next : 100;
                    pastVisibleLimit = pastPageSize;
                    if (activeTab === 'history' && activeView === 'past') paintPastRows();
                });
                var pastReset = document.getElementById('past-reset');
                if (pastReset) pastReset.addEventListener('click', function() {
                    pastDateFilter = '';
                    pastStatusFilter = 'all';
                    pastVisibleLimit = pastPageSize;
                    var dateInput = document.getElementById('past-date-filter');
                    if (dateInput) dateInput.value = '';
                    var dateWrap = dateInput && dateInput.parentElement;
                    if (dateWrap) dateWrap.classList.remove('has-filter');
                    var statusHost = document.getElementById('past-status-filter');
                    if (statusHost) statusHost.value = 'all';
                    if (activeTab === 'history' && activeView === 'past') {
                        switchTab('history', { noUrl: true });
                    }
                    syncUrl('replace');
                });
                var dateClearEl = document.getElementById('past-date-clear');
                if (dateClearEl) dateClearEl.addEventListener('click', function() {
                    pastDateFilter = '';
                    pastVisibleLimit = pastPageSize;
                    var dateInput = document.getElementById('past-date-filter');
                    if (dateInput) dateInput.value = '';
                    if (dateClearEl.parentElement) {
                        dateClearEl.parentElement.classList.remove('has-filter');
                    }
                    if (activeTab === 'history' && activeView === 'past') paintPastRows();
                    syncUrl('replace');
                });
                // Daily Summary drill-down: delegated handler survives re-renders;
                // clicking (or Enter/Space on) a day's date cell toggles the
                // detail row beneath it listing that day's applications.
                var dailyTbody = document.querySelector('#tab-body .daily-table tbody');
                if (dailyTbody) {
                    dailyTbody.onclick = function(e) {
                        var t = e.target && e.target.closest ? e.target.closest('.dd-toggle') : null;
                        if (!t) return;
                        var detail = t.closest('tr') && t.closest('tr').nextElementSibling;
                        if (detail && detail.classList.contains('dd-row')) toggleDayDetail(t, detail);
                    };
                    dailyTbody.onkeydown = function(e) {
                        if (e.key !== 'Enter' && e.key !== ' ') return;
                        var t = e.target && e.target.closest ? e.target.closest('.dd-toggle') : null;
                        if (!t) return;
                        e.preventDefault();
                        var detail = t.closest('tr') && t.closest('tr').nextElementSibling;
                        if (detail && detail.classList.contains('dd-row')) toggleDayDetail(t, detail);
                    };
                }
                // Telegram is the primary alert channel. Browser push is
                // enabled per saved application in the second Alerts card.
                var alertForm = document.getElementById('alert-form');
                if (alertForm) alertForm.addEventListener('submit', function(e) {
                    e.preventDefault();
                    startTelegramAlerts();
                });
                var alertsPushList = document.getElementById('alerts-push-list');
                if (alertsPushList) alertsPushList.onclick = function(e) {
                    var pushBtn = e.target && e.target.closest ? e.target.closest('[data-alerts-push]') : null;
                    if (!pushBtn) return;
                    var app = pushBtn.getAttribute('data-alerts-push');
                    var office = pushBtn.getAttribute('data-alerts-push-office');
                    var status = document.getElementById('alerts-push-status');
                    var enabled = pushBtn.getAttribute('aria-pressed') === 'true';
                    if (!app || !office) return;
                    if (typeof window.enablePushNotifications !== 'function') {
                        if (status) status.textContent = 'Browser notifications are not available.';
                        return;
                    }
                    if (enabled && typeof window.disablePushNotifications !== 'function') {
                        if (status) status.textContent = 'Browser notifications cannot be turned off here.';
                        return;
                    }
                    pushBtn.disabled = true;
                    if (status) {
                        status.textContent = enabled ? 'Updating browser notifications\u2026' : 'Requesting notification permission\u2026';
                        status.style.color = 'var(--ink)';
                    }
                    var action = enabled
                        ? window.disablePushNotifications(app, office)
                        : window.enablePushNotifications(app, office);
                    Promise.resolve(action).then(function(result) {
                        var saved = !!(result && result.ok) && updateWatchItemPush(app, office, !enabled);
                        paintAlertsPush();
                        if (!status) return;
                        if (result && result.ok) {
                            status.textContent = enabled
                                ? 'Browser notifications turned off for ' + app + '.'
                                : (saved ? 'Browser notifications enabled for ' + app + '.'
                                    : 'Browser notifications enabled, but the setting could not be saved in this browser.');
                            status.style.color = 'var(--green)';
                        } else {
                            status.textContent = (result && result.error) || 'Could not update browser notifications.';
                            status.style.color = 'var(--red)';
                        }
                    }).catch(function() {
                        if (status) {
                            status.textContent = 'Could not update browser notifications.';
                            status.style.color = 'var(--red)';
                        }
                    }).finally(function() {
                        pushBtn.disabled = false;
                    });
                };
                // Recent-search chips re-run the search they were saved from.
                var recentRow = document.getElementById('recent-searches');
                if (recentRow) recentRow.onclick = function(e) {
                    var clear = e.target && e.target.closest ? e.target.closest('[data-recent-clear]') : null;
                    if (clear) {
                        try { localStorage.removeItem('visa-recent-searches'); } catch (error) { /* private mode */ }
                        refreshRecentChips();
                        return;
                    }
                    var chip = e.target && e.target.closest ? e.target.closest('.recent-chip') : null;
                    if (!chip) return;
                    homeSearchTerm = chip.getAttribute('data-q') || '';
                    var input = document.getElementById('home-search');
                    if (input) input.value = homeSearchTerm;
                    runHomeLookup();
                    syncUrl('replace');
                };
                // The lower export controls belong to the Latest New Delhi
                // section; the all-office lookup above has its own results.
                var homeExport = document.getElementById('home-export');
                if (homeExport) homeExport.addEventListener('click', function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    exportCSV(rows, 'visa-decisions-all.csv');
                });

                // Excel export for Home tab
                var homeExportExcel = document.getElementById('home-export-excel');
                if (homeExportExcel) homeExportExcel.addEventListener('click', async function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    await exportExcel(rows, 'visa-decisions-all.xlsx');
                });

                // PDF export for Home tab
                var homeExportPDF = document.getElementById('home-export-pdf');
                if (homeExportPDF) homeExportPDF.addEventListener('click', async function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    await exportPDF(rows, 'visa-decisions-all.pdf');
                });

                // Clear search is the home view's destructive control: the query
                // is dropped immediately and the button itself holds the window.
                // It lives in the toolbar, outside the table paint, so the click
                // that clears the search is still there to bring it back.
                var homeClear = document.getElementById('home-search-clear');
                if (homeClear) {
                    homeClear.addEventListener('click', function() {
                        var input = document.getElementById('home-search');
                        homeSearchTerm = '';
                        if (input) input.value = '';
                        homeClear.hidden = true;
                        runHomeLookup();
                        syncUrl('replace');
                    });
                    if (!homeSearchTerm.trim()) homeClear.hidden = true;
                }
                var pastExport = document.getElementById('past-export');
                if (pastExport) pastExport.addEventListener('click', function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    if (pastDateFilter) {
                        rows = rows.filter(function(r) { return r.date === pastDateFilter; });
                    }
                    if (pastStatusFilter !== 'all') {
                        rows = rows.filter(function(r) { return (r._status || classify(r.decision)) === pastStatusFilter; });
                    }
                    var file = 'visa-decisions-' + (pastStatusFilter === 'all' ? '' : pastStatusFilter + '-')
                        + (pastDateFilter || 'all') + '.csv';
                    exportCSV(rows, file);
                });
                // Excel export for Past tab
                var pastExportExcel = document.getElementById('past-export-excel');
                if (pastExportExcel) pastExportExcel.addEventListener('click', async function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    if (pastDateFilter) rows = rows.filter(function(r) { return r.date === pastDateFilter; });
                    if (pastStatusFilter !== 'all') rows = rows.filter(function(r) { return (r._status || classify(r.decision)) === pastStatusFilter; });
                    var file = 'visa-decisions-' + (pastStatusFilter === 'all' ? '' : pastStatusFilter + '-') + (pastDateFilter || 'all') + '.xlsx';
                    await exportExcel(rows, file);
                });

                // PDF export for Past tab
                var pastExportPDF = document.getElementById('past-export-pdf');
                if (pastExportPDF) pastExportPDF.addEventListener('click', async function() {
                    var rows = (cache || []).filter(function(r) { return !r._placeholder; });
                    if (pastDateFilter) rows = rows.filter(function(r) { return r.date === pastDateFilter; });
                    if (pastStatusFilter !== 'all') rows = rows.filter(function(r) { return (r._status || classify(r.decision)) === pastStatusFilter; });
                    var file = 'visa-decisions-' + (pastStatusFilter === 'all' ? '' : pastStatusFilter + '-') + (pastDateFilter || 'all') + '.pdf';
                    await exportPDF(rows, file);
                });

                // Fill the health card when meta has loaded (no-op otherwise).
                renderMetaCard();
                // Stale-data banner: "Retry now" re-fetches and re-renders the
                // current tab in place; if the refresh fails again the banner
                // simply returns with the button re-enabled.
                var staleRetry = document.getElementById('stale-retry');
                if (staleRetry) staleRetry.addEventListener('click', function() {
                    staleRetry.disabled = true;
                    // "Retry now" -> "Retrying…" -> "Retry now". The kit is what
                    // cross-fades those two labels and travels between their
                    // widths; the direct write is the no-kit fallback.
                    if (window.DynamicButton) window.DynamicButton.say(staleRetry, 'Retrying\u2026');
                    else staleRetry.textContent = 'Retrying\u2026';
                    loadData({ force: true }).then(function() {
                        if (!document.getElementById('tab-body')) return location.reload();
                        paintTabBody(activeTab, cache || []);
                        if (staleAt) {
                            staleRetry.disabled = false;
                            if (window.DynamicButton) window.DynamicButton.restore(staleRetry);
                            else staleRetry.textContent = 'Retry now';
                        }
                    });
                });
                var scrollBtn = document.getElementById('scroll-top-btn');
                if (scrollBtn) {
                    // One state change per animation frame, and none at all when
                    // the visible state did not change. The old handler wrote the
                    // class on every scroll event, including during a gesture.
                    var scrollPending = false;
                    var scrollVisible = scrollBtn.classList.contains('visible');
                    var syncScrollButton = function() {
                        scrollPending = false;
                        if (!scrollBtn.isConnected) return;
                        var visible = window.scrollY > 300;
                        if (visible === scrollVisible) return;
                        scrollVisible = visible;
                        scrollBtn.classList.toggle('visible', visible);
                    };
                    var onScroll = function() {
                        if (scrollPending) return;
                        scrollPending = true;
                        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(syncScrollButton);
                        else setTimeout(syncScrollButton, 16);
                    };
                    if (window._scrollTopHandler) window.removeEventListener('scroll', window._scrollTopHandler);
                    window._scrollTopHandler = onScroll;
                    window.addEventListener('scroll', onScroll, { passive: true });
                    syncScrollButton();
                    scrollBtn.addEventListener('click', function() { window.scrollTo({ top: 0, behavior: 'smooth' }); });
                }
            }

            // Paint one tab and its deferred content. This is the single path
            // ---- tab-height reservation -------------------------------------
            // A tab switch replaces #tab-body wholesale. Reserving the height
            // the same tab settled at (per breakpoint) stops the document from
            // collapsing and re-growing while the new body paints.
            let tabHeights = {};
            function tabHeightKey(tabId) {
                var bp = window.innerWidth < 641 ? 's' : window.innerWidth < 961 ? 'm' : 'l';
                return tabId + '@' + bp;
            }
            function reserveTabHeight(tabId) {
                var el = document.getElementById('tab-body');
                if (!el) return;
                var h = tabHeights[tabHeightKey(tabId)];
                el.style.minHeight = h ? h + 'px' : '';
            }
            function rememberTabHeight(tabId) {
                var el = document.getElementById('tab-body');
                if (!el) return;
                var h = el.offsetHeight;
                if (h > 0) {
                    tabHeights[tabHeightKey(tabId)] = h;
                    el.style.minHeight = h + 'px';
                }
            }
            function resetTabHeights() {
                tabHeights = {};
                var el = document.getElementById('tab-body');
                if (el) el.style.minHeight = '';
            }
            window.addEventListener('resize', resetTabHeights);
            if (document.fonts && document.fonts.ready) {
                document.fonts.ready.then(function() { rememberTabHeight(activeTab); });
            }

            // /visa renders the lookup section in the served HTML. Paint only
            // the dynamic remainder into #tab-body-rest so the static block is
            // never replaced (it is usually the LCP element).
            function paintStaticSearch(rows, opts) {
                var rest = document.getElementById('tab-body-rest');
                if (!rest) return false;
                var stale = document.getElementById('stale-banner-slot');
                if (stale) stale.innerHTML = staleBannerHTML();
                var since = document.getElementById('since-banner-slot');
                if (since) since.innerHTML = rows.length ? sinceBannerHTML(rows) : '';
                rest.innerHTML = renderHomeRest(rows, opts);
                return true;
            }

            // used by initial mount, tab changes and stale-data retries.
            function paintTabBody(tabId, rows, opts) {
                var tabBody = document.getElementById('tab-body');
                if (!tabBody) return;
                // A failed full-history fetch is not "no decisions". The preview
                // may still be usable, but History/Saved must say the full source
                // is unavailable and offer a reload instead of a false absence.
                var dataNotice = dataLoadError && !dataComplete && (tabId === 'history' || tabId === 'saved')
                    ? '<p class="note2 data-warning" role="status">' +
                        (cache && cache.length ? 'Full history could not be loaded. Showing the latest preview.' : 'Decisions could not be loaded.') +
                        ' <a href="">Reload to try again</a>.</p>'
                    : '';
                tabBody.removeAttribute('aria-busy');
                if (tabId !== 'search' && !tabsModule()) {
                    // Paint a skeleton, not a text placeholder. The old
                    // "Loading this section..." node was injected after first
                    // paint and became the LCP element in 40 mobile sessions.
                    tabBody.setAttribute('aria-busy', 'true');
                    tabBody.innerHTML = '<div class="skel-wrap" aria-hidden="true">' +
                        '<div class="skel skel-row" style="width:70%"></div>' +
                        '<div class="skel skel-row" style="width:55%"></div>' +
                        '<div class="skel skel-row" style="width:65%"></div>' +
                        '</div>';
                    return ensureTabs().then(function() {
                        if (activeTab === tabId) return paintTabBody(tabId, rows);
                    }).catch(function() {
                        tabBody.removeAttribute('aria-busy');
                        tabBody.innerHTML = '<div class="empty">This section could not load. Reload the page to try again.</div>';
                    });
                }
                if (tabId === 'search') {
                    if (!paintStaticSearch(rows, opts)) tabBody.innerHTML = renderHomeLayout(rows, opts);
                }
                else if (tabId === 'history') tabBody.innerHTML = dataNotice + renderHistoryLayout(rows);
                else if (tabId === 'saved') {
                    tabBody.innerHTML = dataNotice + renderWatchlistLayout(rows);
                    wireWatchAdd();
                    wireWatchBackup();
                } else if (tabId === 'tools') tabBody.innerHTML = renderToolsLayout();
                else if (tabId === 'alerts') tabBody.innerHTML = renderAlertsLayout();
                wireTabListeners();
                if (tabId === 'search') {
                    paintHomeRows();
                    paintHomeFreshness();
                    refreshOfficeSelects();
                }
                else if (tabId === 'history' && activeView === 'past') paintPastRows();
                else if (tabId === 'saved') paintWatchlist();
                else if (tabId === 'alerts') paintAlertsPush();
                else if (tabId === 'tools' && activeView === 'checklist') wireChecklistForm();
                else if (tabId === 'tools' && activeView === 'vfs') wireVFSTracking();
                if (tabId === activeTab) rememberTabHeight(tabId);
            }

            // Let the browser paint the selected pill before building the tab
            // body. The heavyweight tables/charts are the INP cost of a tab
            // click; painting the pressed state first keeps the interaction
            // responsive even when the subsequent render is expensive.
            function afterNextPaint() {
                return new Promise(function(resolve) {
                    var settled = false;
                    function done() {
                        if (settled) return;
                        settled = true;
                        resolve();
                    }
                    if (typeof requestAnimationFrame !== 'function') {
                        setTimeout(done, 0);
                        return;
                    }
                    requestAnimationFrame(function() { setTimeout(done, 0); });
                    // Background tabs and reduced-motion environments may not
                    // paint; don't leave the selected tab without content.
                    setTimeout(done, 100);
                });
            }

            // Keep the desktop tab strip and the mobile section select on the
            // same tab. Both controls are rendered from TABS, so there is no
            // second list of visible sections to maintain.
            function syncTabControls(tabId) {
                var sectionSelect = document.getElementById('tracker-section');
                if (sectionSelect) sectionSelect.value = tabId;
                var pills = document.querySelectorAll('#visa-dash .navpill');
                for (var i = 0; i < pills.length; i++) {
                    var isActive = pills[i].getAttribute('data-tab') === tabId;
                    pills[i].classList.toggle('active', isActive);
                    if (isActive) pills[i].setAttribute('aria-current', 'page');
                    else pills[i].removeAttribute('aria-current');
                }
            }

            async function switchTab(tabId, opts) {
                if (!document.getElementById('tab-body')) return;
                // The served tab is already on screen: only a real switch may
                // start the fade (see the data-static-tab rule in styles/index.css).
                var servedTab = document.getElementById('tab-body').getAttribute('data-static-tab');
                if (servedTab && tabId !== servedTab) document.getElementById('tab-body').removeAttribute('data-static-tab');
                activeTab = tabId;
                if (tabId === 'history' || tabId === 'tools') activeView = resolveTabView(tabId, activeView);
                if (!(opts && opts.noUrl)) syncUrl('push');
                syncTabControls(tabId);
                // Announce the new section to screen readers: the visual tab
                // state alone is invisible to them.
                var tabAnnouncer = document.getElementById('tab-announcer');
                if (tabAnnouncer) {
                    var announced = TABS.find(function (item) { return item.id === tabId; });
                    tabAnnouncer.textContent = announced ? 'Showing ' + announced.label + ' tab.' : '';
                }
                // Hold the outgoing height while the new tab paints; paintTabBody
                // updates the cache and the reservation when it is done.
                reserveTabHeight(tabId);
                var paintSeq = ++tabPaintSeq;
                await afterNextPaint();
                // A second click may have replaced this request while the first
                // frame was painting; only the latest tab may write the body.
                if (paintSeq !== tabPaintSeq || activeTab !== tabId) return;
                // Search paints from the ten-row preview. Only History and
                // Saved need the complete history; Guides and Alerts never use
                // the rows and must not wait on a 2.3MB download. If the full
                // history fails, wait for the preview so History can show it
                // instead of an empty "could not load" state.
                var rows;
                if (tabId === 'search') {
                    rows = cache && cache.length ? cache : await loadPreview();
                } else if (tabId === 'history' || tabId === 'saved') {
                    if (!dataComplete) await loadData();
                    if (dataLoadError && !dataComplete) await loadPreview();
                    rows = cache || [];
                } else {
                    rows = cache || [];
                }
                if (paintSeq !== tabPaintSeq || activeTab !== tabId) return;
                await paintTabBody(tabId, rows);
                if (paintSeq === tabPaintSeq && activeTab === tabId) rememberTabHeight(tabId);
                markVisited();
            }

            async function renderG1Page() {
                var tabs = tabsModule();
                if (!tabs) {
                    root.innerHTML = '<div class="note" role="status">Loading this tracker\u2026</div>';
                    tabs = await ensureTabs();
                }
                return tabs.renderG1Page();
            }
            async function renderPermitsPage() {
                var tabs = tabsModule();
                if (!tabs) {
                    root.innerHTML = '<div class="note" role="status">Loading this tracker\u2026</div>';
                    tabs = await ensureTabs();
                }
                return tabs.renderPermitsPage();
            }
            // Thin delegates into the lazy tab chunk. Search and the result card
            // stay in this bundle; these functions only run after ensureTabs().
            function tabsModule() { return window.__IVT_TABS__ || null; }
            function renderHistoryLayout(rows) { return tabsModule().renderHistoryLayout(rows); }
            function renderToolsLayout() { return tabsModule().renderToolsLayout(); }
            function renderWatchlistLayout(rows) { return tabsModule().renderWatchlistLayout(rows); }
            function renderAlertsLayout() { return tabsModule().renderAlertsLayout(); }
            function paintWatchlist() { var tabs = tabsModule(); if (tabs) return tabs.paintWatchlist(); }
            function paintPastRows() { var tabs = tabsModule(); if (tabs) return tabs.paintPastRows(); }
            function paintAlertsPush() { var tabs = tabsModule(); if (tabs) return tabs.paintAlertsPush(); }
            function wireWatchAdd() { var tabs = tabsModule(); if (tabs) return tabs.wireWatchAdd(); }
            function wireWatchBackup() { var tabs = tabsModule(); if (tabs) return tabs.wireWatchBackup(); }
            function wireChecklistForm() { var tabs = tabsModule(); if (tabs) return tabs.wireChecklistForm(); }
            function wireVFSTracking() { var tabs = tabsModule(); if (tabs) return tabs.wireVFSTracking(); }
            function startTelegramAlerts() { var tabs = tabsModule(); if (tabs) return tabs.startTelegramAlerts(); }

            // Advanced filters are deliberately tucked away under Search. The
            // primary lookup above is the front door; this is for power users.
            function renderAdvancedSearchPanel() {
                return '<details class="advanced-search" id="advanced-search">' +
                    '<summary>Advanced filters</summary>' +
                    '<div class="search-layout">' +
                    '<p class="search-sub">Filter the same six-office dataset by office, decision, date or application number.</p>' +
                    '<form id="search-form" class="search-form" novalidate>' +
                    '<div class="search-field"><label for="search-query">Search query</label>' +
                    '<input type="text" id="search-query" name="query" placeholder="e.g. study visa, 12345678"></div>' +
                    '<div class="search-row">' +
                    '<div class="search-field"><label for="search-embassy">Visa office</label>' +
                    '<select id="search-embassy" name="embassy">' +
                    '<option value="">All offices</option>' +
                    '<option value="new-delhi">New Delhi</option>' +
                    '<option value="beijing">Beijing</option>' +
                    '<option value="dublin">Dublin</option>' +
                    '<option value="abu-dhabi">Abu Dhabi</option>' +
                    '<option value="abuja">Abuja</option>' +
                    '<option value="ankara">Ankara</option>' +
                    '</select></div>' +
                    '<div class="search-field"><label for="search-decision">Decision</label>' +
                    '<select id="search-decision" name="decision">' +
                    '<option value="">Any</option>' +
                    '<option value="Approved">Approved</option>' +
                    '<option value="Refused">Refused</option>' +
                    '</select></div>' +
                    '<div class="search-field"><label for="search-limit">Results per page</label>' +
                    '<select id="search-limit" name="limit">' +
                    '<option value="20">20</option>' +
                    '<option value="50">50</option>' +
                    '<option value="100">100</option>' +
                    '</select></div>' +
                    '<div class="search-field"><label for="search-sort">Sort by</label>' +
                    '<select id="search-sort" name="sort">' +
                    '<option value="relevance">Best match</option>' +
                    '<option value="date_desc">Date (newest first)</option>' +
                    '<option value="date_asc">Date (oldest first)</option>' +
                    '<option value="number_desc">Application number (desc)</option>' +
                    '<option value="number_asc">Application number (asc)</option>' +
                    '</select></div>' +
                    '</div>' +
                    '<div class="search-row">' +
                    '<div class="search-field"><label for="search-date-from">Decisions from</label>' +
                    '<input type="date" id="search-date-from" name="date_from"></div>' +
                    '<div class="search-field"><label for="search-date-to">Decisions to</label>' +
                    '<input type="date" id="search-date-to" name="date_to"></div>' +
                    '</div>' +
                    '<div class="search-actions">' +
                    '<button class="btn" type="submit" id="search-submit">Search</button>' +
                    '<button class="btn secondary" type="reset" id="search-reset">Reset filters</button>' +
                    '</div>' +
                    '<div class="note" id="search-status" aria-live="polite"></div>' +
                    '</form>' +
                    '<div id="search-results" class="search-results"></div>' +
                    '</div></details>';
            }

            function wireSearchForm() {
                var form = document.getElementById('search-form');
                if (!form) return;
                form.addEventListener('reset', function() {
                    setTimeout(function() {
                        var results = document.getElementById('search-results');
                        var status = document.getElementById('search-status');
                        if (results) results.innerHTML = '';
                        if (status) status.textContent = '';
                    }, 0);
                });
                form.addEventListener('submit', async function(e) {
                    e.preventDefault();
                    var btn = document.getElementById('search-submit');
                    var status = document.getElementById('search-status');
                    var resultsDiv = document.getElementById('search-results');
                    btn.disabled = true;
                    status.textContent = 'Searching\u2026';
                    status.style.color = 'var(--ink)';
                    var fd = new FormData(form);
                    var body = {};
                    for (var pair of fd) { if (pair[1]) body[pair[0]] = pair[1]; }
                    try {
                        var res = await fetch('/api/search', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body)
                        });
                        var data = await res.json();
                        if (res.ok && data.success) {
                            renderSearchResults(data, resultsDiv);
                            status.textContent = data.results.length + ' result' + (data.results.length === 1 ? '' : 's') + ' found.';
                            status.style.color = 'var(--green)';
                        } else {
                            status.textContent = data.error || 'Search failed.';
                            status.style.color = 'var(--red)';
                        }
                    } catch (err) {
                        status.textContent = 'Network error. Please try again.';
                        status.style.color = 'var(--red)';
                    } finally {
                        btn.disabled = false;
                    }
                });
            }

            function searchResultSourceHTML(r, officeMeta) {
                officeMeta = officeMeta || {};
                var source = r.source_kind || r.source || 'unverified';
                var isTracker = source === 'tracker' || r.source === 'tracker';
                var label = r.source_label || (isTracker ? 'Tracker observation' :
                    source === 'official' ? 'Official report' : 'Unverified report');
                var url = r.source_url || officeMeta.source_url || OFFICE_SOURCE_URLS[r.embassy] || '';
                var file = isTracker ? '' : (r.source_file || officeMeta.source_file || '');
                var link = '';
                if (file) {
                    link = '<a href="' + escapeHtml(file) + '" target="_blank" rel="noopener noreferrer">Open report</a>';
                } else if (url) {
                    link = '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' +
                        (isTracker ? 'Office page' : 'Open report') + '</a>';
                }
                var officialDate = r.official_report_date || (isTracker ? r.report_date : '');
                var note = '';
                if (isTracker) {
                    var observed = r.observed_date || r.date || '';
                    note = (observed ? 'Observed ' + humanDate(observed) + ' · ' : '') +
                        'not in the ' + (officialDate ? humanDate(officialDate) + ' ' : 'latest ') + 'official file';
                } else if (r.source === 'unverified') {
                    note = 'Not an official file';
                }
                return '<span class="search-source-label" data-source="' + escapeHtml(source) + '">' +
                    escapeHtml(label) + '</span>' +
                    (link ? ' ' + link : '') +
                    (note ? '<span class="search-source-note">' + escapeHtml(note) + '</span>' : '');
            }

            function searchResultCheckHTML(r, officeMeta) {
                officeMeta = officeMeta || {};
                var last = r.last_success_at || officeMeta.last_success_at || '';
                var checkedHTML = last
                    ? timeNode(last, 'full')
                    : r.last_success_label ? escapeHtml(r.last_success_label) : 'Not recorded';
                var stale = r.stale === true || officeMeta.stale === true;
                var attention = r.office_attention === true || officeMeta.attention === true;
                var status = r.freshness_status || r.office_status || officeMeta.status || '';
                var state = stale ? 'Stale' : status === 'error' ? 'Latest check failed' :
                    attention ? 'Needs attention' : '';
                if (!state) {
                    return '<span class="search-check" data-office-stale="false">Checked ' + checkedHTML + '</span>';
                }
                return '<span class="search-check is-warning" data-office-stale="true">' +
                    '<span class="status-pill is-warn">' + escapeHtml(state) + '</span><br>' +
                    '<span class="search-source-note">Last office file check ' + checkedHTML + '</span></span>';
            }

            var searchRenderSeq = 0;
            var SEARCH_RENDER_BATCH = 20;
            var SEARCH_OFFICE_NAMES = {
                'new-delhi': 'New Delhi',
                'beijing': 'Beijing',
                'dublin': 'Dublin',
                'abu-dhabi': 'Abu Dhabi',
                'abuja': 'Abuja',
                'ankara': 'Ankara'
            };

            function searchResultRowHTML(r, offices) {
                var pillClass = r.decision === 'Approved' ? 'green' : r.decision === 'Refused' ? 'red' : 'amber';
                var office = SEARCH_OFFICE_NAMES[r.embassy] || r.embassy || '';
                var officeMeta = offices[r.embassy] || {};
                var isTracker = r.source === 'tracker';
                var reportDate = isTracker ? '' : (r.report_date || '');
                return '<tr data-source="' + escapeHtml(r.source || '') + '">' +
                    '<td class="mono"><time datetime="' + escapeHtml(r.date || '') + '">' + escapeHtml(humanDate(r.date)) + '</time></td>' +
                    '<td class="mono">' + escapeHtml(r.number || r.irl || '') + '</td>' +
                    '<td><span class="pill ' + pillClass + '">' + escapeHtml(r.decision || '') + '</span></td>' +
                    '<td>' + escapeHtml(office) + '</td>' +
                    '<td class="mono">' + (reportDate
                        ? '<time datetime="' + escapeHtml(reportDate) + '">' + escapeHtml(humanDate(reportDate)) + '</time>'
                        : '—') + '</td>' +
                    '<td>' + searchResultSourceHTML(r, officeMeta) + '</td>' +
                    '<td>' + searchResultCheckHTML(r, officeMeta) + '</td>' +
                    '</tr>';
            }

            function renderSearchResults(data, container) {
                // Any batch from the previous render must stop appending into
                // this container. A new search or Load more wins immediately.
                var renderSeq = ++searchRenderSeq;
                container.innerHTML = '';
                container.removeAttribute('aria-busy');
                if (!data.results || !data.results.length) {
                    trackConversion('search_no_result', 'search_tab');
                    container.innerHTML = '<p class="note2">No results found.</p>' +
                        '<p class="note2">Try the application number from your receipt, search all six offices, or read <a href="/missing-decision">what a missing number means</a>.</p>';
                    return;
                }
                var offices = data.offices || {};
                // The same overdue sentence the landing line and the result
                // card use, so the header cannot disagree with them.
                var overdue = Object.keys(offices).map(function(slug) {
                    var meta = offices[slug] || {};
                    var sentence = reportOverdueText(meta.freshness, slug);
                    if (sentence) return sentence;
                    if (meta.stale === true || meta.attention === true || meta.status === 'error') {
                        var when = meta.report_date ? humanDate(meta.report_date) : '';
                        return escapeHtml((meta.name || slug) + ' report flagged as overdue' +
                            (when ? ' (latest file ' + when + ')' : ''));
                    }
                    return '';
                }).filter(Boolean);
                var html = '<div class="search-results-header">' +
                    '<strong>' + data.results.length + '</strong> of <strong>' + data.pagination.total + '</strong> results' +
                    (overdue.length
                        ? '<span class="search-stale-note">' + overdue.join(' · ') +
                            '. Decisions after that file may be missing.</span>'
                        : '') +
                    '</div>';
                html += safetyNoticeHTML();
                html += '<div class="search-results-table"><table class="results-table">' +
                    '<caption>Decisions matching the search across six offices.</caption><thead>' +
                    '<tr><th scope="col">Decision date</th><th scope="col">Application number</th><th scope="col">Decision</th>' +
                    '<th scope="col">Office</th><th scope="col">Report date</th><th scope="col">Source</th><th scope="col">Office check</th></tr></thead>' +
                    '<tbody></tbody>';
                html += '</table></div>' +
                    '<p class="note2 search-report-note">Report date is the date of the official file that published an official row. Tracker observations show no report date and are labelled separately. The source link opens the office page or the official report file; Office check shows the last successful office check, or a stale/error state.</p>';
                if (data.pagination.has_more) {
                    html += '<div class="search-pagination"><button type="button" class="btn" id="search-load-more">Load more</button></div>';
                }
                container.innerHTML = html;

                // One innerHTML with 100 rows is a long task on a throttled
                // phone. Paint a short first batch, then append the rest across
                // frames so a tap or keystroke can be handled in between.
                var tbody = container.querySelector('.search-results-table tbody');
                if (tbody) {
                    var index = 0;
                    container.setAttribute('aria-busy', 'true');
                    var appendBatch = function() {
                        if (renderSeq !== searchRenderSeq || !tbody.isConnected) return;
                        var end = Math.min(index + SEARCH_RENDER_BATCH, data.results.length);
                        var rows = '';
                        for (; index < end; index++) rows += searchResultRowHTML(data.results[index], offices);
                        tbody.insertAdjacentHTML('beforeend', rows);
                        if (index < data.results.length) {
                            if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(appendBatch);
                            else setTimeout(appendBatch, 0);
                        } else {
                            container.removeAttribute('aria-busy');
                        }
                    };
                    appendBatch();
                }

                var loadMore = document.getElementById('search-load-more');
                if (loadMore) {
                    loadMore.addEventListener('click', function() {
                        var form = document.getElementById('search-form');
                        var status = document.getElementById('search-status');
                        if (!form) return;
                        var fd = new FormData(form);
                        var body = {};
                        for (var pair of fd) { if (pair[1]) body[pair[0]] = pair[1]; }
                        body.offset = data.pagination.offset + data.pagination.limit;
                        loadMore.disabled = true;
                        if (status) {
                            status.textContent = 'Loading more results\u2026';
                            status.style.color = 'var(--ink)';
                        }
                        fetch('/api/search', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body)
                        }).then(function(r) {
                            if (!r.ok) throw new Error('Search failed');
                            return r.json();
                        }).then(function(newData) {
                            if (!newData.success || !newData.pagination || !Array.isArray(newData.results)) {
                                throw new Error((newData && newData.error) || 'Search failed');
                            }
                            data.pagination = newData.pagination;
                            data.results = data.results.concat(newData.results);
                            renderSearchResults(data, container);
                            var nextStatus = document.getElementById('search-status');
                            if (nextStatus) {
                                nextStatus.textContent = data.results.length + ' of ' + data.pagination.total + ' results shown.';
                                nextStatus.style.color = 'var(--green)';
                            }
                        }).catch(function() {
                            if (status) {
                                status.textContent = 'Could not load more results. Please try again.';
                                status.style.color = 'var(--red)';
                            }
                            loadMore.disabled = false;
                        });
                    });
                }
            }

            // ====== HOME TAB ======
            // The lookup at the top is deliberately separate from the New Delhi
            // analytics below it. It can query every office archive without
            // changing `cache`, which the rest of the dashboard still treats as
            // the New Delhi history.
            function homeLookupHTML() {
                var status = homeSearchTerm.trim()
                    ? 'Searching published decisions\u2026'
                    : 'Enter a number. All six offices are searched by default.';
                // A deep link with ?q= runs a lookup during the first paint. If
                // the results panel only reserved height when the answer landed,
                // it pushed everything below it (field CLS 0.129). Reserve the
                // panel in the same innerHTML assignment that creates it.
                var resultsOpen = homeSearchTerm.trim().length >= 4;
                return '<section class="home-lookup" aria-labelledby="home-lookup-title">' +
                    '<div class="home-lookup-head">' +
                    '<div>' +
                    '<h2 id="home-lookup-title">Find your application</h2></div>' +
                    '</div>' +
                    '<nav class="home-task-strip" aria-label="Start here">' +
                    '<span class="home-task-strip-label">Start here</span>' +
                    '<a href="/irish-visa-decisions-today">Today’s decisions</a>' +
                    '<a href="/new-delhi-visa-decisions">New Delhi decisions</a>' +
                    '<a href="/help#check-status">Check application status</a>' +
                    '<a href="/reports">Official reports</a>' +
                    '<a href="/help">Help</a>' +
                    '</nav>' +
                    '<p class="home-lookup-copy" id="home-lookup-copy">Search all six offices at once. Use the 8-digit application number on your receipt; an IRL prefix, spaces and dashes are optional. Example: <strong>12345678</strong> (example number, not a published application).</p>' +
                    '<form class="home-lookup-form" id="home-lookup-form" role="search" novalidate>' +
                    '<div class="home-lookup-field home-lookup-number">' +
                    '<div class="home-lookup-field-head">' +
                    '<label for="home-search">Application number</label>' +
                    // The count belongs beside the field: the answer used to
                    // appear only in the status line below the help block.
                    '<p class="home-lookup-count" id="home-search-count" role="status" aria-live="polite"></p>' +
                    '</div>' +
                    '<div class="searchbar">' + searchIcon() +
                    '<input type="text" id="home-search" name="q" inputmode="numeric" autocomplete="off" maxlength="15" aria-describedby="home-lookup-copy home-search-format home-number-help" aria-label="Search by application number" placeholder="8-digit application number" value="' +
                    escapeHtml(homeSearchTerm) + '"></div></div>' +
                    '<button class="btn secondary home-paste" type="button" id="home-paste" aria-label="Paste an application number from the clipboard">Paste</button>' +
                    '<button class="btn home-lookup-submit" type="submit" id="home-lookup-submit">Search all offices</button>' +
                    '</form>' +
                    '<p class="search-format-status" id="home-search-format" data-home-search-format data-format-state="idle" role="status" aria-live="polite"></p>' +
                    '<details class="search-options" id="home-search-options">' +
                    '<summary>Search options — choose a visa office</summary>' +
                    '<label class="search-options-label" for="home-office">Visa office</label>' +
                    '<select id="home-office" name="office" aria-label="Visa office to search">' + officeOptionsHTML(homeSearchOffice) + '</select>' +
                    '<p>All six offices are searched by default. Selecting one narrows the same published-file search.</p>' +
                    '</details>' +
                    '<nav class="home-office-strip" aria-label="Browse visa decisions by office">' +
                    '<span class="home-office-strip-label">Browse by office</span>' +
                    ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'].map(function(slug) {
                        return '<a href="/' + escapeHtml(slug) + '-visa-decisions">' +
                            escapeHtml(WATCH_OFFICE_NAMES[slug]) + ' visa decisions</a>';
                    }).join('') +
                    '</nav>' +
                    '<p class="home-lookup-coverage" data-lookup-coverage-line><strong>Coverage:</strong> New Delhi: daily decisions &middot; Beijing and Dublin: latest snapshot &middot; Abu Dhabi, Abuja and Ankara: dated reports.</p>' +
                    '<div class="home-lookup-tools">' +
                    '<div id="recent-searches">' + recentSearchesHTML() + '</div>' +
                    '<button type="button" class="export-btn tu-btn" id="home-search-clear" title="Clear the search and show every result" hidden>Clear search</button>' +
                    '</div>' +
                    '<div class="home-lookup-help">' +
                    '<details id="home-number-help"><summary>Where do I find my application number?</summary>' +
                    '<p>Use the application number on your receipt, acknowledgement or decision email. It is usually <strong>8 digits</strong> (6&ndash;12 digits is accepted), and an <strong>IRL</strong> prefix, spaces or dashes are optional. Do not use a VFS reference number or your passport number.</p>' +
                    '<p><a href="/help#find-number">More help with numbers and missing results</a></p>' +
                    '</details>' +
                    '<a class="home-lookup-help-link" href="/help">Help &amp; FAQ</a>' +
                    '</div>' +
                    '<div class="home-lookup-status note2" id="home-lookup-status" role="status" aria-live="polite">' + status + '</div>' +
                    '<div id="home-lookup-results"' + (resultsOpen ? ' class="is-active"' : '') + '></div>' +
                    '</section>';
            }

            function loadOfficeLookupMeta() {
                if (officeLookupMeta) return Promise.resolve(officeLookupMeta);
                if (officeLookupMetaPromise) return officeLookupMetaPromise;
                officeLookupMetaPromise = Promise.all([
                    fetch(DATA_MANIFEST_URL, { cache: 'no-store' }).then(function(res) {
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        return res.json();
                    }),
                    fetch(FRESHNESS_URL, { cache: 'no-store' }).then(function(res) {
                        return res.ok ? res.json() : null;
                    }).catch(function() { return null; })
                ])
                    .then(function(payloads) {
                        var payload = payloads[0];
                        var freshPayload = payloads[1];
                        var freshBySlug = Object.create(null);
                        var now = new Date();
                        ((freshPayload && freshPayload.offices) || []).forEach(function(office) {
                            if (!office || !office.slug) return;
                            freshBySlug[office.slug] = window.IVFreshness && window.IVFreshness.compute
                                ? window.IVFreshness.compute(office, now)
                                : office;
                        });
                        var map = Object.create(null);
                        ((payload && payload.offices) || []).forEach(function(office) {
                            if (!office || !office.slug) return;
                            office.freshness = freshBySlug[office.slug] || null;
                            map[office.slug] = office;
                        });
                        if (!Object.keys(map).length) throw new Error('no offices in manifest');
                        officeLookupMeta = map;
                        // A missing, partial or non-matching freshness payload is
                        // not "all current": every one of the six offices must
                        // have a computed status before the banner can say so.
                        officeLookupMetaFailed = !(freshPayload && Array.isArray(freshPayload.offices) && freshPayload.offices.length) ||
                            WATCH_OFFICES.some(function(slug) { return !map[slug] || !map[slug].freshness; });
                        return map;
                    })
                    .catch(function(error) {
                        console.warn('Office lookup metadata failed:', error);
                        officeLookupMetaFailed = true;
                        return Object.create(null);
                    })
                    .finally(function() {
                        officeLookupMetaPromise = null;
                    });
                return officeLookupMetaPromise;
            }

            function isFallbackRows(payload) {
                if (Array.isArray(payload.rows)) return true;
                return Boolean(payload.rows && typeof payload.rows === 'object');
            }

            // The fallback file stores one columnar series per office: ascending
            // number deltas, an index into the shared date table, and a 0/1
            // outcome. This restores the [office, number, date, decision] rows
            // the lookup already works with.
            function decodeFallbackRows(payload) {
                if (Array.isArray(payload.rows)) return payload.rows;
                // Decode once per page load; the lookup runs on every keystroke.
                if (payload._decodedRows) return payload._decodedRows;
                var dates = Array.isArray(payload.dates) ? payload.dates : [];
                var rows = [];
                Object.keys(payload.rows || {}).forEach(function(slug) {
                    var series = payload.rows[slug] || {};
                    var numbers = series.number_deltas || [];
                    var dateIndex = series.date_index || [];
                    var approved = series.approved || [];
                    var running = 0;
                    for (var i = 0; i < numbers.length; i += 1) {
                        running += Number(numbers[i]) || 0;
                        rows.push([
                            slug,
                            String(running),
                            dates[dateIndex[i]] || '',
                            approved[i] ? 'Approved' : 'Refused'
                        ]);
                    }
                });
                payload._decodedRows = rows;
                return rows;
            }

            function loadOfflineSearchIndex() {
                if (offlineSearchIndex) return Promise.resolve(offlineSearchIndex);
                if (offlineSearchIndexPromise) return offlineSearchIndexPromise;
                offlineSearchIndexPromise = fetch(OFFLINE_INDEX_URL, { cache: 'no-store' })
                    .then(function(res) {
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        return res.json();
                    })
                    .then(function(payload) {
                        if (!payload || !payload.offices || !isFallbackRows(payload)) {
                            throw new Error('invalid fallback index');
                        }
                        offlineSearchIndex = payload;
                        return payload;
                    })
                    .catch(function(error) {
                        console.warn('Fallback search index failed:', error);
                        offlineSearchIndexPromise = null;
                        throw error;
                    });
                return offlineSearchIndexPromise;
            }

            function prepareLookupRow(row) {
                var office = row.embassy || 'new-delhi';
                var number = normalizeIRL(row.irl || row.number) || String(row.irl || row.number || '');
                var status = classify(row.decision);
                return Object.assign({}, row, {
                    irl: row.number || row.irl || '',
                    number: number,
                    embassy: office,
                    _status: status,
                    _pillClass: status === 'accepted' ? 'green' : status === 'rejected' ? 'red' : 'amber',
                    _placeholder: false
                });
            }

            // Scan the local fallback index in slices. It holds every published
            // row (tens of thousands), and one synchronous pass was a long task
            // that blocked the keystroke that asked for it. scheduler.yield()
            // hands control back between slices and keeps the work ahead of new
            // input; the timeout is the fallback for browsers without it.
            function yieldToMain() {
                if (typeof scheduler !== 'undefined' && scheduler && typeof scheduler.yield === 'function') {
                    return scheduler.yield();
                }
                return new Promise(function(resolve) { setTimeout(resolve, 0); });
            }

            async function offlineLookup(term, office) {
                var query = normalizeIRL(term);
                var raw = String(term || '').trim().toLowerCase();
                var index = await loadOfflineSearchIndex();
                var rows = decodeFallbackRows(index);
                var matches = [];
                var CHUNK = 4000;
                for (var start = 0; start < rows.length; start += CHUNK) {
                    var end = Math.min(start + CHUNK, rows.length);
                    for (var i = start; i < end; i += 1) {
                        var row = rows[i];
                        if (!Array.isArray(row) || row.length < 4) continue;
                        var slug = String(row[0] || '');
                        if (office !== 'all' && slug !== office) continue;
                        var number = normalizeIRL(row[1]);
                        if (!number) continue;
                        var score;
                        if (query) {
                            if (number === query) score = 0;
                            else if (number.indexOf(query) === 0) score = 1;
                            else if (number.indexOf(query) !== -1) score = 2;
                            else continue;
                        } else {
                            if (String(row[3] || '').toLowerCase().indexOf(raw) === -1) continue;
                            score = 3;
                        }
                        matches.push({
                            score: score,
                            row: prepareLookupRow({
                                date: row[2],
                                number: number,
                                decision: row[3],
                                embassy: slug,
                                source: (index.offices[slug] && index.offices[slug].status === 'official') ? 'official' : 'unverified',
                                report_date: index.offices[slug] && index.offices[slug].report_date
                            })
                        });
                    }
                    if (end < rows.length) await yieldToMain();
                }
                matches.sort(function(a, b) {
                    if (a.score !== b.score) return a.score - b.score;
                    return String(b.row.date || '').localeCompare(String(a.row.date || ''));
                });
                return {
                    results: matches.slice(0, 100).map(function(item) { return item.row; }),
                    total: matches.length,
                    metas: index.offices || {},
                    generated_at: index.generated_at || ''
                };
            }

            function lookupFallbackNoteHTML(fallback) {
                if (!fallback) return '';
                var generated = fallback.generated_at ? lookupFormatDate(fallback.generated_at) : '';
                return '<div class="home-lookup-fallback" role="note"><strong>Live search is unavailable.</strong> ' +
                    'Showing the tracker\u2019s local fallback index' +
                    (generated ? ' generated ' + escapeHtml(generated) : '') +
                    '. The decision cards below are still from the published office reports.</div>';
            }

            function lookupFormatDate(value) {
                var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
                if (!match) return '';
                var date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
                if (isNaN(date.getTime())) return '';
                return date.toLocaleDateString(displayLocale(), {
                    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
                });
            }

            function lookupFormatChecked(value) {
                if (!value) return 'Not recorded';
                if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
                    var day = lookupFormatDate(value);
                    return day ? escapeHtml(day) + ' (date only)' : 'Not recorded';
                }
                return timeNode(value, 'full');
            }

            function lookupOfficeMeta(office, metas) {
                var item = (metas && metas[office]) || {};
                var rawFreshness = item.freshness ||
                    (officeLookupMeta && officeLookupMeta[office] && officeLookupMeta[office].freshness) || null;
                var freshness = rawFreshness && window.IVFreshness && window.IVFreshness.compute
                    ? window.IVFreshness.compute(rawFreshness, new Date())
                    : rawFreshness;
                var sourceUrl = item.source_url;
                if (!/^https?:\/\//i.test(String(sourceUrl || ''))) {
                    sourceUrl = OFFICE_SOURCE_URLS[office] || '';
                }
                if (!/^https?:\/\//i.test(String(sourceUrl || ''))) sourceUrl = '';
                var sourceFile = item.source_file;
                if (!/^https?:\/\//i.test(String(sourceFile || ''))) sourceFile = '';
                return {
                    source_url: sourceUrl,
                    source_file: sourceFile,
                    source_name: item.source_name || '',
                    report_date: item.report_date || '',
                    decisions: item.decisions || '',
                    fetched_at: item.fetched_at || '',
                    as_of: item.as_of || '',
                    status: item.status || '',
                    note: item.note || '',
                    freshness: freshness
                };
            }

            function officeSearchImpact(office, meta) {
                var fresh = meta && meta.freshness;
                var name = officeName(office);
                if (!fresh) return '';
                var report = lookupFormatDate(fresh.report_date || (meta && meta.report_date));
                var missing = ' A decision published after that may not appear in a search yet.';
                if (fresh.status === 'error') {
                    return 'The ' + name + ' source was unavailable at the last check.' +
                        (report ? ' The latest official report is ' + report + '.' : '') + missing;
                }
                if (fresh.overdue) {
                    var due = lookupFormatDate(fresh.due_at);
                    return 'The ' + name + ' report is overdue' +
                        (due ? ' (expected since ' + due + ')' : '') + '.' +
                        (report ? ' The latest official report is ' + report + '.' : '') + missing;
                }
                if (fresh.stale) {
                    return 'The latest ' + name + ' report is ' + (fresh.age_label || 'older than expected') + '.' +
                        (report ? ' It is dated ' + report + '.' : '') + missing;
                }
                if (fresh.attention) {
                    return 'The latest ' + name + ' report needs attention.' +
                        (report ? ' The latest official report is ' + report + '.' : '') + missing;
                }
                return '';
            }

            function lookupFreshnessHTML(meta, office) {
                var fresh = meta && meta.freshness;
                if (!fresh) return '';
                var impact = officeSearchImpact(office, meta);
                var details = [fresh.summary, fresh.observation_note, fresh.note].filter(Boolean).join(' ');
                return '<div class="lookup-result-freshness' + (impact ? ' is-warning' : '') + '"' +
                    (impact ? ' role="note"' : '') + '>' +
                    '<strong>Data freshness:</strong> ' +
                    // The page-level banner already leads with "newer decisions
                    // may be missing"; the card only adds this office's detail.
                    (impact ? escapeHtml(impact) + ' ' : '') +
                    ' <a href="/status">Data status</a>.' +
                    (details ? '<details class="lookup-result-freshness-details"><summary>Report details</summary>' +
                        '<p>' + escapeHtml(details) + '</p></details>' : '') +
                    '</div>';
            }

            function lookupWatchSaved(number, office) {
                return getWatchlist().some(function(item) {
                    return item.number === number && item.office === office;
                });
            }

            function noResultWatchButtonState(btn, number) {
                if (!btn) return;
                var office = noResultOffice();
                var saved = lookupWatchSaved(number, office);
                btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
                btn.textContent = saved ? 'Tracking' : 'Track this number';
                btn.classList.toggle('is-saved', saved);
            }

            function lookupWatchButtonHTML(number, office) {
                var saved = lookupWatchSaved(number, office);
                return '<button type="button" class="btn lookup-result-btn lookup-result-watch' +
                    (saved ? ' is-saved' : '') + '" data-lookup-watch data-lookup-number="' +
                    escapeHtml(number) + '" data-lookup-office="' + escapeHtml(office) +
                    '" aria-pressed="' + (saved ? 'true' : 'false') + '" aria-label="' +
                    (saved ? 'Tracking application ' + escapeHtml(number) + '. Remove from your watchlist'
                        : 'Save to watchlist: application ' + escapeHtml(number)) + '" title="' +
                    (saved ? 'Remove from your watchlist' : 'Save to your watchlist') + '">' +
                    (saved ? 'Tracking' : 'Save to watchlist') + '</button>';
            }

            function lookupOfficeCtaHTML(office, meta) {
                var name = officeName(office);
                var count = Number(meta && meta.decisions);
                var label = 'See the full ' + name + ' list' +
                    (count > 0 ? ' \u2014 ' + count.toLocaleString('en-IE') + ' decisions' : '');
                return '<p class="lookup-result-office-link"><a class="btn secondary" href="/' +
                    escapeHtml(office) + '-visa-decisions">' + escapeHtml(label) + '</a></p>';
            }

            function lookupNextStepsHTML(row) {
                var status = row._status || classify(row.decision);
                var steps;
                if (status === 'accepted') {
                    steps = [
                        '<strong>This application was approved in the published report.</strong> Wait for the visa office or VFS to tell you how to submit or collect your passport. Do not book travel until your passport is back with the visa.',
                        'When the visa arrives, check your name, passport number, visa dates and conditions. If anything is wrong, contact the visa office or VFS centre that handled your application.',
                        'Keep this report with your decision letter. This page is a copy of the published report, not your official decision letter.'
                    ];
                } else if (status === 'rejected') {
                    steps = [
                        '<strong>This application was refused in the published report.</strong> The report usually does not give the reason.',
                        'Read your refusal letter or decision email for the reason and any appeal or review deadline. If it has not arrived, contact the visa office or VFS centre that handled your application.',
                        'If you reapply, you will usually need a new application and fee. A new application is separate from this one.'
                    ];
                } else {
                    steps = [
                        '<strong>The published report records this decision as "' + escapeHtml(row.decision || 'not recognised') + '".</strong> Check your decision letter and the official report to confirm what it means for your application.',
                        'If the wording does not match your letter, contact the visa office or VFS centre that handled your application.',
                        'Save this application or set an alert if you want to check the report again.'
                    ];
                }
                var sourceUrl = OFFICE_SOURCE_URLS[row.embassy || 'new-delhi'];
                var links = '<p class="lookup-result-links">' +
                    (status === 'accepted' ? '<a href="/after-approval">What happens after approval</a>' :
                        status === 'rejected' ? '<a href="/after-refusal">Appeal or reapply after refusal</a>' :
                            '<a href="/after-approval">After approval</a>') +
                    ' \u00b7 <a href="/missing-decision">Missing or changed office</a>' +
                    ' \u00b7 <a href="/how-to-read-irish-visa-decision-list">How to read this list</a>' +
                    ' \u00b7 ' +
                    (sourceUrl ? '<a href="' + escapeHtml(sourceUrl) + '" target="_blank" rel="noopener noreferrer">Official office report</a>' : '') +
                    (sourceUrl ? ' \u00b7 ' : '') +
                    '<a href="https://www.irishimmigration.ie/" target="_blank" rel="noopener noreferrer">Immigration Service Delivery</a>' +
                    ' \u00b7 <a href="https://visa.vfsglobal.com/ind/en/irl" target="_blank" rel="noopener noreferrer">VFS Global</a></p>';
                return '<div class="lookup-result-next lookup-steps">' +
                    '<h4>What to do next</h4><ol>' +
                    steps.map(function(step) { return '<li>' + step + '</li>'; }).join('') +
                    '</ol>' + links +
                    '<p class="lookup-result-disclaimer">General information, not legal advice. Check your decision letter and the official source.</p></div>';
            }

            function lookupRowProvenance(row, meta) {
                var fresh = meta && meta.freshness;
                var source = row.source || 'unverified';
                var isTracker = source === 'tracker';
                var officialDate = row.official_report_date || (meta && meta.report_date) ||
                    (isTracker ? row.report_date : '');
                var lastSuccessAt = row.last_success_at || (fresh && fresh.last_success_at) ||
                    (meta && (meta.fetched_at || meta.as_of)) || '';
                var checked = lastSuccessAt
                    ? lookupFormatChecked(lastSuccessAt)
                    : row.last_success_label ? escapeHtml(row.last_success_label)
                        : fresh && fresh.last_success_label ? escapeHtml(fresh.last_success_label)
                            : 'Not recorded';
                var stale = row.stale === true || Boolean(fresh && fresh.stale);
                var status = row.office_status || (fresh && fresh.status) || (meta && meta.status) || '';
                var attention = row.office_attention === true || Boolean(fresh && fresh.attention) ||
                    status === 'error';
                return {
                    source: source,
                    isTracker: isTracker,
                    sourceLabel: row.source_label || (isTracker ? 'Tracker observation' :
                        source === 'official' ? 'Official report' : 'Unverified report'),
                    sourceURL: row.source_url || (meta && meta.source_url) || OFFICE_SOURCE_URLS[row.embassy] || '',
                    sourceFile: isTracker ? '' : (row.source_file || (meta && meta.source_file) || ''),
                    checksum: row.checksum || '',
                    sourceName: row.source_name || (meta && meta.source_name) || '',
                    officialDate: lookupFormatDate(officialDate),
                    reportDate: isTracker ? '' : lookupFormatDate(row.report_date || (meta && meta.report_date)),
                    lastSuccessAt: lastSuccessAt,
                    checked: checked,
                    stale: stale || attention,
                    state: status === 'error' ? 'Couldn\'t refresh' :
                        fresh && fresh.overdue ? 'Report overdue' :
                            stale ? 'Older report' : attention ? 'Check data status' : '',
                    status: status
                };
            }

            function lookupResultCardHTML(row, metas, alsoIn) {
                var office = row.embassy || 'new-delhi';
                var number = normalizeIRL(row.irl || row.number) || String(row.irl || row.number || '');
                var meta = lookupOfficeMeta(office, metas);
                var provenance = lookupRowProvenance(row, meta);
                var decision = row.decision || 'Decision not listed';
                var reportDate = provenance.reportDate;
                var decisionDate = lookupFormatDate(row.date);
                var checked = provenance.checked;
                var sourceName = provenance.sourceName || ('Published report for ' + officeName(office));
                var sourceURL = provenance.sourceURL;
                var source = sourceURL
                    ? '<a href="' + escapeHtml(sourceURL) + '" target="_blank" rel="noopener noreferrer">' +
                        escapeHtml(provenance.isTracker ? 'Office page' : sourceName) +
                        ' <span aria-hidden="true">\u2197</span></a>' +
                        '<span class="lookup-result-source-note">opens in a new tab</span>'
                    : '<span class="lookup-result-source-missing">' +
                        (provenance.isTracker ? 'The office page link is unavailable right now.' : 'Official source link is unavailable right now.') +
                        '</span>';
                var privacyId = 'lookup-share-privacy-' + String(number).replace(/[^A-Za-z0-9_-]/g, '') + '-' + office;
                var exactSource = provenance.sourceFile && provenance.sourceFile !== sourceURL
                    ? '<p class="lookup-result-source lookup-result-source-file">' +
                        '<span class="lookup-result-source-label">Report containing this row</span>' +
                        '<a href="' + escapeHtml(provenance.sourceFile) + '" target="_blank" rel="noopener noreferrer" data-lookup-source-file>' +
                        'Open the official report file <span aria-hidden="true">\u2197</span></a>' +
                        '<span class="lookup-result-source-note">PDF or ODS from the office</span></p>'
                    : '';
                var checkState = provenance.state
                    ? '<span class="status-pill is-warn">' + escapeHtml(provenance.state) + '</span> ' : '';
                // Keyboard order follows the DOM: the result heading is the
                // focus target, then the facts (office link, dates), then the
                // official source, then the actions. Nothing before the heading
                // or between the facts is tabbable, so Tab moves in that order.
                return '<article class="lookup-result-card" id="result-' + escapeHtml(number) + '" data-lookup-result data-source="' +
                    escapeHtml(provenance.source) + '" data-office="' + escapeHtml(office) +
                    '" data-keyboard-order="heading,facts,source,actions" data-lookup-number="' + escapeHtml(number) + '">' +
                    '<div class="lookup-result-head"><div>' +
                    '<p class="lookup-result-kicker">Published decision</p>' +
                    '<h3 class="lookup-result-title" tabindex="-1">Application <span class="mono">' + escapeHtml(number) + '</span></h3>' +
                    // The answer in one sentence, before the metadata table.
                    '<p class="lookup-result-verdict"><strong>' + escapeHtml(decision) + '</strong> \u2014 ' +
                    escapeHtml(officeName(office)) + (decisionDate ? ', ' + escapeHtml(decisionDate) : '') + '</p>' +
                    '</div><span class="pill ' + (row._pillClass || 'amber') + ' lookup-result-decision">' +
                    escapeHtml(decision) + '</span></div>' +
                    (provenance.isTracker
                        ? '<p class="lookup-result-verdict-note">This decision was recorded by the tracker after the latest official file' +
                            (provenance.officialDate ? ' (' + escapeHtml(provenance.officialDate) + ')' : '') +
                            ', so that file does not list it yet. It is not a refusal, an appeal or an error.</p>'
                        : '') +
                    ((alsoIn && alsoIn.length)
                        ? '<p class="lookup-result-also">Also listed in ' + alsoIn.map(function(other) {
                            return '<a href="/' + escapeHtml(other.embassy) + '-visa-decisions">' + escapeHtml(officeName(other.embassy)) + '</a>';
                        }).join(', ') + '. The latest row is shown; check the office named on your receipt.</p>'
                        : '') +
                    '<dl class="lookup-result-facts">' +
                    '<div class="lookup-result-fact"><dt>Office</dt><dd><a href="/' + escapeHtml(office) +
                    '-visa-decisions">' + escapeHtml(officeName(office)) + ' visa decisions</a></dd></div>' +
                    '<div class="lookup-result-fact"><dt>Coverage</dt><dd>' +
                    escapeHtml(lookupCoverageLabel(meta.freshness) || OFFICE_COVERAGE[office] || 'Published report') +
                    (meta.freshness && meta.freshness.search_from
                        ? ' \u00b7 searchable from ' + escapeHtml(lookupFormatDate(meta.freshness.search_from))
                        : '') +
                    (meta.freshness && meta.freshness.search_through &&
                        meta.freshness.search_through !== meta.freshness.search_from
                        ? ' through ' + escapeHtml(lookupFormatDate(meta.freshness.search_through))
                        : '') + '</dd></div>' +
                    '<div class="lookup-result-fact"><dt>Decision date</dt><dd>' +
                    (decisionDate ? '<time datetime="' + escapeHtml(row.date) + '">' + decisionDate + '</time>' : 'Not listed') + '</dd></div>' +
                    (provenance.isTracker
                        ? '<div class="lookup-result-fact"><dt>Source</dt><dd>' + escapeHtml(provenance.sourceLabel) + '</dd></div>'
                        : '<div class="lookup-result-fact"><dt>Report date</dt><dd>' +
                            (reportDate ? '<time datetime="' + escapeHtml(row.report_date || meta.report_date || '') + '">' + reportDate + '</time>' : 'Not listed') + '</dd></div>') +
                    '<div class="lookup-result-fact"><dt>Last office file check</dt><dd>' + checkState + checked + '</dd></div>' +
                    (provenance.checksum
                        ? '<div class="lookup-result-fact"><dt>Row checksum</dt><dd><code>' + escapeHtml(provenance.checksum) + '</code></dd></div>'
                        : '') +
                    lookupNextReportFactHTML(meta) +
                    '</dl>' +
                    '<p class="lookup-result-source"><span class="lookup-result-source-label">' +
                    (provenance.isTracker ? 'Tracker observation' : 'Official source') + '</span>' + source +
                    (provenance.isTracker && provenance.officialDate
                        ? '<span class="lookup-result-source-note">Not in the ' + escapeHtml(provenance.officialDate) + ' official file</span>'
                        : '') + '</p>' +
                    exactSource +
                    lookupFreshnessHTML(meta, office) +
                    lookupOfficeCtaHTML(office, meta) +
                    '<div class="lookup-result-actions">' +
                    lookupWatchButtonHTML(number, office) +
                    '<button type="button" class="btn secondary lookup-result-btn lookup-result-share" data-lookup-share="' +
                    escapeHtml(number) + '" data-lookup-share-office="' + escapeHtml(office) +
                    '" aria-label="Share result for application ' + escapeHtml(number) + '" aria-describedby="' + privacyId +
                    '">Share result</button>' +
                    '<button type="button" class="btn secondary lookup-result-btn" data-lookup-share-safe="1" aria-label="Share a summary without the application number">Share summary</button>' +
                    '<button type="button" class="btn secondary lookup-result-btn" data-lookup-copy="' + escapeHtml(number) + '" aria-label="Copy application number ' + escapeHtml(number) + '">Copy number</button>' +
                    // Six equally weighted buttons used to compete here, so the
                    // two that answer "what now?" were lost among them.
                    '<details class="lookup-result-more">' +
                    '<summary>More actions</summary>' +
                    '<div class="lookup-result-more-body">' +
                    '<button type="button" class="btn lookup-result-btn lookup-result-alert" data-lookup-alert="' +
                    escapeHtml(number) + '" data-lookup-alert-office="' + escapeHtml(office) +
                    '" aria-label="Set up Telegram alerts for application ' + escapeHtml(number) + ' — opens Telegram to link the bot">Telegram alerts</button>' +
                    '<button type="button" class="btn secondary lookup-result-btn" data-lookup-print aria-label="Print this result">Print this result</button>' +
                    '<button type="button" class="btn secondary lookup-result-btn lookup-result-another" data-lookup-another aria-label="Check another number: search a different application">Check another number</button>' +
                    '<div class="lookup-result-feedback" data-lookup-feedback-wrap>' +
                    '<span>Was this decision record useful?</span>' +
                    '<button type="button" class="export-btn tu-btn" data-lookup-feedback="yes">Yes</button>' +
                    '<button type="button" class="export-btn tu-btn" data-lookup-feedback="no">No</button>' +
                    '</div>' +
                    '</div></details>' +
                    '<p class="lookup-result-watch-note">Saving is browser-local and anonymous: the application number stays on this device.</p>' +
                    '<p class="lookup-result-privacy" id="' + privacyId + '">A copied link contains application number ' +
                    escapeHtml(number) + '. Share it only with people you trust.</p>' +
                    '</div>' + lookupNextStepsHTML(row) + '</article>';
            }

            // A user's next question after "not found" is whether the number is
            // too old for this search or too new to be published. Both windows
            // are derived in data/freshness.json, so show them here rather than
            // letting "not found" imply "not decided yet".
            // The landing line and the result card used to promise different
            // things about the same file: "next update 30 Nov" beside "due
            // since 27 Nov". One helper decides the sentence for both.
            function reportOverdueText(fresh, slug) {
                if (!fresh) return '';
                var due = fresh.due_at ? String(fresh.due_at).slice(0, 10) : '';
                // New Delhi publishes on weekdays, and the visitor's UTC date
                // can still be the previous day while the office has already
                // opened. Judge "overdue" in the office's own day.
                var today = slug === 'new-delhi' || !slug ? lookupNewDelhiToday() : '';
                if (!due || !today || !(due < today)) return '';
                var name = officeName(slug || fresh.slug || 'new-delhi');
                var next = fresh.next_due_at ? String(fresh.next_due_at).slice(0, 10) : '';
                var nextLabel = slug === 'new-delhi' || !slug
                    ? lookupFormatDate(lookupNextWeekday(today))
                    : (next ? lookupFormatDate(next) : '');
                return escapeHtml(name + ' report overdue since ' + lookupFormatDate(due)) +
                    (nextLabel ? '; next expected ' + escapeHtml(nextLabel) : '');
            }

            function freshnessWindowText(fresh, slug) {
                if (!fresh) return '';
                var overdue = reportOverdueText(fresh, slug);
                if (overdue) return overdue;
                var name = officeName(slug || fresh.slug || 'new-delhi');
                var next = fresh.next_due_at ? String(fresh.next_due_at).slice(0, 10) : '';
                var due = fresh.due_at ? String(fresh.due_at).slice(0, 10) : '';
                var expected = next || due;
                if (!expected && fresh.cadence_days) {
                    return escapeHtml('About every ' + Number(fresh.cadence_days) + ' days');
                }
                return expected
                    ? escapeHtml('Next ' + name + ' update: ' + lookupFormatDate(expected))
                    : '';
            }

            function lookupNextReportFactHTML(meta) {
                var fresh = meta && meta.freshness;
                if (!fresh) return '';
                var text = freshnessWindowText(fresh, fresh.slug);
                if (!text) return '';
                return '<div class="lookup-result-fact"><dt>Next report</dt><dd>' + text + '</dd></div>';
            }

            function lookupNewDelhiToday() {
                try {
                    return new Intl.DateTimeFormat('en-CA', {
                        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
                    }).format(new Date());
                } catch (error) {
                    return new Date().toISOString().slice(0, 10);
                }
            }

            function lookupNextWeekday(value) {
                var date = new Date(String(value) + 'T00:00:00Z');
                for (var i = 0; i < 8; i += 1) {
                    date.setUTCDate(date.getUTCDate() + 1);
                    var day = date.getUTCDay();
                    if (day !== 0 && day !== 6) break;
                }
                return date.toISOString().slice(0, 10);
            }

            // The coverage wording follows data/freshness.json instead of a
            // constant, so an office that starts keeping history stops being
            // described as "latest snapshot" the day that changes.
            var LOOKUP_SCOPE_LABELS = {
                'daily tracker': 'daily decisions',
                'dated reports': 'dated reports',
                'latest snapshot only': 'latest snapshot',
                'snapshot plus earlier files': 'snapshot + earlier files'
            };

            function lookupCoverageLabel(fresh) {
                return fresh && LOOKUP_SCOPE_LABELS[fresh.search_scope]
                    ? LOOKUP_SCOPE_LABELS[fresh.search_scope]
                    : '';
            }

            function lookupCoverageLineHTML(metas) {
                var labels = [];
                var grouped = Object.create(null);
                var starts = [];
                var ends = [];
                WATCH_OFFICES.forEach(function(office) {
                    var fresh = lookupOfficeMeta(office, metas).freshness;
                    var label = lookupCoverageLabel(fresh);
                    if (fresh && fresh.search_from) starts.push(String(fresh.search_from).slice(0, 10));
                    var through = fresh && (fresh.search_through || fresh.report_date);
                    if (through) ends.push(String(through).slice(0, 10));
                    if (!label) return;
                    if (!grouped[label]) {
                        grouped[label] = [];
                        labels.push(label);
                    }
                    grouped[label].push(officeName(office));
                });
                if (!labels.length) return '';
                starts.sort();
                ends.sort();
                var window = starts.length && ends.length
                    ? escapeHtml(lookupFormatDate(starts[0]) + ' \u2013 ' + lookupFormatDate(ends[ends.length - 1]))
                    : '';
                return '<strong>Search window:</strong>' + (window ? ' ' + window + '.' : '') +
                    ' ' + labels.map(function(label) {
                        var names = grouped[label];
                        var joined = names.length > 2
                            ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]
                            : names.join(' and ');
                        return escapeHtml(joined) + ': ' + escapeHtml(label);
                    }).join(' \u00b7 ') + '.';
            }

            function paintLookupCoverageLine(metas) {
                var el = document.querySelector('[data-lookup-coverage-line]');
                if (!el) return;
                var html = lookupCoverageLineHTML(metas || officeLookupMeta);
                if (html) el.innerHTML = html;
            }

            function lookupCoverageSummaryHTML(metas) {
                var items = WATCH_OFFICES.map(function(office) {
                    var fresh = lookupOfficeMeta(office, metas).freshness;
                    if (!fresh || !fresh.search_from) return '';
                    var from = lookupFormatDate(fresh.search_from);
                    var through = lookupFormatDate(fresh.search_through || fresh.report_date);
                    if (!from) return '';
                    var scope = fresh.search_scope ? ' (' + fresh.search_scope + ')' : '';
                    return '<li>' + escapeHtml(officeName(office)) + ': ' + escapeHtml(from) +
                        (through && through !== from ? ' \u2013 ' + escapeHtml(through) : '') +
                        escapeHtml(scope) + '</li>';
                }).filter(Boolean);
                if (!items.length) return '';
                return '<div class="home-lookup-coverage" role="note">' +
                    '<strong>What this search covers:</strong><ul>' + items.join('') + '</ul>' +
                    '<p>Older decisions are outside this window. <a href="/reports">Open the official report archive</a> ' +
                    'or the office page for the period you need.</p></div>';
            }

            function homeLookupReportDatesHTML(metas) {
                var rows = WATCH_OFFICES.map(function(office) {
                    var meta = lookupOfficeMeta(office, metas);
                    var date = lookupFormatDate(meta.report_date);
                    if (!date) return '';
                    var label = escapeHtml(officeName(office));
                    if (meta.source_url) {
                        label = '<a href="' + escapeHtml(meta.source_url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
                    }
                    var fresh = meta.freshness || {};
                    var from = lookupFormatDate(fresh.search_from);
                    var next = lookupFormatDate(fresh.next_due_at || fresh.due_at);
                    return '<li>' + label + ': ' + date +
                        (from ? ' \u00b7 searchable from ' + escapeHtml(from) : '') +
                        (next ? ' \u00b7 next expected ' + escapeHtml(next) : '') + '</li>';
                }).filter(Boolean);
                if (!rows.length) return '';
                return '<details class="home-lookup-report-dates"><summary>Latest report dates by office</summary>' +
                    '<ul>' + rows.join('') + '</ul></details>';
            }

            function lookupLastCheckedHTML(metas) {
                var latest = WATCH_OFFICES.map(function(office) {
                    var meta = lookupOfficeMeta(office, metas);
                    return meta && meta.freshness && (meta.freshness.last_success_at || meta.freshness.checked_at || '');
                }).filter(Boolean).sort().pop();
                if (!latest) return '';
                // lookupFormatChecked returns a <time> element, so it must not
                // be escaped again here: that printed the raw tag as text.
                return '<p class="small-note">Last office file check: ' +
                    lookupFormatChecked(latest) +
                    '. Report dates and next expected updates are listed below.</p>';
            }

            function homeLookupNoResultHTML(term, metas) {
                var scope = homeSearchOffice === 'all'
                    ? 'all six offices'
                    : officeName(homeSearchOffice);
                var number = normalizeIRL(term || homeSearchTerm);
                var selectedOffice = homeSearchOffice === 'all' ? '' : homeSearchOffice;
                // The search already covered all six offices, so tracking does
                // not need an office the visitor may not know. Default to all
                // six; the picker only narrows it when they do know it.
                var officePicker = '<div class="home-noresult-picker">' +
                    '<label class="home-noresult-label" for="home-noresult-office">Office on your receipt <span class="note2">(optional)</span></label>' +
                    '<select id="home-noresult-office" class="home-noresult-select" data-home-noresult-office>' +
                    '<option value="all"' + (selectedOffice ? '' : ' selected') + '>All six offices</option>' +
                    WATCH_OFFICES.map(function(office) {
                        return '<option value="' + office + '"' + (office === selectedOffice ? ' selected' : '') + '>' +
                            escapeHtml(WATCH_OFFICE_NAMES[office]) + '</option>';
                    }).join('') + '</select></div>';
                var notify = number.length >= 4 ?
                    '<div class="home-noresult-notify">' +
                    '<h4>Get notified if this number appears</h4>' +
                    '<p>Tracking checks all six offices unless you pick the office on your receipt. The number stays on this device; Telegram alerts need one office and require linking the bot.</p>' +
                    '<div class="home-noresult-controls">' + officePicker +
                    '<button type="button" class="btn lookup-result-btn" data-home-noresult-watch="' + escapeHtml(number) +
                    '" aria-pressed="false">Track this number</button>' +
                    '<button type="button" class="btn lookup-result-btn lookup-result-alert" data-home-noresult-alert="' +
                    escapeHtml(number) + '" aria-label="Set up Telegram alerts for application ' + escapeHtml(number) + ' — opens Telegram to link the bot">Telegram alerts</button>' +
                    '</div>' : '';
                return '<div class="home-lookup-empty">' +
                    '<h3>No matching decision in the reports we could check</h3>' +
                    '<p>We searched ' + escapeHtml(scope) + ' for <strong>' +
                        escapeHtml(term || homeSearchTerm.trim()) + '</strong> using the latest report windows listed below. This is not a refusal: the number is not in the reports we could check.</p>' +
                    '<p class="home-lookup-empty-tip">' + (homeSearchOffice === 'all'
                        ? 'Check the number against your receipt, or check that the application is under the office that handled it. We already searched all six offices.'
                        : 'Try another office in the selector above, or choose <strong>All six offices</strong>.') + '</p>' +
                    lookupLastCheckedHTML(metas) +
                    '<p class="small-note">The latest report dates, searchable windows and next expected updates are below. A delayed file can make a published decision look missing.</p>' +
                    lookupCoverageSummaryHTML(metas) +
                    notify +
                    '<details class="lookup-steps home-lookup-check-next"><summary><strong>Why is my number missing?</strong></summary><ol>' +
                    '<li>Use the application number on your receipt or decision email. Do not use a VFS reference or passport number; an <strong>IRL</strong> prefix, spaces and dashes are optional.</li>' +
                    '<li>' + (homeSearchOffice === 'all'
                        ? 'Check the visa office on your receipt. We already searched all six offices; a decision appears under the office that processed the application.'
                        : 'Check the visa office. Search <strong>all six offices</strong>; a decision appears under the office that processed the application.') + '</li>' +
                    '<li>Allow time for publication. Offices publish on different schedules, so a recent decision may not appear yet. The latest report dates are listed below.</li>' +
                    '<li>If the official report lists this number but this page does not, <a href="/contact#feedback">send a correction</a> with the number, office and report date.</li>' +
                    '</ol>' + homeLookupReportDatesHTML(metas) + '</details>' +
                    '<div class="home-lookup-empty-actions">' +
                    (homeSearchOffice !== 'all' ? '<button type="button" class="btn" data-home-office-all>Search all six offices</button>' : '') +
                    '<button type="button" class="btn" data-home-retry>Try this search again</button>' +
                    '<a class="home-lookup-link" href="/find-my-office">Find my office</a>' +
                    '<a class="home-lookup-link" href="/missing-decision">Why a number may be missing</a>' +
                    '<a class="home-lookup-link" href="/how-to-read-irish-visa-decision-list">How to read a decision list</a>' +
                    '<a class="home-lookup-link" href="/status">See data status</a>' +
                    '</div>' +
                    '<div class="lookup-result-feedback" data-lookup-feedback-wrap>' +
                    '<span>Was this no-result page useful?</span>' +
                    '<button type="button" class="export-btn tu-btn" data-lookup-feedback="yes">Yes</button>' +
                    '<button type="button" class="export-btn tu-btn" data-lookup-feedback="no">No</button>' +
                    '</div>' +
                    '<p class="home-lookup-empty-foot">Still stuck? <a href="/contact#feedback">Send a correction or ask a question</a>.</p>' +
                    '</div>';
            }

            function noResultOffice() {
                var select = document.getElementById('home-noresult-office');
                if (!select) return 'all';
                return select.value === 'all' || WATCH_OFFICES.indexOf(select.value) !== -1
                    ? select.value
                    : 'all';
            }

            function handleNoResultWatch(btn) {
                var number = normalizeIRL(btn.getAttribute('data-home-noresult-watch') || '');
                var status = noResultStatusEl();
                var office = noResultOffice();
                if (!number) return;
                var saved = lookupWatchSaved(number, office);
                if (saved) {
                    var removal = removeWatchItem(number, office);
                    if (!removal.saved) {
                        if (status) { status.textContent = 'Could not remove this application from this browser.'; status.classList.add('is-error'); }
                        return;
                    }
                    if (removal.item) disableWatchPush(removal.item);
                    btn.setAttribute('aria-pressed', 'false');
                    btn.textContent = 'Track this number';
                    btn.classList.remove('is-saved');
                    if (status) { status.textContent = 'Removed from your watchlist.'; status.classList.remove('is-error'); }
                    return;
                }
                var added = addWatchItem({ number: number, office: office });
                if (added === 'added' || added === 'duplicate') {
                    btn.setAttribute('aria-pressed', 'true');
                    btn.textContent = 'Tracking';
                    btn.classList.add('is-saved');
                    if (status) {
                        // All-office watches are local only: browser push and
                        // Telegram need one office slug server-side.
                        status.innerHTML = office === 'all'
                            ? '<p class="note2">Saved for all six offices. To enable browser or Telegram alerts, pick the office on your receipt above.</p>'
                            : watchNotifyChooserHTML(number, office);
                        status.classList.remove('is-error');
                    }
                    if (added === 'added') trackConversion('watchlist_added', 'lookup_empty');
                    trackConversion('alert_prompt_view', 'lookup_empty_' + abVariant(), office);
                } else if (status) {
                    status.textContent = added === 'limit'
                        ? 'Your watchlist is full (10 applications). Remove one before adding another.'
                        : 'Could not save to this browser. Check that storage is allowed and try again.';
                    status.classList.add('is-error');
                }
            }

            function handleNoResultAlert(btn) {
                var number = normalizeIRL(btn.getAttribute('data-home-noresult-alert') || '');
                var status = noResultStatusEl();
                var office = noResultOffice();
                if (!number) return;
                if (office === 'all') {
                    if (status) {
                        status.textContent = 'Alerts need the office on your receipt. Choose it above, then try again.';
                        status.classList.add('is-error');
                    }
                    return;
                }
                openAlertForResult(number, office, 'lookup_empty', btn);
            }

            function homeLookupErrorHTML() {
                return '<div class="home-lookup-empty">' +
                    '<h3>Search could not be completed</h3>' +
                    '<p>One or more office files could not be loaded. Check your connection and try again.</p>' +
                    '<div class="lookup-steps"><h4>What to check next</h4><ol>' +
                    '<li>Check your internet connection and try the search again.</li>' +
                    '<li>If it still fails, open <a href="/status">Data status</a> to see whether the office reports are available.</li>' +
                    '<li>If the official report lists your number, <a href="/contact#feedback">send a correction</a> with the number, office and report date.</li>' +
                    '</ol></div>' +
                    '<div class="home-lookup-empty-actions"><button type="button" class="btn" data-home-retry>Try again</button>' +
                    '<a class="home-lookup-link" href="/status">See data status</a></div></div>';
            }

            // One visible answer next to the field. The far status line keeps
            // the "searching" message only, so the count is not announced or
            // printed twice on the same screen.
            function paintLookupCount(text) {
                var el = document.getElementById('home-search-count');
                if (el && el.textContent !== text) el.textContent = text;
            }

            function paintHomeLookup(term, rows, total, metas, fallback) {
                var box = document.getElementById('home-lookup-results');
                var status = document.getElementById('home-lookup-status');
                if (!box) return;
                var fallbackNote = lookupFallbackNoteHTML(fallback);
                if (!rows.length) {
                    if (fallback) cancelNoResultTracking();
                    else scheduleNoResultTracking(term, 'home_' + homeSearchOffice, homeSearchOffice);
                    paintLookupCount('No match');
                    if (status) status.textContent = '';
                    box.innerHTML = fallbackNote + homeLookupNoResultHTML(term, metas);
                    trackAlertCtaView(term, 'lookup_empty', homeSearchOffice);
                    var noResultHeading = box.querySelector('.home-lookup-empty h3, .home-lookup-empty h2');
                    if (noResultHeading) {
                        noResultHeading.setAttribute('tabindex', '-1');
                        try { noResultHeading.focus({ preventScroll: true }); } catch (e) { noResultHeading.focus(); }
                    }
                    var noResultWatch = box.querySelector('[data-home-noresult-watch]');
                    if (noResultWatch) noResultWatchButtonState(noResultWatch, noResultWatch.getAttribute('data-home-noresult-watch'));
                    return;
                }
                cancelNoResultTracking();
                var matchedOffices = [...new Set(rows.map(function(row) { return row.embassy; }).filter(Boolean))];
                if (matchedOffices.length) trackConversion('search_match_office', 'match_' + matchedOffices.join('-'), matchedOffices[0]);
                paintLookupCount(total + (total === 1 ? ' match' : ' matches') +
                    (rows.length < total ? ' \u00b7 first ' + rows.length : ''));
                if (status) status.textContent = fallback ? 'Fallback index \u00b7 fewer records than the live search.' : '';
                var groupedResults = [];
                var groupedByNumber = {};
                rows.forEach(function(row) {
                    var groupKey = normalizeIRL(row.number) || String(row.number || '');
                    if (!groupedByNumber[groupKey]) {
                        groupedByNumber[groupKey] = { primary: row, also: [] };
                        groupedResults.push(groupedByNumber[groupKey]);
                    } else {
                        groupedByNumber[groupKey].also.push(row);
                    }
                });
                box.innerHTML = fallbackNote + safetyNoticeHTML() + '<div class="home-lookup-result-list">' +
                    groupedResults.map(function(group) { return lookupResultCardHTML(group.primary, metas, group.also); }).join('') + '</div>' +
                    pwaInstallPromptHTML('post_search') +
                    '<p class="home-lookup-foot">Decision and report dates come from the office\'s published report. Always confirm details with the official source and your decision letter.</p>';
                trackAlertCtaView(term, 'lookup_result', homeSearchOffice);
                var firstResultHeading = box.querySelector('.lookup-result-title');
                if (firstResultHeading) {
                    firstResultHeading.setAttribute('tabindex', '-1');
                    try { firstResultHeading.focus({ preventScroll: true }); } catch (e) { firstResultHeading.focus(); }
                }
            }

            function lookupSetWatchButton(btn, saved) {
                if (!btn) return;
                var number = btn.getAttribute('data-lookup-number') || '';
                btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
                btn.setAttribute('aria-label', saved
                    ? 'Tracking application ' + number + '. Remove from your watchlist'
                    : 'Save this application to your watchlist: ' + number);
                btn.title = saved ? 'Remove from your watchlist' : 'Save to your watchlist';
                btn.classList.toggle('is-saved', saved);
                btn.textContent = saved ? 'Tracking' : 'Save to watchlist';
            }

            function focusLookupInput() {
                homeSearchTerm = '';
                var input = document.getElementById('home-search');
                if (input) {
                    input.value = '';
                    paintSearchFormat(input, '[data-home-search-format]');
                    input.focus({ preventScroll: true });
                    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                var box = document.getElementById('home-lookup-results');
                if (box) {
                    box.classList.remove('is-active');
                    box.innerHTML = '';
                }
                var status = document.getElementById('home-lookup-status');
                if (status) status.textContent = 'Enter another application number. All six offices are searched by default.';
                paintLookupCount('');
                syncUrl('replace');
            }

            function promptPWAInstall(source) {
                trackConversion('pwa_install_click', source || 'post_search');
                var prompt = window._visaInstallPrompt;
                if (!prompt) return false;
                try { prompt.prompt(); } catch (error) { return false; }
                prompt.userChoice.then(function(result) {
                    if (result.outcome === 'accepted') console.log('PWA installed');
                    window._visaInstallPrompt = null;
                    document.querySelectorAll('[data-pwa-install-nudge]').forEach(function(nudge) { nudge.remove(); });
                }).catch(function() {});
                return true;
            }

            function iosSafariInstallAvailable() {
                var ua = navigator.userAgent || '';
                var ios = /iP(?:hone|ad|od)/.test(ua) ||
                    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
                var safari = /Safari\//.test(ua) && !/(?:CriOS|FxiOS|EdgiOS|OPiOS|mercury)/i.test(ua);
                var standalone = navigator.standalone === true ||
                    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
                return ios && safari && !standalone;
            }

            function pwaInstallPromptHTML(source) {
                if (window._visaInstallPrompt) {
                    return '<div class="pwa-install-nudge" data-pwa-install-nudge>' +
                        '<div><strong>Keep the tracker on this device.</strong>' +
                        '<span>Installation is optional, free and does not create an account.</span></div>' +
                        '<div class="pwa-install-actions">' +
                        '<button type="button" class="btn" data-pwa-install data-pwa-source="' +
                        escapeHtml(source || 'post_search') + '">Install tracker</button>' +
                        '<button type="button" class="export-btn tu-btn" data-pwa-dismiss>Not now</button>' +
                        '</div></div>';
                }
                // iOS Safari has no beforeinstallprompt event. Without this
                // branch the install nudge simply never existed for iPhones.
                if (!iosSafariInstallAvailable()) return '';
                return '<div class="pwa-install-nudge" data-pwa-install-nudge>' +
                    '<div><strong>Keep the tracker on this device.</strong>' +
                    '<span>In Safari, tap Share, then Add to Home Screen. It is free and needs no account.</span></div>' +
                    '<div class="pwa-install-actions">' +
                    '<button type="button" class="export-btn tu-btn" data-pwa-dismiss>Not now</button>' +
                    '</div></div>';
            }

            function shareLookupResult(btn) {
                var number = btn.getAttribute('data-lookup-share') || '';
                var office = btn.getAttribute('data-lookup-share-office') || '';
                var card = btn.closest('.lookup-result-card');
                var status = resultStatusEl(card);
                var url = new URL(location.href);
                url.search = '';
                var params = new URLSearchParams();
                params.set('tracker', 'visa');
                params.set('tab', 'search');
                params.set('q', number);
                if (office) params.set('office', office);
                url.hash = '';
                url.search = params.toString();
                var setStatus = function(text) {
                    if (!status) return;
                    status.textContent = text;
                    status.classList.remove('is-error');
                };
                var showCopied = function() {
                    setStatus('Link copied. It contains the application number, so share it only with people you trust.');
                };
                var copyPrompt = 'This link contains the application number. Share it only with people you trust. Copy it here:';
                var copyLink = function() {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(url.href).then(showCopied).catch(function() {
                            window.prompt(copyPrompt, url.href);
                        });
                    } else {
                        window.prompt(copyPrompt, url.href);
                    }
                };
                // Most of this audience shares through a messaging app, so hand
                // the link to the system share sheet first and copy only as a
                // fallback.
                var canShare = navigator.share && window.matchMedia &&
                    window.matchMedia('(pointer: coarse)').matches;
                if (canShare) {
                    navigator.share({
                        title: 'Visa decision for application ' + number,
                        text: 'Irish visa decision recorded for application ' + number + '.',
                        url: url.href
                    }).then(function() {
                        setStatus('Shared. The link contains the application number.');
                    }).catch(function(error) {
                        if (error && error.name === 'AbortError') return;
                        copyLink();
                    });
                    return;
                }
                copyLink();
            }

            // A share that is safe to post publicly: no application number and
            // no office in the URL, just the tracker entry point.
            function shareLookupSummary(btn) {
                var card = btn.closest ? btn.closest('.lookup-result-card') : null;
                var status = card ? resultStatusEl(card) : null;
                var url = new URL(location.origin + '/');
                url.search = '?tracker=visa&tab=search';
                url.hash = '';
                var text = 'Irish visa decisions are published by six offices. Check your application number on the Irish Visa Decision Tracker:';
                var setStatus = function(message) {
                    if (!status) return;
                    status.textContent = message;
                    status.classList.remove('is-error');
                };
                var shareText = text + ' ' + url.href;
                var copySummary = function() {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(shareText).then(function() {
                            setStatus('Summary copied. It contains no application number.');
                        }).catch(function() {
                            window.prompt('Copy this summary (no application number):', shareText);
                        });
                    } else {
                        window.prompt('Copy this summary (no application number):', shareText);
                    }
                };
                if (navigator.share && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
                    navigator.share({ title: 'Irish Visa Decision Tracker', text: text, url: url.href })
                        .then(function() { setStatus('Shared. The summary contains no application number.'); })
                        .catch(function(error) {
                            if (error && error.name === 'AbortError') return;
                            copySummary();
                        });
                    return;
                }
                copySummary();
            }

            // Copy the number on its own, with a visible confirmation. The
            // share link is a separate action because it contains the number.
            function copyLookupNumber(btn) {
                var number = btn.getAttribute('data-lookup-copy') || '';
                var card = btn.closest ? btn.closest('.lookup-result-card') : null;
                var status = card ? resultStatusEl(card) : null;
                var copied = function() {
                    if (!status) return;
                    status.textContent = 'Application number copied.';
                    status.classList.remove('is-error');
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(number).then(copied).catch(function() {
                        window.prompt('Copy the application number:', number);
                    });
                } else {
                    window.prompt('Copy the application number:', number);
                }
            }

            function handleLookupWatch(btn) {
                var number = btn.getAttribute('data-lookup-number') || '';
                var office = btn.getAttribute('data-lookup-office') || '';
                var card = btn.closest('.lookup-result-card');
                var status = resultStatusEl(card);
                var saved = btn.getAttribute('aria-pressed') === 'true';
                if (!number || WATCH_OFFICES.indexOf(office) === -1) return;

                if (!saved) {
                    var added = addWatchItem({ number: number, office: office });
                    if (added === 'added' || added === 'duplicate') {
                        lookupSetWatchButton(btn, true);
                        if (added === 'added') trackConversion('watchlist_added', 'lookup_result', office);
                        if (status) {
                            status.innerHTML = watchNotifyChooserHTML(number, office);
                            status.classList.remove('is-error');
                            trackConversion('alert_prompt_view', 'watch_notify_' + abVariant(), office);
                        }
                    } else if (status) {
                        status.textContent = added === 'limit'
                            ? 'Your watchlist is full (10 applications). Remove one before adding another.'
                            : 'Could not save to this browser. Check that storage is allowed and try again.';
                        status.classList.add('is-error');
                    }
                    return;
                }

                var removed = removeWatchItem(number, office);
                if (!removed.saved) {
                    if (status) {
                        status.textContent = 'Could not remove this application from this browser. Check that storage is allowed and try again.';
                        status.classList.add('is-error');
                    }
                    return;
                }
                if (removed.item && removed.item.push) disableWatchPush(removed.item);
                lookupSetWatchButton(btn, false);
                if (status) {
                    status.textContent = 'Removed from your watchlist.';
                    status.classList.remove('is-error');
                }
            }

            function runHomeLookup() {
                var box = document.getElementById('home-lookup-results');
                var status = document.getElementById('home-lookup-status');
                if (!box) return;
                var raw = homeSearchTerm.trim();
                cancelNoResultTracking();
                if (raw) trackSearchStarted('home_' + homeSearchOffice, homeSearchOffice);
                var term = normalizeIRL(raw);
                if (!raw) {
                    homeLookupSeq += 1;
                    if (status) status.textContent = 'Enter a number. All six offices are searched by default.';
                    box.classList.remove('is-active');
                    box.innerHTML = '';
                    paintLookupCount('');
                    return;
                }
                if (!term) {
                    homeLookupSeq += 1;
                    box.classList.remove('is-active');
                    if (status) status.textContent = 'Enter the digits from the application number.';
                    paintLookupCount('');
                    box.innerHTML = '<div class="home-lookup-empty home-lookup-empty-small"><h3>Start with your application number</h3>' +
                        '<p>Enter the number on your receipt or decision email. Do not use a VFS reference or passport number. An <strong>IRL</strong> prefix, spaces and dashes are optional.</p></div>';
                    return;
                }
                // Count the digits the visitor typed, not the normalized value:
                // "00000000" normalizes to one zero, but it is still a complete
                // search that should reach the no-result state.
                if (raw.replace(/\D/g, '').length < 4) {
                    homeLookupSeq += 1;
                    box.classList.remove('is-active');
                    if (status) status.textContent = 'Keep typing \u2014 enter at least 4 digits to search.';
                    box.innerHTML = '<div class="home-lookup-empty home-lookup-empty-small"><h3>Add a few more digits</h3>' +
                        '<p>Search needs at least 4 digits. Check the application number on your receipt or decision email; an <strong>IRL</strong> prefix, spaces and dashes are optional.</p></div>';
                    return;
                }
                var seq = ++homeLookupSeq;
                var scope = homeSearchOffice === 'all' ? 'all six offices' : officeName(homeSearchOffice);
                var progressScope = homeSearchOffice === 'all'
                    ? 'New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin'
                    : officeName(homeSearchOffice);
                if (status) status.textContent = 'Checking ' + progressScope + '\u2026';
                paintLookupCount('');
                // Reserve the results panel before the answer lands; see the
                // is-active rule in index.css (field CLS charged this lookup).
                box.classList.add('is-active');
                box.innerHTML = '<div class="home-lookup-loading" role="status">' + searchIcon() +
                    '<span>Checking ' + escapeHtml(progressScope) + '\u2026</span></div>';
                var filters = homeSearchOffice === 'all' ? {} : { embassy: homeSearchOffice };
                var apiLookup = fetch('/api/search', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        query: term,
                        mode: 'fuzzy',
                        filters: filters,
                        limit: 100,
                        sort: 'relevance'
                    })
                }).then(function(res) {
                    if (!res.ok) throw new Error('Search HTTP ' + res.status);
                    return res.json();
                });
                Promise.all([apiLookup, loadOfficeLookupMeta()]).then(function(outcome) {
                    if (seq !== homeLookupSeq) return;
                    var payload = outcome[0] || {};
                    var manifest = outcome[1] || {};
                    if (!payload.success || !Array.isArray(payload.results)) {
                        throw new Error(payload.error || 'Search failed');
                    }
                    var metas = Object.create(null);
                    Object.keys(manifest).forEach(function(office) {
                        metas[office] = Object.assign({}, manifest[office] || {});
                    });
                    var matches = payload.results.map(prepareLookupRow);
                    var total = payload.pagination && Number(payload.pagination.total) >= 0
                        ? Number(payload.pagination.total)
                        : matches.length;
                    paintHomeLookup(term, matches.slice(0, 100), total, metas);
                    paintLookupCoverageLine(metas);
                }).catch(function(error) {
                    if (seq !== homeLookupSeq) return;
                    console.warn('Live office lookup failed, trying fallback:', error);
                    if (status) status.textContent = 'Live search is unavailable. Checking the fallback index\u2026';
                    offlineLookup(term, homeSearchOffice).then(function(fallback) {
                        if (seq !== homeLookupSeq) return;
                        paintHomeLookup(term, fallback.results, fallback.total, fallback.metas, fallback);
                    }).catch(function(fallbackError) {
                        if (seq !== homeLookupSeq) return;
                        console.warn('Fallback lookup failed:', fallbackError);
                        if (status) status.textContent = 'Search failed. Please try again.';
                        box.innerHTML = homeLookupErrorHTML();
                    });
                });
            }

            // Two-phase render: layout (cards + latest table shell) paints ONCE
            // per tab switch. paintHomeRows() then updates the lower New Delhi
            // table; the all-office lookup repaints independently in the panel
            // above it.
            function renderHomeRest(rows, opts) {
                const loading = !!(opts && opts.loading);
                const empty = loading
                    ? '<div class="empty" role="status">Loading the latest New Delhi decisions…</div>'
                    : '<div class="empty">No New Delhi decisions recorded yet. The all-office search above still checks the other offices.</div>';
                if (!rows.length) return empty;
                const model = getDatasetModel(rows);
                const latest = model.latestDay;
                if (!latest) return empty;
                // Newest day with real data (the latest Excel file's date); the
                // top day may instead be a placeholder notice like "no file yet".
                const latestPlaceholder = model.latestPlaceholder;
                const latestDate = model.latestRealDay ? model.latestRealDay[0] : latest[0];
                const latestCount = model.latestCount;

                return renderAdvancedSearchPanel() +
                    '<section class="home-freshness" aria-labelledby="home-freshness-title">' +
                    '<div class="home-freshness-head"><div>' +
                    '<h2 class="landing-h3" id="home-freshness-title">Data freshness</h2>' +
                    '<p class="note2" id="home-freshness-copy">' + homeFreshnessCopyHTML() +
                    ' Other offices publish on their own schedules.</p>' +
                    '</div><div class="home-freshness-links"><a class="home-freshness-link" href="/status">Data status</a>' +
                    '<a class="home-freshness-link" href="/feed.xml">Official file feed</a></div></div>' +
                    '<div id="meta-box" aria-live="polite"></div>' +
                    '<details class="home-freshness-details"><summary>How to read these dates</summary>' +
                    '<p>Decision date is the date attached to an individual row. For official report rows, Report date is the date of the office file that published it; for tracker observations it is left blank because the row is not in that file. They can differ, especially for weekly reports.</p>' +
                    '<p>The New Delhi row count is the tracker’s searchable history; the latest-file count is what the current official file contains. A cumulative file can add or drop rows between publications, so the two totals are close but not identical.</p>' +
                    '<p>Next expected New Delhi update: weekdays around <strong>' +
                    scheduleTimeNode(NEW_DELHI_UPDATE_HOUR, NEW_DELHI_UPDATE_MINUTE) +
                    '</strong>. The embassy does not publish on weekends or public holidays. ' +
                    '<a href="/api/calendar/offices.ics">Subscribe to expected windows for all six offices</a>.</p>' +
                    '</details></section>' +
                    '<section class="home-latest" aria-labelledby="home-latest-title">' +
                    '<div class="home-latest-head"><div>' +
                    '<h2 class="landing-h3" id="home-latest-title">Latest New Delhi decisions</h2>' +
                    '<p class="note2">Ten most recent rows from the latest file. Search above covers all six offices; full history is under <a href="/visa?tab=history&amp;view=past">History</a>.</p>' +
                    '</div><details class="download-menu"><summary>Download</summary><div class="download-menu-panel">' +
                    '<button type="button" class="export-btn" id="home-export" title="Download the latest New Delhi decisions as CSV">CSV</button>' +
                    '<button type="button" class="export-btn" id="home-export-excel" title="Download the latest New Delhi decisions as Excel">Excel</button>' +
                    '<button type="button" class="export-btn" id="home-export-pdf" title="Download the latest New Delhi decisions as PDF">PDF</button>' +
                    '</div></details></div>' +
                    publishStatusHTML(rows) +
                    (latestPlaceholder ? '<div class="ph-banner">' + placeholderNote(latestPlaceholder.decision) + '</div>' : '') +
                    '<div class="note" id="home-results-count" aria-live="polite" style="margin-bottom:8px;margin-top:0;"></div>' +
                    '<div class="table-wrap"><table class="results-table home-results-table">' +
                    '<caption>Newest applications in the latest New Delhi file. Their decision date is shown once, beside the first row.</caption>' +
                    '<thead><tr><th scope="col">Decision date</th><th scope="col">Application number</th><th scope="col">Decision</th></tr></thead>' +
                    '<tbody id="home-rows"></tbody></table></div>' +
                    '<p class="home-latest-foot"><a href="/visa?tab=history&amp;view=past">View all published decisions</a> &middot; <a href="/help#missing">Why a result may be missing</a></p>' +
                    '</section>';
            }

            // Full search layout for the legacy query entry and the homepage
            // shell. /visa paints only the remainder (paintStaticSearch).
            function renderHomeLayout(rows, opts) {
                return staleBannerHTML() +
                    (rows.length ? sinceBannerHTML(rows) : '') +
                    homeLookupHTML() +
                    renderHomeRest(rows, opts);
            }

            function paintHomeRows() {
                var tbody = document.getElementById('home-rows');
                if (!tbody) return;
                // Disconnect any prior infinite-scroll observer from a previous filter state.
                if (tbody._sentinelObs) { tbody._sentinelObs.disconnect(); tbody._sentinelObs = null; }
                while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
                var rows = cache || [];
                var model = getDatasetModel(rows);
                var latest = model.latestDay;
                var latestPlaceholder = model.latestPlaceholder;
                var visible = model.latestRealDay ? (model.realByDate.get(model.latestRealDay[0]) || []) : [];
                // Keep the newest file as a compact preview on Search. The full
                // day stays one click away in History, which keeps Search and
                // Saved applications close together on a phone.
                var preview = visible.slice(0, 10);
                var countNote = document.getElementById('home-results-count');
                if (countNote) {
                    if (latestPlaceholder) {
                        countNote.textContent = 'No decisions file published for ' + humanDate(latestPlaceholder.date) + ' yet.';
                    } else if (latest) {
                        var countHtml = 'Latest New Delhi decision date: ' + escapeHtml(humanDate(latest[0]));
                        if (dataComplete) {
                            countHtml += ' (' + visible.length + ' rows)';
                            if (visible.length > preview.length) {
                                countHtml += ' \u00b7 showing ' + preview.length +
                                    ' \u00b7 <a href="/visa?tab=history&amp;view=past&date=' +
                                    encodeURIComponent(latest[0]) + '">View all</a>';
                            }
                        } else {
                            countHtml += ' \u00b7 showing ' + preview.length + ' most recent' +
                                ' \u00b7 <a href="/visa?tab=history&amp;view=past&date=' +
                                encodeURIComponent(latest[0]) + '">View all</a>';
                        }
                        countNote.innerHTML = countHtml;
                    } else {
                        countNote.textContent = '';
                    }
                }
                if (latestPlaceholder) {
                    tbody.innerHTML = '<tr class="ph-row"><td class="mono"><time datetime="' + escapeHtml(latestPlaceholder.date) + '">' +
                        escapeHtml(humanDate(latestPlaceholder.date)) + '</time></td><td colspan="2">' + placeholderNote(latestPlaceholder.decision) + '</td></tr>';
                    return;
                }
                // Every preview row shares the latest file's decision date, so
                // printing it in all ten rows said the same thing ten times.
                var day = model.latestRealDay ? model.latestRealDay[0] : '';
                tbody.innerHTML = preview.map(function (r, i) {
                    return '<tr>' +
                        (i === 0
                            ? '<td class="mono" rowspan="' + preview.length + '"><time datetime="' + escapeHtml(day) + '">' +
                                escapeHtml(humanDate(day)) + '</time></td>'
                            : '') +
                        '<td class="mono">' + escapeHtml(r.irl) + '</td>' +
                        '<td><span class="pill ' + (r._pillClass || 'amber') + '">' + escapeHtml(r.decision || '-') + '</span></td>' +
                        '</tr>';
                }).join('') || '<tr><td colspan="3" class="empty">No matches.</td></tr>';
            }

            // Community-reported waits panel (item 6). Filled once per layout
            // render (guarded by dataset.done); the JSON is cached after first
            // load so repeat visits cost nothing.
            function communityBoxHTML(stats, tracker) {
                var where = tracker === '1g' ? 'Stamp 1G renewals' : 'embassy visas';
                var link = tracker === '1g'
                    ? '<a href="?tracker=1g">Share your timeline</a>'
                    : '<a href="/contact#share-timeline">Share your timeline</a>';
                var head = '<div class="g1-chart"><h3><i data-lucide="users" style="width:15px;height:15px;vertical-align:-2px;"></i> Community waits</h3>';
                if (!stats) {
                    return head + '<div class="note2">No community timelines for ' + where +
                        ' yet - ' + link + ' and help others plan.</div></div>';
                }
                var med = Math.round(stats.median * 10) / 10;
                return head + '<div class="note2">Median <strong>' + med + (med === 1 ? ' day' : ' days') +
                    '</strong> from apply to decision across <strong>' + stats.n + '</strong> community report' +
                    (stats.n === 1 ? '' : 's') + ' for ' + where + '. ' + link + '.</div></div>';
            }

            function paintCommunityBox(tracker) {
                tracker = tracker || 'visa';
                var box = document.getElementById('community-box');
                if (!box || box.dataset.done) return;
                box.dataset.done = '1';
                loadCommunity().then(function(rows) {
                    if (!document.getElementById('community-box')) return;
                    box.innerHTML = communityBoxHTML(communityStats(rows, tracker), tracker);
                });
            }

            // Find nearest neighbours for application number search
            function findNearestNeighbours(appNum, decisions, count = 2) {
                var nums = decisions
                    .filter(function(d) { return !d._placeholder; })
                    .map(function(d) { return parseInt(d.number, 10); })
                    .sort(function(a, b) { return a - b; });
                var target = parseInt(appNum, 10);
                if (isNaN(target)) return [];

                var idx = nums.findIndex(function(n) { return n >= target; });

                var neighbours = [];
                if (idx > 0) neighbours.push(decisions.find(function(d) { return parseInt(d.number, 10) === nums[idx - 1]; }));
                if (idx < nums.length) neighbours.push(decisions.find(function(d) { return parseInt(d.number, 10) === nums[idx]; }));
                if (idx > 1) neighbours.push(decisions.find(function(d) { return parseInt(d.number, 10) === nums[idx - 2]; }));
                if (idx < nums.length - 1) neighbours.push(decisions.find(function(d) { return parseInt(d.number, 10) === nums[idx + 1]; }));

                // Deduplicate and limit
                var seen = {};
                var unique = [];
                neighbours.forEach(function(n) {
                    if (n && !seen[n.number]) {
                        seen[n.number] = true;
                        unique.push(n);
                    }
                });
                return unique.slice(0, count * 2);
            }

            function renderNearestNeighbours(neighbours, searchTerm) {
                var html = '<tr class="empty-row"><td colspan="3" class="empty" style="text-align:left;">' +
                    '<strong>No exact match for ' + escapeHtml(searchTerm) + '.</strong>' +
                    '<p style="margin:8px 0 0; font-size:13px; color:var(--ink-soft);">Nearest neighbours:</p>' +
                    '<table style="width:100%; margin-top:8px; border-collapse:collapse;">' +
                    '<thead><tr><th>Application number</th><th>Date</th><th>Decision</th></tr></thead>' +
                    '<tbody>';

                neighbours.forEach(function(n) {
                    var diff = parseInt(n.number, 10) - parseInt(searchTerm, 10);
                    var diffStr = diff > 0 ? '+' + diff : diff;
                    var statusClass = n._status === 'accepted' ? 'green' : (n._status === 'rejected' ? 'red' : '');
                    html += '<tr><td class="mono">' + escapeHtml(n.number) +
                        '<span style="margin-left:8px; font-size:11px; color:var(--ink-muted);">(' + diffStr + ')</span></td>' +
                        '<td>' + escapeHtml(n.date) + '</td>' +
                        '<td><span class="pill ' + statusClass + '">' + escapeHtml(n.decision) + '</span></td></tr>';
                });

                html += '</tbody></table></td></tr>';
                return html;
            }

            // Append a list of rows to a tbody progressively: render first CHUNK
            // synchronously, then use IntersectionObserver to append more chunks as
            // the user scrolls toward the sentinel row. Bounds the initial layout
            // cost so a 5,000-row filter is no heavier than a 100-row one.
            function renderRowsProgressive(tbody, rows) {
                var CHUNK = 100;
                if (!rows.length) {
                    // Find nearest neighbours when searching for a specific application number
                    var term = normalizeIRL(homeSearchTerm);
                    if (term && /^\d+$/.test(term)) {
                        var neighbours = findNearestNeighbours(term, cache || []);
                        if (neighbours.length) {
                            tbody.innerHTML = renderNearestNeighbours(neighbours, term);
                            return;
                        }
                    }
                    tbody.innerHTML = '<tr><td colspan="3" class="empty">No matches.</td></tr>';
                    return;
                }
                if (rows.length <= CHUNK) {
                    tbody.innerHTML = rows.map(rowHTML).join('');
                    return;
                }
                tbody.innerHTML = rows.slice(0, CHUNK).map(rowHTML).join('');
                var sentinel = document.createElement('tr');
                sentinel.className = 'row-sentinel';
                sentinel.innerHTML = '<td colspan="3" style="height:18px;"></td>';
                tbody.appendChild(sentinel);
                var rendered = CHUNK;
                var obs = new IntersectionObserver(function(entries) {
                    if (!entries[0].isIntersecting) return;
                    if (rendered >= rows.length) {
                        sentinel.remove();
                        obs.disconnect();
                        tbody._sentinelObs = null;
                        return;
                    }
                    var next = rows.slice(rendered, rendered + CHUNK);
                    sentinel.insertAdjacentHTML('beforebegin', next.map(rowHTML).join(''));
                    rendered += next.length;
                    if (rendered >= rows.length) {
                        sentinel.remove();
                        obs.disconnect();
                        tbody._sentinelObs = null;
                    }
                }, { rootMargin: '400px' });
                obs.observe(sentinel);
                tbody._sentinelObs = obs;
            }

            function toggleDayDetail(t, detail) {
                const open = detail.classList.toggle('open');
                t.setAttribute('aria-expanded', open ? 'true' : 'false');
                const caret = t.querySelector('.dd-caret');
                if (caret) caret.textContent = open ? '\u25be' : '\u25b8';
                // Keep the hidden day lists out of the initial History paint.
                // A day can hold hundreds of applications; building them only
                // when the row is opened keeps the tab switch responsive.
                if (open) {
                    const list = detail.querySelector('.dd-list');
                    if (list && !list.hasChildNodes()) {
                        const date = detail.getAttribute('data-dd-date');
                        const rows = date ? (getDatasetModel(cache || []).realByDate.get(date) || []) : [];
                        list.innerHTML = rows.map(function(r) {
                            return '<div class="dd-list-item"><span class="mono">' + escapeHtml(r.irl) +
                                '</span><span class="pill ' + r._pillClass + '">' + escapeHtml(r.decision || '-') + '</span></div>';
                        }).join('');
                    }
                }
            }

            // ---- search power-ups + export ----
            // Matching ignores formatting: dashes, spaces and leading zeros are
            // stripped, so "8540-8562" and "085408562" both find "85408562".
            // Decimal digits from other scripts (Arabic-Indic, Devanagari,
            // fullwidth, ...) are still digits to the person pasting them.
            function normalizeDigits(value) {
                var zeros = [0x0660, 0x06F0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6,
                    0x0C66, 0x0CE6, 0x0D66, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x17E0, 0x1810, 0xFF10];
                return String(value == null ? '' : value).replace(
                    /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F\u0E50-\u0E59\u0ED0-\u0ED9\u0F20-\u0F29\u1040-\u1049\u17E0-\u17E9\u1810-\u1819\uFF10-\uFF19]/g,
                    function(character) {
                        var code = character.charCodeAt(0);
                        for (var index = 0; index < zeros.length; index += 1) {
                            if (code >= zeros[index] && code <= zeros[index] + 9) {
                                return String(code - zeros[index]);
                            }
                        }
                        return character;
                    }
                );
            }
            function normalizeIRL(s) {
                // Keep an all-zero number intact. Stripping every leading zero
                // turned "00000000" into an empty value, which the form reported
                // as invalid instead of searching and finding no decision.
                var digits = normalizeDigits(s).replace(/\D/g, '');
                return /^0+$/.test(digits) ? digits : digits.replace(/^0+/, '');
            }
            // Strip the separators and IRL prefix the copy says are optional
            // as they are typed or pasted, so the field only ever holds the
            // number the search uses.
            function tidyLookupInput(input) {
                if (!input || typeof input.value !== 'string') return;
                var raw = input.value;
                var next = normalizeDigits(raw).replace(/^\s*irl[\s-]*/i, '').replace(/[\s-]/g, '');
                if (next === raw) return;
                var caretAtEnd = input.selectionStart === raw.length;
                input.value = next;
                if (caretAtEnd) {
                    try { input.setSelectionRange(next.length, next.length); } catch (error) { /* not a text control */ }
                }
            }
            function searchFormatState(value) {
                var raw = String(value == null ? '' : value).trim();
                var digits = raw.replace(/\D/g, '');
                if (!raw) {
                    // The hint beside the field already says this once; an idle
                    // restatement made three versions of the same instruction.
                    return { state: 'idle', text: '' };
                }
                if (!digits) {
                    return { state: 'error', text: 'Enter the digits from the application number. Letters and spaces are ignored.' };
                }
                if (digits.length > 12) {
                    return { state: 'error', text: 'That is longer than 12 digits. Check you are using the application number, not a payment or passport reference.' };
                }
                if (digits.length < 6) {
                    return { state: 'pending', text: digits.length + ' digit' + (digits.length === 1 ? '' : 's') + ' so far \u2014 most application numbers have 8 digits.' };
                }
                return { state: 'valid', text: 'Format looks right: ' + digits.length + ' digits. Search checks all six offices.' };
            }
            function paintSearchFormat(input, selector) {
                var el = document.querySelector(selector);
                if (!el) return;
                var next = searchFormatState(input && input.value);
                // Every keystroke used to rewrite the status line whether or not
                // its text changed, which forced a style and layout pass on the
                // whole search card for each character typed. Only touch the DOM
                // when the state actually moves.
                if (el.textContent !== next.text) el.textContent = next.text;
                if (el.getAttribute('data-format-state') !== next.state) el.setAttribute('data-format-state', next.state);
                if (input && input.getAttribute('aria-invalid') !== (next.state === 'error' ? 'true' : 'false')) {
                    input.setAttribute('aria-invalid', next.state === 'error' ? 'true' : 'false');
                }
            }
            function getRecentSearches() {
                try {
                    const raw = JSON.parse(localStorage.getItem('visa-recent-searches') || '[]');
                    return Array.isArray(raw) ? raw.filter(x => typeof x === 'string' && x.trim()).slice(0, 5) : [];
                } catch (e) { return []; }
            }
            function saveRecentSearch(term) {
                term = (term || '').trim();
                if (!term) return;
                try {
                    const list = getRecentSearches().filter(t => t !== term);
                    list.unshift(term);
                    localStorage.setItem('visa-recent-searches', JSON.stringify(list.slice(0, 5)));
                } catch (e) { /* private mode */ }
            }
            function recentSearchesHTML() {
                const list = getRecentSearches();
                if (!list.length) return '';
                return '<div class="recent-row"><span class="recent-label">Recent on this device:</span>' +
                    list.map(t => '<button type="button" class="recent-chip" data-q="' + escapeHtml(t) + '">' + escapeHtml(t) + '</button>').join('') +
                    '<button type="button" class="recent-clear" data-recent-clear aria-label="Clear recent searches on this device">Clear</button></div>';
            }
            function refreshRecentChips() {
                const el = document.getElementById('recent-searches');
                if (el) el.innerHTML = recentSearchesHTML();
            }
            function exportCSV(rows, filename) {
                const esc = function(v) {
                    v = String(v == null ? '' : v);
                    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
                };
                const lines = ['Date,Application Number,Decision'];
                for (let i = 0; i < rows.length; i++) {
                    const r = rows[i];
                    lines.push(esc(r.date) + ',' + esc(r.irl) + ',' + esc(r.decision));
                }
                const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                setTimeout(function() { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 0);
            }

            // Excel export using SheetJS
            async function exportExcel(rows, filename) {
                await LazyLoader.xlsx();
                const wb = XLSX.utils.book_new();

                // Sheet 1: All Data
                const allData = [['Date', 'Application Number', 'Decision', 'Embassy']];
                rows.forEach(r => allData.push([r.date, r.irl, r.decision, r.embassy || 'N/A']));
                const ws1 = XLSX.utils.aoa_to_sheet(allData);
                XLSX.utils.book_append_sheet(wb, ws1, 'All Decisions');

                // Sheet 2: By Embassy
                const byEmbassy = {};
                rows.forEach(r => {
                    const emb = r.embassy || 'unknown';
                    if (!byEmbassy[emb]) byEmbassy[emb] = [];
                    byEmbassy[emb].push([r.date, r.irl, r.decision]);
                });
                Object.keys(byEmbassy).sort().forEach(emb => {
                    const data = [['Date', 'Application Number', 'Decision']].concat(byEmbassy[emb]);
                    const ws = XLSX.utils.aoa_to_sheet(data);
                    XLSX.utils.book_append_sheet(wb, ws, emb.substring(0, 31));
                });

                // Sheet 3: By Month
                const byMonth = {};
                rows.forEach(r => {
                    const m = r.date.substring(0, 7);
                    if (!byMonth[m]) byMonth[m] = { total: 0, approved: 0, rejected: 0 };
                    byMonth[m].total++;
                    if (r._status === 'accepted') byMonth[m].approved++;
                    else if (r._status === 'rejected') byMonth[m].rejected++;
                });
                const monthData = [['Month', 'Total', 'Approved', 'Refused', 'Rate %']];
                Object.keys(byMonth).sort().forEach(m => {
                    const d = byMonth[m];
                    monthData.push([m, d.total, d.approved, d.rejected, d.total ? (d.approved / d.total * 100).toFixed(1) : 0]);
                });
                const ws3 = XLSX.utils.aoa_to_sheet(monthData);
                XLSX.utils.book_append_sheet(wb, ws3, 'Monthly Summary');

                XLSX.writeFile(wb, filename);
            }

            // PDF export using jsPDF + autoTable
            async function exportPDF(rows, filename) {
                await LazyLoader.jspdf();
                await LazyLoader.jspdfAutotable();
                const { jsPDF } = window.jspdf;
                const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

                doc.setFontSize(16);
                doc.text('Irish Visa Decision Tracker - Export', 40, 40);
                doc.setFontSize(10);
                doc.text('Generated: ' + new Date().toISOString().slice(0, 10), 40, 55);
                doc.text('Total rows: ' + rows.length, 40, 70);

                const tableData = rows.map(r => [r.date, r.irl, r.decision, r.embassy || 'N/A']);
                doc.autoTable({
                    head: [['Date', 'Application Number', 'Decision', 'Embassy']],
                    body: tableData,
                    startY: 80,
                    styles: { fontSize: 7, cellPadding: 2 },
                    headStyles: { fillColor: [5, 150, 105] },
                    margin: { left: 40, right: 40 }
                });

                doc.save(filename);
            }

            // Busiest-days heatmap: a GitHub-style grid of the last ~14 weeks,
            // each column a Sun-Sat week, shaded by decision volume.
            function heatmapHTML(byDate, realByDate) {
                const counts = new Map();
                byDate.forEach(([date]) => {
                    counts.set(date, (realByDate.get(date) || []).length);
                });
                const newDelhiToday = newDelhiNow();
                const today = newDelhiToday ? newDelhiToday.date : new Date().toISOString().slice(0, 10);
                const todayDate = new Date(today + 'T00:00:00Z');
                const start = new Date(todayDate);
                start.setUTCDate(start.getUTCDate() - 90);
                start.setUTCDate(start.getUTCDate() - start.getUTCDay()); // back to Sunday
                const cells = [];
                const cur = new Date(start);
                while (cur <= todayDate) {
                    const iso = cur.toISOString().slice(0, 10);
                    const n = counts.get(iso) || 0;
                    const lvl = n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 10 ? 3 : 4;
                    cells.push('<div class="heat-cell heat-' + lvl + '" title="' + iso +
                        (n ? ' \u00b7 ' + n + ' decision' + (n === 1 ? '' : 's') : ' \u00b7 no decisions') + '"></div>');
                    cur.setUTCDate(cur.getUTCDate() + 1);
                }
                return '<div class="heat-wrap">' +
                    '<div class="heat-head"><span class="note2">Decisions per day, last 14 weeks</span>' +
                    '<span class="heat-legend">less <span class="heat-cell heat-0"></span><span class="heat-cell heat-1"></span><span class="heat-cell heat-2"></span><span class="heat-cell heat-3"></span><span class="heat-cell heat-4"></span> more</span></div>' +
                    '<div class="heat-grid" role="img" aria-label="Decision volume per day for the last 14 weeks; darker blue means more decisions">' + cells.join('') + '</div>' +
                    '</div>';
            }

            function renderDailySummary(rows) {
                if (!rows.length) return dataLoadError
                    ? '<div class="empty">No decisions could be loaded.</div>'
                    : '<div class="empty">No decisions recorded yet.</div>';
                const model = getDatasetModel(rows);
                const byDate = model.byDate;
                const days = byDate.slice(0, dailyVisibleLimit);
                const trs = days.map(([date, dayRows], idx) => {
                    const real = model.realByDate.get(date) || [];
                    if (!real.length) {
                        // Notice day (no file / office closed): show the real
                        // message instead of counting the notice as 1 application.
                        const placeholder = dayRows.find(r => r._placeholder);
                        return '<tr class="ph-row"><td class="mono"><time datetime="' + escapeHtml(date) + '">' +
                            escapeHtml(humanDate(date)) + '</time></td><td colspan="4">' +
                            placeholderNote(placeholder ? placeholder.decision : '') + '</td></tr>';
                    }
                    // Day-on-day compares against the previous day that has REAL
                    // data, so placeholder days don't skew the delta.
                    const prevReal = byDate.slice(idx + 1).find(d => (model.realByDate.get(d[0]) || []).length);
                    const prevCount = prevReal ? model.realByDate.get(prevReal[0]).length : null;
                    const diff = prevCount === null ? null : real.length - prevCount;
                    const acc = (model.acceptedByDate.get(date) || 0) / real.length;
                    const rej = (model.rejectedByDate.get(date) || 0) / real.length;
                    return '<tr><td class="mono dd-toggle" role="button" tabindex="0" aria-expanded="false" title="Show the applications behind this day\u2019s numbers">' +
                        '<span class="dd-caret" aria-hidden="true">\u25b8</span><time datetime="' + escapeHtml(date) + '">' +
                        escapeHtml(humanDate(date)) + '</time></td><td>' + real.length + '</td><td>' +
                        (diff === null ? '-' : ('<span class="pill ' + (diff >= 0 ? 'green' : 'red') + '">' + (
                            diff >= 0 ? '+' : '') + diff + '</span>')) +
                        '</td><td title="Based on ' + real.length + ' published decisions">' + fmtPct(acc) + '</td><td title="Based on ' + real.length + ' published decisions">' + fmtPct(rej) + '</td></tr>' +
                        '<tr class="dd-row" data-dd-date="' + escapeHtml(date) + '"><td colspan="5"><div class="dd-note">These ' + real.length +
                        ' rows were first recorded on ' + escapeHtml(humanDate(date)) + '. The embassy file is sorted by application number, so this is the day the tracker first saw them, not their decision date.</div>' +
                        '<div class="dd-list"></div></td></tr>';
                }).join('');
                return heatmapHTML(byDate, model.realByDate) +
                    '<div class="table-wrap"><table class="daily-table"><thead><tr><th>Date</th><th>Applications Processed</th><th>Day-on-Day</th><th>Approved Share</th><th>Refused Share</th></tr></thead>' +
                    '<tbody>' + trs + '</tbody></table></div>' +
                    '<p class="note2 rate-sample-note">Approved and refused shares are calculated from <strong>Applications Processed</strong> in the same row. That count is the sample size; days with few decisions can swing widely.</p>' +
                    (byDate.length > dailyVisibleLimit
                        ? '<div class="show-more-wrap"><button type="button" class="btn secondary" data-daily-show-more>Show older days (' +
                            Math.min(DAILY_PAGE_SIZE, byDate.length - dailyVisibleLimit) + ' of ' + (byDate.length - dailyVisibleLimit) + ')</button></div>'
                        : '');
            }

            // Same layout/rows split as Home: renderPastLayout() paints the cards,
            // filter row, empty tbody shell, and scroll-to-top button ONCE per tab
            // switch. paintPastRows() then only updates the tbody + count note
            // when the date filter changes - the datepicker stays alive so no
            // cursor restoration is needed.

            // Alerts are the first thing in the tab: Telegram opens the bot
            // handoff, browser push uses an application already in the local
            // watchlist. Feedback and timeline sharing live on /contact now.
            // Minimum time the 1G timeline "Submitting…" state stays visible -
            // on a fast connection the fetch can resolve in a few ms, which
            // would flash the success card before the label was ever readable.
            const MIN_SUBMIT_MS = 800;

            // 1G page timeline form (separate from the embassy-visa one).

            // 1G timeline submissions (item 6): applied -> decided dates,
            // synced nightly into data/community_timelines.json. The embassy
            // visa form now lives on /contact#share-timeline.
            const TIMELINES_1G_FORM_HTML =
                '<input type="hidden" name="form-name" value="timelines-1g" />' +
                '<h3 class="readme-title" style="margin-top:0;">Share your 1G timeline</h3>' +
                '<p class="note2">Stamp 1G renewals only - when did you apply, and when was it decided? Published anonymously in aggregate.</p>' +
                '<input type="hidden" name="tracker" value="1g" />' +
                '<p><label>Applied on <input type="date" id="time-applied-1g" name="applied" /></label></p>' +
                '<p><label>Decided on <input type="date" id="time-decided-1g" name="decided" /></label></p>' +
                '<p><label>Outcome <select id="time-outcome-1g" name="outcome" aria-label="Outcome" data-glide data-glide-size="sm" data-glide-menu-width="150"><option value="granted">Granted</option><option value="refused">Refused</option></select></label></p>' +
                '<button class="btn" type="submit" id="time-submit-1g">Share Timeline</button>' +
                '<div class="note" id="time-status-1g" aria-live="polite"></div>';

            const ALERT_FORM_HTML =
                '<h3 class="readme-title" style="margin-top:0;">Get Decision Alerts on Telegram</h3>' +
                '<p class="note2">Enter your application number and visa office. We will message you on Telegram when a decision is published. No email address is collected.</p>' +
                '<p><label>Application Number <input type="text" name="application_number" required placeholder="e.g. 85444062 or IRL85444062" inputmode="text" autocomplete="off" maxlength="20" /></label></p>' +
                '<p class="note2" style="margin-top:-6px;">6–12 digits. An IRL prefix, spaces and dashes are optional.</p>' +
                '<p><label>Visa Office <select name="embassy" required>' +
                    '<option value="new-delhi">🇮🇳 New Delhi (India, Bangladesh, Nepal, Sri Lanka)</option>' +
                    '<option value="beijing">🇨🇳 Beijing (China, Hong Kong, Macau, Mongolia)</option>' +
                    '<option value="dublin">🇮🇪 Dublin (Pakistan + transfers)</option>' +
                    '<option value="abu-dhabi">🇦🇪 Abu Dhabi (UAE, Qatar, Gulf, North Africa)</option>' +
                    '<option value="abuja">🇳🇬 Abuja (Nigeria, Ghana, Côte d\'Ivoire, Senegal)</option>' +
                    '<option value="ankara">🇹🇷 Ankara (Türkiye, Azerbaijan, Saudi Arabia residents)</option>' +
                '</select></label></p>' +
                '<button class="btn" type="submit" id="telegram-alert-btn">Get alerts on Telegram</button>' +
                '<p class="note2" style="margin-top:6px;">Free and no email needed. Opens the Telegram bot with your application ready to link.</p>' +
                '<div class="note" id="alert-status" aria-live="polite"></div>';

            // Keep the browser chrome in sync with the theme: native controls
            // (date picker, inputs, scrollbars) and the browser UI color.
            function applyChrome() {
                document.documentElement.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
                // The shared Preferences menu toggles the theme, but the sitebar
                // and footer sit outside #visa-dash. Mirror the choice on the
                // document so those shared surfaces follow it too.
                document.documentElement.setAttribute('data-theme', theme);
                const meta = document.querySelector('meta[name="theme-color"]');
                if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b1220' : '#ffffff');
            }

            // ===== tracker landing + Stamp 1G =====
            // Top-level view switcher. 'home' is the landing screen with two
            // tracker cards; 'visa' is the existing embassy-decisions tracker
            // (untouched below); '1g' is the Stamp 1G processing-date tracker
            // fed by data/stamp_1g.json (written daily by track_1g.py).
            // The trail replaces the old "← All trackers" button: same target,
            // read as a breadcrumb above the page title instead.
            function trackerBreadcrumb(current) {
                return '<nav class="breadcrumbs tracker-breadcrumbs" aria-label="Breadcrumb"><ol>' +
                    '<li><a href="/">All trackers</a></li>' +
                    '<li><span aria-current="page">' + current + '</span></li></ol></nav>';
            }
            const BREADCRUMB_HTML = trackerBreadcrumb('Visa decisions');

            function setTracker(id, opts) {
                activeTracker = id;
                if (!(opts && opts.noUrl)) syncUrl('push');
                // Entering a tracker replaces the long landing document with a
                // much shorter shell. If the reader submitted from the office
                // directory, that removal used to move the directory and footer
                // out of the viewport by 0.7-0.95 CLS. Move the viewport to the
                // new page's top while the old document is still intact: a
                // scroll is not a layout shift, and the shell then replaces
                // content that is already above the fold.
                if ((window.scrollY || 0) > 2) window.scrollTo(0, 0);
                // Let the click or Enter paint before the next tracker builds its
                // shell. This is the same yield switchTab() uses; without it the
                // landing search's keyboard interaction carried a 1.2 s tail.
                afterNextPaint().then(function() { render(); });
            }

            // First-paint hero reveal shared by landing/1G pages. The visa
            // path owns morphHero()'s once-per-load guard, so when these pages
            // render after it the hero must be shown directly instead.
            function showHero() {
                var hero = document.getElementById('hero');
                if (!hero) return;
                if (window._heroHasRendered) hero.style.opacity = '1';
                else morphHero();

            }

            // ---- Stamp 1G data + projections ----
            let g1Cache = null;
            let g1ActiveRows = [];
            let g1FetchedAt = null;

            async function loadG1Data() {
                if (g1Cache) return g1Cache;
                try {
                    // no-store so the daily cron's new observation shows up
                    // without waiting for CDN/browser cache to expire.
                    const res = await fetch('data/stamp_1g.json', { cache: 'no-store' });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const raw = await res.json();
                    g1Cache = (Array.isArray(raw) ? raw : [])
                        .filter(function(r) { return r && r.run_date && r.processing_date; })
                        .map(function(r) {
                            return {
                                run_date: String(r.run_date).slice(0, 10),
                                run_time: String(r.run_time || ''),
                                category: String(r.category || '1G'),
                                processing_date: String(r.processing_date).slice(0, 10),
                                lag_days: +r.lag_days || 0,
                                lag_weeks: +r.lag_weeks || 0,
                                // Keep the placeholder marker: the cards, fit and
                                // history must be able to tell a carried-forward
                                // day from a real read (see g1VerifiedRows).
                                carried_forward: !!r.carried_forward,
                                // An estimate names the verified read it copies,
                                // so the history can say which day a plateau is
                                // still standing on.
                                estimate_from: r.estimate_from
                                    ? String(r.estimate_from).slice(0, 10)
                                    : null
                            };
                        })
                        .sort(function(a, b) { return a.run_date.localeCompare(b.run_date); });
                    g1FetchedAt = Date.now();
                } catch (e) {
                    console.warn('loadG1Data failed:', e);
                    if (g1Cache === null) g1Cache = [];
                }
                return g1Cache;
            }

            // Employment permits + community timelines share the 1G row shape
            // ({run_date, category, processing_date, lag_days}), so the same
            // projection/chart code renders all three trackers.
            let permitsCache = null;
            async function loadPermitsData() {
                if (permitsCache) return permitsCache;
                try {
                    const res = await fetch('data/work_permits.json', { cache: 'no-store' });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const raw = await res.json();
                    permitsCache = (Array.isArray(raw) ? raw : [])
                        .filter(function(r) { return r && r.run_date && r.processing_date; })
                        .map(function(r) {
                            return {
                                run_date: String(r.run_date).slice(0, 10),
                                run_time: String(r.run_time || ''),
                                category: String(r.category || 'Unknown'),
                                processing_date: String(r.processing_date).slice(0, 10),
                                lag_days: +r.lag_days || 0,
                                lag_weeks: +r.lag_weeks || 0
                            };
                        })
                        .sort(function(a, b) { return a.run_date.localeCompare(b.run_date); });
                } catch (e) {
                    console.warn('loadPermitsData failed:', e);
                    if (permitsCache === null) permitsCache = [];
                }
                return permitsCache;
            }

            let communityCache = null;
            async function loadCommunity() {
                if (communityCache) return communityCache;
                try {
                    const res = await fetch('data/community_timelines.json', { cache: 'no-store' });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const raw = await res.json();
                    communityCache = Array.isArray(raw) ? raw : [];
                } catch (e) {
                    if (communityCache === null) communityCache = [];
                }
                return communityCache;
            }

            function communityStats(rows, tracker) {
                var waits = (rows || []).map(function(r) {
                    if (!r || r.tracker !== tracker) return null;
                    var a = Date.parse(r.applied), b = Date.parse(r.decided);
                    return (isFinite(a) && isFinite(b) && b >= a) ? (b - a) / 86400000 : null;
                }).filter(function(v) { return v !== null; }).sort(function(a, b) { return a - b; });
                if (!waits.length) return null;
                var mid = Math.floor(waits.length / 2);
                return {
                    n: waits.length,
                    median: waits.length % 2 ? waits[mid] : (waits[mid - 1] + waits[mid]) / 2
                };
            }

            // Distinct stamp/permit categories in first-seen order.

            // ---- watched applications (local only) ----
            // Stored in this browser; nothing here is tied to an account.
            function normalizeWatchItem(value) {
                var number = '';
                var office = 'new-delhi';
                var nickname = '';
                var push = false;
                var explicitOffice = false;
                if (typeof value === 'string') {
                    number = normalizeIRL(value);
                } else if (value && typeof value === 'object') {
                    number = normalizeIRL(value.number || value.application_number || '');
                    explicitOffice = Boolean(value.office || value.embassy_slug);
                    office = String(value.office || value.embassy_slug || 'new-delhi').trim().toLowerCase();
                    nickname = String(value.nickname || '').slice(0, 60);
                    push = value.push === true;
                }
                if (!number) return null;
                if (office !== 'all' && WATCH_OFFICES.indexOf(office) === -1) {
                    if (explicitOffice) return null;
                    office = 'new-delhi';
                }
                return { number: number, office: office, nickname: nickname, push: push };
            }
            function cleanWatchlist(values) {
                var seen = {};
                var clean = [];
                (values || []).forEach(function(value) {
                    var item = normalizeWatchItem(value);
                    if (!item) return;
                    var key = item.office + '|' + item.number;
                    if (seen[key]) return;
                    seen[key] = 1;
                    clean.push(item);
                });
                return clean.slice(0, WATCH_LIMIT);
            }
            function getWatchlist() {
                try {
                    var raw = JSON.parse(localStorage.getItem('visa-watchlist') || '[]');
                    return Array.isArray(raw) ? cleanWatchlist(raw) : [];
                } catch (e) { return []; }
            }
            function getWatchSeen() {
                try {
                    var raw = JSON.parse(localStorage.getItem(WATCH_SEEN_KEY) || '{}');
                    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
                } catch (e) { return {}; }
            }
            function saveWatchSeen(map) {
                try {
                    localStorage.setItem(WATCH_SEEN_KEY, JSON.stringify(map || {}));
                } catch (e) {
                    // The saved list itself still works if this optional history
                    // cannot be stored (private mode or full storage).
                }
            }
            function pruneWatchSeen(list) {
                var allowed = Object.create(null);
                (list || []).forEach(function(item) {
                    allowed[item.office + '|' + item.number] = true;
                });
                var seen = getWatchSeen();
                var changed = false;
                Object.keys(seen).forEach(function(key) {
                    if (!allowed[key]) { delete seen[key]; changed = true; }
                });
                if (changed) saveWatchSeen(seen);
            }
            function saveWatchlist(list) {
                try {
                    var clean = cleanWatchlist(list);
                    localStorage.setItem('visa-watchlist', JSON.stringify(clean));
                    pruneWatchSeen(clean);
                    return true;
                } catch (e) {
                    console.warn('watchlist storage failed:', e);
                    return false;
                }
            }
            function watchSeenKey(item) {
                return item.office + '|' + item.number;
            }
            function watchSeenSignature(row, office) {
                return [office || row.embassy || 'new-delhi', row.decision || '', row.date || ''].join('|');
            }
            function watchChangeFor(item, row, seen) {
                var key = watchSeenKey(item);
                var previous = seen[key];
                if (!previous || previous.signature === watchSeenSignature(row, item.office)) return null;
                if (!watchVisitChanges[key]) {
                    watchVisitChanges[key] = {
                        previous: previous,
                        current: {
                            decision: row.decision || '',
                            date: row.date || ''
                        }
                    };
                }
                return watchVisitChanges[key];
            }
            function rememberWatchSeen(item, row, seen) {
                seen[watchSeenKey(item)] = {
                    signature: watchSeenSignature(row, item.office),
                    decision: row.decision || '',
                    date: row.date || '',
                    seen_at: new Date().toISOString()
                };
            }
            function addWatchItem(value) {
                var item = normalizeWatchItem(value);
                if (!item) return 'invalid';
                var list = getWatchlist();
                if (list.some(function(saved) {
                    return saved.number === item.number && saved.office === item.office;
                })) return 'duplicate';
                if (list.length >= WATCH_LIMIT) return 'limit';
                list.unshift(item);
                return saveWatchlist(list) ? 'added' : 'save-failed';
            }
            function removeWatchItem(number, office) {
                var target = normalizeWatchItem({ number: number, office: office });
                if (!target) return { item: null, saved: true };
                var removed = null;
                var next = getWatchlist().filter(function(item) {
                    if (item.number === target.number && item.office === target.office) {
                        removed = item;
                        return false;
                    }
                    return true;
                });
                if (!removed) return { item: null, saved: true };
                return { item: removed, saved: saveWatchlist(next) };
            }
            function updateWatchItemPush(number, office, enabled) {
                var found = false;
                var list = getWatchlist();
                list.forEach(function(item) {
                    if (item.number === number && item.office === office) {
                        item.push = !!enabled;
                        found = true;
                    }
                });
                return found && saveWatchlist(list);
            }
            function watchNotifyChooserHTML(number, office) {
                var item = getWatchlist().filter(function(entry) {
                    return entry.number === number && entry.office === office;
                })[0];
                var pushOn = Boolean(item && item.push);
                var lead = abVariant() === 'a'
                    ? '<strong>Saved on this device only.</strong> Choose how to hear about a decision:'
                    : '<strong>Saved.</strong> Get a message when this number is decided:';
                return '<div class="watch-notify-next" data-watch-notify data-watch-notify-number="' +
                    escapeHtml(number) + '" data-watch-notify-office="' + escapeHtml(office) + '">' +
                    '<p class="watch-notify-lead">' + lead + '</p>' +
                    '<div class="watch-notify-actions">' +
                    '<button type="button" class="btn secondary" data-watch-notify-push="' + escapeHtml(number) +
                    '" data-watch-notify-push-office="' + escapeHtml(office) + '" aria-pressed="' +
                    (pushOn ? 'true' : 'false') + '"' + (pushOn ? ' disabled' : '') + '>' +
                    (pushOn ? 'Browser notifications on' : 'Enable browser notifications') + '</button>' +
                    '<button type="button" class="btn secondary" data-watch-notify-telegram="' +
                    escapeHtml(number) + '" data-watch-notify-telegram-office="' + escapeHtml(office) + '">' +
                    'Use Telegram alerts</button></div>' +
                    '<p class="watch-notify-note">Browser notifications work in this browser on this device. ' +
                    'Telegram alerts require linking the bot and are sent to your Telegram account.</p>' +
                    '<div class="watch-notify-status" data-watch-notify-status role="status" aria-live="polite"></div></div>' +
                    pwaInstallPromptHTML('watchlist_saved');
            }
            function handleWatchNotifyPush(btn) {
                var app = btn.getAttribute('data-watch-notify-push') || '';
                var office = btn.getAttribute('data-watch-notify-push-office') || '';
                var wrap = btn.closest('[data-watch-notify]');
                var status = wrap && wrap.querySelector('[data-watch-notify-status]');
                if (!app || WATCH_OFFICES.indexOf(office) === -1) return;
                if (typeof window.enablePushNotifications !== 'function') {
                    if (status) status.textContent = 'Browser notifications are not available in this browser.';
                    return;
                }
                btn.disabled = true;
                if (status) status.textContent = 'Requesting notification permission\u2026';
                Promise.resolve(window.enablePushNotifications(app, office)).then(function(result) {
                    if (!result || !result.ok) {
                        if (status) status.textContent = (result && result.error) || 'Could not enable browser notifications.';
                        btn.disabled = false;
                        return;
                    }
                    var stored = updateWatchItemPush(app, office, true);
                    btn.textContent = 'Browser notifications on';
                    btn.setAttribute('aria-pressed', 'true');
                    btn.disabled = true;
                    if (status) {
                        status.textContent = stored
                            ? 'Browser notifications are on for this device.'
                            : 'Browser notifications are on, but this browser could not remember the setting.';
                    }
                }).catch(function() {
                    btn.disabled = false;
                    if (status) status.textContent = 'Could not enable browser notifications.';
                });
            }
            function disableWatchPush(item) {
                if (!item || typeof window.disablePushNotifications !== 'function') return;
                window.disablePushNotifications(item.number, item.office).then(function(result) {
                    if (result.ok) return;
                    var status = document.getElementById('watch-local-status');
                    if (status) status.textContent = 'Removed locally; browser alerts could not be updated.';
                }).catch(function() { /* local removal already succeeded */ });
            }
            function migrateWatchlist() {
                try {
                    var raw = JSON.parse(localStorage.getItem('visa-watchlist') || '[]');
                    if (!Array.isArray(raw) || !raw.some(function(value) { return typeof value === 'string'; })) return;
                    saveWatchlist(raw);
                } catch (e) { /* corrupt storage is ignored until the next write */ }
            }
            // Rows from visa_decisions.json are the New Delhi tracker and omit
            // `embassy`; a missing office means New Delhi, never a wildcard.
            function watchRowMatches(row, item) {
                return !!row && !!item && !row._placeholder &&
                    normalizeIRL(row.irl) === item.number &&
                    (item.office === 'all' || (row.embassy || 'new-delhi') === item.office);
            }
            // ---- IRP expiry countdown (item 2) ----
            // Renewal window opens 12 weeks (84 days) before expiry.

            // Lightweight visa total for the landing card: ?action=count reads
            // no row data server-side, so this stays fast at tens of thousands
            // of rows. Falls back to the full fetch (older backend, or the
            // local mock which serves the same file for every action).
            let visaCountCache = null;
            async function loadVisaCount() {                if (visaCountCache !== null) return visaCountCache;
                try {
                    const m = await visaMeta();
                    if (!m || typeof m.sheetRows !== 'number') throw new Error('bad meta');
                    visaCountCache = m.sheetRows;
                } catch (e) {
                    const rows = await loadData();
                    visaCountCache = (rows || []).length;
                }
                return visaCountCache;
            }



            // Advancement-rate + ETA projections from the JSON history.
            // Model: ordinary least-squares fit of processing_date over
            // run_date (slope = ISD days advanced per calendar day). Overall
            // fit uses every observation; recent fit uses the last 10.

            function fmtG1Date(iso) {
                var p = String(iso).split('-');
                var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
                return d.toLocaleDateString(displayLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
            }
            // Mean Gregorian month - good enough for a "how long" readout.
            function fmtLagMonths(days) { return (days / 30.44).toFixed(1); }

            // ---- 1G personal estimator ----
            // The user's application date + mode persist in localStorage so the
            // tentative outcome recomputes from the LATEST cron row on every
            // load - the estimate tracks the moving lag automatically.




            // "plan" allows future dates only, "applied" today-or-past. Native
            // min/max grey out invalid days in the picker; a stored value left
            // invalid by a mode switch is cleared so the estimate resets.

            // A buffer is the one number a visa applicant adds for themselves: the
            // lag is a mean, so padding the estimate by 0–12 weeks is a choice,
            // not a rule. It persists beside the date and never changes the data.



            // Processing-date advancement line: x = observation date,
            // y = ISD processing date. Dots + first/last labels, no deps.
            // Weekly-average lag bars: one bar per ISO week (Mon-Sun) showing
            // the mean lag of that week's observations. Weekly bins absorb the
            // day-to-day sawtooth (lag climbs while ISD stalls, then drops
            // when it jumps) and never interpolate across archive gaps - a
            // week with no observations simply has no bar.

            /* Average lag per week, as the design system's analytics-chart.
               The grouped SVG this replaces drew bars, a regression line and a
               marker for the visitor's saved week; the bars are now a line with
               one tooltip per week (observations included), which is what the
               weekly means actually are - a continuous series, not categories. */

            // Same visual language as the 1G page (hero, cards, history) over
            // data/work_permits.json, with per-category pills. Lighter than
            // 1G: no estimator or projections panel (yet).

            function trackerCardHTML(id, icon, title, desc, meta, metaId, accent) {
                return '<button type="button" class="tracker-card tracker-row' + (accent ? ' ' + accent : '') + '" data-tracker="' + id + '">' +
                    '<span class="tracker-row-copy"><span class="tracker-title">' + title + '</span>' +
                    '<span class="tracker-desc">' + desc + '</span></span>' +
                    '<span class="tracker-row-meta"><span class="tracker-meta" id="' + metaId + '" aria-live="polite">' + meta + '</span>' +
                    '<span class="tracker-cta">Open →</span></span></button>';
            }

            // ===== Landing-page sections =====
            // Everything below is only used by renderLandingPage(). Each
            // section paints independently: a failed fetch can never stop the
            // landing page (or the tracker behind it) from rendering.
            var _landingDataRequested = false;
            // The served homepage contains the landing hero. Capture it before
            // the first render so returning to Home can rebuild the same markup
            // without this file keeping a second copy that can drift.
            var _landingHeroHTML = (function() {
                var hero = root.querySelector('.landing-wrap[data-landing-hero]');
                return hero ? hero.outerHTML : '';
            })();
            // The served homepage's static summary is the only New Delhi count
            // available before the preview request resolves. Keep it as the
            // tracker shell's page-meta so the largest text paints with the
            // first paint instead of after a slow data load (field LCP p95
            // 4.3 s on direct tracker entries).
            var VISA_STATIC_META = (function() {
                var el = root.querySelector('[data-live-summary]');
                var match = el ? el.textContent.trim().match(/^([\d,]+) New Delhi decisions in the latest official file/) : null;
                return match ? match[1] + ' New Delhi decisions in the latest file' : '';
            })();
            function visaPageMetaHTML() {
                var lead = previewMeta && previewMeta.total
                    ? previewMeta.total.toLocaleString() + ' New Delhi decisions in the latest file'
                    : VISA_STATIC_META || (cache && cache.length
                        ? cache.length.toLocaleString() + ' New Delhi rows on record'
                        : 'New Delhi decisions in the latest file');
                return lead + ' · The six-office search below uses each office’s latest file';
            }
            var _homepageViewTracked = false;
            var _embassyManifest = null;
            var _pwaPromptBound = false;

            function initLandingComponents() {
                try { updateLandingStats(); } catch (e) { console.warn('stats:', e); }
                try { renderCommunityWaitTimes(); } catch (e) { console.warn('community:', e); }
                try { renderRecentDecisionsFeed(); } catch (e) { console.warn('recent:', e); }
                try { setupPWAInstallButton(); } catch (e) { console.warn('pwa:', e); }
                try { initCalendarComponents(); } catch (e) { console.warn('calendar:', e); }

                // The stats/recent sections need the visa history.
                // Fetch it in the background after first paint so the landing
                // page stays instant, then repaint just those sections.
                if (!_landingDataRequested && (!cache || !cache.length)) {
                    _landingDataRequested = true;
                    loadPreview().then(function() {
                        if (activeTracker !== 'home') return;
                        try { updateLandingStats(); } catch (e) { /* noop */ }
                        try { renderRecentDecisionsFeed(); } catch (e) { /* noop */ }
                    }).catch(function() { /* offline: empty states are fine */ });
                }
            }

            function initCalendarComponents() {
                if (!window.ShadcnCalendar) return;
                document.querySelectorAll('input[type="date"][data-calendar]').forEach(function(input) {
                    if (input._calendarInitialized) return;
                    input._calendarInitialized = true;
                    new window.ShadcnCalendar(input, {
                        onSelect: function(date) {
                            input.value = date.toISOString().split('T')[0];
                            input.dispatchEvent(new Event('change', { bubbles: true }));
                        },
                        initialDate: input.value ? new Date(input.value) : new Date(),
                        minDate: input.min,
                        maxDate: input.max
                    });
                });
            }

            function updateLandingStats() {
                var real = realRows(cache || []);
                var approved = real.filter(function(r) { return r._status === 'accepted'; }).length;
                var rate = real.length ? (approved / real.length * 100).toFixed(1) + '%' : '\u2014';

                var decisionsEl = document.getElementById('stat-decisions');
                var approvalEl = document.getElementById('stat-approval');
                var approvalSampleEl = document.getElementById('stat-approval-sample');
                var updatedEl = document.getElementById('stat-updated');

                if (decisionsEl) {
                    decisionsEl.textContent = real.length ? real.length.toLocaleString() : '\u2014';
                }
                if (approvalEl) approvalEl.textContent = rate;
                if (approvalSampleEl) {
                    approvalSampleEl.textContent = real.length
                        ? 'of ' + real.length.toLocaleString() + ' decisions'
                        : 'No decisions yet';
                }
                if (updatedEl) updatedEl.textContent = '\u2014';

                // Count + freshness come from the tiny meta file, so this fills
                // in even while the full history is still downloading.
                Promise.all([
                    loadVisaCount().catch(function() { return null; }),
                    visaMeta()
                ]).then(function(res) {
                    var n = res[0], meta = res[1];
                    if (decisionsEl && n) decisionsEl.textContent = n.toLocaleString();
                    if (updatedEl && meta && meta.lastRunAt) {
                        updatedEl.innerHTML = newDelhiTimeNode(meta.lastRunAt, 'full');
                    }
                });

                var visaEl = document.getElementById('visa-meta');
                if (visaEl && cache && cache.length) {
                    var nd = (_embassyManifest || []).filter(function(office) { return office.slug === 'new-delhi'; })[0];
                    // The preview holds ten rows, not the file total. Prefer the
                    // manifest count, then the preview's own total, and only use
                    // the loaded rows when this is the complete history.
                    var count = nd ? Number(nd.decisions) || 0 : (previewMeta && Number(previewMeta.total)) || real.length;
                    visaEl.textContent = count.toLocaleString('en-IE') + ' decisions' +
                        (nd && nd.report_date ? ' · report ' + lookupFormatDate(nd.report_date) : ' on record');
                }
            }

            function paintLandingCoverageSummary(offices) {
                var el = document.getElementById('landing-overview-meta');
                if (!el) return;
                var newDelhi = null;
                var latestCheck = '';
                (offices || []).forEach(function(office) {
                    var fresh = office.freshness || {};
                    if (office.slug === 'new-delhi') newDelhi = office;
                    var check = fresh.last_success_at || office.fetched_at || office.as_of || '';
                    if (check && String(check) > String(latestCheck)) latestCheck = check;
                });
                var ndFresh = (newDelhi && newDelhi.freshness) || {};
                var latestDecision = String(ndFresh.latest_decision_date || '').slice(0, 10);
                var decisionLabel = latestDecision ? lookupFormatDate(latestDecision) : '';
                var check = ndFresh.last_success_at || (newDelhi && newDelhi.fetched_at) || latestCheck;
                var checkLabel = check ? lookupFormatChecked(check) : '';
                el.innerHTML = (decisionLabel
                    ? 'Latest New Delhi decision ' + escapeHtml(decisionLabel)
                    : 'Recent New Delhi decisions') +
                    (checkLabel ? ' · Last office file check ' + checkLabel : '') + '.';
            }

            // Community-reported wait times for embassy visas. The JSON is an
            // array of { tracker, applied, decided, visa_type? } rows.
            function renderCommunityWaitTimes() {
                var container = document.getElementById('community-wait-section');
                if (!container) return;

                fetch('data/community_timelines.json', { cache: 'no-store' })
                    .then(function(r) { return r.ok ? r.json() : null; })
                    .then(function(data) {
                        var rows = Array.isArray(data) ? data : ((data && data.timelines) || []);
                        rows = rows.filter(function(r) {
                            return (!r.tracker || r.tracker === 'visa') && r.applied && r.decided;
                        });

                        if (!rows.length) {
                            container.innerHTML = '<h3 class="landing-h3">Community wait times</h3>' +
                                '<p class="note2">No community timelines shared yet. ' +
                                '<a href="/contact#share-timeline">Share yours</a> to help others plan.</p>';
                            return;
                        }

                        var byType = {};
                        rows.forEach(function(r) {
                            var type = r.visa_type || 'All visa types';
                            if (!byType[type]) byType[type] = [];
                            var diff = (new Date(r.decided) - new Date(r.applied)) / 86400000;
                            if (diff > 0 && diff < 500) byType[type].push(diff);
                        });

                        var html = '<h3 class="landing-h3">Community wait times <span class="note2">(self-reported)</span></h3>' +
                            '<div class="wait-times-table"><table class="results-table"><thead><tr>' +
                            '<th scope="col">Visa type</th><th scope="col">Median</th>' +
                            '<th scope="col">25th percentile</th><th scope="col">75th percentile</th>' +
                            '<th scope="col">Reports</th></tr></thead><tbody>';
                        var any = false;
                        Object.keys(byType).sort().forEach(function(type) {
                            var days = byType[type].sort(function(a, b) { return a - b; });
                            if (days.length < 3) return;
                            any = true;
                            var median = days[Math.floor(days.length / 2)];
                            var p25 = days[Math.floor(days.length * 0.25)];
                            var p75 = days[Math.floor(days.length * 0.75)];
                            html += '<tr><td>' + escapeHtml(type) + '</td>' +
                                '<td><strong>' + median + ' days</strong></td>' +
                                '<td>' + p25 + ' days</td>' +
                                '<td>' + p75 + ' days</td>' +
                                '<td>' + days.length + '</td></tr>';
                        });
                        if (!any) {
                            html += '<tr><td colspan="5" class="note2">Not enough reports yet ' +
                                '(at least 3 per visa type are needed).</td></tr>';
                        }
                        container.innerHTML = html + '</tbody></table></div>';
                    })
                    .catch(function() {
                        container.innerHTML = '<h3 class="landing-h3">Community wait times</h3>' +
                            '<p class="note2">Unable to load community data.</p>';
                    });
            }

            function renderRecentDecisionsFeed() {
                var container = document.getElementById('recent-decisions-section');
                if (!container) return;

                var real = realRows(cache || []);
                if (!real.length) {
                    container.innerHTML = '<p class="note2">' + (cache === null || cache === undefined
                            ? 'Loading the latest published decisions\u2026'
                            : 'No decisions published yet.') + '</p>';
                    return;
                }

                var recent = real.slice(0, 4);
                var html = '<div class="table-wrap"><table class="results-table landing-recent-table"><caption>Newest New Delhi decisions, newest first.</caption><thead><tr>' +
                    '<th scope="col">Decision date</th><th scope="col">Application number</th>' +
                    '<th scope="col">Decision</th><th scope="col">Office</th>' +
                    '</tr></thead><tbody>';
                recent.forEach(function(r) {
                    html += '<tr>' +
                        '<td class="mono"><time datetime="' + escapeHtml(r.date) + '">' + escapeHtml(humanDate(r.date)) + '</time></td>' +
                        '<td class="mono">' + escapeHtml(r.irl) + '</td>' +
                        '<td><span class="pill ' + (r._pillClass || 'amber') + '">' +
                        escapeHtml(r.decision || '-') + '</span></td>' +
                        '<td>' + escapeHtml(officeName(r.embassy || 'new-delhi')) + '</td>' +
                        '</tr>';
                });
                container.innerHTML = html + '</tbody></table></div>';
                ensureScrollableFocusable();
            }

            function setupPWAInstallButton() {
                if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return;

                // The post-search nudge has no dedicated button in the markup,
                // so bind the browser event even when #pwa-install-btn is absent.
                if (!_pwaPromptBound) {
                    _pwaPromptBound = true;
                    window.addEventListener('beforeinstallprompt', function(e) {
                        e.preventDefault();
                        window._visaInstallPrompt = e;
                        var liveBtn = document.getElementById('pwa-install-btn');
                        if (liveBtn) liveBtn.hidden = false;
                    });
                }

                var btn = document.getElementById('pwa-install-btn');
                if (!btn) return;
                var deferredPrompt = null;
                btn.hidden = true;

                btn.addEventListener('click', function(e) {
                    e.preventDefault();
                    deferredPrompt = window._visaInstallPrompt;
                    if (deferredPrompt) {
                        deferredPrompt.prompt();
                        deferredPrompt.userChoice.then(function(result) {
                            if (result.outcome === 'accepted') console.log('PWA installed');
                            window._visaInstallPrompt = null;
                            deferredPrompt = null;
                            btn.hidden = true;
                        });
                    } else {
                        // Browsers without an install prompt simply do not show
                        // the control; an alert would be an implementation detail.
                        btn.hidden = true;
                    }
                });
            }

async function renderLandingPage() {
                document.title = 'Ireland Visa Decisions Today — All 6 Offices';
                if (!_homepageViewTracked) {
                    _homepageViewTracked = true;
                    trackConversion('homepage_view', 'landing');
                }
                // The build serves the homepage with a data-rich title (newest
                // official file date and decision count). Restore it after the
                // generic fallback so a return to the landing tab keeps it.
                if (LANDING_TITLE) document.title = LANDING_TITLE;
                // Paint the cards IMMEDIATELY with placeholder stats - never
                // block on the network. Each card's meta line fills in as its
                // own fetch resolves (both are small static files, so this is
                // fast; the full visa history still loads on tracker entry).
                // Clicking a card works from the first paint.
                var sectionsHTML =
                    '<section class="landing-answer" aria-labelledby="landing-answer-title">' +
                    '<h2 id="landing-answer-title">What this page answers</h2>' +
                    '<ul><li><strong>Is my number published?</strong> Search the latest official files from all six offices.</li>' +
                    '<li><strong>What did each office publish?</strong> See the newest file date and counts.</li>' +
                    '<li><strong>How do I hear about a new decision?</strong> Set a free Telegram alert.</li></ul>' +
                    '</section>' +
                    '<div class="tracker-grid" aria-label="Trackers">' +
                    trackerCardHTML('visa', 'plane', 'Visa decisions',
                        'Search published decisions from six offices by application number.', 'Loading…', 'visa-meta', '') +
                    trackerCardHTML('1g', 'stamp', 'Stamp 1G processing',
                        'ISD processing date, current lag and a date estimate.', 'Loading…', 'g1-meta', 'g1') +
                    trackerCardHTML('permits', 'briefcase', 'Employment permits',
                        'DETE queue by permit category, with the current lag.', 'Loading…', 'permits-meta', 'permits') +
                    '</div>' +
                    '<nav class="landing-guides" aria-label="Help and next steps">' +
                    '<h2>Not sure what happens next?</h2>' +
                    '<ul>' +
                    '<li><a href="/after-approval"><strong>I was approved</strong><span>Passport, visa dates and what to check</span></a></li>' +
                    '<li><a href="/after-refusal"><strong>I was refused</strong><span>What the decision does and does not say</span></a></li>' +
                    '<li><a href="/missing-decision"><strong>My number is not listed</strong><span>Why a decision may be absent, and when to check again</span></a></li>' +
                    '<li><a href="/find-my-office"><strong>Which office handled it?</strong><span>Match your receipt to the right office</span></a></li>' +
                    '</ul></nav>' +
                    '<p class="landing-alert-line"><strong>Free decision alerts.</strong> Get a free Telegram message the day your number is published. No account, no fee. <a href="/visa?tab=alerts">Set up alerts</a>.</p>' +
                    '<section class="landing-overview" aria-labelledby="landing-overview-title">' +
                    '<div class="landing-overview-head"><div>' +
                    '<h2 id="landing-overview-title">Latest New Delhi decisions</h2>' +
                    '<p class="note2" id="landing-overview-meta">Checking the latest office files…</p>' +
                    '</div><a href="/visa?tab=history&amp;view=daily">Daily summaries</a></div>' +
                    '<div id="recent-decisions-section" class="landing-recent"></div>' +
                    '<p class="note2 landing-overview-foot">Newest rows in the New Delhi tracker, including observations after the latest official file. <a href="/status">See every office’s latest report and check time</a>.</p>' +
                    '</section>' +
                    '<div class="landing-foot">Source: official Irish visa office reports. Updated when the offices publish.</div>';
                // The served homepage already paints the hero and its H1, so
                // keep that subtree and swap only the static long-form summary
                // for the live sections. Destroying and rebuilding the H1 here
                // is what restarted LCP and produced the 2.7s lab samples.
                var staticFallback = root.querySelector('[data-landing-static]');
                var staticHero = root.querySelector('.landing-wrap[data-landing-hero]');
                var landingMetaMap = null;

                function paintLandingMeta(map) {
                    _embassyManifest = Object.keys(map).map(function(slug) { return map[slug]; });
                    var nd = map['new-delhi'];
                    var visaCard = document.getElementById('visa-meta');
                    if (nd && visaCard) {
                        visaCard.textContent = (Number(nd.decisions) || 0).toLocaleString('en-IE') +
                            ' decisions' + (nd.report_date ? ' · report ' + lookupFormatDate(nd.report_date) : '');
                    }
                    paintLandingFreshness();
                    refreshOfficeSelects();
                    paintLandingCoverageSummary(_embassyManifest);
                    paintLookupCoverageLine(map);
                }

                function bindLandingCards() {
                    var cards = root.querySelectorAll('.tracker-card');
                    for (var i = 0; i < cards.length; i++) {
                        cards[i].addEventListener('click', function() {
                            setTracker(this.getAttribute('data-tracker'));
                        });
                    }
                }

                function insertLandingSections() {
                    if (!staticFallback || !staticHero || !staticFallback.isConnected) return;
                    staticFallback.remove();
                    staticHero.insertAdjacentHTML('beforeend', sectionsHTML);
                    bindLandingCards();
                    if (landingMetaMap) paintLandingMeta(landingMetaMap);
                }

                // Removing the long article above .office-directory moves every
                // section below it. On a slow phone or Safari that can happen
                // after the reader has scrolled into the office directory, which
                // is the 0.716-0.747 CLS bucket in the field data. Swap only when
                // the directory is still below the viewport; otherwise keep the
                // real article and try again when the reader returns to the top.
                function landingCanSwap() {
                    if ((window.scrollY || 0) > 2) return false;
                    // .latest-official is the first section after main; checking
                    // .office-directory skipped it and removed the article while
                    // latest-official was still on screen on tall viewports.
                    var below = root.querySelector('.latest-official');
                    return !below || below.getBoundingClientRect().top >=
                        (window.innerHeight || 0);
                }

                if (staticFallback && staticHero) {
                    if (landingCanSwap()) {
                        insertLandingSections();
                    } else {
                        var settleLanding = function() {
                            if (!landingCanSwap()) return;
                            window.removeEventListener('scroll', settleLanding);
                            window.removeEventListener('resize', settleLanding);
                            insertLandingSections();
                        };
                        window.addEventListener('scroll', settleLanding, { passive: true });
                        window.addEventListener('resize', settleLanding);
                    }
                } else if (_landingHeroHTML) {
                    // A later visit to Home has no static hero left; rebuild it
                    // from the markup captured before the first render.
                    root.innerHTML = _landingHeroHTML;
                    var rebuiltHero = root.querySelector('.landing-wrap');
                    if (rebuiltHero) rebuiltHero.insertAdjacentHTML('beforeend', sectionsHTML);
                    else root.innerHTML = sectionsHTML;
                    bindLandingCards();
                } else {
                    root.innerHTML = sectionsHTML;
                    bindLandingCards();
                }
                var landingOffice = document.getElementById('landing-office');
                if (landingOffice) {
                    landingOffice.value = homeSearchOffice === 'all' ||
                        WATCH_OFFICES.indexOf(homeSearchOffice) !== -1 ? homeSearchOffice : 'all';
                }
                loadOfficeLookupMeta().then(function(map) {
                    if (activeTracker !== 'home') return;
                    landingMetaMap = map;
                    paintLandingMeta(map);
                }).catch(function() {
                    paintLandingFreshnessUnavailable();
                    var meta = document.getElementById('landing-overview-meta');
                    if (meta) meta.innerHTML = 'Office check times are unavailable right now. <a href="/status">Open data status</a>.';
                });
                var landingInput = document.getElementById('landing-q');
                if (landingInput) {
                    landingInput.addEventListener('input', function() {
                        tidyLookupInput(this);
                        paintSearchFormat(this, '[data-landing-search-format]');
                        if (this.value.trim()) trackSearchStarted('landing');
                    });
                    // Focus the field so arriving from a search result does not
                    // need a click first. Touch devices keep their keyboard down.
                    if (document.body.dataset.env !== 'touch' && !homeSearchTerm.trim()) {
                        try { landingInput.focus({ preventScroll: true }); } catch (error) { landingInput.focus(); }
                    }
                }
                var lform = document.getElementById('landing-search');
                if (lform) lform.addEventListener('submit', function(e) {
                    e.preventDefault();
                    var q = document.getElementById('landing-q');
                    tidyLookupInput(q);
                    homeSearchTerm = q ? q.value.trim() : '';
                    if (!homeSearchTerm) {
                        if (q) q.focus();
                        return;
                    }
                    var selectedOffice = document.getElementById('landing-office');
                    homeSearchOffice = selectedOffice &&
                        (selectedOffice.value === 'all' || WATCH_OFFICES.indexOf(selectedOffice.value) !== -1)
                        ? selectedOffice.value : 'all';
                    activeTab = 'search';
                    trackApplicationSearch(homeSearchTerm, 'landing_' + homeSearchOffice, homeSearchOffice);
                    saveRecentSearch(homeSearchTerm);
                    setTracker('visa');
                });
                // Count only - the full visa fetch happens on tracker entry
                // (with its own skeleton + snapshot fallback), so landing
                // stays instant no matter how large the history grows.
                Promise.all([
                    loadVisaCount(),
                    loadG1Data(),
                    loadPermitsData()
                ]).then(function(res) {
                    if (activeTracker !== 'home') return;
                    var n = res[0], grows = res[1] || [], prows = res[2] || [];
                    var el = document.getElementById('visa-meta');
                    if (el) el.textContent = n
                        ? n.toLocaleString() + ' decisions' +
                          ((_embassyManifest || []).filter(function(office) { return office.slug === 'new-delhi'; })[0]
                            ? ' · report ' + lookupFormatDate((_embassyManifest || []).filter(function(office) { return office.slug === 'new-delhi'; })[0].report_date)
                            : '')
                        : 'Awaiting data';
                    var g1 = document.getElementById('g1-meta');
                    // A carried-forward row copies the last date because the
                    // page could not be read. It is a placeholder, not an
                    // observation, so it cannot drive this card or its count.
                    var g1Verified = grows.filter(function(row) {
                        return row && !row.carried_forward &&
                            String(row.category || '1G').toUpperCase() === '1G';
                    });
                    var g1row = null;
                    for (var gi = 0; gi < g1Verified.length; gi++) {
                        if (!g1row || g1Verified[gi].run_date >= g1row.run_date) g1row = g1Verified[gi];
                    }
                    if (g1) g1.textContent = g1row
                        ? 'Processing ' + fmtG1Date(g1row.processing_date) +
                          ' \u00b7 ' + g1row.lag_days + 'd lag (~' + fmtLagMonths(g1row.lag_days) + ' mo) \u00b7 verified ' + fmtG1Date(g1row.run_date) +
                          ' \u00b7 ' + g1Verified.length + ' verified observations'
                        : 'Awaiting first verified observation';
                    var pm = document.getElementById('permits-meta');
                    if (pm) {
                        // Slowest queue among the latest observation day.
                        var plast = null;
                        for (var pi = prows.length - 1; pi >= 0; pi--) {
                            if (pi < prows.length - 1 && prows[pi].run_date !== prows[prows.length - 1].run_date) break;
                            if (!plast || prows[pi].lag_days > plast.lag_days) plast = prows[pi];
                        }
                        pm.textContent = plast
                            ? 'Slowest queue: ' + plast.category + ' at ' + fmtG1Date(plast.processing_date) +
                              ' (' + plast.lag_days + 'd lag)'
                            : 'Awaiting first observation';
                    }
                });
                // Initialize new landing page components
                initLandingComponents();
                ensureScrollableFocusable();
            }

            // Initial mount: build the task header and tab bar, then delegate all
            // tab-content rendering to the same painter used by switchTab().
            async function render() {
                // Landing + trackers own their skeleton/load/paint cycle and
                // return early - everything below is the visa tracker.
                if (activeTracker === 'home') { await renderLandingPage(); return; }
                if (activeTracker === '1g') { await renderG1Page(); return; }
                if (activeTracker === 'permits') { await renderPermitsPage(); return; }
                document.title = 'Visa Decision Search - Six Offices | Irish Visa Decision Tracker';
                var initialTab = activeTab;
                // /visa ships this shell in the served HTML so the search copy
                // and form are the first paint. Hydrate it; never replace it.
                var hasStaticShell = root.getAttribute('data-tracker-shell') === 'visa';
                if (!hasStaticShell) root.innerHTML =
                    BREADCRUMB_HTML +
                    '<div class="page-title-block visa-page-title">' +
                    '<h1>Visa decisions</h1>' +
                    '<p class="page-task">Search published decisions from six Irish offices by application number.</p>' +
                    '<p class="page-meta">' + visaPageMetaHTML() + '</p>' +
                    '</div>' +
                    '<div id="site-freshness-banner" class="site-freshness is-checking" role="status"><p class="site-freshness-current">Checking office report freshness…</p></div>' +
                    '<nav class="navpills" aria-label="Visa tracker sections">' + TABS.map(function(tab) {
                        return '<button type="button" class="navpill" data-tab="' + tab.id + '">' +
                            tab.label + '</button>';
                    }).join('') + '</nav>' +
                    '<div class="navpills-mobile">' +
                    '<label for="tracker-section">Section</label>' +
                    '<select id="tracker-section" aria-label="Visa tracker section">' +
                    TABS.map(function(tab) {
                        return '<option value="' + tab.id + '">' + tab.label + '</option>';
                    }).join('') + '</select></div>' +
                    '<div id="tab-body"></div>' +
                    '<button class="scroll-top-btn" id="scroll-top-btn" title="Back to top" aria-label="Back to top">↑</button>';

                TABS.forEach(function(tab) {
                    var pill = root.querySelector('.navpill[data-tab="' + tab.id + '"]');
                    pill.addEventListener('click', function() {
                        // Re-selecting the current tab should not rebuild a large
                        // result surface (and should not create a long INP).
                        if (tab.id === activeTab) return;
                        switchTab(tab.id);
                    });
                });
                var sectionSelect = root.querySelector('#tracker-section');
                if (sectionSelect) {
                    sectionSelect.addEventListener('change', function() {
                        if (this.value === activeTab) return;
                        switchTab(this.value);
                    });
                }
                syncTabControls(activeTab);

                // The shell above is the LCP-bearing paint. Start the preview
                // request now, but paint the search tab's form before waiting:
                // waiting made the form copy a 3.4 s LCP on a slow preview
                // (field: p.page-meta 4.3 s, #tab-body p.note 4.5 s).
                var previewPromise = loadPreview();
                if (activeTab === 'search') {
                    paintTabBody('search', cache || [], { loading: true });
                } else {
                    var earlyBody = document.getElementById('tab-body');
                    if (earlyBody) {
                        earlyBody.setAttribute('aria-busy', 'true');
                        earlyBody.innerHTML = '<div class="skel-wrap" aria-hidden="true">' +
                            '<div class="skel skel-row" style="width:70%"></div>' +
                            '<div class="skel skel-row" style="width:55%"></div>' +
                            '<div class="skel skel-row" style="width:65%"></div>' +
                            '</div>';
                    }
                }
                loadMeta(); // health card / reconciliation / closures (non-blocking)
                loadOfficeLookupMeta().then(function(map) {
                    paintHomeFreshness();
                    paintSiteFreshnessBanner();
                    refreshOfficeSelects();
                    paintLookupCoverageLine(map);
                }).catch(function() { /* the coverage line falls back to raw rows */ });

                if (activeTab !== 'search') {
                    if (!dataComplete && (activeTab === 'history' || activeTab === 'saved')) await loadData();
                    if (!tabsModule()) {
                        try { await ensureTabs(); } catch (error) { /* paintTabBody shows the error state */ }
                    }
                }
                // Only the search tab needs the preview's ten rows. History and
                // Saved have already loaded the full data; waiting for a slow
                // preview held a complete table behind a request it did not
                // need. Search still waits because the preview is its first paint.
                // Restore the preview fallback only when the full history failed:
                // a successful preview must fill History/Saved then, otherwise
                // the page would claim no decisions were recorded.
                if (activeTab === 'search' || (dataLoadError && !dataComplete)) await previewPromise;
                // A tab click during the await owns the body now. Do not paint
                // the old tab over it, and do not rebuild the search form after
                // the reader has started typing into it.
                if (activeTracker !== 'visa' || activeTab !== initialTab) {
                    markVisited();
                    return;
                }
                var metaEl = root.querySelector('.page-title-block .page-meta');
                if (metaEl) metaEl.textContent = visaPageMetaHTML();
                if (activeTab === 'search') {
                    // Replace the loading state with the real lower section once
                    // the preview (or the preview's full-data fallback) lands.
                    // Preserve a value/focus the reader gave the input while the
                    // request was in flight; a rebuild must not clear it.
                    var searchInput = document.getElementById('home-search');
                    var searchValue = searchInput ? searchInput.value : homeSearchTerm;
                    var searchHadFocus = !!searchInput && document.activeElement === searchInput;
                    paintTabBody('search', cache || []);
                    var nextSearchInput = document.getElementById('home-search');
                    if (nextSearchInput) {
                        nextSearchInput.value = searchValue;
                        if (homeSearchTerm.trim()) {
                            try { paintSearchFormat(nextSearchInput, '[data-home-search-format]'); } catch (error) { /* non-blocking */ }
                        }
                        if (searchHadFocus) {
                            nextSearchInput.focus();
                            nextSearchInput.setSelectionRange(nextSearchInput.value.length, nextSearchInput.value.length);
                        }
                    }
                } else {
                    paintTabBody(activeTab, cache || []);
                }
                markVisited();

            }

            root.setAttribute('data-theme', theme);
            applyChrome();
            document.addEventListener('visa:themechange', function (event) {
                theme = event.detail && event.detail.theme === 'dark' ? 'dark' : 'light';
                root.setAttribute('data-theme', theme);
                applyChrome();
            });

            // Browser back/forward restores the tracker, tab and filters from
            // the URL. A tracker change needs a full render (different page),
            // a tab/filter change reuses the in-place switchTab().
            window.addEventListener('popstate', function() {
                const s = readUrlState();
                if (s.tracker !== activeTracker) {
                    activeTracker = s.tracker;
                    activeTab = s.tab;
                    activeView = s.view;
                    homeSearchTerm = s.q;
                    homeSearchOffice = s.office;
                    pastDateFilter = s.date;
                    render();
                    return;
                }
                if (s.tab === activeTab && s.view === activeView && s.q === homeSearchTerm &&
                    s.office === homeSearchOffice && s.date === pastDateFilter) return;
                activeTab = s.tab;
                activeView = s.view;
                homeSearchTerm = s.q;
                homeSearchOffice = s.office;
                pastDateFilter = s.date;
                switchTab(activeTab, { noUrl: true });
            });

            migrateWatchlist();
            window.addEventListener('storage', function(e) {
                if (e.key !== 'visa-watchlist') return;
                paintWatchlist();
            });
            document.addEventListener('click', function(e) {
                var target = e.target && e.target.closest ? e.target : null;
                if (!target) return;
                var push = target.closest('[data-watch-notify-push]');
                if (push) {
                    e.preventDefault();
                    handleWatchNotifyPush(push);
                    return;
                }
                var install = target.closest('[data-pwa-install]');
                if (install) {
                    e.preventDefault();
                    promptPWAInstall(install.getAttribute('data-pwa-source') || 'post_search');
                    return;
                }
                var dismissInstall = target.closest('[data-pwa-dismiss]');
                if (dismissInstall) {
                    e.preventDefault();
                    var nudge = dismissInstall.closest('[data-pwa-install-nudge]');
                    if (nudge) nudge.remove();
                    return;
                }
                var telegram = target.closest('[data-watch-notify-telegram]');
                if (!telegram) return;
                e.preventDefault();
                openAlertForResult(
                    telegram.getAttribute('data-watch-notify-telegram'),
                    telegram.getAttribute('data-watch-notify-telegram-office'),
                    'watch_notify',
                    telegram
                );
            });

            // Explicit bridge for the lazy tab chunk. Getters keep it on the
            // current page state instead of a stale copy captured at load time.
            window.__IVT_TABS_CTX__ = {
                get activeView() { return activeView; }, set activeView(value) { activeView = value; },
                get cache() { return cache; }, set cache(value) { cache = value; },
                get dataLoadError() { return dataLoadError; }, set dataLoadError(value) { dataLoadError = value; },
                get dataVersion() { return dataVersion; }, set dataVersion(value) { dataVersion = value; },
                get _embassyManifest() { return _embassyManifest; }, set _embassyManifest(value) { _embassyManifest = value; },
                get officeWatchData() { return officeWatchData; }, set officeWatchData(value) { officeWatchData = value; },
                get officeWatchPromises() { return officeWatchPromises; }, set officeWatchPromises(value) { officeWatchPromises = value; },
                get pastDateFilter() { return pastDateFilter; }, set pastDateFilter(value) { pastDateFilter = value; },
                get pastLayoutCache() { return pastLayoutCache; }, set pastLayoutCache(value) { pastLayoutCache = value; },
                get pastPageSize() { return pastPageSize; }, set pastPageSize(value) { pastPageSize = value; },
                get pastRowsCache() { return pastRowsCache; }, set pastRowsCache(value) { pastRowsCache = value; },
                get pastStatusFilter() { return pastStatusFilter; }, set pastStatusFilter(value) { pastStatusFilter = value; },
                get pastVisibleLimit() { return pastVisibleLimit; }, set pastVisibleLimit(value) { pastVisibleLimit = value; },
                get staleAt() { return staleAt; }, set staleAt(value) { staleAt = value; },
                get activeTracker() { return activeTracker; }, set activeTracker(value) { activeTracker = value; },
                get g1ActiveRows() { return g1ActiveRows; }, set g1ActiveRows(value) { g1ActiveRows = value; },
                get g1Cache() { return g1Cache; }, set g1Cache(value) { g1Cache = value; },
                get permitsCache() { return permitsCache; }, set permitsCache(value) { permitsCache = value; },
                ALERT_FORM_HTML: ALERT_FORM_HTML,
                breadcrumbHTML: trackerBreadcrumb,
                MIN_SUBMIT_MS: MIN_SUBMIT_MS,
                TIMELINES_1G_FORM_HTML: TIMELINES_1G_FORM_HTML,
                OFFICE_ARCHIVE_PREFIX: OFFICE_ARCHIVE_PREFIX,
                WATCH_LIMIT: WATCH_LIMIT,
                WATCH_OFFICES: WATCH_OFFICES,
                WATCH_OFFICE_NAMES: WATCH_OFFICE_NAMES,
                addWatchItem: addWatchItem,
                cleanWatchlist: cleanWatchlist,
                disableWatchPush: disableWatchPush,
                displayLocale: displayLocale,
                escapeHtml: escapeHtml,
                fmtG1Date: fmtG1Date,
                fmtLagMonths: fmtLagMonths,
                getDatasetModel: getDatasetModel,
                getWatchSeen: getWatchSeen,
                getWatchlist: getWatchlist,
                humanDate: humanDate,
                loadG1Data: loadG1Data,
                loadPermitsData: loadPermitsData,
                lookupFormatDate: lookupFormatDate,
                normalizeIRL: normalizeIRL,
                paintCommunityBox: paintCommunityBox,
                placeholderNote: placeholderNote,
                preloadRow: preloadRow,
                rememberWatchSeen: rememberWatchSeen,
                removeWatchItem: removeWatchItem,
                root: root,
                showHero: showHero,
                renderDailySummary: renderDailySummary,
                renderRowsProgressive: renderRowsProgressive,
                safetyNoticeHTML: safetyNoticeHTML,
                saveWatchSeen: saveWatchSeen,
                saveWatchlist: saveWatchlist,
                timeNode: timeNode,
                trackConversion: trackConversion,
                updateWatchItemPush: updateWatchItemPush,
                watchChangeFor: watchChangeFor,
                watchNotifyChooserHTML: watchNotifyChooserHTML,
                watchRowMatches: watchRowMatches,
            };
            render();

            // Service Worker registration (was in index-sw.js)
            if ('serviceWorker' in navigator) {
                var refreshing = false;
                var hadController = Boolean(navigator.serviceWorker.controller);

                // A new worker takes control immediately. Reload once so an already-open
                // page does not keep running the old deployment's scripts.
                navigator.serviceWorker.addEventListener('controllerchange', function () {
                    if (!hadController || refreshing) return;
                    refreshing = true;
                    window.location.reload();
                });

                // This file is loaded in the deferred bundle, which can run after the load
                // event. Register immediately in that case instead of waiting forever.
                function registerWorker() {
                    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
                        .then(function (registration) { return registration.update(); })
                        .catch(function () {});
                }
                if (document.readyState === 'complete') registerWorker();
                else window.addEventListener('load', registerWorker, { once: true });
            }

        })();
