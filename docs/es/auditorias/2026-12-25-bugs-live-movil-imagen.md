# Auditoría de bugs en producción: live/cámara, responsive móvil y análisis de imagen

| Campo | Valor |
|-------|-------|
| ID | AUD-2026-12-25-01 |
| Fecha | 2026-12-25 |
| Commit auditado | `8781651` (rama `feature/alejandro`) |
| Alcance | `app.py`, `src/detection/live_stream.py`, `src/detection/image_detector.py`, `src/detection/model_registry.py`, `templates/`, `static/js/`, `static/css/`, `DEPLOYMENT.md`, `docker-compose.yml` y tests relacionados |
| Método | Revisión estática del flujo live/cámara, del pipeline de `/analyze-image`, de los estilos/JS responsive y de la configuración de despliegue en VPS; revisión de incidencias reportadas en laptop y móvil/VPS |
| Limitaciones | Sin reproducción con webcam física en esta sesión ni contra una VPS real; los hallazgos se documentan con evidencia estática y el síntoma reportado. El criterio de aceptación final requiere validación del usuario (último evaluador) en laptop y móvil reales |
| Estado | **Abierta** — 4 hallazgos (0 críticos, 3 altos, 1 medio, 0 bajos) |

---

## Resumen ejecutivo

Se registran tres fallos funcionales reportados en uso real más una brecha de calidad para verificar la UI directamente desde el agente:

| ID | Hallazgo | Severidad | Tarea |
|----|----------|-----------|-------|
| `BUG-13` | Live/cámara no detecta o falla al abrir la webcam de la laptop | 🟠 Alta | `TASK-032` |
| `BUG-14` | Responsive móvil roto en varias vistas (grids inline, tokens de escritorio y `live.html` legacy) | 🟠 Alta | `TASK-033` |
| `BUG-15` | Análisis de imagen se queda cargando o falla de forma intermitente en VPS/móvil | 🟠 Alta | `TASK-034` |
| `CI-04` | Falta investigar/estandarizar skills de testing de UI que permitan al agente detectar fallos funcionales y visuales | 🟡 Media | `TASK-035` |

Todos los hallazgos quedan como tareas `Next` en [TAREAS.md](../TAREAS.md). Ninguno debe marcarse `Resuelto`/`Done` sin pasar la verificación automática **y** el criterio de aceptación final del usuario descrito en el anexo A.

---

## Hallazgos

### `BUG-13` — Live/cámara no detecta o falla al abrir la webcam de la laptop

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Categoría | `BUG` |
| Evidencia | `templates/live.html:118-121`, `templates/stream.html` (`#cameraSelect`), `app.py:1383-1411`, `app.py:1473-1481`, `src/detection/live_stream.py:83-98`, `src/detection/live_stream.py:333-366`, `static/js/stream.js:78-98` |
| Relacionado | `BUG-11`, `TASK-006`, `PERF-01` |

**Descripción.** El reporte indica que en laptop el modo live no permite usar la cámara, dice que no la detecta o devuelve error. En el código se combinan varias causas:

1. La UI tiene opciones de cámara fijas (índice 0 y 1) y nunca consulta `GET /live/cameras`, por lo que no conoce las cámaras reales del equipo.
2. `GET /live/cameras` espera solo 1,5 s a un escaneo secuencial de hasta 10 dispositivos (`detect_cameras`). En Windows cada apertura DirectShow puede tardar más de ese tiempo; el endpoint devuelve `[]` aunque la webcam exista y el hilo de escaneo continúa en segundo plano, pudiendo retener capturadores y acumular escaneos.
3. La detección usa backend por SO (`CAP_DSHOW` en Windows), pero `LiveStreamDetector.start()` abre fuentes `int` con `cv2.VideoCapture(self.source)` sin backend explícito; en Windows puede resolverse a MSMF y fallar o colgarse con la misma cámara. Además los timeouts de apertura se aplican después de abrir el dispositivo.
4. `POST /live/start` es `async def` y ejecuta `stream.start()` de forma síncrona: la apertura de cámara y la carga/compilación del modelo bloquean el event loop, congelando la petición y el resto de la aplicación.
5. En la UI, `stream.js` no tiene timeout ni muestra el motivo real cuando `success=false`; `live.html` sigue usando estilos legacy y el selector fijo.
6. Si se ejecuta en Docker sobre laptop, `docker-compose.yml` no publica `/dev/video0`; en Docker Desktop Windows la webcam del host no está disponible. Debe quedar documentado como limitación de despliegue, no confundirse con fallo de código.

