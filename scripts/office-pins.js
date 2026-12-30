(function (root) {
  'use strict';

  var STORAGE_KEY = 'iv-pinned-offices-v1';

  function sanitizePinned(value, valid) {
    if (!Array.isArray(value)) return [];
    var allowed = valid && valid.length ? valid : null;
    var seen = {};
    var out = [];
    for (var i = 0; i < value.length; i += 1) {
      var slug = String(value[i] || '');
      if (!slug || seen[slug]) continue;
      if (allowed && allowed.indexOf(slug) === -1) continue;
      seen[slug] = true;
      out.push(slug);
    }
    return out;
  }

  function readPinned(storage, valid) {
    if (!storage) return [];
    try {
      var raw = storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      return sanitizePinned(JSON.parse(raw), valid);
    } catch (error) {
      return [];
    }
  }

  function writePinned(storage, pinned) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(sanitizePinned(pinned)));
      return true;
    } catch (error) {
      return false;
    }
  }

  function officeName(button) {
    if (button.dataset && button.dataset.officeName) return button.dataset.officeName;
    var label = String(button.textContent || '').trim();
    return label.replace(/^(Pin|Unpin|Pinned)\s+/i, '') || label;
  }

  function init(doc, storage) {
    if (!doc) return null;
    var list = doc.querySelector('.office-directory-list');
    if (!list) return null;
    var buttons = Array.prototype.slice.call(doc.querySelectorAll('[data-office-pin]'));
    if (!buttons.length) return null;
    var bySlug = {};
    var valid = [];
    var originalOrder = [];
    buttons.forEach(function (button) {
      var slug = button.getAttribute('data-office-pin');
      if (!slug) return;
      var li = button.closest ? button.closest('li') : button.parentNode;
      if (!li) return;
      bySlug[slug] = { button: button, li: li, name: officeName(button) };
      valid.push(slug);
      originalOrder.push(slug);
      button.hidden = false;
      button.addEventListener('click', function () {
        toggle(doc, list, storage, slug, bySlug, valid, originalOrder);
      });
    });

    var note = doc.querySelector('[data-office-pin-note]');
    if (note) note.hidden = false;

    var pinned = readPinned(storage, valid);
    applyPinned(doc, list, bySlug, originalOrder, pinned);
    return {
      getPinned: function () { return pinned.slice(); },
      apply: function (next) {
        pinned = sanitizePinned(next, valid);
        applyPinned(doc, list, bySlug, originalOrder, pinned);
      },
    };
  }

  function applyPinned(doc, list, bySlug, originalOrder, pinned) {
    var active = doc.activeElement || null;
    var focusSlug = null;
    if (active) {
      for (var slug in bySlug) {
        if (bySlug[slug].button === active) {
          focusSlug = slug;
          break;
        }
      }
    }
    var pinnedSet = {};
    pinned.forEach(function (slug) { pinnedSet[slug] = true; });
    var order = pinned.filter(function (slug) { return bySlug[slug]; })
      .concat(originalOrder.filter(function (slug) { return !pinnedSet[slug]; }));
    order.forEach(function (slug) {
      var entry = bySlug[slug];
      if (!entry) return;
      var isPinned = Boolean(pinnedSet[slug]);
      entry.li.classList.toggle('is-pinned', isPinned);
      entry.button.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      entry.button.setAttribute('aria-label', isPinned
        ? 'Unpin ' + entry.name + ' from the top of the office list'
        : 'Pin ' + entry.name + ' to the top of the office list');
      entry.button.textContent = (isPinned ? 'Unpin ' : 'Pin ') + entry.name;
      list.appendChild(entry.li);
    });
    // Moving the focused button's list item to the top drops focus to body in
    // browsers. Put it back on the same control so keyboard pinning can continue.
    var button = focusSlug ? bySlug[focusSlug].button : null;
    if (button && doc.activeElement !== button && typeof button.focus === 'function') {
      button.focus();
    }
    var status = doc.getElementById('office-pin-status');
    if (status) {
      var names = pinned.map(function (slug) { return bySlug[slug] ? bySlug[slug].name : ''; }).filter(Boolean);
      status.textContent = names.length
        ? 'Pinned offices: ' + names.join(', ') + '. Saved on this device only.'
        : 'No pinned offices. The office list is in its default order.';
    }
  }

  function toggle(doc, list, storage, slug, bySlug, valid, originalOrder) {
    if (!bySlug[slug]) return;
    var current = readPinned(storage, valid);
    var index = current.indexOf(slug);
    if (index >= 0) current.splice(index, 1);
    else current.push(slug);
    current = sanitizePinned(current, valid);
    writePinned(storage, current);
    applyPinned(doc, list, bySlug, originalOrder, current);
  }

  root.IVOfficePins = {
    STORAGE_KEY: STORAGE_KEY,
    sanitizePinned: sanitizePinned,
    readPinned: readPinned,
    writePinned: writePinned,
    applyPinned: applyPinned,
    init: init,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        init(document, root.localStorage);
      });
    } else {
      init(document, root.localStorage);
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
