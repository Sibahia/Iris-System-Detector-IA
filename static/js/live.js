let isStreaming = false;
let statusInterval = null;

function showLiveError(msg) {
    var el = document.getElementById('live-error-message');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () { el.classList.add('hidden'); }, 8000);
}

function setLiveStatus(mode) {
    var dot = document.getElementById('status-dot');
    var text = document.getElementById('status-text');
    if (dot) {
        dot.className = 'w-2 h-2 rounded-full ' + (
            mode === 'alert' ? 'bg-red-500 animate-pulse' :
            mode === 'live' ? 'bg-green-500 animate-pulse' :
            'bg-white/30'
        );
    }
    if (text) {
        var base = 'font-label-sm text-label-sm font-semibold uppercase ';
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
    const type = document.getElementById('sourceType').value;
    const webcamGroup = document.getElementById('webcamSelect');
    const urlGroup = document.getElementById('urlInput');
    const isWebcam = type === 'webcam';
    webcamGroup.classList.toggle('hidden', !isWebcam);
    urlGroup.classList.toggle('hidden', isWebcam);
    urlGroup.classList.toggle('flex', !isWebcam);
}

async function startStream() {
    const type = document.getElementById('sourceType').value;
    const threshold = document.getElementById('threshold').value;
    const btn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const placeholder = document.getElementById('placeholder');
    const img = document.getElementById('stream-img');
    const originalText = btn.innerHTML;

    btn.innerHTML = 'Conectando...';
    btn.disabled = true;

    let source;
    if (type === 'webcam') {
        source = document.getElementById('cameraIndex').value;
    } else {
        source = document.getElementById('streamUrl').value;
        if (!source) {
            showLiveError('Por favor ingresa la URL del stream');
            btn.innerHTML = originalText;
            btn.disabled = false;
            return;
        }
    }

    try {
        const response = await fetch('/live/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stream_id: 'main',
                source: source,
                crowd_threshold: parseInt(threshold)
            })
        });

        const data = await response.json();

        if (data.success) {
            isStreaming = true;
            btn.classList.add('hidden');
            stopBtn.classList.remove('hidden');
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
            statusInterval = setInterval(updateStatus, 1000);
        } else {
            showLiveError('Error al iniciar: ' + (data.error || data.message || 'Error desconocido'));
        }
    } catch (error) {
        showLiveError('Error de conexión: ' + error.message);
    }

    btn.innerHTML = originalText;
    btn.disabled = false;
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
    document.getElementById('startBtn').classList.remove('hidden');
    document.getElementById('stopBtn').classList.add('hidden');
    document.getElementById('placeholder').classList.remove('hidden');

    const img = document.getElementById('stream-img');
    img.onload = null;
    img.onerror = null;
    img.classList.add('hidden');
    img.removeAttribute('src');

    setLiveStatus('disconnected');

    if (statusInterval) {
        clearInterval(statusInterval);
        statusInterval = null;
    }
}

async function updateStatus() {
    if (!isStreaming) return;

    try {
        const response = await fetch('/live/status/main');
        const data = await response.json();

        document.getElementById('stat-fps').textContent = data.fps || 0;
        document.getElementById('stat-people').textContent = data.person_count || 0;
        document.getElementById('stat-vehicles').textContent = data.vehicle_count || 0;

        const statusEl = document.getElementById('stat-status');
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
    } catch (e) {
        /* el siguiente ciclo reintenta */
    }
}

function showAlert(types) {
    const toast = document.getElementById('toast-alert');
    if (!toast) return;
    document.getElementById('alert-detail').textContent = Array.isArray(types) ? types.join(', ') : String(types);
    toast.classList.add('show');
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 5000);
}

function dismissAlert() {
    const toast = document.getElementById('toast-alert');
    if (toast) toast.classList.remove('show');
}

updateSourceInput();
