# Tasks — Iris System Detector IA

Operational backlog of the project. The desktop application design (Tauri v2) is in [DESKTOP_DESIGN.md](DESKTOP_DESIGN.md); quality and security findings are in [audits/README.md](audits/README.md).

## How to use this document

- **Source of truth for planned work.** Each task has a stable ID (`TASK-###`) that never changes; only its status changes.
- **States**: `Now` (in progress; WIP max 3–5), `Next`, `Later`, `Blocked`, `Done`.
- **Entry rule**: a task does not move to `Now` without acceptance criteria and a verification command.
- **Update rule**: status is updated in the same PR that resolves the task; when closed, link the PR/commit in the card.
- **Origin**: audit IDs (`SEC-xx`, `BUG-xx`, `PERF-xx`, etc.) are not duplicated here; if a task touches one, it is noted in `Origin` and the finding keeps its own tracking in the audit.
- **Detail**: the cards in this document are the complete source for acceptance and verification; the design document explains the rationale.

### Summary

| State | Tasks | Count |
|---|---|---|
| `Now` | TASK-005 | 1 |
| `Next` | TASK-010, TASK-011, TASK-012, TASK-013, TASK-032, TASK-033, TASK-034, TASK-035, TASK-036, TASK-037 | 10 |
| `Later` | TASK-020, TASK-021, TASK-022, TASK-023, TASK-024, TASK-030 | 6 |
| `Blocked` | TASK-031 (missing signing certificate) | 1 |
| `Done` | TASK-001, TASK-002, TASK-003, TASK-004, TASK-006 | 5 |
| **Total** | | **23** |

### Quick index

| ID | Task | Phase | State | Depends on |
|---|---|---|---|---|
| TASK-001 | Create design documentation and backlog | 0 | Done | — |
| TASK-002 | Environment configuration and decoupled paths | 0 | Done | — |
| TASK-003 | Worker entrypoint, clean shutdown and stdin watchdog | 0 | Done | TASK-002 |
| TASK-004 | Startup readiness and model preload | 0 | Done | TASK-002, TASK-003 |
| TASK-005 | Reproducible sidecar build (Windows/Linux) | 0 | Now | TASK-002, TASK-003, TASK-004 |
| TASK-006 | Cross-platform camera detection | 0 | Done | TASK-002 |
| TASK-010 | Tauri v2 scaffold in `desktop/` | 1 | Next | — |
| TASK-011 | Rust worker supervisor | 1 | Next | TASK-003, TASK-005, TASK-010 |
| TASK-012 | UI navigation and error states | 1 | Next | TASK-010, TASK-011 |
| TASK-013 | PoC metrics and go/no-go decision | 1 | Next | TASK-011, TASK-012 |
| TASK-020 | Windows/Linux installers and CI | 2 | Later | TASK-013 (go) |
| TASK-021 | User data, migration and diagnostics | 2 | Later | TASK-002, TASK-020 |
| TASK-022 | Runtime trimming, size and startup | 2 | Later | TASK-005, TASK-013 |
| TASK-023 | Rust hot-path gate | 2 | Later | TASK-013, TASK-022 |
| TASK-024 | Tray, auto-start and updater (deferred) | 2 | Later | TASK-020 |
| TASK-030 | Hybrid remote mode | 3 | Later | `SEC-02`, TASK-012 |
| TASK-031 | Windows code signing (deferred) | 3 | Blocked | Signing certificate |
| TASK-032 | Fix live camera detection/opening on laptop | 1 | Next | `BUG-13`, TASK-006 |
| TASK-033 | Fix mobile responsive UI | 1 | Next | `BUG-14` |
| TASK-034 | Async, failure-tolerant image analysis on VPS/mobile | 1 | Next | `BUG-15` |
| TASK-035 | Investigate UI testing skills and final evaluation criteria | 1 | Next | `CI-04` |
| TASK-036 | Model information card in the interface | 1 | Next | — |
| TASK-037 | Unified, accessible button system across all views | 1 | Next | — |

---

## Now (WIP ≤ 5)

