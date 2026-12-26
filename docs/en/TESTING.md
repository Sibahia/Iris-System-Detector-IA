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
| `test_analyze_image_endpoint_success` | POST valid image to `/analyze-image`, verifies 200, `is_anomaly=False`, `risk_percentage=11` |
| `test_analyze_image_endpoint_critical_risk` | Mocked weapon detection, verifies `risk_level="alto"`, `risk_percentage=76` |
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
        assert response.status_code == 200
        data = response.json()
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
- `e2e/helpers.js`: routes, viewports, console/request error collectors, valid dark PNG fixture (no white blocks in screenshots), horizontal overflow detection and evidence screenshots.
- `e2e/navigation.spec.js`: all 8 views load with HTTP 200, expected text and no errors.
- `e2e/consistency.spec.js`: checks on desktop and mobile that every view shares background, header/footer, heading typography, layout padding and `.surface-card` styling (single palette and no legacy `style.css`).
- `e2e/responsive.spec.js`: desktop and mobile `375x812`, `390x844`, `360x800`; `scrollWidth <= innerWidth`, controls outside the viewport, grid columns and home page bento grid geometry (3 + 2 on desktop, single column on mobile), centered hero, icon/title sizes and icon scale on hover.
- `e2e/flows.spec.js`: critical flows with mocked APIs (no webcam, models or VPS required): image result, video task polling, history JSON/cards modals, live start/status/stop, legacy live (`/live`), camera-open error and `aria-hidden` check for dynamic icons.
- `e2e/model-info.spec.js`: open/close the model modal in Image, Video and Stream (desktop and mobile), model switching, close via button/Escape/overlay, focus return, a hot-mocked new model and degraded state when `/models` fails.
- `e2e/accessibility.spec.js`: controls with accessible names, keyboard focus, touch targets ≥ 24 px, single `h1`, heading hierarchy without skips, decorative icons with `aria-hidden`, native `<dialog>` modals, focusable dropzones and tables with `caption`/`scope`.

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

### Generated evidence

| Evidence | Location / check |
|---|---|
| Desktop and mobile screenshots | `test-results/evidence/desktop-<view>.png` and `mobile-390x844-<view>.png` |
| Flow screenshots | `test-results/evidence/flow-image-desktop.png`, `flow-image-mobile.png`, `flow-video-mobile.png`, `flow-live-mobile.png`, `flow-live-legacy-mobile.png`, `flow-history-cards-modal-mobile.png`, `flow-history-json-modal-mobile.png`, `flow-model-info-desktop.png`, `flow-model-info-mobile.png` |
| Check results | Green `npm run test:e2e` output (navigation, visual consistency, responsive, flows and accessibility) |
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
