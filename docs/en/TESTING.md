# Testing - Iris System Detector

## Running Tests

```bash
# All tests
pytest tests/ -v

# Database only
pytest tests/test_database.py -v

# Detection only
pytest tests/test_detection.py -v

# Image only
pytest tests/test_image.py -v

# With coverage
pytest tests/ --cov=app --cov=src
```

### Requirements

```bash
uv sync --extra dev
```

Runtime and unit tests do not install PyTorch or Ultralytics. For integration tests that export models:

```bash
uv sync --extra dev --extra export
uv run --no-sync pytest tests/ -m integration -q -o addopts=""
```

Unit tests cover the dynamic registry (`tests/test_model_registry.py`), atomic export with a fake exporter (`tests/test_model_export.py`), hot-reload model API (`tests/test_dynamic_models_api.py`), device selection/CPU fallback (`tests/test_device_selection.py`), detector cache invalidation (`tests/test_detector_cache.py`), `IRIS_*` path configuration and safe deletion (`tests/test_config_and_paths.py`), authentication/roles (`tests/test_auth.py`), worker and clean shutdown (`tests/test_worker.py`), readiness/preload (`tests/test_readiness.py`) and cross-platform cameras (`tests/test_cameras.py`). `tests/conftest.py` sets `IRIS_PRELOAD_MODEL=0` to avoid compiling real models in the suite; preload tests mock it. The real-export integration test is skipped automatically when the `export` extra is not installed.

---

## Fixtures (conftest.py)

### test_db

Creates a temporary SQLite file, initializes tables, returns the path. Auto-cleaned after test.

### test_video

Creates a 30-frame test video (640x480, random frames) using OpenCV. Auto-cleaned after test.

---

## Existing Tests

### test_database.py (5 tests)

| Test | Description |
|------|-------------|
| `test_database_initialization` | Verifies `videos` table is created |
| `test_save_video_analysis` | Saves a record, verifies `video_id > 0` |
| `test_get_video_by_id` | Saves and retrieves by ID, verifies fields |
| `test_get_all_videos` | Saves 3 videos, verifies `len >= 3` |
| `test_delete_video` | Saves, deletes, verifies it's gone |

### test_detection.py (5 tests)

| Test | Description |
|------|-------------|
| `test_detector_initialization` | Initializes `YOLOAnomalyDetector(model_size='n')`, verifies model loaded |
| `test_detect_objects_in_frame` | Detects on black frame, verifies `persons` and `weapons` keys |
| `test_crowd_detection` | 6 persons -> `AGLOMERACION_DE_PERSONAS` anomaly |
| `test_weapon_detection` | Knife detection -> `ARMA_DETECTADA`, risk `alto` |
| `test_singleton_factory` | `get_yolo_detector(model_size='n')` returns same instance |

### test_image.py (4 tests)

| Test | Description |
|------|-------------|
| `test_analyze_image_endpoint_success` | POST valid image to `/analyze-image`, verifies 202 + `task_id`, queries `/tasks/{task_id}` (`completed`) and checks `is_anomaly=False`, `risk_percentage=11` |
| `test_analyze_image_endpoint_critical_risk` | Mocked weapon detection, verifies 202 + completed task and `risk_level="alto"`, `risk_percentage=76` |
| `test_analyze_image_invalid_file_type` | Sends `.mp4` to `/analyze-image`, verifies 400 |
| `test_analyze_image_unregistered_model` | Non-existent model, verifies 400 |

---

## API Test Fixtures

### Creating a test video

```python
# Using test_video fixture from conftest.py
# Generates test_video.mp4 with 30 random 640x480 frames
```

### Mocking the detector

```python
from unittest.mock import patch, MagicMock

mock_result = {
    "persons": 2, "weapons": 0, "vehicles": 0,
    "persons_count": 2, "weapons_count": 0, "objects_count": 0,
    "classes": {}, "class_names": {},
    "anomaly": False, "anomaly_score": 0.0,
    "risk_level": "normal", "anomaly_types": []
}

with patch("app.get_yolo_detector") as mock:
    mock.return_value.analyze_frame.return_value = mock_result
    # ... test
```

