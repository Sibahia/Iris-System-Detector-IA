# API REST - Iris System Detector

Version 4.0.0. Base URL: `http://HOST:8000` (worker de escritorio: `http://127.0.0.1:<IRIS_PORT>`).

---

## Autenticación (SEC-02)

Si se define `IRIS_API_KEY` o `IRIS_ADMIN_KEY`, todas las rutas salvo `/health`, `/static/*`, `/favicon.ico` y `/internal/shutdown` requieren credenciales:

- Cabecera `X-API-Key: <clave>` o `Authorization: Bearer <clave>`.
- HTTP Basic (`IRIS_AUTH_USER`, por defecto `iris`; contraseña = clave).

Roles:
- `IRIS_API_KEY` → operador (lectura, análisis, historial, logs).
- `IRIS_ADMIN_KEY` → administrador (`/configure-email`, `/live/*` y `DELETE`).
- Si solo se define una clave, esa clave actúa con ambos roles. Sin claves la API queda abierta (modo local/Docker; no usar expuesta a internet).

Respuestas: `401` sin credenciales o clave inválida; `403` con rol operador en rutas de administrador.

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

`ready` solo es `true` cuando el servidor acepta tráfico y la DB está operativa (`checks.database == "ok"`). Un modelo ausente o disco < 10 % mantienen `ready=true` si la DB está bien pero devuelven `503` con `status="degraded"` y el detalle en `checks`. `preload` puede ser `ok`, `unavailable`, `error` o `disabled` (`IRIS_PRELOAD_MODEL=0`).

**Response 503:** Servicio degradado; revisar `checks`.

---

## Apagado del worker (escritorio)

```
POST /internal/shutdown
X-Iris-Session: <IRIS_SESSION_TOKEN>
```

- Si `IRIS_SESSION_TOKEN` no está definido: `404` (deshabilitado).
- Token ausente/incorrecto: `401`.
- Token correcto: `202` `{"status": "shutting_down"}` y apagado limpio (cierra streams activos y señala `server.should_exit`).

También acepta `Authorization: Bearer <token>`. El token nunca se escribe en logs.

---

## Analisis de Video

### Subir video para analisis

```
POST /analyze-yolo
Content-Type: multipart/form-data
X-Idempotency-Key: <uuid> (opcional)
```

| Param | Tipo | Requerido | Default | Descripcion |
|-------|------|-----------|---------|-------------|
| `file` | file | Si | - | Video (.mp4, .avi, .mov, .mkv) |
| `crowd_threshold` | int | No | 5 | Personas para alerta de aglomeracion |
| `confidence` | float | No | 0.5 | Umbral de confianza |
| `model_name` | string | No | best.pt | Modelo a utilizar |

**Response 200:**
```json
{"task_id": "abc123"}
```

**Límites de concurrencia:** 2 analisis de video simultaneos.

### Consultar estado del analisis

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

Estados: `queued`, `processing`, `completed`, `failed`. Los tasks expiran en 3600s.

---

## Historial de Video

### Listar todos

```
GET /history?filename=&min_anomaly_rate=
```

### Obtener uno

```
GET /history/{video_id}
```

### Eliminar

```
DELETE /history/{video_id}
```

---

## Analisis de Imagen

### Subir imagen

```
POST /analyze-image
Content-Type: multipart/form-data
X-Idempotency-Key: <uuid> (opcional)
```

| Param | Tipo | Requerido | Default | Descripcion |
|-------|------|-----------|---------|-------------|
| `file` | file | Si | - | Imagen (.jpg, .png, .gif, .bmp, .webp) |
| `crowd_threshold` | int | No | 5 | Personas para alerta de aglomeracion |
| `confidence` | float | No | 0.5 | Umbral de confianza |
| `model_name` | string | No | best.pt | Modelo a utilizar |

**Response 202:**
```json
{"task_id": "abc123"}
```

