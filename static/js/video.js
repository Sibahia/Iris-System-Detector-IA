(function () {
  'use strict';

  let currentResult = null;
  const ALLOWED_VIDEO_EXTS = ['.mp4', '.avi', '.mov', '.mkv', '.webm'];

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getVideoThumbnail(file, maxTime) {
    return new Promise(function (resolve) {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.src = URL.createObjectURL(file);
      video.addEventListener('loadedmetadata', function () {
        const seekTo = Math.min(maxTime || 0.5, video.duration * 0.1 || 0.5);
        video.currentTime = seekTo;
      });
      video.addEventListener('seeked', function () {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        URL.revokeObjectURL(video.src);
        resolve(canvas.toDataURL('image/jpeg', 0.7));
      });
      video.addEventListener('error', function () {
        URL.revokeObjectURL(video.src);
        resolve('');
      });
    });
  }

  function resetUploadUI() {
    const dropzone = document.getElementById('video-dropzone');
    const fileName = document.getElementById('fileName');
    if (dropzone) {
      dropzone.classList.remove('has-preview', 'is-dragover');
      dropzone.style.backgroundImage = '';
    }
    if (fileName) fileName.textContent = 'Haz clic para seleccionar o arrastra un video';
  }

  function applyVideoSelection(file) {
    const dropzone = document.getElementById('video-dropzone');
    const fileName = document.getElementById('fileName');
    if (!dropzone || !fileName) return;
    fileName.textContent = file.name;
    getVideoThumbnail(file).then(function (dataUrl) {
      if (dataUrl) {
        dropzone.style.backgroundImage = 'url(' + dataUrl + ')';
        dropzone.classList.add('has-preview');
      }
    });
    document.getElementById('results').classList.add('hidden');
    document.getElementById('loading').classList.add('hidden');
  }

  function initVideoUpload() {
    const dropzone = document.getElementById('video-dropzone');
    const fileInput = document.getElementById('videoFile');

    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', function () {
      fileInput.click();
    });

    fileInput.addEventListener('click', function () {
      fileInput.value = '';
    });

    fileInput.addEventListener('change', function () {
      const file = fileInput.files[0];
      if (!file) return;

      const ext = '.' + file.name.split('.').pop().toLowerCase();
      if (ALLOWED_VIDEO_EXTS.indexOf(ext) === -1) {
        showVideoError('Tipo de archivo no permitido. Formatos aceptados: MP4, AVI, MOV, MKV y WEBM.');
        return;
      }
      applyVideoSelection(file);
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

  let analyzeIdleHtml = null;

  function setAnalyzeButtonBusy(busy) {
    const btn = document.getElementById('analyze-btn');
    if (!btn) return;
    if (busy) {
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

  function setProgress(progress) {
    const bar = document.getElementById('progressBar');
    const text = document.getElementById('progressText');
    const track = bar ? bar.parentElement : null;
    const value = Math.max(0, Math.min(100, Number(progress) || 0));
    if (bar) bar.style.width = value + '%';
    if (text) text.textContent = value + '%';
    if (track && track.hasAttribute('role')) track.setAttribute('aria-valuenow', String(value));
  }

  async function uploadVideo() {
    const fileInput = document.getElementById('videoFile');
    const file = fileInput.files[0];

    if (!file) {
      showVideoError('Selecciona un video antes de iniciar el análisis.');
      return;
    }

    setAnalyzeButtonBusy(true);
    document.getElementById('loading').classList.remove('hidden');
    document.getElementById('results').classList.add('hidden');
    setProgress(0);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const threshold = document.getElementById('crowdThreshold').value;
      const confidence = document.getElementById('confidence-slider').value;
      const modelSelect = document.getElementById('model-select');
      const modelName = modelSelect ? modelSelect.value : '';
      let url = '/analyze-yolo?crowd_threshold=' + encodeURIComponent(threshold) +
        '&confidence=' + encodeURIComponent(confidence);
      if (modelName) url += '&model_name=' + encodeURIComponent(modelName);

      const response = await fetch(url, { method: 'POST', body: formData });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || 'No se pudo iniciar el análisis.');
      }

      fileInput.value = '';
      resetUploadUI();

      if (data.task_id) {
        pollTaskStatus(data.task_id);
      } else {
        throw new Error(data.detail || 'No se pudo iniciar el análisis.');
      }
    } catch (error) {
      showVideoError(error.message || 'Error de conexión con el servidor.');
      document.getElementById('loading').classList.add('hidden');
      setAnalyzeButtonBusy(false);
      fileInput.value = '';
      resetUploadUI();
    }
  }

  function pollTaskStatus(taskId) {
    const pollInterval = setInterval(async function () {
      try {
        const response = await fetch('/tasks/' + encodeURIComponent(taskId));
        const task = await response.json();

        if (task.status === 'processing') {
          setProgress(task.progress);
        } else if (task.status === 'completed') {
          clearInterval(pollInterval);
          document.getElementById('loading').classList.add('hidden');
          setAnalyzeButtonBusy(false);
          displayResults(task.result);
        } else if (task.status === 'failed') {
          clearInterval(pollInterval);
          document.getElementById('loading').classList.add('hidden');
          setAnalyzeButtonBusy(false);
          showVideoError(task.error || 'El análisis no pudo completarse.');
        }
      } catch (error) {
        clearInterval(pollInterval);
        document.getElementById('loading').classList.add('hidden');
        setAnalyzeButtonBusy(false);
        showVideoError('Se perdió la conexión mientras se procesaba el video.');
      }
    }, 1000);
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

  function displayResults(result) {
    currentResult = result;
    const metricsDiv = document.getElementById('metrics');

    const anomalyTypesCount = result.anomaly_types
      ? Object.keys(result.anomaly_types).length
      : 0;

    function metricCard(label, value, blocked) {
      if (blocked) {
        return '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
          '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(label) +
          '</span>' +
          '<div class="text-label-sm font-medium text-on-surface-variant/30">—</div>' +
        '</div>';
      }
      return '<div class="surface-card flex flex-col justify-center gap-1 p-3 text-center">' +
        '<span class="font-label-sm text-label-sm text-on-surface-variant">' + escapeHtml(label) + '</span>' +
        '<div class="font-headline-md text-headline-md text-on-surface">' + escapeHtml(value) + '</div>' +
      '</div>';
    }

    function riskCard() {
      const riskColors = {
        normal: 'text-green-400',
        bajo: 'text-green-400',
        medio: 'text-amber-400',
        alto: 'text-red-400',
      };
      const riskLevel = result.risk_level || 'normal';
      const riskLabel = riskLevel.charAt(0).toUpperCase() + riskLevel.slice(1);
      const color = riskColors[riskLevel] || riskColors.normal;
      return '<div class="surface-card flex flex-col justify-center gap-1 border border-primary-container/20 bg-primary-container/5 p-3 text-center text-on-surface">' +
        '<span class="font-label-sm text-label-sm text-on-surface-variant">Nivel de riesgo</span>' +
        '<div class="font-headline-md text-headline-md ' + color + '">' +
          escapeHtml(result.risk_percentage) + '% (' + escapeHtml(riskLabel) + ')' +
        '</div>' +
      '</div>';
    }

    const crowdThreshold = result.crowd_threshold ?? null;
    const maxPeople = result.max_people_detected ?? 0;
    const cards = [
      { label: 'Frames totales', value: result.total_frames ?? 0, blocked: false },
      { label: 'Frames anómalos', value: result.anomaly_frames ?? 0, blocked: !result.anomaly_frames },
      { label: 'Tasa de anomalías', value: result.anomaly_rate != null ? (result.anomaly_rate * 100).toFixed(1) + '%' : '0%', blocked: false },
      { label: 'Máx. personas', value: String(maxPeople), blocked: maxPeople === 0 },
      { label: 'Máx. armas', value: result.max_weapons_detected ?? 0, blocked: (result.max_weapons_detected ?? 0) === 0 },
      { label: 'Tipos de anomalía', value: anomalyTypesCount, blocked: !anomalyTypesCount },
      { label: 'Tiempo de proceso', value: result.processing_time != null ? result.processing_time.toFixed(1) + ' s' : '—', blocked: false },
      { label: 'Modelo', value: result.model_name || 'predeterminado', blocked: false },
    ];

    metricsDiv.innerHTML = cards.map(function (card) {
      return metricCard(card.label, card.value, card.blocked);
    }).join('') + riskCard();

    const classContainer = document.getElementById('class-cards');
    if (classContainer) {
      const classGroups = result.class_groups || {};
      const groupNames = Object.keys(classGroups);

      if (groupNames.length > 0) {
        classContainer.innerHTML = groupNames.map(function (groupName) {
          const group = classGroups[groupName];
          const total = group.count || 0;
          const style = getGroupStyle(groupName);

          if (total === 0) {
            return '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
              '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
                '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(groupName) +
              '</span>' +
              '<div class="text-label-sm font-medium text-on-surface-variant/30">—</div>' +
            '</div>';
          }

          const detectedList = group.detected_natives || {};
          const subItems = Object.keys(detectedList).map(function (name) {
            return '<div class="flex items-center justify-between gap-2">' +
              '<span class="truncate text-label-xs text-on-surface-variant/80">' + escapeHtml(name) + '</span>' +
              '<span class="text-label-xs font-bold ' + style.textColor + '">×' + escapeHtml(detectedList[name]) + '</span>' +
            '</div>';
          }).join('');

          return '<div class="surface-card flex flex-col items-center justify-center p-stack-md text-center ' + style.borderColor + '">' +
            '<span class="flex items-center justify-center gap-2 font-label-sm text-label-sm text-on-surface-variant">' +
              '<span class="material-symbols-outlined text-sm ' + style.textColor + '" aria-hidden="true">' + style.icon + '</span>' + escapeHtml(groupName) +
            '</span>' +
            '<div class="mt-1 text-center font-headline-md text-headline-md ' + style.textColor + '">' + escapeHtml(total) + '</div>' +
            '<span class="mt-0.5 font-label-xs text-label-xs text-on-surface-variant/70">detectado(s)</span>' +
            (subItems ? '<div class="mt-2 flex w-full flex-col gap-1 border-t border-white/10 pt-2">' + subItems + '</div>' : '') +
          '</div>';
        }).join('');
      } else {
        classContainer.innerHTML = '';
      }
    }

    const videoEl = document.getElementById('annotated-video');
    const videoContainer = document.getElementById('video-container');
    if (result.annotated_video_url) {
      if (videoEl) videoEl.src = result.annotated_video_url;
      if (videoContainer) videoContainer.classList.remove('hidden');
      if (videoEl) videoEl.load();
    } else {
      if (videoEl) videoEl.removeAttribute('src');
      if (videoContainer) videoContainer.classList.add('hidden');
    }

    document.getElementById('results').classList.remove('hidden');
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

  function showVideoError(message) {
    const el = document.getElementById('video-error-message');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 8000);
  }

  async function init() {
    initVideoUpload();
    initConfidenceSlider();
    initExportJSON();
    const analyzeBtn = document.getElementById('analyze-btn');
    if (analyzeBtn) analyzeBtn.addEventListener('click', uploadVideo);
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
