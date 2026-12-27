# Testing - Iris System Detector

## Correr Tests

```bash
# Todos los tests
pytest tests/ -v

# Solo database
pytest tests/test_database.py -v

# Solo deteccion
pytest tests/test_detection.py -v

# Solo imagen
pytest tests/test_image.py -v

# Con cobertura
pytest tests/ --cov=app --cov=src
```

### Requisitos

```bash
uv sync --extra dev
```

El runtime y los tests unitarios no instalan PyTorch ni Ultralytics. Para los tests de integración que exportan modelos:

```bash
uv sync --extra dev --extra export
uv run --no-sync pytest tests/ -m integration -q -o addopts=""
```

Los tests unitarios cubren el registro dinámico (`tests/test_model_registry.py`), la exportación atómica con exportador simulado (`tests/test_model_export.py`), la API de modelos en caliente (`tests/test_dynamic_models_api.py`), la selección de dispositivo/fallback a CPU (`tests/test_device_selection.py`), la caché de detectores (`tests/test_detector_cache.py`), la configuración de rutas `IRIS_*` y borrado seguro (`tests/test_config_and_paths.py`), la autenticación/roles (`tests/test_auth.py`), el worker y apagado limpio (`tests/test_worker.py`), la readiness/precarga (`tests/test_readiness.py`) y las cámaras multiplataforma (`tests/test_cameras.py`). `tests/conftest.py` define `IRIS_PRELOAD_MODEL=0` para no compilar modelos reales en la suite; los tests de precarga lo simulan. El test de integración de exportación real se omite automáticamente si no está instalado el extra `export`.

---

## Fixtures (conftest.py)

### test_db

Crea un SQLite temporal, inicializa las tablas, retorna el path. Se auto-elimina al finalizar.

### test_video

Crea un video de prueba de 30 frames (640x480, frames aleatorios) con OpenCV. Se auto-elimina al finalizar.

---

## Tests Existentes

### test_database.py (5 tests)

| Test | Descripcion |
|------|-------------|
| `test_database_initialization` | Verifica que la tabla `videos` se crea |
| `test_save_video_analysis` | Guarda un registro, verifica `video_id > 0` |
| `test_get_video_by_id` | Guarda y recupera por ID, verifica campos |
| `test_get_all_videos` | Guarda 3 videos, verifica `len >= 3` |
| `test_delete_video` | Guarda, elimina, verifica que no existe |

### test_detection.py (5 tests)

| Test | Descripcion |
|------|-------------|
| `test_detector_initialization` | Inicializa `YOLOAnomalyDetector(model_size='n')`, verifica modelo cargado |
| `test_detect_objects_in_frame` | Detecta en frame negro, verifica `persons` y `weapons` |
| `test_crowd_detection` | 6 personas -> anomalia `AGLOMERACION_DE_PERSONAS` |
| `test_weapon_detection` | Deteccion de cuchillo -> `ARMA_DETECTADA`, risk `alto` |
| `test_singleton_factory` | `get_yolo_detector(model_size='n')` retorna misma instancia |

### test_image.py (4 tests)

| Test | Descripcion |
|------|-------------|
| `test_analyze_image_endpoint_success` | POST imagen valida a `/analyze-image`, verifica 202 + `task_id`, consulta `/tasks/{task_id}` (`completed`) y comprueba `is_anomaly=False`, `risk_percentage=11` |
| `test_analyze_image_endpoint_critical_risk` | Mock de arma detectada, verifica 202 + tarea completada y `risk_level="alto"`, `risk_percentage=76` |
| `test_analyze_image_invalid_file_type` | Envio de `.mp4` a `/analyze-image`, verifica 400 |
| `test_analyze_image_unregistered_model` | Modelo inexistente, verifica 400 |

---

## Fixtures para Tests de API

### Crear video de prueba

```python
# Usando fixture test_video de conftest.py
# Genera test_video.mp4 con 30 frames aleatorios 640x480
```

### Mock del detector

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

## Estructura de un Test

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

## Notas

- Los tests de deteccion (`test_detection.py`) necesitan el modelo `best.pt` descargado
- Los tests de imagen (`test_image.py`) usan mocks del detector (no necesitan modelo real)
- Los tests de database (`test_database.py`) son puros (solo SQLite, sin modelo)
- `pytest-asyncio` esta disponible para tests async si se necesitan

