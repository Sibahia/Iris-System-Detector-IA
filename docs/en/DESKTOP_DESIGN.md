# Desktop application design (Tauri v2) — Iris System Detector IA

| Field | Value |
|---|---|
| ID | PLAN-2026-12-24-DESKTOP |
| Date | 2026-12-24 |
| Status | Approved — implementation in progress (see [TASKS.md](TASKS.md)) |
| Scope | Package the current web system (FastAPI + YOLO/OpenVINO/ByteTrack + SQLite) as a lightweight desktop application with Tauri v2 (Rust), keeping the Python engine intact |
| Audited base | [General audit 2026-12-24](audits/2026-12-24-general-audit.md) (commit `f317fee`, branch `feature/alejandro`) |
| Backlog | [TASKS.md](TASKS.md) |

---

## 1. Goal and non-goals

### Goal
Create a native per-client desktop client that:
- Opens the current web UI in a native window (WebView2 on Windows, WebKitGTK on Linux) without an external browser or manual URL.
- Starts, supervises and cleanly shuts down the local FastAPI/Uvicorn backend as a child process (sidecar).
- Uses standard OS directories for mutable data and read-only resources.
- Allows, in the future, a hybrid viewer mode against a remote server/VPS.
- Prepares the ground for system tray, auto-start, updater and local license.

### MVP non-goals
- Rewriting inference, the API or the YOLO/OpenVINO/ByteTrack pipeline in Rust.
- Embedding the UI (`templates/`, `static/`) inside Tauri.
- Fixing audit findings by itself, such as `BUG-04` (duplicated MJPEG capture per viewer), `SEC-02` (no authentication), `PERF-01` (event loop blocking) or `PERF-04` (bloated dependencies). They are referenced; some tasks mitigate them partially, but the desktop project does not mark them as resolved.
- Supporting macOS, ARM or multi-user/multi-session in the MVP.
- Remote mode in the MVP (designed now; implemented in Phase 3).

---

## 2. Confirmed decisions

| Topic | Decision |
|---|---|
| MVP platforms | **Windows x64 and Linux x64**. macOS and ARM are out of the MVP (no date). |
| Linux dependencies | The `.deb`/`.rpm` package may depend on system-installed WebKitGTK 4.1, GTK and GStreamer plugins. AppImage is not an MVP requirement. |
| Windows code signing | **No certificate available.** PoC and first distribution ship unsigned; SmartScreen/antivirus warning is documented. Signing is a future task gated on obtaining a certificate (`TASK-031`). |
| Go/no-go thresholds | Tentative thresholds in section 6.1 are accepted; recalibrated after the first measurement in `TASK-013` without relaxing functional criteria. |
| Approach | Native shell + Python sidecar; no inference rewrite. No over-engineering: no tray/updater/license in the MVP. |

---

## 3. Target architecture

```mermaid
graph TD
    subgraph Client["Client machine (Windows x64 / Linux x64)"]
        subgraph Tauri["Tauri v2 app (Rust)"]
            SPLASH["Local splash (desktop/ui)<br/>startup state and errors"]
            WIN["Main window<br/>WebView2 / WebKitGTK"]
            SUP["Rust supervisor<br/>port, spawn, health, backoff,<br/>shutdown, Job Object / process group, logs"]
            SPLASH --> WIN
            SUP --> WIN
        end

        subgraph Worker["Python sidecar (PyInstaller onedir)"]
            API["FastAPI + Uvicorn<br/>1 worker, 127.0.0.1:PORT"]
            ING["Current engine<br/>YOLO + OpenVINO + ByteTrack"]
            DB[("SQLite WAL<br/>&lt;data&gt;/storage/anomaly_history.db")]
            MEDIA[("Generated media<br/>&lt;data&gt;/media/{videos,images}")]
            RES[("Read-only resources<br/>templates, static, OpenVINO models")]
            API --> ING
            API --> DB
            API --> MEDIA
            API --> RES
        end

        WIN -->|"same-origin HTTP<br/>UI, fetch, MJPEG, /static"| API
        SUP -->|"spawn + IRIS_* env<br/>stdout/stderr → logs/worker.log"| API
        SUP -->|"GET /health, POST /internal/shutdown"| API
    end

    subgraph Future["Phase 3 (optional)"]
        REMOTE["Remote server/VPS over HTTPS<br/>(requires SEC-02)"]
    end
    WIN -.->|"remote mode: no sidecar, no Tauri IPC"| REMOTE
```

