(function () {
  'use strict';

  let currentResult = null;
  const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'];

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

  async function handleAnalyze() {
    const fileInput = document.getElementById('image-input');
    const file = fileInput.files[0];
    if (!file) {
      showError('Selecciona una imagen antes de iniciar el análisis.');
      return;
    }

    const confidence = document.getElementById('confidence-slider').value;
    const modelSelect = document.getElementById('model-select');
    const modelName = modelSelect ? modelSelect.value : '';

    showLoading(true);

    const formData = new FormData();
    formData.append('file', file);

    let url = '/analyze-image?confidence=' + confidence + '&crowd_threshold=5';
    if (modelName) url += '&model_name=' + encodeURIComponent(modelName);

    try {
      const response = await fetch(url, { method: 'POST', body: formData });
      if (!response.ok) {
        const errorData = await response.json().catch(function () { return {}; });
        throw new Error(errorData.detail || 'No se pudo completar el análisis.');
      }
      const data = await response.json();
      currentResult = data;
      displayResults(data);
    } catch (error) {
      showError(error.message || 'Error de conexión con el servidor.');
    } finally {
      showLoading(false);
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
