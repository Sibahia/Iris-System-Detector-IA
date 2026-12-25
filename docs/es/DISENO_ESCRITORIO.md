# Diseño de la aplicación de escritorio (Tauri v2) — Iris System Detector IA

| Campo | Valor |
|---|---|
| ID | PLAN-2026-12-24-DESKTOP |
| Fecha | 2026-12-24 |
| Estado | Aprobado — ejecución en curso (ver [TAREAS.md](TAREAS.md)) |
| Alcance | Empaquetar el sistema web actual (FastAPI + YOLO/OpenVINO/ByteTrack + SQLite) como aplicación de escritorio ligera con Tauri v2 (Rust), manteniendo intacto el motor Python |
| Base auditada | [Auditoría general 2026-12-24](auditorias/2026-12-24-auditoria-general.md) (commit `f317fee`, rama `feature/alejandro`) |
| Backlog | [TAREAS.md](TAREAS.md) |

---

## 1. Objetivo y no-objetivos

### Objetivo
Crear un cliente de escritorio nativo por cliente que:
- Abra la UI web actual en una ventana nativa (WebView2 en Windows, WebKitGTK en Linux) sin navegador externo ni URL manual.
- Lance, supervise y apague limpiamente el backend FastAPI/Uvicorn local como proceso hijo (sidecar).
- Use directorios estándar del SO para datos mutables y recursos de solo lectura.
- Permita a futuro un modo híbrido visor contra un servidor/VPS remoto.
- Deje preparado el terreno para bandeja del sistema, auto-inicio, actualizador y licencia local.

### No-objetivos del MVP
- Reescribir la inferencia, la API o el pipeline YOLO/OpenVINO/ByteTrack en Rust.
- Embeber la UI (`templates/`, `static/`) dentro de Tauri.
- Corregir por sí solo hallazgos de auditoría como `BUG-04` (MJPEG duplicado por espectador), `SEC-02` (sin autenticación), `PERF-01` (bloqueo del event loop) o `PERF-04` (dependencias infladas). Se referencian; algunas tareas los mitigan parcialmente, pero el proyecto de escritorio no los marca como resueltos.
- Soportar macOS, ARM ni multiusuario/multisesión en el MVP.
- Modo remoto en el MVP (se diseña; se implementa en Fase 3).

---

## 2. Decisiones confirmadas

| Tema | Decisión |
|---|---|
| Plataformas MVP | **Windows x64 y Linux x64**. macOS y ARM quedan fuera del MVP (sin fecha). |
| Dependencias Linux | Se acepta que el paquete `.deb`/`.rpm` dependa de WebKitGTK 4.1, GTK y plugins GStreamer instalados por el sistema. AppImage no es requisito del MVP. |
| Firma de código Windows | **No hay certificado disponible.** El PoC y la primera distribución van sin firmar; se documenta el aviso de SmartScreen/antivirus. La firma queda como tarea futura condicionada a obtener certificado (`TASK-031`). |
| Umbrales go/no-go | Aceptados los umbrales tentativos de la sección 6.1; se recalibran con la primera medición de `TASK-013` sin cambiar los criterios funcionales. |
| Enfoque | Shell nativo + sidecar Python; sin reescritura de inferencia. Sin sobreingeniería: nada de bandeja/updater/licencia en el MVP. |

---

## 3. Arquitectura objetivo

```mermaid
graph TD
    subgraph Cliente["Máquina del cliente (Windows x64 / Linux x64)"]
        subgraph Tauri["App Tauri v2 (Rust)"]
            SPLASH["Splash local (desktop/ui)<br/>estado de arranque y errores"]
            WIN["Ventana principal<br/>WebView2 / WebKitGTK"]
            SUP["Supervisor Rust<br/>puerto, spawn, health, backoff,<br/>shutdown, Job Object / process group, logs"]
            SPLASH --> WIN
            SUP --> WIN
        end

        subgraph Worker["Sidecar Python (PyInstaller onedir)"]
            API["FastAPI + Uvicorn<br/>1 worker, 127.0.0.1:PUERTO"]
            ING["Motor actual<br/>YOLO + OpenVINO + ByteTrack"]
            DB[("SQLite WAL<br/>&lt;data&gt;/storage/anomaly_history.db")]
            MEDIA[("Medios generados<br/>&lt;data&gt;/media/{videos,images}")]
            RES[("Recursos read-only<br/>templates, static, modelos OpenVINO")]
            API --> ING
            API --> DB
            API --> MEDIA
            API --> RES
        end

        WIN -->|"HTTP same-origin<br/>UI, fetch, MJPEG, /static"| API
        SUP -->|"spawn + env IRIS_*<br/>stdout/stderr → logs/worker.log"| API
        SUP -->|"GET /health, POST /internal/shutdown"| API
    end

    subgraph Futuro["Fase 3 (opcional)"]
        REMOTE["Servidor/VPS remoto HTTPS<br/>(requiere SEC-02)"]
    end
    WIN -.->|"modo remoto: sin sidecar, sin IPC Tauri"| REMOTE
```