---

## Test Structure

```python
import pytest
from fastapi.testclient import TestClient
from app import app

client = TestClient(app)

class TestEndpoint:
    def test_success(self, test_video):
        with open(test_video, "rb") as f:
            response = client.post("/analyze-image", files={"file": ("test.jpg", f, "image/jpeg")})
        assert response.status_code == 202
        task = client.get(f"/tasks/{response.json()['task_id']}").json()
        assert task["status"] == "completed"
        data = task["result"]
        assert "risk_level" in data

    def test_invalid_input(self):
        response = client.post("/analyze-image", files={"file": ("test.mp4", b"data", "video/mp4")})
        assert response.status_code == 400
```

---

## Notes

- Detection tests (`test_detection.py`) require the `best.pt` model to be downloaded
- Image tests (`test_image.py`) use mocked detector (no real model needed)
- Database tests (`test_database.py`) are pure (SQLite only, no model)
- `pytest-asyncio` is available for async tests if needed

---

## Agent-delegated UI testing and user approval

Recorded as finding `CI-04` and task `TASK-035` in [audit AUD-2026-12-25-01](audits/2026-12-25-production-bugs-live-mobile-image.md). Implemented on 2026-12-25.

**Goal.** The agent must be able to test the interface directly (not only unit tests) and detect whether it works and looks correct before deploying or closing a task.

### Available tools and skills

| Tool | Verified status | Recommended use |
|---|---|---|
| `playwright-cli` skill + `playwright-cli` binary v0.1.24 | Available in the environment | Exploratory inspection: open the app, navigate, snapshot, console, network and manual screenshots |
| `@playwright/test` 1.66.1 (devDependency) + Chromium 1260 | Installed in the repo | Reproducible E2E suite in `e2e/` (navigation, responsive, flows, accessibility) |
| `impeccable` skill | Available as an agent skill | UI review: hierarchy, responsive behavior, visual anti-patterns and accessibility; complements Playwright screenshots |
| `frontend-design` and `frontend-design-deslop` skills | Installed and loaded with the `skill` tool | Visual direction, typography, states and anti-slop audit criteria during interface polish |
| Browser MCP | Not configured in this environment | Future alternative; if added, it must cover the same checks as the E2E suite |

**Choice:** `@playwright/test` is the source of truth for mandatory automated verification; `playwright-cli` is used for assisted exploratory debugging and the design skills (`impeccable`, `frontend-design`, `frontend-design-deslop`) for visual/UX review when a change touches design or responsive behavior.

### Included E2E suite

