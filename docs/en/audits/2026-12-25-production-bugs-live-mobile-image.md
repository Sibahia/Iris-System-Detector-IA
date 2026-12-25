# Production bug audit: live/camera, mobile responsive and image analysis

| Field | Value |
|-------|-------|
| ID | AUD-2026-12-25-01 |
| Date | 2026-12-25 |
| Audited commit | `8781651` (branch `feature/alejandro`) |
| Scope | `app.py`, `src/detection/live_stream.py`, `src/detection/image_detector.py`, `src/detection/model_registry.py`, `templates/`, `static/js/`, `static/css/`, `DEPLOYMENT.md`, `docker-compose.yml` and related tests |
| Method | Static review of the live/camera flow, `/analyze-image` pipeline, responsive styles/JS and VPS deployment configuration; review of issues reported on laptop and mobile/VPS |
| Limitations | No reproduction with a physical webcam in this session or against a real VPS; findings are documented with static evidence and the reported symptom. Final acceptance requires validation by the user (last evaluator) on real laptop and mobile devices |
| Status | **Open** — 4 findings (0 critical, 3 high, 1 medium, 0 low) |

---

## Executive summary

Three functional failures reported in real use are recorded, plus a quality gap for verifying the UI directly from the agent:

| ID | Finding | Severity | Task |
|----|---------|----------|------|
| `BUG-13` | Live/camera does not detect or fails to open the laptop webcam | 🟠 High | `TASK-032` |
| `BUG-14` | Mobile responsive design broken in several views (inline grids, desktop tokens and legacy `live.html`) | 🟠 High | `TASK-033` |
| `BUG-15` | Image analysis stays loading or fails intermittently on VPS/mobile | 🟠 High | `TASK-034` |
| `CI-04` | Missing investigation/standardization of UI testing skills that let the agent detect functional and visual failures | 🟡 Medium | `TASK-035` |

All findings are tracked as `Next` tasks in [TASKS.md](../TASKS.md). None may be marked `Resolved`/`Done` without passing automated verification **and** the user final acceptance criteria described in annex A.

---

## Findings

### `BUG-13` — Live/camera does not detect or fails to open the laptop webcam

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Category | `BUG` |
| Evidence | `templates/live.html:118-121`, `templates/stream.html` (`#cameraSelect`), `app.py:1383-1411`, `app.py:1473-1481`, `src/detection/live_stream.py:83-98`, `src/detection/live_stream.py:333-366`, `static/js/stream.js:78-98` |
| Related | `BUG-11`, `TASK-006`, `PERF-01` |

**Description.** The report states that on a laptop the live mode cannot use the camera, says it is not detected, or returns an error. Several causes combine in the code:

1. The UI has fixed camera options (indices 0 and 1) and never queries `GET /live/cameras`, so it does not know the machine's real cameras.
2. `GET /live/cameras` waits only 1.5 s for a sequential scan of up to 10 devices (`detect_cameras`). On Windows each DirectShow open can take longer; the endpoint returns `[]` even when the webcam exists and the scan thread keeps running in the background, potentially holding capture handles and accumulating scans.
3. Detection uses a per-OS backend (`CAP_DSHOW` on Windows), but `LiveStreamDetector.start()` opens `int` sources with `cv2.VideoCapture(self.source)` and no explicit backend; on Windows this may resolve to MSMF and fail or hang on the same camera. Open timeouts are also applied after opening the device.
4. `POST /live/start` is `async def` and calls `stream.start()` synchronously: camera opening and model loading/compilation block the event loop, freezing the request and the rest of the application.
5. In the UI, `stream.js` has no timeout and does not show the real reason when `success=false`; `live.html` still uses legacy styles and the fixed selector.
6. When running in Docker on a laptop, `docker-compose.yml` does not expose `/dev/video0`; Docker Desktop on Windows cannot access the host webcam. This must be documented as a deployment limitation, not confused with a code bug.

**Impact.** Live monitoring, a core system feature, is unusable on laptops with integrated/USB webcams, and one request can freeze the whole application.

**Recommendation.**

