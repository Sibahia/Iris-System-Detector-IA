(function () {
  'use strict';

  let currentResult = null;
  let currentIdempotencyKey = null;
  let activeAnalysis = null;
  const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'];
  const IMAGE_POLL_INTERVAL_MS = 1000;
  const IMAGE_POLL_REQUEST_TIMEOUT_MS = 15000;
  const IMAGE_POLL_MAX_RETRIES = 3;
  const IMAGE_POLL_RETRY_DELAY_MS = 1000;
  const IMAGE_UPLOAD_TIMEOUT_MS = 120000;
  const IMAGE_TOTAL_TIMEOUT_MS = 180000;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initFileUpload() {
    const dropzone = document.getElementById('dropzone-zone');
    const fileInput = document.getElementById('image-input');
    const dropzoneText = document.getElementById('dropzone-text');
    const fileInfo = document.getElementById('file-info');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', function () {
      fileInput.click();
    });

    fileInput.addEventListener('change', function () {
      const file = fileInput.files[0];
      if (!file) return;

      currentIdempotencyKey = null;
      const ext = '.' + file.name.split('.').pop().toLowerCase();
      if (ALLOWED_IMAGE_EXTS.indexOf(ext) === -1) {
        showError('Tipo de archivo no permitido. Formatos aceptados: JPG, PNG, GIF, BMP y WEBP.');
        return;
      }

      dropzoneText.textContent = file.name;
      fileInfo.textContent = (file.size / 1024 / 1024).toFixed(2) + ' MB';
      const reader = new FileReader();
      reader.onload = function (event) {
        dropzone.style.backgroundImage = 'url(' + event.target.result + ')';
        dropzone.classList.add('has-image');
      };
      reader.readAsDataURL(file);
      hideError();
    });

    dropzone.addEventListener('dragover', function (event) {
      event.preventDefault();
      dropzone.classList.add('is-dragover');
    });

    ['dragleave', 'drop'].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        event.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    });

    dropzone.addEventListener('drop', function (event) {
      if (event.dataTransfer.files.length > 0) {
        fileInput.files = event.dataTransfer.files;
        fileInput.dispatchEvent(new Event('change'));
      }
    });
  }

  async function initConfigInfo() {
    try {
      const response = await fetch('/config');
      const config = await response.json();
      const info = document.getElementById('file-info');
      if (info && config.max_file_size_mb) {
        info.textContent = 'Tamaño máximo de archivo: ' + config.max_file_size_mb + ' MB';
      }
    } catch (error) {
      /* la información de tamaño es opcional */
    }
  }

  function initConfidenceSlider() {
    const slider = document.getElementById('confidence-slider');
    const valueDisplay = document.getElementById('confidence-value');
    if (slider && valueDisplay) {
      slider.addEventListener('input', function (event) {
        valueDisplay.textContent = event.target.value;
      });
    }
  }

  function initAnalyzeButton() {
    const btn = document.getElementById('analyze-btn');
    if (!btn) return;
    btn.addEventListener('click', handleAnalyze);
  }

  function createAnalysisError(message, code) {
    const error = new Error(message);
    if (code) error.code = code;
    return error;
  }

  function totalTimeoutError() {
    return createAnalysisError(
      'El análisis tardó demasiado tiempo. Revisa tu conexión e inténtalo de nuevo.',
      'TOTAL_TIMEOUT'
    );
  }

  function abortedError() {
    const error = createAnalysisError('Análisis cancelado.', 'ABORTED');
    error.name = 'AbortError';
    return error;
  }

  function createIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  function parseJsonText(text) {
    if (!text) return { ok: false, data: null };
    try {
      return { ok: true, data: JSON.parse(text) };
    } catch (error) {
      return { ok: false, data: null };
    }
  }

  function getResponseError(result, fallback) {
    const data = result && result.parsed && result.parsed.ok ? result.parsed.data : null;
    if (data && typeof data.detail === 'string' && data.detail.trim()) {
      return data.detail;
    }
    const status = result && result.response ? result.response.status : 0;
    if (status === 502 || status === 504) {
      return 'El servidor no respondió correctamente (HTTP ' + status + '). Intenta de nuevo en unos minutos.';
    }
    if (result && result.parsed && !result.parsed.ok) {
      return 'El servidor devolvió una respuesta no válida (HTTP ' + status + '). Intenta de nuevo.';
    }
    return fallback || ('No se pudo completar el análisis (HTTP ' + status + ').');
  }

  function createAnalysisRun() {
    const controller = new AbortController();
    const run = {
      controller: controller,
      signal: controller.signal,
      timedOut: false,
      timer: null,
    };
    run.timer = setTimeout(function () {
      run.timedOut = true;
      controller.abort();
    }, IMAGE_TOTAL_TIMEOUT_MS);
    return run;
  }

  async function fetchJsonWithTimeout(run, url, options, timeoutMs) {
    const requestController = new AbortController();
    let requestTimedOut = false;
    function abortFromRun() {
      requestController.abort();
    }
    if (run.signal.aborted) {
      requestController.abort();
    } else {
      run.signal.addEventListener('abort', abortFromRun, { once: true });
    }
    const timer = setTimeout(function () {
      requestTimedOut = true;
      requestController.abort();
    }, timeoutMs);
    try {
      const response = await fetch(
        url,
        Object.assign({}, options || {}, { signal: requestController.signal })
      );
      const text = await response.text();
      return { response: response, text: text, parsed: parseJsonText(text) };
    } catch (error) {
      if (run.timedOut) throw totalTimeoutError();
      if (requestTimedOut) {
        throw createAnalysisError(
          'La solicitud tardó demasiado. Revisa tu conexión e inténtalo de nuevo.',
          'REQUEST_TIMEOUT'
        );
      }
      if (run.signal.aborted) throw abortedError();
      throw error;
    } finally {
      clearTimeout(timer);
      run.signal.removeEventListener('abort', abortFromRun);
    }
  }

  function wait(delayMs, run) {
    return new Promise(function (resolve, reject) {
      if (run.signal.aborted) {
        reject(run.timedOut ? totalTimeoutError() : abortedError());
        return;
      }
      let settled = false;
      let timer = null;
      function cleanup() {
        clearTimeout(timer);
        run.signal.removeEventListener('abort', onAbort);
      }
      function finish() {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      }
      function onAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        reject(run.timedOut ? totalTimeoutError() : abortedError());
      }
      timer = setTimeout(finish, delayMs);
      run.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function waitUntilVisible(run) {
    if (document.visibilityState !== 'hidden') return Promise.resolve();
    return new Promise(function (resolve, reject) {
      if (run.signal.aborted) {
        reject(run.timedOut ? totalTimeoutError() : abortedError());
        return;
      }
      function cleanup() {
        document.removeEventListener('visibilitychange', onVisibility);
        run.signal.removeEventListener('abort', onAbort);
      }
      function onVisibility() {
        if (document.visibilityState !== 'hidden') {
          cleanup();
          resolve();
        }
      }
      function onAbort() {
        cleanup();
        reject(run.timedOut ? totalTimeoutError() : abortedError());
      }
      document.addEventListener('visibilitychange', onVisibility);
      run.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function pollImageTask(taskId, run) {
    let consecutiveFailures = 0;
    const taskUrl = '/tasks/' + encodeURIComponent(taskId);

    while (!run.signal.aborted) {
      await waitUntilVisible(run);
      let result;
      try {
        result = await fetchJsonWithTimeout(
          run,
          taskUrl,
          { headers: { Accept: 'application/json' } },
          IMAGE_POLL_REQUEST_TIMEOUT_MS
        );
      } catch (error) {
        if (
          error &&
          (error.code === 'TOTAL_TIMEOUT' ||
            error.code === 'ABORTED' ||
            error.name === 'AbortError')
        ) {
          throw error;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures > IMAGE_POLL_MAX_RETRIES) {
          throw createAnalysisError(
            (error && error.message) || 'Se perdió la conexión mientras se procesaba la imagen.',
            'POLL_FAILED'
          );
        }
        await wait(IMAGE_POLL_RETRY_DELAY_MS * consecutiveFailures, run);
        continue;
      }

      const status = result.response.status;
      if (status === 404) {
        throw createAnalysisError(
          'El análisis ya no está disponible. Vuelve a intentarlo.',
          'TASK_NOT_FOUND'
        );
      }
      if (!result.response.ok) {
        const message = getResponseError(result, 'No se pudo consultar el estado del análisis.');
        const retryable = status === 408 || status === 429 || status >= 500;
        if (!retryable || consecutiveFailures >= IMAGE_POLL_MAX_RETRIES) {
          throw createAnalysisError(message, 'POLL_HTTP');
        }
        consecutiveFailures += 1;
        await wait(IMAGE_POLL_RETRY_DELAY_MS * consecutiveFailures, run);
        continue;
      }
      if (!result.parsed.ok || !result.parsed.data || typeof result.parsed.data !== 'object') {
        consecutiveFailures += 1;
        if (consecutiveFailures > IMAGE_POLL_MAX_RETRIES) {
          throw createAnalysisError(
            getResponseError(result, 'El servidor devolvió una respuesta no válida.'),
            'POLL_INVALID'
          );
        }
        await wait(IMAGE_POLL_RETRY_DELAY_MS * consecutiveFailures, run);
        continue;
      }

      consecutiveFailures = 0;
      const task = result.parsed.data;
      if (task.status === 'queued' || task.status === 'processing') {
        const value = task.status === 'queued'
          ? 5
          : Math.max(10, Number(task.progress) || 0);
        setProgress(value, task.status === 'queued' ? 'En cola…' : 'Procesando…');
        await wait(IMAGE_POLL_INTERVAL_MS, run);
        continue;
      }
      if (task.status === 'completed') {
        if (!task.result) {
          throw createAnalysisError(
            'El análisis terminó sin devolver un resultado.',
            'EMPTY_RESULT'
          );
        }
        setProgress(100, 'Completado');
        return task.result;
      }
      if (task.status === 'failed') {
        throw createAnalysisError(
          task.error || 'El análisis no pudo completarse.',
          'TASK_FAILED'
        );
      }
      throw createAnalysisError(
        'El servidor devolvió un estado de tarea desconocido.',
        'UNKNOWN_STATUS'
      );
    }
    throw run.timedOut ? totalTimeoutError() : abortedError();
  }

  async function handleAnalyze() {
    if (activeAnalysis) return;

    const fileInput = document.getElementById('image-input');
    const file = fileInput.files[0];
    if (!file) {
      showError('Selecciona una imagen antes de iniciar el análisis.');
      return;
    }

    const confidence = document.getElementById('confidence-slider').value;
    const modelSelect = document.getElementById('model-select');
    const modelName = modelSelect ? modelSelect.value : '';

    if (!currentIdempotencyKey) currentIdempotencyKey = createIdempotencyKey();
    const idempotencyKey = currentIdempotencyKey;

    const run = createAnalysisRun();
    activeAnalysis = run;
    showLoading(true);
    hideError();
    showProgress('Subiendo imagen…');

    const formData = new FormData();
    formData.append('file', file);

    let url = '/analyze-image?confidence=' + confidence + '&crowd_threshold=5';
    if (modelName) url += '&model_name=' + encodeURIComponent(modelName);

    try {
      const upload = await fetchJsonWithTimeout(
        run,
        url,
        {
          method: 'POST',
          body: formData,
          headers: { 'X-Idempotency-Key': idempotencyKey },
        },
        IMAGE_UPLOAD_TIMEOUT_MS
      );

      if (!upload.response.ok) {
        throw createAnalysisError(
          getResponseError(upload, 'No se pudo completar el análisis.'),
          'UPLOAD_FAILED'
        );
      }

      const data = upload.parsed.data;
      if (!upload.parsed.ok || !data || !data.task_id) {
        throw createAnalysisError(
          getResponseError(upload, 'El servidor no devolvió una tarea de análisis válida.'),
          'UPLOAD_INVALID'
        );
      }

      setProgress(10, 'En cola…');
      const result = await pollImageTask(data.task_id, run);
      currentResult = result;
      currentIdempotencyKey = null;
      displayResults(result);
    } catch (error) {
      const code = error && error.code;
      if (
        code === 'TASK_FAILED' ||
        code === 'TASK_NOT_FOUND' ||
        code === 'UPLOAD_FAILED' ||
        code === 'UPLOAD_INVALID' ||
        code === 'EMPTY_RESULT' ||
        code === 'UNKNOWN_STATUS'
      ) {
        currentIdempotencyKey = null;
      }
      showError((error && error.message) || 'Error de conexión con el servidor.');
    } finally {
      clearTimeout(run.timer);
      activeAnalysis = null;
      showLoading(false);
      hideProgress();
    }
  }

  function displayResults(data) {
    document.getElementById('results-section').classList.remove('hidden');
    hideError();

    renderGlobalMetrics(data);
    renderClassCards(data);
    updateStatusBadge(data);
    showAnnotatedImage(data);
  }

  function metricCard(label, value, blocked) {
    if (blocked) {
      return '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
        '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
          '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(label) +
        '</span>' +
        '<div class="text-label-sm font-medium text-on-surface-variant/30">&mdash;</div>' +
      '</div>';
    }
    return '<div class="surface-card flex flex-col justify-center gap-1 p-3 text-center">' +
      '<span class="font-label-sm text-label-sm text-on-surface-variant">' + escapeHtml(label) + '</span>' +
      '<div class="font-headline-md text-headline-md text-on-surface">' + escapeHtml(value) + '</div>' +
    '</div>';
  }

  function getGroupStyle(groupName) {
    const n = groupName.toLowerCase();
    if (n.indexOf('person') !== -1 || n.indexOf('persona') !== -1) {
      return { borderColor: 'border-blue-400/30', textColor: 'text-blue-400', icon: 'person' };
    }
    if (n.indexOf('weapon') !== -1 || n.indexOf('armed') !== -1 || n.indexOf('arma') !== -1) {
      return { borderColor: 'border-red-500/30', textColor: 'text-red-400', icon: 'warning' };
    }
    if (n.indexOf('police') !== -1 || n.indexOf('autoridad') !== -1) {
      return { borderColor: 'border-cyan-400/30', textColor: 'text-cyan-400', icon: 'local_police' };
    }
    if (n.indexOf('prison') !== -1 || n.indexOf('preso') !== -1) {
      return { borderColor: 'border-purple-400/30', textColor: 'text-purple-400', icon: 'lock' };
    }
    if (n.indexOf('behavior') !== -1 || n.indexOf('assault') !== -1 || n.indexOf('fight') !== -1 || n.indexOf('kidnap') !== -1 || n.indexOf('terror') !== -1 || n.indexOf('robbery') !== -1) {
      return { borderColor: 'border-amber-400/30', textColor: 'text-amber-400', icon: 'gavel' };
    }
    return { borderColor: 'border-primary-container/30', textColor: 'text-primary', icon: 'category' };
  }

  function renderGlobalMetrics(data) {
    const grid = document.getElementById('metrics-grid');
    if (!grid) return;

    const persons = data.persons_count || 0;
    const weapons = data.weapons_count || 0;
    const objects = data.objects_count || 0;
    const total = persons + weapons + objects;
    const riskPct = data.risk_percentage || 0;
    const riskLevel = data.risk_level || 'normal';
    const time = data.processing_time_ms || 0;
    const model = data.model_used || '—';

    const riskTextColors = {
      normal: 'text-green-400',
      bajo: 'text-green-400',
      medio: 'text-amber-400',
      alto: 'text-red-400',
    };
    const riskLabel = riskLevel.charAt(0).toUpperCase() + riskLevel.slice(1);
    const riskClass = riskTextColors[riskLevel] || riskTextColors.normal;

    const riskHtml = '<div class="surface-card flex flex-col justify-center gap-1 border border-primary-container/20 bg-primary-container/5 p-3 text-center text-on-surface">' +
      '<span class="font-label-sm text-label-sm text-on-surface-variant">Nivel de riesgo</span>' +
      '<div class="font-headline-md text-headline-md ' + riskClass + '">' + escapeHtml(riskPct) + '% (' + escapeHtml(riskLabel) + ')</div>' +
    '</div>';

    const itemsHtml = metricCard('Total detectado', total, false) + riskHtml +
      metricCard('Tiempo de inferencia', time + ' ms', false) +
      metricCard('Modelo usado', model, false);

    grid.innerHTML = itemsHtml;
  }

  function renderClassCards(data) {
    const container = document.getElementById('class-cards');
    if (!container) return;

    const classGroups = data.class_groups || {};
    const groupNames = Object.keys(classGroups);

    if (groupNames.length === 0) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = groupNames.map(function (groupName) {
      const group = classGroups[groupName];
      const total = group.count || 0;
      const style = getGroupStyle(groupName);

      if (total === 0) {
        return '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
          '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(groupName) +
          '</span>' +
          '<div class="text-label-sm font-medium text-on-surface-variant/30">&mdash;</div>' +
        '</div>';
      }

      const detectedList = group.detected_natives || {};
      const subItems = Object.keys(detectedList).map(function (name) {
        return '<div class="flex items-center justify-between gap-2">' +
          '<span class="truncate text-label-xs text-on-surface-variant/80">' + escapeHtml(name) + '</span>' +
          '<span class="text-label-xs font-bold ' + style.textColor + '">×' + escapeHtml(detectedList[name]) + '</span>' +
        '</div>';
      }).join('');

      return '<div class="surface-card flex flex-col gap-1 p-stack-lg ' + style.borderColor + '">' +
        '<span class="flex items-center justify-center gap-2 font-label-sm text-label-sm text-on-surface-variant">' +
          '<span class="material-symbols-outlined text-sm ' + style.textColor + '" aria-hidden="true">' + style.icon + '</span>' + escapeHtml(groupName) +
        '</span>' +
        '<span class="text-center font-display-lg text-headline-lg ' + style.textColor + '">' + escapeHtml(total) + '</span>' +
        (subItems ? '<div class="mt-1 flex flex-col gap-1 border-t border-white/10 pt-2">' + subItems + '</div>' : '') +
      '</div>';
    }).join('');
  }

  function updateStatusBadge(data) {
    const badge = document.getElementById('status-badge');
    const statusText = document.getElementById('status-text');
    if (!badge || !statusText) return;

    const dot = badge.querySelector('span:first-child');
    if (!dot) return;

    if (data.is_anomaly) {
      badge.className = 'flex items-center gap-1 rounded-full border border-red-500/20 bg-red-500/10 px-3 py-1 text-label-sm text-red-400';
      dot.className = 'h-2 w-2 rounded-full bg-red-400';
      statusText.textContent = 'Anomalía detectada';
    } else {
      badge.className = 'flex items-center gap-1 rounded-full border border-green-500/20 bg-green-500/10 px-3 py-1 text-label-sm text-green-400';
      dot.className = 'h-2 w-2 rounded-full bg-green-400';
      statusText.textContent = 'Análisis completado · Normal';
    }
  }

  function showAnnotatedImage(data) {
    const img = document.getElementById('result-image');
    if (!img) return;
    const placeholder = document.getElementById('result-placeholder');
    const placeholderText = document.getElementById('result-placeholder-text');
    const url = data.annotated_image_url || '';

    img.classList.add('hidden');
    img.onload = null;
    img.onerror = null;
    if (placeholder) placeholder.classList.remove('hidden');

    if (!url) {
      img.removeAttribute('src');
      if (placeholderText) placeholderText.textContent = 'Vista previa no disponible.';
      return;
    }

    if (placeholderText) placeholderText.textContent = 'Cargando vista previa…';
    img.onload = function () {
      img.classList.remove('hidden');
      if (placeholder) placeholder.classList.add('hidden');
    };
    img.onerror = function () {
      img.classList.add('hidden');
      img.removeAttribute('src');
      if (placeholder) placeholder.classList.remove('hidden');
      if (placeholderText) placeholderText.textContent = 'No se pudo cargar la vista previa.';
    };
    img.src = url;
  }

  function initExportJSON() {
    const btn = document.getElementById('export-json-btn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (!currentResult) return;
      const blob = new Blob([JSON.stringify(currentResult, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'analysis_result.json';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    });
  }

  function initZoom() {
    const btn = document.getElementById('zoom-btn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      const img = document.getElementById('result-image');
      if (!img || !img.src) return;
      window.open(img.src, '_blank', 'noopener');
    });
  }

  function showError(message) {
    const el = document.getElementById('error-message');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(hideError, 8000);
  }

  function hideError() {
    const el = document.getElementById('error-message');
    if (el) el.classList.add('hidden');
  }

  let analyzeIdleHtml = null;

  function showLoading(active) {
    const btn = document.getElementById('analyze-btn');
    if (!btn) return;
    if (active) {
      if (analyzeIdleHtml === null) analyzeIdleHtml = btn.innerHTML;
      const ancho = btn.offsetWidth;
      if (ancho > 0) btn.style.minWidth = ancho + 'px';
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Procesando…';
      return;
    }
    btn.innerHTML = analyzeIdleHtml !== null
      ? analyzeIdleHtml
      : window.IrisIcons.html('play-bold') + ' Iniciar análisis';
    analyzeIdleHtml = null;
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.style.minWidth = '';
  }

  function setProgress(value, text) {
    const container = document.getElementById('image-progress');
    const bar = document.getElementById('image-progress-bar');
    const textEl = document.getElementById('image-progress-text');
    const track = bar ? bar.parentElement : null;
    const numeric = Math.max(0, Math.min(100, Number(value) || 0));
    if (container) container.classList.remove('hidden');
    if (bar) bar.style.width = numeric + '%';
    if (track && track.hasAttribute('role')) {
      track.setAttribute('aria-valuenow', String(Math.round(numeric)));
    }
    if (textEl) {
      textEl.textContent = (text ? text + ' · ' : '') + Math.round(numeric) + '%';
    }
  }

  function showProgress(text) {
    setProgress(0, text || 'Subiendo imagen…');
  }

  function hideProgress() {
    const container = document.getElementById('image-progress');
    if (container) container.classList.add('hidden');
  }

  async function init() {
    initFileUpload();
    initConfidenceSlider();
    initAnalyzeButton();
    initExportJSON();
    initZoom();
    const pending = [initConfigInfo()];
    if (window.IrisModelInfo) pending.push(window.IrisModelInfo.init());
    await Promise.all(pending);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