Files:
- `playwright.config.js`: Chromium project, desktop viewport `1440x900`, timeouts and artifacts.
- `scripts/run_e2e.mjs`: launcher with a **visible window by default**, `slowMo`, 30 s heartbeat and a watchdog that kills the whole run if it hangs.
- `scripts/e2e-server.mjs`: starts an isolated worker with a temporary `IRIS_DATA_DIR`, `IRIS_PRELOAD_MODEL=0` and `IRIS_STDIN_WATCHDOG=0`; it does not touch the repo database or media. Log in `test-results/e2e-server.log`.
- `e2e/helpers.js`: routes, viewports, console/request error collectors, valid dark PNG fixture (no white blocks in screenshots), horizontal overflow detection and evidence screenshots; consumes the constants from `e2e/fixtures.js`.
- `e2e/fixtures.js`: shared `BUTTON_COLORS`, `BUTTON_METRICS`, `FOCUS_RING`, `EXPECTED_FOCUS` and `contrastRatio` constants; `buttons.spec.js`, `model-info.spec.js`, `consistency.spec.js` and `helpers.js` use them with no line-number references and no unused keys (`ghostMutedFg`, `onSurface` and `toggleSelectedHoverBg` are consumed in assertions for `.modal-close`, `.btn-secondary` and selected toggle hover); `BUTTON_METRICS.dropzone.radius = 16`.
- `e2e/navigation.spec.js`: all 8 views load with HTTP 200, expected text and no errors.
- `e2e/consistency.spec.js`: checks on desktop and mobile that every view shares background, header/footer, heading typography, layout padding and `.surface-card` styling (single palette and no legacy `style.css`).
- `e2e/responsive.spec.js`: desktop and mobile `375x812`, `390x844`, `360x800`; `scrollWidth <= innerWidth`, controls outside the viewport, grid columns and home page bento grid geometry (3 + 2 on desktop, single column on mobile), centered hero, icon/title sizes and icon scale on hover.
- `e2e/flows.spec.js`: critical flows with mocked APIs (no webcam, models or VPS required): image result, video task polling, history JSON/cards modals, live start/status/stop, legacy live (`/live`), camera-open error and `aria-hidden` check for dynamic icons.
- `e2e/model-info.spec.js`: open/close the model modal in Image, Video and Stream (desktop and mobile), model switching, close via button/Escape/overlay, focus return, a hot-mocked new model and degraded state when `/models` fails.
- `e2e/buttons.spec.js` (28 tests): button and control contract on desktop and mobile `390x844`: 8 views without errors, overflow, geometry and icons (18/16 px, `aria-hidden`) and 16 px radius on `#dropzone-zone`/`#video-dropzone`; color variants (`primary`, `secondary`, `ghost`, `danger`, `danger-soft` and secondary Close); `disabled` states (hover/active do not change background or transform); visible focus on buttons and checkbox/range without a double ring; class toggle (`role=group`, `aria-pressed` and no class swapping); stable loading (width ≤1 px, `aria-busy`, `disabled`, spinner and restore on success/error); double click blocked in stream/live; copy (temporary `Copiado`, `role=status aria-live=polite` announcement and disabled while loading/error); contributors without `span.btn-*` or nested interactive controls; history/terminal icons (16 px, `data_object` instead of `{ }`); dropzone copy asserted (“seleccionar” in `#dropzone-text`/`#fileName`); clipboard error (API missing, throws or rejects) without exception or `alert()` and with visible `text-error` status; legacy Live focus (`#startBtn`→`#stopBtn`→`#startBtn`, return after failure and no external focus stealing); History and Terminal logs empty states at `390x844` with scroller visible when data/error; Terminal logs auto-refresh regression with a delayed empty response that does not make the empty state flicker.
- `e2e/image-async.spec.js` (5 tests): async image contract with mocked API: POST `202 {task_id}` + `X-Idempotency-Key` header, accessible progress bar, retry tolerant to a transient 503, useful error for non-JSON 502, `failed` task, stop without retries on 404 and polling pause/resume with `visibilitychange`.
- `e2e/accessibility.spec.js`: controls with accessible names, keyboard focus (including checkbox and range with a single orange ring), touch targets ≥ 24 px, single `h1`, heading hierarchy without skips, decorative icons with `aria-hidden`, native `<dialog>` modals, focusable dropzones and tables with `caption`/`scope`.

### Button contract (updated 2026-12-27)

