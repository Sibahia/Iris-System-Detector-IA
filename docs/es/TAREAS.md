# Tareas — Iris System Detector IA

Backlog operativo del proyecto. El diseño de la aplicación de escritorio (Tauri v2) está en [DISENO_ESCRITORIO.md](DISENO_ESCRITORIO.md); los hallazgos de calidad y seguridad en [auditorias/README.md](auditorias/README.md).

## Cómo usar este documento

- **Fuente de verdad del trabajo planificado.** Cada tarea tiene un ID estable (`TASK-###`) que no cambia; solo cambia su estado.
- **Estados**: `Now` (en curso; WIP máx. 3–5), `Next`, `Later`, `Blocked`, `Done`.
- **Regla de entrada**: una tarea no pasa a `Now` sin criterio de aceptación y comando de verificación.
- **Regla de actualización**: el estado se actualiza en el mismo PR que resuelve la tarea; al cerrarla se enlaza el PR/commit en la tarjeta.
- **Origen**: los IDs de auditoría (`SEC-xx`, `BUG-xx`, `PERF-xx`, etc.) no se duplican aquí; si una tarea los toca, se indica en `Origen` y el hallazgo conserva su seguimiento en la auditoría.
- **Detalle**: las tarjetas de este documento son la fuente completa de aceptación y verificación; el diseño explica el porqué.

### Resumen

| Estado | Tareas | Nº |
|---|---|---|
| `Now` | TASK-005 | 1 |
| `Next` | TASK-010, TASK-011, TASK-012, TASK-013, TASK-032, TASK-033, TASK-034, TASK-035, TASK-036, TASK-037 | 10 |
| `Later` | TASK-020, TASK-021, TASK-022, TASK-023, TASK-024, TASK-030 | 6 |
| `Blocked` | TASK-031 (falta certificado de firma) | 1 |
| `Done` | TASK-001, TASK-002, TASK-003, TASK-004, TASK-006 | 5 |
| **Total** | | **23** |

### Índice rápido

| ID | Tarea | Fase | Estado | Depende de |
|---|---|---|---|---|
| TASK-001 | Crear documentación de diseño y backlog | 0 | Done | — |
| TASK-002 | Configuración por entorno y rutas desacopladas | 0 | Done | — |
| TASK-003 | Entrypoint worker, apagado limpio y watchdog de stdin | 0 | Done | TASK-002 |
| TASK-004 | Readiness de arranque y precarga de modelos | 0 | Done | TASK-002, TASK-003 |
| TASK-005 | Build reproducible del sidecar (Windows/Linux) | 0 | Now | TASK-002, TASK-003, TASK-004 |
| TASK-006 | Detección de cámaras multiplataforma | 0 | Done | TASK-002 |
| TASK-010 | Scaffold Tauri v2 en `desktop/` | 1 | Next | — |
| TASK-011 | Supervisor Rust del worker | 1 | Next | TASK-003, TASK-005, TASK-010 |
| TASK-012 | Navegación a la UI y estados de error | 1 | Next | TASK-010, TASK-011 |
| TASK-013 | Métricas del PoC y decisión go/no-go | 1 | Next | TASK-011, TASK-012 |
| TASK-020 | Instaladores Windows/Linux y CI | 2 | Later | TASK-013 (go) |
| TASK-021 | Datos de usuario, migración y diagnóstico | 2 | Later | TASK-002, TASK-020 |
| TASK-022 | Recorte de runtime, tamaño y arranque | 2 | Later | TASK-005, TASK-013 |
| TASK-023 | Gate de hot paths en Rust | 2 | Later | TASK-013, TASK-022 |
| TASK-024 | Bandeja, auto-inicio y updater (diferido) | 2 | Later | TASK-020 |
| TASK-030 | Modo híbrido remoto | 3 | Later | `SEC-02`, TASK-012 |
| TASK-031 | Firma de código Windows (diferido) | 3 | Blocked | Certificado de firma |
| TASK-032 | Corregir detección/apertura de cámara live en laptop | 1 | Next | `BUG-13`, TASK-006 |
| TASK-033 | Corregir responsive móvil de la UI | 1 | Next | `BUG-14` |
| TASK-034 | Análisis de imagen asíncrono y tolerante a fallos en VPS/móvil | 1 | Next | `BUG-15` |
| TASK-035 | Investigar skills de testing de UI y criterio de evaluación final | 1 | Next | `CI-04` |
| TASK-036 | Ficha de información de modelos en la interfaz | 1 | Next | — |
| TASK-037 | Sistema de botones unificado y accesible en todas las vistas | 1 | Next | — |

---

## Now (WIP ≤ 5)