### Principios
1. **Una sola fuente de UI**: la UI sigue siendo la de FastAPI; el WebView carga su origen. Tauri solo aporta splash, ventana, ciclo de vida y capacidades nativas.
2. **Un solo escritor SQLite**: un worker Uvicorn y una sola instancia de la app (`single-instance`).
3. **Read-only vs writable**: recursos de la app inmutables en `resource_dir`; todo lo que se escribe (DB, medios, logs, temporales, config) en directorios de usuario del SO.
4. **Rust orquesta, Python infiere**: el sidecar es el binario existente empaquetado; no se reescribe lógica de negocio.
5. **Seguridad por defecto**: loopback, token de sesión, sin IPC de Tauri para contenido remoto, allowlist de navegación.

---

## 4. Decisiones técnicas detalladas

### 4.1 Carga de la UI

**Decisión:** splash local embebido y, cuando el worker está listo, navegación a `http://127.0.0.1:<puerto>/` (URL externa al origen Tauri).

- Splash: `desktop/ui/index.html` como `frontendDist`. Muestra fases ("Iniciando motor…", "Cargando modelos…", error con detalle) y acciones "Reintentar", "Abrir logs", "Copiar diagnóstico".
- La ventana principal se crea o navega con `WebviewUrl::External` una vez `/health` devuelve 200.
- **No** se embeben `templates/` ni `static/` en Tauri: la UI usa `fetch('/models')`, rutas relativas, `<img src="/live/feed/main">`, `<video>` y páginas servidas dinámicamente; embeberlos exigiría CORS, reescritura de rutas y duplicación de assets.
- Comportamiento en WebView (se define en `TASK-012`):
  - `logs.js` hace `window.open('/static/videos/...')`: abrir en la misma ventana o en una ventana Tauri secundaria de confianza.
  - Enlaces externos (`target="_blank"`, p. ej. GitHub en `contributing.html`): abrir en el navegador del SO.
  - Allowlist de navegación: solo el origen del worker local (`http://127.0.0.1:<puerto>`) o, en modo remoto, el host configurado. Bloquear cualquier otro destino.
- La CSP actual de FastAPI se mantiene (la UI se sirve same-origin). La CSP del splash se define en `tauri.conf.json`.

**Alternativa descartada:** embeber la UI en Tauri y proxear la API. Añade CORS, reescritura de URLs y rompe el modo remoto trivial.

### 4.2 Empaquetado del backend Python

| Opción | Veredicto | Motivo |
|---|---|---|
| **PyInstaller `--onedir`** | **Recomendado** | Arranque sin extracción a temp, layout predecible, menos heurísticas de antivirus que `--onefile`, depurable |
| PyInstaller `--onefile` | Descartado | Extrae todo a `%TEMP%` en cada arranque (lento), más falsos positivos de antivirus |
| Python embebido + venv (`python-build-standalone`) | Plan B | Más transparente, pero instalador más grande y gestión de entorno propia; solo si PyInstaller falla con OpenVINO/torch |
| Nuitka | Descartado en MVP | Builds muy lentos y frágiles con torch/ultralytics; ganancia marginal de arranque |
| Venv del sistema | Solo desarrollo | Exige Python instalado; inviable para cliente final |

