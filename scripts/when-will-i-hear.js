/*
 * The date form on the six "when will I hear" pages.
 *
 * It reads the office's own record from the JSON block in the page, then calls
 * EstimateRule — the same file the home watch panel calls. It never contains
 * its own week arithmetic. The form asks for a visa type and shows a window
 * only for the type its published figure names.
 */
(function () {
  'use strict';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function mount() {
    var dataNode = document.getElementById('when-office');
    var form = document.querySelector('[data-when-form]');
    if (!dataNode || !form) return;
    var office;
    try {
      office = JSON.parse(dataNode.textContent);
    } catch (error) {
      return;
    }
    var input = form.querySelector('input[type="date"]');
    var visaSelect = form.querySelector('[data-when-visa]');
    var result = document.querySelector('[data-when-result]');
    if (!input || !result) return;
    var today = new Date().toISOString().slice(0, 10);
    input.max = today;

    var WAIT_API = '/api/wait-times';
    var VISA_LABELS = {
      study: 'Study',
      visit: 'Visit / Tourist',
      business: 'Business / Conference',
      employment: 'Employment / Work',
      'join-family': 'Join Family',
      other: 'Other',
    };
    var communityBody = document.querySelector('[data-community-body]');
    var communityRetry = document.querySelector('[data-community-retry]');

    function plural(n, word) {
      return n + ' ' + word + (n === 1 ? '' : 's');
    }

    function waitLabel(type) {
      return VISA_LABELS[type] || 'Other';
    }

    function fmtWait(value) {
      var n = Number(value);
      if (!Number.isFinite(n)) return '—';
      if (n < 7) return plural(n, 'day');
      var weeks = n / 7;
      if (Number.isInteger(n) && n % 7 === 0) return plural(weeks, 'week');
      if (Number.isInteger(n)) return plural(Math.floor(weeks), 'week') + ' ' + plural(n % 7, 'day');
      return weeks.toLocaleString('en-IE', { maximumFractionDigits: 1 }) + ' weeks';
    }

    // The category-to-type map lives in the shared rule, not here.
    function visaTypeForCategory(category) {
      return window.EstimateRule ? window.EstimateRule.visaTypeFor(category) : 'other';
    }

    function communityCard(kind, tag, value, note) {
      return '<div class="when-community-card when-community-' + kind + '">' +
        '<span class="when-community-tag">' + esc(tag) + '</span>' +
        '<strong>' + esc(value) + '</strong>' +
        '<span>' + esc(note) + '</span>' +
        '</div>';
    }

    function renderCommunity(data) {
      var groups = (Array.isArray(data.groups) ? data.groups : []).filter(function (group) {
        return Number(group.count) > 0;
      });
      var minimum = Number(data.minimum || (data.summary && data.summary.minimum));
      var officialType = office.reference ? visaTypeForCategory(office.reference.category) : null;
      var officialGroup = null;
      for (var i = 0; i < groups.length; i += 1) {
        if (groups[i].visaType === officialType) officialGroup = groups[i];
      }
      var picked = officialGroup;
      if (!picked && groups.length) {
        picked = groups.slice().sort(function (a, b) { return Number(b.count) - Number(a.count); })[0];
      }

      var officialCard = office.reference
        ? communityCard('official', 'Official published', office.reference.text, office.reference.category + ' · published by the office')
        : communityCard('official', 'Official average', 'No figure published', office.name + ' publishes no average');

      var sharedValue;
      var sharedNote;
      var sharedTag = 'Community' + (picked ? ' · ' + waitLabel(picked.visaType) : officialType ? ' · ' + waitLabel(officialType) : '') + ' · not official';
      if (!picked) {
        sharedValue = 'No shares yet';
        sharedNote = 'No one has shared a wait for this office and visa type yet.';
      } else if (picked.status !== 'ok') {
        sharedValue = 'Too few shares';
        sharedNote = 'Only ' + plural(Number(picked.count), 'anonymous share') + '. ' +
          (Number.isFinite(minimum) && minimum > 0
            ? 'At least ' + minimum + ' are needed before a middle or range is shown.'
            : 'More shares are needed before a middle or range is shown.');
      } else {
        sharedValue = fmtWait(picked.median);
        sharedNote = 'From ' + plural(Number(picked.count), 'anonymous share') + '. Shortest ' +
          fmtWait(picked.min) + ' · longest ' + fmtWait(picked.max) + '.';
        if (!officialGroup && groups.length > 1) sharedNote += ' See every visa type below.';
      }

      var pair = '<div class="when-community-pair">' + officialCard +
        communityCard('shared', sharedTag, sharedValue, sharedNote) + '</div>';

      var list = '';
      if (groups.length) {
        var rows = groups.slice().sort(function (a, b) { return Number(b.count) - Number(a.count); }).map(function (group) {
          var enough = group.status === 'ok';
          var details = enough
            ? '<div class="when-community-row-stats">' +
              '<span><b>Middle</b>' + esc(fmtWait(group.median)) + '</span>' +
              '<span><b>Shortest</b>' + esc(fmtWait(group.min)) + '</span>' +
              '<span><b>Longest</b>' + esc(fmtWait(group.max)) + '</span>' +
              '</div>'
            : '<p class="when-community-row-few">Too few shares' +
              (Number.isFinite(minimum) && minimum > 0 ? ' (' + Number(group.count) + ' of ' + minimum + ' needed)' : '') +
              '. No middle or range is shown.</p>';
          return '<div class="when-community-row" role="listitem">' +
            '<div class="when-community-row-head"><strong>' + esc(waitLabel(group.visaType)) + '</strong>' +
            '<span>' + plural(Number(group.count), 'share') + '</span></div>' + details + '</div>';
        }).join('');
        list = '<div class="when-community-list" role="list" aria-label="Anonymous shared waits by visa type">' +
          '<p class="when-community-list-title">All shared visa types</p>' + rows + '</div>';
      }

      var message = groups.length
        ? (!groups.some(function (group) { return group.status === 'ok'; })
          ? 'The shared group is still too small to describe. The official time above is unchanged.'
          : 'These are anonymous community shares. They are not the office’s official time.')
        : 'No one has shared a wait for this office yet. The official time above is unchanged.';

      communityBody.innerHTML = pair + list + '<p class="small-note">' + esc(message) + '</p>';
      communityBody.setAttribute('aria-busy', 'false');
      communityRetry.disabled = false;
      communityRetry.textContent = 'Check again';
    }

    function communityFailed() {
      communityBody.innerHTML = '<p><strong>We could not load the shared waits.</strong></p>' +
        '<p class="small-note">The official time above is not affected. Check your connection and try again.</p>';
      communityBody.setAttribute('aria-busy', 'false');
      communityRetry.disabled = false;
      communityRetry.textContent = 'Try again';
    }

    function loadCommunity() {
      if (!communityBody) return;
      communityBody.innerHTML = '<p>Checking what people shared…</p>';
      communityBody.setAttribute('aria-busy', 'true');
      communityRetry.disabled = true;
      communityRetry.textContent = 'Checking…';
      fetch(WAIT_API + '?office=' + encodeURIComponent(office.slug), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      })
        .then(function (response) {
          if (!response.ok) throw new Error('Shared waits failed');
          return response.json();
        })
        .then(function (data) {
          if (!data || !data.ok) throw new Error((data && data.error) || 'Shared waits failed');
          renderCommunity(data);
        })
        .catch(function (error) {
          console.warn('Community wait comparison failed:', error);
          communityFailed();
        });
    }

    if (communityBody && communityRetry) {
      communityRetry.addEventListener('click', loadCommunity);
      loadCommunity();
    }

    function fail(message, note) {
      input.setAttribute('aria-invalid', 'true');
      result.innerHTML = '<strong>' + esc(message) + '</strong>' +
        '<span class="when-result-note">' + esc(note || 'Use the date on your receipt or acknowledgement. It cannot be in the future.') + '</span>';
      input.focus();
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var value = input.value;
      var visaType = visaSelect ? visaSelect.value : '';
      if (!window.EstimateRule || !window.EstimateRule.isVisaType(visaType)) {
        result.innerHTML = '<strong>Choose your visa type.</strong>' +
          '<span class="when-result-note">The office publishes a different time for each visa type. The page cannot pick one for you.</span>';
        if (visaSelect) visaSelect.focus();
        return;
      }
      if (!window.EstimateRule.parseDay(value) || value > today) {
        fail('Enter the date you sent your documents.');
        return;
      }
      input.removeAttribute('aria-invalid');

      if (!office.reference) {
        var count = Number(office.throughputCount);
        var hasCount = office.throughputCount != null && Number.isFinite(count);
        var why;
        var countText;
        if (office.throughputKind === 'newest') {
          why = 'Dublin publishes queue dates, not a processing time in weeks.';
          countText = hasCount
            ? ' The newest Tuesday file lists ' + count.toLocaleString('en-IE') +
              ' decisions. A four-week total is not available.'
            : '';
        } else {
          why = esc(office.name) + ' publishes no official average processing time.';
          countText = hasCount
            ? ' In the ' + esc(office.throughputPeriod || 'last four weeks') + ', it published ' +
              count.toLocaleString('en-IE') + ' decisions.'
            : '';
        }
        result.innerHTML = '<strong>No window can be shown.</strong>' +
          '<span class="when-result-note">' + why + countText +
          ' The page does not make up a window.</span>';
        return;
      }

      var figure = window.EstimateRule.figureFor(office, visaType);
      var visaText = window.EstimateRule.visaLabel(visaType);
      if (figure && !figure.matches) {
        // The reference figure belongs to another type. Before saying no, look
        // for that type's own row in the office's published category list.
        var words = window.EstimateRule.wordsWindowFor
          ? window.EstimateRule.wordsWindowFor(value, office, visaType)
          : null;
        var row = window.EstimateRule.categoryFigureFor
          ? window.EstimateRule.categoryFigureFor(office, visaType)
          : null;
        var sourceNote = '<span class="when-result-note">Same rule as the home watch panel. Source: <a href="' +
          esc(office.sourceUrl) + '" target="_blank" rel="noopener noreferrer">official ' +
          esc(office.name) + ' page</a>.</span>';
        if (words) {
          var range = words.low === words.high
            ? window.EstimateRule.formatDate(words.low)
            : window.EstimateRule.formatDate(words.low) + ' to ' + window.EstimateRule.formatDate(words.high);
          var wordsNote = words.noWeekCount
            ? 'The office says “' + words.words + '” for ' + words.category +
              '. This page counts calendar months from the date you sent your documents. Official words, no week count.'
            : 'The office says “' + words.words + '” for ' + words.category +
              '. This page counts from the date you sent your documents.';
          result.innerHTML = '<strong>' + esc(range) + '</strong>' +
            '<span class="when-result-note">' + esc(wordsNote) + '</span>' + sourceNote;
          return;
        }
        if (row && row.ambiguous) {
          result.innerHTML = '<strong>No single ' + esc(visaText) + ' window.</strong>' +
            '<span class="when-result-note">The office lists more than one ' + esc(visaText) +
            ' figure (' + esc(row.texts.join('; ')) + '). The page does not choose one for you.</span>' + sourceNote;
          return;
        }
        if (row && row.range && row.range.openEnded) {
          result.innerHTML = '<strong>No ' + esc(visaText) + ' window.</strong>' +
            '<span class="when-result-note">The office says “' + esc(row.text) +
            '”. That is a minimum, not a range with an upper date, so the page does not turn it into a window.</span>' + sourceNote;
          return;
        }
        if (row) {
          result.innerHTML = '<strong>No ' + esc(visaText) + ' window.</strong>' +
            '<span class="when-result-note">The office lists ' + esc(row.category) +
            ' as “' + esc(row.text) + '”. Those words name no date range, so the page does not make one up.</span>' + sourceNote;
          return;
        }
        result.innerHTML = '<strong>No window for ' + esc(visaText) + '.</strong>' +
          '<span class="when-result-note">The only figure this site holds is ' +
          esc(window.EstimateRule.figureLabel(office, visaType)) + '. That is not a ' + esc(visaText) +
          ' time, so the page shows no window for ' + esc(visaText) + '. It does not use one visa type\u2019s time for another.</span>' +
          '<span class="when-result-note">The official page lists every category. Same rule as the home watch panel. Source: <a href="' +
          esc(office.sourceUrl) + '" target="_blank" rel="noopener noreferrer">official ' +
          esc(office.name) + ' page</a>.</span>';
        return;
      }

      var estimate = window.EstimateRule.windowFor(value, office, visaType);
      if (!estimate) {
        fail('The published figure could not be used for that date.');
        return;
      }
      var range = estimate.low === estimate.high
        ? window.EstimateRule.formatDate(estimate.low)
        : window.EstimateRule.formatDate(estimate.low) + ' to ' + window.EstimateRule.formatDate(estimate.high);
      result.innerHTML = '<strong>' + esc(range) + '</strong>' +
        '<span class="when-result-note">If you sent your documents on ' +
        esc(window.EstimateRule.formatDate(value)) + ', this is the published window of ' +
        esc(office.reference.text) + ' for ' + esc(office.reference.category) + ' applications (' + esc(visaText) +
        '). It counts whole weeks from that date; the later date is the top of the published range. It is not a guarantee.</span>' +
        '<span class="when-result-note">Same rule as the home watch panel. Source: <a href="' +
        esc(office.sourceUrl) + '" target="_blank" rel="noopener noreferrer">official ' +
        esc(office.name) + ' page</a>.</span>';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