---

## Testing de UI delegada al agente y aprobación del usuario

Registrado como hallazgo `CI-04` y tarea `TASK-035` en la [auditoría AUD-2026-12-25-01](auditorias/2026-12-25-bugs-live-movil-imagen.md). Implementado el 2026-12-25.

**Objetivo.** Que el agente pueda probar directamente la interfaz (no solo con tests unitarios) y detectar si funciona y se ve correctamente antes de desplegar o dar por cerrada una tarea.

### Herramientas y skills disponibles

| Herramienta | Estado verificado | Uso recomendado |
|---|---|---|
| Skill `playwright-cli` + binario `playwright-cli` v0.1.24 | Disponible en el entorno | Inspección exploratoria: abrir la app, navegar, snapshot, consola, red y capturas manuales |
| `@playwright/test` 1.66.1 (devDependency) + Chromium 1260 | Instalado en el repo | Suite E2E reproducible en `e2e/` (navegación, responsive, flujos, accesibilidad) |
| Skill `impeccable` | Disponible como skill del agente | Revisión de UI: jerarquía, responsive, anti-patrones visuales y accesibilidad; complementa las capturas de Playwright |
| Skills `frontend-design` y `frontend-design-deslop` | Instaladas y cargadas con la herramienta `skill` | Criterio de dirección visual, tipografía, estados y auditoría anti-slop durante el pulido de la interfaz |
| MCP de navegador | No configurado en este entorno | Alternativa futura; si se añade, debe cubrir las mismas comprobaciones que la suite E2E |

**Elección:** `@playwright/test` es la fuente de verdad para la verificación automática obligatoria; `playwright-cli` se usa para exploración/depuración manual asistida y las skills de diseño (`impeccable`, `frontend-design`, `frontend-design-deslop`) para la revisión visual y de experiencia cuando el cambio toca diseño o responsive.

### Suite E2E incluida

