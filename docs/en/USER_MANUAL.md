# User Manual - Iris System Detector

## Access

- **Local:** `http://localhost:8000`
- **Production:** `https://iris-detector.duckdns.org`

---

## Interfaces

### Landing Page (`/`)

Main page with quick access to all features.

### Video Analysis (`/video-analysis`)

1. Drag and drop or select a video (.mp4, .avi, .mov, .mkv, .webm)
2. Select a model (optional); **Ver detalles del modelo** shows its purpose, detections, alerts and recommendation
3. Adjust confidence and crowd thresholds (optional)
4. Click **Iniciar análisis**
5. Wait for progress (progress bar)
6. View results: risk level, detected classes, anomalies

### Image Analysis (`/image-analysis`)

1. Drag and drop or select an image (.jpg, .png, .gif, .bmp, .webp)
2. Select a model (optional); **Ver detalles del modelo** opens its information card
3. Adjust confidence threshold (optional)
4. Click **Iniciar análisis**
5. Wait for the progress bar (upload, queue and processing)
6. View results: persons, weapons, objects, risk level

### Real-Time Monitoring (`/stream-analysis`) and classic view (`/live`)

1. Select a source (webcam or RTSP/HTTP URL)
2. Select a model and review its card with **Ver detalles del modelo**
3. Adjust confidence and crowd thresholds
4. Click **Iniciar monitoreo**
5. View the signal with detections and live metrics
6. Click **Detener monitoreo** to save the summary

`/stream-analysis` is the current real-time monitoring view; `/live` remains available as the classic equivalent.

### History (`/logs`)

- View all records (video, image, stream)
- Filter by name, record type, or risk level
- Search by text
- View each record's detail in a native dialog (JSON or class list)
- Delete records

### System Logs (`/terminal-logs`)

- Terminal-style viewer with automatic refresh
- Filter by level (DEBUG, INFO, WARNING, ERROR)
- Pagination (50 per page)

### Contributors (`/contributors`)

- Fork origin, original and current repositories, and Apache 2.0 license
- Each repository card is a full, accessible link with visible focus.

---

## Buttons and loading states

- All buttons share the same style and geometry: orange primary actions, bordered secondary actions, compact icon actions and red destructive actions; on mobile they keep a minimum touch target.
- When an analysis or connection starts, the button shows a loading indicator and becomes disabled to prevent double submits; it is restored when the request finishes, on both success and error.
- In History, each row's actions are icon buttons: View JSON (icon instead of `{ }`), View classes and Delete; “Cerrar” and “Filtrar” are secondary actions.
- In the History class detail, the Grouped/Individual selector indicates the active view and is announced as an accessible group.
- **Copiar JSON** and **Copiar todo** are disabled while content loads or on error; after copying they briefly show “Copiado” and announce it to screen readers. If the clipboard is unavailable or fails, they show “No se pudo copiar al portapapeles.” visibly and accessibly, without blocking the page, and the button becomes available again.
- In classic Live, starting monitoring moves focus to **Detener**; stopping it returns focus to **Iniciar**, and if start fails focus returns to **Iniciar**; the interface does not move focus if the action did not originate from the button.
- In History and System Logs, the empty-state message is shown outside the horizontally scrolling table and remains readable on mobile (390 px) without overflow; when there is data or an error the table is kept. In System Logs, the empty state remains stable during automatic refresh (it does not flicker when refreshing).
- With a keyboard, the focused element shows a visible orange ring; dropzones let you select a file with a click or drag it.

---

## Risk Levels

| Level | Meaning | Color |
|-------|---------|-------|
| `normal` | No anomalies | Green |
| `bajo` | Minor activity | Blue |
| `medio` | Suspicious activity | Yellow |
| `alto` | Confirmed threat | Red |

---

## Available Models

| Model | Ideal Use |
|-------|-----------|
| `best.pt` | General (weapons + persons) |
| `gun_detector.pt` | Weapons only (firearms and bladed weapons), does not identify persons |
| `gun.pt` | Firearms with person context |
| `suspicious.pt` | Suspicious behaviors (assault, fight, kidnapping, terrorism, robbery) |

Each model's information card (**Ver detalles del modelo** in Image, Video and Stream) shows its summary, detected classes, alerts with risk level and usage recommendation. New models discovered on the fly generate their card automatically.

---

## Anomaly Types

| Type | Description | Risk |
|------|-------------|------|
| ARMA_DETECTADA | Weapon detected | alto |
| PERSONA_ARMADA | Armed person | alto |
| AGLOMERACION_DE_PERSONAS | Crowd gathering | medio |
| ALTERCADO_POTENCIAL | Potential altercation | alto |
| AUTORIDAD_DETECTADA | Police presence | bajo |
| PRESO_DETECTADO | Prisoner identified | medio |
| ASALTO | Assault | alto |
| PELEA | Fight in progress | alto |
| SECUESTRO | Kidnapping situation | alto |
| TERRORISMO | Terrorism activity | alto |
| ROBO | Robbery | alto |

---

## Supported Formats

| Type | Formats |
|------|---------|
| Video | .mp4, .avi, .mov, .mkv |
| Image | .jpg, .jpeg, .png, .gif, .bmp, .webp |
| Stream | Webcam (index 0, 1, ...) or RTSP URL |

---

## Limits

- Max upload size: 300 MB (configurable via `MAX_FILE_SIZE_MB`)
- Video analysis: max 2 simultaneous
- Image analysis: max 1 simultaneous
- Live streams: max 2 simultaneous

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Page won't load | Verify service is running (`docker compose ps`) |
| Upload fails | Check file size (< 300 MB) |
| Video won't analyze | Check format (.mp4, .avi, .mov, .mkv) |
| Model doesn't appear | Verify a valid `models/<name>_openvino_model/` exists or the exporter converted the `.pt`; check `/models` and `/health` (`pending`/`invalid` state) |
| Slow on CPU | Use model `n` (nano) instead of `s` or `m` |
