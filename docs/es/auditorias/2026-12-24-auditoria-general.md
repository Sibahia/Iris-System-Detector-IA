# Auditoría general — Iris System Detector IA

| Campo | Valor |
|-------|-------|
| ID | AUD-2026-12-24-01 |
| Fecha | 2026-12-24 |
| Commit auditado | `f317fee` (rama `feature/alejandro`) |
| Alcance | `app.py`, `src/`, `static/js/`, `templates/`, `tests/`, `.github/`, `Dockerfile`, `docker-compose.yml`, `requirements*.txt`, documentación, `opencode.json` y `.claude/` |
| Método | Revisión estática de código y configuración; inspección de git (ramas, worktrees, `stash`) y de la sesión de Claude asociada al proyecto |
| Limitaciones | Sin ejecución dinámica, sin pruebas de inferencia real con modelos/GPU y sin pentest. No se ejecutaron tests para no mutar la base de datos ni cachés del entorno local |
| Estado | **Remediación en curso** — 36 hallazgos (2 críticos, 12 altos, 17 medios y 5 bajos): 8 resueltos, 13 en progreso y 15 abiertos |

---

## 1. Resumen ejecutivo

El proyecto tiene una base funcional sólida (FastAPI + YOLO/OpenVINO + SQLite + frontend vanilla con Tailwind), pero la auditoría encontró un **secreto activo en texto plano**, una **superficie de API sin autenticación pensada para exponerse a internet**, XSS almacenado en el historial y varios bugs de correctitud que hacen que parámetros de la petición se ignoren o que los formatos de archivo anunciados se rechacen.

### Top 10 prioridades

| # | ID | Hallazgo | Severidad |
|---|----|----------|-----------|
| 1 | `SEC-01` | PAT de GitHub en texto plano en `opencode.json:10` (valor redactado en esta auditoría) | 🔴 Crítica |
| 2 | `SEC-02` | API sin autenticación ni autorización, desplegada tras Nginx + HTTPS | 🔴 Crítica |
| 3 | `SEC-03` | `/configure-email` recibe la contraseña SMTP por query params y la guarda en claro | 🟠 Alta |
| 4 | `SEC-04` | Stored XSS en `static/js/logs.js:120` + CSP con `unsafe-inline` | 🟠 Alta |
| 5 | `SEC-05` | `/live/start` acepta cualquier `source` (SSRF/sondeo de red) y `/live/cameras` bloquea el event loop | 🟠 Alta |
| 6 | `SEC-06` | Validación de subidas rota (rechaza `.avi`, `.mov`, `.mkv`, `.webp`) y lectura completa en RAM (hasta 300 MB) | 🟠 Alta |
| 7 | `BUG-01` | Los umbrales (`confidence`, `crowd_threshold`) se ignoran tras la primera carga por caché singleton | 🟠 Alta |
| 8 | `BUG-02` | Detector YOLO compartido entre hilos con tracker persistente y `device` ignorado en video | 🟠 Alta |
| 9 | `BUG-03` | Fuga de semáforo en `/live/start` ante modelos inválidos; `stream_id` fijo `"main"` en el resumen | 🟠 Alta |
| 10 | `BUG-05` | Cálculo de riesgo duplicado e inconsistente en video, imagen y stream | 🟠 Alta |

### Distribución de hallazgos

| Severidad | Cantidad | IDs |
|-----------|----------|-----|
| 🔴 Crítica | 2 | `SEC-01`, `SEC-02` |
| 🟠 Alta | 12 | `SEC-03`–`SEC-07`, `BUG-01`–`BUG-05`, `PERF-01`, `CI-01` |
| 🟡 Media | 17 | `SEC-08`, `SEC-09`, `BUG-06`–`BUG-11`, `PERF-02`–`PERF-05`, `CI-02`, `DOC-01`, `DOC-02`, `OPEN-01`, `OPS-01` |
| 🔵 Baja | 5 | `SEC-10`, `BUG-12`, `PERF-06`, `CI-03`, `DOC-03` |

---

## 2. Seguridad

### SEC-01 — PAT de GitHub hardcodeado en `opencode.json`

| Campo | Valor |
|-------|-------|
| Severidad | 🔴 Crítica |
| Estado | En progreso — token retirado de `opencode.json` (usa `GITHUB_MCP_TOKEN` del entorno); pendiente revocar/rotar el PAT en GitHub |
| Evidencia | `opencode.json:10` (token `github_pat_...`, **redactado**) |

**Descripción.** La configuración del MCP de GitHub incluye un Personal Access Token en texto plano dentro del header `Authorization`. El archivo está en `.gitignore` (línea 24) y no aparece en el historial de git, pero el secreto está en claro en disco y accesible a cualquier proceso, herramienta o sesión que lea el archivo.

**Impacto.** Fuga de credenciales con acceso a la cuenta/recursos de GitHub si el archivo se comparte, se sincroniza, se muestra en pantalla o lo lee una herramienta.

**Recomendación.**
1. **Revocar y rotar** el token inmediatamente en GitHub.
2. No guardar secretos en `opencode.json`: usar OAuth para el MCP remoto o `{env:GITHUB_MCP_TOKEN}` con la variable definida fuera del repositorio.
3. Revisar si el token apareció en logs, historiales de terminal o capturas.

### SEC-02 — API sin autenticación ni autorización