Reglas de empaquetado:
- Spec en `desktop/iris_worker.spec` y scripts `scripts/build_sidecar.ps1` (Windows) / `scripts/build_sidecar.sh` (Linux); salida `dist/iris-worker/iris-worker(.exe)` (gitignored). El script falla si algún `*.pt` no tiene su `*_openvino_model/`.
- **Construir por SO** (PyInstaller no cross-compila): CI `windows-latest` y `ubuntu-22.04` (compatibilidad glibc amplia); job `sidecar-smoke` en Linux valida arranque y apagado.
- **Modelos OpenVINO pre-exportados en build**, nunca en la primera petición (`PERF-02`). Se copian como recurso read-only y se pasan con `IRIS_MODELS_DIR`.
- **Contenido del bundle**: código Python, plantillas y estáticos read-only (`css/`, `js/`, `fonts/`), modelos `*_openvino_model/`, `metadata.yaml`, binario ffmpeg de `imageio-ffmpeg` y librerías nativas de OpenVINO.
- **Hooks a validar**: `ultralytics` (configs/paquetes), `openvino` (librerías nativas), `imageio_ffmpeg` (binario), `cv2`; usar `--collect-all`/hook personalizado donde haga falta y verificar en VM limpia.
- **Recorte**: no incluir dependencias de desarrollo ni Jupyter/pandas/matplotlib en el build (`PERF-04`). Se detalla y mide en `TASK-022`.
- **Dev vs release**: en desarrollo (`debug_assertions`) Rust puede lanzar el Python del venv (`IRIS_DEV_PYTHON`) apuntando al entrypoint del repo; en release lanza el binario empaquetado del `resource_dir`. No empaquetar `venv/`, `.env`, `anomaly_history.db`, medios de ejemplo ni `build new interface/`.

### 4.3 Estructura propuesta en el repositorio

```
desktop/
  src-tauri/        # crate Rust (Tauri v2), tauri.conf.json, capabilities/, iconos
  ui/               # splash local (frontendDist); único frontend embebido
  binaries/         # sidecar PyInstaller generado (gitignored, no versionar)
```

- El backend Python sigue en la raíz (`app.py`, `src/`, `templates/`, `static/`, `models/`, `tests/`).
- No se toca el flujo Docker/VPS: los defaults actuales se conservan cuando las variables `IRIS_*` no están definidas.
- El sidecar se lanza desde Rust con `tokio::process::Command` resolviendo la ruta en `resource_dir`. No se usa `tauri-plugin-shell` desde JS. Si en el futuro se usara `bundle.externalBin`, recordar el sufijo de target triple en el nombre del binario; **la decisión actual es spawn directo desde Rust** para controlar entorno, pipes, Job Objects y orden de apagado.

### 4.4 Contrato Rust ↔ Python

Variables de entorno (contrato mínimo):

| Variable | Obligatoria en escritorio | Default sin definir (Docker/VPS) | Uso |
|---|---|---|---|
| `IRIS_HOST` | Sí (`127.0.0.1`) | `0.0.0.0` | Interfaz de escucha |
| `IRIS_PORT` | Sí (dinámico) | `8000` | Puerto de escucha |
| `IRIS_DATA_DIR` | Sí | Sin definir (rutas actuales del repo) | Raíz de datos mutables |
| `IRIS_MODELS_DIR` | Sí (recurso read-only) | `<repo>/models` | Modelos disponibles |
| `IRIS_RESOURCE_DIR` | Opcional (deriva modelos/plantillas/estáticos) | `<repo>` | Recursos read-only |
| `IRIS_SESSION_TOKEN` | Sí (32 bytes aleatorios en hex/base64) | Sin definir → endpoint de apagado deshabilitado | Autentica `POST /internal/shutdown` |
| `IRIS_API_KEY` | Recomendada en servidor (operador) | Sin definir → API abierta (solo local/Docker) | Autentica la API (cabecera `X-API-Key`, Bearer o Basic) |
| `IRIS_ADMIN_KEY` | Recomendada en servidor (admin) | Cae a `IRIS_API_KEY` | Rol admin: `/configure-email`, `/live/*`, `DELETE` |
| `IRIS_PRELOAD_MODEL` | Opcional (`1`) | `1` | Precarga el modelo por defecto en `lifespan`; `0` la desactiva |
| `IRIS_STDIN_WATCHDOG` | Opcional (`1`) | `1` | Apagado al recibir EOF de stdin; `0` lo desactiva |
| `IRIS_LOG_LEVEL` | Opcional | `INFO` | Nivel de log del worker |