Archivos:
- `playwright.config.js`: proyectos Chromium, viewport escritorio `1440x900`, timeouts y artefactos.
- `scripts/run_e2e.mjs`: lanzador con **ventana visible por defecto**, `slowMo`, heartbeat cada 30 s y watchdog que mata la ejecución completa si se cuelga.
- `scripts/e2e-server.mjs`: levanta un worker aislado con `IRIS_DATA_DIR` temporal, `IRIS_PRELOAD_MODEL=0` e `IRIS_STDIN_WATCHDOG=0`; no toca la base de datos ni los medios del repo. Log en `test-results/e2e-server.log`.
- `e2e/helpers.js`: rutas, viewports, colectores de errores de consola/peticiones, fixture PNG oscuro válido (sin bloques blancos en las capturas), detección de desbordamiento horizontal y capturas de evidencia; consume las constantes de `e2e/fixtures.js`.
- `e2e/fixtures.js`: constantes compartidas `BUTTON_COLORS`, `BUTTON_METRICS`, `FOCUS_RING`, `EXPECTED_FOCUS` y `contrastRatio`; `buttons.spec.js`, `model-info.spec.js`, `consistency.spec.js` y `helpers.js` las usan sin referencias a números de línea y sin claves sin uso (`ghostMutedFg`, `onSurface` y `toggleSelectedHoverBg` se consumen en aserciones de `.modal-close`, `.btn-secondary` y hover del toggle seleccionado); `BUTTON_METRICS.dropzone.radius = 16`.
- `e2e/navigation.spec.js`: las 8 vistas cargan con HTTP 200, texto esperado y sin errores.
- `e2e/consistency.spec.js`: comprueba en escritorio y móvil que todas las vistas comparten fondo, header/footer, tipografía de títulos, padding del layout y estilo de `.surface-card` (paleta única y sin `style.css` legado).
- `e2e/responsive.spec.js`: escritorio y móvil `375x812`, `390x844`, `360x800`; `scrollWidth <= innerWidth`, controles fuera del viewport, columnas de grid y geometría del bento grid de la portada (3 + 2 en escritorio, una columna en móvil), hero centrado, tamaños de iconos/títulos y escala de iconos al hacer hover.
- `e2e/flows.spec.js`: flujos críticos con API mockeada (no requieren webcam, modelos ni VPS): imagen con resultado, video con polling de tarea, historial con modales JSON/cards, live iniciar/ver estado/detener, live legado (`/live`), error de apertura de cámara y comprobación de iconos dinámicos con `aria-hidden`.
- `e2e/model-info.spec.js`: apertura/cierre del modal de modelo en Imagen, Video y Stream (escritorio y móvil), cambio de modelo, cierre por botón/Escape/overlay, retorno de foco, modelo nuevo mockeado en caliente y estado degradado cuando `/models` falla.
- `e2e/buttons.spec.js` (28 tests): contrato de botones y controles en escritorio y móvil `390x844`: 8 vistas sin errores, overflow, geometría e iconos (18/16 px, `aria-hidden`) y radio 16 px de `#dropzone-zone`/`#video-dropzone`; variantes de color (`primary`, `secondary`, `ghost`, `danger`, `danger-soft` y Cerrar secundario); estados `disabled` (hover/active no cambian fondo ni transform); foco visible de botones y checkbox/range sin doble anillo; toggle de clases (`role=group`, `aria-pressed` y sin intercambiar clases); carga estable (ancho ≤1 px, `aria-busy`, `disabled`, spinner y restauración en éxito/error); doble clic bloqueado en stream/live; copiar (`Copiado` temporal, anuncio `role=status aria-live=polite` y deshabilitado durante carga/error); contribuidores sin `span.btn-*` ni interactivos anidados; iconos de historial/terminal (16 px, `data_object` en lugar de `{ }`); copy de dropzones asertado (“seleccionar” en `#dropzone-text`/`#fileName`); error de portapapeles (API ausente, lanza o rechaza) sin excepción ni `alert()` y con status visible `text-error`; foco del Live legado (`#startBtn`→`#stopBtn`→`#startBtn`, retorno tras fallo y sin robo de foco externo); estados vacíos de Historial y Terminal logs a `390x844` con scroller visible con datos/error; regresión de auto-refresh de Terminal logs con respuesta vacía retardada que no hace parpadear el estado vacío.
- `e2e/image-async.spec.js` (5 tests): contrato asíncrono de imagen con API mockeada: POST `202 {task_id}` + cabecera `X-Idempotency-Key`, barra de progreso accesible, reintento tolerante a un 503 transitorio, error útil ante 502 no JSON, tarea `failed`, parada sin reintentos ante 404 y pausa/reanudación del polling con `visibilitychange`.
- `e2e/accessibility.spec.js`: controles con nombre accesible, foco por teclado (incluidos checkbox y range con un único anillo naranja), objetivos táctiles ≥ 24 px, un único `h1`, jerarquía de encabezados sin saltos, iconos decorativos con `aria-hidden`, modales `<dialog>` nativos, dropzones enfocables y tablas con `caption`/`scope`.

### Contrato de botones (actualizado 2026-12-27)

