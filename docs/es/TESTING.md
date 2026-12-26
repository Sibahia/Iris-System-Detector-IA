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
| `test_analyze_image_endpoint_success` | POST imagen valida a `/analyze-image`, verifica 200, `is_anomaly=False`, `risk_percentage=11` |
| `test_analyze_image_endpoint_critical_risk` | Mock de arma detectada, verifica `risk_level="alto"`, `risk_percentage=76` |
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
        assert response.status_code == 200
        data = response.json()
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
- `e2e/helpers.js`: rutas, viewports, colectores de errores de consola/peticiones, fixture PNG oscuro válido (sin bloques blancos en las capturas), detección de desbordamiento horizontal y capturas de evidencia.
- `e2e/navigation.spec.js`: las 8 vistas cargan con HTTP 200, texto esperado y sin errores.
- `e2e/consistency.spec.js`: comprueba en escritorio y móvil que todas las vistas comparten fondo, header/footer, tipografía de títulos, padding del layout y estilo de `.surface-card` (paleta única y sin `style.css` legado).
- `e2e/responsive.spec.js`: escritorio y móvil `375x812`, `390x844`, `360x800`; `scrollWidth <= innerWidth`, controles fuera del viewport, columnas de grid y geometría del bento grid de la portada (3 + 2 en escritorio, una columna en móvil), hero centrado, tamaños de iconos/títulos y escala de iconos al hacer hover.
- `e2e/flows.spec.js`: flujos críticos con API mockeada (no requieren webcam, modelos ni VPS): imagen con resultado, video con polling de tarea, historial con modales JSON/cards, live iniciar/ver estado/detener, live legado (`/live`), error de apertura de cámara y comprobación de iconos dinámicos con `aria-hidden`.
- `e2e/model-info.spec.js`: apertura/cierre del modal de modelo en Imagen, Video y Stream (escritorio y móvil), cambio de modelo, cierre por botón/Escape/overlay, retorno de foco, modelo nuevo mockeado en caliente y estado degradado cuando `/models` falla.
- `e2e/accessibility.spec.js`: controles con nombre accesible, foco por teclado, objetivos táctiles ≥ 24 px, un único `h1`, jerarquía de encabezados sin saltos, iconos decorativos con `aria-hidden`, modales `<dialog>` nativos, dropzones enfocables y tablas con `caption`/`scope`.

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

### Evidencias generadas

| Evidencia | Ubicación / comprobación |
|---|---|
| Capturas escritorio y móvil | `test-results/evidence/desktop-<vista>.png` y `mobile-390x844-<vista>.png` |
| Capturas de flujos | `test-results/evidence/flow-image-desktop.png`, `flow-image-mobile.png`, `flow-video-mobile.png`, `flow-live-mobile.png`, `flow-live-legacy-mobile.png`, `flow-history-cards-modal-mobile.png`, `flow-history-json-modal-mobile.png`, `flow-model-info-desktop.png`, `flow-model-info-mobile.png` |
| Resultado de comprobaciones | Salida en verde de `npm run test:e2e` (navegación, consistencia visual, responsive, flujos y accesibilidad) |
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
