/* Punto Técnico · validación, anti-doble envío y envío a Apps Script */
(function () {
  'use strict';

  // URL /exec de la Aplicación web (implementación "Formulario v1", cuenta saludpublicaeia)
  var ENDPOINT_URL = 'https://script.google.com/macros/s/AKfycbwXiI9MsLtvha5GqHZrr5f2wtp6CPkoVs5-YJUw-VlRLZL-Z-d2sz7HqV8DeC-v07uQFw/exec';
  var TIMEOUT_MS = 15000;
  var COOLDOWN_MS = 60000; // tras un envío exitoso, bloquea reenvíos durante 1 min

  var form = document.getElementById('requestForm');
  var btn = document.getElementById('submitBtn');
  var statusBox = document.getElementById('formStatus');
  var desc = document.getElementById('descripcion');
  var descCount = document.getElementById('descCount');
  var yearEl = document.getElementById('year');
  var sending = false;
  var startedAt = Date.now();

  if (yearEl) yearEl.textContent = new Date().getFullYear();
  if (!form) return;

  desc.addEventListener('input', function () { descCount.textContent = desc.value.length; });

  // Solo dígitos en teléfono y CP
  ['telefono', 'cp'].forEach(function (id) {
    form.elements[id].addEventListener('input', function (e) {
      e.target.value = e.target.value.replace(/[^\d\s]/g, '');
    });
  });

  function digits(v) { return String(v || '').replace(/\D/g, ''); }

  function normalizePhone(v) {
    var d = digits(v);
    if (d.length === 12 && d.indexOf('52') === 0) d = d.slice(2);
    if (d.length === 13 && d.indexOf('521') === 0) d = d.slice(3);
    return d;
  }

  var rules = {
    nombre: function (v) {
      v = v.trim();
      if (v.length < 2) return 'Escribe tu nombre.';
      if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]+$/.test(v)) return 'Usa solo letras.';
      return '';
    },
    telefono: function (v) {
      return normalizePhone(v).length === 10 ? '' : 'Escribe un número de 10 dígitos.';
    },
    servicio: function (v) { return v ? '' : 'Elige un servicio.'; },
    cp: function (v) { return /^\d{5}$/.test(v.trim()) ? '' : 'El código postal tiene 5 dígitos.'; },
    privacidad: function (_, el) { return el.checked ? '' : 'Necesitamos tu aceptación para contactarte.'; }
  };

  function setError(name, msg) {
    var el = form.elements[name];
    var field = el.closest('.field');
    var slot = form.querySelector('.error[data-for="' + name + '"]');
    if (slot) slot.textContent = msg;
    field.classList.toggle('has-error', !!msg);
    el.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }

  function validateField(name) {
    var el = form.elements[name];
    var msg = rules[name](el.value, el);
    setError(name, msg);
    return !msg;
  }

  function validateAll() {
    var firstBad = null;
    Object.keys(rules).forEach(function (name) {
      if (!validateField(name) && !firstBad) firstBad = form.elements[name];
    });
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  Object.keys(rules).forEach(function (name) {
    var el = form.elements[name];
    el.addEventListener('blur', function () { validateField(name); });
    el.addEventListener('change', function () {
      if (el.closest('.field').classList.contains('has-error')) validateField(name);
    });
  });

  function lock(on) {
    sending = on;
    btn.disabled = on;
    btn.classList.toggle('is-loading', on);
    btn.querySelector('.btn__label').textContent = on ? 'Enviando…' : 'Enviar solicitud';
  }

  function showStatus(type, html) {
    statusBox.className = 'status status--' + type;
    statusBox.innerHTML = html;
    statusBox.hidden = false;
    statusBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cooldownActive() {
    try {
      var last = Number(localStorage.getItem('tec_last_sent') || 0);
      return Date.now() - last < COOLDOWN_MS;
    } catch (e) { return false; }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return; // bloqueo anti-doble envío

    if (!validateAll()) return;

    if (cooldownActive()) {
      showStatus('error', 'Ya recibimos tu solicitud hace un momento. Si necesitas algo más, escríbenos por WhatsApp.');
      return;
    }

    var payload = {
      nombre: form.elements.nombre.value.trim(),
      telefono: normalizePhone(form.elements.telefono.value),
      servicio: form.elements.servicio.value,
      cp: form.elements.cp.value.trim(),
      descripcion: form.elements.descripcion.value.trim(),
      horario: form.elements.horario.value,
      privacidad: form.elements.privacidad.checked,
      empresa: form.elements.empresa.value, // honeypot
      elapsedMs: Date.now() - startedAt,     // los bots envían en < 3 s
      pagina: location.href,
      userAgent: navigator.userAgent
    };

    lock(true);
    statusBox.hidden = true;

    var controller = 'AbortController' in window ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, TIMEOUT_MS);

    fetch(ENDPOINT_URL, {
      method: 'POST',
      // text/plain evita el preflight CORS (Apps Script no responde OPTIONS)
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller ? controller.signal : undefined
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.ok) throw new Error((data && data.error) || 'Respuesta inválida');
        try { localStorage.setItem('tec_last_sent', String(Date.now())); } catch (err) {}
        form.reset();
        descCount.textContent = '0';
        showStatus('ok',
          '¡Listo, ' + escapeHtml(payload.nombre.split(' ')[0]) + '! Recibimos tu solicitud.' +
          '<span class="folio">Folio: ' + escapeHtml(data.folio) + '</span>' +
          'Te escribiremos por WhatsApp en breve. Guarda tu folio.');
        // Mantiene el botón bloqueado hasta que termine el cooldown
        btn.classList.remove('is-loading');
        btn.querySelector('.btn__label').textContent = 'Solicitud enviada ✓';
        setTimeout(function () { lock(false); }, COOLDOWN_MS);
      })
      .catch(function (err) {
        console.error('[TEC] Error al enviar:', err);
        var aborted = err && err.name === 'AbortError';
        showStatus('error',
          (aborted ? 'La conexión tardó demasiado. ' : 'No pudimos enviar tu solicitud. ') +
          'Intenta de nuevo o <a href="https://wa.me/523331828888" target="_blank" rel="noopener">escríbenos por WhatsApp</a>.');
        lock(false);
      })
      .finally(function () { clearTimeout(timer); });
  });
})();
