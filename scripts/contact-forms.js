(function() {
  var forms = document.querySelectorAll('form[data-async-form]');
  if (!forms.length) return;

  function formBody(form) {
    var body = new URLSearchParams();
    new FormData(form).forEach(function(value, key) {
      body.append(key, value);
    });
    return body.toString();
  }

  function setStatus(form, message, kind) {
    var status = form.querySelector('.contact-form-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-success', kind === 'success');
    status.classList.toggle('is-error', kind === 'error');
    var summary = ensureSummary(form);
    if (kind === 'error') {
      summary.textContent = message;
      summary.hidden = false;
      try { summary.focus({ preventScroll: false }); } catch (error) { summary.focus(); }
    } else {
      summary.hidden = true;
    }
  }

  // A long form needs one announced error summary at the top, not only a
  // coloured line under the last field.
  function ensureSummary(form) {
    var summary = form.querySelector('.contact-error-summary');
    if (summary) return summary;
    summary = document.createElement('div');
    summary.className = 'contact-error-summary';
    summary.setAttribute('role', 'alert');
    summary.setAttribute('tabindex', '-1');
    summary.hidden = true;
    form.insertBefore(summary, form.firstChild);
    return summary;
  }

  function fieldLabel(form, field) {
    if (field.id) {
      var label = form.querySelector('label[for="' + field.id + '"]');
      if (label) return label.textContent.replace(/\s+/g, ' ').trim().replace(/:$/, '');
    }
    return field.getAttribute('name') || 'field';
  }

  function validateTimeline(form) {
    var applied = form.elements.applied.value;
    var decided = form.elements.decided.value;
    var today = new Date().toISOString().slice(0, 10);
    if (!applied || !decided) {
      setStatus(form, 'Please fill in both dates.', 'error');
      return false;
    }
    if (applied < '2020-01-01' || applied > decided || decided > today) {
      setStatus(form, 'Those dates don\u2019t look right - applied must come first and decided can\u2019t be in the future.', 'error');
      return false;
    }
    return true;
  }

  function prefillCorrection() {
    var form = document.getElementById('correction-form');
    if (!form || !window.location.search) return;
    var params = new URLSearchParams(window.location.search);
    var office = params.get('office');
    var reportDate = params.get('report_date');
    var sourceUrl = params.get('source_url');
    if (office && form.elements.office) {
      var match = Array.prototype.some.call(form.elements.office.options, function(option) {
        return option.value === office;
      });
      if (match) form.elements.office.value = office;
    }
    if (reportDate && /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && form.elements.report_date) {
      form.elements.report_date.value = reportDate;
    }
    if (sourceUrl && /^https?:\/\//i.test(sourceUrl) && form.elements.source_url) {
      form.elements.source_url.value = sourceUrl;
    }
  }

  prefillCorrection();

  forms.forEach(function(form) {
    ensureSummary(form);
    var invalidTimer = null;
    form.addEventListener('invalid', function() {
      if (invalidTimer) return;
      invalidTimer = window.setTimeout(function() {
        invalidTimer = null;
        var names = Array.prototype.filter.call(form.elements, function(field) {
          return field.willValidate && field.validationMessage && !field.validity.valid;
        }).map(function(field) { return fieldLabel(form, field); });
        if (!names.length) return;
        var summary = ensureSummary(form);
        summary.textContent = 'Please fix: ' + names.join(', ') + '.';
        summary.hidden = false;
        try { summary.focus({ preventScroll: false }); } catch (error) { summary.focus(); }
      }, 0);
    }, true);
    form.addEventListener('submit', function(event) {
      event.preventDefault();
      if (form.dataset.submitting === '1') return;
      if (form.id === 'timeline-form' && !validateTimeline(form)) return;

      var button = form.querySelector('button[type="submit"]');
      var original = button ? button.textContent : '';
      form.dataset.submitting = '1';
      form.setAttribute('aria-busy', 'true');
      if (button) {
        button.disabled = true;
        button.textContent = 'Sending\u2026';
      }
      setStatus(form, 'Sending\u2026');

      fetch(form.getAttribute('action') || window.location.pathname, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'Accept': 'application/json'
        },
        body: formBody(form)
      }).then(function(response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        form.reset();
        setStatus(
          form,
          form.id === 'timeline-form'
            ? 'Thanks - your timeline has been shared. It appears after the nightly sync.'
            : form.id === 'correction-form'
              ? 'Thanks - your data error report has been received.'
              : 'Thanks - your feedback has been received.',
          'success'
        );
      }).catch(function() {
        setStatus(form, 'Could not submit. Please try again, or email instead.', 'error');
      }).finally(function() {
        form.dataset.submitting = '0';
        form.removeAttribute('aria-busy');
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
      });
    });
  });
})();