- **Tokens y variantes** en `static/css/layout.css`, `static/css/source.css` y `static/css/tailwind.css`: `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.btn-danger-soft`; modificadores `.btn-sm`, `.btn-icon`, `.btn-toggle` con `[aria-pressed="true"]`.
- **Geometría y color:** 44 px/radio 10 px y 36 px/radio 8 px; iconos 18/16 px; hover/active solo sin `disabled`/`aria-disabled`; foco único `focus-visible` de 2 px sólido `#ff8c00` con offset 2 px. Contraste: primary `#ff8c00` sobre `#111415` 7.93:1; danger hover `#b91c1c` con blanco 6.47:1; secondary reforzado (fondo 0.10/borde 0.20, hover 0.16/0.30). Controles de formulario a 44 px; acción de cabecera 36/44 px; `.modal-close` 44/36 px; `.model-info-trigger` ghost 36 px; dropzone con radio 16 px.
- **Semántica y estados:** Contribuidores sin falsos botones (`.card-cta` no interactiva); toggle de clases accesible; acciones de fila compactas (`btn-primary btn-sm`, `btn-secondary btn-sm btn-icon`, `btn-danger-soft btn-sm btn-icon`); carga con ancho estable (≤1 px), `aria-busy`, `disabled`, spinner y restauración; doble envío bloqueado en stream/live; copiar con estado único anunciado por `role=status aria-live=polite`; “Cerrar”/“Filtrar” secundarios; “Ver clases” en lugar de “Ver Cards”.
- **Copiado robusto (obs. 1):** `static/js/logs.js` y `static/js/terminal_logs.js` guardan `navigator.clipboard`/`writeText`; sin `alert()` en el flujo de copiado. Si falla (API ausente, lanza o rechaza), muestran “No se pudo copiar al portapapeles.” en el `role=status aria-live=polite` visible (`text-error`, sin `sr-only`) y dejan el botón habilitado; éxito y reset de “Copiado” intactos.
- **Dropzones e iconos (obs. 2):** `templates/video.html` no usa `rounded-xl` en `#video-dropzone`; `.dropzone` no usa `!important`; los `!important` de iconos de botón en `layout.css` son salvaguarda frente a utilidades `text-*`; DEF-1 sigue resuelto (`static/fonts/fonts.css` en `@layer components`).
- **Foco Live legado (obs. 3):** al iniciar pasa el foco de `#startBtn` a `#stopBtn`, al detener de `#stopBtn` a `#startBtn` y si falla el inicio vuelve a `#startBtn`; no roba foco si la acción no parte del botón.
- **Copy de dropzones (obs. 4):** E2E asierta “seleccionar” en `#dropzone-text`/`#fileName`.
- **Estados vacíos (obs. 5):** `#history-table-scroll`/`#history-empty` y `#logs-table-scroll`/`#logs-empty` separan tabla y mensaje vacío; el vacío se ve a 390 px sin overflow, con datos/error se conserva la tabla y `#copy-logs-btn` queda deshabilitado sin logs.
- **Constantes compartidas (obs. 6):** `e2e/fixtures.js` exporta `BUTTON_COLORS`, `BUTTON_METRICS`, `FOCUS_RING`, `EXPECTED_FOCUS` y `contrastRatio`; `buttons.spec.js`, `model-info.spec.js`, `consistency.spec.js` y `helpers.js` las consumen, sin referencias a números de línea; comentario DEF-1 actualizado. En el pase final no quedan claves sin uso (`ghostMutedFg`, `onSurface` y `toggleSelectedHoverBg` se consumen en aserciones de `.modal-close`, `.btn-secondary` y hover del toggle seleccionado) y `BUTTON_METRICS.dropzone.radius = 16`.
- **Estabilidad de Terminal logs (nota 2):** `static/js/terminal_logs.js` ya no llama a `setLogsEmpty(false)` al iniciar `loadLogs`; el estado vacío no parpadea con auto-refresh y API lenta (verificado manualmente en 3.2 s y por test E2E).
- **DEF-1:** `static/fonts/fonts.css` define `.material-symbols-outlined` en `@layer components` para que funcionen las utilidades `text-*`; detectado y corregido antes de la repetición final de la suite.

### Imagen asíncrona (TASK-034)

- `POST /analyze-image` responde `202 {"task_id": ...}`; la inferencia y el guardado corren en segundo plano y se consultan con `GET /tasks/{task_id}` (estados `queued`, `processing`, `completed`, `failed`).
- `static/js/images.js` usa `AbortController`, `X-Idempotency-Key` estable por intento, lectura segura de JSON, reintentos de polling ante fallos transitorios, parada ante 404/`failed`, pausa con pestaña oculta (`visibilitychange`), timeout total con mensaje claro y limpieza garantizada de carga/progreso.
- `templates/images.html` incluye barra de progreso accesible (`role="progressbar"`, `aria-valuenow`) y estado textual.

### Comandos

```powershell
# Requisitos (una vez)
npm install
npx playwright install chromium

# Suite completa con ventana visible (recomendado para observar el trabajo)
npm run test:e2e

# Suite completa sin ventana (CI)
npm run test:e2e:headless

# Un archivo o un test concreto
node scripts/run_e2e.mjs e2e/flows.spec.js
node scripts/run_e2e.mjs e2e/flows.spec.js -g "flujo imagen"

# Ajustar velocidades/tiempos (PowerShell)
$env:PW_SLOWMO="300"; $env:PW_TEST_TIMEOUT="90000"; $env:PW_WATCHDOG_MS="1200000"; npm run test:e2e
```