- **Tokens and variants** in `static/css/layout.css`, `static/css/source.css` and `static/css/tailwind.css`: `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.btn-danger-soft`; modifiers `.btn-sm`, `.btn-icon`, `.btn-toggle` with `[aria-pressed="true"]`.
- **Geometry and color:** 44 px/10 px radius and 36 px/8 px radius; 18/16 px icons; hover/active only without `disabled`/`aria-disabled`; single 2 px solid `#ff8c00` `focus-visible` with 2 px offset. Contrast: primary `#ff8c00` on `#111415` 7.93:1; danger hover `#b91c1c` with white 6.47:1; strengthened secondary (background 0.10/border 0.20, hover 0.16/0.30). Form controls at 44 px; header action 36/44 px; `.modal-close` 44/36 px; `.model-info-trigger` ghost 36 px; 16 px-radius dropzone.
- **Semantics and states:** Contributors without fake buttons (non-interactive `.card-cta`); accessible class toggle; compact row actions (`btn-primary btn-sm`, `btn-secondary btn-sm btn-icon`, `btn-danger-soft btn-sm btn-icon`); loading with stable width (≤1 px), `aria-busy`, `disabled`, spinner and restore; double submit blocked in stream/live; copy with a single state announced via `role=status aria-live=polite`; “Cerrar”/“Filtrar” as secondary; “Ver clases” instead of “Ver Cards”.
- **Robust copy (obs. 1):** `static/js/logs.js` and `static/js/terminal_logs.js` guard `navigator.clipboard`/`writeText`; no `alert()` in the copy flow. On failure (API missing, throws or rejects) they show “No se pudo copiar al portapapeles.” in the visible `role=status aria-live=polite` (`text-error`, without `sr-only`) and leave the button enabled; success and “Copiado” reset stay intact.
- **Dropzones and icons (obs. 2):** `templates/video.html` does not use `rounded-xl` on `#video-dropzone`; `.dropzone` uses no `!important`; the button icon `!important` rules in `layout.css` are a safeguard against `text-*` utilities; DEF-1 remains resolved (`static/fonts/fonts.css` in `@layer components`).
- **Legacy Live focus (obs. 3):** on start focus moves from `#startBtn` to `#stopBtn`, on stop from `#stopBtn` to `#startBtn`, and on start failure it returns to `#startBtn`; it does not steal focus if the action did not originate from the button.
- **Dropzone copy (obs. 4):** E2E asserts “seleccionar” in `#dropzone-text`/`#fileName`.
- **Empty states (obs. 5):** `#history-table-scroll`/`#history-empty` and `#logs-table-scroll`/`#logs-empty` separate table and empty message; the empty state is visible at 390 px without overflow, data/error keeps the table and `#copy-logs-btn` is disabled with no logs.
- **Shared constants (obs. 6):** `e2e/fixtures.js` exports `BUTTON_COLORS`, `BUTTON_METRICS`, `FOCUS_RING`, `EXPECTED_FOCUS` and `contrastRatio`; `buttons.spec.js`, `model-info.spec.js`, `consistency.spec.js` and `helpers.js` consume them, with no line-number references; DEF-1 comment updated. In the final pass no unused keys remain (`ghostMutedFg`, `onSurface` and `toggleSelectedHoverBg` are consumed in assertions for `.modal-close`, `.btn-secondary` and selected toggle hover) and `BUTTON_METRICS.dropzone.radius = 16`.
- **Terminal logs stability (note 2):** `static/js/terminal_logs.js` no longer calls `setLogsEmpty(false)` at the start of `loadLogs`; the empty state does not flicker with auto-refresh and a slow API (manually verified at 3.2 s and by E2E test).
- **DEF-1:** `static/fonts/fonts.css` defines `.material-symbols-outlined` in `@layer components` so `text-*` utilities work; detected and fixed before the final suite rerun.

### Async image (TASK-034)

- `POST /analyze-image` responds `202 {"task_id": ...}`; inference and persistence run in the background and are queried with `GET /tasks/{task_id}` (states `queued`, `processing`, `completed`, `failed`).
- `static/js/images.js` uses `AbortController`, an `X-Idempotency-Key` stable per attempt, safe JSON parsing, polling retries for transient failures, stops on 404/`failed`, pauses when the tab is hidden (`visibilitychange`), has a total timeout with a clear message and guarantees loading/progress cleanup.
- `templates/images.html` includes an accessible progress bar (`role="progressbar"`, `aria-valuenow`) and textual status.

### Commands