### TASK-005 — Build reproducible del sidecar (Windows y Linux)

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | Nuevo; relacionado `PERF-04` |
| Tamaño | L |
| Estado | Now |
| Depende de | TASK-002, TASK-003, TASK-004 |
| Responsable | — |
| Verificación | 2026-12-25 — build Windows OK (`dist/iris-worker/iris-worker.exe`, 683.8 MB); smoke con `/health` (`ready=true`, `preload=ok`), `/` 200, `/static/css/custom.css` 200 y shutdown 202/code 0. CI Linux (`sidecar-smoke` en PR #24, run 51848708406) en verde: artefacto `dist/iris-worker` 783 MB, `/health` `ready=true` con `database=ok` y `models=ok`, shutdown OK. Pendientes: build Linux local, medir tiempo de arranque y smoke en VM limpia sin Python. |

**Criterios de aceptación**
- Script de build (p. ej. `scripts/build_sidecar.ps1` y `.sh`, o spec de PyInstaller en `desktop/`) produce `--onedir` en ambos SO.
- Incluye: código Python, `templates/`, estáticos read-only (`css/`, `js/`, `fonts/`), modelos OpenVINO pre-exportados, ffmpeg de `imageio-ffmpeg`, librerías nativas de OpenVINO y metadatos de modelos. Excluye: Jupyter/pandas/matplotlib/dev, `venv/`, `.env`, DB, medios de ejemplo y `build new interface/`.
- Artefacto en `desktop/binaries/` o `dist/` (gitignored); tamaño y tiempo de arranque registrados en el PR.
- Smoke test en VM limpia sin Python instalado: arranca con `IRIS_DATA_DIR`, `IRIS_MODELS_DIR` e `IRIS_PORT` y `/health` responde 200.
- Smoke automático en CI (al menos Linux; Windows en el workflow de escritorio).

**Verificación**
- Windows: `$env:IRIS_DATA_DIR="$env:TEMP\iris-data"; $env:IRIS_PORT="8765"; .\dist\iris-worker\iris-worker.exe` (nombre orientativo) + `curl.exe -s http://127.0.0.1:8765/health`.
- Linux: `IRIS_DATA_DIR=/tmp/iris-data IRIS_PORT=8765 ./dist/iris-worker/iris-worker` + `curl -s http://127.0.0.1:8765/health`.
- VM sin Python: arranca y no escribe en el directorio de instalación.
- Tamaño: `Get-Item ... | Select Length` / `du -sh dist/`.

---

## Next

### TASK-010 — Scaffold Tauri v2 en `desktop/`

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo |
| Tamaño | S |
| Estado | Next |
| Depende de | — |
| Responsable | — |

**Criterios de aceptación**
- Estructura `desktop/src-tauri/` (crate Rust, `tauri.conf.json`, `capabilities/`, iconos) y `desktop/ui/` (splash local).
- `bundle.identifier` estable definido; `frontendDist` apunta a `../ui`; `withGlobalTauri: false`; devtools solo en debug.
- `capabilities` mínimas (`core:default` y lo imprescindible); sin permisos de `shell`/`fs`/`process` para el frontend.
- `tauri-plugin-single-instance`: la segunda instancia enfoca la primera y sale.
- `cargo tauri dev` abre el splash; `cargo tauri build` genera ejecutable release.

**Verificación**
- `cargo install tauri-cli --version "^2" --locked` (una vez) o `npx @tauri-apps/cli@^2`.
- `cd desktop/src-tauri && cargo tauri dev` muestra el splash; `cargo tauri build` termina en verde.
- Revisar `desktop/src-tauri/capabilities/*.json` y `tauri.conf.json`.
- Lanzar dos veces el binario: solo una ventana/instancia.

### TASK-011 — Supervisor Rust del worker

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo |
| Tamaño | L |
| Estado | Next |
| Depende de | TASK-003, TASK-005, TASK-010 |
| Responsable | — |

**Criterios de aceptación**
- Elige puerto libre en `127.0.0.1`, genera token aleatorio, resuelve rutas (`resource_dir`, `app_local_data_dir`), crea el layout de datos y lanza el sidecar (release) o el Python del venv (debug, `IRIS_DEV_PYTHON`) con todo el contrato `IRIS_*` y `cwd=<data>`.
- Sin ventana de consola en Windows (`CREATE_NO_WINDOW`); stdout/stderr a `<data>/logs/worker.log` con rotación; no se pierde el primer error si el worker muere antes de abrir el puerto.
- Espera `/health`: 200 → evento "listo" a la UI; 503 → muestra `checks`; timeout 90 s → error.
- Supervisión: si el hijo muere, backoff 1/2/4 s, máx. 3 intentos en 5 min; contador reiniciado tras 5 min estables; estado "reiniciando" visible; botón "Reintentar" resetea contadores.
- Apagado: `POST /internal/shutdown` con token → cerrar stdin → esperar 5–8 s → Job Object / kill de grupo. Nunca reiniciar durante apagado intencional.
- Windows: Job Object con `KILL_ON_JOB_CLOSE` asignado al hijo. Linux: `process_group(0)` y kill del grupo.

**Verificación**
- Matar worker (`Stop-Process -Name iris-worker -Force` / `kill -9`) → reinicio y `/health` 200 en ≤ 5 s; la UI se recupera.
- Crash loop (p. ej. ruta de binario inválida) → se detiene tras 3 intentos y muestra error.
- 20 ciclos abrir/cerrar ventana → `Get-Process iris-worker` / `pgrep -af iris-worker` vacío.
- `<data>/logs/worker.log` con contenido tras un fallo simulado.

### TASK-012 — Navegación a la UI y estados de error

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo |
| Tamaño | M |
| Estado | Next |
| Depende de | TASK-010, TASK-011 |
| Responsable | — |

**Criterios de aceptación**
- Al estar `ready`, la ventana navega a `http://127.0.0.1:<puerto>/` (`WebviewUrl::External`) y muestra la UI real (landing, video, imagen, vivo, historial, logs).
- Estados de UI: inicio (splash con estado), error con detalle y acciones "Reintentar", "Abrir logs", "Copiar diagnóstico"; indicador si el worker se está reiniciando.
- Allowlist de navegación: solo el origen del worker local (o el remoto configurado en Fase 3); destinos no permitidos se bloquean o se abren en el navegador del SO si son externos.
- `window.open('/static/videos/...')` y `/static/images/...` de `logs.js` funcionan dentro de la app (misma ventana o ventana Tauri de confianza), sin abrir navegador.
- Enlaces externos (`target="_blank"`) se abren en el navegador del sistema.

**Verificación**
- Manual en Windows y Linux: recorrer las 8 vistas, analizar video e imagen, abrir un video del historial, comprobar el enlace externo de contributors.
- Simular worker caído al arrancar: aparece splash de error con acciones; "Reintentar" arranca de nuevo.
- Verificar que contenido remoto (si se probara una URL externa) no tiene acceso a `window.__TAURI__`/IPC.

### TASK-013 — Métricas del PoC y decisión go/no-go

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo |
| Tamaño | S |
| Estado | Next |
| Depende de | TASK-011, TASK-012 |
| Responsable | — |

**Criterios de aceptación**
- Script/checklist reproducible que registra: arranque en frío y caliente hasta UI usable, RSS shell+WebView en reposo, RSS del stack completo en reposo y bajo carga (1 stream en vivo + 1 análisis de video), tiempo de recuperación, tamaño de artefactos y 0 huérfanos tras 20 ciclos.
- Comparación con la línea base actual (navegador + servidor local) en la misma máquina.
- Informe en el PR y decisión explícita go/no-go contra los umbrales de [DISENO_ESCRITORIO.md §6.1](DISENO_ESCRITORIO.md#61-criterios-gonogo-del-mvp-task-013); si es no-go, motivo y siguiente acción.

**Verificación**
- Windows (ejemplo): sumar `WorkingSet64` de `iris-desktop`, `iris-worker` y procesos `msedgewebview2`.
- Linux (ejemplo): `ps -o rss= -p $(pgrep -d, -f 'iris-worker|WebKitWebProcess|iris-desktop') | awk '{s+=$1} END {printf "%.0f MB\n", s/1024}'`.
- Marcas de tiempo de arranque en `shell.log`.

### TASK-032 — Corregir detección y apertura de cámara en live/laptop

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | `BUG-13` (auditoría [AUD-2026-12-25-01](auditorias/2026-12-25-bugs-live-movil-imagen.md)); relacionado `BUG-11`, `PERF-01`, TASK-006 |
| Tamaño | M |
| Estado | Next |
| Depende de | TASK-006 |
| Responsable | — |
| Verificación | Pendiente — requiere tests, prueba en laptop con webcam y aprobación del usuario como último evaluador (anexo A de la auditoría). |

**Criterios de aceptación**
- `LiveStreamDetector.start()` abre fuentes locales con backend por SO y fallback (`DSHOW→MSMF/ANY` en Windows, `V4L2→ANY` en Linux, `AVFOUNDATION→ANY` en macOS), liberando siempre el capturador si una apertura falla.
- `detect_cameras`/`GET /live/cameras` responden de forma acotada sin acumular hilos huérfanos ni devolver `[]` si ya se detectó una cámara; el resultado se refleja en la UI.
- `POST /live/start` ejecuta la apertura/carga del modelo fuera del event loop y devuelve un motivo claro cuando no puede abrir la cámara.
- `live.html` y `stream.html` llenan el selector desde `/live/cameras`, mantienen respaldo de cámara 0 y muestran error/reintento claros.
- `DEPLOYMENT.md` y el manual documentan que Docker Desktop Windows no tiene passthrough de webcam y que el uso local debe ser nativo/sidecar de escritorio.

**Verificación**
- `pytest tests/test_cameras.py tests/test_live_stream.py` (backend/fallback, liberación de capturador, endpoint no bloqueante y errores).
- Prueba manual en laptop con webcam: iniciar live, ver feed, detener y volver a iniciar sin reiniciar el servidor; `/live/cameras` lista la cámara.
- **Aprobación final del usuario** en su laptop según el checklist del anexo A de la auditoría; registrar fecha/commit/evidencia en esta tarjeta antes de pasar a `Done`.

### TASK-033 — Corregir responsive móvil de la UI

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | `BUG-14` (auditoría [AUD-2026-12-25-01](auditorias/2026-12-25-bugs-live-movil-imagen.md)); relacionado `PERF-06` |
| Tamaño | M |
| Estado | Next |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-25 — Implementado: `npm run build` OK; `pytest tests/ -q` (169 passed, 10 deselected); Playwright en escritorio y `375x812`/`390x844`/`360x800` sin overflow horizontal ni errores de consola/red, con capturas en `test-results/evidence/`; flujos de imagen, video, historial y live (incluido `/live` legado) verificados con API mockeada. Diseño unificado con parciales y componentes compartidos (`.app-shell`, `.app-header`, `.app-main`, `.page-title`, `.surface-card`, `.btn-primary`, `.field-label`, `.input-field`), paleta única y estados oscuros para previews/resultados/feed; fixture E2E oscuro válido en lugar del PNG blanco. 2026-12-26 — Pulido: títulos de herramientas a 48 px en escritorio, cabecera/footer con marca SVG propia, copy unificado y semántica HTML (landmarks, fieldset/legend, tablas con caption y scope, dropzones `<button>`, modales `<dialog>`); evidencias y suite E2E actualizadas. 2026-12-26 — Sistema de botones unificado en todas las vistas con geometría 44 px/radio 10 px y 36 px/radio 8 px, controles de formulario a 44 px, acción de cabecera 36/44 px, `.modal-close` 44/36 px, `.model-info-trigger` ghost 36 px y dropzone con radio 16 px; E2E de botones (24 tests) y responsive sin overflow en escritorio y 390x844. 2026-12-27 — Verificación vigente: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) y `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; detalle en [TESTING.md](TESTING.md). Pendiente: prueba en móvil real/VPS y aprobación final del usuario (anexo A); permanece en `Next`. |

**Criterios de aceptación**
- Se añaden utilidades responsive en `static/css/custom.css` (`.metrics-grid`, `.class-cards-grid`, `.modal-cards-grid`) y se eliminan todos los `gridTemplateColumns` inline de `images.js`, `video.js`, `stream.js` y `logs.js`.
- Plantillas mobile-first en `images`, `video`, `stream`, `logs`, `terminal_logs`, `contributing`, `index` y `live`: paddings/headers/títulos escalados (`px-4 md:px-grid-margin`, `h-16 md:h-20`, `text-[28px] md:text-display-lg`), botones de resultados accesibles y tablas con `min-w` dentro de su wrapper con scroll horizontal.
- `live.html` queda integrado al sistema Tailwind/JS responsive o con estilos responsive completos, sin anchos fijos.
- `static/css/tailwind.css` regenerado (`npm run build`).

**Verificación**
- `npm run build` sin errores y `pytest tests/ -q`.
- Playwright/verificación directa en `375x812`, `390x844` y `360x800`: `document.documentElement.scrollWidth <= window.innerWidth`, sin errores de consola/red y controles visibles/clicables en todas las vistas.
- Capturas desktop + móvil adjuntas y prueba en móvil real contra VPS.
- **Aprobación final del usuario** según el checklist del anexo A de la auditoría; registrar evidencia antes de pasar a `Done`.

### TASK-034 — Análisis de imagen asíncrono y tolerante a fallos en VPS/móvil

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | `BUG-15` (auditoría [AUD-2026-12-25-01](auditorias/2026-12-25-bugs-live-movil-imagen.md)); relacionado `PERF-01`, `BUG-05` |
| Tamaño | L |
| Estado | Next |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-27 — Implementado: `POST /analyze-image` responde `202 {task_id}`; `run_image_analysis_task` ejecuta la carga del detector, la inferencia y el guardado en segundo plano con estado/progreso en `TASKS` (`queued`/`processing`/`completed`/`failed`, progreso 10/40/80/100), semáforo con timeout de 30 s (`IMAGE_TASK_ACQUIRE_TIMEOUT`), limpieza del temporal en `finally` y `X-Idempotency-Key` devuelve el mismo `task_id`. `images.js` usa `AbortController`, polling a `/tasks/{task_id}` con reintentos transitorios (máx. 3), pausa/reanudación con `visibilitychange`, parada ante 404/fallo, timeout total de 180 s y limpieza garantizada de carga/progreso; `images.html` añade barra/estado accesible. Se evaluó la precarga opcional del modelo de imagen y se deja desactivada por defecto para no sumar RAM/arranque al modelo de vídeo ya precargado (el detector queda cacheado por modelo tras la primera carga). Docs: `docs/es/API.md`, `docs/en/API.md`, `DEPLOYMENT.md` (Nginx: `client_body_timeout 300s` y timeouts de proxy), `USUARIO.md`/`USER_MANUAL.md`. QA local: `pytest tests/test_image.py tests/test_upload_security.py tests/test_dynamic_models_api.py -q` → 58 passed; `pytest tests/ -q` → 180 passed, 10 deselected, 6 warnings; `npm run build` OK sin cambios en `tailwind.css`; E2E headless 108 passed, 0 failed (5 nuevos en `e2e/image-async.spec.js`). Pendiente: prueba real de subida en móvil/VPS con red lenta y aprobación del usuario (anexo A); permanece en `Next`. |

**Criterios de aceptación**
- `POST /analyze-image` valida/guarda el temporal y responde `202 {task_id}`; la inferencia y el guardado corren en segundo plano con estado/progreso en `TASKS`, semáforo adquirido con timeout dentro de la tarea y limpieza del temporal en `finally`.
- La carga del detector/modelo ocurre fuera del event loop; se evalúa precarga opcional del modelo por defecto.
- `images.js` usa `AbortController` para subida y polling, `X-Idempotency-Key`, polling a `/tasks/{task_id}` con reintentos tolerantes a timeouts transitorios, manejo de `visibilitychange`, parada ante 404/fallo, timeout total con mensaje claro y `showLoading(false)` garantizado.
- `images.html` muestra barra/estado de progreso; las respuestas no JSON (502/504 de nginx) producen un mensaje útil.
- Se actualizan `docs/es/API.md`, `docs/en/API.md`, `tests/test_image.py`, `tests/test_upload_security.py` y la configuración Nginx documentada en `DEPLOYMENT.md`.

**Verificación**
- `pytest tests/test_image.py tests/test_upload_security.py -q` (éxito, fallo, limpieza de temporales, idempotencia y concurrencia).
- Subida real de imagen (incluida una grande) desde móvil contra VPS con red lenta simulada: progreso visible, nunca queda “Procesando…” infinito, resultado e historial correctos y reintento sin duplicados.
- **Aprobación final del usuario** según el checklist del anexo A de la auditoría; registrar evidencia antes de pasar a `Done`.

### TASK-035 — Investigar skills de testing de UI y definir evaluación final del usuario

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | `CI-04` (auditoría [AUD-2026-12-25-01](auditorias/2026-12-25-bugs-live-movil-imagen.md)); relacionado `BUG-13`, `BUG-14`, `BUG-15` |
| Tamaño | M |
| Estado | Next |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-25 — Implementado: guía y comandos en `docs/es/TESTING.md` y `docs/en/TESTING.md`; suite E2E Playwright (`navigation`, `consistency`, `responsive`, `flows`, `accessibility`) con ventana visible por defecto, `slowMo`, timeouts y watchdog; `node scripts/run_e2e.mjs` en verde (56 tests). 2026-12-26 — Skills `frontend-design` y `frontend-design-deslop` instaladas y usadas junto a `impeccable`, `playwright-cli`, `test-driven-development`, `verification-before-completion` y `code-review`; suite ampliada a 63 tests (`model-info.spec.js`, portada con bento grid 3+2, hero centrado, iconos grandes y animados en escritorio y apilado en móvil, foco en dropzones, jerarquía de encabezados, iconos decorativos con `aria-hidden`, tablas con caption/scope y modales `<dialog>`). 2026-12-26 — Suite ampliada a 99 tests con `e2e/buttons.spec.js` (24 tests: geometría, contraste, foco, disabled, toggle, carga estable, doble clic, copiar, contribuidores e iconos) y ampliaciones en `helpers`/`consistency`/`accessibility`/`flows`/`icons`/`model-info`; `npm run build` OK (`tailwindcss v4.3.2`); `node scripts/run_e2e.mjs --headless` 99 passed, 0 failed, 0 omitted (2.3m) y `node scripts/run_e2e.mjs` 99 passed, 0 failed, 0 omitted (4.7m); `pytest` 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); DEF-1 detectado y corregido antes de la repetición final; evidencias regeneradas y logs `final-e2e-headless-r2.log`/`final-e2e-headed-r2.log`. 2026-12-27 — Verificación vigente: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) y `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; detalle en [TESTING.md](TESTING.md). Pendiente: confirmación explícita del usuario sobre el criterio y checklist de aprobación; permanece en `Next`. |

**Criterios de aceptación**
- Investigar las skills/herramientas disponibles en el entorno (`impeccable`, `playwright-cli`, MCPs de navegador u otras) y documentar en `docs/es/TESTING.md` y `docs/en/TESTING.md` cuál usar, con comandos reproducibles y ejemplos.
- El agente puede ejecutar directamente la app y detectar automáticamente: errores de consola/peticiones fallidas, overflow horizontal/solapamientos en viewports móviles, flujos funcionales críticos y comprobaciones básicas de accesibilidad.
- Evidencia obligatoria por cambio de UI: capturas desktop+móvil, resultado de comprobaciones automáticas, consola/red sin errores y flujo funcional completado; se añaden tests E2E Playwright para los flujos críticos.
- Documentar el **criterio de aceptación final del usuario como último evaluador** (checklist por hallazgo, escenarios y registro de aprobación, enlazado al anexo A de la auditoría) y hacerlo obligatorio para cerrar tareas de UI/live/imagen.

**Verificación**
- Seguir la guía documentada sobre una vista de ejemplo y aportar las evidencias que genere el agente.
- `npx playwright test` (o el comando documentado) ejecuta los flujos críticos.
- El usuario revisa y confirma explícitamente el criterio y el checklist de aprobación.

### TASK-036 — Ficha de información de modelos en la interfaz

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo; relacionado con TASK-033, TASK-035 |
| Tamaño | M |
| Estado | Next |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-26 — Implementado: `src/detection/model_info.py` devuelve fichas en español para modelos curados y fallback para modelos nuevos; `/models` añade `details[nombre].info` de forma aditiva; modal `<dialog>` accesible con foco, Escape, overlay y retorno de foco en Imagen, Video y Stream; `model-info.js` centraliza la carga de `/models` y muestra resumen, grupos, alertas con riesgo y recomendación. Pruebas unitarias nuevas en `tests/test_model_info.py` y `tests/test_dynamic_models_api.py`; E2E en `e2e/model-info.spec.js` y capturas en `test-results/evidence/` (`flow-model-info-desktop.png`, `flow-model-info-mobile.png`). 2026-12-26 — Regresión verificada sin cambios backend: `.\venv\Scripts\python.exe -m pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed; suite completa 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); contrato `/models` intacto; `model-info.spec.js` incluido en la suite de 99 tests. 2026-12-27 — Verificación vigente: `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, log `final-e2e-headless-r4.log`) y `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; detalle en [TESTING.md](TESTING.md). Pendiente: revisión de evidencias y aprobación explícita del usuario; permanece en `Next`. |

**Criterios de aceptación**
- `/models` mantiene sus claves actuales y añade `details[nombre].info` sin rutas internas ni descripciones de datasets.
- Los cuatro modelos incluidos tienen ficha curada (uso, qué detecta, alertas con riesgo y recomendación); un modelo nuevo descubierto en caliente obtiene una ficha generada automáticamente.
- Imagen, Video y Stream muestran un botón **Ver detalles del modelo** bajo el selector, un resumen del modelo activo y un modal nativo `<dialog>` con cierre por botón, Escape y overlay, foco inicial y retorno al disparador.
- El modal actualiza su contenido al cambiar de modelo; si `/models` falla, el selector y el botón muestran un estado degradado comprensible.
- E2E cubre apertura/cierre en escritorio y móvil, cambio de modelo, modelo dinámico mockeado y ausencia de overflow; accesibilidad sin iconos decorativos sin `aria-hidden`.

**Verificación**
- `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q`.
- `npm run build` y `node scripts/run_e2e.mjs --headless` (incluye `e2e/model-info.spec.js`).
- Revisar `test-results/evidence/flow-model-info-desktop.png` y `flow-model-info-mobile.png`; aprobación explícita del usuario antes de pasar a `Done`.

### TASK-037 — Sistema de botones unificado y accesible en todas las vistas

| Campo | Valor |
|---|---|
| Fase | 1 |
| Origen | Nuevo; relacionado con TASK-033, TASK-035, TASK-036 |
| Tamaño | M |
| Estado | Next |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-26 — Implementado: tokens de botón (color, geometría y foco) y sistema en `static/css/layout.css`, `static/css/source.css` y `static/css/tailwind.css`; variantes `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger` y `.btn-danger-soft`; modificadores `.btn-sm`, `.btn-icon` y `.btn-toggle` con `[aria-pressed="true"]`; geometría 44 px/radio 10 px y 36 px/radio 8 px; iconos 18/16 px; hover/active solo sin `disabled`/`aria-disabled`; focus-visible único de 2 px sólido `#ff8c00` con offset 2 px; danger hover `#b91c1c` (6.47:1 con blanco) y primary `#ff8c00` con `#111415` (7.93:1); secondary reforzado (fondo 0.10/borde 0.20, hover 0.16/0.30); inputs/selects a 44 px; acción de cabecera 36/44 px; `.modal-close` 44/36 px; `.model-info-trigger` ghost de 36 px; `.dropzone` con radio 16 px; foco en checkbox/range; `static/fonts/fonts.css` mueve `.material-symbols-outlined` a `@layer components` para que funcionen las utilidades `text-*` (DEF-1 resuelto); `--text-label-xs`/`--font-label-xs` definidos, tokens muertos eliminados y `--color-on-primary` añadido. Plantillas/JS: Contribuidores sin falsos botones (`span.btn-*` eliminados, `.card-cta` no interactiva); toggle de clases accesible (`role=group`, `aria-label="Vista de clases"`, `aria-controls="cards-detail-content"`, `aria-pressed` inicial y sin intercambiar clases); acciones de fila con `btn-primary btn-sm`, `btn-secondary btn-sm btn-icon` y `btn-danger-soft btn-sm btn-icon`; botón `{ }` reemplazado por icono `data_object`; “Cerrar” y “Filtrar” secundarios; carga con ancho estable (≤1 px), `aria-busy`, `disabled`, spinner y restauración en éxito/error; doble envío bloqueado en stream/live; copiar con estado único, anuncio `role=status aria-live=polite` y deshabilitado durante carga/error; copy de dropzones “seleccionar”; “Ver clases” en lugar de “Ver Cards”. QA: `npm run build` OK (`tailwindcss v4.3.2`); `node scripts/run_e2e.mjs --headless` → 99 passed, 0 failed, 0 omitted (2.3m); `node scripts/run_e2e.mjs` (ventana visible) → 99 passed, 0 failed, 0 omitted (4.7m); `pytest` 176 passed, 10 deselected, 6 warnings (`datetime.utcnow()`); `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed con contrato `/models` intacto y sin cambios backend; nuevo `e2e/buttons.spec.js` con 24 tests; ampliaciones en helpers/consistency/accessibility/flows/icons/model-info; DEF-1 detectado y corregido antes de la repetición final; `test-results/evidence/` regenerado (39 capturas, 11 de estados de botón, p. ej. `buttons-states-hover-danger-desktop.png`, `buttons-states-loading-stream-desktop.png`, `buttons-states-selected-modal-mobile.png`, `buttons-states-focus-contributors-desktop.png`); logs `final-e2e-headless-r2.log` y `final-e2e-headed-r2.log`. 2026-12-27 — Pase correctivo: cerradas las 6 observaciones de final-review (guarda de `navigator.clipboard` en `logs.js`/`terminal_logs.js` sin `alert()` en el copiado, con error “No se pudo copiar al portapapeles.” visible y anunciado en `role=status` y botón habilitado; `#video-dropzone` sin `rounded-xl` y `.dropzone` sin `!important`, con comentario de salvaguarda de iconos y DEF-1 resuelto; foco Live legado `#startBtn`→`#stopBtn`→`#startBtn` con retorno en fallo y sin robo de foco; copy de dropzones asertado; estados vacíos de Historial/Logs fuera del scroller y visibles a 390 px; constantes compartidas en `e2e/fixtures.js`). QA final: `npm run build` OK; `pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings; `pytest tests/test_model_info.py tests/test_dynamic_models_api.py -q` → 13 passed sin cambios backend y contrato `/models` intacto; `node scripts/run_e2e.mjs --headless` → 102 passed, 0 failed, 0 omitted (2.9m, exit 0, log `final-e2e-headless-r3.log`); `node scripts/run_e2e.mjs` → 102 passed, 0 failed, 0 omitted (5.0m, exit 0, log `final-e2e-headed-r3.log`); `e2e/buttons.spec.js` 27 tests; `test-results/evidence/` regenerado con 42 capturas (nuevas `buttons-copy-error-desktop.png`, `buttons-empty-history-mobile.png`, `buttons-empty-terminal-logs-mobile.png`). 2026-12-27 — Notas finales: `terminal_logs.js` no llama a `setLogsEmpty(false)` al iniciar `loadLogs`, el estado vacío no parpadea con auto-refresh y API lenta (3.2 s manual + test E2E); `e2e/fixtures.js` sin claves sin uso (`ghostMutedFg`, `onSurface`, `toggleSelectedHoverBg` consumidas) y `BUTTON_METRICS.dropzone.radius = 16` con radio 16 px asertado en `#dropzone-zone`/`#video-dropzone`; QA final: `npm run build` OK; `pytest tests/ -q` → 176 passed, 10 deselected, 6 warnings; focal 13 passed sin cambios backend y contrato `/models` intacto; `node scripts/run_e2e.mjs --headless` → 103 passed, 0 failed, 0 omitted (3.0m, exit 0, log `final-e2e-headless-r4.log`); `node scripts/run_e2e.mjs` → 103 passed, 0 failed, 0 omitted (5.5m, exit 0, log `final-e2e-headed-r4.log`); `e2e/buttons.spec.js` 28 tests; `test-results/evidence/` regenerado con 42 capturas (timestamps 27/12/2026 16:46–16:51, sin nombres nuevos). Pendiente: revisión de evidencias y aprobación explícita del usuario; permanece en `Next`. |

