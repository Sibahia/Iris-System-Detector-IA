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
| `Next` | TASK-010, TASK-011, TASK-012, TASK-013 | 4 |
| `Later` | TASK-020, TASK-021, TASK-022, TASK-023, TASK-024, TASK-030 | 6 |
| `Blocked` | TASK-031 (falta certificado de firma) | 1 |
| `Done` | TASK-001, TASK-002, TASK-003, TASK-004, TASK-006 | 5 |
| **Total** | | **17** |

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
