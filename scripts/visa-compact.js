/* Decode /data/visa_compact.json back into [date, number, decision] rows.
 *
 * The tracker's History and Saved tabs need every published New Delhi row.
 * The full dataset is 2.4 MB; the compact build of the same rows is a date
 * list plus one string per day of application numbers, delta encoded and
 * suffixed `A` or `R`, with notice rows kept verbatim. Decoding returns the
 * exact row array the render paths already work with, so nothing downstream
 * knows the payload changed.
 *
 * This file also starts the request when the URL already names a tab that
 * needs the rows. The tab cannot mount until the main bundle has executed,
 * which on a throttled phone is about a second after this file runs; asking
 * for the file here removes that wait.
 *
 * A payload that fails validation throws, and the caller falls back to the
 * full dataset.
 */
(function () {
  'use strict';

  var COMPACT_URL = '/data/visa_compact.json';
  var pending = null;
  var cached = null;

  function decode(payload) {
    if (!payload || payload.v !== 1 || !Array.isArray(payload.dates) || !Array.isArray(payload.days)) {
      throw new Error('visa_compact: unsupported payload');
    }
    if (payload.dates.length !== payload.days.length) {
      throw new Error('visa_compact: dates and days disagree');
    }
    var notes = Object.create(null);
    (Array.isArray(payload.notes) ? payload.notes : []).forEach(function (note) {
      if (!Array.isArray(note) || !note[0]) return;
      (notes[note[0]] || (notes[note[0]] = [])).push([String(note[1]), String(note[2])]);
    });

    var rows = [];
    for (var d = 0; d < payload.dates.length; d += 1) {
      var date = String(payload.dates[d]);
      var day = payload.days[d] || '';
      if (day) {
        var parts = day.split(',');
        var total = 0;
        for (var i = 0; i < parts.length; i += 1) {
          var part = parts[i];
          if (!part) continue;
          var flag = part.charAt(part.length - 1);
          var delta = Number(part.slice(0, -1));
          if (flag !== 'A' && flag !== 'R') throw new Error('visa_compact: bad decision flag');
          if (!isFinite(delta)) throw new Error('visa_compact: bad number');
          total = i === 0 ? delta : total + delta;
          rows.push([date, String(total), flag === 'A' ? 'Approved' : 'Refused']);
        }
      }
      var extra = notes[date];
      if (extra) {
        for (var n = 0; n < extra.length; n += 1) {
          rows.push([date, extra[n][0], extra[n][1]]);
        }
      }
    }
    if (!rows.length) throw new Error('visa_compact: no rows');
    if (payload.total && rows.length !== payload.total) {
      throw new Error('visa_compact: expected ' + payload.total + ' rows, decoded ' + rows.length);
    }
    return rows;
  }

  // One request per page load. A rejection clears the promise so a later
  // caller can retry instead of inheriting the failure forever.
  function rows() {
    if (cached) return Promise.resolve(cached);
    if (pending) return pending;
    pending = window.fetch(COMPACT_URL, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        cached = decode(payload);
        return cached;
      })
      .catch(function (error) {
        pending = null;
        throw error;
      });
    return pending;
  }

  function wantedTabNeedsRows() {
    var search = String((window.location && window.location.search) || '');
    var hash = String((window.location && window.location.hash) || '');
    return /(?:^|[?&#])tab=(?:history|saved)(?:[&#]|$)/.test(search + hash);
  }

  window.IVVisaCompact = { decode: decode, rows: rows };

  if (wantedTabNeedsRows()) {
    rows().catch(function () { /* the tracker falls back to the full file */ });
  }
})();