### Principles
1. **Single UI source**: the UI remains FastAPI's; the WebView loads its origin. Tauri only adds splash, window, lifecycle and native capabilities.
2. **Single SQLite writer**: one Uvicorn worker and a single app instance (`single-instance`).
3. **Read-only vs writable**: immutable app resources in `resource_dir`; everything written (DB, media, logs, temporaries, config) in OS user directories.
4. **Rust orchestrates, Python infers**: the sidecar is the existing packaged binary; business logic is not rewritten.
5. **Secure by default**: loopback, session token, no Tauri IPC for remote content, navigation allowlist.

---

## 4. Detailed technical decisions

### 4.1 UI loading

**Decision:** embedded local splash and, once the worker is ready, navigation to `http://127.0.0.1:<port>/` (external URL relative to the Tauri origin).

- Splash: `desktop/ui/index.html` as `frontendDist`. Shows phases ("Starting engine…", "Loading models…", error details) and actions "Retry", "Open logs", "Copy diagnostics".
- The main window is created or navigated with `WebviewUrl::External` once `/health` returns 200.
- `templates/` and `static/` are **not** embedded in Tauri: the UI uses `fetch('/models')`, relative paths, `<img src="/live/feed/main">`, `<video>` and dynamically served pages; embedding them would require CORS, path rewriting and asset duplication.
- WebView behavior (defined in `TASK-012`):
  - `logs.js` calls `window.open('/static/videos/...')`: open in the same window or in a trusted secondary Tauri window.
  - External links (`target="_blank"`, e.g. GitHub in `contributing.html`): open in the OS browser.
  - Navigation allowlist: only the local worker origin (`http://127.0.0.1:<port>`) or, in remote mode, the configured host. Block any other destination.
- FastAPI's current CSP is kept (UI is served same-origin). Splash CSP is defined in `tauri.conf.json`.

**Discarded alternative:** embedding the UI in Tauri and proxying the API. It adds CORS, URL rewriting and breaks the trivial remote mode.

### 4.2 Python backend packaging

| Option | Verdict | Reason |
|---|---|---|
| **PyInstaller `--onedir`** | **Recommended** | No extraction to temp on startup, predictable layout, fewer antivirus heuristics than `--onefile`, debuggable |
| PyInstaller `--onefile` | Discarded | Extracts everything to `%TEMP%` on every start (slow), more antivirus false positives |
| Embedded Python + venv (`python-build-standalone`) | Plan B | More transparent, but larger installer and own environment management; only if PyInstaller fails with OpenVINO/torch |
| Nuitka | Discarded in MVP | Very slow and fragile builds with torch/ultralytics; marginal startup gain |
| System venv | Development only | Requires Python installed; unviable for end clients |

Packaging rules:
- Spec in `desktop/iris_worker.spec` and scripts `scripts/build_sidecar.ps1` (Windows) / `scripts/build_sidecar.sh` (Linux); output `dist/iris-worker/iris-worker(.exe)` (gitignored). The script fails if any `*.pt` has no matching `*_openvino_model/`.
- **Build per OS** (PyInstaller does not cross-compile): CI `windows-latest` and `ubuntu-22.04` (wide glibc compatibility); the Linux `sidecar-smoke` job validates startup and shutdown.
- **OpenVINO models pre-exported at build time**, never on the first request (`PERF-02`). Copied as read-only resources and passed via `IRIS_MODELS_DIR`.
- **Bundle contents**: Python code, templates and read-only static assets (`css/`, `js/`, `fonts/`), `*_openvino_model/` folders, `metadata.yaml`, ffmpeg binary from `imageio-ffmpeg` and native OpenVINO libraries.
- **Hooks to validate**: `ultralytics` (configs/packages), `openvino` (native libraries), `imageio_ffmpeg` (binary), `cv2`; use `--collect-all`/custom hook where needed and verify on a clean VM.
- **Trimming**: no development dependencies or Jupyter/pandas/matplotlib in the build (`PERF-04`). Measured in `TASK-022`.
- **Dev vs release**: in development (`debug_assertions`) Rust may launch the venv Python (`IRIS_DEV_PYTHON`) pointing to the repo entrypoint; in release it launches the packaged binary from `resource_dir`. Do not package `venv/`, `.env`, `anomaly_history.db`, sample media or `build new interface/`.