- Unify local opening with an OS-specific backend helper and fallback chain (`DSHOW→MSMF/ANY` on Windows, `V4L2→ANY` on Linux, `AVFOUNDATION→ANY` on macOS), always releasing the capture when an open fails.
- Bound/optimize `detect_cameras` so it does not leave orphan threads or return `[]` on timeout when a camera was already found; expose partial results or a short-lived cache.
- Run `stream.start()` off the event loop (`run_in_threadpool`/`asyncio.to_thread`) and return a concrete error message in `/live/start` when opening fails.
- Make `live.html`/`stream.html` populate cameras from `/live/cameras`, keep index 0 as fallback and show clear errors with a retry action.
- Document in `DEPLOYMENT.md`/user manual that Docker on Windows has no webcam passthrough and that local use must be native or through the desktop sidecar.
- Add backend/fallback, capture-release, non-blocking endpoint and bounded-scan tests.

---

### `BUG-14` — Mobile responsive design broken in several views

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Category | `BUG` |
| Evidence | `static/js/images.js:218-219`, `static/js/images.js:237`, `static/js/video.js:311-312`, `static/js/video.js:343`, `static/js/stream.js:143`, `static/js/logs.js:304`, `static/js/logs.js:345`, `templates/images.html:14-54`, `templates/logs.html:14-35`, `templates/terminal_logs.html:14-31`, `templates/stream.html:11-23`, `templates/live.html:105-190`, `templates/contributing.html:14-42`, `static/css/source.css:47-56` |
| Related | `PERF-06` (compiled frontend), `.opencode/plans/responsive-fix.md` (previous local plan, not applied) |

**Description.** On the VPS deployment tested from mobile the design is not compatible with small screens:

1. JavaScript writes `gridTemplateColumns` with fixed columns (up to 5–6) into metrics, classes and modals, overriding Tailwind responsive classes. At 360–390 px cards become unreadable or overflow.
2. Templates use desktop design tokens without mobile variants: `px-grid-margin` (40 px), `p-card-padding` (32 px), `text-display-lg` (64 px) and `stack-xl` (48 px). 64 px headings and 40 px side margins clip content; `body { overflow-x: hidden }` hides overflow instead of fixing it.
3. Fixed headers (`h-20`, logo + title + “Inicio” button with `px-8`) do not fit on mobile. This affects `images`, `video`, `logs`, `terminal_logs`, `stream`, `contributing` and `live`.
4. `live.html` has not been migrated to the responsive Tailwind system: it uses legacy styles, `.settings-row`, `.stream-grid`, fixed `300px` width and a 4-stat row without media queries.
5. The tables in `logs.html`/`terminal_logs.html` are inside `overflow-x-auto`, but without `min-w` the columns are squeezed on mobile.

**Impact.** The UI is unusable from mobile in the main views (image, video, stream/live, history, logs), blocking the remote VPS use case.

**Recommendation.**

- Create reusable responsive utilities in `static/css/custom.css` (e.g. `.metrics-grid`, `.class-cards-grid`, `.modal-cards-grid`) with breakpoints `640/768/1024` and remove all inline `gridTemplateColumns` assignments in `images.js`, `video.js`, `stream.js` and `logs.js`.
- Make templates mobile-first: `px-4 md:px-grid-margin`, `p-4 md:p-card-padding`, headers `h-16 px-4 md:h-20 md:px-grid-margin`, mobile-scaled headings (`text-[28px] md:text-display-lg`), adjusted footers/buttons, result actions in normal flow on mobile and floating from `md`.
- Migrate `live.html` to the consistent Tailwind/JS system (or give it full responsive styles) and remove fixed-size dependencies.
- Add `min-w` to tables inside their horizontal-scroll wrappers.
- Rebuild `static/css/tailwind.css` with `npm run build` and verify on real/emulated mobile viewports through Playwright.

---

### `BUG-15` — Image analysis stays loading or fails on VPS/mobile

| Field | Value |
|-------|-------|
| Severity | 🟠 High |
| Status | Open |
| Category | `BUG` |
| Evidence | `app.py:1009-1144`, `app.py:1053-1081`, `app.py:1056-1063`, `static/js/images.js:106-141`, `DEPLOYMENT.md` (Nginx `proxy_read_timeout`/timeouts block), `src/detection/image_detector.py:259-285` |
| Related | `PERF-01`, `BUG-05`, `.opencode/plans/mobile-fix.md` (previous local proposal, not applied) |