Otros ajustes: `PYTHONUNBUFFERED=1`; hilos de OpenVINO/OMP según política de CPU (se evalúa en Fase 2); `DEVICE=cpu` por defecto.

Endpoints y contrato HTTP:

| Endpoint | Contrato |
|---|---|
| `GET /health` | Ya existe: `200` solo si `status=healthy`; `503` si `degraded` (modelo faltante, disco < 10 %, error DB). Devuelve `{status, version, timestamp, checks:{database, disk_free_gb, models, preload}}` más `ready` (bool; solo true con servidor aceptando tráfico y DB ok), `pid` y `api_min` (`1.0`). El supervisor debe mostrar el JSON de error, no reintentar a ciegas. |
| `POST /internal/shutdown` | Nuevo. Requiere `X-Iris-Session: <token>` (o `Authorization: Bearer`). Si `IRIS_SESSION_TOKEN` no está definido, responde 404/403 (deshabilitado). Token incorrecto → 401. Token correcto → 202 y apagado limpio (señalar `server.should_exit`, cerrar Uvicorn). |
| `--version` del worker (opcional) | Imprimir versión/commit y salir 0; útil para CI y diagnóstico. |

Entrypoint de escritorio:
- Nuevo módulo delgado (p. ej. `iris_worker.py` en la raíz) que importa `app` y ejecuta Uvicorn **programáticamente** (`uvicorn.Config` + `uvicorn.Server`) para poder señalar `should_exit` desde el endpoint interno.
- Un solo proceso, `workers=1`, sin `reload`, sin `debug`, `timeout_graceful_shutdown` ~5–8 s.
- Watchdog de stdin: hilo que lee `sys.stdin`; al recibir EOF (el shell murió o cerró el pipe) dispara el mismo apagado limpio. Rust debe pasar `stdin(Stdio::piped())` y mantener el handle abierto mientras el shell viva. Es la red de seguridad de huérfanos independiente del SO.
- En Windows no hay `SIGTERM` POSIX: el apagado normal es por endpoint interno y/o EOF de stdin; `TerminateProcess` es el último recurso.

### 4.5 Ciclo de vida, supervisión y puertos

1. **Instancia única** (`tauri-plugin-single-instance`): la segunda instancia enfoca la ventana existente y sale.
2. **Rutas**: resolver `resource_dir`, `app_local_data_dir` y `app_config_dir`; crear subcarpetas de datos si faltan (`storage/`, `media/videos/`, `media/images/`, `logs/`, `tmp/`, `cache/`).
3. **Puerto dinámico**: Rust hace `TcpListener::bind("127.0.0.1:0")`, obtiene el puerto y libera el listener; lo pasa por `IRIS_PORT`. Si el worker falla al bindear (`EADDRINUSE`), el supervisor reintenta con nuevo puerto (máx. 3).
4. **Spawn**: `cwd = <data>` para que ningún path relativo caiga en `Program Files`/montaje read-only; `CREATE_NO_WINDOW` en Windows; stdout/stderr a `<data>/logs/worker.log` con rotación (consola solo en dev).
5. **Readiness**: sondear `GET /health` cada 250–500 ms; timeout 90 s (primer arranque incluye precarga de modelo). Con 200 → navegar. Con 503 → mostrar `checks`. Con timeout → error con detalle y acceso a logs.
6. **Supervisión**: esperar al hijo. Si muere inesperadamente, backoff 1 s → 2 s → 4 s, máximo 3 reinicios en 5 minutos; luego estado de error con "Reintentar". El contador se reinicia tras 5 minutos de uptime estable. El splash/UI informa cuando el worker se reinicia.
7. **Apagado** (cerrar ventana o salida explícita): marcar "apagando" para no reiniciar; `POST /internal/shutdown` con token; cerrar stdin; esperar 5–8 s; si sigue vivo, matar árbol/Job Object. En Linux, `SIGTERM` al grupo como alternativa/complemento.
8. **Sin huérfanos**:
   - Windows: Job Object con `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` asignado al hijo; si el shell muere (incluso por crash), el SO mata al worker.
   - Linux: `process_group(0)` y `kill(-pgid, SIGTERM/SIGKILL)`; además EOF de stdin.
   - Cualquier ruta de error del shell debe cerrar stdin/matar antes de salir.
9. **Medición**: registrar marcas de tiempo de spawn, primer 200 de `/health` y navegación completada (base de `TASK-013`).