**Impacto.** El monitoreo en vivo, función principal del sistema, no es usable en laptops con webcam integrada/USB, y una petición puede congelar la aplicación completa.

**Recomendación.**

- Unificar la apertura local con un helper de backend por SO y cadena de fallback (`DSHOW→MSMF/ANY` en Windows, `V4L2→ANY` en Linux, `AVFOUNDATION→ANY` en macOS), liberando el capturador siempre que falle una apertura.
- Acotar/optimizar `detect_cameras` para no dejar hilos huérfanos ni devolver `[]` por timeout cuando ya se detectó una cámara; exponer resultados parciales o caché breve.
- Ejecutar `stream.start()` fuera del event loop (`run_in_threadpool`/`asyncio.to_thread`) y devolver un mensaje de error concreto en `/live/start` cuando no abra.
- Hacer que `live.html`/`stream.html` carguen cámaras desde `/live/cameras`, conserven un respaldo con índice 0 y muestren errores claros con opción de reintentar.
- Documentar en `DEPLOYMENT.md`/manual que en Docker Windows no hay passthrough de webcam y que el uso local debe ser nativo o vía desktop sidecar.
- Añadir tests de backend/fallback, liberación de capturador, no bloqueo del endpoint y escaneo acotado.

---

### `BUG-14` — Responsive móvil roto en varias vistas

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Categoría | `BUG` |
| Evidencia | `static/js/images.js:218-219`, `static/js/images.js:237`, `static/js/video.js:311-312`, `static/js/video.js:343`, `static/js/stream.js:143`, `static/js/logs.js:304`, `static/js/logs.js:345`, `templates/images.html:14-54`, `templates/logs.html:14-35`, `templates/terminal_logs.html:14-31`, `templates/stream.html:11-23`, `templates/live.html:105-190`, `templates/contributing.html:14-42`, `static/css/source.css:47-56` |
| Relacionado | `PERF-06` (frontend compilado), `.opencode/plans/responsive-fix.md` (plan local previo, no aplicado) |

**Descripción.** En el despliegue en VPS probado desde móvil el diseño no es compatible con pantallas pequeñas:

1. JavaScript escribe `gridTemplateColumns` con columnas fijas (hasta 5–6) en métricas, clases y modales, anulando las clases responsive de Tailwind. En 360–390 px las tarjetas quedan ilegibles o desbordan.
2. Las plantillas usan tokens de escritorio sin variante móvil: `px-grid-margin` (40 px), `p-card-padding` (32 px), `text-display-lg` (64 px) y `stack-xl` (48 px). Títulos de 64 px y márgenes laterales de 40 px recortan contenido; `body { overflow-x: hidden }` oculta el desborde en lugar de corregirlo.
3. Los headers fijos (`h-20`, logo + título + botón “Inicio” con `px-8`) no caben en móvil. Afecta a `images`, `video`, `logs`, `terminal_logs`, `stream`, `contributing` y `live`.
4. `live.html` no está migrado al sistema Tailwind responsive: usa estilos legacy, `.settings-row`, `.stream-grid`, ancho fijo `300px` y una fila de 4 estadísticas sin media queries.
5. Las tablas de `logs.html`/`terminal_logs.html` están dentro de `overflow-x-auto`, pero sin `min-w` las columnas se comprimen en exceso.

**Impacto.** La UI no es usable desde móvil en las vistas principales (imagen, video, stream/live, historial, logs), bloqueando el caso de uso remoto por VPS.

**Recomendación.**

