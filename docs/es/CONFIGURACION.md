# Configuracion - Iris System Detector

## Variables de Entorno

Copiar `.env.example` a `.env` y ajustar valores.

### Modelo

| Variable | Default | Descripcion |
|----------|---------|-------------|
| `MODEL_SIZE` | `s` | Tamano del modelo: `n`, `s`, `m`, `l`, `x` |
| `MODEL_NAME` | `best.pt` | Modelo por defecto |
| `AVAILABLE_MODELS` | `best.pt,gun_detector.pt,gun.pt,suspicious.pt` | Orden/lista preferida de modelos; con auto-descubrimiento también se cargan los detectados |
| `MODELS_AUTO_DISCOVERY` | `true` | Descubre automáticamente los modelos OpenVINO válidos de `models/`; `false` restringe a `AVAILABLE_MODELS` |
| `MODEL_CACHE_SIZE` | `2` | Máximo de detectores compilados en memoria (LRU) |
| `DEVICE` | `cpu` | Dispositivo OpenVINO: `cpu` (recomendado), `auto`, `gpu` (solo GPU Intel compatible) |
| `CONFIDENCE_THRESHOLD` | `0.5` | Umbral de confianza |
| `CROWD_THRESHOLD` | `5` | Personas para alerta de aglomeracion |
| `LOITER_THRESHOLD` | `10.0` | Segundos antes de alerta de loitering |

### Servidor

| Variable | Default | Descripcion |
|----------|---------|-------------|
| `IRIS_HOST` | `HOST` o `0.0.0.0` | Host de binding (worker de escritorio: `127.0.0.1`) |
| `IRIS_PORT` | `PORT` o `8000` | Puerto (worker de escritorio: dinámico) |
| `IRIS_LOG_LEVEL` | `LOG_LEVEL` o `INFO` | Nivel de logging del worker |
| `HOST` | `0.0.0.0` | Host de binding (compatibilidad; `IRIS_HOST` tiene prioridad) |
| `PORT` | `8000` | Puerto (compatibilidad; `IRIS_PORT` tiene prioridad) |
| `DEBUG` | `false` | Modo debug |
| `RELOAD` | `false` | Auto-reload en cambios |
| `LOG_LEVEL` | `INFO` | Nivel de logging |

### Rutas y escritorio

| Variable | Default | Descripcion |
|----------|---------|-------------|
| `IRIS_DATA_DIR` | sin definir | Raíz de datos mutables. Si se define: DB en `<data>/storage/anomaly_history.db`, medios en `<data>/media/{videos,images}`, logs en `<data>/logs`, temporales en `<data>/tmp`, caché en `<data>/cache`. Sin definir se conservan las rutas del repo/Docker. |
| `IRIS_DB_PATH` | derivado de `IRIS_DATA_DIR` | Override explícito de la ruta SQLite |
| `IRIS_RESOURCE_DIR` | raíz del repo | Recursos read-only (`templates/`, `static/`) |
| `IRIS_MODELS_DIR` | `<resource>/models` | Modelos OpenVINO pre-exportados |
| `IRIS_SESSION_TOKEN` | sin definir | Habilita `POST /internal/shutdown` (cabecera `X-Iris-Session` o Bearer). Sin definir → endpoint 404. No loguear el valor. |
| `IRIS_PRELOAD_MODEL` | `1`/`true` | Precarga del modelo por defecto en `lifespan` (`0` la desactiva; tests) |
| `IRIS_STDIN_WATCHDOG` | `1`/`true` | Apagado al recibir EOF de stdin (`0` lo desactiva) |
| `IRIS_API_KEY` | sin definir | Clave de operador para autenticación de la API (`X-API-Key`, Bearer o Basic) |
| `IRIS_ADMIN_KEY` | sin definir | Clave de administrador (`/configure-email`, `/live/*`, borrados) |
| `IRIS_AUTH_USER` | `iris` | Usuario para HTTP Basic |

Rutas efectivas al arrancar con `IRIS_DATA_DIR`: `storage/`, `media/videos/`, `media/images/`, `logs/`, `tmp/`, `cache/`. Las rutas de medios se sirven en `/static/videos/<archivo>` y `/static/images/<archivo>`; CSS/JS/fuentes salen de `IRIS_RESOURCE_DIR/static`.

