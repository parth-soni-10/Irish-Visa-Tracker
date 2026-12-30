(function () {
  'use strict';

  var payloadEl = document.getElementById('study-chart-data');
  if (!payloadEl) return;
  var payload;
  try {
    payload = JSON.parse(payloadEl.textContent || '{}');
  } catch (error) {
    return;
  }

  // The charts sit about three phone screens below the first screen. Load the
  // chart library only when the chart section approaches the viewport so the
  // first visit does not pay about 67 KB of script and chart drawing work.
  var thisScript = document.currentScript;
  var versionMatch = thisScript && thisScript.src ? thisScript.src.match(/[?&]v=([^&]+)/) : null;
  var chartScriptUrl = '/scripts/chartjs-4.6.4.min.js' +
    (versionMatch ? '?v=' + encodeURIComponent(versionMatch[1]) : '');
  var Chart = null;
  var started = false;
  var root = document.documentElement;
  var charts = [];
  var renderVersion = 0;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function token(name) {
    return getComputedStyle(root).getPropertyValue(name).trim();
  }

  function colors() {
    return {
      ink: token('--iv-role-text'),
      muted: token('--iv-role-text-secondary'),
      quiet: token('--iv-role-text-muted'),
      grid: token('--iv-role-border'),
      accent: token('--iv-role-accent'),
      link: token('--iv-role-link'),
      surface: token('--iv-role-surface-raised')
    };
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString('en-IE');
  }

  function shortDate(iso) {
    var parts = String(iso || '').slice(0, 10).split('-');
    if (parts.length !== 3) return String(iso || '');
    return Number(parts[2]) + ' ' + MONTHS[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function officeLabel(office) {
    return office.blocked ? office.name + ' (last stored)' : office.name;
  }

  function tooltip(theme) {
    return {
      backgroundColor: theme.ink,
      titleColor: theme.surface,
      bodyColor: theme.surface,
      borderColor: theme.grid,
      borderWidth: 1,
      padding: 10,
      displayColors: true
    };
  }

  function legend(theme) {
    return {
      display: true,
      position: 'bottom',
      labels: { color: theme.ink, boxWidth: 12, boxHeight: 12, padding: 14 }
    };
  }

  function baseScale(theme) {
    return {
      grid: { color: theme.grid },
      border: { color: theme.grid },
      ticks: { color: theme.muted },
      title: { display: false, color: theme.muted }
    };
  }

  function clearCharts() {
    charts.forEach(function (chart) { chart.destroy(); });
    charts = [];
  }

  // Build one chart per task so a phone does not get one long main-thread
  // block for all four charts at once. The version token drops a queue that a
  // theme change has already replaced.
  function drawQueue(version, queue, index) {
    if (version !== renderVersion || index >= queue.length) return;
    charts.push(new Chart(queue[index].canvas, queue[index].config));
    if (index + 1 < queue.length) {
      window.setTimeout(function () { drawQueue(version, queue, index + 1); }, 0);
    }
  }

  function renderCharts() {
    if (!window.Chart) return;
    renderVersion += 1;
    var version = renderVersion;
    clearCharts();
    var queue = [];
    function addChart(canvas, config) {
      queue.push({ canvas: canvas, config: config });
    }
    var theme = colors();
    var labels = payload.offices.map(officeLabel);
    var values = payload.offices.map(function (office) { return office.decisions; });
    var approved = payload.offices.map(function (office) { return office.approved; });
    var refused = payload.offices.map(function (office) { return office.refused; });
    var shares = payload.offices.map(function (office) { return office.approvalShare == null ? 0 : office.approvalShare; });

    var decisionsCanvas = document.getElementById('study-chart-decisions');
    if (decisionsCanvas) {
      addChart(decisionsCanvas, {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [{
            label: 'Decisions in latest stored file',
            data: values,
            backgroundColor: theme.accent,
            borderRadius: 4
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              ...tooltip(theme),
              callbacks: {
                label: function (ctx) {
                  var office = payload.offices[ctx.dataIndex];
                  var note = office.blocked ? ' (last stored ' + shortDate(office.reportDate) + ')' : '';
                  return formatNumber(ctx.parsed.x) + ' decisions' + note;
                }
              }
            }
          },
          scales: {
            x: {
              ...baseScale(theme),
              beginAtZero: true,
              ticks: { color: theme.muted, callback: function (value) { return formatNumber(value); } }
            },
            y: baseScale(theme)
          }
        }
      });
    }

    var outcomesCanvas = document.getElementById('study-chart-outcomes');
    if (outcomesCanvas) {
      addChart(outcomesCanvas, {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [
            { label: 'Approved', data: approved, backgroundColor: theme.accent },
            { label: 'Refused', data: refused, backgroundColor: theme.muted }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: legend(theme),
            tooltip: {
              ...tooltip(theme),
              callbacks: {
                label: function (ctx) { return ctx.dataset.label + ': ' + formatNumber(ctx.parsed.x); }
              }
            }
          },
          scales: {
            x: {
              ...baseScale(theme),
              stacked: true,
              beginAtZero: true,
              ticks: { color: theme.muted, callback: function (value) { return formatNumber(value); } }
            },
            y: { ...baseScale(theme), stacked: true }
          }
        }
      });
    }

    var shareCanvas = document.getElementById('study-chart-approval-share');
    if (shareCanvas) {
      addChart(shareCanvas, {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [{
            label: 'Approval share of published rows',
            data: shares,
            backgroundColor: payload.offices.map(function (office) { return office.blocked ? theme.muted : theme.accent; }),
            borderRadius: 4
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              ...tooltip(theme),
              callbacks: {
                label: function (ctx) {
                  var office = payload.offices[ctx.dataIndex];
                  var note = office.blocked ? ' (last stored ' + shortDate(office.reportDate) + ')' : '';
                  return Number(ctx.parsed.x).toFixed(1) + '% approval share' + note;
                }
              }
            }
          },
          scales: {
            x: {
              ...baseScale(theme),
              min: 0,
              max: 100,
              ticks: { color: theme.muted, callback: function (value) { return value + '%'; } }
            },
            y: baseScale(theme)
          }
        }
      });
    }

    var timeCanvas = document.getElementById('study-chart-history');
    var series = payload.timeSeries || [];
    if (timeCanvas && series.length) {
      var lineColors = [theme.accent, theme.link, theme.ink, theme.muted, theme.quiet];
      addChart(timeCanvas, {
        type: 'line',
        data: {
          datasets: series.map(function (item, index) {
            return {
              label: item.name,
              data: item.points.map(function (point) {
                return { x: Date.parse(point.date + 'T00:00:00Z'), y: point.decisions };
              }),
              borderColor: lineColors[index % lineColors.length],
              backgroundColor: lineColors[index % lineColors.length],
              borderWidth: 2,
              pointRadius: 2.5,
              pointHoverRadius: 4,
              tension: 0
            };
          })
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: legend(theme),
            tooltip: {
              ...tooltip(theme),
              callbacks: {
                title: function (items) {
                  var value = items && items[0] ? items[0].parsed.x : 0;
                  return shortDate(new Date(value).toISOString().slice(0, 10));
                },
                label: function (ctx) {
                  return ctx.dataset.label + ': ' + formatNumber(ctx.parsed.y) + ' decisions';
                }
              }
            }
          },
          scales: {
            x: {
              type: 'linear',
              grid: { color: theme.grid },
              border: { color: theme.grid },
              ticks: {
                color: theme.muted,
                maxTicksLimit: 7,
                callback: function (value) {
                  return shortDate(new Date(value).toISOString().slice(0, 10));
                }
              },
              title: { display: true, text: 'Archived report date', color: theme.muted }
            },
            y: {
              type: 'logarithmic',
              grid: { color: theme.grid },
              border: { color: theme.grid },
              ticks: { color: theme.muted, callback: function (value) { return formatNumber(value); } },
              title: { display: true, text: 'Decisions in archived report (log scale)', color: theme.muted }
            }
          }
        }
      });
    }
    if (queue.length) {
      window.setTimeout(function () { drawQueue(version, queue, 0); }, 0);
    }
  }

  function loadChartLibrary(callback) {
    if (window.Chart) {
      Chart = window.Chart;
      callback();
      return;
    }
    var script = document.createElement('script');
    script.src = chartScriptUrl;
    script.async = true;
    script.onload = function () {
      if (!window.Chart) return;
      Chart = window.Chart;
      callback();
    };
    document.head.appendChild(script);
  }

  function startCharts() {
    if (started) return;
    started = true;
    loadChartLibrary(function () {
      renderCharts();
      if (typeof MutationObserver === 'function') {
        var lastTheme = root.getAttribute('data-theme') || '';
        new MutationObserver(function () {
          var next = root.getAttribute('data-theme') || '';
          if (next === lastTheme) return;
          lastTheme = next;
          renderCharts();
        }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
      }
    });
  }

  function whenChartsNear() {
    var chartRoot = document.querySelector('.study-charts');
    if (!chartRoot || typeof IntersectionObserver !== 'function') {
      startCharts();
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          observer.disconnect();
          startCharts();
          return;
        }
      }
    }, { rootMargin: '400px 0px' });
    observer.observe(chartRoot);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', whenChartsNear);
  } else {
    whenChartsNear();
  }
})();
