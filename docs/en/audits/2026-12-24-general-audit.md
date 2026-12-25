# General audit — Iris System Detector IA

| Field | Value |
|-------|-------|
| ID | AUD-2026-12-24-01 |
| Date | 2026-12-24 |
| Audited commit | `f317fee` (branch `feature/alejandro`) |
| Scope | `app.py`, `src/`, `static/js/`, `templates/`, `tests/`, `.github/`, `Dockerfile`, `docker-compose.yml`, `requirements*.txt`, documentation, `opencode.json` and `.claude/` |
| Method | Static review of code and configuration; inspection of git (branches, worktrees, stash) and of the Claude session associated with the project |
| Limitations | No dynamic execution, no real model/GPU inference tests and no penetration testing. Tests were not executed to avoid mutating the database or local caches |
| Status | **Remediation in progress** - 36 findings (2 critical, 12 high, 17 medium and 5 low): 8 resolved, 13 in progress and 15 open |

---

## 1. Executive summary

The project has a solid functional base (FastAPI + YOLO/OpenVINO + SQLite + vanilla frontend with Tailwind), but the audit found an **active plaintext secret**, an **API surface without authentication intended to be exposed to the internet**, stored XSS in the history page and several correctness bugs that cause request parameters to be ignored or advertised file formats to be rejected.

### Top 10 priorities

| # | ID | Finding | Severity |
|---|----|---------|----------|
| 1 | `SEC-01` | GitHub PAT in plaintext in `opencode.json:10` (value redacted in this audit) | 🔴 Critical |
| 2 | `SEC-02` | API without authentication or authorization, deployed behind Nginx + HTTPS | 🔴 Critical |
| 3 | `SEC-03` | `/configure-email` receives the SMTP password via query params and stores it in plaintext | 🟠 High |
| 4 | `SEC-04` | Stored XSS in `static/js/logs.js:120` + CSP with `unsafe-inline` | 🟠 High |
| 5 | `SEC-05` | `/live/start` accepts any `source` (SSRF/network probing) and `/live/cameras` blocks the event loop | 🟠 High |
| 6 | `SEC-06` | Upload validation is broken (rejects `.avi`, `.mov`, `.mkv`, `.webp`) and reads the whole file into RAM (up to 300 MB) | 🟠 High |
| 7 | `BUG-01` | Thresholds (`confidence`, `crowd_threshold`) are ignored after the first load due to the singleton cache | 🟠 High |
| 8 | `BUG-02` | YOLO detector shared across threads with persistent tracker and `device` ignored for video | 🟠 High |
| 9 | `BUG-03` | Semaphore leak in `/live/start` on invalid models; `stream_id` hardcoded to `"main"` in the summary | 🟠 High |
| 10 | `BUG-05` | Risk calculation duplicated and inconsistent across video, image and stream | 🟠 High |

### Findings breakdown

| Severity | Count | IDs |
|----------|-------|-----|
| 🔴 Critical | 2 | `SEC-01`, `SEC-02` |
| 🟠 High | 12 | `SEC-03`–`SEC-07`, `BUG-01`–`BUG-05`, `PERF-01`, `CI-01` |
| 🟡 Medium | 17 | `SEC-08`, `SEC-09`, `BUG-06`–`BUG-11`, `PERF-02`–`PERF-05`, `CI-02`, `DOC-01`, `DOC-02`, `OPEN-01`, `OPS-01` |
| 🔵 Low | 5 | `SEC-10`, `BUG-12`, `PERF-06`, `CI-03`, `DOC-03` |

---

## 2. Security

### SEC-01 — GitHub PAT hardcoded in `opencode.json`

| Field | Value |
|-------|-------|
| Severity | 🔴 Critical |
| Status | In progress — token removed from `opencode.json` (uses `GITHUB_MCP_TOKEN` env var); PAT still must be revoked/rotated on GitHub |
| Evidence | `opencode.json:10` (token `github_pat_...`, **redacted**) |

**Description.** The GitHub MCP configuration includes a Personal Access Token in plaintext in the `Authorization` header. The file is listed in `.gitignore` (line 24) and is not in git history, but the secret sits in plaintext on disk and is readable by any process, tool or session that reads the file.

**Impact.** Credential leak with access to the GitHub account/resources if the file is shared, synced, screen-shared or read by a tool.

**Recommendation.**
1. **Revoke and rotate** the token on GitHub immediately.
2. Do not store secrets in `opencode.json`: use OAuth for the remote MCP or `{env:GITHUB_MCP_TOKEN}` with the variable defined outside the repository.
3. Check whether the token appeared in logs, terminal history or screenshots.

### SEC-02 — API without authentication or authorization