**Criterios de aceptación**
- Tokens y variantes únicos de botón (`primary`, `secondary`, `ghost`, `danger`, `danger-soft`) y modificadores (`btn-sm`, `btn-icon`, `btn-toggle`) compartidos por todas las vistas; geometría 44 px/radio 10 px (compacto 36 px/radio 8 px) e iconos 18/16 px; contraste AA en primary y danger hover; focus-visible único de 2 px `#ff8c00` con offset 2 px; hover/active solo sin `disabled`/`aria-disabled`.
- Controles de formulario a 44 px, acción de cabecera 36/44 px, `.modal-close` 44/36 px, `.model-info-trigger` ghost 36 px y dropzones con radio 16 px; checkbox y range con foco visible.
- Contribuidores sin falsos botones ni interactivos anidados (`.card-cta` no interactiva); toggle de clases accesible con `role=group`/`aria-pressed`; acciones de fila compactas con icono `data_object` en lugar de `{ }`; “Cerrar”/“Filtrar” secundarios; “Ver clases” en lugar de “Ver Cards” y copy de dropzones “seleccionar”.
- Estados de carga con ancho estable (≤1 px), `aria-busy`, `disabled`, spinner y restauración en éxito/error; doble envío bloqueado en stream/live; copiar con estado único “Copiado”, anuncio `role=status aria-live=polite` y deshabilitado durante carga/error.
- `e2e/buttons.spec.js` cubre el contrato (geometría, contraste, foco, disabled, toggle, carga estable, doble clic, copiar, contribuidores e iconos); `npm run build`, `pytest` y la suite E2E completa en verde.