**Description.** On VPS deployments, adding an image in “Detectar imágenes” sometimes leaves the UI in “Procesando…” without ever showing a result, or fails. Identified causes:

1. `POST /analyze-image` keeps the HTTP request open for the whole inference and final response. `images.js` uses `fetch` without `AbortController`, timeout, polling or progress bar; if mobile/Safari, the proxy or the network drops the connection, the button stays locked indefinitely and the user does not know what happened.
2. `get_image_detector()` is called directly inside the `async` handler before `to_thread`; OpenVINO model loading/compilation and registry scanning happen on the event loop, freezing the application on the first request or when switching models. On a VPS CPU this can be noticeable.
3. The image semaphore allows only one analysis and uses `acquire(blocking=False)`: with concurrent users it immediately returns `503 Servidor ocupado` instead of queuing or retrying, perceived as an intermittent failure.
4. The frontend does not send `X-Idempotency-Key` even though the backend supports it; retries may duplicate work.
5. If nginx returns 502/504 (HTML), `resp.json()` fails and the user message does not explain the problem; there is also no recovery when returning to the tab (`visibilitychange`) or polling control.
6. On VPS the container has CPU/memory limits and the image model loads on the first request; cold load + synchronous request + mobile network makes timeouts worse.

**Impact.** The image analysis feature fails or appears hung frequently in production/VPS, especially from mobile and with multiple users, with no clear diagnosis for the operator or user.

**Recommendation.**

- Convert `/analyze-image` to the asynchronous pattern already used by video: validate/save the temp file and respond quickly `202 {task_id}`; run inference and persistence in `BackgroundTasks`/threadpool, tracking state/progress in `TASKS`, acquiring the semaphore with a timeout inside the task and cleaning up the temp file in `finally`.
- Move detector/model loading off the event loop inside the background task; consider optional default-model preload.
- In `images.js`, use `AbortController` for upload and polling, `X-Idempotency-Key`, polling of `/tasks/{task_id}` with retries tolerant to transient timeouts, `visibilitychange` handling, stop on 404/failure, an overall timeout with a clear message and `showLoading(false)` guaranteed on every path.
- Add a progress/status bar in `images.html` and parse non-JSON responses (502/504/nginx) to show a useful error.
- Review/update the VPS Nginx configuration (`client_max_body_size`, `proxy_read_timeout`, `proxy_send_timeout`, `client_body_timeout`) and document it.
- Update `tests/test_image.py` and the API docs for the new `202 + polling` contract.

---

### `CI-04` — Delegated UI verification: investigate testing skills and user acceptance criteria

| Field | Value |
|-------|-------|
| Severity | 🟡 Medium |
| Status | Open |
| Category | `CI` |
| Evidence | `docs/en/TESTING.md`, `static/js/`, `templates/`, issues reported on laptop/mobile that were not detected before deployment |
| Related | `BUG-13`, `BUG-14`, `BUG-15`; `TASK-035` |

**Description.** The camera, responsive and image-loading failures reached production/VPS without the agent being able to check them directly on the real UI. The project has no documented UI-testing workflow executed by the agent to automatically detect:

- console errors and failed requests;
- horizontal overflow, overlaps and clipped elements on mobile viewports;
- real functional flows (upload image and see result, start/stop live, navigate between views);
- basic accessibility (focus, labels, contrast, touch target sizes);
- visual regressions between changes.

In the OpenCode environment there are candidate skills to investigate and standardize: `impeccable` (UI/design audit and iteration) and `playwright-cli` (browser automation and tests), plus evaluating browser MCPs or other capture/inspection tools. Which one to use, how to record evidence and when a UI is considered approved is not yet defined.

**Impact.** UI regressions and broken flows go unnoticed until the user tests on laptop/mobile/VPS; detection and correction time increases and work depends exclusively on manual testing.

**Recommendation.**

- Investigate and document in `docs/en/TESTING.md` (and Spanish mirror) the available UI testing skills/tools, with a reproducible flow so the agent starts the app, navigates, takes screenshots and checks console/network/overflow automatically.
- Define mandatory evidence per UI change: desktop and mobile screenshots, automated check results, console without errors, no horizontal scroll, completed functional flow.
- Establish the **user final acceptance criteria as last evaluator** (see annex A): explicit checklist per bug/view, test circumstances and approval record; no UI task is closed without that sign-off.
- Create reproducible E2E tests (Playwright) for critical flows and run them in CI or as a documented local command.

