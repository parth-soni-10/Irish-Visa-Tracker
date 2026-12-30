/**
 * Community wait-times page client logic.
 * Loads stats from /api/wait-times and handles form submission.
 *
 * The submitted wait is compared by POSTing it to /api/wait-times/compare.
 * It never goes in a URL, a title or an analytics event. The browser keeps a
 * small copy under STORE_KEY so a return visit can show the same comparison.
 * The browser also remembers which offices were shared today (DAY_KEY) and
 * refuses a second share for the same office until the next local day.
 */

(function () {
  'use strict';

  const API = '/api/wait-times';
  const COMPARE = API + '/compare';
  const STORE_KEY = 'ivt-wait-share-v1';
  const DAY_KEY = 'ivt-wait-share-day-v1';
  const OFFICES = {
    'new-delhi': 'New Delhi',
    'beijing': 'Beijing',
    'abu-dhabi': 'Abu Dhabi',
    'abuja': 'Abuja',
    'ankara': 'Ankara',
    'dublin': 'Dublin',
  };
  const VISA_LABELS = {
    'study': 'Study',
    'visit': 'Visit / Tourist',
    'business': 'Business / Conference',
    'employment': 'Employment / Work',
    'join-family': 'Join Family',
    'other': 'Other',
  };

  let savedShare = null;
  let compareRequest = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const value = String(iso);
    const d = new Date(value.includes('T') ? value : value + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function fmtDays(value) {
    if (!Number.isFinite(Number(value))) return '—';
    const n = Number(value);
    return n.toLocaleString('en-IE', { maximumFractionDigits: 1 }) + (n === 1 ? ' day' : ' days');
  }

  function fmtWait(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    if (n < 7) return plural(n, 'day');
    const weeks = n / 7;
    if (Number.isInteger(n) && n % 7 === 0) return plural(weeks, 'week');
    if (Number.isInteger(n)) return `${plural(Math.floor(weeks), 'week')} ${plural(n % 7, 'day')}`;
    return `${weeks.toLocaleString('en-IE', { maximumFractionDigits: 1 })} weeks`;
  }

  function officeLabel(key) {
    return OFFICES[key] || 'This office';
  }

  function visaLabel(key) {
    return VISA_LABELS[key] || 'this visa type';
  }

  function setStatus(el, text, isError) {
    el.textContent = text;
    el.className = 'wait-time-status ' + (isError ? 'error' : 'success');
  }

  function readSavedShare() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw);
      const days = Number(value.daysWaited);
      if (!OFFICES[value.office] || !VISA_LABELS[value.visaType] || !Number.isInteger(days) || days < 0 || days > 1000) {
        localStorage.removeItem(STORE_KEY);
        return null;
      }
      return {
        office: value.office,
        visaType: value.visaType,
        daysWaited: days,
        savedAt: String(value.savedAt || ''),
      };
    } catch {
      return null;
    }
  }

  function writeSavedShare(share) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(share));
      return true;
    } catch {
      return false;
    }
  }

  function localDay() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  }

  function readShareDays() {
    try {
      const value = JSON.parse(localStorage.getItem(DAY_KEY) || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  }

  function sharedToday(office) {
    return readShareDays()[office] === localDay();
  }

  function markSharedToday(office) {
    const days = readShareDays();
    const today = localDay();
    const next = {};
    // Keep only today's offices: the map stays small and cannot grow forever.
    for (const key of Object.keys(days)) {
      if (days[key] === today) next[key] = today;
    }
    next[office] = today;
    try {
      localStorage.setItem(DAY_KEY, JSON.stringify(next));
    } catch {
      // The server-side check still applies when storage is blocked.
    }
  }

  function shareLimitText(office) {
    return `You already shared a wait for ${officeLabel(office)} today. The limit is one share per office per day. You can share again tomorrow.`;
  }

  function removeSavedShare() {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      // The panel can still close when storage is blocked.
    }
    savedShare = null;
    compareRequest += 1;
    const panel = document.getElementById('wt-result');
    if (panel) panel.hidden = true;
    document.getElementById('wt-remove').hidden = true;
    setStatus(
      document.getElementById('wt-status'),
      'Removed the saved copy from this browser. The anonymous report already sent stays in the totals and cannot be taken back.',
      false
    );
  }

  function setPanelState(state, html, { scroll = false } = {}) {
    const panel = document.getElementById('wt-result');
    const body = document.getElementById('wt-result-body');
    const retry = document.getElementById('wt-retry');
    if (!panel || !body) return;
    panel.hidden = false;
    panel.dataset.state = state;
    panel.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
    body.innerHTML = html;
    retry.hidden = false;
    retry.disabled = state === 'loading';
    retry.textContent = state === 'loading' ? 'Checking…' : 'Check again';
    document.getElementById('wt-remove').hidden = !savedShare;
    if (scroll) {
      panel.scrollIntoView({ block: 'nearest' });
    }
  }

  function emptyHTML(share) {
    return `<p><strong>No one has shared ${esc(officeLabel(share.office))} · ${esc(visaLabel(share.visaType))} yet.</strong></p>
      <p class="wait-share-copy">Your wait is saved in this browser. Come back after someone shares the same office and visa type to see how you compare.</p>`;
  }

  function fewHTML(share, summary) {
    const count = Number(summary.count) || 0;
    const minimum = Number(summary.minimum);
    const need = Number.isFinite(minimum) && minimum > count
      ? `We need at least ${minimum} shares before we show a middle or a range.`
      : 'We need more shares before we show a middle or a range.';
    return `<p><strong>Only ${plural(count, 'anonymous share')} for ${esc(officeLabel(share.office))} · ${esc(visaLabel(share.visaType))}.</strong></p>
      <p class="wait-share-copy">${need} A small group cannot describe an office. Please come back later.</p>`;
  }

  function positionText(share, summary) {
    const own = fmtWait(share.daysWaited);
    const position = summary.position;
    const count = Number(summary.count);
    if (!position) return `Your saved wait is ${own}.`;
    if (position.below === 0 && position.same === 0) {
      return `Your ${own} is shorter than all ${count} shares for this office and visa type.`;
    }
    if (position.below === 0) {
      if (position.same > 1) {
        return `Your ${own} matches the shortest wait shared for this office and visa type (${plural(position.same, 'share')}).`;
      }
      return `Your ${own} is the shortest wait shared for this office and visa type so far.`;
    }
    let text = `Your ${own} is faster than ${position.below} of the ${count} shares for this office and visa type.`;
    if (position.same > 0) {
      text += ` ${position.same === 1 ? 'One share is' : position.same + ' shares are'} the same.`;
    }
    return text;
  }

  function okHTML(share, summary) {
    return `<p class="wait-share-context">${esc(officeLabel(share.office))} · ${esc(visaLabel(share.visaType))}</p>
      <div class="wait-share-stats">
        <div class="wait-share-stat"><span>Anonymous shares</span><strong>${Number(summary.count).toLocaleString('en-IE')}</strong></div>
        <div class="wait-share-stat"><span>Middle (median)</span><strong>${fmtWait(summary.median)}</strong></div>
        <div class="wait-share-stat"><span>Shortest</span><strong>${fmtWait(summary.min)}</strong></div>
        <div class="wait-share-stat"><span>Longest</span><strong>${fmtWait(summary.max)}</strong></div>
      </div>
      <p class="wait-share-position">${esc(positionText(share, summary))}</p>
      <p class="wait-share-copy">These are anonymous community shares, not the office’s official time. The page keeps the two figures separate.</p>`;
  }

  function renderSummary(summary, share, { scroll = false } = {}) {
    const state = summary && summary.status ? summary.status : 'failed';
    if (state === 'empty') return setPanelState('empty', emptyHTML(share), { scroll });
    if (state === 'few') return setPanelState('few', fewHTML(share, summary), { scroll });
    if (state === 'ok') return setPanelState('ok', okHTML(share, summary), { scroll });
    return setPanelState(
      'failed',
      '<p><strong>We could not load the shared numbers.</strong></p><p class="wait-share-copy">Your share is saved. Check your connection and try again.</p>',
      { scroll }
    );
  }

  async function loadComparison(share) {
    if (!share) return;
    const request = ++compareRequest;
    setPanelState('loading', '<p class="visually-hidden" role="status">Checking what other people shared…</p>' +
      '<div class="skel-wrap" aria-hidden="true"><div class="skel skel-row skel-w70"></div><div class="skel skel-row skel-w55"></div><div class="skel skel-row skel-w65"></div></div>' +
      '<p class="wait-share-copy">This uses the anonymous reports already stored. It does not send a name, number or email.</p>');
    try {
      const res = await fetch(COMPARE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          office: share.office,
          visaType: share.visaType,
          daysWaited: share.daysWaited,
        }),
      });
      const data = await res.json().catch(() => null);
      if (request !== compareRequest) return;
      if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || 'Comparison failed');
      renderSummary(data.summary, share);
    } catch (error) {
      if (request !== compareRequest) return;
      renderSummary(null, share);
      console.warn('Wait-time comparison failed:', error);
    }
  }

  async function loadStats() {
    const meta = document.getElementById('stats-meta');
    const body = document.getElementById('stats-body');
    const minimumNote = document.getElementById('stats-minimum');
    try {
      const res = await fetch(API, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'API error');
      const minimum = Number(data.summary && data.summary.minimum);
      if (minimumNote && Number.isFinite(minimum)) {
        minimumNote.textContent = `A median, shortest and longest appear only after at least ${minimum} shares for an office and visa type.`;
      }

      meta.textContent = `Based on ${data.count} anonymous share${data.count !== 1 ? 's' : ''}${data.filters.office ? ' for ' + OFFICES[data.filters.office] : ''}${data.filters.visaType ? ' (' + VISA_LABELS[data.filters.visaType] + ')' : ''}. Updated ${fmtDate(data.latestSubmission)}.`;

      if (data.count === 0) {
        body.innerHTML = '<tr><td colspan="8" class="wait-times-empty">No submissions yet for the selected filters. Be the first to share.</td></tr>';
        return;
      }

      const offices = Object.keys(OFFICES).sort();
      const visaTypes = Object.keys(VISA_LABELS).sort();
      const combos = [];
      for (const office of offices) {
        for (const visa of visaTypes) combos.push({ office, visa });
      }

      // Fetch the office-by-visa slices together instead of waiting on 36
      // serial round trips; Promise.all keeps the same office and visa order.
      const rowHtml = await Promise.all(combos.map(async ({ office, visa }) => {
        const res2 = await fetch(`${API}?office=${office}&visaType=${visa}`, { headers: { Accept: 'application/json' } });
        if (!res2.ok) return '';
        const d = await res2.json().catch(() => null);
        if (!d || !d.ok || d.count === 0) return '';

        const enough = d.summary && d.summary.status === 'ok';
        const approved = d.outcomes?.approved || 0;
        const approvedPct = enough ? ((approved / d.count) * 100).toFixed(1) + '%' : '—';
        const median = enough ? fmtDays(d.waitTime?.median) : 'Too few';
        const p75 = enough ? fmtDays(d.waitTime?.p75) : 'Too few';
        const p90 = enough ? fmtDays(d.waitTime?.p90) : 'Too few';

        return `<tr>
            <td data-label="Office">${esc(OFFICES[office])}</td>
            <td data-label="Visa type">${esc(VISA_LABELS[visa])}</td>
            <td data-label="Reports">${d.count}</td>
            <td data-label="Median">${median}</td>
            <td data-label="75th percentile">${p75}</td>
            <td data-label="90th percentile">${p90}</td>
            <td data-label="Approved %">${approvedPct}</td>
            <td data-label="Last updated">${fmtDate(d.latestSubmission)}</td>
          </tr>`;
      }));
      const rows = rowHtml.filter(Boolean);

      body.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="8" class="wait-times-empty">No data for current filters.</td></tr>';
    } catch (err) {
      console.error('Wait-times stats load failed:', err);
      meta.textContent = 'Failed to load statistics. Please try again later.';
      body.innerHTML = '<tr><td colspan="8" class="wait-times-empty">Could not load the shared figures. The form still works.</td></tr>';
    }
  }

  function calcDays() {
    const applied = document.getElementById('wt-applied').value;
    const decided = document.getElementById('wt-decided').value;
    const daysEl = document.getElementById('wt-days');
    if (applied && decided) {
      const a = new Date(applied + 'T00:00:00');
      const d = new Date(decided + 'T00:00:00');
      const diff = Math.round((d - a) / 86400000);
      daysEl.value = Math.max(0, diff);
    } else {
      daysEl.value = '';
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const statusEl = document.getElementById('wt-status');
    const btn = form.querySelector('button[type="submit"]');
    const originalText = btn.textContent;

    const data = {
      office: form.office.value,
      visaType: form.visaType.value,
      appliedDate: form.appliedDate.value,
      decidedDate: form.decidedDate.value,
      outcome: form.outcome.value,
      daysWaited: parseInt(form.daysWaited.value, 10),
    };

    if (!data.office || !data.visaType || !data.appliedDate || !data.decidedDate || !data.outcome || !Number.isInteger(data.daysWaited)) {
      setStatus(statusEl, 'Please fill all required fields.', true);
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    if (data.appliedDate > data.decidedDate || data.decidedDate > today) {
      setStatus(statusEl, 'Enter real dates: the decision cannot be before the application date or in the future.', true);
      return;
    }

    if (sharedToday(data.office)) {
      setStatus(statusEl, shareLimitText(data.office), true);
      return;
    }

    if (form.dataset.submitting === '1') return;
    form.dataset.submitting = '1';
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    statusEl.className = 'wait-time-status';
    compareRequest += 1;

    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result || !result.ok) {
        if (result && result.code === 'already-shared-today') {
          markSharedToday(data.office);
          setStatus(statusEl, shareLimitText(data.office), true);
          return;
        }
        const retryAfter = res.headers.get('Retry-After');
        const message = (result && result.error) || 'Submission failed.';
        throw new Error(retryAfter ? `${message} Try again in ${retryAfter}s.` : message);
      }

      markSharedToday(data.office);
      savedShare = {
        office: data.office,
        visaType: data.visaType,
        daysWaited: data.daysWaited,
        savedAt: new Date().toISOString(),
      };
      writeSavedShare(savedShare);
      document.getElementById('wt-remove').hidden = false;
      setStatus(statusEl, 'Saved anonymously. Your comparison is below.', false);
      form.reset();
      document.getElementById('wt-days').value = '';

      if (result.summary && result.summary.status) {
        renderSummary(result.summary, savedShare, { scroll: true });
      } else {
        await loadComparison(savedShare);
      }
      loadStats();
    } catch (err) {
      setStatus(statusEl, err.message || 'Network error. Please try again.', true);
    } finally {
      delete form.dataset.submitting;
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  function clearForm() {
    const form = document.getElementById('wait-time-form');
    form.reset();
    document.getElementById('wt-days').value = '';
    document.getElementById('wt-status').className = 'wait-time-status';
  }

  document.addEventListener('DOMContentLoaded', () => {
    const today = new Date().toISOString().slice(0, 10);
    ['wt-applied', 'wt-decided'].forEach((id) => {
      const input = document.getElementById(id);
      if (input) input.max = today;
    });
    loadStats();

    document.getElementById('wt-applied').addEventListener('change', calcDays);
    document.getElementById('wt-decided').addEventListener('change', calcDays);
    document.getElementById('wait-time-form').addEventListener('submit', handleSubmit);
    document.getElementById('wt-clear').addEventListener('click', clearForm);
    document.getElementById('wt-retry').addEventListener('click', () => {
      if (savedShare) loadComparison(savedShare);
    });
    document.getElementById('wt-remove').addEventListener('click', removeSavedShare);

    savedShare = readSavedShare();
    if (savedShare) {
      document.getElementById('wt-remove').hidden = false;
      loadComparison(savedShare);
    }
  });
})();