### 4.3 Proposed repository structure

```
desktop/
  src-tauri/        # Rust crate (Tauri v2), tauri.conf.json, capabilities/, icons
  ui/               # local splash (frontendDist); the only embedded frontend
  binaries/         # generated PyInstaller sidecar (gitignored, do not commit)
```

- The Python backend stays at the root (`app.py`, `src/`, `templates/`, `static/`, `models/`, `tests/`).
- The Docker/VPS flow is untouched: current defaults are kept when `IRIS_*` variables are undefined.
- The sidecar is launched from Rust with `tokio::process::Command`, resolving the path from `resource_dir`. `tauri-plugin-shell` is not used from JS. If `bundle.externalBin` is ever used, remember the target triple suffix on the binary name; **the current decision is direct spawn from Rust** to control environment, pipes, Job Objects and shutdown order.

### 4.4 Rust ↔ Python contract

Environment variables (minimum contract):

| Variable | Required on desktop | Default when undefined (Docker/VPS) | Purpose |
|---|---|---|---|
| `IRIS_HOST` | Yes (`127.0.0.1`) | `0.0.0.0` | Bind interface |
| `IRIS_PORT` | Yes (dynamic) | `8000` | Bind port |
| `IRIS_DATA_DIR` | Yes | Undefined (current repo paths) | Mutable data root |
| `IRIS_MODELS_DIR` | Yes (read-only resource) | `<repo>/models` | Available models |
| `IRIS_RESOURCE_DIR` | Optional (derives models/templates/static) | `<repo>` | Read-only resources |
| `IRIS_SESSION_TOKEN` | Yes (32 random bytes, hex/base64) | Undefined → shutdown endpoint disabled | Authenticates `POST /internal/shutdown` |
| `IRIS_API_KEY` | Recommended on server (operator) | Undefined → open API (local/Docker only) | API auth (`X-API-Key`, Bearer or Basic) |
| `IRIS_ADMIN_KEY` | Recommended on server (admin) | Falls back to `IRIS_API_KEY` | Admin role: `/configure-email`, `/live/*`, `DELETE` |
| `IRIS_PRELOAD_MODEL` | Optional (`1`) | `1` | Preload default model in `lifespan`; `0` disables |
| `IRIS_STDIN_WATCHDOG` | Optional (`1`) | `1` | Shutdown on stdin EOF; `0` disables |
| `IRIS_LOG_LEVEL` | Optional | `INFO` | Worker log level |

Other settings: `PYTHONUNBUFFERED=1`; OpenVINO/OMP threads per CPU policy (evaluated in Phase 2); `DEVICE=cpu` by default.

Endpoints and HTTP contract:

| Endpoint | Contract |
|---|---|
| `GET /health` | Already exists: `200` only if `status=healthy`; `503` if `degraded` (missing model, disk < 10 %, DB error). Returns `{status, version, timestamp, checks:{database, disk_free_gb, models, preload}}` plus `ready` (bool; true only when the server accepts traffic and DB is ok), `pid` and `api_min` (`1.0`). The supervisor must show the error JSON, not retry blindly. |
| `POST /internal/shutdown` | New. Requires `X-Iris-Session: <token>` (or `Authorization: Bearer`). If `IRIS_SESSION_TOKEN` is undefined, responds 404/403 (disabled). Wrong token → 401. Valid token → 202 and clean shutdown (signal `server.should_exit`, close Uvicorn). |
| Worker `--version` (optional) | Print version/commit and exit 0; useful for CI and diagnostics. |

Desktop entrypoint:
- New thin module (e.g. `iris_worker.py` at the root) importing `app` and running Uvicorn **programmatically** (`uvicorn.Config` + `uvicorn.Server`) so `should_exit` can be signaled from the internal endpoint.
- Single process, `workers=1`, no `reload`, no `debug`, `timeout_graceful_shutdown` ~5–8 s.
- Stdin watchdog: thread reading `sys.stdin`; on EOF (shell died or closed the pipe) it triggers the same clean shutdown. Rust must pass `stdin(Stdio::piped())` and keep the handle open while the shell lives. It is the OS-independent orphan safety net.
- Windows has no POSIX `SIGTERM`: normal shutdown is via internal endpoint and/or stdin EOF; `TerminateProcess` is the last resort.

### 4.5 Lifecycle, supervision and ports