---

## Remediation plan

| Phase | Goal | Findings | Verification |
|-------|------|----------|--------------|
| Phase 1 — Documentation | Record findings, tasks and UI/evaluation criteria | `BUG-13`, `BUG-14`, `BUG-15`, `CI-04` | Review of this document, audit indexes and tasks `TASK-032`–`TASK-035` |
| Phase 2 — Live/camera | Fix webcam detection and opening without blocking the event loop | `BUG-13` | `pytest tests/test_cameras.py tests/test_live_stream.py`, test on Windows laptop with webcam and user approval |
| Phase 3 — Responsive | Remove fixed inline grids, apply mobile-first and migrate `live.html` | `BUG-14` | `npm run build`; Playwright at `375x812` and `390x844` with no overflow; screenshots and user approval on mobile/VPS |
| Phase 4 — Async image | Move `/analyze-image` to async task + failure-tolerant polling | `BUG-15` | `pytest tests/test_image.py tests/test_upload_security.py`; real mobile image upload against VPS and user approval |
| Phase 5 — UI testing | Document skills, direct verification workflow and acceptance criteria | `CI-04` | Guide in `TESTING.md`, evidence generated by the agent and final checklist signed off by the user |

---

## Annex A — User final acceptance criteria (last evaluator)

The user acts as the **last evaluator** of UI/live/image changes. The agent must provide automated verification and evidence before requesting this review; the task only moves to `Resolved`/`Done` when the user explicitly confirms every block.

### A.1 Preconditions the agent must provide

- Tests and build green (`pytest`, `ruff` if applicable, `npm run build` if styles/templates were touched).
- Desktop and mobile screenshots (`375x812`, `390x844`, and at least one real mobile device if possible).
- Playwright results: no console errors, no failed requests, `scrollWidth <= innerWidth` on all views, controls visible and clickable.
- Logs/evidence of the real flow: camera started/stopped, image uploaded through to final result, controlled error states.
- List of known limitations (e.g. Docker on Windows without webcam passthrough).

### A.2 User checklist per finding

| Finding | Scenario evaluated by the user | Approval criterion |
|---------|-------------------------------|--------------------|
| `BUG-13` | On a laptop (Windows/Linux/macOS) with a webcam, open `/live` or `/stream-analysis`, select the detected camera and start/stop monitoring | Camera appears in the selector, feed starts in reasonable time, app does not freeze, clear errors if permission/camera is missing, and after stopping it can be restarted without restarting the server |
| `BUG-14` | On a real mobile device against VPS, walk through home, analyze image, analyze video, stream/live, history, logs and contributors; rotate portrait/landscape | No horizontal scroll or clipped/overlapping content; headings, buttons and cards readable and tappable; grids stacked correctly in one column on mobile; result actions accessible |
| `BUG-15` | From mobile against VPS, select an image (including a large camera photo), press analyze, watch progress, wait for the result and repeat on slow network/reload | Progress/status is shown; it never stays in “Procesando…” forever; on failure there is a clear message and retry option; result is shown and recorded in history; retries do not duplicate records |
| `CI-04` | Review the UI testing guide and run/observe the agent's verification | Guide states skill/tool and commands used, generated evidence and approval checklist; the user can reproduce the verification and sign off acceptance |

### A.3 Approval record

When closing each task, record in the corresponding card in `TAREAS.md`/`TASKS.md`:

- user approval date;
- verified PR/commit;
- reviewed evidence (screenshots, tests, logs);
- residual observations or accepted conditions.

Without this record, the task remains `Next`/`Now` even if the code is implemented.

---

## Annex B — References

- [Audit index](README.md)
- [General audit 2026-12-24](2026-12-24-general-audit.md) — related findings `BUG-11`, `PERF-01`, `PERF-06`
- [TASKS.md](../TASKS.md) — `TASK-032` to `TASK-035`
- [TESTING.md](../TESTING.md)
- [API.md](../API.md)
- `DEPLOYMENT.md` (Nginx/VPS configuration)

## Version history

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-25 | Initial version: documents `BUG-13`, `BUG-14`, `BUG-15` and `CI-04` |

> Rule: do not include real secrets; redact them as `<REDACTED>`.