### Aplicacion

| Variable | Default | Descripcion |
|----------|---------|-------------|
| `SITE_TITLE` | `Iris` | Titulo del sitio (en templates) |
| `MAX_FILE_SIZE_MB` | `300` | Tamano maximo de upload en MB |
| `EMAIL_CONFIG` | `false` | Habilitar alertas por email |
| `ENABLE_EMAIL_ALERTS` | `false` | Habilitar alertas por email |

---

## Modelos Disponibles

El registro lee `models/` en cada petición: cualquier carpeta `*_openvino_model/` válida aparece en `/models` sin reiniciar. Los `.pt` sin exportar quedan como `pending` y los `.pt` con exportación válida se usan vía OpenVINO. Ver la sección de modelos nuevos en el README para exportar con `scripts/export_openvino.py` o `--watch`.

### best.pt
Modelo general para deteccion de amenazas. Clases: `weapon`, `person`.

### gun_detector.pt
Detector especifico de armas de fuego. Clases: `weapon`.

### gun.pt
Detector de armas con contexto de persona. Clases: `weapon`, `person`.

### suspicious.pt
Modelo mas detallado. Clases: `person`, `police`, `prisoner`, `armed_person`, `behavior_assault`, `behavior_fight`, `behavior_kidnap`, `behavior_terror`, `behavior_robbery`.

---

## Configuracion de Modelos

`models/model_config.json` define los `class_groups` y `anomaly_map` para cada modelo. Si un modelo no tiene entrada, el sistema genera una configuración automática por palabras clave a partir de `metadata.yaml` (persona, arma, persona armada, comportamientos, etc.); la entrada manual siempre tiene prioridad.

### Estructura

```json
{
  "nombre_modelo.pt": {
    "class_groups": {
      "grupo": [ids_de_clases]
    },
    "armed_person_ids": [ids],
    "anomaly_map": {
      "grupo": {
        "type": "TIPO_DE_ANOMALIA",
        "risk": "nivel_riesgo"
      }
    }
  }
}
```

### Niveles de Riesgo

| Nivel | Descripcion |
|-------|-------------|
| `normal` | Sin anomalias detectadas |
| `bajo` | Actividad menor, sin amenaza |
| `medio` | Actividad sospechosa, requiere atencion |
| `alto` | Amenaza confirmada, accion requerida |

### Tipos de Anomalia

| Tipo | Riesgo |
|------|--------|
| `ARMA_DETECTADA` | alto |
| `PERSONA_ARMADA` | alto |
| `AGLOMERACION_DE_PERSONAS` | medio |
| `ALTERCADO_POTENCIAL` | alto |
| `AUTORIDAD_DETECTADA` | bajo |
| `PRESO_DETECTADO` | medio |
| `ASALTO` | alto |
| `PELEA` | alto |
| `SECUESTRO` | alto |
| `TERRORISMO` | alto |
| `ROBO` | alto |

---

## Base de Datos

- **Archivo:** `src/storage/anomaly_history.db`
- **Modo:** SQLite con WAL (`PRAGMA journal_mode=WAL`)
- **Tablas:** `videos`, `anomaly_events`, `images`, `streams`
- **En Docker:** Montado como volumen para persistencia

---

## Docker

### docker-compose.yml (desarrollo)

```yaml
services:
  app:
    build: .
    ports: ["8000:8000"]
    env_file: .env
    volumes:
      - ./src/storage:/app/src/storage
      - ./static:/app/static
      - ./templates:/app/templates
    deploy:
      resources:
        limits:
          memory: 3G
          cpus: "3.0"
```

### Produccion (GHCR)

Usar imagen pre-compilada:

```yaml
services:
  app:
    image: ghcr.io/sibahia/iris-system-detector-ia:latest
    # mismos volumes y limits
```

Pull: `docker compose pull && docker compose up -d`

---

## Seguridad

### Headers HTTP

Se agregan automaticamente a todas las responses:
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `X-XSS-Protection: 1; mode=block`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `Content-Security-Policy` (default-src self, script-src self unsafe-inline, etc.)

### Correlation ID

Cada request recibe un `X-Correlation-ID` (UUID). Se propagan los headers `X-Real-IP` y `X-Forwarded-For` via Nginx.