En Linux/macOS usar `PW_SLOWMO=300 npm run test:e2e` o `env` equivalente.

**Ventana visible y temporizadores (por qué):**
- `headless: false` por defecto + `slowMo: 150` permiten observar la navegación y detectar visualmente bloqueos.
- `timeout` por test: 60 s; `expect`: 10 s; acción: 15 s; navegación: 30 s; `webServer`: 120 s; `globalTimeout`: 15 min.
- Watchdog externo (`PW_WATCHDOG_MS`, por defecto 16 min en visible / 15 min en headless): si Playwright no termina, mata todo el árbol de procesos y sale con código 124. El heartbeat indica que sigue vivo.

Variables de entorno útiles: `PW_HEADLESS=1`, `PW_SLOWMO`, `PW_TEST_TIMEOUT`, `PW_EXPECT_TIMEOUT`, `PW_ACTION_TIMEOUT`, `PW_NAVIGATION_TIMEOUT`, `PW_GLOBAL_TIMEOUT`, `PW_WATCHDOG_MS`, `PW_WEBSERVER_TIMEOUT`, `IRIS_E2E_PORT`, `IRIS_E2E_DATA_DIR`, `IRIS_E2E_PYTHON`, `IRIS_E2E_KEEP_DATA`.

### Resultados registrados (2026-12-27)

- **Pase correctivo y notas finales:** cerradas las 6 observaciones del `final-review` inicial y las 5 notas del pase final (referencias r4 en documentación, estado vacío de Terminal logs sin parpadeo, fixtures sin claves muertas, radio 16 px de dropzones asertado y notas 2026-12-27 en las tarjetas); veredicto final APROBADO sin observaciones pendientes. QA final en verde.
- **Backend/regresión:** sin cambios backend; `.\venv\Scripts\python.exe -m pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed; `.\venv\Scripts\python.exe -m pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`). Contrato `/models` intacto.
- **Build:** `npm run build` OK (`tailwindcss v4.3.2`).
- **E2E headless:** `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, exit 0); log `test-results/final-e2e-headless-r4.log`. `e2e/buttons.spec.js` pasa de 27 a 28 tests (+1: regresión de auto-refresh sin parpadeo; el radio de dropzones se integra en los tests de vistas); total E2E 103.
- **E2E con ventana visible:** `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, exit 0); log `test-results/final-e2e-headed-r4.log`.
- **TASK-034 — imagen asíncrona:** `POST /analyze-image` → `202 {task_id}` + polling de `GET /tasks/{task_id}`; `pytest tests/ -q` → 180 passed, 10 deselected, 6 warnings (focal 58 passed); `npm run build` OK sin cambios en `tailwind.css`; `node scripts/run_e2e.mjs --headless` → 108 passed, 0 failed, 0 omitted (log `test-results/task-034-e2e-headless.log`), con 5 tests nuevos en `e2e/image-async.spec.js`. Pendiente: prueba real de subida en móvil/VPS con red lenta y aprobación del usuario.
- **DEF-1:** sigue resuelto (`static/fonts/fonts.css` en `@layer components`); los `!important` de iconos de botón en `layout.css` quedan documentados como salvaguarda frente a utilidades `text-*`.

### Evidencias generadas

| Evidencia | Ubicación / comprobación |
|---|---|
| Capturas escritorio y móvil | `test-results/evidence/desktop-<vista>.png` y `mobile-390x844-<vista>.png` |
| Capturas de flujos | `test-results/evidence/flow-image-desktop.png`, `flow-image-mobile.png`, `flow-video-mobile.png`, `flow-live-mobile.png`, `flow-live-legacy-mobile.png`, `flow-history-cards-modal-mobile.png`, `flow-history-json-modal-mobile.png`, `flow-model-info-desktop.png`, `flow-model-info-mobile.png` |
| Capturas de estados de botón y errores (14) | `test-results/evidence/buttons-states-*.png` (11), p. ej. `buttons-states-hover-danger-desktop.png`, `buttons-states-loading-stream-desktop.png`, `buttons-states-selected-modal-mobile.png`, `buttons-states-focus-contributors-desktop.png`, y las nuevas `buttons-copy-error-desktop.png`, `buttons-empty-history-mobile.png`, `buttons-empty-terminal-logs-mobile.png` (42 capturas en total en `test-results/evidence/`, regeneradas por la pasada headed final con timestamps 27/12/2026 16:46–16:51, sin nombres nuevos) |
| Resultado de comprobaciones | Salida en verde de `node scripts/run_e2e.mjs --headless` y `node scripts/run_e2e.mjs` (103 passed, 0 failed, 0 omitted); `pytest` 176 passed, 10 deselected; logs `final-e2e-headless-r4.log` y `final-e2e-headed-r4.log` |
| Consola/red sin errores | Aserciones de `attachErrorCollectors`/`expectNoErrors` en cada test |
| Fallos (para depurar) | `test-results/artifacts/...` con screenshot, video y `trace.zip`; abrir con `npx playwright show-trace <ruta>` |

`test-results/` está en `.gitignore`; las capturas se regeneran al ejecutar la suite y se adjuntan/revisan como evidencia del PR o de la tarjeta.

### Inspección manual con `playwright-cli`

```powershell
# Terminal 1: servidor aislado
$env:IRIS_DATA_DIR="$env:TEMP\iris-ui"; $env:IRIS_PORT="8765"; $env:IRIS_PRELOAD_MODEL="0"; $env:IRIS_STDIN_WATCHDOG="0"
.\venv\Scripts\python.exe iris_worker.py