### 4.6 Rutas de datos

| Dato | Windows | Linux | Notas |
|---|---|---|---|
| Ejecutable, sidecar, templates, css/js/fonts, modelos | `resource_dir()` (instalación en `Program Files` o carpeta portable) | `resource_dir()` (`.deb`: `/usr/lib/<app>`; nunca escribir ahí) | Solo lectura |
| SQLite (`anomaly_history.db`) | `<data>\storage\` (bajo `%LOCALAPPDATA%\<identifier>`) | `$XDG_DATA_HOME/<identifier>/storage/` | Evitar OneDrive/Roaming y unidades de red |
| Medios (`videos/`, `images/`) | `<data>\media\videos`, `<data>\media\images` | `$XDG_DATA_HOME/<identifier>/media/{videos,images}` | Escribibles; crecen sin límite en el MVP |
| Logs | `<data>\logs\` | `$XDG_DATA_HOME/<identifier>/logs/` | Rotación; `worker.log`, `shell.log` |
| Temporales de subida | `<data>\tmp\` | `$XDG_DATA_HOME/<identifier>/tmp/` | Limpiar al arrancar |
| Config / licencia (futuro) | `%APPDATA%\<identifier>\` vía `app_config_dir()` | `$XDG_CONFIG_HOME/<identifier>/` | Solo si existe; no guardar secretos en claro |

Notas:
- Resolver rutas siempre con la API de paths de Tauri v2 (`app.path().app_local_data_dir()`, `resource_dir()`, etc.); los valores exactos de la tabla son orientativos. Registrar la ruta efectiva en `shell.log` al arrancar y exponer "Abrir carpeta de datos" en diagnóstico (`TASK-021`).
- `<identifier>` = `bundle.identifier` de `tauri.conf.json` (propuesta: `com.sibahia.iris`). No cambiarlo después: mueve la carpeta de datos.
- Layout dentro de `<data>`: `storage/`, `media/videos/`, `media/images/`, `logs/`, `tmp/`, `cache/`.
- **Compatibilidad de URLs**: la UI usa `/static/videos/<archivo>` y `/static/images/<archivo>`, y la DB guarda rutas de fichero. Montar en FastAPI:
  - `/static/videos` → `<data>/media/videos`
  - `/static/images` → `<data>/media/images`
  - `/static` → `<resource>/static` (css/js/fonts; montar las rutas específicas antes que el prefijo general)
- **Seguridad de borrado**: las rutas guardadas en DB se borran solo si el path resuelto cae dentro de `<data>/media`; rechazar path traversal y rutas absolutas heredadas de desarrollo.
- **Compatibilidad hacia atrás**: sin `IRIS_DATA_DIR`, los defaults actuales del repo/Docker se conservan (DB en `src/storage/`, medios en `static/videos|images`, modelos en `models/`). Docker/VPS no deben romperse.
- **Migración**: instalación nueva arranca con DB vacía (se inicializa sola). Importar una DB existente es opcional (`TASK-021`): copia de seguridad previa + verificación de integridad SQLite. No migrar automáticamente desde el clon de desarrollo.
- No usar `static/` de `resource_dir` para medios generados (en `.deb`/AppImage es read-only). Los medios de ejemplo del repo no se empaquetan.

### 4.7 Seguridad del shell

- Tauri v2: `capabilities` mínimas (`core:default` y lo imprescindible), `withGlobalTauri: false`, devtools desactivado en release, sin permisos de `fs`/`shell`/`process` para el frontend.
- La UI se carga desde un origen externo (loopback): **no** habilitar `dangerousRemoteDomainIpcAccess`. Así la página no puede invocar comandos nativos aunque hubiera XSS (`SEC-04`).
- Navegación restringida por allowlist de orígenes; enlaces externos al navegador del SO.
- Worker solo en `127.0.0.1`; token de sesión aleatorio por ejecución para apagado (y base de auth local futura). No loguear el token.
- Modo remoto (Fase 3): solo `https://` (excepto `localhost`), validación estricta de certificado, sin IPC de Tauri, sin sidecar; requiere `SEC-02` resuelto en el servidor.
- Sin firma de código en Windows: documentar en README/USUARIO que SmartScreen mostrará "Editor desconocido" y que algunos antivirus pueden marcar el ejecutable de PyInstaller; publicar el SHA-256 de cada release y no prometer instalación silenciosa.
- No incluir `.env`, `anomaly_history.db`, `venv/`, secretos ni configuraciones locales (p. ej. `opencode.json`) en el instalador/sidecar.