- Crear en `static/css/custom.css` utilidades responsive reutilizables (p. ej. `.metrics-grid`, `.class-cards-grid`, `.modal-cards-grid`) con breakpoints `640/768/1024` y eliminar todas las asignaciones inline de `gridTemplateColumns` en `images.js`, `video.js`, `stream.js` y `logs.js`.
- Pasar las plantillas a mobile-first: `px-4 md:px-grid-margin`, `p-4 md:p-card-padding`, headers `h-16 px-4 md:h-20 md:px-grid-margin`, títulos escalados en móvil (`text-[28px] md:text-display-lg`), footers y botones ajustados, acciones de resultados en flujo normal en móvil y flotantes desde `md`.
- Migrar `live.html` al sistema Tailwind/JS consistente (o dotarlo de responsive completo y estilos propios) y quitar su dependencia de medidas fijas.
- Añadir `min-w` a tablas dentro de sus wrappers con scroll horizontal.
- Recompilar `static/css/tailwind.css` con `npm run build` y verificarlo con viewports móviles reales/emulados por Playwright.

---

### `BUG-15` — Análisis de imagen se queda cargando o falla en VPS/móvil

| Campo | Valor |
|-------|-------|
| Severidad | 🟠 Alta |
| Estado | Abierto |
| Categoría | `BUG` |
| Evidencia | `app.py:1009-1144`, `app.py:1053-1081`, `app.py:1056-1063`, `static/js/images.js:106-141`, `DEPLOYMENT.md` (bloque Nginx `proxy_read_timeout`/timeouts), `src/detection/image_detector.py:259-285` |
| Relacionado | `PERF-01`, `BUG-05`, `.opencode/plans/mobile-fix.md` (propuesta local previa, no aplicada) |

**Descripción.** En despliegues VPS, al añadir una imagen en “Detectar imágenes” a veces la UI se queda en “Procesando…” y no termina de mostrar resultado o falla. Causas identificadas:

1. `POST /analyze-image` mantiene la petición HTTP abierta durante toda la inferencia y la respuesta final. `images.js` usa `fetch` sin `AbortController`, sin timeout, sin polling y sin barra de progreso; si el móvil/Safari, el proxy o la red cortan la conexión, el botón queda bloqueado indefinidamente y el usuario no sabe qué ocurrió.
2. `get_image_detector()` se invoca directamente dentro del handler `async` antes del `to_thread`; la carga/compilación OpenVINO del modelo y el escaneo del registro ocurren en el event loop, congelando la aplicación en la primera petición o al cambiar de modelo. En CPU de VPS esto puede ser notable.
3. El semáforo de imagen permite un solo análisis y usa `acquire(blocking=False)`: con usuarios concurrentes se responde `503 Servidor ocupado` de inmediato, en vez de encolar o reintentar, lo que se percibe como fallo intermitente.
4. El frontend no envía `X-Idempotency-Key` aunque el backend lo soporta; ante reintentos se puede duplicar el trabajo.
5. Si nginx devuelve 502/504 (HTML), `resp.json()` falla y el mensaje al usuario no explica el problema; tampoco hay recuperación al volver a la pestaña (`visibilitychange`) ni control del polling.
6. En VPS el contenedor tiene límites de CPU/memoria y el modelo de imagen se carga en la primera petición; la combinación de carga fría + request síncrono + red móvil agrava los timeouts.

**Impacto.** La función de análisis de imágenes falla o parece colgada con frecuencia en producción/VPS, especialmente desde móvil y con varios usuarios, sin diagnóstico claro para el operador ni para el usuario.

**Recomendación.**

- Convertir `/analyze-image` al patrón asíncrono ya usado por video: validar/guardar el temporal y responder rápido `202 {task_id}`; ejecutar inferencia y guardado en `BackgroundTasks`/threadpool, registrando estado/progreso en `TASKS`, con semáforo adquirido con timeout dentro de la tarea y limpieza del temporal en `finally`.
- Mover la carga del detector/modelo fuera del event loop dentro de la tarea en segundo plano; considerar precarga opcional del modelo por defecto.
- En `images.js`, usar `AbortController` para subida y polling, `X-Idempotency-Key`, polling a `/tasks/{task_id}` con reintentos tolerantes a timeouts transitorios, manejo de `visibilitychange`, parada ante 404/fallo, timeout total con mensaje claro y `showLoading(false)` garantizado en todos los caminos.
- Añadir barra de progreso/estado en `images.html`, y parsear respuestas no JSON (502/504/nginx) mostrando un error útil.
- Revisar/actualizar la configuración Nginx de VPS (`client_max_body_size`, `proxy_read_timeout`, `proxy_send_timeout`, `client_body_timeout`) y documentarla.
- Actualizar `tests/test_image.py` y la documentación de API al nuevo contrato `202 + polling`.