### TASK-005 — Reproducible sidecar build (Windows and Linux)

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | New; related `PERF-04` |
| Size | L |
| State | Now |
| Depends on | TASK-002, TASK-003, TASK-004 |
| Owner | — |
| Verification | 2026-12-25 — Windows build OK (`dist/iris-worker/iris-worker.exe`, 683.8 MB); smoke with `/health` (`ready=true`, `preload=ok`), `/` 200, `/static/css/custom.css` 200 and shutdown 202/code 0. Linux CI (`sidecar-smoke` in PR #24, run 51848708406) green: `dist/iris-worker` artifact 783 MB, `/health` `ready=true` with `database=ok` and `models=ok`, shutdown OK. Pending: local Linux build, startup time measurement and clean-VM smoke without Python. |

**Acceptance criteria**
- Build script (e.g. `scripts/build_sidecar.ps1` and `.sh`, or a PyInstaller spec in `desktop/`) produces `--onedir` on both OSes.
- Includes: Python code, `templates/`, read-only static assets (`css/`, `js/`, `fonts/`), pre-exported OpenVINO models, `imageio-ffmpeg` ffmpeg binary, native OpenVINO libraries and model metadata. Excludes: Jupyter/pandas/matplotlib/dev, `venv/`, `.env`, DB, sample media and `build new interface/`.
- Artifact in `desktop/binaries/` or `dist/` (gitignored); size and startup time recorded in the PR.
- Smoke test on a clean VM without Python installed: starts with `IRIS_DATA_DIR`, `IRIS_MODELS_DIR` and `IRIS_PORT` and `/health` returns 200.
- Automated smoke test in CI (at least Linux; Windows in the desktop workflow).

**Verification**
- Windows: `$env:IRIS_DATA_DIR="$env:TEMP\iris-data"; $env:IRIS_PORT="8765"; .\dist\iris-worker\iris-worker.exe` (indicative name) + `curl.exe -s http://127.0.0.1:8765/health`.
- Linux: `IRIS_DATA_DIR=/tmp/iris-data IRIS_PORT=8765 ./dist/iris-worker/iris-worker` + `curl -s http://127.0.0.1:8765/health`.
- VM without Python: starts and does not write to the installation directory.
- Size: `Get-Item ... | Select Length` / `du -sh dist/`.

---

## Next

### TASK-010 — Tauri v2 scaffold in `desktop/`

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New |
| Size | S |
| State | Next |
| Depends on | — |
| Owner | — |

**Acceptance criteria**
- Structure `desktop/src-tauri/` (Rust crate, `tauri.conf.json`, `capabilities/`, icons) and `desktop/ui/` (local splash).
- Stable `bundle.identifier` defined; `frontendDist` points to `../ui`; `withGlobalTauri: false`; devtools only in debug.
- Minimal `capabilities` (`core:default` and essentials); no `shell`/`fs`/`process` permissions for the frontend.
- `tauri-plugin-single-instance`: second instance focuses the first and exits.
- `cargo tauri dev` opens the splash; `cargo tauri build` produces a release executable.

**Verification**
- `cargo install tauri-cli --version "^2" --locked` (once) or `npx @tauri-apps/cli@^2`.
- `cd desktop/src-tauri && cargo tauri dev` shows the splash; `cargo tauri build` succeeds.
- Review `desktop/src-tauri/capabilities/*.json` and `tauri.conf.json`.
- Launch the binary twice: only one window/instance.

### TASK-011 — Rust worker supervisor

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New |
| Size | L |
| State | Next |
| Depends on | TASK-003, TASK-005, TASK-010 |
| Owner | — |

**Acceptance criteria**
- Picks a free port on `127.0.0.1`, generates a random token, resolves paths (`resource_dir`, `app_local_data_dir`), creates the data layout and launches the sidecar (release) or the venv Python (debug, `IRIS_DEV_PYTHON`) with the full `IRIS_*` contract and `cwd=<data>`.
- No console window on Windows (`CREATE_NO_WINDOW`); stdout/stderr to `<data>/logs/worker.log` with rotation; first error is not lost if the worker dies before opening the port.
- Waits on `/health`: 200 → "ready" event to the UI; 503 → shows `checks`; 90 s timeout → error.
- Supervision: if the child dies, backoff 1/2/4 s, max 3 attempts in 5 min; counter resets after 5 min stable; "restarting" state visible; "Retry" button resets counters.
- Shutdown: `POST /internal/shutdown` with token → close stdin → wait 5–8 s → Job Object / group kill. Never restart during intentional shutdown.
- Windows: Job Object with `KILL_ON_JOB_CLOSE` assigned to the child. Linux: `process_group(0)` and group kill.

**Verification**
- Kill worker (`Stop-Process -Name iris-worker -Force` / `kill -9`) → restart and `/health` 200 in ≤ 5 s; UI recovers.
- Crash loop (e.g. invalid binary path) → stops after 3 attempts and shows error.
- 20 open/close window cycles → `Get-Process iris-worker` / `pgrep -af iris-worker` empty.
- `<data>/logs/worker.log` has content after a simulated failure.

### TASK-012 — UI navigation and error states

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New |
| Size | M |
| State | Next |
| Depends on | TASK-010, TASK-011 |
| Owner | — |

**Acceptance criteria**
- Once `ready`, the window navigates to `http://127.0.0.1:<port>/` (`WebviewUrl::External`) and shows the real UI (landing, video, image, live, history, logs).
- UI states: startup (splash with status), error with detail and actions "Retry", "Open logs", "Copy diagnostics"; indicator when the worker is restarting.
- Navigation allowlist: only the local worker origin (or the remote host configured in Phase 3); disallowed destinations are blocked or opened in the OS browser if external.
- `window.open('/static/videos/...')` and `/static/images/...` from `logs.js` work inside the app (same window or trusted Tauri window), without opening a browser.
- External links (`target="_blank"`) open in the system browser.

**Verification**
- Manual on Windows and Linux: walk through all 8 views, analyze video and image, open a video from history, check the external contributors link.
- Simulate worker down at startup: error splash with actions appears; "Retry" starts it again.
- Confirm remote content (if testing an external URL) has no access to `window.__TAURI__`/IPC.

### TASK-013 — PoC metrics and go/no-go decision

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New |
| Size | S |
| State | Next |
| Depends on | TASK-011, TASK-012 |
| Owner | — |

**Acceptance criteria**
- Reproducible script/checklist recording: cold and warm startup to usable UI, shell+WebView RSS at rest, full stack RSS at rest and under load (1 live stream + 1 video analysis), recovery time, artifact size and 0 orphans after 20 cycles.
- Comparison against the current baseline (browser + local server) on the same machine.
- Report in the PR and explicit go/no-go decision against the thresholds in [DESKTOP_DESIGN.md §6.1](DESKTOP_DESIGN.md#61-mvp-gonogo-criteria-task-013); if no-go, reason and next action.

**Verification**
- Windows (example): sum `WorkingSet64` of `iris-desktop`, `iris-worker` and `msedgewebview2` processes.
- Linux (example): `ps -o rss= -p $(pgrep -d, -f 'iris-worker|WebKitWebProcess|iris-desktop') | awk '{s+=$1} END {printf "%.0f MB\n", s/1024}'`.
- Startup timestamps in `shell.log`.

### TASK-032 — Fix live camera detection and opening on laptop

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | `BUG-13` (audit [AUD-2026-12-25-01](audits/2026-12-25-production-bugs-live-mobile-image.md)); related `BUG-11`, `PERF-01`, TASK-006 |
| Size | M |
| State | Next |
| Depends on | TASK-006 |
| Owner | — |
| Verification | Pending — requires tests, a laptop test with a physical webcam and user approval as last evaluator (audit annex A). |

**Acceptance criteria**
- `LiveStreamDetector.start()` opens local sources with an OS-specific backend and fallback (`DSHOW→MSMF/ANY` on Windows, `V4L2→ANY` on Linux, `AVFOUNDATION→ANY` on macOS), always releasing the capture when an open fails.
- `detect_cameras`/`GET /live/cameras` respond in a bounded time without accumulating orphan threads or returning `[]` when a camera was already detected; the result is reflected in the UI.
- `POST /live/start` runs camera opening/model loading off the event loop and returns a clear reason when it cannot open the camera.
- `live.html` and `stream.html` populate the selector from `/live/cameras`, keep camera 0 as fallback and show clear error/retry states.
- `DEPLOYMENT.md` and the user manual document that Docker Desktop on Windows has no webcam passthrough and that local use must be native/desktop sidecar.

**Verification**
- `pytest tests/test_cameras.py tests/test_live_stream.py` (backend/fallback, capture release, non-blocking endpoint and errors).
- Manual laptop test with a webcam: start live, see feed, stop and start again without restarting the server; `/live/cameras` lists the camera.
- **User final approval** on their laptop per audit annex A checklist; record date/commit/evidence in this card before moving to `Done`.

### TASK-033 — Fix mobile responsive UI

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | `BUG-14` (audit [AUD-2026-12-25-01](audits/2026-12-25-production-bugs-live-mobile-image.md)); related `PERF-06` |
| Size | M |
| State | Next |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-25 — Implemented: `npm run build` OK; `pytest tests/ -q` (169 passed, 10 deselected); Playwright on desktop and `375x812`/`390x844`/`360x800` with no horizontal overflow or console/network errors, screenshots in `test-results/evidence/`; image, video, history and live (including legacy `/live`) flows verified with mocked APIs. Unified design with shared partials and components (`.app-shell`, `.app-header`, `.app-main`, `.page-title`, `.surface-card`, `.btn-primary`, `.field-label`, `.input-field`), single palette and dark states for previews/results/feed; valid dark E2E fixture replaces the white PNG. 2026-12-26 — Polish: tool headings reduced to 48 px on desktop, header/footer use the custom SVG brand mark, unified copy and semantic HTML (landmarks, fieldset/legend, tables with caption/scope, `<button>` dropzones, `<dialog>` modals); evidence and E2E suite refreshed. 2026-12-26 — Unified button system across all views with 44 px height/10 px radius and 36 px/8 px geometry, 44 px form controls, 36/44 px header action, 44/36 px `.modal-close`, 36 px ghost `.model-info-trigger` and 16 px-radius dropzone; E2E button spec (24 tests) and responsive without overflow on desktop and 390x844. 2026-12-27 — Current verification: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) and `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; details in [TESTING.md](TESTING.md). Pending: real mobile/VPS test and user final approval (annex A); remains in `Next`. |

**Acceptance criteria**
- Responsive utilities added in `static/css/custom.css` (`.metrics-grid`, `.class-cards-grid`, `.modal-cards-grid`) and all inline `gridTemplateColumns` removed from `images.js`, `video.js`, `stream.js` and `logs.js`.
- Mobile-first templates in `images`, `video`, `stream`, `logs`, `terminal_logs`, `contributing`, `index` and `live`: scaled paddings/headers/headings (`px-4 md:px-grid-margin`, `h-16 md:h-20`, `text-[28px] md:text-display-lg`), accessible result buttons and tables with `min-w` inside their horizontal-scroll wrapper.
- `live.html` is integrated into the responsive Tailwind/JS system or has complete responsive styles with no fixed widths.
- `static/css/tailwind.css` regenerated (`npm run build`).

**Verification**
- `npm run build` succeeds and `pytest tests/ -q`.
- Playwright/direct verification at `375x812`, `390x844` and `360x800`: `document.documentElement.scrollWidth <= window.innerWidth`, no console/network errors and visible/clickable controls on all views.
- Desktop + mobile screenshots attached and a real mobile test against VPS.
- **User final approval** per audit annex A checklist; record evidence before moving to `Done`.

### TASK-034 — Async, failure-tolerant image analysis on VPS/mobile

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | `BUG-15` (audit [AUD-2026-12-25-01](audits/2026-12-25-production-bugs-live-mobile-image.md)); related `PERF-01`, `BUG-05` |
| Size | L |
| State | Next |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-27 — Implemented: `POST /analyze-image` responds `202 {task_id}`; `run_image_analysis_task` runs detector loading, inference and persistence in the background with state/progress in `TASKS` (`queued`/`processing`/`completed`/`failed`, progress 10/40/80/100), semaphore with a 30 s timeout (`IMAGE_TASK_ACQUIRE_TIMEOUT`), temp cleanup in `finally`, and `X-Idempotency-Key` returns the same `task_id`. `images.js` uses `AbortController`, polling of `/tasks/{task_id}` with transient retries (max 3), pause/resume with `visibilitychange`, stop on 404/failure, 180 s overall timeout and guaranteed loading/progress cleanup; `images.html` adds an accessible progress bar/status. Optional image-model preload was evaluated and left disabled by default to avoid adding RAM/startup cost to the already preloaded video model (the detector is cached per model after first load). Docs: `docs/es/API.md`, `docs/en/API.md`, `DEPLOYMENT.md` (Nginx: `client_body_timeout 300s` and proxy timeouts), `USUARIO.md`/`USER_MANUAL.md`. Local QA: `pytest tests/test_image.py tests/test_upload_security.py tests/test_dynamic_models_api.py -q` → 58 passed; `pytest tests/ -q` → 180 passed, 10 deselected, 6 warnings; `npm run build` OK with no `tailwind.css` changes; headless E2E 108 passed, 0 failed (5 new in `e2e/image-async.spec.js`). Pending: real mobile/VPS upload test with slow network and user approval (annex A); remains in `Next`. |

**Acceptance criteria**
- `POST /analyze-image` validates/saves the temp file and responds `202 {task_id}`; inference and persistence run in the background with state/progress in `TASKS`, semaphore acquired with a timeout inside the task and temp cleanup in `finally`.
- Detector/model loading happens off the event loop; optional default-model preload is evaluated.
- `images.js` uses `AbortController` for upload and polling, `X-Idempotency-Key`, polling of `/tasks/{task_id}` with retries tolerant to transient timeouts, `visibilitychange` handling, stop on 404/failure, overall timeout with clear message and `showLoading(false)` guaranteed.
- `images.html` shows a progress/status bar; non-JSON responses (nginx 502/504) produce a useful message.
- `docs/es/API.md`, `docs/en/API.md`, `tests/test_image.py`, `tests/test_upload_security.py` and the Nginx configuration documented in `DEPLOYMENT.md` are updated.

**Verification**
- `pytest tests/test_image.py tests/test_upload_security.py -q` (success, failure, temp cleanup, idempotency and concurrency).
- Real image upload (including a large one) from mobile against VPS with simulated slow network: visible progress, never stuck in “Procesando…”, correct result/history and retry without duplicates.
- **User final approval** per audit annex A checklist; record evidence before moving to `Done`.

### TASK-035 — Investigate UI testing skills and define user final evaluation

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | `CI-04` (audit [AUD-2026-12-25-01](audits/2026-12-25-production-bugs-live-mobile-image.md)); related `BUG-13`, `BUG-14`, `BUG-15` |
| Size | M |
| State | Next |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-25 — Implemented: guide and commands in `docs/es/TESTING.md` and `docs/en/TESTING.md`; Playwright E2E suite (`navigation`, `consistency`, `responsive`, `flows`, `accessibility`) with a visible window by default, `slowMo`, timeouts and watchdog; `node scripts/run_e2e.mjs` green (56 tests). 2026-12-26 — `frontend-design` and `frontend-design-deslop` skills installed and used together with `impeccable`, `playwright-cli`, `test-driven-development`, `verification-before-completion` and `code-review`; suite expanded to 63 tests (`model-info.spec.js`, home page with large 3+2 bento grid, centered hero, larger animated icons and mobile stacking, dropzone focus, heading hierarchy, decorative icons with `aria-hidden`, table caption/scope and native `<dialog>` modals). 2026-12-26 — Suite expanded to 99 tests with `e2e/buttons.spec.js` (24 tests: geometry, contrast, focus, disabled, toggle, stable loading, double click, copy, contributors and icons) and additions in `helpers`/`consistency`/`accessibility`/`flows`/`icons`/`model-info`; `npm run build` OK (`tailwindcss v4.3.2`); `node scripts/run_e2e.mjs --headless` 99 passed, 0 failed, 0 omitted (2.3m) and `node scripts/run_e2e.mjs` 99 passed, 0 failed, 0 omitted (4.7m); `pytest` 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); DEF-1 detected and fixed before the final rerun; evidence regenerated and logs `final-e2e-headless-r2.log`/`final-e2e-headed-r2.log`. 2026-12-27 — Current verification: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) and `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; details in [TESTING.md](TESTING.md). Pending: explicit user confirmation of the criteria and approval checklist; remains in `Next`. |

**Acceptance criteria**
- Investigate available environment skills/tools (`impeccable`, `playwright-cli`, browser MCPs or others) and document in `docs/es/TESTING.md` and `docs/en/TESTING.md` which to use, with reproducible commands and examples.
- The agent can run the app directly and automatically detect: console errors/failed requests, horizontal overflow/overlaps on mobile viewports, critical functional flows and basic accessibility checks.
- Mandatory evidence per UI change: desktop+mobile screenshots, automated check results, console/network without errors and completed functional flow; Playwright E2E tests added for critical flows.
- Document the **user final acceptance criteria as last evaluator** (checklist per finding, scenarios and approval record, linked to audit annex A) and make it mandatory to close UI/live/image tasks.

**Verification**
- Follow the documented guide on a sample view and provide the evidence generated by the agent.
- `npx playwright test` (or documented command) runs the critical flows.
- The user reviews and explicitly confirms the criteria and approval checklist.

### TASK-036 — Model information card in the interface

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New; related to TASK-033, TASK-035 |
| Size | M |
| State | Next |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-26 — Implemented: `src/detection/model_info.py` returns Spanish cards for curated models and a fallback for new models; `/models` adds `details[name].info` additively; accessible `<dialog>` modal with focus management, Escape/overlay close and focus return in Image, Video and Stream; `model-info.js` centralizes `/models` loading and shows summary, groups, alerts with risk and recommendation. New unit tests in `tests/test_model_info.py` and `tests/test_dynamic_models_api.py`; E2E in `e2e/model-info.spec.js` and screenshots in `test-results/evidence/` (`flow-model-info-desktop.png`, `flow-model-info-mobile.png`). 2026-12-26 — Regression verified with no backend changes: `.\venv\Scripts\python.exe -m pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed; full suite 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); `/models` contract unchanged; `model-info.spec.js` included in the 99-test suite. 2026-12-27 — Current verification: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) and `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; details in [TESTING.md](TESTING.md). Pending: user evidence review and explicit approval; remains in `Next`. |

**Acceptance criteria**
- `/models` keeps its current keys and adds `details[name].info` without internal paths or dataset descriptions.
- The four bundled models have curated cards (purpose, detections, alerts with risk and recommendation); a new hot-discovered model gets a generated card.
- Image, Video and Stream show a **Ver detalles del modelo** button under the selector, a summary of the active model and a native `<dialog>` modal with button, Escape and overlay close, initial focus and focus return to the trigger.
- The modal updates when the model changes; if `/models` fails, the selector and button show an understandable degraded state.
- E2E covers open/close on desktop and mobile, model switching, a mocked dynamic model and no overflow; accessibility has no decorative icons missing `aria-hidden`.

**Verification**
- `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q`.
- `npm run build` and `node scripts/run_e2e.mjs --headless` (includes `e2e/model-info.spec.js`).
- Review `test-results/evidence/flow-model-info-desktop.png` and `flow-model-info-mobile.png`; explicit user approval before moving to `Done`.

### TASK-037 — Unified, accessible button system across all views

| Field | Value |
|---|---|
| Phase | 1 |
| Origin | New; related to TASK-033, TASK-035, TASK-036 |
| Size | M |
| State | Next |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-26 — Implemented: button tokens (color, geometry and focus) and system in `static/css/layout.css`, `static/css/source.css` and `static/css/tailwind.css`; `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger` and `.btn-danger-soft` variants; `.btn-sm`, `.btn-icon` and `.btn-toggle` modifiers with `[aria-pressed="true"]`; 44 px height/10 px radius and 36 px/8 px geometry; 18/16 px icons; hover/active only without `disabled`/`aria-disabled`; single 2 px solid `#ff8c00` focus-visible with 2 px offset; danger hover `#b91c1c` (6.47:1 with white) and primary `#ff8c00` with `#111415` (7.93:1); strengthened secondary (background 0.10/border 0.20, hover 0.16/0.30); inputs/selects at 44 px; header action 36/44 px; `.modal-close` 44/36 px; `.model-info-trigger` ghost at 36 px; `.dropzone` 16 px radius; focus on checkbox/range; `static/fonts/fonts.css` moves `.material-symbols-outlined` into `@layer components` so `text-*` utilities work (DEF-1 resolved); `--text-label-xs`/`--font-label-xs` defined, dead tokens removed and `--color-on-primary` added. Templates/JS: Contributors without fake buttons (`span.btn-*` removed, non-interactive `.card-cta`); accessible class toggle (`role=group`, `aria-label="Vista de clases"`, `aria-controls="cards-detail-content"`, initial `aria-pressed` and no class swapping); row actions with `btn-primary btn-sm`, `btn-secondary btn-sm btn-icon` and `btn-danger-soft btn-sm btn-icon`; `{ }` button replaced by `data_object` icon; “Cerrar” and “Filtrar” as secondary; loading with stable width (≤1 px), `aria-busy`, `disabled`, spinner and restore on success/error; double submit blocked in stream/live; copy with single state, `role=status aria-live=polite` announcement and disabled while loading/error; dropzone copy “seleccionar”; “Ver clases” instead of “Ver Cards”. QA: `npm run build` OK (`tailwindcss v4.3.2`); `node scripts/run_e2e.mjs --headless` → 99 passed, 0 failed, 0 omitted (2.3m); `node scripts/run_e2e.mjs` (visible window) → 99 passed, 0 failed, 0 omitted (4.7m); `pytest` 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed with `/models` contract intact and no backend changes; new `e2e/buttons.spec.js` with 24 tests; additions in helpers/consistency/accessibility/flows/icons/model-info; DEF-1 detected and fixed before the final rerun; `test-results/evidence/` regenerated (39 screenshots, 11 button-state ones, e.g. `buttons-states-hover-danger-desktop.png`, `buttons-states-loading-stream-desktop.png`, `buttons-states-selected-modal-mobile.png`, `buttons-states-focus-contributors-desktop.png`); logs `final-e2e-headless-r2.log` and `final-e2e-headed-r2.log`. 2026-12-27 — Corrective pass: all 6 final-review observations closed (`navigator.clipboard` guard in `logs.js`/`terminal_logs.js` with no `alert()` in copy, showing “No se pudo copiar al portapapeles.” visibly and via `role=status` with the button enabled; `#video-dropzone` without `rounded-xl` and `.dropzone` without `!important`, with the icon safeguard comment and DEF-1 resolved; legacy Live focus `#startBtn`→`#stopBtn`→`#startBtn` with return on failure and no focus stealing; dropzone copy asserted; History/Logs empty states outside the scroller and visible at 390 px; shared constants in `e2e/fixtures.js`). Final QA: `npm run build` OK; `pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings; `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed with no backend changes and `/models` contract intact; `node scripts/run_e2e.mjs --headless` → 102 passed, 0 failed, 0 omitted (2.9m, exit 0, log `final-e2e-headless-r3.log`); `node scripts/run_e2e.mjs` → 102 passed, 0 failed, 0 omitted (5.0m, exit 0, log `final-e2e-headed-r3.log`); `e2e/buttons.spec.js` 27 tests; `test-results/evidence/` regenerated with 42 screenshots (new `buttons-copy-error-desktop.png`, `buttons-empty-history-mobile.png`, `buttons-empty-terminal-logs-mobile.png`). 2026-12-27 — Final notes: `terminal_logs.js` no longer calls `setLogsEmpty(false)` at the start of `loadLogs`, so the empty state does not flicker with auto-refresh and a slow API (manual 3.2 s + E2E test); `e2e/fixtures.js` has no unused keys (`ghostMutedFg`, `onSurface`, `toggleSelectedHoverBg` consumed) and `BUTTON_METRICS.dropzone.radius = 16` with 16 px radius asserted on `#dropzone-zone`/`#video-dropzone`; final QA: `npm run build` OK; `pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings; focused 13 passed with no backend changes and `/models` contract intact; `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, exit 0, log `final-e2e-headless-r4.log`); `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, exit 0, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; `test-results/evidence/` regenerated with 42 screenshots (timestamps 27/12/2026 16:46–16:51, no new names). Pending: evidence review and explicit user approval; remains in `Next`. |

**Acceptance criteria**
- Single set of button tokens and variants (`primary`, `secondary`, `ghost`, `danger`, `danger-soft`) and modifiers (`btn-sm`, `btn-icon`, `btn-toggle`) shared by all views; 44 px height/10 px radius (compact 36 px/8 px) geometry and 18/16 px icons; AA contrast on primary and danger hover; single 2 px `#ff8c00` focus-visible with 2 px offset; hover/active only without `disabled`/`aria-disabled`.
- Form controls at 44 px, header action 36/44 px, `.modal-close` 44/36 px, `.model-info-trigger` ghost 36 px and 16 px-radius dropzones; checkbox and range with visible focus.
- Contributors without fake buttons or nested interactive controls (non-interactive `.card-cta`); accessible class toggle with `role=group`/`aria-pressed`; compact row actions with `data_object` icon instead of `{ }`; “Cerrar”/“Filtrar” as secondary; “Ver clases” instead of “Ver Cards” and dropzone copy “seleccionar”.
- Loading states with stable width (≤1 px), `aria-busy`, `disabled`, spinner and restore on success/error; double submit blocked in stream/live; copy with single “Copiado” state, `role=status aria-live=polite` announcement and disabled while loading/error.
- `e2e/buttons.spec.js` covers the contract (geometry, contrast, focus, disabled, toggle, stable loading, double click, copy, contributors and icons); `npm run build`, `pytest` and the full E2E suite green.

