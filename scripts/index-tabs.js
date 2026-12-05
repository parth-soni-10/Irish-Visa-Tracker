/* Tab-only UI. The core bundle keeps search and the result card; this file is
 * requested the first time History, Alerts, Saved or Tools is opened. Every
 * core binding it uses is read through the explicit context object below, so
 * the module cannot capture a stale copy of the page state. */
(function (ctx) {
  'use strict';

  // ---- renderChecklistLayout ----
function renderChecklistLayout() {
                return '<div class="checklist-layout">' +
                    '<h2 class="checklist-title">Document Checklist Generator</h2>' +
                    '<p class="checklist-sub">Generate a personalized document checklist for your Irish visa application.</p>' +
                    ctx.safetyNoticeHTML() +
                    '<form id="checklist-form" class="checklist-form" novalidate>' +
                    '<div class="checklist-field"><label for="cl-visa-type">Visa type <span class="required">*</span></label>' +
                    '<select id="cl-visa-type" name="visa_type" required>' +
                    '<option value="">Select visa type&hellip;</option>' +
                    '<option value="study">Study</option>' +
                    '<option value="work">Work</option>' +
                    '<option value="visit">Visit</option>' +
                    '<option value="family">Family</option>' +
                    '<option value="transit">Transit</option>' +
                    '<option value="research">Research</option>' +
                    '</select></div>' +
                    '<div class="checklist-field"><label for="cl-embassy">Visa office <span class="required">*</span></label>' +
                    '<select id="cl-embassy" name="embassy" required>' +
                    '<option value="new-delhi">New Delhi</option>' +
                    '<option value="beijing">Beijing</option>' +
                    '<option value="dublin">Dublin</option>' +
                    '<option value="abu-dhabi">Abu Dhabi</option>' +
                    '<option value="abuja">Abuja</option>' +
                    '<option value="ankara">Ankara</option>' +
                    '</select></div>' +
                    '<div class="checklist-field"><label for="cl-age">Applicant age</label>' +
                    '<input type="number" id="cl-age" name="age" min="0" max="120" placeholder="e.g. 25"></div>' +
                    '<div class="checklist-field"><label for="cl-nationality">Nationality</label>' +
                    '<input type="text" id="cl-nationality" name="nationality" placeholder="e.g. India"></div>' +
                    '<div class="checklist-field"><label for="cl-duration">Intended stay (months)</label>' +
                    '<input type="number" id="cl-duration" name="duration_months" min="1" max="120" placeholder="e.g. 24"></div>' +
                    '<div class="checklist-field checklist-conditional" data-checklist-for="work" hidden><label for="cl-permit-type">Work permit type</label>' +
                    '<select id="cl-permit-type" name="permit_type">' +
                    '<option value="">Not applicable</option>' +
                    '<option value="critical_skills">Critical Skills</option>' +
                    '<option value="general">General</option>' +
                    '<option value="intra_company">Intra-company transfer</option>' +
                    '<option value="contractor">Contractor</option>' +
                    '<option value="sport_cultural">Sport/Cultural</option>' +
                    '</select></div>' +
                    '<div class="checklist-field checklist-conditional" data-checklist-for="work" hidden><label for="cl-regulated">Regulated profession?</label>' +
                    '<select id="cl-regulated" name="regulated_profession">' +
                    '<option value="">No</option>' +
                    '<option value="true">Yes</option>' +
                    '</select></div>' +
                    '<button class="btn" type="submit" id="checklist-submit">Generate Checklist</button>' +
                    '<div class="note" id="checklist-status" aria-live="polite"></div>' +
                    '</form>' +
                    '<div id="checklist-result" class="checklist-result" hidden></div>' +
                    '</div>';
            }

  // ---- updateChecklistConditionalFields ----
function updateChecklistConditionalFields() {
                var visa = document.getElementById('cl-visa-type');
                var isWork = visa && visa.value === 'work';
                document.querySelectorAll('[data-checklist-for="work"]').forEach(function(field) {
                    field.hidden = !isWork;
                });
            }

  // ---- wireChecklistForm ----
function wireChecklistForm() {
                var form = document.getElementById('checklist-form');
                if (!form) return;
                var visaSelect = document.getElementById('cl-visa-type');
                if (visaSelect) visaSelect.addEventListener('change', updateChecklistConditionalFields);
                updateChecklistConditionalFields();
                form.addEventListener('submit', async function(e) {
                    e.preventDefault();
                    var btn = document.getElementById('checklist-submit');
                    var status = document.getElementById('checklist-status');
                    var resultDiv = document.getElementById('checklist-result');
                    btn.disabled = true;
                    status.textContent = 'Generating checklist\u2026';
                    status.style.color = 'var(--ink)';
                    var fd = new FormData(form);
                    var body = {};
                    for (var pair of fd) { if (pair[1]) body[pair[0]] = pair[1]; }
                    try {
                        var res = await fetch('/api/checklist', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body)
                        });
                        var data = await res.json();
                        if (res.ok) {
                            renderChecklistResult(data, resultDiv);
                            status.textContent = 'Checklist generated.';
                            status.style.color = 'var(--green)';
                        } else {
                            status.textContent = data.error || 'Failed to generate checklist.';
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

  // ---- renderChecklistResult ----
function renderChecklistResult(data, container) {
                container.hidden = false;
                var html = '<h3>Your Document Checklist</h3>' + ctx.safetyNoticeHTML();
                var checklist = data && data.checklist;
                var groups = [];
                if (checklist && typeof checklist === 'object') {
                    if (Array.isArray(checklist.mandatory) && checklist.mandatory.length) {
                        groups.push({ title: 'Mandatory documents', items: checklist.mandatory, badge: 'Required' });
                    }
                    var conditional = Array.isArray(checklist.conditional)
                        ? checklist.conditional.filter(function(item) { return item.applicable !== false; })
                        : [];
                    if (conditional.length) {
                        groups.push({ title: 'Conditional documents', items: conditional, badge: 'If applicable' });
                    }
                    if (Array.isArray(checklist.embassy_specific) && checklist.embassy_specific.length) {
                        groups.push({ title: 'Office-specific requirements', items: checklist.embassy_specific, badge: 'Required' });
                    }
                }

                var total = groups.reduce(function(sum, group) { return sum + group.items.length; }, 0);
                if (!total) {
                    html += '<p class="note2">No checklist items returned. Try a different visa type or office.</p>';
                    container.innerHTML = html;
                    return;
                }

                if (checklist && checklist.processing_time) {
                    html += '<p class="note2" style="margin:0 0 14px;">Processing time: <strong>' +
                        ctx.escapeHtml(checklist.processing_time) + '</strong></p>';
                }
                groups.forEach(function(group) {
                    html += '<h4 style="margin:16px 0 8px;">' + ctx.escapeHtml(group.title) +
                        ' <span class="badge category">' + group.items.length + '</span></h4>';
                    html += '<ul class="checklist-items">';
                    group.items.forEach(function(item) {
                        var name = item.name || item.title || item.id || 'Document';
                        var required = group.badge
                            ? ' <span class="badge required">' + ctx.escapeHtml(group.badge) + '</span>' : '';
                        var category = item.category
                            ? ' <span class="badge category">' + ctx.escapeHtml(item.category) + '</span>' : '';
                        var description = item.description
                            ? '<div class="note2" style="margin:4px 0 0;">' + ctx.escapeHtml(item.description) + '</div>' : '';
                        html += '<li><label class="checklist-item"><input type="checkbox" class="checklist-check">' +
                            '<span><strong>' + ctx.escapeHtml(name) + '</strong>' + required + category + description + '</span></label></li>';
                    });
                    html += '</ul>';
                });
                html += '<div class="checklist-result-actions"><button type="button" class="btn" id="checklist-print">Print / save as PDF</button></div>';
                container.innerHTML = html;
                var printBtn = document.getElementById('checklist-print');
                if (printBtn) printBtn.addEventListener('click', function() { window.print(); });
            }

  // ---- subviewSwitchHTML ----
function subviewSwitchHTML(name, value, choices) {
                return '<div class="view-switch" role="tablist" aria-label="' + ctx.escapeHtml(name) + '">' +
                    choices.map(function(choice) {
                        return '<button type="button" role="tab" aria-selected="' + (value === choice.id) +
                            '" class="' + (value === choice.id ? 'active' : '') + '" data-' + name + '-view="' +
                            choice.id + '">' + ctx.escapeHtml(choice.label) + '</button>';
                    }).join('') + '</div>';
            }

  // ---- renderHistoryLayout ----
function renderHistoryLayout(rows) {
                var view = ctx.activeView === 'past' ? 'past' : 'daily';
                return subviewSwitchHTML('history', view, [
                    { id: 'daily', label: 'Daily summary' },
                    { id: 'past', label: 'All decisions' }
                ]) +
                    (view === 'past' ? renderPastLayout(rows) : '<div id="daily-view">' + ctx.renderDailySummary(rows) + '</div>') +
                    '<p class="community-share-prompt">Have a timeline from your own application? <a href="/contact#share-timeline">Share it with the community</a>. It is an anecdote, not a statistical sample.</p>';
            }

  // ---- renderToolsLayout ----
function renderToolsLayout() {
                var view = ctx.activeView === 'vfs' ? 'vfs' : 'checklist';
                return subviewSwitchHTML('tools', view, [
                    { id: 'checklist', label: 'Document checklist' },
                    { id: 'vfs', label: 'VFS tracking' }
                ]) +
                    (view === 'vfs' ? renderVFSTracking() : renderChecklistLayout());
            }

  // ---- renderVFSTracking ----
function renderVFSTracking() {
                return '<div class="vfs-tracking">' +
                    '<h3>VFS Global appointments</h3>' +
                    '<p class="note2">Track an application, or open the official booking portal. VFS shows the real calendar only after sign-in.</p>' +
                    '<form id="vfs-track-form" class="vfs-track-form" novalidate>' +
                    '<div class="vfs-field"><label for="vfs-ref">Reference Number <span class="required">*</span></label>' +
                    '<input type="text" id="vfs-ref" name="reference" required placeholder="e.g. IN1234567890" pattern="[A-Z]{2}\\d{10}"></div>' +
                    '<div class="vfs-field"><label for="vfs-lname">Last Name <span class="required">*</span></label>' +
                    '<input type="text" id="vfs-lname" name="last_name" required placeholder="Your surname"></div>' +
                    '<div class="vfs-actions" style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<a class="btn" href="https://visa.vfsglobal.com/ind/en/irl/book-an-appointment" target="_blank" rel="noopener noreferrer">Open the official VFS portal</a>' +
                    '<button class="btn secondary" type="submit">Track on VFS Global</button>' +
                    '</div>' +
                    '<div class="note" id="vfs-track-status" aria-live="polite"></div>' +
                    '</form>' +
                    '<p class="note2">VFS shows appointment slots only after signing in. This tracker cannot see, hold, or book a slot.</p>' +
                    '</div>';
            }

  // ---- wireVFSTracking ----
function wireVFSTracking() {
                var form = document.getElementById('vfs-track-form');
                if (!form) return;
                form.addEventListener('submit', function(e) {
                    e.preventDefault();
                    var ref = document.getElementById('vfs-ref').value.trim();
                    var lname = document.getElementById('vfs-lname').value.trim();
                    var status = document.getElementById('vfs-track-status');
                    if (!ref || !lname) {
                        if (status) {
                            status.textContent = 'Enter both the reference number and last name.';
                            status.style.color = 'var(--red)';
                        }
                        (ref ? document.getElementById('vfs-lname') : document.getElementById('vfs-ref')).focus();
                        return;
                    }
                    var url = 'https://visa.vfsglobal.com/ind/en/irl/track-application' +
                        '?reference=' + encodeURIComponent(ref) +
                        '&lastName=' + encodeURIComponent(lname);
                    window.open(url, '_blank', 'noopener,noreferrer');
                    if (status) {
                        status.textContent = 'Opening VFS Global\u2026';
                        status.style.color = 'var(--green)';
                    }
                });
            }

  // ---- renderWatchlistLayout ----
function renderWatchlistLayout() {
                return '<div class="watch-card">' +
                    '<h3 class="watch-h3">Watch an application</h3>' +
                    '<p class="note2">Checking several applications for a group or client? Use the <a href="/bulk-tools">bulk check</a> to paste up to 100 numbers and export a dated CSV.</p>' +
                    '<p class="note2" style="margin:0 0 12px;">Saved on this device only; no account is needed. After saving, choose browser notifications for this device or Telegram alerts through the bot.</p>' +
                    '<form id="watch-add-form" novalidate>' +
                    '<div class="watch-field"><label for="watch-app-number">Application number</label>' +
                    '<input type="text" id="watch-app-number" name="application_number" required inputmode="numeric" ' +
                    'autocomplete="off" maxlength="20" placeholder="e.g. IRL2026123456"></div>' +
                    '<div class="watch-field"><label for="watch-office">Visa office</label>' +
                    '<select id="watch-office" name="embassy_slug">' +
                    ctx.WATCH_OFFICES.map(function(office) {
                        return '<option value="' + office + '">' + ctx.WATCH_OFFICE_NAMES[office] + '</option>';
                    }).join('') +
                    '</select></div>' +
                    '<div class="watch-field"><label for="watch-nickname">Nickname <span class="note2">(optional)</span></label>' +
                    '<input type="text" id="watch-nickname" name="nickname" maxlength="60" placeholder="e.g. My study visa"></div>' +
                    '<button class="btn" type="submit" id="watch-add-btn">Save to watchlist</button>' +
                    '<div class="note" id="watch-add-status" aria-live="polite"></div>' +
                    '</form>' +
                    '</div>' +
                    '<div class="watch-card">' +
                    '<h3 class="watch-h3">Saved applications</h3>' +
                    '<div class="note2" id="watch-local-status">Checking saved applications\u2026</div>' +
                    '<div class="note2" id="watch-data-note"></div>' +
                    '<div class="watch-change-summary" id="watch-change-summary" role="status" aria-live="polite" hidden></div>' +
                    '<div id="watch-local-rows"></div>' +
                    '<p class="note2" style="margin-bottom:0;">Browser notifications are per application and stay on this device. Telegram alerts require linking the bot from the Alerts tab.</p>' +
                    '</div>' +
                    '<div class="watch-card">' +
                    '<h3 class="watch-h3">Back up this list</h3>' +
                    '<p class="note2" style="margin:0 0 10px;">Download a JSON copy or restore a previous copy. The file stays on this device.</p>' +
                    '<button type="button" class="export-btn tu-btn" id="watch-export-btn">Export watchlist</button>' +
                    '<button type="button" class="export-btn tu-btn" id="watch-import-btn">Import watchlist</button>' +
                    '<input class="visually-hidden" type="file" id="watch-import-input" accept="application/json,.json" aria-label="Import watchlist JSON file">' +
                    '<div class="note" id="watch-backup-status" aria-live="polite"></div>' +
                    '</div>';
            }

  // ---- watchlistDataNote ----
function watchlistDataNote(list) {
                var hasNewDelhi = (list || []).some(function(item) {
                    return item.office === 'new-delhi';
                });
                if (!hasNewDelhi) return '';
                if (ctx.staleAt) {
                    return 'Showing cached New Delhi data from ' + ctx.timeNode(ctx.staleAt, 'short') + '. Live refresh failed.';
                }
                if (ctx.dataLoadError) return 'Live New Delhi decision data could not be loaded.';
                return '';
            }

  // ---- loadOfficeWatchData ----
function loadOfficeWatchData(office) {
                if (office === 'new-delhi') return Promise.resolve(ctx.cache || []);
                if (ctx.officeWatchData[office] && ctx.officeWatchData[office].status !== 'loading') {
                    return Promise.resolve(ctx.officeWatchData[office].rows || []);
                }
                if (ctx.officeWatchPromises[office]) return ctx.officeWatchPromises[office];
                ctx.officeWatchData[office] = { status: 'loading', rows: [] };
                ctx.officeWatchPromises[office] = fetch(ctx.OFFICE_ARCHIVE_PREFIX + office + '.json', { cache: 'no-store' })
                    .then(function(res) {
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        return res.json();
                    })
                    .then(function(payload) {
                        var decisions = Array.isArray(payload) ? payload :
                            (payload && Array.isArray(payload.decisions) ? payload.decisions : []);
                        var rows = decisions.map(function(d) {
                            return ctx.preloadRow({
                                date: d.date, irl: d.number, decision: d.decision, embassy: office
                            });
                        }).sort(function(a, b) {
                            return String(b.date).localeCompare(String(a.date));
                        });
                        var meta = !Array.isArray(payload) && payload ? {
                            source_url: payload.source_url,
                            source_name: payload.source_name,
                            report_date: payload.report_date,
                            as_of: payload.as_of,
                            fetched_at: payload.fetched_at
                        } : null;
                        ctx.officeWatchData[office] = { status: 'ready', rows: rows, meta: meta };
                    })
                    .catch(function(error) {
                        console.warn('Office watchlist data failed for ' + office + ':', error);
                        ctx.officeWatchData[office] = { status: 'error', rows: [], meta: null };
                    })
                    .finally(function() {
                        ctx.officeWatchPromises[office] = null;
                        if (document.getElementById('watch-local-rows')) {
                            paintWatchlist();
                        }
                    });
                return ctx.officeWatchPromises[office];
            }

  // ---- watchOfficeState ----
function watchOfficeState(office) {
                if (office === 'new-delhi') {
                    if (ctx.cache === null) return { status: 'loading', rows: [] };
                    if (ctx.dataLoadError && !ctx.cache.length) return { status: 'error', rows: [] };
                    return { status: 'ready', rows: ctx.cache };
                }
                if (office === 'all') {
                    // An all-office watch resolves against every archive the
                    // tracker can read. Each archive loads once and repaints the
                    // table when it arrives.
                    var rows = [];
                    var loading = false;
                    if (ctx.cache === null) loading = true;
                    else rows = rows.concat(ctx.cache || []);
                    ctx.WATCH_OFFICES.forEach(function(slug) {
                        if (slug === 'new-delhi') return;
                        var state = ctx.officeWatchData[slug];
                        if (!state) {
                            loadOfficeWatchData(slug);
                            loading = true;
                        } else if (state.status === 'loading') {
                            loading = true;
                        } else if (state.status === 'ready') {
                            rows = rows.concat(state.rows || []);
                        }
                    });
                    return { status: loading ? 'loading' : (rows.length ? 'ready' : 'error'), rows: rows };
                }
                if (!ctx.officeWatchData[office]) loadOfficeWatchData(office);
                return ctx.officeWatchData[office] || { status: 'loading', rows: [] };
            }

  // ---- paintWatchlist ----
function paintWatchlist() {
                var box = document.getElementById('watch-local-rows');
                var status = document.getElementById('watch-local-status');
                var summary = document.getElementById('watch-change-summary');
                if (!box) return;
                var list = ctx.getWatchlist();
                var note = document.getElementById('watch-data-note');
                if (note) note.textContent = watchlistDataNote(list);
                if (!list.length) {
                    if (status) status.textContent = 'No saved applications yet.';
                    if (summary) { summary.hidden = true; summary.textContent = ''; }
                    box.innerHTML = '<div class="note2">Add an application above to keep it here.</div>';
                    return;
                }
                var states = {};
                var checking = false;
                list.forEach(function(item) {
                    var state = watchOfficeState(item.office);
                    states[item.office] = state;
                    if (state.status === 'loading') checking = true;
                });
                var seen = ctx.getWatchSeen();
                var changed = 0;
                var html = '<div class="table-wrap watchlist-table-wrap"><table class="results-table"><caption>Applications saved on this device.</caption><thead><tr>' +
                    '<th scope="col">Application number</th><th scope="col">Office</th>' +
                    '<th scope="col">Nickname</th><th scope="col">Latest decision</th>' +
                    '<th scope="col">Date</th><th scope="col">Source report</th>' +
                    '<th scope="col">Last checked</th><th scope="col">&nbsp;</th>' +
                    '</tr></thead><tbody>';
                list.forEach(function(item) {
                    var state = states[item.office] || { status: 'loading', rows: [] };
                    var row = state.status === 'ready' ? state.rows.find(function(candidate) {
                        return ctx.watchRowMatches(candidate, item);
                    }) : null;
                    var decision;
                    var date = '\u2014';
                    var pill;
                    var change = row ? ctx.watchChangeFor(item, row, seen) : null;
                    if (change) changed++;
                    if (row) {
                        decision = ctx.escapeHtml(row.decision || '-');
                        date = '<time datetime="' + ctx.escapeHtml(row.date) + '">' + ctx.escapeHtml(ctx.humanDate(row.date)) + '</time>';
                        pill = '<span class="pill ' + (row._pillClass || 'amber') + '">' + decision + '</span>';
                        if (change) {
                            var previous = change.previous || {};
                            var previousDate = ctx.lookupFormatDate(previous.date);
                            pill += '<span class="watch-change-badge">New since your last visit</span>' +
                                '<span class="watch-change-detail">Previously ' +
                                ctx.escapeHtml(previous.decision || 'not listed') +
                                (previousDate ? ' on ' + ctx.escapeHtml(previousDate) : '') + '</span>';
                        }
                    } else {
                        decision = state.status === 'loading' ? 'Checking office data\u2026' :
                            state.status === 'error' ? 'Office data unavailable' : 'No decision found';
                        pill = '<span class="note2">' + decision + '</span>';
                    }
                    var allOffices = item.office === 'all';
                    var rowMeta = allOffices ? {} : (state.meta || ((ctx._embassyManifest || []).filter(function(office) {
                        return office.slug === item.office;
                    })[0] || {}));
                    var reportDate = String(rowMeta.report_date || '').slice(0, 10);
                    var reportSource = allOffices
                        ? '/reports'
                        : reportDate
                            ? '/reports/' + item.office + '/' + reportDate
                            : '/reports/' + item.office;
                    var lastChecked = rowMeta.last_success_label ||
                        (rowMeta.last_success_at ? ctx.lookupFormatDate(rowMeta.last_success_at) : '') ||
                        (rowMeta.fetched_at ? ctx.lookupFormatDate(rowMeta.fetched_at) : '') ||
                        '\u2014';
                    var pushLabel = item.push ? 'Push on' : 'Enable push';
                    var pushTitle = item.push ? 'Browser notifications are enabled' : 'Enable browser notifications';
                    html += '<tr data-office="' + ctx.escapeHtml(item.office) +
                        '" data-watch-number="' + ctx.escapeHtml(item.number) + '">' +
                        '<td class="mono">' + ctx.escapeHtml(item.number) + '</td>' +
                        '<td>' + ctx.escapeHtml(allOffices ? 'All six offices' : (ctx.WATCH_OFFICE_NAMES[item.office] || item.office)) + '</td>' +
                        '<td>' + ctx.escapeHtml(item.nickname || '\u2014') + '</td>' +
                        '<td>' + pill + '</td>' +
                        '<td>' + date + '</td>' +
                        '<td><a href="' + ctx.escapeHtml(reportSource) + '">' +
                        (allOffices ? 'All reports' : reportDate ? ctx.escapeHtml(ctx.lookupFormatDate(reportDate)) : 'Report index') + '</a></td>' +
                        '<td>' + ctx.escapeHtml(lastChecked) + '</td>' +
                        '<td>' + (allOffices
                            ? '<span class="note2">Pick one office to enable push</span>'
                            : '<button type="button" class="export-btn tu-btn" data-watch-push="' +
                                ctx.escapeHtml(item.number) + '" data-watch-office="' + ctx.escapeHtml(item.office) +
                                '" aria-pressed="' + (item.push ? 'true' : 'false') + '" title="' + pushTitle +
                                '" aria-label="' + pushLabel + ': ' + pushTitle + ' for ' + ctx.escapeHtml(item.number) + '">' + pushLabel + '</button>') +
                        ' <button type="button" class="export-btn tu-btn" data-watch-remove="' + ctx.escapeHtml(item.number) +
                        '" data-watch-office="' + ctx.escapeHtml(item.office) +
                        '" title="Remove">Remove</button></td>' +
                        '</tr>';
                    if (row) ctx.rememberWatchSeen(item, row, seen);
                });
                ctx.saveWatchSeen(seen);
                if (status) {
                    status.textContent = checking
                        ? 'Checking saved applications\u2026'
                        : list.length + ' saved application' + (list.length === 1 ? '' : 's') +
                            (changed ? ' \u00b7 ' + changed + ' changed since your last visit' : '');
                }
                if (summary) {
                    summary.hidden = false;
                    summary.textContent = changed
                        ? changed + ' saved application' + (changed === 1 ? '' : 's') +
                            ' changed since your last visit. The previous decision is shown below.'
                        : 'No changes since your last visit.';
                }
                box.innerHTML = html + '</tbody></table></div>';
                box.onclick = function(e) {
                    var pushBtn = e.target && e.target.closest ? e.target.closest('[data-watch-push]') : null;
                    if (pushBtn) {
                        var app = pushBtn.getAttribute('data-watch-push');
                        var office = pushBtn.getAttribute('data-watch-office');
                        if (typeof window.enablePushNotifications !== 'function') {
                            if (status) status.textContent = 'Browser notifications are not available.';
                            return;
                        }
                        pushBtn.disabled = true;
                        if (status) status.textContent = 'Requesting notification permission\u2026';
                        window.enablePushNotifications(app, office).then(function(result) {
                            var saved = result.ok ? ctx.updateWatchItemPush(app, office, true) : false;
                            paintWatchlist();
                            if (status) status.textContent = result.ok
                                ? (saved ? 'Browser notifications enabled for ' + app + '.'
                                    : 'Browser notifications enabled, but the setting could not be saved in this browser.')
                                : (result.error || 'Could not enable notifications.');
                        }).finally(function() { pushBtn.disabled = false; });
                        return;
                    }
                    var removeBtn = e.target && e.target.closest ? e.target.closest('[data-watch-remove]') : null;
                    if (!removeBtn) return;
                    var removal = ctx.removeWatchItem(
                        removeBtn.getAttribute('data-watch-remove'),
                        removeBtn.getAttribute('data-watch-office')
                    );
                    if (!removal.saved) {
                        if (status) status.textContent = 'Could not remove this entry from the browser.';
                        return;
                    }
                    paintWatchlist();
                    if (removal.item) {
                        ctx.disableWatchPush(removal.item);
                        if (status) status.textContent = 'Removed from this browser.';
                    }
                };
            }

  // ---- wireWatchAdd ----
function wireWatchAdd() {
                var form = document.getElementById('watch-add-form');
                if (!form || form.dataset.wired === '1') return;
                form.dataset.wired = '1';
                form.addEventListener('submit', function(e) {
                    e.preventDefault();
                    var status = document.getElementById('watch-add-status');
                    var number = ctx.normalizeIRL(form.elements['application_number'].value);
                    var office = form.elements['embassy_slug'].value;
                    var result = ctx.addWatchItem({
                        number: form.elements['application_number'].value,
                        office: office,
                        nickname: form.elements['nickname'].value.trim()
                    });
                    if (result === 'invalid') {
                        if (status) { status.textContent = 'Enter a valid application number.'; status.style.color = 'var(--red)'; }
                        return;
                    }
                    if (result === 'duplicate') {
                        if (status) { status.textContent = 'That application is already saved.'; status.style.color = ''; }
                        return;
                    }
                    if (result === 'limit') {
                        if (status) { status.textContent = 'You can save up to ' + ctx.WATCH_LIMIT + ' applications in this browser.'; status.style.color = ''; }
                        return;
                    }
                    if (result === 'save-failed') {
                        if (status) { status.textContent = 'Could not save this watchlist in this browser.'; status.style.color = 'var(--red)'; }
                        return;
                    }
                    if (status) {
                        status.innerHTML = ctx.watchNotifyChooserHTML(number, office);
                        status.style.color = '';
                    }
                    form.reset();
                    ctx.trackConversion('watchlist_added', 'watchlist');
                    paintWatchlist();
                });
            }

  // ---- watchBackupStatus ----
function watchBackupStatus(message, isError) {
                var status = document.getElementById('watch-backup-status');
                if (!status) return;
                status.textContent = message;
                status.style.color = isError ? 'var(--red)' : '';
            }

  // ---- exportWatchlist ----
function exportWatchlist() {
                var items = ctx.getWatchlist().map(function(item) {
                    return { number: item.number, office: item.office, nickname: item.nickname };
                });
                var payload = {
                    version: 1,
                    exported_at: new Date().toISOString(),
                    watchlist: items
                };
                var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                var url = URL.createObjectURL(blob);
                var link = document.createElement('a');
                link.href = url;
                link.download = 'irish-visa-watchlist-' + new Date().toISOString().slice(0, 10) + '.json';
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(function() { URL.revokeObjectURL(url); }, 0);
                watchBackupStatus('Export started.', false);
            }

  // ---- importWatchlistText ----
function importWatchlistText(text) {
                var parsed;
                try {
                    parsed = JSON.parse(text);
                } catch (e) {
                    watchBackupStatus('That file is not valid JSON.', true);
                    return;
                }
                var raw = Array.isArray(parsed) ? parsed :
                    (parsed && Array.isArray(parsed.watchlist) ? parsed.watchlist : null);
                if (!raw) {
                    watchBackupStatus('That file does not contain a watchlist.', true);
                    return;
                }
                var clean = ctx.cleanWatchlist(raw);
                if (!clean.length) {
                    watchBackupStatus('That file does not contain a valid watchlist.', true);
                    return;
                }
                var old = ctx.getWatchlist();
                var oldPush = {};
                old.forEach(function(item) { oldPush[item.office + '|' + item.number] = item.push; });
                clean.forEach(function(item) {
                    if (oldPush[item.office + '|' + item.number]) item.push = true;
                });
                if (old.length && !window.confirm('Replace this browser\'s watchlist with the imported file?')) {
                    watchBackupStatus('Import cancelled.', false);
                    return;
                }
                if (!ctx.saveWatchlist(clean)) {
                    watchBackupStatus('Could not save this watchlist in this browser.', true);
                    return;
                }
                var kept = {};
                clean.forEach(function(item) { kept[item.office + '|' + item.number] = 1; });
                old.forEach(function(item) {
                    if (!kept[item.office + '|' + item.number]) ctx.disableWatchPush(item);
                });
                paintWatchlist();
                watchBackupStatus('Imported ' + clean.length + ' application' +
                    (clean.length === 1 ? '' : 's') +
                    (raw.length > clean.length ? '. Only valid entries within the ' + ctx.WATCH_LIMIT + '-item limit were kept.' : '.'), false);
            }

  // ---- wireWatchBackup ----
function wireWatchBackup() {
                var exportBtn = document.getElementById('watch-export-btn');
                if (exportBtn && exportBtn.dataset.wired !== '1') {
                    exportBtn.dataset.wired = '1';
                    exportBtn.addEventListener('click', exportWatchlist);
                }
                var importBtn = document.getElementById('watch-import-btn');
                var input = document.getElementById('watch-import-input');
                if (!importBtn || !input || importBtn.dataset.wired === '1') return;
                importBtn.dataset.wired = '1';
                importBtn.addEventListener('click', function() { input.click(); });
                input.addEventListener('change', function() {
                    var file = input.files && input.files[0];
                    if (!file) return;
                    var reader = new FileReader();
                    reader.onload = function() {
                        importWatchlistText(String(reader.result || ''));
                        input.value = '';
                    };
                    reader.onerror = function() {
                        watchBackupStatus('Could not read that file.', true);
                        input.value = '';
                    };
                    reader.readAsText(file);
                });
            }

  // ---- renderPastLayout ----
function renderPastLayout(rows) {
                if (!rows.length) return '<div class="empty">' +
                    (ctx.dataLoadError ? 'No decisions could be loaded.' : 'No decisions recorded yet.') + '</div>';
                const cacheKey = ctx.dataVersion + '|' + ctx.pastDateFilter + '|' + ctx.pastPageSize + '|' + ctx.pastStatusFilter;
                if (ctx.pastLayoutCache && ctx.pastLayoutCache.key === cacheKey) return ctx.pastLayoutCache.html;

                const model = ctx.getDatasetModel(rows);
                const total = model.total;
                const accepted = model.accepted;
                const rejected = model.rejected;
                const avg = model.averageDaily;
                const wow = model.wow;
                const last7 = model.last7;
                const last30 = model.last30;
                const acc7 = last7 ? model.last7Accepted / last7 : null;
                const acc30 = last30 ? model.last30Accepted / last30 : null;

                const html = '<p class="note" style="margin-top:0;">This view is the interactive record. For provenance and checksums, see the <a href="/reports">report archive</a>; for analysis and caveats, see the <a href="/data-study">data study</a>.</p>' +
                    '<div class="filter-row">' +
                    '<div class="note" style="margin-top:0;">Use <a href="/visa?tab=search">Search</a> for one application number. This view is the full published history.</div>' +
                    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
                    '<label class="status-filter">Decision <select id="past-status-filter">' +
                    '<option value="all"' + (ctx.pastStatusFilter === 'all' ? ' selected' : '') + '>All</option>' +
                    '<option value="accepted"' + (ctx.pastStatusFilter === 'accepted' ? ' selected' : '') + '>Approved</option>' +
                    '<option value="rejected"' + (ctx.pastStatusFilter === 'rejected' ? ' selected' : '') + '>Refused</option>' +
                    '</select></label>' +
                    '<div class="datefilter' + (ctx.pastDateFilter ? ' has-filter' : '') + '"><label class="visually-hidden" for="past-date-filter">Filter by date</label><input type="date" id="past-date-filter" name="date" autocomplete="off" aria-label="Filter by date" value="' + ctx.escapeHtml(ctx.pastDateFilter) + '">' +
                    '<button type="button" class="clear-btn" id="past-date-clear" aria-label="Clear date filter" title="Clear date filter">\u00d7</button>' +
                    '</div>' +
                    '</div>' +
                    '</div>' +
                    '<div class="table-controls">' +
                    '<div class="note" id="past-results-count" aria-live="polite"></div>' +
                    '<label class="page-size-control">Rows per page <select id="past-page-size">' +
                    [50, 100, 250, 500].map(function(n) { return '<option value="' + n + '"' + (ctx.pastPageSize === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') +
                    '</select></label>' +
                    '<button type="button" class="export-btn" id="past-reset">Reset filters</button>' +
                    '<details class="download-menu"><summary>Download</summary><div class="download-menu-panel">' +
                    '<button type="button" class="export-btn" id="past-export" title="Download the visible rows as CSV">CSV</button>' +
                    '<button type="button" class="export-btn" id="past-export-excel" title="Download the visible rows as Excel">Excel</button>' +
                    '<button type="button" class="export-btn" id="past-export-pdf" title="Download the visible rows as PDF">PDF</button>' +
                    '</div></details>' +
                    '</div>' +
                    '<div class="table-wrap"><table class="results-table past-results-table"><caption>Published New Delhi decisions, newest first.</caption><thead><tr>' +
                    '<th scope="col">Decision date</th><th scope="col">Application number</th><th scope="col">Decision</th></tr></thead>' +
                    '<tbody id="past-rows"></tbody></table></div>' +
                    '<div id="past-show-more" class="show-more-wrap"></div>';
                ctx.pastLayoutCache = { key: cacheKey, html: html };
                return html;
            }

  // ---- paintPastRows ----
function paintPastRows() {
                var tbody = document.getElementById('past-rows');
                if (!tbody) return;
                if (tbody._sentinelObs) { tbody._sentinelObs.disconnect(); tbody._sentinelObs = null; }
                while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
                var model = ctx.getDatasetModel(ctx.cache || []);
                var filterKey = ctx.dataVersion + '|' + ctx.pastDateFilter + '|' + ctx.pastStatusFilter;
                var visible;
                if (ctx.pastRowsCache && ctx.pastRowsCache.key === filterKey) {
                    visible = ctx.pastRowsCache.rows;
                } else {
                    visible = ctx.pastDateFilter
                        ? model.real.filter(function(r) { return r.date === ctx.pastDateFilter; })
                        : model.real;
                    if (ctx.pastStatusFilter !== 'all') {
                        visible = visible.filter(function(r) { return r._status === ctx.pastStatusFilter; });
                    }
                    ctx.pastRowsCache = { key: filterKey, rows: visible };
                }
                var phNote = null;
                if (ctx.pastDateFilter && !visible.length) {
                    var dayRows = model.byDateMap.get(ctx.pastDateFilter) || [];
                    phNote = dayRows.find(function(r) { return r._placeholder; }) || null;
                }
                var countNote = document.getElementById('past-results-count');
                var shown = visible.slice(0, ctx.pastVisibleLimit);
                if (countNote) {
                    countNote.textContent = phNote
                        ? 'No decisions file for ' + ctx.humanDate(ctx.pastDateFilter)
                        : (visible.length + ' ' + (ctx.pastStatusFilter === 'all' ? 'rows' : ctx.pastStatusFilter + ' rows') +
                            (ctx.pastDateFilter ? ' for ' + ctx.humanDate(ctx.pastDateFilter) : ' total') +
                            (visible.length > shown.length ? ' \u00b7 showing ' + shown.length : ''));
                }
                var more = document.getElementById('past-show-more');
                if (more) {
                    more.innerHTML = visible.length > shown.length
                        ? '<button type="button" class="btn secondary" id="past-show-more-btn">Show more (' +
                            Math.min(ctx.pastPageSize, visible.length - shown.length) + ')</button>'
                        : '';
                }
                if (phNote) {
                    tbody.innerHTML = '<tr class="ph-row"><td class="mono"><time datetime="' + ctx.escapeHtml(phNote.date) + '">' +
                        ctx.escapeHtml(ctx.humanDate(phNote.date)) + '</time></td><td colspan="2">' + ctx.placeholderNote(phNote.decision) + '</td></tr>';
                    return;
                }
                ctx.renderRowsProgressive(tbody, shown);
            }

  // ---- alertsPushListHTML ----
function alertsPushListHTML(list) {
                if (!list.length) {
                    return '<p class="note2 alerts-push-empty">No applications saved in this browser yet. ' +
                        '<a href="/visa?tab=search">Find and save one</a> to enable push.</p>';
                }
                return '<div class="alerts-push-items">' + list.map(function(item) {
                    if (item.office === 'all') {
                        return '<div class="alerts-push-item"><div><strong class="mono">' + ctx.escapeHtml(item.number) + '</strong>' +
                            '<span class="note2">All six offices \u2014 save it with one office to enable push</span></div></div>';
                    }
                    var office = ctx.WATCH_OFFICE_NAMES[item.office] || item.office;
                    var label = item.push ? 'Push on' : 'Enable push';
                    return '<div class="alerts-push-item">' +
                        '<div><strong class="mono">' + ctx.escapeHtml(item.number) + '</strong>' +
                        '<span class="note2">' + ctx.escapeHtml(office) + '</span></div>' +
                        '<button type="button" class="export-btn tu-btn" data-alerts-push="' +
                        ctx.escapeHtml(item.number) + '" data-alerts-push-office="' + ctx.escapeHtml(item.office) +
                        '" aria-pressed="' + (item.push ? 'true' : 'false') + '">' + label + '</button>' +
                        '</div>';
                }).join('') + '</div>';
            }

  // ---- paintAlertsPush ----
function paintAlertsPush() {
                var box = document.getElementById('alerts-push-list');
                if (!box) return;
                box.innerHTML = alertsPushListHTML(ctx.getWatchlist());
                paintDeliveryStatus();
                paintOfficeWatchLinks();
                var refresh = document.querySelector('[data-delivery-refresh]');
                if (refresh) refresh.onclick = paintDeliveryStatus;
            }

  // ---- paintDeliveryStatus ----
function paintDeliveryStatus() {
                var push = document.querySelector('[data-delivery-push]');
                var saved = document.querySelector('[data-delivery-saved]');
                if (saved) saved.textContent = String((ctx.getWatchlist() || []).length);
                if (!push) return;
                if (!('Notification' in window)) {
                    push.textContent = 'Not supported in this browser';
                    return;
                }
                push.textContent = Notification.permission === 'granted'
                    ? 'Allowed'
                    : Notification.permission === 'denied'
                        ? 'Blocked in this browser'
                        : 'Not enabled yet';
            }

  // ---- paintOfficeWatchLinks ----
function paintOfficeWatchLinks() {
                var links = document.querySelectorAll('#alerts-office-links [data-office-alerts]');
                if (!links.length || !window.VisaConfig || !window.VisaConfig.load) return;
                window.VisaConfig.load().then(function(config) {
                    var bot = config && typeof config.telegram_bot_username === 'string'
                        ? config.telegram_bot_username : '';
                    if (!/^[A-Za-z0-9_]{3,64}$/.test(bot)) return;
                    var direct = document.querySelector('[data-telegram-direct]');
                    if (direct) {
                        direct.href = 'https://t.me/' + bot;
                        direct.hidden = false;
                    }
                    links.forEach(function(link) {
                        if (link.dataset.wired === '1') return;
                        link.dataset.wired = '1';
                        link.addEventListener('click', function() {
                            window.open('https://t.me/' + bot + '?start=office_' + link.getAttribute('data-office-alerts'), '_blank', 'noopener,noreferrer');
                        });
                        link.hidden = false;
                    });
                }).catch(function() {
                    /* No configured bot: the office CTAs stay hidden. */
                });
            }

  // ---- renderAlertsLayout ----
function renderAlertsLayout() {
                return ctx.safetyNoticeHTML() +
                    '<div class="alerts-channel-grid" role="note">' +
                    '<section><h3>Browser notifications</h3><p>Work on this device and this browser only. ' +
                    'Save an application first, then enable notifications for it below or in <a href="/visa?tab=saved">My applications</a>.</p></section>' +
                    '<section><h3>Telegram alerts</h3><p>Require linking this tracker to the Telegram bot. ' +
                    'Once linked, the bot can send each decision immediately or include it in a daily or weekly digest.</p>' +
                    '<p class="note2"><a data-telegram-direct href="#" hidden>Open the Telegram bot on this phone</a></p></section>' +
                    '</div>' +
                    '<section class="card alerts-sample" aria-labelledby="alerts-sample-title">' +
                    '<h3 class="readme-title" id="alerts-sample-title" style="margin-top:0;">What an alert looks like</h3>' +
                    '<p class="note2">This is an example, not a real application. An alert names the office, the application number you saved and the published outcome; it never includes your name or documents.</p>' +
                    '<div class="sample-alert" role="img" aria-label="Example alert: New Delhi, application 12345678, Approved, 4 December 2026.">' +
                    '<strong>Irish visa decision</strong>' +
                    '<span>New Delhi &middot; application 12345678</span>' +
                    '<span class="sample-alert-verdict">Approved &middot; 4 December 2026</span>' +
                    '<span class="note2">Open the tracker for the official file.</span>' +
                    '</div></section>' +
                    '<section class="card alerts-delivery" aria-labelledby="alerts-delivery-title">' +
                    '<h3 class="readme-title" id="alerts-delivery-title" style="margin-top:0;">Delivery status on this device</h3>' +
                    '<ul class="alerts-delivery-list">' +
                    '<li>Browser notifications: <strong data-delivery-push>Checking\u2026</strong></li>' +
                    '<li>Saved applications: <strong data-delivery-saved>\u2026</strong></li>' +
                    '<li>Telegram: <span data-delivery-telegram>Manage it in the bot with /digest status.</span></li>' +
                    '</ul>' +
                    '<button type="button" class="export-btn tu-btn" data-delivery-refresh>Refresh status</button>' +
                    '<details class="alerts-recover"><summary>Notifications are blocked?</summary><p>Open the browser site settings (the lock or tune icon in the address bar), allow notifications for this site, then reload and try again. Browser notifications are per device; Telegram alerts do not need this permission.</p></details>' +
                    '<p class="note2" style="margin-bottom:0;">Delivery history is kept by your browser and Telegram, not by the tracker.</p>' +
                    '</section>' +
                    '<section class="card alerts-offices" aria-labelledby="alerts-offices-title">' +
                    '<h3 class="readme-title" id="alerts-offices-title" style="margin-top:0;">Watch an office</h3>' +
                    '<p class="note2">Get one Telegram message when an office publishes a new decisions file. No application number is needed.</p>' +
                    '<div class="alerts-office-links" id="alerts-office-links">' +
                    ctx.WATCH_OFFICES.map(function(slug) {
                        return '<button type="button" class="export-btn tu-btn" data-office-alerts="' + slug + '" hidden>' + ctx.WATCH_OFFICE_NAMES[slug] + '</button>';
                    }).join('') +
                    '</div></section>' +
                    '<details class="alerts-digest-help"><summary>Telegram digest commands</summary>' +
                    '<p>The daily and weekly digest groups applications linked to the Telegram bot. Applications saved only ' +
                    'in this browser are never uploaded, so use browser notifications for those. After linking, send ' +
                    '<code>/digest weekly</code> in the bot for one grouped summary, or <code>/digest daily</code> for a ' +
                    'digest only when something changes. Add your preferred hour and IANA timezone, for example ' +
                    '<code>/digest daily 8 Europe/Dublin</code>, then use <code>/digest status</code> or ' +
                    '<code>/digest preview</code>. <code>/immediate 12345678</code> keeps one application immediate, ' +
                    '<code>/digest 12345678</code> returns it to the digest, and <code>/remove 12345678</code> stops it.</p></details>' +
                    '<div class="alerts-grid">' +
                        '<form class="card alerts-card" id="alert-form" name="telegram-alerts" novalidate style="max-width:100%;">' +
                            ctx.ALERT_FORM_HTML +
                        '</form>' +
                        '<section class="card alerts-card alerts-push-card" id="alerts-push-card" aria-labelledby="alerts-push-title">' +
                            '<h3 class="readme-title" id="alerts-push-title" style="margin-top:0;">Your alert subscriptions</h3>' +
                            '<p class="note2">These are applications saved on this device. Browser notifications arrive through this browser; Telegram subscriptions are managed inside the bot.</p>' +
                            '<div id="alerts-push-list"></div>' +
                            '<div class="note" id="alerts-push-status" role="status" aria-live="polite"></div>' +
                            '<p class="note2" style="margin-bottom:0;"><a href="/visa?tab=saved">Manage saved applications and backups</a></p>' +
                        '</section>' +
                    '</div>' +
                    '<p class="note2 alerts-help">Need to report a correction, send feedback or share your timeline? Those forms now live on <a href="/contact#feedback">Contact &amp; feedback</a>.</p>';
            }

  // ---- startTelegramAlerts ----
async function startTelegramAlerts() {
                const form = document.getElementById('alert-form');
                const statusEl = document.getElementById('alert-status');
                const btn = document.getElementById('telegram-alert-btn');
                if (!form || !statusEl || !btn) return;
                const appNumEl = form.querySelector('input[name="application_number"]');
                const embassyEl = form.querySelector('select[name="embassy"]');
                const applicationNumber = ctx.normalizeIRL(appNumEl && appNumEl.value ? appNumEl.value : '');
                const embassy = embassyEl && embassyEl.value ? embassyEl.value : '';

                if (!/^\d{6,12}$/.test(applicationNumber)) {
                    statusEl.textContent = 'Enter a 6–12 digit application number. An IRL prefix, spaces and dashes are optional.';
                    statusEl.style.color = 'var(--red)';
                    if (appNumEl) appNumEl.focus();
                    return;
                }

                btn.disabled = true;
                statusEl.textContent = 'Opening Telegram…';
                statusEl.style.color = 'var(--ink)';

                try {
                    const res = await fetch('/api/telegram/start', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ application_number: applicationNumber, embassy: embassy })
                    });
                    const data = await res.json().catch(function() { return {}; });
                    if (res.ok && data.url) {
                        window.open(data.url, '_blank', 'noopener');
                        ctx.trackConversion('alert_telegram_opened', 'alerts');
                        statusEl.textContent = 'Press Start in Telegram to finish linking ' + applicationNumber + '.';
                        statusEl.style.color = 'var(--green)';
                        if (data.token && typeof window.__IVT_TELEGRAM_POLL__ === 'function') {
                            window.__IVT_TELEGRAM_POLL__(data.token, applicationNumber, 'alerts', embassy, statusEl);
                        }
                    } else {
                        statusEl.textContent = '❌ ' + (data.error || 'Telegram alerts are not available yet.');
                        statusEl.style.color = 'var(--red)';
                    }
                } catch (err) {
                    statusEl.textContent = '❌ Network error. Please try again.';
                    statusEl.style.color = 'var(--red)';
                } finally {
                    btn.disabled = false;
                }
            }

  // ---- renderG1TimelineForm ----
function renderG1TimelineForm() {
                return '<form class="card" id="time-form-1g" name="timelines-1g" novalidate style="max-width:100%;">' +
                    ctx.TIMELINES_1G_FORM_HTML +
                '</form>';
            }

  // ---- submitTimeline ----
async function submitTimeline() {
                // The embassy-visa timeline form now lives on /contact. This
                // function remains for the separate Stamp 1G form.
                const appliedEl = document.getElementById('time-applied-1g');
                const decidedEl = document.getElementById('time-decided-1g');
                const outcomeEl = document.getElementById('time-outcome-1g');
                const status = document.getElementById('time-status-1g');
                const btn = document.getElementById('time-submit-1g');
                const formId = 'time-form-1g';
                if (!appliedEl || !decidedEl || !outcomeEl || !status || !btn) return;

                const applied = appliedEl.value, decided = decidedEl.value;
                const today = new Date().toISOString().slice(0, 10);
                if (!applied || !decided) {
                    status.textContent = 'Please fill in both dates.';
                    (applied ? decidedEl : appliedEl).focus();
                    return;
                }
                if (applied > decided || decided > today || applied < '2020-01-01') {
                    status.textContent = 'Those dates don\u2019t look right - applied must come first and decided can\u2019t be in the future.';
                    return;
                }
                btn.disabled = true;
                status.textContent = 'Submitting\u2026';
                const startedAt = Date.now();
                try {
                    const body = new URLSearchParams({
                        'form-name': 'timelines-1g',
                        'bot-field': '',
                        tracker: '1g',
                        applied: applied,
                        decided: decided,
                        outcome: outcomeEl.value
                    });
                    const res = await fetch(window.location.pathname, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const remaining = ctx.MIN_SUBMIT_MS - (Date.now() - startedAt);
                    if (remaining > 0) await new Promise(r => setTimeout(r, remaining));
                    const form = document.getElementById(formId);
                    if (form) form.innerHTML =
                        '<div class="sugg-success" role="status">' +
                        '<div class="sugg-success-title">Thanks - timeline shared!</div>' +
                        '<div class="sugg-success-text">It appears in the community stats after the nightly sync.</div>' +
                        '<button class="btn" type="button" id="time-again-1g">Share another</button></div>';
                    const again = document.getElementById('time-again-1g');
                    if (again) again.addEventListener('click', function() {
                        const f = document.getElementById(formId);
                        if (!f) return;
                        f.innerHTML = ctx.TIMELINES_1G_FORM_HTML;
                        f.addEventListener('submit', function(e) { e.preventDefault(); submitTimeline(); });
                    });
                } catch (err) {
                    status.textContent = 'Could not submit. Try again.';
                } finally {
                    btn.disabled = false;
                }
            }

  // ---- g1Categories ----
function g1Categories(rows) {
                var seen = {}, out = [];
                (rows || []).forEach(function(r) {
                    var c = r.category || '1G';
                    if (!seen[c]) { seen[c] = 1; out.push(c); }
                });
                return out;
            }

  // ---- g1RowsFor ----
function g1RowsFor(rows, cat) {
                return (rows || []).filter(function(r) { return (r.category || '1G') === cat; });
            }

  // ---- g1VerifiedRows ----
function g1VerifiedRows(rows) {
                // A carried-forward row copies the last date because the page
                // could not be read; it is not an observation and must not drive
                // the lag, the fit or the ETA.
                return (rows || []).filter(function(r) { return !r.carried_forward; });
            }

  // ---- g1StoredCategory ----
function g1StoredCategory(rows) {
                var cats = g1Categories(rows);
                if (!cats.length) return '1G';
                try {
                    var saved = localStorage.getItem('stamp1g-category') || '';
                    if (saved && cats.indexOf(saved) !== -1) return saved;
                } catch (e) { /* private mode */ }
                return cats.indexOf('1G') !== -1 ? '1G' : cats[0];
            }

  // ---- g1ToDay ----
function g1ToDay(iso) {
                var p = String(iso).split('-');
                return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000;
            }

  // ---- g1FromDay ----
function g1FromDay(n) {
                return new Date(Math.round(n) * 86400000).toISOString().slice(0, 10);
            }

  // ---- g1LinReg ----
function g1LinReg(pts) {
                var n = pts.length, i, sx = 0, sy = 0;
                for (i = 0; i < n; i++) { sx += pts[i].x; sy += pts[i].y; }
                var mx = sx / n, my = sy / n, sxx = 0, sxy = 0;
                for (i = 0; i < n; i++) { sxx += (pts[i].x - mx) * (pts[i].x - mx); sxy += (pts[i].x - mx) * (pts[i].y - my); }
                if (!sxx) return null;
                var slope = sxy / sxx;
                return { slope: slope, intercept: my - slope * mx };
            }

  // ---- computeG1Projections ----
function computeG1Projections(rows) {
                rows = g1VerifiedRows(rows);
                if (!rows || !rows.length) return { ok: false, count: 0 };
                if (rows.length < 2) {
                    // Thin history: assume the queue keeps a 1:1 pace
                    // (constant lag) rather than inventing a trend from a
                    // single point. Recomputed properly once history grows.
                    var only = rows[0];
                    var todayStr0 = new Date().toISOString().slice(0, 10);
                    var remaining0 = g1ToDay(todayStr0) - g1ToDay(only.processing_date);
                    var eta0 = Math.max(0, Math.ceil(remaining0));
                    return {
                        ok: true, fallback: true, count: 1,
                        first: only, latest: only, todayStr: todayStr0,
                        rateWeek: 7, recentWeek: 7,
                        remaining: remaining0, etaDays: eta0,
                        etaDate: g1FromDay(g1ToDay(todayStr0) + eta0),
                        ahead: [14, 28, 56, 84].map(function(d) {
                            return { days: d, proc: g1FromDay(g1ToDay(only.processing_date) + d) };
                        }),
                        lagDelta: 0
                    };
                }
                var pts = rows.map(function(r) { return { x: g1ToDay(r.run_date), y: g1ToDay(r.processing_date) }; });
                var all = g1LinReg(pts);
                if (!all) return { ok: false, count: rows.length };
                var recentPts = pts.slice(-Math.min(10, pts.length));
                var recent = g1LinReg(recentPts) || all;
                var latest = rows[rows.length - 1];
                var first = rows[0];
                var todayStr = new Date().toISOString().slice(0, 10);
                var remaining = g1ToDay(todayStr) - g1ToDay(latest.processing_date);
                var slope = recent.slope;
                // Slope <= ~0 means stalled (or regressing) - no finite ETA.
                var etaDays = slope > 0.005 ? Math.max(0, Math.ceil(remaining / slope)) : null;
                var ahead = [14, 28, 56, 84].map(function(d) {
                    return { days: d, proc: g1FromDay(g1ToDay(latest.processing_date) + slope * d) };
                });
                return {
                    ok: true,
                    count: rows.length,
                    first: first,
                    latest: latest,
                    todayStr: todayStr,
                    rateWeek: all.slope * 7,
                    recentWeek: slope * 7,
                    remaining: remaining,
                    etaDays: etaDays,
                    etaDate: etaDays === null ? null : g1FromDay(g1ToDay(todayStr) + etaDays),
                    ahead: ahead,
                    lagDelta: latest.lag_days - first.lag_days
                };
            }

  // ---- g1StoredDate ----
function g1StoredDate() {
                try { return (localStorage.getItem('stamp1g-apply-date') || '').slice(0, 10); }
                catch (e) { return ''; }
            }

  // ---- g1StoredMode ----
function g1StoredMode() {
                try { return localStorage.getItem('stamp1g-apply-mode') === 'plan' ? 'plan' : 'applied'; }
                catch (e) { return 'applied'; }
            }

  // ---- g1SaveEstimate ----
function g1SaveEstimate() {
                try {
                    var input = document.getElementById('g1-apply-date');
                    var v = input ? input.value : '';
                    if (v) localStorage.setItem('stamp1g-apply-date', v);
                    else localStorage.removeItem('stamp1g-apply-date');
                } catch (e) { /* private mode */ }
            }

  // ---- g1TodayLocal ----
function g1TodayLocal() {
                var d = new Date();
                return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
                    '-' + String(d.getDate()).padStart(2, '0');
            }

  // ---- g1ShiftLocal ----
function g1ShiftLocal(iso, delta) {
                var p = String(iso).split('-');
                var d = new Date(+p[0], +p[1] - 1, +p[2]);
                d.setDate(d.getDate() + delta);
                return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
                    '-' + String(d.getDate()).padStart(2, '0');
            }

  // ---- applyG1DateBounds ----
function applyG1DateBounds() {
                var input = document.getElementById('g1-apply-date');
                if (!input) return;
                var today = g1TodayLocal();
                if (g1StoredMode() === 'plan') {
                    input.min = g1ShiftLocal(today, 1);
                    input.removeAttribute('max');
                    if (input.value && input.value <= today) { input.value = ''; g1SaveEstimate(); }
                } else {
                    input.max = today;
                    input.removeAttribute('min');
                    if (input.value && input.value > today) { input.value = ''; g1SaveEstimate(); }
                }
            }

  // ---- paintG1Estimate ----
function paintG1Estimate() {
                var box = document.getElementById('g1-estimate');
                if (!box) return;
                var input = document.getElementById('g1-apply-date');
                var entered = input ? input.value : '';
                var rows = ctx.g1ActiveRows.length ? ctx.g1ActiveRows : (ctx.g1Cache || []);
                if (!rows.length) {
                    box.innerHTML = '<span class="note2">Estimates appear once the cron records its first observation.</span>';
                    return;
                }
                if (!entered) {
                    box.innerHTML = '<span class="note2">Enter your date above - your estimate appears here and refreshes with every cron run.</span>';
                    return;
                }
                var verified = g1VerifiedRows(rows);
                var latest = verified[verified.length - 1];
                if (!latest) {
                    box.innerHTML = '<span class="note2">No verified observation yet - today\u2019s row is carried forward, so no lag is confirmed.</span>';
                    return;
                }
                var mode = g1StoredMode();
                var when = mode === 'plan' ? 'Apply on ' + ctx.fmtG1Date(entered) : 'Applied ' + ctx.fmtG1Date(entered);
                if (entered <= latest.processing_date) {
                    box.innerHTML = '<div class="g1-estimate">' + when +
                        ' - ISD is already processing <strong>' + ctx.fmtG1Date(latest.processing_date) +
                        '</strong>, past your date. Your outcome may already be decided.</div>';
                    return;
                }
                var buffer = g1StoredBuffer();
                var tentative = g1FromDay(g1ToDay(entered) + latest.lag_days + buffer * 7);
                var inDays = Math.round(g1ToDay(tentative) - g1ToDay(new Date().toISOString().slice(0, 10)));
                box.innerHTML = '<div class="g1-estimate">' + when +
                    ' \u2192 tentative outcome around <strong>' + ctx.fmtG1Date(tentative) + '</strong> (in ~' + inDays + ' days)' +
                    ' <span class="pill blue">last verified lag ' + latest.lag_days + 'd (~' + ctx.fmtLagMonths(latest.lag_days) + ' mo) \u00b7 ' + ctx.fmtG1Date(latest.run_date) + '</span>' +
                    (buffer ? ' <span class="pill">+' + buffer + 'w buffer</span>' : '') + '</div>' +
                    '<div class="note2" style="margin-top:6px;">Your date + the last verified lag' +
                    (buffer ? ' + your ' + buffer + '-week buffer' : '') +
                    ', recalculated automatically when new observations arrive.</div>';
            }

  // ---- g1StoredBuffer ----
function g1StoredBuffer() {
                try {
                    var n = parseInt(localStorage.getItem('stamp1g-buffer'), 10);
                    return isFinite(n) ? Math.max(0, Math.min(12, n)) : 0;
                } catch (e) { return 0; }
            }

  // ---- paintG1Buffer ----
function paintG1Buffer() {
                var input = document.getElementById('g1-buffer-input');
                if (!input) return;
                input.value = String(g1StoredBuffer());
                if (input.dataset.wired === '1') return;
                input.dataset.wired = '1';
                input.addEventListener('change', function () {
                    var n = parseInt(input.value, 10);
                    n = isFinite(n) ? Math.max(0, Math.min(12, n)) : 0;
                    input.value = String(n);
                    try { localStorage.setItem('stamp1g-buffer', String(n)); } catch (e) { /* private mode */ }
                    paintG1Estimate();
                });
            }

  // ---- g1StoredExpiry ----
function g1StoredExpiry() {
                try { return (localStorage.getItem('stamp1g-expiry') || '').slice(0, 10); }
                catch (e) { return ''; }
            }

  // ---- paintG1Expiry ----
function paintG1Expiry() {
                var box = document.getElementById('g1-expiry');
                if (!box) return;
                var input = document.getElementById('g1-expiry-date');
                var expiry = input ? input.value : '';
                if (!expiry) {
                    box.innerHTML = '<span class="note2">Add your IRP expiry above for a renewal countdown.</span>';
                    return;
                }
                var today = new Date().toISOString().slice(0, 10);
                box.innerHTML = '<div class="g1-estimate">' + irpWindowHTML(expiry, today) + '</div>';
            }

  // ---- irpWindowHTML ----
function irpWindowHTML(expiryISO, todayISO) {
                if (!expiryISO) return '';
                var ms = Date.parse(expiryISO + 'T00:00:00') - Date.parse(todayISO + 'T00:00:00');
                if (!isFinite(ms)) return '';
                var left = Math.round(ms / 86400000);
                if (left < 0) {
                    return 'Expired ' + Math.abs(left) + ' days ago - renew now if you haven\u2019t.';
                }
                if (left <= 84) {
                    return '12-week window is <strong>OPEN</strong> - apply now (' + left + ' days left).';
                }
                var opens = new Date(Date.parse(expiryISO + 'T00:00:00') - 84 * 86400000);
                var label = opens.toLocaleDateString(ctx.displayLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
                return '12-week window opens <strong>' + label + '</strong> (' + left + ' days left).';
            }

  // ---- g1WeekKey ----
function g1WeekKey(iso) {
                var p = String(iso).split('-');
                var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
                var mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
                return mon.toISOString().slice(0, 10);
            }

  // ---- renderG1LagChart ----
function renderG1LagChart(rows) {
                rows = g1VerifiedRows(rows);
                var host = document.getElementById('g1-lag');
                if (!host) return;
                
                var weeks = [];
                var byWeek = {};
                rows.forEach(function(r) {
                    var k = g1WeekKey(r.run_date);
                    if (!byWeek[k]) { byWeek[k] = { sum: 0, n: 0 }; weeks.push(k); }
                    byWeek[k].sum += r.lag_days;
                    byWeek[k].n += 1;
                });
                var points = weeks.map(function(k) {
                    var p = String(k).split('-');
                    var label = (+p[2]) + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+p[1] - 1];
                    return { label: label, value: +(byWeek[k].sum / byWeek[k].n).toFixed(1), note: byWeek[k].n + ' obs' };
                });
                
                function draw() {
                    if (window.AnalyticsChart) {
                        AnalyticsChart.render(host, points, {
                            label: 'average lag',
                            format: function(v) { return v.toFixed(1) + ' days'; }
                        });
                    } else {
                        // analytics-chart.js loads with defer; wait for it
                        setTimeout(draw, 50);
                    }
                }
                draw();
            }

  // ---- renderG1Layout ----
function renderG1Layout(rows, cats, activeCat) {
                cats = cats && cats.length ? cats : ['1G'];
                activeCat = activeCat || '1G';
                var verified = g1VerifiedRows(rows);
                var carried = rows.length - verified.length;
                var meta = !rows.length ? 'Awaiting data' :
                    (verified.length
                        ? verified.length + ' verified observation' + (verified.length === 1 ? '' : 's') + ' on record'
                        : 'No verified observations yet') +
                    (carried ? ' \u00b7 ' + carried + ' carried-forward day' + (carried === 1 ? '' : 's') : '');
                var head = ctx.breadcrumbHTML('Stamp 1G') +
                    '<div class="page-title-block">' +
                    '<h1>Stamp ' + ctx.escapeHtml(activeCat) + ' processing</h1>' +
                    '<p class="page-task">The application date ISD is processing, the current lag, and a date estimate.</p>' +
                    '<p class="page-meta">' + meta + '</p>' +
                    '</div>';
                if (!rows.length) {
                    return head +
                        '<div class="empty">No observations recorded yet. The daily job writes to <code>data/stamp_1g.json</code> - check back after its first run.</div>';
                }
                var catPills = cats.length > 1
                    ? '<div class="category-tabs" id="g1-cats" role="group" aria-label="Stamp category">' +
                      cats.map(function(c) {
                          return '<button type="button" class="recent-chip mode-chip' + (c === activeCat ? ' active' : '') +
                              '" data-cat="' + ctx.escapeHtml(c) + '" aria-pressed="' + (c === activeCat) + '">' + ctx.escapeHtml(c) + '</button>';
                      }).join('') + '</div>'
                    : '';
                var proj = computeG1Projections(rows);
                // The cards speak for the newest verified read, and say which
                // read that was, so a carried-forward day cannot appear as a
                // confirmed lag.
                var latest = verified[verified.length - 1];
                var checked = latest ? ctx.fmtG1Date(latest.run_date) : '';
                var cards = '<div class="cards">' +
                    '<div class="card"><div class="label"><i data-lucide="calendar-check"></i>ISD processing date</div><div class="value">' + (latest ? ctx.fmtG1Date(latest.processing_date) : '-') + '</div>' +
                    (latest ? '<div class="note2">from the verified ' + checked + ' read</div>' : '') + '</div>' +
                    '<div class="card"><div class="label"><i data-lucide="hourglass"></i>Last verified lag</div><div class="value">' +
                    (latest ? latest.lag_days + ' days <span style="font-size:13px;font-weight:600;">(~' + ctx.fmtLagMonths(latest.lag_days) + ' mo)</span>' : '-') + '</div>' +
                    (latest ? '<div class="note2">verified ' + checked + '</div>' : '') + '</div>' +
                    '<div class="card"><div class="label"><i data-lucide="trending-up"></i>Advancement rate</div><div class="value">' +
                    (proj.ok ? proj.recentWeek.toFixed(1) + ' <span style="font-size:13px;font-weight:600;">days/week</span>' : '-') + '</div></div>' +
                    '<div class="card"><div class="label"><i data-lucide="flag"></i>ETA to today</div><div class="value">' +
                    (proj.ok && proj.etaDate ? ctx.fmtG1Date(proj.etaDate) + ' <span style="font-size:13px;font-weight:600;">(in ~' + proj.etaDays + 'd)</span>' : (proj.ok ? 'Stalled' : '-')) + '</div>' +
                    (proj.ok && latest ? '<div class="note2">from verified observations, last ' + checked + '</div>' : '') + '</div>' +
                    '</div>';
                var projHtml;
                if (!proj.ok) {
                    projHtml = '';
                } else {
                    var pace = proj.fallback ? 'Early estimate - only one observation so far; assuming the queue keeps a 1:1 pace until more history arrives.' :
                        proj.recentWeek >= 6.5 ? 'On pace - the queue is roughly keeping up with new applications.' :
                        proj.recentWeek > 0.5 ? 'Moving, but slower than real time - the backlog is growing.' :
                        'Stalled - the processing date is barely moving.';
                    projHtml = '<div class="g1-chart"><h3><i data-lucide="chart-line" style="width:15px;height:15px;vertical-align:-2px;"></i> Projections</h3>' +
                        '<div class="note2">Linear fit of processing-date advancement. Overall: <strong>' + proj.rateWeek.toFixed(1) +
                        ' days/week</strong> · Recent (last ' + Math.min(10, proj.count) + '): <strong>' + proj.recentWeek.toFixed(1) +
                        ' days/week</strong>. ' + pace + '</div>' +
                        '<div class="table-wrap" style="margin-top:12px;"><table class="results-table"><thead><tr><th>Milestone</th><th>Projected processing date</th></tr></thead><tbody>' +
                        '<tr><td>Today (' + proj.todayStr + ')</td><td><span class="pill blue">' + proj.remaining + ' days to clear</span></td></tr>' +
                        (proj.etaDate
                            ? '<tr><td>Reaches today in ~' + proj.etaDays + ' days</td><td><strong>' + ctx.fmtG1Date(proj.etaDate) + '</strong></td></tr>'
                            : '<tr><td>Catch-up ETA</td><td>Stalled at current pace</td></tr>') +
                        proj.ahead.map(function(a) {
                            return '<tr><td class="mono">+' + a.days + ' days</td><td class="mono">' + ctx.fmtG1Date(a.proc) + '</td></tr>';
                        }).join('') +
                        '</tbody></table></div></div>';
                }
                var chart = '<div class="g1-chart"><h3>Lag over time</h3>' +
                    '<div class="g1-lag" id="g1-lag" data-ac-label="average lag"></div>' +
                    '<div class="note2">Weekly mean of the verified observations in <code>data/stamp_1g.json</code>.</div></div>';
                var historyLimit = 120;
                var orderedHistory = rows.slice().reverse();
                var histRows = orderedHistory.slice(0, historyLimit).map(function(r) {
                    // A carried-forward row has no fresh read behind it: say so,
                    // so the plateau is not read as a checked day.
                    var carried = '';
                    if (r.carried_forward) {
                        // An estimate names the read it copies, so a plateau in
                        // this table says which day it is still standing on.
                        carried = r.estimate_from
                            ? ' <span class="small-note">estimated from ' + r.estimate_from + '</span>'
                            : ' <span class="small-note">last checked, not re-read</span>';
                    }
                    return '<tr><td class="mono">' + r.run_date + '</td><td class="mono">' + r.processing_date + carried +
                        '</td><td>' + r.lag_days + '</td><td>' + r.lag_weeks.toFixed(2) + '</td></tr>';
                }).join('');
                var histNote = orderedHistory.length > historyLimit
                    ? '<p class="small-note">Showing the ' + historyLimit + ' most recent observations of ' + orderedHistory.length +
                        '. The full series is in <a href="data/stamp_1g.json"><code>stamp_1g.json</code></a>.</p>'
                    : '';
                var hist = '<div class="table-wrap"><table class="results-table"><thead><tr><th>Observed</th><th>ISD processing date</th><th>Lag (days)</th><th>Lag (weeks)</th></tr></thead>' +
                    '<tbody>' + histRows + '</tbody></table></div>' + histNote;
                var note = '<div class="readme"><h3 class="readme-title">How this tracker works</h3>' +
                    '<p>Every day, an automated job reads the ISD renewal page, finds each stamp category\u2019s processing date, and appends one row per category to ' +
                    '<a href="data/stamp_1g.json" target="_blank" rel="noopener"><code>data/stamp_1g.json</code></a> in this repo. The rate and ETA above are a straight-line fit through that history - not a promise.</p></div>';
                var storedDate = g1StoredDate();
                var storedMode = g1StoredMode();
                var storedExpiry = g1StoredExpiry();
                var estimatorHtml = '<div class="g1-chart"><h3>Your application</h3>' +
                    '<div class="note2">When did you apply - or when do you plan to? Your tentative outcome date updates itself as the lag moves.</div>' +
                    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px;">' +
                    '<span class="g1-mode segmented">' +
                    '<button type="button" class="recent-chip mode-chip' + (storedMode === 'applied' ? ' active' : '') + '" data-mode="applied" aria-pressed="' + (storedMode === 'applied') + '">I applied</button>' +
                    '<button type="button" class="recent-chip mode-chip' + (storedMode === 'plan' ? ' active' : '') + '" data-mode="plan" aria-pressed="' + (storedMode === 'plan') + '">I plan to apply</button>' +
                    '</span>' +
                    '<div class="datefilter"><label class="visually-hidden" for="g1-apply-date">Application date</label>' +
                    '<input type="date" id="g1-apply-date" autocomplete="off" aria-label="Your application date" value="' + ctx.escapeHtml(storedDate) + '">' +
                    '<button type="button" class="clear-btn" id="g1-apply-clear" aria-label="Clear application date" title="Clear application date">\u00d7</button>' +
                    '</div></div>' +
                    '<div class="g1-buffer"><label class="note2" for="g1-buffer-input">Buffer</label>' +
                    '<input type="number" id="g1-buffer-input" min="0" max="12" step="1" value="' + g1StoredBuffer() + '" inputmode="numeric" aria-label="Buffer in weeks">' +
                    '<span class="note2">weeks on top of the current lag</span></div>' +
                    '<div id="g1-estimate" aria-live="polite"></div>' +
                    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;">' +
                    '<label for="g1-expiry-date" style="font-size:12px;color:var(--ink-muted);">IRP expiry (optional)</label>' +
                    '<div class="datefilter"><label class="visually-hidden" for="g1-expiry-date">IRP expiry date</label>' +
                    '<input type="date" id="g1-expiry-date" autocomplete="off" aria-label="Your IRP expiry date" value="' + ctx.escapeHtml(storedExpiry) + '">' +
                    '<button type="button" class="clear-btn" id="g1-expiry-clear" aria-label="Clear expiry date" title="Clear expiry date">\u00d7</button>' +
                    '</div></div>' +
                    '<div id="g1-expiry" aria-live="polite"></div></div>' +
                    '<div id="g1-timeline-form" style="margin-top:24px;"></div>';
                return head + catPills + cards + estimatorHtml + projHtml + chart + hist + '<div id="community-box"></div>' + note;
            }

  // ---- renderG1Page ----
async function renderG1Page() {
                document.title = 'Stamp 1G Processing Tracker | Irish Visa Decision Tracker';
                if (!ctx.g1Cache) {
                    ctx.root.innerHTML = ctx.breadcrumbHTML('Visa decisions') +
                        '<div class="page-title-block">' +
                        '<h1>Stamp 1G processing</h1>' +
                        '<p class="page-task">The application date ISD is processing, the current lag, and a date estimate.</p>' +
                        '<p class="page-meta">Loading the current observations…</p>' +
                        '</div>' +
                        '<div class="skel-wrap">' +
                        '<div class="skel skel-row" style="width:65%"></div>' +
                        '<div class="skel skel-row" style="width:45%"></div>' +
                        '</div>';
                }
                await ctx.loadG1Data();
                // A visa-tab switch may have rendered while we fetched.
                if (ctx.activeTracker !== '1g') return;
                var allRows = ctx.g1Cache || [];
                var cat = g1StoredCategory(allRows);
                ctx.g1ActiveRows = g1RowsFor(allRows, cat);
                ctx.root.innerHTML = renderG1Layout(ctx.g1ActiveRows, g1Categories(allRows), cat);
                renderG1LagChart(ctx.g1ActiveRows);
                var catRow = document.getElementById('g1-cats');
                if (catRow) catRow.addEventListener('click', function(e) {
                    var chip = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
                    if (!chip) return;
                    try { localStorage.setItem('stamp1g-category', chip.getAttribute('data-cat')); } catch (err) { /* private mode */ }
                    renderG1Page();
                });
                var g1DateEl = document.getElementById('g1-apply-date');
                if (g1DateEl) g1DateEl.addEventListener('change', function() {
                    applyG1DateBounds();
                    g1SaveEstimate();
                    paintG1Estimate();
                });
                var g1ClearEl = document.getElementById('g1-apply-clear');
                if (g1ClearEl) g1ClearEl.addEventListener('click', function() {
                    if (g1DateEl) g1DateEl.value = '';
                    g1SaveEstimate();
                    paintG1Estimate();
                    if (g1DateEl) g1DateEl.focus();
                });
                var modeChips = ctx.root.querySelectorAll('.mode-chip');
                for (var mi = 0; mi < modeChips.length; mi++) {
                    modeChips[mi].addEventListener('click', function() {
                        try { localStorage.setItem('stamp1g-apply-mode', this.getAttribute('data-mode')); } catch (e) { /* private mode */ }
                        for (var mj = 0; mj < modeChips.length; mj++) {
                            var on = modeChips[mj] === this;
                            modeChips[mj].classList.toggle('active', on);
                            modeChips[mj].setAttribute('aria-pressed', on ? 'true' : 'false');
                        }
                        applyG1DateBounds();
                        paintG1Estimate();
                    });
                }
                applyG1DateBounds();
                paintG1Buffer();
                paintG1Estimate();
                var g1ExpEl = document.getElementById('g1-expiry-date');
                if (g1ExpEl) g1ExpEl.addEventListener('change', function() {
                    try {
                        if (g1ExpEl.value) localStorage.setItem('stamp1g-expiry', g1ExpEl.value);
                        else localStorage.removeItem('stamp1g-expiry');
                    } catch (err) { /* private mode */ }
                    paintG1Expiry();
                });
                var g1ExpClear = document.getElementById('g1-expiry-clear');
                if (g1ExpClear) g1ExpClear.addEventListener('click', function() {
                    if (g1ExpEl) g1ExpEl.value = '';
                    try { localStorage.removeItem('stamp1g-expiry'); } catch (err) { /* private mode */ }
                    paintG1Expiry();
                    if (g1ExpEl) g1ExpEl.focus();
                });
                paintG1Expiry();
                ctx.paintCommunityBox('1g');
                // 1G timeline form (separate from the embassy-visa one).
                var g1TimelineForm = document.getElementById('g1-timeline-form');
                if (g1TimelineForm) {
                    g1TimelineForm.innerHTML = renderG1TimelineForm();
                    var timeForm1g = document.getElementById('time-form-1g');
                    if (timeForm1g) timeForm1g.addEventListener('submit', function(e) {
                        e.preventDefault();
                        submitTimeline();
                    });
                }
                ctx.showHero();
            }

  // ---- permitsStoredCategory ----
function permitsStoredCategory(rows) {
                var cats = g1Categories(rows);
                if (!cats.length) return '';
                try {
                    var saved = localStorage.getItem('permits-category') || '';
                    if (saved && cats.indexOf(saved) !== -1) return saved;
                } catch (e) { /* private mode */ }
                return cats[0];
            }

  // ---- renderPermitsLayout ----
function renderPermitsLayout(rows, cats, activeCat) {
                cats = cats && cats.length ? cats : [];
                var head = ctx.breadcrumbHTML('Employment permits') +
                    '<div class="page-title-block">' +
                    '<h1>Employment permit processing</h1>' +
                    '<p class="page-task">The processing date and current lag for each DETE permit category.</p>' +
                    '<p class="page-meta">' + (rows.length ? rows.length + ' observation' + (rows.length === 1 ? '' : 's') + ' on record' : 'Awaiting data') + '</p>' +
                    '</div>';
                if (!rows.length) {
                    return head +
                        '<div class="empty">No observations recorded yet. The daily job writes to <code>data/work_permits.json</code> - check back after its first run.</div>';
                }
                var catPills = cats.length > 1
                    ? '<div class="category-tabs" id="permits-cats" role="group" aria-label="Permit category">' +
                      cats.map(function(c) {
                          return '<button type="button" class="recent-chip mode-chip' + (c === activeCat ? ' active' : '') +
                              '" data-cat="' + ctx.escapeHtml(c) + '" aria-pressed="' + (c === activeCat) + '">' + ctx.escapeHtml(c) + '</button>';
                      }).join('') + '</div>'
                    : '';
                var proj = computeG1Projections(rows);
                var latest = rows[rows.length - 1];
                var cards = '<div class="cards">' +
                    '<div class="card"><div class="label"><i data-lucide="calendar-check"></i>Permit date</div><div class="value">' + ctx.fmtG1Date(latest.processing_date) + '</div></div>' +
                    '<div class="card"><div class="label"><i data-lucide="hourglass"></i>Current lag</div><div class="value">' + latest.lag_days + ' days <span style="font-size:13px;font-weight:600;">(~' + ctx.fmtLagMonths(latest.lag_days) + ' mo)</span></div></div>' +
                    '<div class="card"><div class="label"><i data-lucide="trending-up"></i>Advancement rate</div><div class="value">' +
                    (proj.ok ? proj.recentWeek.toFixed(1) + ' <span style="font-size:13px;font-weight:600;">days/week</span>' : '-') + '</div></div>' +
                    '<div class="card"><div class="label"><i data-lucide="flag"></i>ETA to today</div><div class="value">' +
                    (proj.ok && proj.etaDate ? ctx.fmtG1Date(proj.etaDate) + ' <span style="font-size:13px;font-weight:600;">(in ~' + proj.etaDays + 'd)</span>' : (proj.ok ? 'Stalled' : '-')) + '</div></div>' +
                    '</div>';
                var historyLimit = 120;
                var orderedHistory = rows.slice().reverse();
                var histRows = orderedHistory.slice(0, historyLimit).map(function(r) {
                    return '<tr><td class="mono">' + r.run_date + '</td><td>' + ctx.escapeHtml(r.category || '') +
                        '</td><td class="mono">' + r.processing_date + '</td><td>' + r.lag_days + '</td></tr>';
                }).join('');
                var histNote = orderedHistory.length > historyLimit
                    ? '<p class="small-note">Showing the ' + historyLimit + ' most recent observations of ' + orderedHistory.length +
                        '. The full series is in <a href="data/work_permits.json"><code>work_permits.json</code></a>.</p>'
                    : '';
                var hist = '<div class="table-wrap"><table class="results-table"><thead><tr><th>Observed</th><th>Category</th><th>Permit date</th><th>Lag (days)</th></tr></thead>' +
                    '<tbody>' + histRows + '</tbody></table></div>' + histNote;
                var note = '<div class="readme"><h3 class="readme-title">How this tracker works</h3>' +
                    '<p>Every day, an automated job reads DETE\u2019s current processing dates and appends one row per permit category to ' +
                    '<a href="data/work_permits.json" target="_blank" rel="noopener"><code>data/work_permits.json</code></a> in this repo.</p></div>';
                return head + catPills + cards + hist + note;
            }

  // ---- renderPermitsPage ----
async function renderPermitsPage() {
                document.title = 'Employment Permit Tracker | Irish Visa Decision Tracker';
                if (!ctx.permitsCache) {
                    ctx.root.innerHTML = ctx.breadcrumbHTML('Employment permits') +
                        '<div class="page-title-block">' +
                        '<h1>Employment permit processing</h1>' +
                        '<p class="page-task">The processing date and current lag for each DETE permit category.</p>' +
                        '<p class="page-meta">Loading the current observations…</p>' +
                        '</div>' +
                        '<div class="skel-wrap">' +
                        '<div class="skel skel-row" style="width:65%"></div>' +
                        '<div class="skel skel-row" style="width:45%"></div>' +
                        '</div>';
                }
                await ctx.loadPermitsData();
                if (ctx.activeTracker !== 'permits') return;
                var allRows = ctx.permitsCache || [];
                var cat = permitsStoredCategory(allRows);
                ctx.root.innerHTML = renderPermitsLayout(g1RowsFor(allRows, cat), g1Categories(allRows), cat);
                var catRow = document.getElementById('permits-cats');
                if (catRow) catRow.addEventListener('click', function(e) {
                    var chip = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
                    if (!chip) return;
                    try { localStorage.setItem('permits-category', chip.getAttribute('data-cat')); } catch (err) { /* private mode */ }
                    renderPermitsPage();
                });
                ctx.showHero();
            }
  ctx.tabs = {
    renderChecklistLayout: renderChecklistLayout,
    updateChecklistConditionalFields: updateChecklistConditionalFields,
    wireChecklistForm: wireChecklistForm,
    renderChecklistResult: renderChecklistResult,
    subviewSwitchHTML: subviewSwitchHTML,
    renderHistoryLayout: renderHistoryLayout,
    renderToolsLayout: renderToolsLayout,
    renderVFSTracking: renderVFSTracking,
    wireVFSTracking: wireVFSTracking,
    renderWatchlistLayout: renderWatchlistLayout,
    watchlistDataNote: watchlistDataNote,
    loadOfficeWatchData: loadOfficeWatchData,
    watchOfficeState: watchOfficeState,
    paintWatchlist: paintWatchlist,
    wireWatchAdd: wireWatchAdd,
    watchBackupStatus: watchBackupStatus,
    exportWatchlist: exportWatchlist,
    importWatchlistText: importWatchlistText,
    wireWatchBackup: wireWatchBackup,
    renderPastLayout: renderPastLayout,
    paintPastRows: paintPastRows,
    alertsPushListHTML: alertsPushListHTML,
    paintAlertsPush: paintAlertsPush,
    renderAlertsLayout: renderAlertsLayout,
    startTelegramAlerts: startTelegramAlerts,
    renderG1TimelineForm: renderG1TimelineForm,
    submitTimeline: submitTimeline,
    g1Categories: g1Categories,
    g1RowsFor: g1RowsFor,
    g1StoredCategory: g1StoredCategory,
    g1ToDay: g1ToDay,
    g1FromDay: g1FromDay,
    g1LinReg: g1LinReg,
    computeG1Projections: computeG1Projections,
    g1StoredDate: g1StoredDate,
    g1StoredMode: g1StoredMode,
    g1SaveEstimate: g1SaveEstimate,
    g1TodayLocal: g1TodayLocal,
    g1ShiftLocal: g1ShiftLocal,
    applyG1DateBounds: applyG1DateBounds,
    paintG1Estimate: paintG1Estimate,
    g1StoredBuffer: g1StoredBuffer,
    paintG1Buffer: paintG1Buffer,
    g1StoredExpiry: g1StoredExpiry,
    paintG1Expiry: paintG1Expiry,
    irpWindowHTML: irpWindowHTML,
    g1WeekKey: g1WeekKey,
    renderG1LagChart: renderG1LagChart,
    renderG1Layout: renderG1Layout,
    renderG1Page: renderG1Page,
    permitsStoredCategory: permitsStoredCategory,
    renderPermitsLayout: renderPermitsLayout,
    renderPermitsPage: renderPermitsPage,
  };
  window.__IVT_TABS__ = ctx.tabs;
})(window.__IVT_TABS_CTX__);