| Campo | Valor |
|-------|-------|
| Severidad | 🔴 Crítica (con exposición pública) |
| Estado | Resuelto — autenticación API (operador/admin) y tests 401/403 (`src/auth.py`) |
| Evidencia | Todas las rutas de `app.py` (p. ej. `app.py:560-590`, `694-706`, `879-910`, `1063-1085`, `1094-1188`); `DEPLOYMENT.md` (Nginx + Let's Encrypt) |

**Descripción.** No existe ningún mecanismo de autenticación en la aplicación: historial, estadísticas, logs, borrado de registros y archivos, configuración de email, inicio/parada de streams y escaneo de cámaras son accesibles para cualquiera que alcance el servidor.

**Impacto.** En un VPS público: descarga de historial y logs, borrado de evidencia, configuración arbitraria de SMTP, consumo de CPU/RAM con análisis masivos, sondeo de red interna vía streams y ejecución encadenada con `SEC-03`/`SEC-04`.

**Recomendación.**
- Añadir autenticación en la aplicación (API key/OIDC/JWT con dependencia de FastAPI) o, como mitigación inmediata, en el borde (Nginx `auth_basic` u OAuth2 Proxy).
- Restringir por rol los endpoints de administración (`/configure-email`, `/live/*`, borrados) y aplicar rate limiting.
- Añadir tests que verifiquen 401/403 en todas las rutas protegidas.

### SEC-03 — `/configure-email`: contraseña SMTP por query params y guardada en claro

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | En progreso — protegido por auth admin; pendiente cuerpo JSON y no persistir contraseña en claro |
| Evidencia | `app.py:1063-1078`; `src/alerts/email_alerts.py:52-58` |

**Descripción.** El endpoint recibe `sender_password` como query parameter, por lo que queda en la URL, en logs y en el historial del navegador. Después `_save_config` copia la configuración completa (incluida la contraseña) a `email_config.json`, pese al comentario que indica lo contrario. El endpoint no requiere autenticación y puede invocarse mediante un POST simple desde otro sitio (CSRF).

**Impacto.** Robo de credenciales SMTP, configuración del servidor para usar un SMTP atacante, spamSuplantación y persistencia no autorizada.

**Recomendación.**
- Deshabilitar el endpoint o protegerlo con rol admin y token CSRF.
- Recibir la configuración por cuerpo JSON validado con Pydantic, nunca por query params.
- No persistir la contraseña: usar variables de entorno o un gestor de secretos; si debe guardarse, cifrarla y nunca devolverla en respuestas ni logs.
- Añadir timeout y validación de servidor SMTP permitido.

### SEC-04 — Stored XSS en el historial y CSP permisiva

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `static/js/logs.js:120` (`${v.filename}` en `innerHTML`); `app.py:951` (`filename` de stream = `source`); `app.py:1102` (`source` desde JSON); `app.py:199` (CSP con `script-src 'self' 'unsafe-inline'`) |

**Descripción.** La tabla del historial se construye con `innerHTML` interpolando `v.filename` sin escapar. En videos el nombre viene del archivo subido; en streams viene de `source`, un campo arbitrario del cuerpo JSON de `/live/start` que se guarda al detener el stream.

**Impacto.** Ejecución de JavaScript arbitrario en el navegador de cualquier operador que abra `/logs` (robo de sesión/datos, acciones en su nombre). La CSP actual permite `unsafe-inline`, por lo que los handlers inline como `onerror` se ejecutan.

**Recomendación.**
- Escapar todo dato dinámico o construirlo con `textContent`/`createElement`; aplicar la misma revisión a `images.js`, `stream.js`, `terminal_logs.js` y `template literals`.
- Eliminar `onclick=` inline en favor de `addEventListener` y endurecer la CSP con nonces/hashes (sin `unsafe-inline`).
- Añadir test E2E con un `filename` malicioso.

### SEC-05 — SSRF y sondeo de red en endpoints de streaming

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | En progreso — `/live/*` protegido por auth admin y `/live/cameras` fuera del event loop con timeout; pendiente whitelist de `source` |
| Evidencia | `app.py:1094-1123` (`source` arbitrario), `app.py:1185-1188`; `src/detection/live_stream.py:80-96`, `302-324` |

**Descripción.** `/live/start` acepta cualquier valor de `source` (índice, URL RTSP/HTTP o ruta) y lo entrega a `cv2.VideoCapture`. Sin autenticación, un atacante puede hacer que el servidor intente conectar a hosts/recursos internos. `/live/cameras` escanea 10 dispositivos de forma síncrona con `cv2.CAP_V4L2` (solo Linux) bloqueando el event loop.

**Impacto.** SSRF limitado a protocolos de video, reconocimiento de red interna, agotamiento de recursos y bloqueo del servidor.

**Recomendación.**
- Permitir solo cámaras configuradas por el administrador (whitelist de `source`), no URLs arbitrarias del cliente.
- Proteger `/live/*` con auth de operador y limitar concurrencia/duración.
- Ejecutar el escaneo en un threadpool, con backend multiplataforma (`cv2.CAP_ANY` o backend por SO) y timeout; o eliminarlo de la API pública.

### SEC-06 — Validación de subidas rota y carga completa en memoria

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Resuelto — firmas RIFF/WebP/AVI/MOV/MKV/WebM y subida por chunks con límites (tests) |
| Evidencia | `app.py:112-165`, `612-640`, `735-763` |

**Descripción.**
- `detect_mime_by_magic` mapea la firma `RIFF` a `video/avi`, por lo que `.webp` (que espera `image/webp`) y `.avi` (que espera `video/x-msvideo`) se rechazan.
- Cualquier `ftyp` se devuelve como `video/mp4`, por lo que `.mov` (espera `video/quicktime`) se rechaza; `.mkv` (firma EBML `video/webm`) tampoco coincide con `video/x-matroska`; `.webm` ni siquiera está en `ALLOWED_VIDEO_EXTENSIONS`.
- Si la firma es `unknown` la validación se acepta y delega en OpenCV/PIL.
- Exigir `content_type` con prefijo `video/` o `image/` rechaza `application/octet-stream`, habitual en navegadores móviles (problema ya documentado en `.opencode/plans/mobile-fix.md`).
- `await file.read()` carga hasta `MAX_FILE_SIZE` (300 MB) en RAM, también para imágenes.

**Impacto.** Los formatos anunciados en la UI/docs no funcionan; rechazos falsos en móvil; picos de memoria y posible DoS con peticiones concurrentes.

**Recomendación.**
- Corregir la tabla de firmas: comprobar WebP antes que RIFF (`RIFF....WEBP`), distinguir marcas `ftyp` (MP4/MOV), EBML (WebM/MKV) y `video/x-msvideo` para AVI.
- Escribir a disco por chunks con límite incremental; límite específico de imagen (p. ej. 20 MB), `Image.MAX_IMAGE_PIXELS` y validación de dimensiones antes de `imread`.
- Validar `model_name` antes de crear el temporal y limpiar siempre en `finally` (ver `BUG-06`).

### SEC-07 — `.dockerignore` incompleto: datos y media entran en la imagen

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Resuelto — `.dockerignore` excluye medios, DB, secretos y artefactos locales |
| Evidencia | `.dockerignore:1-37`; `Dockerfile:18` (`COPY . .`) |

**Descripción.** `.dockerignore` no excluye `static/videos/*.mp4` (~96 MB), `static/images/*` (~83 MB), `src/storage/anomaly_history.db` (~456 KB con historial), `email_config.json` (si existe), `__pycache__/`, `.claude/`, `.opencode/`, `.pytest_cache/`, `build new interface/` ni `diagramas/`. `COPY . .` los incorpora al contexto y a la imagen.

**Impacto.** Imagen innecesariamente grande, posible fuga de historial de análisis y credenciales SMTP si existen en el host, builds lentos.

**Recomendación.** Excluir en `.dockerignore` toda la media generada, bases de datos, configuración local, cachés, worktrees y artefactos de agente; construir con contexto limpio (`docker build --no-cache` para verificar).

### SEC-08 — Alertas SMTP sin timeout, HTML sin escapar y configuración global

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Abierto |
| Evidencia | `src/alerts/email_alerts.py:56-65`, `127-166`, `177-180`; `app.py:393-408` |

**Descripción.** El envío SMTP no define `timeout` y se ejecuta dentro de la tarea de video mientras se retiene el semáforo. El HTML del correo interpola `video_filename`, tipos y detalles sin escapar. El enlace apunta a `http://localhost:8000`. `EMAIL_CONFIG` se carga al importar el módulo y no se recarga en otros workers.

**Impacto.** Un SMTP lento o caído bloquea workers y plazas de análisis; inyección HTML en el correo; enlaces inutilizables en producción; configuración inconsistente con múltiples workers.

**Recomendación.** Añadir `timeout`, mover el envío a un executor/cola, escapar el HTML (plantilla Jinja2 con autoescape), hacer configurable la URL base y leer credenciales de entorno/secretos.

### SEC-09 — Endurecimiento HTTP y logging insuficiente

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — auth protege logs/historial y se respeta `LOG_LEVEL`; pendiente CSP estricta y validación de correlation ID |
| Evidencia | `app.py:192-228`, `63`, `74`, `222-227` |

**Descripción.**
- CSP con `'unsafe-inline'` en `script-src` y `style-src`; `X-XSS-Protection` está obsoleto y `HSTS` se envía también por HTTP.
- `X-Correlation-ID` del cliente se acepta sin validar y se registra tal cual (riesgo de inyección de logs).
- Los logs de acceso se formatean con `JSONFormatter` y además se serializan con `json.dumps`, quedando doblemente codificados.
- `LOG_LEVEL` del `.env` se ignora (`basicConfig(level=INFO)`).
- `/api/logs` y el historial exponen información sin autenticación.

**Recomendación.** CSP estricta con nonces/hashes, eliminar cabeceras obsoletas, validar correlation ID (UUID/alfanumérico), una única capa de serialización JSON, respetar `LOG_LEVEL` y proteger logs/historial con auth.

### SEC-10 — IP y dominio reales en la documentación

| Campo | Valor |
|-------|-------|
| Severidad | 🔵 Baja |
| Estado | Abierto |
| Evidencia | `DEPLOYMENT.md:266` (IP pública del VPS); commits recientes con dominio DuckDNS |

**Descripción.** La guía de despliegue incluye una IP real y se referencian dominios concretos en mensajes de commit.

**Recomendación.** Sustituir por placeholders (`<TU_IP_VPS>`, `<TU_DOMINIO>`) y revisar si se quiere conservar el historial.

---

## 3. Correctitud

### BUG-01 — Umbrales ignorados por la caché singleton de detectores

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `src/detection/yolo_detector.py:519-539`; `src/detection/image_detector.py:266-282`; `app.py:331-338`, `783-788` |

**Descripción.** `get_yolo_detector` devuelve la instancia existente si el `model_path` coincide, sin actualizar `confidence_threshold`, `crowd_threshold` ni `loiter_threshold`. En imagen, `get_image_detector` hace lo mismo con `crowd_threshold` (la confianza sí se pasa por petición a `process_image`). Además, alternar entre modelos recarga/exporta el modelo en cada cambio.

**Impacto.** Cambiar la confianza o el umbral de multitud en la UI no surte efecto salvo en la primera petición o al cambiar de modelo; resultados inconsistentes y reprocesos costosos.

**Recomendación.** Caché LRU por `(model_path, device)` con lock; aplicar umbrales por petición/trabajo (recrear o configurar bajo lock) y no exportar OpenVINO dentro de la petición.

### BUG-02 — Detector compartido entre hilos, tracker persistente y `device` ignorado

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `app.py:281-283`; `src/detection/yolo_detector.py:94-101` (`track(...)`, `persist=True`), `90-92`; `src/detection/live_stream.py:99-105` |

**Descripción.** Los semáforos permiten 2 videos, 1 imagen y 2 streams simultáneos, pero todos comparten el mismo objeto `YOLO` y su estado (`person_tracks`, `frame_count`, tracker ByteTrack con `persist=True`). No hay lock alrededor de la inferencia. `model.track()` no recibe `device`, por lo que `DEVICE=cuda` no se aplica en video; `live_stream` además fuerza `model_size="s"` y no pasa `device`.

**Impacto.** Condiciones de carrera en la inferencia, IDs de seguimiento contaminados entre videos/streams, resultados no reproducibles y GPU desaprovechada.

**Recomendación.** Serializar el acceso al modelo o usar una instancia por slot/trabajo; usar `predict` (sin estado) en video e imagen; reservar `track` para live con tracker propio por stream; pasar `device`/`model_size` desde configuración.

### BUG-03 — Fuga de semáforo de streams y `stream_id` fijo

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `app.py:1098-1123`; `src/detection/live_stream.py:204-235` |

**Descripción.** `/live/start` adquiere `_stream_semaphore` antes de validar `model_name`; si la validación lanza 400 (o `create_stream` falla), el slot no se libera. Reiniciar el mismo `stream_id` vuelve a adquirir otro slot aunque `create_stream` detenga el anterior. `get_summary()` devuelve siempre `"stream_id": "main"`, perdiendo el ID real en el historial.

**Impacto.** Tras dos errores de validación el servicio deja de aceptar streams (503 permanente) hasta reiniciar; historial de streams con ID incorrecto.

**Recomendación.** Validar antes de adquirir; liberar en `finally`; contabilizar slots por `stream_id`; guardar el ID real en el resumen (y en `live_stream`).

### BUG-04 — Feed MJPEG concurrente sobre un único capturador

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `app.py:1161-1171`; `src/detection/live_stream.py:124-202` |

**Descripción.** Cada cliente de `/live/feed/{stream_id}` ejecuta su propio `generate_frames()`, que llama a `get_frame()` sobre el mismo `cv2.VideoCapture` y el mismo detector. No hay lock ni hilo capturador único.

**Impacto.** Lecturas concurrentes del capturador, frames corruptos/entrelazados, inferencia duplicada por espectador y consumo de CPU multiplicado.

**Recomendación.** Un hilo capturador por stream que lea e infiera una vez y publique el último JPEG; los clientes consumen el último frame (con backpressure y limpieza al desconectar).

### BUG-05 — Scoring de riesgo duplicado e inconsistente

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `app.py:343-369` (video), `796-809` (imagen), `1135-1149` (stream) |

**Descripción.** La fórmula de riesgo está copiada en tres sitios con reglas distintas:
- Video: `anomaly_rate > 0.3` para medio.
- Stream: `> 0.25` y `> 0.5`; el nivel `alto` puede venir sin arma.
- Imagen: si `is_anomaly`, asigna 70% aunque el nivel devuelto sea `medio` o `bajo`; sin anomalía asigna 11%.

**Impacto.** El mismo evento produce porcentajes/niveles distintos según el tipo de análisis; difícil de testear y mantener.

**Recomendación.** Extraer `src/detection/risk.py` con una función pura `compute_risk(...)` y tests de tabla; usarla en los tres flujos. Documentar la escala (`normal`, `bajo`, `medio`, `alto`).

### BUG-06 — Fuga de archivo temporal en `/analyze-yolo` con modelo inválido

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Resuelto — validación de modelo antes del temporal y limpieza en `finally` (tests) |
| Evidencia | `app.py:612-623`, `642-643` |

**Descripción.** El endpoint escribe el archivo temporal antes de validar `model_name`; si el modelo no está registrado lanza 400 y no elimina el temporal.

**Impacto.** Acumulación de archivos de hasta 300 MB en el directorio temporal (DoS de disco).

**Recomendación.** Validar el modelo al principio y limpiar el temporal en un `finally` que cubra todo el ciclo de vida.

### BUG-07 — El historial de imágenes guarda el nombre/ruta temporal

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Resuelto — se persiste/devuelve `original_filename` en imágenes |
| Evidencia | `src/detection/image_detector.py:245`; `app.py:735-761`, `812` |

**Descripción.** `process_image` devuelve `input_path` (el temporal `tmpXXXX.ext`), que se persiste en la columna `input_path` de `images`. Al construir el historial combinado se usa su `basename`, que ya no existe tras borrar el temporal.

**Impacto.** El historial muestra nombres aleatorios y rutas inválidas en lugar del nombre original.

**Recomendación.** Aceptar `original_filename` en `process_image`, guardarlo en DB y devolverlo en la API.

### BUG-08 — Rutas de modelos relativas al directorio de trabajo

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Resuelto — rutas de modelos centralizadas en `src/config.py` y `model_registry.MODELS_DIR` |
| Evidencia | `app.py:96` (`MODELS_DIR` absoluto), `330`, `731`; `src/detection/live_stream.py:273` |

**Descripción.** Algunas rutas usan `os.path.join("models", nombre)` y otras `MODELS_DIR`. Si el proceso se inicia desde otro directorio, las primeras apuntan a un sitio inexistente (y pueden provocar exportaciones en ubicaciones inesperadas).

**Recomendación.** Centralizar todas las rutas en `MODELS_DIR` y resolverlas en un único módulo de configuración.

### BUG-09 — Base de datos: inicialización al importar, migraciones ad-hoc y escritura por frame

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — `init_database()` movido al lifespan y DB path configurable; pendientes migraciones versionadas y escritura por frame |
| Evidencia | `src/storage/database.py:703`, `19-27`, `30-278`, `334-345`, `437-455` |

**Descripción.**
- `init_database()` se ejecuta al importar el módulo: importar `app` toca la DB real (también durante tests).
- 17 migraciones/backfills con `ALTER TABLE` envueltos en `try/except` y `print()` se ejecutan en cada arranque; sin versión de esquema ni lock entre workers.
- Conexiones sin `with`, sin `busy_timeout` y sin `synchronous=NORMAL`; sin índices en claves de búsqueda.
- `save_video_analysis` inserta una fila por frame en `anomaly_events` (108 000 filas para 1 h a 30 fps) una a una, con `fps=30` fijo y `frame_bboxes` nunca informado.
- `delete_video` borra archivos del disco dentro de la capa de datos; la ruta ya lo había intentado antes.

**Impacto.** Tests no aislados, carreras multi-worker, arranques lentos, DB sobredimensionada y bloqueos de escritura.

**Recomendación.** Mover `init_database()` al `lifespan`; usar `PRAGMA user_version` (o Alembic) para migraciones versionadas sin backfills en cada inicio; `with get_connection()` + pragmas; índices en `anomaly_events(video_id)`, `videos(upload_time)`, `images(created_at)`; `executemany`/transacción única y guardar fps real; almacenar solo frames anómalos o un resumen agregado.

### BUG-10 — Configuración, logging y estado global

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — `LOG_LEVEL` respetado y host/puerto vía configuración/worker; pendientes locks, idempotencia namespaced y timestamps UTC |
| Evidencia | `app.py:63`, `74`, `222-227`, `248-300`, `1192` |

**Descripción.**
- `LOG_LEVEL` se ignora y `basicConfig` fija `INFO`.
- `datetime.utcnow()` está deprecado desde Python 3.12.
- `TASKS`, `_idempotency_cache` y `_last_health_log_time` se comparten entre hilos sin lock.
- La caché de idempotencia no está separada por endpoint ni por parámetros: una misma `X-Idempotency-Key` usada en `/analyze-image` y `/analyze-yolo` puede devolver el resultado del otro flujo.
- `__main__` fuerza `reload=True` y host/puerto fijos, ignorando `HOST`, `PORT` y `RELOAD`.

**Recomendación.** Módulo `settings` con pydantic-settings, `logging` configurado desde `LOG_LEVEL`, timestamps con `datetime.now(timezone.utc)`, `threading.Lock` para estado compartido, idempotencia namespaced por endpoint + hash de parámetros y arranque vía Uvicorn CLI/config.

### BUG-11 — Live stream: particularidades de plataforma y memoria

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — detección de cámaras multiplataforma/fuera del event loop; pendientes opciones FFmpeg por stream, `model_size` y `fps_values` |
| Evidencia | `src/detection/live_stream.py:85`, `101`, `167`, `309` |

**Descripción.** `os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"]` se modifica globalmente en tiempo de ejecución; `model_size="s"` está fijo; `fps_values` crece sin límite mientras el stream está activo; `detect_cameras` usa `cv2.CAP_V4L2` (solo Linux) y bloquea hasta 10 aperturas.

**Recomendación.** Pasar opciones por stream si la versión de OpenCV lo permite, usar `MODEL_SIZE`/`DEVICE`, sustituir `fps_values` por una media incremental o `deque(maxlen=N)`, y hacer el escaneo multiplataforma y no bloqueante.

### BUG-12 — Video: resultados reutilizados y validación de entrada ausente

| Campo | Valor |
|-------|-------|
| Severidad | 🔵 Baja |
| Estado | Abierto |
| Evidencia | `src/detection/yolo_detector.py:47`, `62`, `259-298`, `457-470`; `app.py:1095`, `1127` |

**Descripción.**
- `process_video` infiere 1 de cada 3 frames y reutiliza el último resultado en los otros dos, dibujando cajas del frame anterior; `anomaly_rate` cuenta también esos frames sin inferir.
- `loiter_threshold` y `_check_velocity` no se usan (código muerto; `LOITER_THRESHOLD` del `.env` no tiene efecto).
- Los endpoints `/live/start` y `/live/stop` reciben `data: dict` sin modelo Pydantic; `confidence` y `crowd_threshold` no tienen `ge/le`.

**Recomendación.** Hacer `FRAME_SKIP` configurable y documentar su efecto en métricas; decidir si se implementa loiter/velocidad o se elimina; validar todas las entradas con modelos Pydantic y restricciones numéricas.

---

## 4. Rendimiento, arquitectura y mantenibilidad

### PERF-01 — Monolito `app.py` y bloqueo del event loop

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Evidencia | `app.py` (1 192 líneas); `app.py:783-794`, `1094-1123`, `1185-1188`, `677-683`, `864-976` |

**Descripción.** Rutas, scoring, estado global, manejo de archivos y lógica de negocio conviven en un único archivo. Varios `async def` ejecutan trabajo síncrono pesado: carga/exportación de modelos (`get_image_detector`, `create_stream`), escaneo de cámaras y consultas SQLite. El resto de endpoints de base de datos también son `async def` llamando a funciones bloqueantes.

**Impacto.** Una petición lenta congela el event loop y degrada a todos los clientes; el archivo es difícil de testear y revisar.

**Recomendación.** Separar en `routers/` (video, imagen, stream, historial, configuración, vistas), `services/` (análisis, riesgo), `config.py` y `storage/`; usar handlers `def` (threadpool) o `asyncio.to_thread`, y una cola/executor dedicada para inferencia.

### PERF-02 — Exportación OpenVINO y carga de `.pt` en caliente

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Resuelto — sin exportación en runtime (`auto_export=False`), nombres de clase desde `metadata.yaml` y precarga en lifespan |
| Evidencia | `src/detection/yolo_detector.py:69-79`; `src/detection/image_detector.py:27-37`; `src/detection/model_utils.py:26-35` |

**Descripción.** Si no existe `*_openvino_model/`, la exportación se ejecuta en la primera inferencia (bajo lock, minutos). `get_native_class_names_for_model` carga el `.pt` completo con `YOLO(pt_path)` solo para leer los nombres de clase, y se llama en `/record-detail` (cacheado con `lru_cache`, pero sin invalidación ni compartición entre procesos).

**Impacto.** Primera petición muy lenta, timeouts en clientes, memoria extra y trabajo repetido tras cada reinicio.

**Recomendación.** Pre-exportar OpenVINO en el build de Docker o en un script, calentar modelos en el `lifespan` y guardar nombres/clases del modelo junto al análisis (o leer `metadata.yaml` de OpenVINO) en lugar de cargar el `.pt`.

### PERF-03 — Historial combinado en Python

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Abierto |
| Evidencia | `app.py:917-976`; `src/storage/database.py:510-527` |

**Descripción.** `/combined-history` carga hasta 1 000 filas de cada tabla, las transforma y ordena en memoria; el filtrado por nombre/tipo se hace con list comprehensions. Además, `json.loads` en `get_all_images`/`get_image_by_id` no está protegido ante columnas corruptas.

**Recomendación.** `UNION ALL` con paginación y orden en SQL, filtros en la consulta, columnas normalizadas y parseo JSON defensivo.

### PERF-04 — `requirements.txt` inflado y duplicado

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Resuelto — `pyproject.toml` con dependencias runtime/dev/export separadas y `uv.lock` |
| Evidencia | `requirements.txt` (170+ líneas), `requirements-test.txt` |

**Descripción.** El archivo de producción incluye el stack completo de Jupyter (`notebook`, `jupyterlab`, `ipykernel`, `ipywidgets`, etc.), pandas/polars/matplotlib/seaborn/plotly/statsmodels, herramientas de desarrollo (`black`, `flake8`, `pytest`, `pytest-asyncio`) y ambos `opencv-python` y `opencv-python-headless`. `requirements-test.txt` repite dependencias ya presentes.

**Impacto.** Imagen y entorno más grandes, builds lentos, mayor superficie de vulnerabilidades y conflictos potenciales entre paquetes.

**Recomendación.** Separar `requirements.txt` (runtime mínimo), `requirements-dev.txt` y generar un lock reproducible con `uv` o `pip-tools`; eliminar una de las variantes de OpenCV y las dependencias no usadas. Verificar imports reales antes de recortar.

### PERF-05 — Docker y operación

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — CI alineado a Python 3.12 y modelos pre-exportados; pendiente healthcheck/rotación de logs/compose |
| Evidencia | `Dockerfile:1-31`; `docker-compose.yml`; `.github/workflows/test_and_build.yaml:10-14` |

**Descripción.**
- La imagen usa `python:3.12-slim` mientras CI usa Python 3.14.4.
- `HEALTHCHECK --interval=10m` retrasa la detección de fallos (se cambió para suprimir logs en lugar de filtrar logs de health).
- El compose monta `static`, `templates` y `src/storage` por bind (permisos dependientes del host) y no configura rotación de logs ni sistema de archivos de solo lectura.
- El estado (`TASKS`, streams, semáforos) vive en memoria: no se puede escalar a varios workers/instancias sin romper el polling y los semáforos.

**Recomendación.** Multi-stage build, pre-export de modelos, healthcheck razonable (30 s) filtrando los logs de `/health`, `logging` con rotación, límites de recursos y documentar explícitamente la restricción de un solo worker (o migrar a estado compartido).

### PERF-06 — Frontend duplicado y sin construcción

| Campo | Valor |
|-------|-------|
| Severidad | 🔵 Baja |
| Estado | Abierto |
| Evidencia | `templates/*.html` (9 archivos); `app.py:478-518`; `templates/app.html` |

**Descripción.** Las plantillas no usan Jinja2: se leen y se reemplaza `{{SITE_TITLE}}` manualmente. Cada página duplica el shell HTML/CSS, los scripts no se empaquetan/minifican y hay handlers inline. `templates/app.html` no tiene ruta asociada.

**Recomendación.** Usar `Jinja2Templates` con herencia y autoescape, cargar JS con `defer` y event listeners, un build de JS (o al menos minificación) y eliminar plantillas sin ruta.

---

## 5. CI/CD y tests

### CI-01 — Workflow CI/CD desalineado y permisivo

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | En progreso — Python 3.12, actions por SHA, Bandit, `docker build` en PR y concurrencia; pendientes cobertura, ruff y auditoría de dependencias/secretos |
| Evidencia | `.github/workflows/test_and_build.yaml:1-67` |

**Descripción.**
- CI usa Python **3.14.4**; Docker usa **3.12-slim** (los tests no validan la versión de producción).
- `permissions` global incluye `packages: write` también para el job `test` (mínimo privilegio incumplido).
- Actions fijadas por tag (`actions/checkout@v4`, `actions/setup-python@v5`, `docker/build-push-action@v5`), no por SHA.
- Sin caché de `pip`; `flake8` solo comprueba `E9,F63,F7,F82`; sin cobertura ni umbral; sin lint de formato (`ruff`); sin escaneo de dependencias/secretos; sin `docker build` en PR; sin `concurrency`; tag GHCR siempre `latest` sin versión/SHA.
- El build/push solo corre en `main`; la rama actual es `feature/alejandro`.

**Recomendación.** Alinear Python con Docker; permisos por job (`contents: read` y `packages: write` solo en build); fijar actions por SHA; caché de pip; `ruff` + flake8 ampliado; `pytest --cov` con umbral; `pip-audit`/`bandit`/`gitleaks`; job de `docker build` (sin push) en PR; `concurrency` para cancelar ejecuciones antiguas; tags con `sha` y versión; Dependabot/Renovate.

### CI-02 — Huecos y aislamiento de tests

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — nuevas pruebas de auth, configuración, worker, readiness, cámaras y seguridad de subidas; quedan huecos de frontend/XSS/riesgo |
| Evidencia | `tests/` (4 archivos, ~48 tests); `tests/conftest.py`; `tests/test_detection.py`; `tests/test_image.py`; `docs/es/TESTING.md` |

**Descripción.**
- Existen tests de base de datos, detección, imagen y live stream, pero faltan: rutas de video/tasks/history/combined-history/record-detail, matriz de validación de subidas por formato, scoring de riesgo, validación de `models/model_config.json` (niveles permitidos), migraciones de DB, escape XSS, concurrencia/semáforos y frontend.
- `test_image.py` importa `app` (que ejecuta `init_database()` al importar el paquete de base de datos) y no siempre aísla la DB real; `test_detection.py` carga modelos reales (`yolo11n.pt`/export OpenVINO), por lo que depende de red/tiempo; el fixture `test_video` escribe en el CWD.
- `docs/es/TESTING.md` y `docs/en/TESTING.md` no listan `test_live_stream.py` y muestran un mock con `analyze_frame`, método inexistente.

**Recomendación.** Fixture `app` con DB temporal (o variable de entorno `DB_PATH`) y `init_database()` movido al lifespan; mockear `YOLO` en tests unitarios y marcar los de modelo real como integración; tests de contrato por endpoint, parametrizados por formato, y test de esquema de `model_config.json`; actualizar la guía de testing.

### CI-03 — Sin pre-commit, lock ni auditoría de dependencias

| Campo | Valor |
|-------|-------|
| Severidad | 🔵 Baja |
| Estado | En progreso — `pyproject.toml` y lock reproducible; pendiente `.pre-commit-config.yaml` y auditoría periódica |
| Evidencia | Raíz del repo (sin `.pre-commit-config.yaml`, sin `pyproject.toml`, sin lock de Python) |

**Recomendación.** Añadir `pyproject.toml` (ruff, pytest, cobertura), `.pre-commit-config.yaml` (ruff, fin de línea, detección de secretos), lock reproducible y auditoría periódica de dependencias.

---

## 6. Documentación y limpieza

### DOC-01 — Documentación desactualizada o inexacta

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — TAREAS, auditoría, API y configuración actualizadas; quedan correcciones de docs y código muerto |
| Evidencia | `docs/es/DESARROLLADOR.md:26`, `50`; `docs/en/DEVELOPER.md:26`, `50`; `docs/es/TESTING.md`; `docs/en/TESTING.md`; `DEPLOYMENT.md:266`; `app.py:183` vs `package.json` |

**Descripción.**
- Se describe `templates/` como “8 archivos Jinja2”, pero no se usa Jinja2 (lectura manual y reemplazo de `{{SITE_TITLE}}`).
- Se presenta `yolo_detectr.py` como detector principal; el real es `yolo_detector.py` (`yolo_detectr.py` está duplicado y no referenciado).
- Los conteos de tests están desactualizados (falta `test_live_stream.py` con 34 tests) y la guía de testing usa `analyze_frame`, que no existe.
- `DEPLOYMENT.md` contiene una IP real; versiones divergentes (`4.0.0` en la app vs `1.0.0` en `package.json`).

**Recomendación.** Corregir estos puntos y enlazar esta sección de auditorías desde los índices de documentación. Documentar el formato real de plantillas y el flujo de build de Tailwind.

### DOC-02 — Código muerto, duplicado y artefactos pesados

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Abierto |
| Evidencia | `src/detection/yolo_detectr.py`, `src/detection/yolo_detector-old.py`, `src/storage/database-old.py`, `requirements-old.txt`, `src/detection/visualization.py`, `class.py`, `templates/app.html`, `build new interface/`, `models/*.pt` y `*_openvino_model/` versionados |

**Descripción.**
- `yolo_detectr.py` (559 líneas) no se importa en ningún sitio; `visualization.py` tampoco; `class.py` es un script suelto que carga `best.pt`; `yolo_detector-old.py` y `database-old.py` son versiones antiguas.
- `models/` está versionado en git (~201 MB incluyendo OpenVINO) sin Git LFS ni checksum; el repositorio local pesa ~209 MB en objetos sueltos y ~31 MB empaquetados.
- Hay directorios/archivos locales pesados fuera de git (ver Anexo B) y un worktree obsoleto en `.claude/` (`OPS-01`).

**Recomendación.** Eliminar código y plantillas sin uso tras confirmar referencias (`grep`/tests); mover modelos a Git LFS o a un script de descarga con verificación SHA-256; limpiar artefactos locales y worktrees.

### DOC-03 — Faltan guías de agente y seguridad

| Campo | Valor |
|-------|-------|
| Severidad | 🔵 Baja |
| Estado | Abierto |
| Evidencia | Raíz del repo (sin `AGENTS.md` propio, sin `SECURITY.md`, sin ADRs) |

**Recomendación.** Añadir un `AGENTS.md` breve en la raíz (comandos, arquitectura, convenciones, trampas conocidas), un `SECURITY.md` con política de reporte y ADRs para decisiones relevantes (por ejemplo, estado en memoria, SQLite, modelo de riesgo).

---

## 7. Entorno OpenCode

### SEC-01 (referencia) — Secreto en `opencode.json`

Ver [`SEC-01`](#sec-01--pat-de-github-hardcodeado-en-opencodejson). El archivo está en `.gitignore` y no está en el historial de git, pero el token debe revocarse y rotarse igualmente.

### OPEN-01 — Configuración OpenCode en esquema V1, sin controles y no compartida

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | En progreso — token fuera de `opencode.json` (placeholder `{env:GITHUB_MCP_TOKEN}`); pendiente esquema V2 compartido sin secretos |
| Evidencia | `opencode.json:1-14`; `.gitignore:24`; `.opencode/` sin trackear (`plans/mobile-fix.md`, `plans/responsive-fix.md`) |

**Descripción.**
- Usa la forma V1 `mcp.<nombre>` en lugar de la forma V2 `mcp.servers.<nombre>`; `"enabled": true` no es un campo V2 (se usa `disabled`).
- No define `permissions`, `instructions`, `agents`, `commands`, `skills`, `watcher.ignore`, `formatter` ni `references`.
- `opencode.json` está ignorado por git, por lo que la configuración del proyecto no se comparte con el equipo; `.opencode/` está sin versionar y contiene planes antiguos.
- El MCP de GitHub usa `oauth: false` + header Bearer con token fijo.

**Recomendación.**
- Revocar el token y usar OAuth (sin headers) o `{env:GITHUB_MCP_TOKEN}` en `mcp.servers.github`.
- Crear `.opencode/opencode.jsonc` versionable (sin secretos) con `instructions`, `permissions` (shell allowlist, denegar `*.env`/`email_config.json`/DB, `external_directory: ask`), `agents` de revisión y auditoría, `commands` (`/test`, `/audit`), `watcher.ignore` para media/modelos/venv y `references` a `docs/es` y `docs/en`. Ver el [Anexo C](#anexo-c--propuesta-de-opencodeopencodejsonc).
- Limpiar `.opencode/plans/` o moverlo a `docs/` si se quiere conservar.

### OPS-01 — Worktree obsoleto en `.claude`

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Abierto |
| Evidencia | `.claude/worktrees/project-structure-analysis-e2a222` (~204 MB); `.git/info/exclude:7`; rama `ai/project-structure-analysis-e2a222` → `main` (`269d00e`) |

**Descripción.** El worktree fue creado por una sesión de Claude Code para una tarea de análisis de estructura; la rama apunta a `main`, que revirtió el PR #20 y difiere de `feature/alejandro` (`f317fee`). La sesión (título “Análisis de estructura del proyecto”, 12 oct 2026) generó un artifact online descriptivo, no una auditoría, y quedó una pregunta sin responder sobre `build new interface/`. El worktree solo está ignorado por `.git/info/exclude`, no por `.gitignore`. El único `stash` existente es un cambio de una línea en `README.md`.

**Recomendación.**
- Si no hay cambios sin guardar: `git worktree remove .claude/worktrees/project-structure-analysis-e2a222`, borrar la rama local si ya no se usa y ejecutar `git worktree prune`.
- Añadir `.claude/worktrees/` a `.gitignore` si se van a seguir creando worktrees dentro del repo.
- No usar ese worktree como fuente de verdad del código actual.

---

## 8. Plan de remediación

| Fase | Objetivo | Hallazgos | Verificación |
|------|----------|-----------|--------------|
| **Fase 0 — Inmediata** | Rotar el PAT y quitar secretos; mitigar exposición pública | `SEC-01`, `SEC-02`, `SEC-03`, `OPEN-01` | Token revocado; `opencode mcp list` sin token en archivo; endpoints admin protegidos o deshabilitados; 401/403 en tests |
| **Fase 1 — Estabilización** | Corregir seguridad funcional, correctitud y scoring | `SEC-04`, `SEC-05`, `SEC-06`, `SEC-07`, `SEC-08`, `SEC-09`, `SEC-10`, `BUG-01`–`BUG-12` | Tests nuevos de validación de subidas, XSS, riesgo, semáforos y caché; `pytest` verde |
| **Fase 2 — Arquitectura y limpieza** | Separar `app.py`, sacar trabajo pesado del event loop, limpiar repo y docs | `PERF-01`, `PERF-02`, `DOC-01`, `DOC-02`, `DOC-03`, `OPS-01` | `app.py` reducido a arranque/routers; `ruff`/`flake8`; worktree eliminado; docs corregidas |
| **Fase 3 — Optimización y CI/CD** | Dependencias, Docker, frontend, workflow y cobertura | `PERF-03`, `PERF-04`, `PERF-05`, `PERF-06`, `CI-01`, `CI-02`, `CI-03` | `docker build` en PR; cobertura con umbral; `ruff`+`pytest`+auditoría; imagen más ligera y `.dockerignore` verificado |
| **Fase 4 — Backlog** | Nuevas capacidades sobre base saneada | — | Autenticación real con roles, cola de trabajos/estado compartido para multi-worker, WebSocket/SSE de progreso, almacenamiento S3/MinIO con retención, métricas Prometheus y alertas webhook |

### Notas de secuenciación

- No ejecutar la Fase 1 completa antes de la Fase 0: el token y la falta de auth son explotables hoy.
- `BUG-01`, `BUG-02`, `BUG-03` y `BUG-07` son cambios pequeños y de alto impacto; pueden ir en el primer PR de la Fase 1 junto con los tests que los demuestren.
- Los cambios de esquema de DB (`BUG-09`) deben ir acompañados de test de migración sobre una copia de `anomaly_history.db`.

### Comandos de verificación

```powershell
# Tests
.\venv\Scripts\python.exe -m pytest tests/ -q
.\venv\Scripts\python.exe -m pytest tests/ --cov=app --cov=src --cov-report=term-missing

# Lint (línea base actual)
.\venv\Scripts\python.exe -m flake8 app.py src tests --select=E9,F63,F7,F82

# Frontend
npm run build

# Docker (cuando se añada a CI)
docker build -t iris-local .
```

---

## Anexo A — Revisión de `.claude` y de sesiones previas

| Elemento | Resultado |
|----------|-----------|
| `.claude/worktrees/project-structure-analysis-e2a222` | Worktree de Claude Code (~204 MB), rama `ai/project-structure-analysis-e2a222` → `main` (`269d00e`), sin relación con la rama actual `feature/alejandro` (`f317fee`) |
| `.git/info/exclude:7` | Ignora `.claude/worktrees/` solo en este clon; no está en `.gitignore` |
| Sesión `~/.claude/projects/.../3fed964c-...jsonl` | Título “Análisis de estructura del proyecto” (12 oct 2026). Generó el artifact online “Iris System Detector IA - Estructura del proyecto” (no guardado en el repo). Documento descriptivo, sin hallazgos de auditoría |
| Pregunta pendiente de la sesión | Si `build new interface/` es un prototipo obsoleto (lo es: no tiene ruta ni referencias en el backend) |
| `stash@{0}` | Cambio de una línea en `README.md`; no es una auditoría |
| Otras auditorías en el repo | Ninguna; esta es la primera (`AUD-2026-12-24-01`) |

## Anexo B — Inventario de limpieza (estado local al auditar)

| Ruta | Tamaño aproximado | Observación |
|------|-------------------|-------------|
| `venv/` | ~2 000 MB | Entorno local, ignorado por git; no debe entrar en Docker |
| `.claude/` | ~204 MB | Worktree obsoleto (`OPS-01`) |
| `models/` | ~201 MB | Versionado en git (`.pt` + OpenVINO); considerar LFS/descarga con checksum |
| `static/videos/` | ~96 MB | Media generada; ignorada por git pero no por `.dockerignore` |
| `static/images/` | ~83 MB | Media generada; ignorada por git pero no por `.dockerignore` |
| `src/storage/anomaly_history.db` | ~456 KB | Historial local; no debe entrar en la imagen |
| `build new interface/` | ~0,2 MB | Prototipo sin uso |
| `git count-objects` | ~209 MB sueltos / ~31 MB empaquetados | Modelos y binarios en el historial |

Código/archivos sin uso detectados: `src/detection/yolo_detectr.py`, `src/detection/yolo_detector-old.py`, `src/storage/database-old.py`, `requirements-old.txt`, `src/detection/visualization.py`, `class.py`, `templates/app.html`, `build new interface/`.

## Anexo C — Propuesta de `.opencode/opencode.jsonc` (V2, sin secretos)

```jsonc
{
  "$schema": "https://opencode.ai/config.json",

  "instructions": [
    "CONTRIBUTING.md",
    "docs/es/DESARROLLADOR.md",
    "docs/es/CONFIGURACION.md",
    "docs/es/TESTING.md"
  ],

  "permissions": [
    { "action": "read", "resource": "*", "effect": "allow" },
    { "action": "read", "resource": "*.env", "effect": "ask" },
    { "action": "read", "resource": "email_config.json", "effect": "deny" },
    { "action": "read", "resource": "src/storage/*.db*", "effect": "deny" },
    { "action": "edit", "resource": "*", "effect": "allow" },
    { "action": "external_directory", "resource": "*", "effect": "ask" },
    { "action": "webfetch", "resource": "*", "effect": "allow" },

    { "action": "shell", "resource": "*", "effect": "ask" },
    { "action": "shell", "resource": "git status *", "effect": "allow" },
    { "action": "shell", "resource": "git diff *", "effect": "allow" },
    { "action": "shell", "resource": "git log *", "effect": "allow" },
    { "action": "shell", "resource": ".\\venv\\Scripts\\python.exe -m pytest *", "effect": "allow" },
    { "action": "shell", "resource": ".\\venv\\Scripts\\python.exe -m flake8 *", "effect": "allow" },
    { "action": "shell", "resource": "npm run build", "effect": "allow" },
    { "action": "shell", "resource": "git push *", "effect": "deny" },
    { "action": "shell", "resource": "docker push *", "effect": "deny" },
    { "action": "shell", "resource": "rm *", "effect": "deny" },
    { "action": "shell", "resource": "Remove-Item *", "effect": "deny" }
  ],

  "mcp": {
    "servers": {
      "github": {
        "type": "remote",
        "url": "https://api.githubcopilot.com/mcp/"
      },
      "context7": {
        "type": "remote",
        "url": "https://mcp.context7.com/mcp"
      }
    }
  },

  "agents": {
    "reviewer": {
      "description": "Revisa cambios sin editarlos: correctitud, seguridad y tests faltantes",
      "mode": "subagent",
      "system": "Revisa el diff actual. Prioriza bugs de seguridad (auth, XSS, uploads, SSRF), correctitud de riesgo y tests. No edites archivos.",
      "permissions": [
        { "action": "edit", "resource": "*", "effect": "deny" },
        { "action": "shell", "resource": "git *", "effect": "allow" }
      ]
    },
    "security-auditor": {
      "description": "Audita endpoints, uploads, secretos y configuración de OpenCode",
      "mode": "subagent",
      "system": "Busca secretos, endpoints sin auth, validación de archivos, XSS y problemas de despliegue. Entrega hallazgos con archivo:línea y severidad.",
      "permissions": [
        { "action": "edit", "resource": "*", "effect": "deny" }
      ]
    }
  },

  "commands": {
    "test": {
      "description": "Ejecuta la suite de tests y resume fallos",
      "template": "Ejecuta .\\venv\\Scripts\\python.exe -m pytest tests/ -q y resume los fallos con archivo:línea. No corrijas nada sin preguntar."
    },
    "audit": {
      "description": "Auditoría rápida de seguridad del proyecto",
      "template": "Revisa app.py, src/ y static/js en busca de secretos, endpoints sin auth, XSS, validación de uploads y problemas de concurrencia. Devuelve tabla priorizada."
    }
  },

  "formatter": true,
  "watcher": {
    "ignore": [
      "static/videos/**", "static/images/**", "models/**",
      "venv/**", "node_modules/**", "**/__pycache__/**",
      ".claude/**", ".opencode/node_modules/**", "*.db*"
    ]
  },
  "references": {
    "docs-es": { "path": "docs/es", "description": "Documentación del proyecto en español" },
    "docs-en": { "path": "docs/en", "description": "Project documentation in English" }
  }
}
```

Notas:
- El MCP `github` usa OAuth por defecto; si se requiere PAT, usar `"headers": { "Authorization": "Bearer {env:GITHUB_MCP_TOKEN}" }` con `"oauth": false` y la variable en el entorno, nunca el valor literal.
- Los patrones `shell` deben ajustarse a cómo se invoque Python en cada máquina (por ejemplo `uv run pytest *`).
- `context7` es opcional; si no se usa, eliminarlo para reducir contexto.

## Anexo D — Referencias

- [Índice de auditorías](README.md)
- [Plantilla de auditoría](plantilla.md)
- [Desarrollador](../DESARROLLADOR.md)
- [Configuración](../CONFIGURACION.md)
- [Testing](../TESTING.md)
- [Mantenimiento](../MANTENIMIENTO.md)
- [English version](../../en/audits/2026-12-24-general-audit.md)

## Seguimiento de remediación (2026-12-25)

Revisión posterior sobre la rama `feature/alejandro` (cambios locales de Fase 0 de escritorio). La evidencia histórica de arriba no se reescribe.

| Fecha | Alcance | Resultado |
|---|---|---|
| 2026-12-25 | Fase 0 escritorio + `SEC-01`/`SEC-02` | 8 resueltos (`SEC-02`, `SEC-06`, `SEC-07`, `BUG-06`, `BUG-07`, `BUG-08`, `PERF-02`, `PERF-04`), 13 en progreso y 15 abiertos |

Notas:
- `SEC-01`: `opencode.json` ya no contiene el PAT (usa `{env:GITHUB_MCP_TOKEN}`). **Acción manual obligatoria:** revocar/rotar el token expuesto en GitHub y exportar `GITHUB_MCP_TOKEN` en el entorno.
- `SEC-02`: `src/auth.py` añade `IRIS_API_KEY`/`IRIS_ADMIN_KEY` (cabeceras `X-API-Key`, `Authorization: Bearer` o HTTP Basic), roles operador/admin y tests 401/403. En producción debe definirse al menos una clave; sin claves la API queda abierta (compatibilidad local/Docker).
- Fase 0 implementada y verificada localmente: `TASK-002` (config `IRIS_*`, rutas desacopladas, borrado seguro), `TASK-003` (`iris_worker.py`, `/internal/shutdown`, watchdog de stdin), `TASK-004` (readiness en `/health`, precarga de modelo, sin exportación en runtime) y `TASK-006` (cámaras multiplataforma). `TASK-005` incluye build Windows + smoke local y job CI Linux; queda pendiente la VM limpia y la ejecución del job en CI.

## Registro de versiones

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 1.0 | 2026-12-24 | Versión inicial de la auditoría (`AUD-2026-12-24-01`) |
| 1.1 | 2026-12-25 | Estados actualizados y seguimiento de remediación de Fase 0 |