El analisis se ejecuta en segundo plano; consultar el estado con `GET /tasks/{task_id}`.
En reintentos con la misma `X-Idempotency-Key` se devuelve el mismo `task_id` mientras la tarea siga vigente.

**Limite de concurrencia:** 1 analisis de imagen simultaneo. Si el slot esta ocupado, la tarea espera hasta 30 s y, si no se libera, termina en estado `failed` con un error claro.

**Estados de la tarea:** `queued`, `processing`, `completed`, `failed`. El resultado completo del analisis esta en `result` cuando `status` es `completed`; si `status` es `failed`, `error` contiene el mensaje para el usuario. El progreso se expone en `progress` (0-100).

### Historial de imagenes

```
GET /image-history?limit=50&offset=0
GET /image-history/{image_id}
DELETE /image-history/{image_id}
```

---

## Historial de Streams

```
GET /stream-history?limit=50&offset=0
GET /stream-history/{stream_id}
DELETE /stream-history/{stream_id}
```

---

## Historial Unificado

```
GET /combined-history?filename=&record_type=video|image|stream
```

### Detalle de registro

```
GET /record-detail/{record_type}/{record_id}
```

Incluye `anomaly_events`, `class_groups`, `model_classes`.

---

## Estadisticas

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

## Modelos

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

`details[nombre].info` es aditivo y se calcula en cada petición: los modelos incluidos tienen ficha curada y los modelos nuevos descubiertos en caliente reciben una ficha generada desde sus clases y `resolve_model_config()`. No expone rutas internas ni descripciones de datasets.

---

## Configuracion

```
GET /config
```

**Response 200:** `{"max_file_size_mb": 300}`

---

## Email

### Configurar

```
POST /configure-email
Content-Type: application/x-www-form-urlencoded
```

| Param | Tipo | Default |
|-------|------|---------|
| `smtp_server` | string | smtp.gmail.com |
| `smtp_port` | int | 587 |
| `sender_email` | string | - |
| `sender_password` | string | - |
| `admin_emails` | string | - (comma-separated) |

### Estado

```
GET /email-status
```

---

## Streams en Vivo

### Iniciar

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

### Detener

```
POST /live/stop
Content-Type: application/json
```

```json
{"stream_id": "cam1"}
```

### Feed MJPEG

```
GET /live/feed/{stream_id}
```

Retorna `multipart/x-mixed-replace` (MJPEG stream).

### Estado

```
GET /live/status/{stream_id}
```

### Detectar camaras

```
GET /live/cameras
```

Enumera cámaras locales con backend por SO (`CAP_V4L2` en Linux, `CAP_DSHOW` en Windows) fuera del event loop y con timeout de respuesta (~1,5 s). Requiere rol administrador si la API tiene auth. En modo remoto (Fase 3) no se usa enumeración local: las cámaras son las del servidor.

---

## Logs

### Logs en memoria (buffer circular, 500 entradas)

```
GET /api/logs?level=ERROR&limit=50&offset=0
```

---

## Headers de Seguridad

Todos los responses incluyen:

| Header | Valor |
|--------|-------|
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `X-XSS-Protection` | `1; mode=block` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; ...` |

Todos los responses incluyen `X-Correlation-ID` (UUID auto-generado o del request).

---

## Errores

| Status | Descripcion |
|--------|-------------|
| 400 | Parametros invalidos o archivo no permitido |
| 404 | Recurso no encontrado |
| 413 | Archivo excede `MAX_FILE_SIZE_MB` |
| 429 | Limite de concurrencia alcanzado |
| 500 | Error interno (retorna UUID de error para referencia) |
| 503 | Servicio no disponible |

---

## Concurrencia

| Recurso | Limite |
|---------|--------|
| Analisis de video | 2 simultaneos |
| Analisis de imagen | 1 simultaneo |
| Streams en vivo | 2 simultaneos |
| Tasks activos | 100 max |
| Cache de idempotencia | 3600s TTL |
