# REST API - Iris System Detector

Version 4.0.0. Base URL: `http://HOST:8000` (desktop worker: `http://127.0.0.1:<IRIS_PORT>`).

---

## Authentication (SEC-02)

If `IRIS_API_KEY` or `IRIS_ADMIN_KEY` is set, all routes except `/health`, `/static/*`, `/favicon.ico` and `/internal/shutdown` require credentials:

- `X-API-Key: <key>` header or `Authorization: Bearer <key>`.
- HTTP Basic (`IRIS_AUTH_USER`, default `iris`; password = key).

Roles:
- `IRIS_API_KEY` → operator (read, analysis, history, logs).
- `IRIS_ADMIN_KEY` → administrator (`/configure-email`, `/live/*` and `DELETE`).
- If only one key is set, it acts with both roles. With no keys the API stays open (local/Docker mode; do not expose to the internet).

Responses: `401` without credentials or invalid key; `403` when an operator key hits an administrator route.

---

## Health Check

```
GET /health
```

**Response 200:**
```json
{
  "status": "healthy",
  "version": "4.0.0",
  "api_min": "1.0",
  "ready": true,
  "pid": 1234,
  "timestamp": "2026-12-25T12:00:00.Z",
  "checks": {
    "database": "ok",
    "disk_free_gb": 78.1,
    "models": "ok",
    "preload": "ok"
  }
}
```

`ready` is `true` only when the server accepts traffic and the DB is operational (`checks.database == "ok"`). A missing model or disk < 10 % keeps `ready=true` if the DB is fine but returns `503` with `status="degraded"` and details in `checks`. `preload` may be `ok`, `unavailable`, `error` or `disabled` (`IRIS_PRELOAD_MODEL=0`).

**Response 503:** Degraded service; inspect `checks`.

---

## Worker shutdown (desktop)

```
POST /internal/shutdown
X-Iris-Session: <IRIS_SESSION_TOKEN>
```

- If `IRIS_SESSION_TOKEN` is undefined: `404` (disabled).
- Missing/invalid token: `401`.
- Valid token: `202` `{"status": "shutting_down"}` and clean shutdown (closes active streams and signals `server.should_exit`).

Also accepts `Authorization: Bearer <token>`. The token is never written to logs.

---

## Video Analysis

### Upload video for analysis

```
POST /analyze-yolo
Content-Type: multipart/form-data
X-Idempotency-Key: <uuid> (optional)
```

| Param | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `file` | file | Yes | - | Video (.mp4, .avi, .mov, .mkv) |
| `crowd_threshold` | int | No | 5 | Person count for crowd alert |
| `confidence` | float | No | 0.5 | Confidence threshold |
| `model_name` | string | No | best.pt | Model to use |

**Response 200:** `{"task_id": "abc123"}`

**Concurrency limit:** 2 simultaneous video analyses.

### Check analysis status

```
GET /tasks/{task_id}
```

**Response 200:**
```json
{
  "task_id": "abc123",
  "status": "processing",
  "progress": 45,
  "result": null
}
```

States: `queued`, `processing`, `completed`, `failed`. Tasks expire after 3600s.

---

## Video History

```
GET /history?filename=&min_anomaly_rate=
GET /history/{video_id}
DELETE /history/{video_id}
```

---

## Image Analysis

### Upload image

```
POST /analyze-image
Content-Type: multipart/form-data
X-Idempotency-Key: <uuid> (optional)
```

| Param | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `file` | file | Yes | - | Image (.jpg, .png, .gif, .bmp, .webp) |
| `crowd_threshold` | int | No | 5 | Person count for crowd alert |
| `confidence` | float | No | 0.5 | Confidence threshold |
| `model_name` | string | No | best.pt | Model to use |

**Response 202:**
```json
{"task_id": "abc123"}
```

The analysis runs in the background; check its status with `GET /tasks/{task_id}`.
Retries with the same `X-Idempotency-Key` return the same `task_id` while the task is still alive.

**Concurrency limit:** 1 simultaneous image analysis. If the slot is busy, the task waits up to 30 s and, if it is not released, ends in the `failed` state with a clear error.

**Task states:** `queued`, `processing`, `completed`, `failed`. The full analysis result is in `result` when `status` is `completed`; when `status` is `failed`, `error` contains the user-facing message. Progress is exposed in `progress` (0-100).

### Image history

```
GET /image-history?limit=50&offset=0
GET /image-history/{image_id}
DELETE /image-history/{image_id}
```