### 4.8 Modo híbrido remoto (Fase 3, diseño)

**Estado de `SEC-02`:** resuelto en aplicación (`src/auth.py`, `IRIS_API_KEY`/`IRIS_ADMIN_KEY`, roles operador/admin; `/health` y estáticos públicos). Un despliegue público debe definir las claves; sin ellas la API mantiene el modo abierto local/Docker.

- Ajuste persistente `connection.mode = local | remote` + `remote.url`.
- En `remote`: no se lanza sidecar; la ventana navega a la URL remota (HTTPS obligatoria salvo loopback); sin IPC; allowlist limitada a ese origen; timeout y mensaje claro si no hay red.
- El flujo de autenticación del visor remoto usará `IRIS_API_KEY` (o el mecanismo de login que se defina sobre `SEC-02`).
- En remoto, las cámaras de la página de vivo son las del **servidor**, no las del cliente (no se enumera `/live/cameras` local).

---

## 5. Riesgos y compatibilidad multiplataforma

| # | Área | Windows | Linux | Mitigación | Tarea |
|---|---|---|---|---|---|
| R1 | Motor WebView | WebView2 (Chromium), normalmente preinstalado en Win10/11; en entornos cerrados sin red puede faltar el runtime | WebKitGTK 4.1; versión según distro; Wayland/X11 | Declarar dependencias en `.deb`; documentar requisitos; para Windows offline evaluar instalar runtime WebView2 (bootstrapper offline o fixed version) | TASK-020 |
| R2 | Video H.264 | El video se genera con libx264 + yuv420p + faststart: se reproduce en WebView2 | WebKitGTK requiere plugins GStreamer (`gstreamer1.0-libav`, `gst-plugins-good/bad`); sin ellos `<video>` falla | Declarar dependencias y probar reproducción de un video procesado en cada SO antes de cerrar TASK-020 | TASK-020 |
| R3 | MJPEG en `<img>` | Soportado | Soportado; verificar comportamiento real | Incluir prueba de `/live/feed` en el smoke test de TASK-012 | TASK-012 |
| R4 | Cámaras | `detect_cameras` actual usa `CAP_V4L2`: no funciona en Windows | V4L2 funciona; usuario en grupo `video` | Backend por SO (DirectShow/MSMF en Windows), fuera del event loop, timeout | TASK-006 |
| R5 | Procesos | Sin señales POSIX; riesgo de consola visible y huérfanos | Grupos de procesos y `SIGTERM` funcionan | Job Object + `CREATE_NO_WINDOW`; endpoint de apagado + stdin watchdog; grupo de procesos en Linux | TASK-003/011 |
| R6 | Firma / antivirus | Sin certificado: SmartScreen "Editor desconocido"; antivirus puede marcar PyInstaller | — | Documentar; publicar SHA-256; `--onedir` reduce sospechas; firma diferida a TASK-031 | TASK-020/031 |
| R7 | Rutas | `Program Files` solo lectura; evitar OneDrive/Roaming para SQLite y medios | `.deb` read-only; XDG para datos | Separación recurso/datos; `cwd=<data>`; validar espacios/acentos | TASK-002/021 |
| R8 | Empaquetado Python | Hooks de OpenVINO/ultralytics/imageio-ffmpeg; binario grande | Igual; glibc según runner | Build por SO en CI; VM limpia; medir tamaño/arranque; recorte en Fase 2 | TASK-005/022 |
| R9 | SQLite | Un escritor garantizado con 1 worker + 1 instancia | Igual | Single-instance + `workers=1`; no abrir la DB desde el shell | TASK-010/011/021 |
| R10 | Arranque / tamaño | Instalador grande por Python + OpenVINO + torch; primer arranque más lento | Igual | Pre-export OpenVINO, precarga, recorte de dependencias, medir | TASK-004/005/013/022 |
| R11 | Auth / remoto | `SEC-02` pendiente | Igual | Modo remoto bloqueado hasta resolver `SEC-02` | TASK-030 |
| R12 | Actualizaciones | Sin updater en MVP | Igual | Actualización manual por instalador en MVP; updater firmado en TASK-024 | TASK-024 |

