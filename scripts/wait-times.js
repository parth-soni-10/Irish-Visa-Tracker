/**
 * Community wait-times page client logic.
 * Loads stats from /api/wait-times and handles form submission.
 */

(function () {
  'use strict';

  const API = '/api/wait-times';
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

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&', '<': '<', '>': '>', '"': '"' })[c]);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  async function loadStats() {
    const meta = document.getElementById('stats-meta');
    const body = document.getElementById('stats-body');
    try {
      const res = await fetch(API, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'API error');

      meta.textContent = `Based on ${data.count} anonymous submission${data.count !== 1 ? 's' : ''} ${data.filters.office ? ' for ' + OFFICES[data.filters.office] : ''}${data.filters.visaType ? ' (' + VISA_LABELS[data.filters.visaType] + ')' : ''}. Updated ${fmtDate(data.latestSubmission)}.`;

      if (data.count === 0) {
        body.innerHTML = '<tr><td colspan="8" style="text-align:center;">No submissions yet for the selected filters. Be the first to submit!</td></tr>';
        return;
      }

      const rows = [];
      const offices = Object.keys(OFFICES).sort();
      const visaTypes = Object.keys(VISA_LABELS).sort();

      for (const office of offices) {
        for (const visa of visaTypes) {
          const res2 = await fetch(`${API}?office=${office}&visaType=${visa}`, { headers: { Accept: 'application/json' } });
          if (!res2.ok) continue;
          const d = await res2.json();
          if (!d.ok || d.count === 0) continue;

          const approved = d.outcomes?.approved || 0;
          const total = d.count;
          const approvedPct = total ? ((approved / total) * 100).toFixed(1) + '%' : '—';

          rows.push(`<tr>
            <td>${esc(OFFICES[office])}</td>
            <td>${esc(VISA_LABELS[visa])}</td>
            <td>${d.count}</td>
            <td>${d.waitTime?.median ?? '—'}</td>
            <td>${d.waitTime?.p75 ?? '—'}</td>
            <td>${d.waitTime?.p90 ?? '—'}</td>
            <td>${approvedPct}</td>
            <td>${fmtDate(d.latestSubmission)}</td>
          </tr>`);
        }
      }

      body.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="8" style="text-align:center;">No data for current filters.</td></tr>';
    } catch (err) {
      console.error('Wait-times stats load failed:', err);
      meta.textContent = 'Failed to load statistics. Please try again later.';
      body.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--bp-accent);">Error loading data</td></tr>';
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

  function setStatus(el, text, isError) {
    el.textContent = text;
    el.className = 'wait-time-status ' + (isError ? 'error' : 'success');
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

    if (!data.office || !data.visaType || !data.appliedDate || !data.decidedDate || !data.outcome || isNaN(data.daysWaited)) {
      setStatus(statusEl, 'Please fill all required fields.', true);
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Submitting…';

    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await res.json();
      if (!res.ok) {
        setStatus(statusEl, result.error || 'Submission failed. ' + (result.retryAfter ? `Try again in ${result.retryAfter}s.` : ''), true);
      } else {
        setStatus(statusEl, 'Thank you! Your anonymous wait time has been recorded.', false);
        form.reset();
        document.getElementById('wt-days').value = '';
        loadStats();
      }
    } catch (err) {
      setStatus(statusEl, 'Network error. Please try again.', true);
    } finally {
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
    loadStats();

    document.getElementById('wt-applied').addEventListener('change', calcDays);
    document.getElementById('wt-decided').addEventListener('change', calcDays);

    document.getElementById('wait-time-form').addEventListener('submit', handleSubmit);
    document.getElementById('wt-clear').addEventListener('click', clearForm);
  });
})();