**Verificación**
- `npm run build` y `.\venv\Scripts\python.exe -m pytest tests/ -q`.
- `node scripts/run_e2e.mjs --headless` y `node scripts/run_e2e.mjs` (ventana visible); revisar `test-results/evidence/buttons-states-*.png` y los logs vigentes `test-results/final-e2e-headless-r4.log` / `test-results/final-e2e-headed-r4.log`.
- Aprobación explícita del usuario antes de pasar a `Done`.

---

## Later

### TASK-020 — Instaladores Windows y Linux + CI

| Campo | Valor |
|---|---|
| Fase | 2 |
| Origen | Nuevo; relacionado `PERF-05` |
| Tamaño | L |
| Estado | Later |
| Depende de | TASK-013 con decisión go |
| Responsable | — |

**Criterios de aceptación**
- Workflow GitHub Actions (nuevo, p. ej. `.github/workflows/desktop.yml`) con matriz Windows + Ubuntu 22.04: construye sidecar, ejecuta Tauri build y publica artefactos.
- Windows: instalador NSIS x64 sin firmar; documentar SmartScreen y publicar SHA-256. Linux: `.deb` x64 con dependencias declaradas (`webkit2gtk-4.1`, GTK, `gstreamer1.0-libav`, plugins GStreamer necesarios); `.rpm`/AppImage opcionales.
- Iconos, nombre de producto, `bundle.identifier` y versión alineados con `app.version`.
- Instalación/desinstalación probadas en VM limpia; datos de usuario no se borran al desinstalar (o se documenta).
- Prueba de humo: reproducción de video H.264 procesado y feed MJPEG en ambos SO.