```powershell
# Requirements (once)
npm install
npx playwright install chromium

# Full suite with a visible window (recommended to watch it work)
npm run test:e2e

# Full suite headless (CI)
npm run test:e2e:headless

# One file or one test
node scripts/run_e2e.mjs e2e/flows.spec.js
node scripts/run_e2e.mjs e2e/flows.spec.js -g "image flow"

# Adjust speed/timeouts (PowerShell)
$env:PW_SLOWMO="300"; $env:PW_TEST_TIMEOUT="90000"; $env:PW_WATCHDOG_MS="1200000"; npm run test:e2e
```

On Linux/macOS use `PW_SLOWMO=300 npm run test:e2e` or the equivalent `env` syntax.

**Visible window and timers (why):**
- `headless: false` by default + `slowMo: 150` make navigation observable and help spot visual hangs.
- Per-test `timeout`: 60 s; `expect`: 10 s; action: 15 s; navigation: 30 s; `webServer`: 120 s; `globalTimeout`: 15 min.
- External watchdog (`PW_WATCHDOG_MS`, default 16 min headed / 15 min headless): if Playwright does not finish, it kills the whole process tree and exits with code 124. The heartbeat shows the run is still alive.

Useful environment variables: `PW_HEADLESS=1`, `PW_SLOWMO`, `PW_TEST_TIMEOUT`, `PW_EXPECT_TIMEOUT`, `PW_ACTION_TIMEOUT`, `PW_NAVIGATION_TIMEOUT`, `PW_GLOBAL_TIMEOUT`, `PW_WATCHDOG_MS`, `PW_WEBSERVER_TIMEOUT`, `IRIS_E2E_PORT`, `IRIS_E2E_DATA_DIR`, `IRIS_E2E_PYTHON`, `IRIS_E2E_KEEP_DATA`.

### Recorded results (2026-12-27)

- **Corrective pass and final notes:** all 6 observations from the initial `final-review` were closed, along with all 5 notes from the final pass (r4 references in docs, Terminal logs empty state without flicker, fixtures without dead keys, asserted 16 px dropzone radius and 2026-12-27 notes in the task cards); final verdict APPROVED with no pending observations. Final QA green.
- **Backend/regression:** no backend changes; `.\venv\Scripts\python.exe -m pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed; `.\venv\Scripts\python.exe -m pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`). `/models` contract intact.
- **Build:** `npm run build` OK (`tailwindcss v4.3.2`).
- **E2E headless:** `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, exit 0); log `test-results/final-e2e-headless-r4.log`. `e2e/buttons.spec.js` goes from 27 to 28 tests (+1: auto-refresh regression without flicker; dropzone radius is integrated into the view tests); E2E total 103.
- **E2E with visible window:** `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, exit 0); log `test-results/final-e2e-headed-r4.log`.
- **TASK-034 — async image:** `POST /analyze-image` → `202 {task_id}` + `GET /tasks/{task_id}` polling; `pytest tests/ -q` → 180 passed, 10 deselected, 6 warnings (focused 58 passed); `npm run build` OK with no `tailwind.css` changes; `node scripts/run_e2e.mjs --headless` → 108 passed, 0 failed, 0 omitted (log `test-results/task-034-e2e-headless.log`), with 5 new tests in `e2e/image-async.spec.js`. Pending: real mobile/VPS upload test with slow network and user approval.
- **DEF-1:** remains resolved (`static/fonts/fonts.css` in `@layer components`); the button icon `!important` rules in `layout.css` are documented as a safeguard against `text-*` utilities.

### Generated evidence

| Evidence | Location / check |
|---|---|
| Desktop and mobile screenshots | `test-results/evidence/desktop-<view>.png` and `mobile-390x844-<view>.png` |
| Flow screenshots | `test-results/evidence/flow-image-desktop.png`, `flow-image-mobile.png`, `flow-video-mobile.png`, `flow-live-mobile.png`, `flow-live-legacy-mobile.png`, `flow-history-cards-modal-mobile.png`, `flow-history-json-modal-mobile.png`, `flow-model-info-desktop.png`, `flow-model-info-mobile.png` |
| Button-state and error screenshots (14) | `test-results/evidence/buttons-states-*.png` (11), e.g. `buttons-states-hover-danger-desktop.png`, `buttons-states-loading-stream-desktop.png`, `buttons-states-selected-modal-mobile.png`, `buttons-states-focus-contributors-desktop.png`, plus the new `buttons-copy-error-desktop.png`, `buttons-empty-history-mobile.png`, `buttons-empty-terminal-logs-mobile.png` (42 screenshots in total in `test-results/evidence/`, regenerated by the final headed pass with timestamps 27/12/2026 16:46–16:51, no new names) |
| Check results | Green `node scripts/run_e2e.mjs --headless` and `node scripts/run_e2e.mjs` output (103 passed, 0 failed, 0 omitted); `pytest` 176 passed, 10 deselected; logs `final-e2e-headless-r4.log` and `final-e2e-headed-r4.log` |
| Console/network without errors | `attachErrorCollectors`/`expectNoErrors` assertions in every test |
| Failures (debugging) | `test-results/artifacts/...` with screenshot, video and `trace.zip`; open with `npx playwright show-trace <path>` |

`test-results/` is in `.gitignore`; screenshots are regenerated by running the suite and are attached/reviewed as PR or task evidence.

### Manual inspection with `playwright-cli`

```powershell
# Terminal 1: isolated server
$env:IRIS_DATA_DIR="$env:TEMP\iris-ui"; $env:IRIS_PORT="8765"; $env:IRIS_PRELOAD_MODEL="0"; $env:IRIS_STDIN_WATCHDOG="0"
.\venv\Scripts\python.exe iris_worker.py

