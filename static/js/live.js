(function () {
  'use strict';

  let isStreaming = false;
  let statusInterval = null;
  let startIdleHtml = null;
  let stopIdleHtml = null;
  let stopInFlight = false;

  function showLiveError(message) {
    const el = document.getElementById('live-error-message');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 8000);
  }

  function setLiveStatus(mode) {
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    if (dot) {
      dot.className = 'h-2 w-2 rounded-full ' + (
        mode === 'alert' ? 'bg-red-500' :
        mode === 'live' ? 'bg-green-500' :
        'bg-white/30'
      );
    }
    if (text) {
      const base = 'font-label-sm font-semibold ';
      if (mode === 'live') {
        text.className = base + 'text-green-400';
        text.textContent = 'EN VIVO';
      } else if (mode === 'alert') {
        text.className = base + 'text-red-400';
        text.textContent = 'EN VIVO';
      } else {
        text.className = base + 'text-on-surface-variant';
        text.textContent = 'DESCONECTADO';
      }
    }
  }

  function updateSourceInput() {
    const sourceType = document.getElementById('sourceType');
    if (!sourceType) return;
    const webcamGroup = document.getElementById('webcamSelect');
    const urlGroup = document.getElementById('urlInput');
    const isWebcam = sourceType.value === 'webcam';
    if (webcamGroup) webcamGroup.classList.toggle('hidden', !isWebcam);
    if (urlGroup) {
      urlGroup.classList.toggle('hidden', isWebcam);
      urlGroup.classList.toggle('flex', !isWebcam);
    }
  }

  async function startStream() {
    const sourceType = document.getElementById('sourceType');
    const threshold = document.getElementById('threshold');
    const btn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const placeholder = document.getElementById('placeholder');
    const img = document.getElementById('stream-img');
    if (!sourceType || !threshold || !btn || !stopBtn || !placeholder || !img) return;
    if (btn.disabled || stopInFlight) return;
    const startedFromButton = document.activeElement === btn;
    let started = false;
    if (startIdleHtml === null) startIdleHtml = btn.innerHTML;

    let source;
    if (sourceType.value === 'webcam') {
      source = document.getElementById('cameraIndex').value;
    } else {
      source = document.getElementById('streamUrl').value;
      if (!source) {
        showLiveError('Ingresa la URL del stream.');
        return;
      }
    }

    const ancho = btn.offsetWidth;
    if (ancho > 0) btn.style.minWidth = ancho + 'px';
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Conectando…';

    try {
      const response = await fetch('/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream_id: 'main',
          source: source,
          crowd_threshold: parseInt(threshold.value, 10),
        }),
      });

      const data = await response.json();

      if (data.success) {
        started = true;
        isStreaming = true;
        btn.classList.add('hidden');
        stopBtn.classList.remove('hidden');
        if (startedFromButton) stopBtn.focus();
        placeholder.classList.add('hidden');

        img.classList.add('hidden');
        img.onload = function () {
          img.classList.remove('hidden');
        };
        img.onerror = function () {
          img.classList.add('hidden');
          placeholder.classList.remove('hidden');
          showLiveError('No se pudo cargar la señal de video.');
        };
        img.src = '/live/feed/main?' + Date.now();

        setLiveStatus('live');
        if (statusInterval) clearInterval(statusInterval);
        statusInterval = setInterval(updateStatus, 1000);
      } else {
        showLiveError('No se pudo iniciar: ' + (data.error || data.message || 'error desconocido'));
      }
    } catch (error) {
      showLiveError('Error de conexión: ' + error.message);
    } finally {
      btn.innerHTML = startIdleHtml || (window.IrisIcons.html('play-bold') + ' Iniciar monitoreo');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.style.minWidth = '';
      if (!started && startedFromButton && document.activeElement !== btn) {
        btn.focus();
      }
    }
  }

  async function stopStream() {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const placeholder = document.getElementById('placeholder');
    if (stopInFlight) return;
    const startedFromStop = Boolean(stopBtn && document.activeElement === stopBtn);
    stopInFlight = true;

    if (stopBtn) {
      if (stopIdleHtml === null) stopIdleHtml = stopBtn.innerHTML;
      const ancho = stopBtn.offsetWidth;
      if (ancho > 0) stopBtn.style.minWidth = ancho + 'px';
      stopBtn.disabled = true;
      stopBtn.setAttribute('aria-busy', 'true');
      stopBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Desconectando…';
    }

    try {
      await fetch('/live/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stream_id: 'main' }),
      });
    } catch (error) {
      /* el stream local se detiene igualmente */
    } finally {
      stopInFlight = false;
      if (stopBtn) {
        stopBtn.innerHTML = stopIdleHtml || (window.IrisIcons.html('stop-bold') + ' Detener transmisión');
        stopBtn.disabled = false;
        stopBtn.removeAttribute('aria-busy');
        stopBtn.style.minWidth = '';
      }

      isStreaming = false;
      if (startBtn) startBtn.classList.remove('hidden');
      if (stopBtn) stopBtn.classList.add('hidden');
      if (placeholder) placeholder.classList.remove('hidden');

      const img = document.getElementById('stream-img');
      if (img) {
        img.onload = null;
        img.onerror = null;
        img.classList.add('hidden');
        img.removeAttribute('src');
      }

      setLiveStatus('disconnected');

      if (statusInterval) {
        clearInterval(statusInterval);
        statusInterval = null;
      }

      if (startedFromStop && startBtn && !startBtn.classList.contains('hidden')) {
        startBtn.focus();
      }
    }
  }

  async function updateStatus() {
    if (!isStreaming) return;

    try {
      const response = await fetch('/live/status/main');
      const data = await response.json();

      const fpsEl = document.getElementById('stat-fps');
      const peopleEl = document.getElementById('stat-people');
      const vehiclesEl = document.getElementById('stat-vehicles');
      if (fpsEl) fpsEl.textContent = data.fps || 0;
      if (peopleEl) peopleEl.textContent = data.person_count || 0;
      if (vehiclesEl) vehiclesEl.textContent = data.vehicle_count || 0;

      const statusEl = document.getElementById('stat-status');
      if (statusEl) {
        if (data.is_anomaly) {
          statusEl.textContent = 'ALERTA';
          statusEl.classList.remove('text-green-400');
          statusEl.classList.add('text-red-400');
          setLiveStatus('alert');
          showAlert(data.anomaly_types || []);
        } else {
          statusEl.textContent = 'OK';
          statusEl.classList.remove('text-red-400');
          statusEl.classList.add('text-green-400');
          setLiveStatus('live');
        }
      }
    } catch (error) {
      /* el siguiente ciclo reintenta */
    }
  }

  function showAlert(types) {
    const toast = document.getElementById('toast-alert');
    const detail = document.getElementById('alert-detail');
    if (!toast || !detail) return;
    detail.textContent = Array.isArray(types) ? types.join(', ') : String(types);
    toast.classList.add('show');
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(function () {
      toast.classList.remove('show');
    }, 5000);
  }

  function dismissAlert() {
    const toast = document.getElementById('toast-alert');
    if (toast) toast.classList.remove('show');
  }

  function init() {
    const sourceType = document.getElementById('sourceType');
    if (sourceType) sourceType.addEventListener('change', updateSourceInput);
    const startBtn = document.getElementById('startBtn');
    if (startBtn) startBtn.addEventListener('click', startStream);
    const stopBtn = document.getElementById('stopBtn');
    if (stopBtn) stopBtn.addEventListener('click', stopStream);
    const dismissBtn = document.getElementById('dismiss-alert-btn');
    if (dismissBtn) dismissBtn.addEventListener('click', dismissAlert);
    updateSourceInput();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