**Verificación**
- `cargo tauri build` local y en CI; descargar artefactos.
- Windows: `Get-Item desktop\src-tauri\target\release\bundle\nsis\*.exe | Select Name, @{n='MB';e={[math]::Round($_.Length/1MB,1)}}`.
- Linux: `dpkg-deb -I <archivo>.deb` (dependencias) y `du -h <archivo>.deb`.
- VM limpia Windows 10/11 y Ubuntu 22.04/24.04: instalar, abrir, analizar video, cerrar.

### TASK-021 — Datos de usuario, migración y diagnóstico

| Campo | Valor |
|---|---|
| Fase | 2 |
| Origen | Nuevo |
| Tamaño | M |
| Estado | Later |
| Depende de | TASK-002, TASK-020 |
| Responsable | — |

**Criterios de aceptación**
- Layout de [DISENO_ESCRITORIO.md §4.6](DISENO_ESCRITORIO.md#46-rutas-de-datos) verificado en ambos SO; ruta efectiva escrita en `shell.log`.
- Primera ejecución crea DB y carpetas; importación opcional de una DB existente con copia de seguridad previa y verificación de integridad (`PRAGMA integrity_check`). Documentado en el manual de usuario.
- Aviso/error claro si `IRIS_DATA_DIR` está en OneDrive, carpeta de red o ruta no escribible.
- Acción "Abrir carpeta de datos" y rotación de logs.

**Verificación**
- Windows: `%LOCALAPPDATA%\<identifier>` contiene `storage/`, `media/`, `logs/`, `tmp/`.
- Linux: `${XDG_DATA_HOME:-~/.local/share}/<identifier>` ídem.
- Tests unitarios de resolución de rutas y validación de borrado dentro de media.

### TASK-022 — Recorte de runtime, tamaño y arranque

| Campo | Valor |
|---|---|
| Fase | 2 |
| Origen | `PERF-04`, `PERF-02` |
| Tamaño | M |
| Estado | Later |
| Depende de | TASK-005, TASK-013 |
| Responsable | — |

**Criterios de aceptación**
- `requirements` de runtime separado (o lista de exclusión para PyInstaller) sin Jupyter, notebooks, matplotlib/seaborn/plotly, pandas/polars, statsmodels ni herramientas de desarrollo; eliminar duplicados de OpenCV si procede.
- Evaluar si `torch` puede excluirse en runtime una vez pre-exportados los modelos OpenVINO y sin cargar `.pt`; si no es posible, dejarlo documentado.
- Métricas antes/después: tamaño del instalador, RSS en reposo y tiempo de arranque. Suite de tests en verde y los 4 modelos funcionando.

**Verificación**
- `pytest tests/ -q`; smoke de inferencia con `best.pt`, `gun_detector.pt`, `gun.pt` y `suspicious.pt` (o sus equivalentes OpenVINO).
- Comparar `du`/`Get-Item` y RSS con los valores de TASK-013.

### TASK-023 — Gate de hot paths en Rust

| Campo | Valor |
|---|---|
| Fase | 2 |
| Origen | Nuevo (puerta de decisión) |
| Tamaño | S |
| Estado | Later |
| Depende de | TASK-013, TASK-022 |
| Responsable | — |

**Criterios de aceptación**
- Perfilado (CPU/tiempo) que decide o descarta candidatos:
  1. Servido de estáticos/medios por protocolo custom de Tauri en lugar de FastAPI (solo si es cuello de botella).
  2. Prioridad/nice del worker desde el supervisor (opcional).
  3. MJPEG/fan-out: **no** mover a Rust antes de corregir `BUG-04` en Python (captura única + publicación del último frame); moverlo exigiría cruzar frames por IPC o mover también la inferencia.
  4. Subidas grandes: resolver en Python leyendo en chunks a disco; no requiere Rust.
- Decisión documentada (ADR breve o nota en `DISENO_ESCRITORIO.md`) con datos.

**Verificación**
- Informe de perfilado y revisión en PR.
- Si se implementa algún candidato: pruebas de regresión y métricas antes/después.

### TASK-024 — Bandeja, auto-inicio y updater (diferido)

| Campo | Valor |
|---|---|
| Fase | 2 |
| Origen | Nuevo (diferido) |
| Tamaño | M |
| Estado | Later |
| Depende de | TASK-020 |
| Responsable | — |

**Criterios de aceptación (propuesta; alcance a definir con producto)**
- Ocultar a bandeja manteniendo el worker vivo; salida explícita limpia.
- Auto-inicio opcional por usuario.
- Actualizador firmado con canal estable y rollback.

**Verificación**
- Pruebas manuales por SO cuando se priorice.

### TASK-030 — Modo híbrido remoto

| Campo | Valor |
|---|---|
| Fase | 3 |
| Origen | Nuevo; depende de `SEC-02` |
| Tamaño | M |
| Estado | Later |
| Depende de | `SEC-02` resuelto, TASK-012 |
| Responsable | — |

**Criterios de aceptación**
- Selector Local/Remoto persistente; en Remoto no se lanza sidecar; URL solo HTTPS (o `localhost`); navegación restringida al host configurado; sin IPC de Tauri accesible; manejo de errores de red/certificado; login según el mecanismo de `SEC-02`.
- Documentar que las cámaras de vivo en remoto son las del servidor.

**Verificación**
- Probar con URL inválida y certificado inválido.
- Comprobar en la vista remota que `window.__TAURI__`/IPC no existe.
- Flujo de login E2E contra servidor con autenticación.

---

## Blocked

### TASK-031 — Firma de código Windows (diferido)

| Campo | Valor |
|---|---|
| Fase | 3 |
| Origen | Nuevo (diferido) |
| Tamaño | S |
| Estado | Blocked — requiere certificado de firma (OV/EV) |
| Depende de | Certificado de firma de código |
| Responsable | — |

**Criterios de aceptación**
- Ejecutables/instalador firmados; SmartScreen sin advertencia de editor desconocido; pipeline de firma documentado y protegido (secretos en CI).

**Verificación**
- `Get-AuthenticodeSignature` válido en VM limpia.

---

## Done

### TASK-001 — Crear documentación de diseño y backlog

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | Nuevo (documentación) |
| Tamaño | S |
| Estado | Done |
| Depende de | — |
| Responsable | — |

**Criterios de aceptación**
- Creados `docs/es/DISENO_ESCRITORIO.md`, `docs/en/DESKTOP_DESIGN.md`, `docs/es/TAREAS.md` y `docs/en/TASKS.md`, con el formato y las tareas `TASK-001`..`TASK-031`.
- Índices `docs/es/README.md` y `docs/en/README.md` actualizados; espejos en inglés sincronizados.
- Enlaces relativos válidos.

**Verificación**
- Revisión del PR; comprobar enlaces relativos y que ambos idiomas listan las mismas tareas.

### TASK-002 — Configuración por entorno y rutas desacopladas

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | Nuevo (habilita sidecar); relacionado `PERF-05` |
| Tamaño | M |
| Estado | Done |
| Depende de | — |
| Responsable | — |
| Verificación | 2026-12-25 — `pytest tests/test_config_and_paths.py`; arranque con `IRIS_DATA_DIR` aislado y borrado seguro probados. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; checks CI en verde. |

**Criterios de aceptación**
- Módulo de configuración central que lee `IRIS_HOST`, `IRIS_PORT`, `IRIS_DATA_DIR`, `IRIS_MODELS_DIR` e `IRIS_RESOURCE_DIR` con defaults que reproducen el comportamiento actual (`0.0.0.0:8000` y rutas del repo cuando las variables no están definidas).
- `DB_PATH` configurable (hoy fijo a `src/storage/` en `src/storage/database.py`).
- `TEMPLATES_DIR`, `STATIC_DIR`, `VIDEOS_DIR`, `IMAGES_DIR` y `MODELS_DIR` derivan de la configuración. Con `IRIS_DATA_DIR` definido, DB, medios, logs y temporales van ahí y no se escribe nada en el repo ni en `resource_dir`.
- Se mantienen las URLs `/static/videos/<archivo>` y `/static/images/<archivo>` (montajes separados: medios desde data dir, assets read-only desde recursos).
- El borrado de videos/imágenes valida que la ruta resuelta está dentro de `<data>/media`; rechaza path traversal y rutas heredadas fuera de ese directorio.
- Directorios mutables creados al arrancar; temporales de subida bajo `<data>/tmp`.

**Verificación**
- `.\venv\Scripts\python.exe -m pytest tests/ -q` (Windows) / `./venv/bin/python -m pytest tests/ -q` (Linux).
- Arrancar con `IRIS_DATA_DIR=<temp>` y comprobar que no aparecen archivos nuevos en `static/` ni en `src/storage/`.
- `docker compose up -d` + `curl http://localhost:8000/health` sigue funcionando sin variables `IRIS_*`.
- Test nuevo: `DELETE /history/{id}` con ruta manipulada devuelve error y no borra fuera de `<data>/media`.

### TASK-003 — Entrypoint worker, apagado limpio y watchdog de stdin

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | Nuevo; relacionado `PERF-01` (no lo resuelve) |
| Tamaño | M |
| Estado | Done |
| Depende de | TASK-002 |
| Responsable | — |
| Verificación | 2026-12-25 — `pytest tests/test_worker.py`: health, `/internal/shutdown` (401/404/202) y EOF de stdin con salida 0 en < 5 s. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; checks CI en verde. |

**Criterios de aceptación**
- Nuevo entrypoint delgado (p. ej. `iris_worker.py` en la raíz) que ejecuta Uvicorn programáticamente: un solo proceso, `workers=1`, sin `reload` ni `debug`, host y puerto desde `IRIS_HOST`/`IRIS_PORT`, `timeout_graceful_shutdown` de 5–8 s.
- `POST /internal/shutdown`: deshabilitado si no hay `IRIS_SESSION_TOKEN`; 401 con token incorrecto; 202 y apagado limpio (cierre de streams activos, liberación de recursos, `server.should_exit`) con token correcto.
- Watchdog de stdin: al recibir EOF (el shell cerró el pipe o murió) se dispara el mismo apagado limpio; hilo daemon que no bloquea el event loop.
- En Linux, `SIGTERM` produce salida limpia con código 0. En Windows no se depende de señales POSIX.
- El token nunca se escribe en logs.

**Verificación**
- Tests: arranque con puerto temporal → `/health` 200; `POST /internal/shutdown` sin token (401/404), con token (202) → proceso termina en < 5 s con código 0.
- Cerrar stdin del proceso y comprobar salida en < 5 s (Windows y Linux).
- Tras apagar: `Get-Process iris-worker` / `pgrep -af iris-worker` sin resultados.
- `pytest tests/ -q`.

### TASK-004 — Readiness de arranque y precarga de modelos

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | `PERF-02` |
| Tamaño | M |
| Estado | Done |
| Depende de | TASK-002, TASK-003 |
| Responsable | — |
| Verificación | 2026-12-25 — `pytest tests/test_readiness.py`; `/health` con `ready/pid/api_min`, precarga y ausencia de export runtime probados. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; checks CI en verde. |

**Criterios de aceptación**
- Exportación OpenVINO movida a build/empaquetado: el arranque nunca exporta modelos; si falta un `*_openvino_model/`, el build falla o el modelo se marca como no disponible.
- Precarga del modelo por defecto en `lifespan` vía `to_thread` (no bloquea el event loop). Carga de nombres de clase sin instanciar `YOLO(pt)` completo cuando exista el `metadata.yaml` de OpenVINO.
- `/health` añade `ready` (bool), `pid` y `api_min`; `ready=true` solo cuando el servidor acepta tráfico y la DB está ok. Modelo ausente/disco crítico siguen dando 503 `degraded` con detalle en `checks`.
- Contrato reflejado en `DISENO_ESCRITORIO.md` y en [API.md](API.md).

**Verificación**
- Test: borrar un `*_openvino_model/` no provoca exportación en runtime; `/health` informa el modelo faltante.
- Medir tiempo desde spawn hasta `ready=true` en arranque limpio (se usa en TASK-013).
- `pytest tests/ -q` + tests de `/health` (200/503).

### TASK-006 — Detección de cámaras multiplataforma

| Campo | Valor |
|---|---|
| Fase | 0 |
| Origen | `BUG-11` (V4L2 solo Linux), `SEC-05` (bloqueo del event loop) |
| Tamaño | S |
| Estado | Done |
| Depende de | TASK-002 |
| Responsable | — |
| Verificación | 2026-12-25 — `pytest tests/test_cameras.py` (backend por SO con mock, liberación de capturadores, endpoint con timeout); sin webcam física en este entorno. PR #24 (https://github.com/Sibahia/Iris-System-Detector-IA/pull/24), commit a7e9e0f; checks CI en verde. |

**Criterios de aceptación**
- `detect_cameras` selecciona backend por SO: `CAP_V4L2` en Linux; `CAP_DSHOW` o `CAP_MSMF` en Windows.
- Se ejecuta fuera del event loop (`to_thread` o handler `def`) y con timeout acotado; libera siempre los capturadores.
- `/live/cameras` responde en < 2 s incluso sin cámaras.
- En modo remoto (Fase 3) no se usa enumeración local; queda documentado.

**Verificación**
- Tests con capturador mockeado por SO.
- Manual: webcam USB detectada en Windows; `/dev/video0` en Linux con usuario en grupo `video`.
- `Invoke-RestMethod http://127.0.0.1:8765/live/cameras` / `curl -s http://127.0.0.1:8765/live/cameras`.

---

## Tareas de auditoría relacionadas (no duplicar)

Estas tareas existen en la auditoría y **no** se marcan como resueltas por el proyecto de escritorio; se referencian y pueden priorizarse en paralelo:

- `BUG-04` — Feed MJPEG concurrente sobre un único capturador (prerrequisito conceptual de TASK-023).
- `SEC-02` — API sin autenticación: **resuelto** en `src/auth.py` (roles operador/admin); desbloquea TASK-030.
- `PERF-01` — Monolito y bloqueo del event loop (TASK-003/006 evitan añadir más bloqueo, no lo resuelven).
- `PERF-04` — `requirements.txt` inflado (TASK-005/022 lo mitigan en el build de escritorio).
- Subidas de hasta 300 MB en RAM — se resolverán en Python, fuera de este plan.

---

## Chuleta de verificación

```powershell
# Python (Windows)
.\venv\Scripts\python.exe -m pytest tests/ -q

# Sidecar en desarrollo
$env:IRIS_DATA_DIR="$env:TEMP\iris-data"; $env:IRIS_PORT="8765"
.\venv\Scripts\python.exe iris_worker.py
curl.exe -s http://127.0.0.1:8765/health

# Métricas RAM (Windows, nombres orientativos)
$names = 'iris-desktop','iris-worker','msedgewebview2'
Get-Process -Name $names -ErrorAction SilentlyContinue |
  Measure-Object WorkingSet64 -Sum |
  ForEach-Object { '{0:N0} MB' -f ($_.Sum/1MB) }

# Huérfanos / recuperación (Windows)
Get-Process iris-worker -ErrorAction SilentlyContinue
Stop-Process -Name iris-worker -Force   # debe reiniciarse solo en <= 5 s
```

```bash
# Python (Linux)
./venv/bin/python -m pytest tests/ -q

# Sidecar en desarrollo
IRIS_DATA_DIR=/tmp/iris-data IRIS_PORT=8765 ./venv/bin/python iris_worker.py
curl -s http://127.0.0.1:8765/health

# Métricas RAM (Linux, nombres orientativos)
ps -o rss= -p $(pgrep -d, -f 'iris-worker|WebKitWebProcess|iris-desktop') \
  | awk '{s+=$1} END {printf "%.0f MB\n", s/1024}'

# Huérfanos / recuperación (Linux)
pgrep -af iris-worker
kill -9 <pid>   # debe reiniciarse solo en <= 5 s
```

```bash
# Tauri (desde desktop/src-tauri)
cargo tauri dev
cargo tauri build

# Instalador / tamaño
# Windows: Get-Item desktop\src-tauri\target\release\bundle\nsis\*.exe | Select Name, Length
# Linux:   du -h desktop/src-tauri/target/release/bundle/deb/*.deb
```