1. **Single instance** (`tauri-plugin-single-instance`): a second instance focuses the existing window and exits.
2. **Paths**: resolve `resource_dir`, `app_local_data_dir` and `app_config_dir`; create data subfolders if missing (`storage/`, `media/videos/`, `media/images/`, `logs/`, `tmp/`, `cache/`).
3. **Dynamic port**: Rust binds `TcpListener::bind("127.0.0.1:0")`, gets the port and drops the listener; passes it via `IRIS_PORT`. If the worker fails to bind (`EADDRINUSE`), the supervisor retries with a new port (max 3).
4. **Spawn**: `cwd = <data>` so no relative path lands in `Program Files`/read-only mount; `CREATE_NO_WINDOW` on Windows; stdout/stderr to `<data>/logs/worker.log` with rotation (console only in dev).
5. **Readiness**: poll `GET /health` every 250–500 ms; timeout 90 s (first start includes model preload). 200 → navigate. 503 → show `checks`. Timeout → error with detail and log access.
6. **Supervision**: wait on the child. On unexpected exit, backoff 1 s → 2 s → 4 s, max 3 restarts in 5 minutes; then error state with "Retry". Counter resets after 5 minutes of stable uptime. Splash/UI shows when the worker is restarting.
7. **Shutdown** (window close or explicit exit): mark "shutting down" to avoid restarting; `POST /internal/shutdown` with token; close stdin; wait 5–8 s; if still alive, kill tree/Job Object. On Linux, `SIGTERM` to the process group as alternative/complement.
8. **No orphans**:
   - Windows: Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` assigned to the child; if the shell dies (even a crash), the OS kills the worker.
   - Linux: `process_group(0)` and `kill(-pgid, SIGTERM/SIGKILL)`; plus stdin EOF.
   - Any shell error path must close stdin/kill before exiting.
9. **Measurement**: record timestamps for spawn, first 200 from `/health` and completed navigation (basis for `TASK-013`).

### 4.6 Data paths

| Data | Windows | Linux | Notes |
|---|---|---|---|
| Executable, sidecar, templates, css/js/fonts, models | `resource_dir()` (install in `Program Files` or portable folder) | `resource_dir()` (`.deb`: `/usr/lib/<app>`; never write there) | Read-only |
| SQLite (`anomaly_history.db`) | `<data>\storage\` (under `%LOCALAPPDATA%\<identifier>`) | `$XDG_DATA_HOME/<identifier>/storage/` | Avoid OneDrive/Roaming and network drives |
| Media (`videos/`, `images/`) | `<data>\media\videos`, `<data>\media\images` | `$XDG_DATA_HOME/<identifier>/media/{videos,images}` | Writable; grows unbounded in MVP |
| Logs | `<data>\logs\` | `$XDG_DATA_HOME/<identifier>/logs/` | Rotation; `worker.log`, `shell.log` |
| Upload temporaries | `<data>\tmp\` | `$XDG_DATA_HOME/<identifier>/tmp/` | Clean on startup |
| Config / license (future) | `%APPDATA%\<identifier>\` via `app_config_dir()` | `$XDG_CONFIG_HOME/<identifier>/` | Only if present; no plaintext secrets |

Notes:
- Always resolve paths through the Tauri v2 path API (`app.path().app_local_data_dir()`, `resource_dir()`, etc.); exact values in the table are indicative. Log the effective path to `shell.log` on startup and expose "Open data folder" in diagnostics (`TASK-021`).
- `<identifier>` = `bundle.identifier` in `tauri.conf.json` (proposal: `com.sibahia.iris`). Never change it afterwards: it moves the data folder.
- Layout inside `<data>`: `storage/`, `media/videos/`, `media/images/`, `logs/`, `tmp/`, `cache/`.
- **URL compatibility**: the UI uses `/static/videos/<file>` and `/static/images/<file>`, and the DB stores file paths. Mount in FastAPI:
  - `/static/videos` → `<data>/media/videos`
  - `/static/images` → `<data>/media/images`
  - `/static` → `<resource>/static` (css/js/fonts; mount specific routes before the general prefix)
- **Deletion safety**: paths stored in the DB are deleted only if the resolved path falls inside `<data>/media`; reject path traversal and legacy absolute paths from development.
- **Backwards compatibility**: without `IRIS_DATA_DIR`, current repo/Docker defaults are preserved (DB in `src/storage/`, media in `static/videos|images`, models in `models/`). Docker/VPS must not break.
- **Migration**: a fresh install starts with an empty DB (self-initialized). Importing an existing DB is optional (`TASK-021`): prior backup + SQLite integrity check. Do not auto-migrate from the development clone.
- Do not use `static/` in `resource_dir` for generated media (read-only in `.deb`/AppImage). Repository sample media is not packaged.

### 4.7 Shell security

- Tauri v2: minimal `capabilities` (`core:default` and only what is essential), `withGlobalTauri: false`, devtools disabled in release, no `fs`/`shell`/`process` permissions for the frontend.
- The UI loads from an external origin (loopback): **do not** enable `dangerousRemoteDomainIpcAccess`. This way the page cannot invoke native commands even if XSS existed (`SEC-04`).
- Navigation restricted by origin allowlist; external links go to the OS browser.
- Worker only on `127.0.0.1`; random per-run session token for shutdown (and basis for future local auth). Never log the token.
- Remote mode (Phase 3): `https://` only (except `localhost`), strict certificate validation, no Tauri IPC, no sidecar; requires `SEC-02` resolved on the server.
- No Windows code signing: document in README/USER_MANUAL that SmartScreen will show "Unknown publisher" and some antivirus tools may flag the PyInstaller executable; publish the SHA-256 of each release and do not promise silent installation.
- Do not include `.env`, `anomaly_history.db`, `venv/`, secrets or local configs (e.g. `opencode.json`) in the installer/sidecar.

