/*
 * One set of plain words for every async state on the site.
 *
 * The tracker paints four states around its data: loading, empty, stale and
 * failed. Before this file each surface wrote its own sentence ("Search could
 * not be completed", "Decisions could not be loaded", "This section could not
 * load"), which made the same situation sound like different problems. Keep
 * the wording here and reuse it; a reader who sees two of these on one page
 * should get the same sentence both times.
 */
(function () {
    'use strict';
    var copy = {
        loading: 'Checking the latest official files\u2026',
        empty: 'No published decision matches that number yet.',
        stale: 'Showing the last file we received. A newer file could not be checked.',
        failed: 'We could not load the latest official files.',
        retry: 'Try again',
        retryNote: 'Check your connection, then try again. Your number is not lost.'
    };
    window.IVState = copy;
    // ES module builds and the older inline scripts both read this global.
    window.IV_STATE = copy;
})();