---

## 6. Fases y criterios go/no-go

### Fase 0 — Prerrequisitos en Python (sin Tauri)
Que el backend pueda ejecutarse como worker de escritorio en cualquier ruta, con cierre limpio y readiness real.
Tareas: `TASK-001`..`TASK-006`. Salida: sidecar ejecutable en Windows y Linux que arranca con `IRIS_*`, responde `/health`, se apaga limpio y no deja huérfanos ni escribe fuera de data dir.

Estado (2026-12-25): `TASK-001`..`TASK-004` y `TASK-006` completadas y verificadas localmente; `TASK-005` con build Windows + smoke local y job CI Linux (pendiente build Linux local y smoke en VM limpia sin Python).

### Fase 1 — PoC Tauri (go/no-go del shell)
Tareas: `TASK-010`..`TASK-013`. Salida: app de escritorio mínima que abre la UI real, supervisa el worker y se cierra sin huérfanos, con informe de métricas.

### Fase 2 — Empaquetado y optimización
Tareas: `TASK-020`..`TASK-024`. Salida: instaladores instalables en máquina limpia Windows y Linux, con documentación de requisitos y decisión documentada sobre hot paths.

### Fase 3 — Producto (opcional)
Tareas: `TASK-030`, `TASK-031`. Salida: modo visor remoto seguro y distribución firmada si el negocio lo requiere.

### 6.1 Criterios go/no-go del MVP (`TASK-013`)

Umbrales tentativos aceptados; se recalibran con la primera medición sin relajar los funcionales:

| Criterio | Umbral | Cómo se mide |
|---|---|---|
| Shell + WebView en reposo (sin worker) | ≤ 250 MB RSS | Suma de procesos del shell/WebView |
| Stack completo en reposo (shell + worker con modelo precargado) | ≤ 1.5 GB RSS | Suma de todos los procesos (referencia: `DEPLOYMENT.md` estima 1.5–2.5 GB en servidor) |
| Arranque en caliente hasta UI usable | ≤ 15 s | Marca de tiempo spawn → navegación completada |
| Primer arranque (sin caché de SO) | ≤ 30 s | Igual, en VM recién instalada |
| Recuperación tras matar worker | ≤ 5 s | `Stop-Process`/`kill -9` → `/health` 200 y UI operativa |
| Huérfanos tras 20 aperturas/cierres | 0 | `Get-Process`/`pgrep` |
| Instalador Windows | ≤ 1 GB (tentativo) | Tamaño del artefacto; si se supera, ejecutar TASK-022 antes de seguir |
| Reproducción de video procesado | OK en Windows y Linux | Prueba manual/E2E en TASK-020 |

Funcionales (obligatorios): ventana con UI usable, stream MJPEG visible, análisis de video e imagen completan, cierre limpio sin huérfanos, recuperación tras caída, segunda instancia enfoca la primera.

Regla: si fallan los funcionales o los umbrales de arranque/RAM/instalador no se cumplen tras una iteración de recorte (`TASK-022`), no se avanza a Fase 2; se documenta el motivo y se decide entre ajustar alcance o replantear (p. ej. quedarse en modo servidor web).

---

## 7. Preguntas abiertas para fases posteriores

- ¿Se mantiene el modo remoto en el roadmap de producto o se decide tras el MVP?
- ¿Se prioriza `SEC-02` (auth) en paralelo a Fase 1 para desbloquear `TASK-030`?
- ¿Quién asume el certificado de firma Windows (OV/EV) y en qué plazo?
- ¿AppImage y macOS/ARM entran tras el MVP? (fuera de alcance hoy)
- ¿Política de retención de medios generados en escritorio (hoy sin límite, igual que en servidor)?

---

## 8. Documentación relacionada

- [TAREAS.md](TAREAS.md) — backlog operativo, tareas `TASK-###` con criterios y verificación.
- [Auditoría general 2026-12-24](auditorias/2026-12-24-auditoria-general.md) — hallazgos `BUG-04`, `SEC-02`, `PERF-01`, `PERF-02`, `PERF-04`, etc.
- [DESARROLLADOR.md](DESARROLLADOR.md) — arquitectura actual del backend.
- [CONFIGURACION.md](CONFIGURACION.md) — variables de entorno actuales.