### 4.8 Hybrid remote mode (Phase 3, design)

**`SEC-02` status:** resolved in the application (`src/auth.py`, `IRIS_API_KEY`/`IRIS_ADMIN_KEY`, operator/admin roles; `/health` and static files public). A public deployment must set the keys; without them the API keeps its local/Docker open mode.

- Persistent setting `connection.mode = local | remote` + `remote.url`.
- In `remote`: no sidecar is launched; the window navigates to the remote URL (HTTPS mandatory except loopback); no IPC; allowlist limited to that origin; timeout and clear message when offline.
- Remote viewer authentication will use `IRIS_API_KEY` (or the login mechanism defined on top of `SEC-02`).
- In remote mode, cameras on the live page are the **server's**, not the client's (no local `/live/cameras` enumeration).

---

## 5. Risks and cross-platform compatibility

| # | Area | Windows | Linux | Mitigation | Task |
|---|---|---|---|---|---|
| R1 | WebView engine | WebView2 (Chromium), usually preinstalled on Win10/11; offline/closed environments may lack the runtime | WebKitGTK 4.1; version varies by distro; Wayland/X11 | Declare `.deb` dependencies; document requirements; for offline Windows evaluate installing the WebView2 runtime (offline bootstrapper or fixed version) | TASK-020 |
| R2 | H.264 video | Video is generated with libx264 + yuv420p + faststart: plays in WebView2 | WebKitGTK needs GStreamer plugins (`gstreamer1.0-libav`, `gst-plugins-good/bad`); without them `<video>` fails | Declare dependencies and test playback of a processed video on each OS before closing TASK-020 | TASK-020 |
| R3 | MJPEG in `<img>` | Supported | Supported; verify actual behavior | Include a `/live/feed` test in the TASK-012 smoke test | TASK-012 |
| R4 | Cameras | Current `detect_cameras` uses `CAP_V4L2`: **does not work on Windows** | V4L2 works; user in `video` group | Per-OS backend (DirectShow/MSMF on Windows), off the event loop, timeout | TASK-006 |
| R5 | Processes | No POSIX signals; risk of visible console and orphans | Process groups and `SIGTERM` work | Job Object + `CREATE_NO_WINDOW`; shutdown endpoint + stdin watchdog; process group on Linux | TASK-003/011 |
| R6 | Signing / antivirus | No certificate: SmartScreen "Unknown publisher"; AV may flag PyInstaller | — | Document; publish SHA-256; `--onedir` reduces suspicion; signing deferred to TASK-031 | TASK-020/031 |
| R7 | Paths | `Program Files` read-only; avoid OneDrive/Roaming for SQLite and media | `.deb` read-only; XDG for data | Resource/data separation; `cwd=<data>`; validate spaces/accents | TASK-002/021 |
| R8 | Python packaging | OpenVINO/ultralytics/imageio-ffmpeg hooks; large binary | Same; glibc depends on runner | Per-OS build in CI; clean VM; measure size/startup; trim in Phase 2 | TASK-005/022 |
| R9 | SQLite | Single writer guaranteed with 1 worker + 1 instance | Same | Single-instance + `workers=1`; shell never opens the DB | TASK-010/011/021 |
| R10 | Startup / size | Large installer due to Python + OpenVINO + torch; slower first start | Same | Pre-export OpenVINO, preload, dependency trimming, measure | TASK-004/005/013/022 |
| R11 | Auth / remote | `SEC-02` pending | Same | Remote mode blocked until `SEC-02` is resolved | TASK-030 |
| R12 | Updates | No updater in MVP | Same | Manual installer updates in MVP; signed updater in TASK-024 | TASK-024 |

