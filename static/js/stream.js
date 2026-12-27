(function () {
  'use strict';

  let isStreaming = false;
  let statusInterval = null;
  let startIdleHtml = null;
  let stopInFlight = false;

  const startBtn = document.getElementById('startMonitoring');
  const sourceSelect = document.getElementById('sourceSelect');
  const cameraContainer = document.getElementById('cameraSelectContainer');
  const urlContainer = document.getElementById('urlInputContainer');
  const urlInput = document.getElementById('streamUrlInput');
  const modelSelect = document.getElementById('model-select');
  const confidenceSlider = document.getElementById('confidence-slider');
  const confidenceValue = document.getElementById('confidence-value');

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initConfidenceSlider() {
    if (confidenceSlider && confidenceValue) {
      confidenceSlider.addEventListener('input', function (event) {
        confidenceValue.textContent = event.target.value;
      });
    }
  }

  function initSourceSelect() {
    if (!sourceSelect) return;
    sourceSelect.addEventListener('change', function () {
      const isWebcam = sourceSelect.value === 'webcam';
      if (cameraContainer) cameraContainer.classList.toggle('hidden', !isWebcam);
      if (urlContainer) {
        urlContainer.classList.toggle('hidden', isWebcam);
        urlContainer.classList.toggle('flex', !isWebcam);
      }
    });
  }

  function setStreamStatus(label, isLive) {
    const labelEl = document.getElementById('statusLabel');
    const dotEl = document.getElementById('statusIndicator');
    if (labelEl) {
      labelEl.textContent = label;
      labelEl.classList.toggle('text-green-400', isLive);
      labelEl.classList.toggle('text-on-surface', !isLive);
    }
    if (dotEl) {
      dotEl.classList.toggle('bg-green-500', isLive);
      dotEl.classList.toggle('bg-red-500', !isLive);
    }
  }

  function resetStreamView() {
    const canvas = document.getElementById('streamCanvas');
    const loadingIcon = document.getElementById('loadingIcon');
    if (canvas) {
      canvas.replaceChildren();
      canvas.classList.add('hidden');
    }
    if (loadingIcon) loadingIcon.classList.remove('hidden');
    const loadingText = document.getElementById('loadingText');
    if (loadingText) loadingText.textContent = 'Esperando señal de video…';
    setStreamStatus('Desconectado', false);
  }

  function setStreamButton(streaming) {
    if (!startBtn) return;
    startBtn.innerHTML = streaming
      ? window.IrisIcons.html('stop-bold') + ' Detener monitoreo'
      : (startIdleHtml || (window.IrisIcons.html('play-bold') + ' Iniciar monitoreo'));
    startBtn.disabled = false;
    startBtn.removeAttribute('aria-busy');
    startBtn.style.minWidth = '';
    startBtn.classList.toggle('btn-primary', !streaming);
    startBtn.classList.toggle('btn-danger', streaming);
  }

  async function startStream(config) {
    if (!startBtn || startBtn.disabled) return;
    if (startIdleHtml === null) startIdleHtml = startBtn.innerHTML;
    const ancho = startBtn.offsetWidth;
    if (ancho > 0) startBtn.style.minWidth = ancho + 'px';
    startBtn.disabled = true;
    startBtn.setAttribute('aria-busy', 'true');
    startBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Conectando…';

    try {
      const body = {
        stream_id: 'main',
        source: config.source,
        crowd_threshold: parseInt(config.threshold, 10),
        confidence: parseFloat(config.confidence),
      };
      if (config.modelName) body.model_name = config.modelName;

      const response = await fetch('/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (data && data.success === true) {
        isStreaming = true;
        setStreamButton(true);

        const canvas = document.getElementById('streamCanvas');
        const loadingIcon = document.getElementById('loadingIcon');
        const loadingText = document.getElementById('loadingText');
        setStreamStatus('En vivo', true);
        if (loadingText) loadingText.textContent = 'Conectando señal de video…';

        const img = new Image();
        img.alt = 'Señal de video en vivo';
        img.className = 'h-full w-full object-contain';
        img.onload = function () {
          if (canvas) canvas.classList.remove('hidden');
          if (loadingIcon) loadingIcon.classList.add('hidden');
        };
        img.onerror = function () {
          img.remove();
          if (canvas) canvas.classList.add('hidden');
          if (loadingIcon) loadingIcon.classList.remove('hidden');
          showStreamError('No se pudo cargar la señal de video.');
        };
        if (canvas) canvas.replaceChildren(img);
        img.src = '/live/feed/main?t=' + Date.now();

        if (statusInterval) clearInterval(statusInterval);
        statusInterval = setInterval(updateStatus, 1000);
      } else {
        throw new Error((data && (data.message || data.error)) || 'No se pudo iniciar la conexión.');
      }
    } catch (error) {
      showStreamError('No se pudo iniciar el monitoreo: ' + error.message);
      isStreaming = false;
      setStreamButton(false);
      resetStreamView();
    }
  }

  async function stopStream() {
    if (!startBtn || stopInFlight || startBtn.disabled) return;
    stopInFlight = true;
    if (statusInterval) {
      clearInterval(statusInterval);
      statusInterval = null;
    }
    const ancho = startBtn.offsetWidth;
    if (ancho > 0) startBtn.style.minWidth = ancho + 'px';
    startBtn.disabled = true;
    startBtn.setAttribute('aria-busy', 'true');
    startBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Desconectando…';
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
      isStreaming = false;
      setStreamButton(false);
      resetStreamView();
    }
  }

  async function updateStatus() {
    try {
      const response = await fetch('/live/status/main');
      const data = await response.json();
      const fpsEl = document.getElementById('metric-fps');
      const peopleEl = document.getElementById('metric-people');
      if (fpsEl) fpsEl.textContent = data.fps || 0;
      if (peopleEl) peopleEl.textContent = data.person_count || 0;

      const modelEl = document.getElementById('metric-model');
      if (modelEl) modelEl.textContent = data.model_name || 'predeterminado';

      const statusEl = document.getElementById('metric-status');
      if (statusEl) {
        statusEl.textContent = data.is_anomaly ? 'Alerta' : 'OK';
        statusEl.classList.toggle('text-green-500', !data.is_anomaly);
        statusEl.classList.toggle('text-red-400', !!data.is_anomaly);
      }

      const classContainer = document.getElementById('class-metrics');
      if (classContainer && data.class_counts) {
        const entries = Object.entries(data.class_counts);
        classContainer.innerHTML = entries.map(function (entry) {
          const className = entry[0];
          const count = entry[1];
          return '<div class="surface-card flex flex-col items-center justify-center p-stack-md text-center">' +
            '<span class="font-label-sm text-label-sm text-on-surface-variant">' + escapeHtml(className) + '</span>' +
            '<div class="mt-1 font-headline-md text-headline-md text-on-surface">' + escapeHtml(count) + '</div>' +
          '</div>';
        }).join('');
      }
    } catch (error) {
      stopStream();
    }
  }

  function showStreamError(message) {
    const el = document.getElementById('stream-error-message');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 8000);
  }

  if (startBtn) {
    startBtn.addEventListener('click', async function () {
      if (!isStreaming) {
        const source = sourceSelect.value === 'webcam'
          ? document.getElementById('cameraSelect').value
          : (urlInput ? urlInput.value : '');
        if (!source) {
          showStreamError('Ingresa una URL válida o selecciona una cámara.');
          return;
        }
        await startStream({
          source: source,
          threshold: document.getElementById('sensitivitySelect').value,
          confidence: confidenceSlider ? confidenceSlider.value : '0.45',
          modelName: modelSelect ? modelSelect.value : '',
        });
      } else {
        await stopStream();
      }
    });
  }

  async function init() {
    initSourceSelect();
    initConfidenceSlider();
    if (window.IrisModelInfo) await window.IrisModelInfo.init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