**Verification**
- `npm run build` and `.\venv\Scripts\python.exe -m pytest tests/ -q`.
- `node scripts/run_e2e.mjs --headless` and `node scripts/run_e2e.mjs` (visible window); review `test-results/evidence/buttons-states-*.png` and the current logs `test-results/final-e2e-headless-r4.log` / `test-results/final-e2e-headed-r4.log`.
- Explicit user approval before moving to `Done`.

---

## Later

### TASK-020 — Windows and Linux installers + CI

| Field | Value |
|---|---|
| Phase | 2 |
| Origin | New; related `PERF-05` |
| Size | L |
| State | Later |
| Depends on | TASK-013 with go decision |
| Owner | — |

**Acceptance criteria**
- GitHub Actions workflow (new, e.g. `.github/workflows/desktop.yml`) with Windows + Ubuntu 22.04 matrix: builds sidecar, runs Tauri build and publishes artifacts.
- Windows: unsigned x64 NSIS installer; document SmartScreen and publish SHA-256. Linux: x64 `.deb` with declared dependencies (`webkit2gtk-4.1`, GTK, `gstreamer1.0-libav`, required GStreamer plugins); `.rpm`/AppImage optional.
- Icons, product name, `bundle.identifier` and version aligned with `app.version`.
- Install/uninstall tested on a clean VM; user data is not deleted on uninstall (or documented).
- Smoke test: processed H.264 video playback and MJPEG feed on both OSes.