---

### `CI-04` — Verificación de UI delegada: investigar skills de testing directo y criterio de aceptación del usuario

| Campo | Valor |
|-------|-------|
| Severidad | 🟡 Media |
| Estado | Abierto |
| Categoría | `CI` |
| Evidencia | `docs/es/TESTING.md`, `static/js/`, `templates/`, resultados reportados en laptop/móvil que no se detectaron antes de desplegar |
| Relacionado | `BUG-13`, `BUG-14`, `BUG-15`; `TASK-035` |

**Descripción.** Los fallos de cámara, responsive y carga de imagen llegaron a producción/VPS sin que el agente pudiera comprobarlos directamente sobre la UI real. El proyecto no tiene un flujo documentado de testing de interfaz ejecutado por el agente que detecte de forma automática:

- errores de consola y peticiones fallidas;
- desbordamiento horizontal, solapamientos y elementos cortados en viewports móviles;
- flujos funcionales reales (subir imagen y ver resultado, iniciar/detener live, navegar entre vistas);
- accesibilidad básica (foco, etiquetas, contraste, tamaños táctiles);
- regresiones visuales entre cambios.

En el entorno OpenCode existen skills candidatas a investigar y estandarizar: `impeccable` (auditoría/iteración de UI y diseño) y `playwright-cli` (automatización de navegador y tests), además de evaluar MCPs de navegador u otras herramientas de captura/inspección. Aún no está definido cuál usar, cómo registrar evidencias ni cuándo se considera aprobada una UI.

**Impacto.** Regresiones de UI y flujos rotos pasan inadvertidos hasta que el usuario prueba en laptop/móvil/VPS; el tiempo de detección y corrección aumenta y se depende exclusivamente de pruebas manuales.

**Recomendación.**

- Investigar y documentar en `docs/es/TESTING.md` (y espejo inglés) las skills/herramientas de testing de UI disponibles, con un flujo reproducible para que el agente ejecute la app, navegue, tome capturas y revise consola/red/overflow automáticamente.
- Definir evidencias obligatorias por cambio de UI: capturas desktop y móvil, resultado de comprobaciones automáticas, consola sin errores, sin scroll horizontal, flujo funcional completado.
- Establecer el **criterio de aceptación final del usuario como último evaluador** (ver anexo A): checklist explícito por bug/vista, circunstancias de prueba y firma/registro de aprobación; ninguna tarea de UI se cierra sin ese visto bueno.
- Crear tests E2E reproducibles (Playwright) para los flujos críticos y ejecutarlos en CI o como comando local documentado.

---

## Plan de remediación

| Fase | Objetivo | Hallazgos | Verificación |
|------|----------|-----------|--------------|
| Fase 1 — Documentación | Registrar hallazgos, tareas y criterios de UI/evaluación | `BUG-13`, `BUG-14`, `BUG-15`, `CI-04` | Revisión de este documento, índices de auditoría y tareas `TASK-032`–`TASK-035` |
| Fase 2 — Live/cámara | Corregir detección y apertura de webcam sin bloquear el event loop | `BUG-13` | `pytest tests/test_cameras.py tests/test_live_stream.py`, prueba en laptop Windows con webcam y aprobación del usuario |
| Fase 3 — Responsive | Eliminar grids inline fijos, aplicar mobile-first y migrar `live.html` | `BUG-14` | `npm run build`; Playwright en `375x812` y `390x844` sin overflow; capturas y aprobación del usuario en móvil/VPS |
| Fase 4 — Imagen async | Pasar `/analyze-image` a tarea asíncrona + polling tolerante a fallos | `BUG-15` | `pytest tests/test_image.py tests/test_upload_security.py`; subida de imagen real desde móvil contra VPS y aprobación del usuario |
| Fase 5 — Testing UI | Documentar skills, flujo de verificación directa y criterios de aceptación | `CI-04` | Guía en `TESTING.md`, evidencias generadas por el agente y checklist final firmado por el usuario |

