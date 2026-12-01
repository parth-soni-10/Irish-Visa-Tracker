/**
 * Seasonal pages client logic — loads live wait-time data into tables.
 */

(function () {
  'use strict';

  const API = '/api/wait-times';
  const STAMP_API = '/api/wait-times?office=dublin&visaType=employment';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&', '<': '<', '>': '>', '"': '"' })[c]);
  }

  async function loadSeasonalStats() {
    // Load study visa stats for tables with data-wt attributes
    const cells = document.querySelectorAll('[data-wt]');
    const groups = {};
    for (const cell of cells) {
      const key = cell.getAttribute('data-wt');
      if (!groups[key]) groups[key] = [];
      groups[key].push(cell);
    }

    for (const [key, cells_] of Object.entries(groups)) {
      const [office, visaType, metric] = key.split(',');
      try {
        const res = await fetch(`${API}?office=${office}&visaType=${visaType}`, { headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        const data = await res.json();
        if (!data.ok || data.count === 0) continue;

        const value = data.waitTime?.[metric];
        for (const cell of cells_) {
          if (value !== undefined && value !== null) {
            cell.textContent = value + ' days';
          } else {
            cell.textContent = '—';
          }
        }
      } catch (err) {
        console.warn('Seasonal stats load failed for', key, err);
      }
    }

    // Load stamp 1G stats
    const stampCells = document.querySelectorAll('[data-stamp]');
    if (stampCells.length) {
      try {
        const res = await fetch(`${API}?office=dublin&visaType=employment`, { headers: { Accept: 'application/json' } });
        if (res.ok) {
          const data = await res.json();
          if (data.ok && data.count > 0) {
            for (const cell of stampCells) {
              const metric = cell.getAttribute('data-stamp');
              const value = data.waitTime?.[metric];
              if (value !== undefined && value !== null) {
                if (metric === 'oldest') {
                  cell.textContent = new Date(value).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' });
                } else {
                  cell.textContent = value + ' days';
                }
              } else if (metric === 'count') {
                cell.textContent = data.count;
              } else {
                cell.textContent = '—';
              }
            }
          }
        }
      } catch (err) {
        console.warn('Stamp 1G stats load failed', err);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', loadSeasonalStats);
})();