| Field | Value |
|-------|-------|
| Severity | 🔴 Critical (when publicly exposed) |
| Status | Resolved — API authentication (operator/admin) and 401/403 tests (`src/auth.py`) |
| Evidence | Every route in `app.py` (e.g. `app.py:560-590`, `694-706`, `879-910`, `1063-1085`, `1094-1188`); `DEPLOYMENT.md` (Nginx + Let's Encrypt) |

**Description.** There is no authentication mechanism in the application: history, statistics, logs, deletion of records and files, email configuration, stream start/stop and camera scanning are reachable by anyone who can reach the server.

**Impact.** On a public VPS: download of history and logs, deletion of evidence, arbitrary SMTP configuration, CPU/RAM exhaustion through mass analyses, internal network probing via streams, and chaining with `SEC-03`/`SEC-04`.

**Recommendation.**
- Add authentication in the application (API key/OIDC/JWT via a FastAPI dependency) or, as an immediate mitigation, at the edge (Nginx `auth_basic` or OAuth2 Proxy).
- Restrict admin endpoints by role (`/configure-email`, `/live/*`, deletions) and apply rate limiting.
- Add tests asserting 401/403 on all protected routes.

### SEC-03 — `/configure-email`: SMTP password via query params and stored in plaintext

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | In progress — protected by admin auth; JSON body and no plaintext password persistence still pending |
| Evidence | `app.py:1063-1078`; `src/alerts/email_alerts.py:52-58` |

**Description.** The endpoint receives `sender_password` as a query parameter, so it leaks into URLs, logs and browser history. `_save_config` then copies the full configuration (including the password) into `email_config.json`, despite the comment claiming otherwise. The endpoint does not require authentication and can be invoked with a simple cross-site POST (CSRF).

**Impact.** Theft of SMTP credentials, pointing the server to an attacker-controlled SMTP server, spoofed spam and unauthorized persistence.

**Recommendation.**
- Disable the endpoint or protect it with an admin role and a CSRF token.
- Accept configuration in a Pydantic-validated JSON body, never query params.
- Do not persist the password: use environment variables or a secret manager; if it must be stored, encrypt it and never return it in responses or logs.
- Add timeouts and validate the allowed SMTP server.

### SEC-04 — Stored XSS in the history page and permissive CSP

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `static/js/logs.js:120` (`${v.filename}` in `innerHTML`); `app.py:951` (stream `filename` = `source`); `app.py:1102` (`source` from JSON); `app.py:199` (CSP with `script-src 'self' 'unsafe-inline'`) |

**Description.** The history table is built with `innerHTML` interpolating `v.filename` without escaping. For videos the name comes from the uploaded file; for streams it comes from `source`, an arbitrary field in the `/live/start` JSON body that is saved when the stream is stopped.

**Impact.** Arbitrary JavaScript execution in the browser of any operator who opens `/logs` (session/data theft, actions performed on their behalf). The current CSP allows `unsafe-inline`, so inline handlers such as `onerror` execute.

**Recommendation.**
- Escape every dynamic value or build nodes with `textContent`/`createElement`; apply the same review to `images.js`, `stream.js`, `terminal_logs.js` and template literals.
- Replace inline `onclick=` with `addEventListener` and harden CSP with nonces/hashes (no `unsafe-inline`).
- Add an E2E test with a malicious `filename`.

### SEC-05 — SSRF and network probing in streaming endpoints

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | In progress — `/live/*` protected by admin auth and `/live/cameras` off the event loop with timeout; `source` allowlist pending |
| Evidence | `app.py:1094-1123` (arbitrary `source`), `app.py:1185-1188`; `src/detection/live_stream.py:80-96`, `302-324` |

**Description.** `/live/start` accepts any `source` value (index, RTSP/HTTP URL or path) and hands it to `cv2.VideoCapture`. Without authentication, an attacker can make the server attempt connections to internal hosts/resources. `/live/cameras` synchronously scans 10 devices with `cv2.CAP_V4L2` (Linux only), blocking the event loop.

**Impact.** SSRF limited to video protocols, internal network reconnaissance, resource exhaustion and server stalls.

**Recommendation.**
- Only allow administrator-configured cameras (a `source` allowlist), not arbitrary client URLs.
- Protect `/live/*` with operator auth and limit concurrency/duration.
- Run scanning in a thread pool with a cross-platform backend (`cv2.CAP_ANY` or per-OS backend) and timeout, or remove it from the public API.

### SEC-06 — Broken upload validation and full in-memory reads

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Resolved — RIFF/WebP/AVI/MOV/MKV/WebM signatures and chunked uploads with limits (tests) |
| Evidence | `app.py:112-165`, `612-640`, `735-763` |

**Description.**
- `detect_mime_by_magic` maps the `RIFF` signature to `video/avi`, so `.webp` (expects `image/webp`) and `.avi` (expects `video/x-msvideo`) are rejected.
- Any `ftyp` is returned as `video/mp4`, so `.mov` (expects `video/quicktime`) is rejected; `.mkv` (EBML `video/webm` signature) does not match `video/x-matroska`; `.webm` is not even in `ALLOWED_VIDEO_EXTENSIONS`.
- If the signature is `unknown`, validation passes and relies on OpenCV/PIL.
- Requiring `content_type` to start with `video/` or `image/` rejects `application/octet-stream`, common in mobile browsers (already documented in `.opencode/plans/mobile-fix.md`).
- `await file.read()` loads up to `MAX_FILE_SIZE` (300 MB) into RAM, for images too.

**Impact.** Advertised formats do not work in the UI/docs; false rejections on mobile; memory spikes and possible DoS under concurrent requests.

**Recommendation.**
- Fix the signature table: check WebP before RIFF (`RIFF....WEBP`), distinguish `ftyp` brands (MP4/MOV), EBML (WebM/MKV) and `video/x-msvideo` for AVI.
- Stream uploads to disk in chunks with an incremental limit; use a specific image limit (e.g. 20 MB), `Image.MAX_IMAGE_PIXELS` and dimension validation before `imread`.
- Validate `model_name` before creating the temp file and always clean up in `finally` (see `BUG-06`).

### SEC-07 — Incomplete `.dockerignore` lets data and media into the image

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Resolved — `.dockerignore` excludes media, DB, secrets and local artifacts |
| Evidence | `.dockerignore:1-37`; `Dockerfile:18` (`COPY . .`) |

**Description.** `.dockerignore` does not exclude `static/videos/*.mp4` (~96 MB), `static/images/*` (~83 MB), `src/storage/anomaly_history.db` (~456 KB of history), `email_config.json` (if present), `__pycache__/`, `.claude/`, `.opencode/`, `.pytest_cache/`, `build new interface/` or `diagramas/`. `COPY . .` bakes them into the build context and image.

**Impact.** Unnecessarily large image, possible leak of analysis history and SMTP credentials present on the host, slow builds.

**Recommendation.** Exclude all generated media, databases, local configuration, caches, worktrees and agent artifacts in `.dockerignore`; verify with a clean context build (`docker build --no-cache`).

### SEC-08 — SMTP alerts without timeout, unescaped HTML and global config

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Open |
| Evidence | `src/alerts/email_alerts.py:56-65`, `127-166`, `177-180`; `app.py:393-408` |

**Description.** SMTP sending has no `timeout` and runs inside the video task while holding the semaphore. The email HTML interpolates `video_filename`, types and details without escaping. The link points to `http://localhost:8000`. `EMAIL_CONFIG` is loaded at module import and is not refreshed in other workers.

**Impact.** A slow or down SMTP server ties up workers and analysis slots; HTML injection in the email; unusable links in production; inconsistent configuration across workers.

**Recommendation.** Add a `timeout`, move sending to an executor/queue, escape HTML (Jinja2 template with autoescape), make the base URL configurable and read credentials from environment/secrets.

### SEC-09 — HTTP hardening and insufficient logging

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — auth protects logs/history and `LOG_LEVEL` is honored; strict CSP and correlation ID validation pending |
| Evidence | `app.py:192-228`, `63`, `74`, `222-227` |

**Description.**
- CSP allows `'unsafe-inline'` in `script-src` and `style-src`; `X-XSS-Protection` is obsolete and `HSTS` is sent over HTTP too.
- The client-provided `X-Correlation-ID` is accepted without validation and logged verbatim (log injection risk).
- Access logs are formatted by `JSONFormatter` and additionally serialized with `json.dumps`, resulting in double-encoded JSON.
- `LOG_LEVEL` from `.env` is ignored (`basicConfig(level=INFO)`).
- `/api/logs` and history expose information without authentication.

**Recommendation.** Strict CSP with nonces/hashes, remove obsolete headers, validate the correlation ID (UUID/alphanumeric), single JSON serialization layer, honor `LOG_LEVEL`, protect logs/history with auth.

### SEC-10 — Real IP and domain in documentation

| Field | Value |
|-------|-------|
| Severity | 🔵 Low |
| Status | Open |
| Evidence | `DEPLOYMENT.md:266` (public VPS IP); recent commits mentioning the DuckDNS domain |

**Description.** The deployment guide includes a real IP and concrete domains appear in commit messages.

**Recommendation.** Replace them with placeholders (`<YOUR_VPS_IP>`, `<YOUR_DOMAIN>`) and decide whether to keep the history.

---

## 3. Correctness

### BUG-01 — Thresholds ignored by the singleton detector cache

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `src/detection/yolo_detector.py:519-539`; `src/detection/image_detector.py:266-282`; `app.py:331-338`, `783-788` |

**Description.** `get_yolo_detector` returns the existing instance when `model_path` matches, without updating `confidence_threshold`, `crowd_threshold` or `loiter_threshold`. For images, `get_image_detector` does the same with `crowd_threshold` (confidence is passed per request to `process_image`). Switching between models also reloads/exports the model every time.

**Impact.** Changing confidence or crowd threshold in the UI has no effect except on the first request or when switching models; inconsistent results and expensive reprocessing.

**Recommendation.** LRU cache keyed by `(model_path, device)` with a lock; apply thresholds per request/job (reconfigure or recreate under lock) and do not export OpenVINO inside the request.

### BUG-02 — Detector shared across threads, persistent tracker and ignored `device`

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `app.py:281-283`; `src/detection/yolo_detector.py:90-101` (`track(...)`, `persist=True`); `src/detection/live_stream.py:99-105` |

**Description.** Semaphores allow 2 videos, 1 image and 2 streams concurrently, but all of them share the same `YOLO` object and its state (`person_tracks`, `frame_count`, ByteTrack tracker with `persist=True`). There is no lock around inference. `model.track()` does not receive `device`, so `DEVICE=cuda` is not applied to video; `live_stream` also forces `model_size="s"` and does not pass `device`.

**Impact.** Inference race conditions, tracking IDs bleeding across videos/streams, non-reproducible results and unused GPU.

**Recommendation.** Serialize model access or use one instance per slot/job; use stateless `predict` for video and images; reserve `track` for live with a tracker per stream; pass `device`/`model_size` from configuration.

### BUG-03 — Stream semaphore leak and hardcoded `stream_id`

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `app.py:1098-1123`; `src/detection/live_stream.py:204-235` |

**Description.** `/live/start` acquires `_stream_semaphore` before validating `model_name`; if validation raises 400 (or `create_stream` fails), the slot is never released. Restarting the same `stream_id` acquires another slot even though `create_stream` stops the previous one. `get_summary()` always returns `"stream_id": "main"`, losing the real ID in history.

**Impact.** After two validation errors the stream service stops accepting streams (permanent 503) until restart; stream history is saved with the wrong ID.

**Recommendation.** Validate before acquiring; release in `finally`; track slots per `stream_id`; store the real ID in the summary (and in `live_stream`).

### BUG-04 — Concurrent MJPEG feed over a single capture

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `app.py:1161-1171`; `src/detection/live_stream.py:124-202` |

**Description.** Every client of `/live/feed/{stream_id}` runs its own `generate_frames()`, which calls `get_frame()` on the same `cv2.VideoCapture` and detector. There is no lock or single capture thread.

**Impact.** Concurrent reads from the capture, corrupted/interleaved frames, duplicated inference per viewer and multiplied CPU usage.

**Recommendation.** One capture thread per stream that reads and infers once and publishes the latest JPEG; clients consume the latest frame (with backpressure and cleanup on disconnect).

### BUG-05 — Duplicated and inconsistent risk scoring

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `app.py:343-369` (video), `796-809` (image), `1135-1149` (stream) |

**Description.** The risk formula is copied in three places with different rules:
- Video: `anomaly_rate > 0.3` for medium.
- Stream: `> 0.25` and `> 0.5`; `alto` can be reached without a weapon.
- Image: if `is_anomaly`, assigns 70% even when the returned level is `medio` or `bajo`; no anomaly assigns 11%.

**Impact.** The same event yields different percentages/levels depending on the analysis type; hard to test and maintain.

**Recommendation.** Extract `src/detection/risk.py` with a pure `compute_risk(...)` function and table-driven tests; use it in all three flows. Document the scale (`normal`, `bajo`, `medio`, `alto`).

### BUG-06 — Temp file leak in `/analyze-yolo` with an invalid model

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Resolved — model validated before temp file and cleanup in `finally` (tests) |
| Evidence | `app.py:612-623`, `642-643` |

**Description.** The endpoint writes the temp file before validating `model_name`; if the model is not registered it raises 400 and does not delete the temp file.

**Impact.** Accumulation of files up to 300 MB in the temp directory (disk DoS).

**Recommendation.** Validate the model first and clean up the temp file in a `finally` covering the whole lifecycle.

### BUG-07 — Image history stores the temp name/path

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Resolved — `original_filename` persisted/returned for images |
| Evidence | `src/detection/image_detector.py:245`; `app.py:735-761`, `812` |

**Description.** `process_image` returns `input_path` (the temp file `tmpXXXX.ext`), which is persisted in the `images.input_path` column. The combined history then uses its `basename`, which no longer exists after the temp file is deleted.

**Impact.** History shows random names and invalid paths instead of the original filename.

**Recommendation.** Accept `original_filename` in `process_image`, store it in the DB and return it from the API.

### BUG-08 — Model paths relative to the working directory

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Resolved — model paths centralized in `src/config.py` and `model_registry.MODELS_DIR` |
| Evidence | `app.py:96` (absolute `MODELS_DIR`), `330`, `731`; `src/detection/live_stream.py:273` |

**Description.** Some paths use `os.path.join("models", name)` while others use `MODELS_DIR`. If the process starts from another directory, the former point to a nonexistent location (and may trigger exports in unexpected places).

**Recommendation.** Centralize all paths in `MODELS_DIR` and resolve them in a single configuration module.

### BUG-09 — Database: import-time init, ad-hoc migrations and per-frame writes

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — `init_database()` moved to lifespan and DB path configurable; versioned migrations and per-frame writes pending |
| Evidence | `src/storage/database.py:703`, `19-27`, `30-278`, `334-345`, `437-455` |

**Description.**
- `init_database()` runs on module import: importing `app` touches the real DB (also during tests).
- 17 migrations/backfills using `ALTER TABLE` wrapped in `try/except` and `print()` run on every startup; no schema version and no lock across workers.
- Connections lack `with`, `busy_timeout` and `synchronous=NORMAL`; no indexes on search keys.
- `save_video_analysis` inserts one row per frame into `anomaly_events` (108,000 rows for 1 h at 30 fps) one by one, with fixed `fps=30` and `frame_bboxes` never supplied.
- `delete_video` deletes files from disk inside the data layer; the route had already attempted it before.

**Impact.** Non-isolated tests, multi-worker races, slow startups, bloated DB and write locks.

**Recommendation.** Move `init_database()` into `lifespan`; use `PRAGMA user_version` (or Alembic) for versioned migrations without backfills on each start; `with get_connection()` + pragmas; indexes on `anomaly_events(video_id)`, `videos(upload_time)`, `images(created_at)`; `executemany`/single transaction and store the real fps; store only anomalous frames or an aggregate summary.

### BUG-10 — Configuration, logging and global state

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — `LOG_LEVEL` honored and host/port via config/worker; locks, namespaced idempotency and UTC timestamps pending |
| Evidence | `app.py:63`, `74`, `222-227`, `248-300`, `1192` |

**Description.**
- `LOG_LEVEL` is ignored and `basicConfig` hardcodes `INFO`.
- `datetime.utcnow()` is deprecated since Python 3.12.
- `TASKS`, `_idempotency_cache` and `_last_health_log_time` are shared across threads without locks.
- The idempotency cache is not separated by endpoint or parameters: the same `X-Idempotency-Key` used on `/analyze-image` and `/analyze-yolo` can return the other flow's result.
- `__main__` forces `reload=True` and fixed host/port, ignoring `HOST`, `PORT` and `RELOAD`.

**Recommendation.** `settings` module with pydantic-settings, `logging` configured from `LOG_LEVEL`, timezone-aware `datetime.now(timezone.utc)`, `threading.Lock` for shared state, idempotency namespaced by endpoint + params hash, and startup via Uvicorn CLI/config.

### BUG-11 — Live stream: platform and memory details

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — cross-platform/non-blocking camera detection; per-stream FFmpeg options, `model_size` and `fps_values` pending |
| Evidence | `src/detection/live_stream.py:85`, `101`, `167`, `309` |

**Description.** `os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"]` is mutated globally at runtime; `model_size="s"` is fixed; `fps_values` grows without bound while the stream is active; `detect_cameras` uses `cv2.CAP_V4L2` (Linux only) and blocks for up to 10 opens.

**Recommendation.** Pass options per stream when the OpenCV version allows it, use `MODEL_SIZE`/`DEVICE`, replace `fps_values` with an incremental average or `deque(maxlen=N)`, and make scanning cross-platform and non-blocking.

### BUG-12 — Video: reused results and missing input validation

| Field | Value |
|-------|-------|
| Severity | 🔵 Low |
| Status | Open |
| Evidence | `src/detection/yolo_detector.py:47`, `62`, `259-298`, `457-470`; `app.py:1095`, `1127` |

**Description.**
- `process_video` runs inference on 1 out of every 3 frames and reuses the last result for the other two, drawing stale boxes; `anomaly_rate` also counts those non-inferred frames.
- `loiter_threshold` and `_check_velocity` are unused (dead code; `LOITER_THRESHOLD` from `.env` has no effect).
- `/live/start` and `/live/stop` accept `data: dict` without a Pydantic model; `confidence` and `crowd_threshold` have no `ge/le` bounds.

**Recommendation.** Make `FRAME_SKIP` configurable and document its effect on metrics; decide whether to implement loiter/velocity or remove it; validate all inputs with Pydantic models and numeric constraints.

---

## 4. Performance, architecture and maintainability

### PERF-01 — `app.py` monolith and event loop blocking

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Evidence | `app.py` (1,192 lines); `app.py:783-794`, `1094-1123`, `1185-1188`, `677-683`, `864-976` |

**Description.** Routes, scoring, global state, file handling and business logic live in one file. Several `async def` handlers perform heavy synchronous work: model loading/export (`get_image_detector`, `create_stream`), camera scanning and SQLite queries. The remaining DB endpoints are also `async def` calling blocking functions.

**Impact.** One slow request freezes the event loop and degrades all clients; the file is hard to test and review.

**Recommendation.** Split into `routers/` (video, image, stream, history, config, views), `services/` (analysis, risk), `config.py` and `storage/`; use `def` handlers (thread pool) or `asyncio.to_thread`, and a dedicated inference queue/executor.

### PERF-02 — OpenVINO export and `.pt` loading on the hot path

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Resolved — no runtime export (`auto_export=False`), class names from `metadata.yaml` and lifespan preload |
| Evidence | `src/detection/yolo_detector.py:69-79`; `src/detection/image_detector.py:27-37`; `src/detection/model_utils.py:26-35` |

**Description.** If `*_openvino_model/` is missing, the export runs on the first inference (under lock, taking minutes). `get_native_class_names_for_model` loads the full `.pt` with `YOLO(pt_path)` just to read class names, and it is called from `/record-detail` (cached with `lru_cache`, but no invalidation or cross-process sharing).

**Impact.** Very slow first request, client timeouts, extra memory and repeated work after every restart.

**Recommendation.** Pre-export OpenVINO in the Docker build or a script, warm models in `lifespan`, and persist model class names with each analysis (or read them from OpenVINO `metadata.yaml`) instead of loading the `.pt`.

### PERF-03 — Combined history computed in Python

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Open |
| Evidence | `app.py:917-976`; `src/storage/database.py:510-527` |

**Description.** `/combined-history` loads up to 1,000 rows from each table, transforms and sorts them in memory; name/type filtering uses list comprehensions. Also, `json.loads` in `get_all_images`/`get_image_by_id` is unprotected against corrupted columns.

**Recommendation.** `UNION ALL` with pagination and ordering in SQL, filters in the query, normalized columns and defensive JSON parsing.

### PERF-04 — Bloated and duplicated `requirements.txt`

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Resolved — `pyproject.toml` with separate runtime/dev/export deps and `uv.lock` |
| Evidence | `requirements.txt` (170+ lines), `requirements-test.txt` |

**Description.** The production file includes the full Jupyter stack (`notebook`, `jupyterlab`, `ipykernel`, `ipywidgets`, etc.), pandas/polars/matplotlib/seaborn/plotly/statsmodels, development tools (`black`, `flake8`, `pytest`, `pytest-asyncio`) and both `opencv-python` and `opencv-python-headless`. `requirements-test.txt` repeats dependencies already present.

**Impact.** Larger image and environment, slower builds, larger vulnerability surface and potential package conflicts.

**Recommendation.** Split `requirements.txt` (minimal runtime), `requirements-dev.txt` and generate a reproducible lock with `uv` or `pip-tools`; drop one OpenCV variant and unused dependencies. Verify actual imports before trimming.

### PERF-05 — Docker and operations

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — CI aligned to Python 3.12 and models pre-exported; healthcheck/log rotation/compose pending |
| Evidence | `Dockerfile:1-31`; `docker-compose.yml`; `.github/workflows/test_and_build.yaml:10-14` |

**Description.**
- The image uses `python:3.12-slim` while CI uses Python 3.14.4.
- `HEALTHCHECK --interval=10m` delays failure detection (it was changed to silence logs instead of filtering health logs).
- Compose bind-mounts `static`, `templates` and `src/storage` (host-dependent permissions) and configures no log rotation or read-only filesystem.
- State (`TASKS`, streams, semaphores) lives in memory: it cannot scale to multiple workers/instances without breaking polling and semaphores.

**Recommendation.** Multi-stage build, model pre-export, reasonable healthcheck (30 s) filtering `/health` logs, `logging` with rotation, resource limits, and explicitly document the single-worker constraint (or move to shared state).

### PERF-06 — Duplicated frontend without a build step

| Field | Value |
|-------|-------|
| Severity | 🔵 Low |
| Status | Open |
| Evidence | `templates/*.html` (9 files); `app.py:478-518`; `templates/app.html` |

**Description.** Templates do not use Jinja2: files are read and `{{SITE_TITLE}}` is replaced manually. Every page duplicates the HTML/CSS shell, scripts are not bundled/minified and there are inline handlers. `templates/app.html` has no associated route.

**Recommendation.** Use `Jinja2Templates` with inheritance and autoescape, load JS with `defer` and event listeners, add a JS build (or at least minification), and remove unrouted templates.

---

## 5. CI/CD and tests

### CI-01 — Misaligned and permissive CI/CD workflow

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | In progress — Python 3.12, SHA-pinned actions, Bandit, PR `docker build` and concurrency; coverage, ruff and dependency/secret audits pending |
| Evidence | `.github/workflows/test_and_build.yaml:1-67` |

**Description.**
- CI uses Python **3.14.4**; Docker uses **3.12-slim** (tests do not validate the production version).
- Global `permissions` includes `packages: write` for the `test` job too (least privilege violated).
- Actions pinned by tag (`actions/checkout@v4`, `actions/setup-python@v5`, `docker/build-push-action@v5`), not by SHA.
- No `pip` cache; `flake8` only checks `E9,F63,F7,F82`; no coverage or threshold; no formatter/linter (`ruff`); no dependency/secret scanning; no `docker build` on PRs; no `concurrency`; GHCR tag always `latest` without version/SHA.
- Build/push only runs on `main`; the current branch is `feature/alejandro`.

**Recommendation.** Align Python with Docker; per-job permissions (`contents: read`, `packages: write` only for build); pin actions by SHA; pip cache; `ruff` + broader flake8; `pytest --cov` with threshold; `pip-audit`/`bandit`/`gitleaks`; a `docker build` job (no push) on PRs; `concurrency` to cancel old runs; tags with `sha` and version; Dependabot/Renovate.

### CI-02 — Test gaps and isolation

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — new tests for auth, config, worker, readiness, cameras and upload security; frontend/XSS/risk gaps remain |
| Evidence | `tests/` (4 files, ~48 tests); `tests/conftest.py`; `tests/test_detection.py`; `tests/test_image.py`; `docs/en/TESTING.md` |

**Description.**
- Tests exist for database, detection, image and live stream, but missing: video/tasks/history/combined-history/record-detail routes, upload validation matrix per format, risk scoring, `models/model_config.json` validation (allowed levels), DB migrations, XSS escaping, concurrency/semaphores and frontend.
- `test_image.py` imports `app` (which triggers `init_database()` when the storage module is imported) and does not always isolate the real DB; `test_detection.py` loads real models (`yolo11n.pt`/OpenVINO export), so it depends on network/time; the `test_video` fixture writes to the CWD.
- `docs/en/TESTING.md` and `docs/es/TESTING.md` do not list `test_live_stream.py` and show a mock using `analyze_frame`, which does not exist.

**Recommendation.** Add an `app` fixture with a temp DB (or `DB_PATH` env var) and move `init_database()` to lifespan; mock `YOLO` in unit tests and mark real-model tests as integration; contract tests per endpoint, format-parametrized validation tests, and a schema test for `model_config.json`; update the testing guide.

### CI-03 — No pre-commit, lockfile or dependency audit

| Field | Value |
|-------|-------|
| Severity | 🔵 Low |
| Status | In progress — `pyproject.toml` and reproducible lock; `.pre-commit-config.yaml` and periodic audit pending |
| Evidence | Repo root (no `.pre-commit-config.yaml`, no `pyproject.toml`, no Python lockfile) |

**Recommendation.** Add `pyproject.toml` (ruff, pytest, coverage), `.pre-commit-config.yaml` (ruff, end-of-line, secret detection), a reproducible lockfile and periodic dependency audits.

---

## 6. Documentation and cleanup

### DOC-01 — Outdated or inaccurate documentation

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — TASKS, audit, API and configuration docs updated; doc fixes and dead code cleanup remain |
| Evidence | `docs/es/DESARROLLADOR.md:26`, `50`; `docs/en/DEVELOPER.md:26`, `50`; `docs/es/TESTING.md`; `docs/en/TESTING.md`; `DEPLOYMENT.md:266`; `app.py:183` vs `package.json` |

**Description.**
- `templates/` is described as "8 Jinja2 HTML files", but Jinja2 is not used (manual read and `{{SITE_TITLE}}` replacement).
- `yolo_detectr.py` is presented as the main detector; the real one is `yolo_detector.py` (`yolo_detectr.py` is duplicated and unreferenced).
- Test counts are outdated (missing `test_live_stream.py` with 34 tests) and the testing guide uses `analyze_frame`, which does not exist.
- `DEPLOYMENT.md` contains a real IP; versions diverge (`4.0.0` in the app vs `1.0.0` in `package.json`).

**Recommendation.** Fix these points and link this audits section from the documentation indexes. Document the real template mechanism and the Tailwind build flow.

### DOC-02 — Dead/duplicated code and heavy artifacts

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Open |
| Evidence | `src/detection/yolo_detectr.py`, `src/detection/yolo_detector-old.py`, `src/storage/database-old.py`, `requirements-old.txt`, `src/detection/visualization.py`, `class.py`, `templates/app.html`, `build new interface/`, versioned `models/*.pt` and `*_openvino_model/` |

**Description.**
- `yolo_detectr.py` (559 lines) is not imported anywhere; neither is `visualization.py`; `class.py` is a loose script that loads `best.pt`; `yolo_detector-old.py` and `database-old.py` are old versions.
- `models/` is stored in git (~201 MB including OpenVINO) without Git LFS or checksums; the local repo weighs ~209 MB in loose objects and ~31 MB packed.
- There are heavy local directories/files outside git (see Annex B) and a stale worktree in `.claude/` (`OPS-01`).

**Recommendation.** Remove unused code and templates after confirming references (`grep`/tests); move models to Git LFS or a download script with SHA-256 verification; clean local artifacts and worktrees.

### DOC-03 — Missing agent and security guides

| Field | Value |
|-------|-------|
| Severity | 🔵 Low |
| Status | Open |
| Evidence | Repo root (no project `AGENTS.md`, no `SECURITY.md`, no ADRs) |

**Recommendation.** Add a short root `AGENTS.md` (commands, architecture, conventions, known pitfalls), a `SECURITY.md` with a reporting policy and ADRs for relevant decisions (e.g. in-memory state, SQLite, risk model).

---

## 7. OpenCode environment

### SEC-01 (cross-reference) — Secret in `opencode.json`

See [`SEC-01`](#sec-01--github-pat-hardcoded-in-opencodejson). The file is in `.gitignore` and not in git history, but the token must still be revoked and rotated.

### OPEN-01 — OpenCode configuration on V1 schema, no controls and not shared

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | In progress — token removed from `opencode.json` (`{env:GITHUB_MCP_TOKEN}` placeholder); shared V2 secret-free config pending |
| Evidence | `opencode.json:1-14`; `.gitignore:24`; untracked `.opencode/` (`plans/mobile-fix.md`, `plans/responsive-fix.md`) |

**Description.**
- It uses the V1 shape `mcp.<name>` instead of the V2 shape `mcp.servers.<name>`; `"enabled": true` is not a V2 field (use `disabled`).
- It defines no `permissions`, `instructions`, `agents`, `commands`, `skills`, `watcher.ignore`, `formatter` or `references`.
- `opencode.json` is git-ignored, so the project configuration is not shared with the team; `.opencode/` is untracked and contains old plans.
- The GitHub MCP uses `oauth: false` + a Bearer header with a hardcoded token.

**Recommendation.**
- Revoke the token and use OAuth (no headers) or `{env:GITHUB_MCP_TOKEN}` in `mcp.servers.github`.
- Create a versionable `.opencode/opencode.jsonc` (no secrets) with `instructions`, `permissions` (shell allowlist, deny `*.env`/`email_config.json`/DB, `external_directory: ask`), review/audit `agents`, `commands` (`/test`, `/audit`), `watcher.ignore` for media/models/venv and `references` to `docs/es` and `docs/en`. See [Annex C](#annex-c--proposed-opencodeopencodejsonc-v2-no-secrets).
- Clean `.opencode/plans/` or move it to `docs/` if it should be kept.

### OPS-01 — Stale worktree in `.claude`

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Open |
| Evidence | `.claude/worktrees/project-structure-analysis-e2a222` (~204 MB); `.git/info/exclude:7`; branch `ai/project-structure-analysis-e2a222` → `main` (`269d00e`) |

**Description.** The worktree was created by a Claude Code session for a structure analysis task; the branch points to `main`, which reverted PR #20 and differs from `feature/alejandro` (`f317fee`). The session (title "Análisis de estructura del proyecto", 12 Oct 2026) produced a descriptive online artifact, not an audit, and left an unanswered question about `build new interface/`. The worktree is only ignored through `.git/info/exclude`, not `.gitignore`. The only `stash` is a one-line change to `README.md`.

**Recommendation.**
- If there are no unsaved changes: `git worktree remove .claude/worktrees/project-structure-analysis-e2a222`, delete the local branch if no longer used, and run `git worktree prune`.
- Add `.claude/worktrees/` to `.gitignore` if worktrees will keep being created inside the repo.
- Do not use that worktree as the source of truth for the current code.

---

## 8. Remediation plan

| Phase | Goal | Findings | Verification |
|-------|------|----------|--------------|
| **Phase 0 — Immediate** | Rotate the PAT and remove secrets; mitigate public exposure | `SEC-01`, `SEC-02`, `SEC-03`, `OPEN-01` | Token revoked; `opencode mcp list` with no token in the file; admin endpoints protected or disabled; 401/403 tests |
| **Phase 1 — Stabilization** | Fix functional security, correctness and scoring | `SEC-04`, `SEC-05`, `SEC-06`, `SEC-07`, `SEC-08`, `SEC-09`, `SEC-10`, `BUG-01`–`BUG-12` | New tests for upload validation, XSS, risk, semaphores and cache; `pytest` green |
| **Phase 2 — Architecture and cleanup** | Split `app.py`, move heavy work off the event loop, clean repo and docs | `PERF-01`, `PERF-02`, `DOC-01`, `DOC-02`, `DOC-03`, `OPS-01` | `app.py` reduced to startup/routers; `ruff`/`flake8`; worktree removed; docs corrected |
| **Phase 3 — Optimization and CI/CD** | Dependencies, Docker, frontend, workflow and coverage | `PERF-03`, `PERF-04`, `PERF-05`, `PERF-06`, `CI-01`, `CI-02`, `CI-03` | `docker build` on PRs; coverage threshold; `ruff`+`pytest`+audit; leaner image and verified `.dockerignore` |
| **Phase 4 — Backlog** | New capabilities on a healthy base | — | Real role-based auth, job queue/shared state for multi-worker, progress WebSocket/SSE, S3/MinIO storage with retention, Prometheus metrics and webhook alerts |

### Sequencing notes

- Do not run all of Phase 1 before Phase 0: the token and missing auth are exploitable today.
- `BUG-01`, `BUG-02`, `BUG-03` and `BUG-07` are small, high-impact changes; they can ship in the first Phase 1 PR along with tests proving them.
- DB schema changes (`BUG-09`) must come with a migration test against a copy of `anomaly_history.db`.

### Verification commands

```powershell
# Tests
.\venv\Scripts\python.exe -m pytest tests/ -q
.\venv\Scripts\python.exe -m pytest tests/ --cov=app --cov=src --cov-report=term-missing

# Lint (current baseline)
.\venv\Scripts\python.exe -m flake8 app.py src tests --select=E9,F63,F7,F82

# Frontend
npm run build

# Docker (once added to CI)
docker build -t iris-local .
```

---

## Annex A — `.claude` and previous sessions review

| Item | Result |
|------|--------|
| `.claude/worktrees/project-structure-analysis-e2a222` | Claude Code worktree (~204 MB), branch `ai/project-structure-analysis-e2a222` → `main` (`269d00e`), unrelated to the current `feature/alejandro` (`f317fee`) |
| `.git/info/exclude:7` | Ignores `.claude/worktrees/` only in this clone; not in `.gitignore` |
| Session `~/.claude/projects/.../3fed964c-...jsonl` | Title "Análisis de estructura del proyecto" (12 Oct 2026). Produced the online artifact "Iris System Detector IA - Estructura del proyecto" (not saved in the repo). Descriptive document, no audit findings |
| Session's open question | Whether `build new interface/` is an obsolete prototype (it is: no route or backend references) |
| `stash@{0}` | One-line change to `README.md`; not an audit |
| Other audits in the repo | None; this is the first one (`AUD-2026-12-24-01`) |

## Annex B — Cleanup inventory (local state at audit time)

| Path | Approximate size | Note |
|------|------------------|------|
| `venv/` | ~2,000 MB | Local environment, git-ignored; must not enter Docker |
| `.claude/` | ~204 MB | Stale worktree (`OPS-01`) |
| `models/` | ~201 MB | Versioned in git (`.pt` + OpenVINO); consider LFS/checksummed download |
| `static/videos/` | ~96 MB | Generated media; git-ignored but not in `.dockerignore` |
| `static/images/` | ~83 MB | Generated media; git-ignored but not in `.dockerignore` |
| `src/storage/anomaly_history.db` | ~456 KB | Local history; must not enter the image |
| `build new interface/` | ~0.2 MB | Unused prototype |
| `git count-objects` | ~209 MB loose / ~31 MB packed | Models and binaries in history |

Unused code/files detected: `src/detection/yolo_detectr.py`, `src/detection/yolo_detector-old.py`, `src/storage/database-old.py`, `requirements-old.txt`, `src/detection/visualization.py`, `class.py`, `templates/app.html`, `build new interface/`.

## Annex C — Proposed `.opencode/opencode.jsonc` (V2, no secrets)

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
      "description": "Reviews changes without editing: correctness, security and missing tests",
      "mode": "subagent",
      "system": "Review the current diff. Prioritize security bugs (auth, XSS, uploads, SSRF), risk correctness and tests. Do not edit files.",
      "permissions": [
        { "action": "edit", "resource": "*", "effect": "deny" },
        { "action": "shell", "resource": "git *", "effect": "allow" }
      ]
    },
    "security-auditor": {
      "description": "Audits endpoints, uploads, secrets and OpenCode configuration",
      "mode": "subagent",
      "system": "Look for secrets, unauthenticated endpoints, file validation, XSS and deployment issues. Report findings with file:line and severity.",
      "permissions": [
        { "action": "edit", "resource": "*", "effect": "deny" }
      ]
    }
  },

  "commands": {
    "test": {
      "description": "Run the test suite and summarize failures",
      "template": "Run .\\venv\\Scripts\\python.exe -m pytest tests/ -q and summarize failures with file:line. Do not fix anything without asking."
    },
    "audit": {
      "description": "Quick project security audit",
      "template": "Review app.py, src/ and static/js for secrets, unauthenticated endpoints, XSS, upload validation and concurrency issues. Return a prioritized table."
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
    "docs-es": { "path": "docs/es", "description": "Project documentation in Spanish" },
    "docs-en": { "path": "docs/en", "description": "Project documentation in English" }
  }
}
```

Notes:
- The `github` MCP uses OAuth by default; if a PAT is required, use `"headers": { "Authorization": "Bearer {env:GITHUB_MCP_TOKEN}" }` with `"oauth": false` and the variable in the environment, never the literal value.
- Adjust `shell` patterns to how Python is invoked on each machine (for example `uv run pytest *`).
- `context7` is optional; remove it if unused to reduce context.

## Annex D — References

- [Audit index](README.md)
- [Audit template](template.md)
- [Developer guide](../DEVELOPER.md)
- [Configuration](../CONFIGURATION.md)
- [Testing](../TESTING.md)
- [Maintenance](../MAINTENANCE.md)
- [Versión en español](../../es/auditorias/2026-12-24-auditoria-general.md)

## Remediation tracking (2026-12-25)

Follow-up review on branch `feature/alejandro` (local Desktop Phase 0 changes). Historical evidence above is not rewritten.

| Date | Scope | Result |
|---|---|---|
| 2026-12-25 | Desktop Phase 0 + `SEC-01`/`SEC-02` | 8 resolved (`SEC-02`, `SEC-06`, `SEC-07`, `BUG-06`, `BUG-07`, `BUG-08`, `PERF-02`, `PERF-04`), 13 in progress and 15 open |

Notes:
- `SEC-01`: `opencode.json` no longer contains the PAT (uses `{env:GITHUB_MCP_TOKEN}`). **Manual action required:** revoke/rotate the exposed token on GitHub and export `GITHUB_MCP_TOKEN` in the environment.
- `SEC-02`: `src/auth.py` adds `IRIS_API_KEY`/`IRIS_ADMIN_KEY` (`X-API-Key`, `Authorization: Bearer` or HTTP Basic headers), operator/admin roles and 401/403 tests. At least one key must be set in production; with no keys the API stays open (local/Docker compatibility).
- Desktop Phase 0 implemented and verified locally: `TASK-002` (`IRIS_*` config, decoupled paths, safe deletion), `TASK-003` (`iris_worker.py`, `/internal/shutdown`, stdin watchdog), `TASK-004` (`/health` readiness, model preload, no runtime export) and `TASK-006` (cross-platform cameras). `TASK-005` includes a Windows build + local smoke test and a Linux CI job; clean-VM smoke and CI job execution remain pending.

## Version history

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-24 | Initial version of the audit (`AUD-2026-12-24-01`) |
| 1.1 | 2026-12-25 | Status updates and Desktop Phase 0 remediation tracking |
