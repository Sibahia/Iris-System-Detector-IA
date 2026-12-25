let isStreaming = false;
let statusInterval = null;

const startBtn = document.getElementById('startMonitoring');
const sourceSelect = document.getElementById('sourceSelect');
const cameraContainer = document.getElementById('cameraSelectContainer');
const urlContainer = document.getElementById('urlInputContainer');
const urlInput = document.getElementById('streamUrlInput');
const modelSelect = document.getElementById('model-select');
const confidenceSlider = document.getElementById('confidence-slider');
const confidenceValue = document.getElementById('confidence-value');

async function initModelSelect() {
    if (!modelSelect) return;
    try {
        const resp = await fetch('/models');
        const data = await resp.json();
        data.models.forEach(function (m) {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m;
            if (m === data.default) opt.selected = true;
            modelSelect.appendChild(opt);
        });
    } catch (e) {
        modelSelect.innerHTML = '<option value="">Models unavailable</option>';
    }
}

function initConfidenceSlider() {
    if (confidenceSlider && confidenceValue) {
        confidenceSlider.addEventListener('input', function (e) {
            confidenceValue.textContent = e.target.value;
        });
    }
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
    if (loadingText) loadingText.textContent = 'Esperando señal de video...';
    setStreamStatus('Desconectado', false);
}

function setStreamButton(streaming) {
    if (!startBtn) return;
    startBtn.disabled = false;
    startBtn.innerHTML = streaming ? 'Detener Monitoreo' : 'Iniciar Monitoreo';
    startBtn.classList.toggle('btn-primary', !streaming);
    startBtn.classList.toggle('btn-danger', streaming);
}

sourceSelect.addEventListener('change', () => {
    const isWebcam = sourceSelect.value === 'webcam';
    cameraContainer.classList.toggle('hidden', !isWebcam);
    urlContainer.classList.toggle('hidden', isWebcam);
});

startBtn.addEventListener('click', async () => {
    if (!isStreaming) {
        const config = {
            source: sourceSelect.value === 'webcam' ? document.getElementById('cameraSelect').value : urlInput.value,
            threshold: document.getElementById('sensitivitySelect').value,
            confidence: confidenceSlider ? confidenceSlider.value : 0.5,
            modelName: modelSelect ? modelSelect.value : '',
        };

        if (!config.source) {
            showStreamError('Por favor, ingresa una URL válida o selecciona una cámara.');
            return;
        }

        await startStream(config);
    } else {
        await stopStream();
    }
});

async function startStream(config) {
    const originalText = startBtn.innerHTML;
    startBtn.disabled = true;
    startBtn.innerHTML = 'Conectando...';

    try {
        const body = {
            stream_id: 'main',
            source: config.source,
            crowd_threshold: parseInt(config.threshold),
            confidence: parseFloat(config.confidence),
        };
        if (config.modelName) body.model_name = config.modelName;

        const response = await fetch('/live/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });

        const data = await response.json();

        if (data && data.success === true) {
            isStreaming = true;
            setStreamButton(true);

            const canvas = document.getElementById('streamCanvas');
            const loadingIcon = document.getElementById('loadingIcon');
            const loadingText = document.getElementById('loadingText');
            setStreamStatus('EN VIVO', true);
            if (loadingText) loadingText.textContent = 'Conectando señal de video...';

            const img = new Image();
            img.alt = 'Señal de video en vivo';
            img.className = 'w-full h-full object-contain';
            img.onload = () => {
                canvas.classList.remove('hidden');
                loadingIcon.classList.add('hidden');
            };
            img.onerror = () => {
                img.remove();
                canvas.classList.add('hidden');
                loadingIcon.classList.remove('hidden');
                showStreamError('No se pudo cargar la señal de video.');
            };
            canvas.replaceChildren(img);
            img.src = `/live/feed/main?t=${Date.now()}`;

            statusInterval = setInterval(updateStatus, 1000);
        } else {
            throw new Error(data.message || data.error || 'Error desconocido al conectar');
        }
    } catch (error) {
        console.error('Error en stream:', error);
        showStreamError('No se pudo iniciar el stream: ' + error.message);
        isStreaming = false;
        startBtn.innerHTML = originalText;
        startBtn.disabled = false;
        resetStreamView();
    }
}

async function stopStream() {
    try {
        await fetch('/live/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stream_id: 'main' })
        });
    } catch (e) {
        /* el stream local se detiene igualmente */
    }
    isStreaming = false;
    setStreamButton(false);
    resetStreamView();
    if (statusInterval) {
        clearInterval(statusInterval);
        statusInterval = null;
    }
}

async function updateStatus() {
    try {
        const response = await fetch('/live/status/main');
        const data = await response.json();
        document.getElementById('metric-fps').textContent = data.fps || 0;
        document.getElementById('metric-people').textContent = data.person_count || 0;

        const modelEl = document.getElementById('metric-model');
        if (modelEl) modelEl.textContent = data.model_name || 'default';

        const statusEl = document.getElementById('metric-status');
        if (statusEl) {
            statusEl.textContent = data.is_anomaly ? 'ALERTA' : 'OK';
            statusEl.classList.toggle('text-green-500', !data.is_anomaly);
            statusEl.classList.toggle('text-red-400', !!data.is_anomaly);
        }

        const classContainer = document.getElementById('class-metrics');
        if (classContainer && data.class_counts) {
            const entries = Object.entries(data.class_counts);
            if (entries.length > 0) {
                classContainer.innerHTML = entries.map(([cls, count]) => `
                    <div class="surface-card p-stack-md flex flex-col items-center justify-center text-center">
                        <span class="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">${cls}</span>
                        <div class="font-headline-md text-headline-md text-on-surface mt-1">${count}</div>
                    </div>
                `).join('');
            }
        }
    } catch (e) { stopStream(); }
}

function showStreamError(msg) {
    var el = document.getElementById('stream-error-message');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () { el.classList.add('hidden'); }, 8000);
}

initModelSelect();
initConfidenceSlider();