---

## 6. Phases and go/no-go criteria

### Phase 0 — Python prerequisites (no Tauri)
Make the backend runnable as a desktop worker from any path, with clean shutdown and real readiness.
Tasks: `TASK-001`..`TASK-006`. Output: executable sidecar on Windows and Linux that starts with `IRIS_*`, answers `/health`, shuts down cleanly and leaves no orphans nor writes outside the data dir.

Status (2026-12-25): `TASK-001`..`TASK-004` and `TASK-006` completed and verified locally; `TASK-005` has a Windows build + local smoke test and a Linux CI job (local Linux build and clean-VM smoke without Python pending).

### Phase 1 — Tauri PoC (shell go/no-go)
Tasks: `TASK-010`..`TASK-013`. Output: minimal desktop app that opens the real UI, supervises the worker and exits without orphans, with a metrics report.

### Phase 2 — Packaging and optimization
Tasks: `TASK-020`..`TASK-024`. Output: installers that install on clean Windows and Linux machines, requirements documentation and a documented decision on hot paths.

### Phase 3 — Product (optional)
Tasks: `TASK-030`, `TASK-031`. Output: secure remote viewer mode and signed distribution if the business requires it.

### 6.1 MVP go/no-go criteria (`TASK-013`)

Tentative accepted thresholds; recalibrated after the first measurement without relaxing functional criteria:

| Criterion | Threshold | How it is measured |
|---|---|---|
| Shell + WebView at rest (no worker) | ≤ 250 MB RSS | Sum of shell/WebView processes |
| Full stack at rest (shell + worker with preloaded model) | ≤ 1.5 GB RSS | Sum of all processes (reference: `DEPLOYMENT.md` estimates 1.5–2.5 GB on server) |
| Warm start until usable UI | ≤ 15 s | Timestamp spawn → navigation completed |
| First start (no OS cache) | ≤ 30 s | Same, on a freshly installed VM |
| Recovery after killing worker | ≤ 5 s | `Stop-Process`/`kill -9` → `/health` 200 and UI working |
| Orphans after 20 open/close cycles | 0 | `Get-Process`/`pgrep` |
| Windows installer | ≤ 1 GB (tentative) | Artifact size; if exceeded, run TASK-022 before continuing |
| Processed video playback | OK on Windows and Linux | Manual/E2E test in TASK-020 |

Functional (mandatory): window with usable UI, MJPEG stream visible, video and image analysis complete, clean exit with no orphans, recovery after crash, second instance focuses the first.

Rule: if functional criteria fail or startup/RAM/installer thresholds are not met after a trimming iteration (`TASK-022`), do not move to Phase 2; document why and decide between adjusting scope or rethinking (e.g. staying as a web server).

---

## 7. Open questions for later phases

- Does remote mode stay in the product roadmap or is it decided after the MVP?
- Is `SEC-02` (auth) prioritized in parallel with Phase 1 to unblock `TASK-030`?
- Who owns the Windows signing certificate (OV/EV) and on what timeline?
- Do AppImage and macOS/ARM come after the MVP? (out of scope today)
- What is the desktop retention policy for generated media (currently unbounded, same as server)?

---

## 8. Related documentation

- [TASKS.md](TASKS.md) — operational backlog, `TASK-###` items with criteria and verification.
- [General audit 2026-12-24](audits/2026-12-24-general-audit.md) — findings `BUG-04`, `SEC-02`, `PERF-01`, `PERF-02`, `PERF-04`, etc.
- [DEVELOPER.md](DEVELOPER.md) — current backend architecture.
- [CONFIGURATION.md](CONFIGURATION.md) — current environment variables.
