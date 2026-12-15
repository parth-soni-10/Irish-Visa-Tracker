/* Render the opt-in partner directory on /embed. */
(function () {
  'use strict';

  var box = document.getElementById('partner-directory-list');
  if (!box) return;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function label(type) {
    return {
      university: 'University',
      adviser: 'Adviser',
      community: 'Community',
      media: 'Media',
    }[type] || 'Site';
  }

  fetch('/data/partner-embeds.json', { headers: { Accept: 'application/json' } })
    .then(function (response) {
      if (!response.ok) throw new Error('partner data unavailable');
      return response.json();
    })
    .then(function (data) {
      var partners = (data && data.partners) || [];
      if (!partners.length) {
        box.innerHTML = '<p class="small-note">No partners are listed yet. The directory stays empty until a page opts in; an empty list is not a claim that nobody embeds the badge.</p>';
        return;
      }
      box.innerHTML = '<ul class="partner-list">' + partners.map(function (partner) {
        return '<li><a href="' + esc(partner.url) + '" rel="noopener">' + esc(partner.name) + '</a> ' +
          '<span class="small-note">' + esc(label(partner.type)) + '</span></li>';
      }).join('') + '</ul>';
    })
    .catch(function () {
      box.innerHTML = '<p class="small-note">The partner directory is unavailable right now. The badge snippets above are unaffected.</p>';
    });
})();