**Verification**
- `cargo tauri build` locally and in CI; download artifacts.
- Windows: `Get-Item desktop\src-tauri\target\release\bundle\nsis\*.exe | Select Name, @{n='MB';e={[math]::Round($_.Length/1MB,1)}}`.
- Linux: `dpkg-deb -I <file>.deb` (dependencies) and `du -h <file>.deb`.
- Clean VM Windows 10/11 and Ubuntu 22.04/24.04: install, open, analyze video, close.

### TASK-021 — User data, migration and diagnostics

| Field | Value |
|---|---|
| Phase | 2 |
| Origin | New |
| Size | M |
| State | Later |
| Depends on | TASK-002, TASK-020 |
| Owner | — |

**Acceptance criteria**
- Layout from [DESKTOP_DESIGN.md §4.6](DESKTOP_DESIGN.md#46-data-paths) verified on both OSes; effective path written to `shell.log`.
- First run creates DB and folders; optional import of an existing DB with prior backup and integrity check (`PRAGMA integrity_check`). Documented in the user manual.
- Clear warning/error if `IRIS_DATA_DIR` is on OneDrive, a network folder or a non-writable path.
- "Open data folder" action and log rotation.

**Verification**
- Windows: `%LOCALAPPDATA%\<identifier>` contains `storage/`, `media/`, `logs/`, `tmp/`.
- Linux: `${XDG_DATA_HOME:-~/.local/share}/<identifier>` likewise.
- Unit tests for path resolution and media-root deletion validation.

### TASK-022 — Runtime trimming, size and startup

| Field | Value |
|---|---|
| Phase | 2 |
| Origin | `PERF-04`, `PERF-02` |
| Size | M |
| State | Later |
| Depends on | TASK-005, TASK-013 |
| Owner | — |

**Acceptance criteria**
- Separate runtime `requirements` (or PyInstaller exclusion list) without Jupyter, notebooks, matplotlib/seaborn/plotly, pandas/polars, statsmodels or dev tools; remove duplicate OpenCV if applicable.
- Evaluate whether `torch` can be excluded at runtime once OpenVINO models are pre-exported and `.pt` is not loaded; if not possible, document it.
- Before/after metrics: installer size, RSS at rest and startup time. Test suite green and all 4 models working.

**Verification**
- `pytest tests/ -q`; inference smoke with `best.pt`, `gun_detector.pt`, `gun.pt` and `suspicious.pt` (or their OpenVINO equivalents).
- Compare `du`/`Get-Item` and RSS against TASK-013 values.

### TASK-023 — Rust hot-path gate

| Field | Value |
|---|---|
| Phase | 2 |
| Origin | New (decision gate) |
| Size | S |
| State | Later |
| Depends on | TASK-013, TASK-022 |
| Owner | — |

**Acceptance criteria**
- Profiling (CPU/time) that accepts or rejects candidates:
  1. Serving static assets/media through a Tauri custom protocol instead of FastAPI (only if it is a bottleneck).
  2. Worker priority/nice from the supervisor (optional).
  3. MJPEG/fan-out: **do not** move to Rust before fixing `BUG-04` in Python (single capture + latest-frame publish); moving it would require frames over IPC or moving inference too.
  4. Large uploads: resolve in Python by reading chunks to disk; does not require Rust.
- Decision documented (short ADR or note in `DESKTOP_DESIGN.md`) with data.

**Verification**
- Profiling report and PR review.
- If a candidate is implemented: regression tests and before/after metrics.

### TASK-024 — Tray, auto-start and updater (deferred)

| Field | Value |
|---|---|
| Phase | 2 |
| Origin | New (deferred) |
| Size | M |
| State | Later |
| Depends on | TASK-020 |
| Owner | — |

**Acceptance criteria (proposal; scope to be defined with product)**
- Hide to tray while keeping the worker alive; clean explicit quit.
- Optional per-user auto-start.
- Signed updater with stable channel and rollback.

**Verification**
- Manual tests per OS when prioritized.

### TASK-030 — Hybrid remote mode

| Field | Value |
|---|---|
| Phase | 3 |
| Origin | New; depends on `SEC-02` |
| Size | M |
| State | Later |
| Depends on | `SEC-02` resolved, TASK-012 |
| Owner | — |

**Acceptance criteria**
- Persistent Local/Remote selector; in Remote no sidecar is launched; HTTPS-only URL (or `localhost`); navigation restricted to the configured host; no Tauri IPC reachable; network/certificate error handling; login per the `SEC-02` mechanism.
- Document that live cameras in remote mode are the server's.

**Verification**
- Test with an invalid URL and an invalid certificate.
- Confirm remote view has no `window.__TAURI__`/IPC.
- E2E login flow against an authenticated server.

---

## Blocked

### TASK-031 — Windows code signing (deferred)

| Field | Value |
|---|---|
| Phase | 3 |
| Origin | New (deferred) |
| Size | S |
| State | Blocked — requires signing certificate (OV/EV) |
| Depends on | Code signing certificate |
| Owner | — |

**Acceptance criteria**
- Signed executables/installer; SmartScreen without unknown publisher warning; signing pipeline documented and protected (CI secrets).

**Verification**
- Valid `Get-AuthenticodeSignature` on a clean VM.

---

## Done

### TASK-001 — Create design documentation and backlog

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | New (documentation) |
| Size | S |
| State | Done |
| Depends on | — |
| Owner | — |

**Acceptance criteria**
- `docs/es/DISENO_ESCRITORIO.md`, `docs/en/DESKTOP_DESIGN.md`, `docs/es/TAREAS.md` and `docs/en/TASKS.md` created with the format and `TASK-001`..`TASK-031` items.
- Indexes `docs/es/README.md` and `docs/en/README.md` updated; English mirrors in sync.
- Valid relative links.

**Verification**
- PR review; check relative links and that both languages list the same tasks.

### TASK-002 — Environment configuration and decoupled paths

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | New (enables sidecar); related `PERF-05` |
| Size | M |
| State | Done |
| Depends on | — |
| Owner | — |
| Verification | 2026-12-25 — `pytest tests/test_config_and_paths.py`; isolated `IRIS_DATA_DIR` startup and safe deletion tested. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; CI checks green. |

**Acceptance criteria**
- Central configuration module reading `IRIS_HOST`, `IRIS_PORT`, `IRIS_DATA_DIR`, `IRIS_MODELS_DIR` and `IRIS_RESOURCE_DIR` with defaults reproducing current behavior (`0.0.0.0:8000` and repo paths when variables are undefined).
- Configurable `DB_PATH` (currently fixed to `src/storage/` in `src/storage/database.py`).
- `TEMPLATES_DIR`, `STATIC_DIR`, `VIDEOS_DIR`, `IMAGES_DIR` and `MODELS_DIR` derived from config. With `IRIS_DATA_DIR` set, DB, media, logs and temporaries go there and nothing is written to the repo or `resource_dir`.
- `/static/videos/<file>` and `/static/images/<file>` URLs are preserved (separate mounts: media from data dir, read-only assets from resources).
- Video/image deletion validates that the resolved path is inside `<data>/media`; rejects path traversal and legacy paths outside that directory.
- Mutable directories created on startup; upload temporaries under `<data>/tmp`.

**Verification**
- `.\venv\Scripts\python.exe -m pytest tests/ -q` (Windows) / `./venv/bin/python -m pytest tests/ -q` (Linux).
- Start with `IRIS_DATA_DIR=<temp>` and confirm no new files appear in `static/` or `src/storage/`.
- `docker compose up -d` + `curl http://localhost:8000/health` still works without `IRIS_*` variables.
- New test: `DELETE /history/{id}` with a tampered path returns an error and does not delete outside `<data>/media`.

### TASK-003 — Worker entrypoint, clean shutdown and stdin watchdog

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | New; related `PERF-01` (does not resolve it) |
| Size | M |
| State | Done |
| Depends on | TASK-002 |
| Owner | — |
| Verification | 2026-12-25 — `pytest tests/test_worker.py`: health, `/internal/shutdown` (401/404/202) and stdin EOF exit 0 in < 5 s. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; CI checks green. |

**Acceptance criteria**
- New thin entrypoint (e.g. `iris_worker.py` at the root) running Uvicorn programmatically: single process, `workers=1`, no `reload` or `debug`, host and port from `IRIS_HOST`/`IRIS_PORT`, `timeout_graceful_shutdown` 5–8 s.
- `POST /internal/shutdown`: disabled if `IRIS_SESSION_TOKEN` is unset; 401 with wrong token; 202 and clean shutdown (close active streams, release resources, `server.should_exit`) with correct token.
- Stdin watchdog: on EOF (shell closed the pipe or died) the same clean shutdown is triggered; daemon thread that does not block the event loop.
- On Linux, `SIGTERM` produces a clean exit with code 0. On Windows, no POSIX signal dependency.
- Token is never written to logs.

**Verification**
- Tests: start on a temporary port → `/health` 200; `POST /internal/shutdown` without token (401/404), with token (202) → process exits in < 5 s with code 0.
- Close the process stdin and confirm exit in < 5 s (Windows and Linux).
- After shutdown: `Get-Process iris-worker` / `pgrep -af iris-worker` returns nothing.
- `pytest tests/ -q`.

### TASK-004 — Startup readiness and model preload

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | `PERF-02` |
| Size | M |
| State | Done |
| Depends on | TASK-002, TASK-003 |
| Owner | — |
| Verification | 2026-12-25 — `pytest tests/test_readiness.py`; `/health` with `ready/pid/api_min`, preload and no runtime export tested. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; CI checks green. |

**Acceptance criteria**
- OpenVINO export moved to build/packaging: startup never exports models; if an `*_openvino_model/` folder is missing, the build fails or the model is marked unavailable.
- Default model preloaded in `lifespan` via `to_thread` (does not block the event loop). Class names loaded without instantiating the full `YOLO(pt)` when the OpenVINO `metadata.yaml` exists.
- `/health` adds `ready` (bool), `pid` and `api_min`; `ready=true` only when the server accepts traffic and the DB is ok. Missing model/critical disk still return 503 `degraded` with details in `checks`.
- Contract reflected in `DESKTOP_DESIGN.md` and in [API.md](API.md).

**Verification**
- Test: removing an `*_openvino_model/` folder does not trigger runtime export; `/health` reports the missing model.
- Measure time from spawn to `ready=true` on a clean start (used in TASK-013).
- `pytest tests/ -q` + `/health` tests (200/503).

### TASK-006 — Cross-platform camera detection

| Field | Value |
|---|---|
| Phase | 0 |
| Origin | `BUG-11` (V4L2 Linux-only), `SEC-05` (event loop blocking) |
| Size | S |
| State | Done |
| Depends on | TASK-002 |
| Owner | — |
| Verification | 2026-12-25 — `pytest tests/test_cameras.py` (per-OS backend mocked, capture release, endpoint timeout); no physical webcam in this environment. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; CI checks green. |

**Acceptance criteria**
- `detect_cameras` selects backend per OS: `CAP_V4L2` on Linux; `CAP_DSHOW` or `CAP_MSMF` on Windows.
- Runs off the event loop (`to_thread` or `def` handler) with a bounded timeout; always releases capture handles.
- `/live/cameras` responds in < 2 s even with no cameras.
- In remote mode (Phase 3) local enumeration is not used; documented.

**Verification**
- Tests with a mocked capture backend per OS.
- Manual: USB webcam detected on Windows; `/dev/video0` on Linux with user in `video` group.
- `Invoke-RestMethod http://127.0.0.1:8765/live/cameras` / `curl -s http://127.0.0.1:8765/live/cameras`.

---

## Related audit tasks (do not duplicate)

These tasks exist in the audit and are **not** marked resolved by the desktop project; they are referenced and may be prioritized in parallel:

- `BUG-04` — Concurrent MJPEG feed over a single capture handle (conceptual prerequisite for TASK-023).
- `SEC-02` — API without authentication: **resolved** in `src/auth.py` (operator/admin roles); unblocks TASK-030.
- `PERF-01` — Monolith and event loop blocking (TASK-003/006 avoid adding more blocking, they do not resolve it).
- `PERF-04` — Bloated `requirements.txt` (TASK-005/022 mitigate it in the desktop build).
- Uploads up to 300 MB in RAM — to be resolved in Python, outside this plan.

---

## Verification cheat sheet

```powershell
# Python (Windows)
.\venv\Scripts\python.exe -m pytest tests/ -q

# Sidecar in development
$env:IRIS_DATA_DIR="$env:TEMP\iris-data"; $env:IRIS_PORT="8765"
.\venv\Scripts\python.exe iris_worker.py
curl.exe -s http://127.0.0.1:8765/health

# RAM metrics (Windows, indicative names)
$names = 'iris-desktop','iris-worker','msedgewebview2'
Get-Process -Name $names -ErrorAction SilentlyContinue |
  Measure-Object WorkingSet64 -Sum |
  ForEach-Object { '{0:N0} MB' -f ($_.Sum/1MB) }

# Orphans / recovery (Windows)
Get-Process iris-worker -ErrorAction SilentlyContinue
Stop-Process -Name iris-worker -Force   # must restart on its own in <= 5 s
```

```bash
# Python (Linux)
./venv/bin/python -m pytest tests/ -q

# Sidecar in development
IRIS_DATA_DIR=/tmp/iris-data IRIS_PORT=8765 ./venv/bin/python iris_worker.py
curl -s http://127.0.0.1:8765/health

# RAM metrics (Linux, indicative names)
ps -o rss= -p $(pgrep -d, -f 'iris-worker|WebKitWebProcess|iris-desktop') \
  | awk '{s+=$1} END {printf "%.0f MB\n", s/1024}'

# Orphans / recovery (Linux)
pgrep -af iris-worker
kill -9 <pid>   # must restart on its own in <= 5 s
```

```bash
# Tauri (from desktop/src-tauri)
cargo tauri dev
cargo tauri build

# Installer / size
# Windows: Get-Item desktop\src-tauri\target\release\bundle\nsis\*.exe | Select Name, Length
# Linux:   du -h desktop/src-tauri/target/release/bundle/deb/*.deb
```
