(function () {
  'use strict';

  var menus = Array.prototype.slice.call(
    document.querySelectorAll('details.sitebar-more, details.sitebar-prefs, details.sitebar-mobile')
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
})();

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
})();