---

## Anexo A — Criterio de aceptación final del usuario (último evaluador)

El usuario actúa como **último evaluador** de los cambios de UI/live/imagen. El agente debe entregar la verificación automática y las evidencias antes de pedir esta revisión; la tarea solo pasa a `Resuelto`/`Done` cuando el usuario confirme explícitamente cada bloque.

### A.1 Condiciones previas que debe aportar el agente

- Tests y build en verde (`pytest`, `ruff` si aplica, `npm run build` si se tocaron estilos/plantillas).
- Capturas de pantalla de escritorio y móvil (`375x812`, `390x844`, y al menos un móvil real si es posible).
- Resultado de Playwright: sin errores de consola, sin peticiones fallidas, `scrollWidth <= innerWidth` en todas las vistas, controles visibles y clicables.
- Logs/evidencia del flujo real: cámara iniciada/detenida, imagen subida hasta resultado final, estados de error controlados.
- Lista de limitaciones conocidas (p. ej. Docker Windows sin passthrough de webcam).

### A.2 Checklist del usuario por hallazgo

| Hallazgo | Escenario que evalúa el usuario | Criterio de aprobación |
|----------|--------------------------------|------------------------|
| `BUG-13` | En laptop (Windows/Linux/macOS) con webcam, abrir `/live` o `/stream-analysis`, seleccionar la cámara detectada e iniciar/detener el monitoreo | La cámara aparece en el selector, el feed inicia en tiempo razonable, no congela la app, errores claros si no hay permiso/cámara, y tras detener se puede reiniciar sin reiniciar el servidor |
| `BUG-14` | En móvil real contra VPS, recorrer inicio, analizar imagen, analizar video, stream/live, historial, logs y contribuidores; rotar vertical/horizontal | Sin scroll horizontal ni contenido cortado/solapado; títulos, botones y tarjetas legibles y tocables; grids apilados correctamente en una columna; acciones de resultados accesibles |
| `BUG-15` | Desde móvil contra VPS, seleccionar imagen (incluida una grande de cámara), pulsar analizar, observar progreso, esperar resultado y repetir con red lenta/recarga | Se muestra progreso/estado; nunca queda “Procesando…” infinito; ante fallo hay mensaje claro y opción de reintentar; el resultado se muestra y queda en historial; reintentos no duplican registros |
| `CI-04` | Revisar la guía de testing de UI y ejecutar/observar la verificación del agente | La guía indica skill/herramienta y comandos usados, evidencias generadas y checklist de aprobación; el usuario puede reproducir la verificación y firmar la aceptación |

### A.3 Registro de aprobación

Al cerrar cada tarea se debe anotar en la tarjeta correspondiente de `TAREAS.md`/`TASKS.md`:

- fecha de aprobación del usuario;
- PR/commit verificado;
- evidencia revisada (capturas, tests, logs);
- observaciones o condiciones residuales aceptadas.

Sin este registro, la tarea permanece en `Next`/`Now` aunque el código esté implementado.

---

## Anexo B — Referencias

- [Índice de auditorías](README.md)
- [Auditoría general 2026-12-24](2026-12-24-auditoria-general.md) — hallazgos relacionados `BUG-11`, `PERF-01`, `PERF-06`
- [TAREAS.md](../TAREAS.md) — `TASK-032` a `TASK-035`
- [TESTING.md](../TESTING.md)
- [API.md](../API.md)
- `DEPLOYMENT.md` (configuración Nginx/VPS)

## Registro de versiones

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 1.0 | 2026-12-25 | Versión inicial: documenta `BUG-13`, `BUG-14`, `BUG-15` y `CI-04` |

> Regla: no incluir secretos reales; redactar como `<REDACTADO>`.