# Terminal 2: exploración visible
playwright-cli open http://127.0.0.1:8765/image-analysis
playwright-cli resize 390 844
playwright-cli snapshot
playwright-cli screenshot --filename=test-results/evidence/manual-image-mobile.png
playwright-cli console
playwright-cli requests
playwright-cli close
```

Con la skill `impeccable` se revisan las capturas y la UI viva (jerarquía, responsive, accesibilidad y anti-patrones visuales). Si se pide una auditoría de diseño, cargar la skill y seguir sus comandos `critique`/`audit`/`adapt` según corresponda, adjuntando las capturas de escritorio y móvil generadas por Playwright.

### Flujo obligatorio por cambio de UI

1. `npm run build` (si se tocaron estilos/plantillas) y `.\venv\Scripts\python.exe -m pytest tests/ -q`.
2. Ejecutar `node scripts/run_e2e.mjs` con la ventana visible (o el spec correspondiente) y observar que avanza; si se queda bloqueado, revisar el log/timeout/watchdog.
3. Revisar las capturas de `test-results/evidence/` en escritorio y móvil (`375x812`, `390x844`, `360x800`) y corregir solapamientos, cortes o controles poco accesibles.
4. Completar el flujo funcional crítico (imagen, video, historial, live) con mocks o app real según disponibilidad; registrar la evidencia.
5. Verificar accesibilidad y semántica (etiquetas, foco por teclado, tamaños táctiles ≥ 24 px, encabezados sin saltos, iconos decorativos con `aria-hidden`, modales `<dialog>`, tablas con `caption`/`scope`) y documentar la revisión de contraste/legibilidad manual.
6. Registrar limitaciones conocidas (p. ej. sin VPS/móvil real o sin webcam física) y pedir la aprobación del usuario.

### Criterio de aceptación final del usuario (último evaluador)

Además de la verificación automática anterior, el usuario revisa el checklist del [anexo A de la auditoría](auditorias/2026-12-25-bugs-live-movil-imagen.md#anexo-a--criterio-de-aceptación-final-del-usuario-último-evaluador) y registra su aprobación explícita en la tarjeta de la tarea. Ninguna tarea de UI/live/imagen pasa a `Resuelto`/`Done` sin esa aprobación registrada.

Plantilla de registro en la tarjeta:

```
Aprobación del usuario:
- Fecha:
- PR/commit verificado:
- Evidencia revisada (capturas/tests/logs):
- Escenarios verificados:
- Limitaciones u observaciones aceptadas:
```

Si no hay VPS o móvil real disponible (como en `TASK-033`), la tarea puede quedar implementada y verificada con Playwright emulado, pero permanece en `Next`/`Now` hasta que el usuario apruebe explícitamente la evidencia disponible o se complete la prueba real.