---

## Stream History

```
GET /stream-history?limit=50&offset=0
GET /stream-history/{stream_id}
DELETE /stream-history/{stream_id}
```

---

## Combined History

```
GET /combined-history?filename=&record_type=video|image|stream
```

### Record detail

```
GET /record-detail/{record_type}/{record_id}
```

Includes `anomaly_events`, `class_groups`, `model_classes`.

---

## Statistics

```
GET /statistics
```

**Response 200:**
```json
{
  "total_videos": 12,
  "total_frames": 3600,
  "avg_anomaly_rate": 0.08,
  "total_anomalies": 288,
  "avg_processing_time": 45.2,
  "total_images": 50,
  "total_anomalous_images": 3,
  "total_weapons_detected_imgs": 1
}
```

---

## Models

```
GET /models
```

**Response 200:**
```json
{
  "models": ["best.pt", "gun.pt", "gun_detector.pt", "suspicious.pt"],
  "default": "best.pt",
  "details": {
    "best.pt": {
      "state": "ready",
      "classes": ["weapon", "person", "rifle", "pistol", "gun", "knife", "guns", "Knife"],
      "error": null,
      "info": {
        "model": "best.pt",
        "display_name": "Detección general",
        "summary": "Detecta personas y distintos tipos de armas en imágenes y video…",
        "recommended_for": "Supervisión general de imágenes, video y transmisiones…",
        "groups": [{ "id": "person", "label": "Personas", "classes": ["Persona"], "native_classes": ["person"] }],
        "anomalies": [{ "type": "ARMA_DETECTADA", "label": "Arma detectada", "risk": "alto" }],
        "native_classes": ["weapon", "person"],
        "state": "ready"
      }
    }
  },
  "pending": [],
  "stale": [],
  "invalid": []
}
```

`details[name].info` is additive and computed per request: bundled models use curated Spanish cards and hot-discovered models get a generated card from their classes and `resolve_model_config()`. It exposes no internal paths or dataset descriptions.

---

## Configuration

```
GET /config
```

**Response 200:** `{"max_file_size_mb": 300}`

---

## Email

### Configure

```
POST /configure-email
Content-Type: application/x-www-form-urlencoded
```

| Param | Type | Default |
|-------|------|---------|
| `smtp_server` | string | smtp.gmail.com |
| `smtp_port` | int | 587 |
| `sender_email` | string | - |
| `sender_password` | string | - |
| `admin_emails` | string | - (comma-separated) |

### Status

```
GET /email-status
```

---

## Live Streams

### Start

```
POST /live/start
Content-Type: application/json
```

```json
{
  "stream_id": "cam1",
  "source": "0",
  "crowd_threshold": 5,
  "confidence": 0.5,
  "model_name": "best.pt"
}
```

### Stop

```
POST /live/stop
Content-Type: application/json
```

```json
{"stream_id": "cam1"}
```

### MJPEG Feed

```
GET /live/feed/{stream_id}
```

Returns `multipart/x-mixed-replace` (MJPEG stream).

### Status

```
GET /live/status/{stream_id}
```

### Detect cameras

```
GET /live/cameras
```

Enumerates local cameras with a per-OS backend (`CAP_V4L2` on Linux, `CAP_DSHOW` on Windows) off the event loop with a response timeout (~1.5 s). Requires administrator role when API auth is enabled. In remote mode (Phase 3) no local enumeration is used: cameras belong to the server.

---

## Logs

### In-memory logs (circular buffer, 500 entries)

```
GET /api/logs?level=ERROR&limit=50&offset=0
```

---

## Security Headers

All responses include:

| Header | Value |
|--------|-------|
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `X-XSS-Protection` | `1; mode=block` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; ...` |

All responses include `X-Correlation-ID` (auto-generated UUID or from request).

---

## Errors

| Status | Description |
|--------|-------------|
| 400 | Invalid parameters or file type not allowed |
| 404 | Resource not found |
| 413 | File exceeds `MAX_FILE_SIZE_MB` |
| 429 | Concurrency limit reached |
| 500 | Internal error (returns error UUID for reference) |
| 503 | Service unavailable |

---

## Concurrency

| Resource | Limit |
|----------|-------|
| Video analysis | 2 simultaneous |
| Image analysis | 1 simultaneous |
| Live streams | 2 simultaneous |
| Active tasks | 100 max |
| Idempotency cache | 3600s TTL |