# Terminal 2: visible exploration
playwright-cli open http://127.0.0.1:8765/image-analysis
playwright-cli resize 390 844
playwright-cli snapshot
playwright-cli screenshot --filename=test-results/evidence/manual-image-mobile.png
playwright-cli console
playwright-cli requests
playwright-cli close
```

Use the `impeccable` skill to review screenshots and the live UI (hierarchy, responsive behavior, accessibility and visual anti-patterns). For a design audit, load the skill and follow its `critique`/`audit`/`adapt` commands as appropriate, attaching the desktop and mobile screenshots generated by Playwright.

### Mandatory flow for every UI change

1. `npm run build` (if styles/templates changed) and `.\venv\Scripts\python.exe -m pytest tests/ -q`.
2. Run `node scripts/run_e2e.mjs` with a visible window (or the relevant spec) and watch it progress; if it hangs, check the log/timeout/watchdog.
3. Review the screenshots in `test-results/evidence/` on desktop and mobile (`375x812`, `390x844`, `360x800`) and fix overlaps, clipping or hard-to-use controls.
4. Complete the critical functional flow (image, video, history, live) with mocks or the real app as available; record evidence.
5. Check accessibility and semantics (labels, keyboard focus, touch targets ≥ 24 px, heading hierarchy without skips, decorative icons with `aria-hidden`, `<dialog>` modals, tables with `caption`/`scope`) and document the manual contrast/readability review.
6. Record known limitations (e.g. no real VPS/mobile or no physical webcam) and request user approval.

### User final acceptance criteria (last evaluator)

In addition to the automated verification above, the user reviews the checklist in [audit annex A](audits/2026-12-25-production-bugs-live-mobile-image.md#annex-a--user-final-acceptance-criteria-last-evaluator) and records explicit approval in the task card. No UI/live/image task moves to `Resolved`/`Done` without that recorded approval.

Task card record template:

```
User approval:
- Date:
- Verified PR/commit:
- Evidence reviewed (screenshots/tests/logs):
- Scenarios verified:
- Accepted limitations or observations:
```

If no real VPS or mobile device is available (as in `TASK-033`), the task may be implemented and verified with emulated Playwright, but it stays in `Next`/`Now` until the user explicitly approves the available evidence or the real-device test is completed.
