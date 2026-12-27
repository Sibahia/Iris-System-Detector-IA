import os
import re
import sys
import tempfile
import time
import uuid
import json
import hmac
import shutil
from datetime import datetime
from pathlib import Path
from typing import Optional, Dict, Any
from contextlib import asynccontextmanager
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, File, UploadFile, HTTPException, Query, BackgroundTasks, Request, Header
from fastapi.responses import JSONResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import asyncio
import threading
from pydantic import BaseModel
import logging
import mimetypes

load_dotenv()

BASE_DIR_RAW = os.path.dirname(os.path.abspath(__file__))
if os.path.join(BASE_DIR_RAW, "src") not in sys.path:
    sys.path.insert(0, os.path.join(BASE_DIR_RAW, "src"))

try:  # import como paquete (tests con PYTHONPATH=.) o como script
    from src.config import APP_VERSION, ensure_runtime_dirs, get_settings
    from src.auth import AuthMiddleware
    from src.runtime import request_shutdown
except ImportError:  # pragma: no cover - src/ directamente en sys.path
    from config import APP_VERSION, ensure_runtime_dirs, get_settings
    from auth import AuthMiddleware
    from runtime import request_shutdown

API_VERSION = "1.0"
API_MIN = "1.0"

_settings = get_settings()

env_value = os.getenv("EMAIL_CONFIG", "false").lower()
MODEL_SIZE = os.getenv("MODEL_SIZE", "s")
DEVICE = os.getenv("DEVICE", "cpu")
CONFIDENCE_THRESHOLD = float(os.getenv("CONFIDENCE_THRESHOLD", "0.5"))
CROWD_THRESHOLD = int(os.getenv("CROWD_THRESHOLD", "5"))
LOITER_THRESHOLD = float(os.getenv("LOITER_THRESHOLD", "10.0"))
EMAIL_CONFIG = env_value in ("true", "1", "yes")
SITE_TITLE = os.getenv("SITE_TITLE", "Iris")
MAX_FILE_SIZE_MB = int(os.getenv("MAX_FILE_SIZE_MB", "300"))
MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024
MAX_IMAGE_FILE_SIZE_MB = int(os.getenv("IMAGE_MAX_FILE_SIZE_MB", "20"))
MAX_IMAGE_FILE_SIZE = MAX_IMAGE_FILE_SIZE_MB * 1024 * 1024
MAX_IMAGE_PIXELS = int(os.getenv("MAX_IMAGE_PIXELS", "50000000"))
MAX_IMAGE_DIMENSION = int(os.getenv("MAX_IMAGE_DIMENSION", "10000"))
LOG_LEVEL = _settings.log_level
UPLOAD_CHUNK_SIZE = 1024 * 1024
MAGIC_HEADER_SIZE = 4096
_last_health_log_time = 0
_startup_ready = False
_preload_status: Dict[str, Any] = {"state": "pending"}

# Importaciones de la base de datos extendida
from storage.database import (
    init_database,
    save_video_analysis,
    get_all_videos,
    get_video_by_id,
    search_videos,
    delete_video,
    get_statistics,
    save_image_analysis,
    get_all_images,
    get_image_by_id,
    delete_image,
    save_stream_analysis,
    get_all_streams,
    get_stream_by_id,
    delete_stream,
    get_anomaly_events,
)

from logs.memory_handler import MemoryLogHandler
from detection.model_registry import build_catalog, get_model_registry
from detection.model_info import enrich_catalog_with_model_info
from detection.model_utils import (
    compute_class_groups,
    get_native_class_names_for_model,
)

class JSONFormatter(logging.Formatter):
    def format(self, record):
        log_obj = {
            "timestamp": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.") + "Z",
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info and record.exc_info[0]:
            log_obj["exception"] = self.formatException(record.exc_info)
        return json.dumps(log_obj)

handler = logging.StreamHandler()
handler.setFormatter(JSONFormatter())
logging.basicConfig(
    level=getattr(logging, str(_settings.log_level).upper(), logging.INFO),
    handlers=[handler],
)

memory_log_handler = MemoryLogHandler(capacity=500)
memory_log_handler.setLevel(logging.INFO)
logging.getLogger().addHandler(memory_log_handler)

class UvicornAccessFilter(logging.Filter):
    _SUPPRESSED = ("/health", "/api/logs", "/favicon.ico", "/static/")

    def filter(self, record):
        msg = record.getMessage()
        return not any(path in msg for path in self._SUPPRESSED)

logging.getLogger("uvicorn.access").addFilter(UvicornAccessFilter())

logger = logging.getLogger(__name__)

BASE_DIR = str(_settings.base_dir)
TEMPLATES_DIR = str(_settings.templates_dir)
STATIC_DIR = str(_settings.static_dir)
VIDEOS_DIR = str(_settings.videos_dir)
IMAGES_DIR = str(_settings.images_dir)
MODELS_DIR = str(_settings.models_dir)  # carpeta de modelos (read-only en escritorio)
TMP_DIR = str(_settings.tmp_dir) if _settings.tmp_dir is not None else None

# Catálogo inicial de compatibilidad; los endpoints consultan el registro
# dinámico en cada petición para detectar modelos añadidos en caliente.
_initial_model_catalog = build_catalog(MODELS_DIR)
AVAILABLE_MODELS = _initial_model_catalog["models"]
DEFAULT_MODEL = _initial_model_catalog["default"]


def _get_model_catalog() -> Dict[str, Any]:
    return enrich_catalog_with_model_info(build_catalog(MODELS_DIR))


def _resolve_model_selection(requested_model: Optional[str]) -> str:
    """Valida el modelo solicitado y devuelve el nombre lógico a utilizar."""
    catalog = _get_model_catalog()
    selected = requested_model or catalog["default"]
    if selected in catalog["models"]:
        return selected

    entry = get_model_registry(MODELS_DIR).snapshot().entries.get(selected)
    if entry is not None and entry.state == "pending":
        raise HTTPException(
            409,
            f"El modelo '{selected}' está pendiente de exportación a OpenVINO. "
            "El exportador lo habilitará automáticamente al terminar.",
        )
    if entry is not None and entry.state == "invalid":
        raise HTTPException(
            400,
            f"El modelo '{selected}' tiene una exportación OpenVINO inválida: "
            f"{entry.error}",
        )
    raise HTTPException(
        400,
        f"El modelo '{selected}' no está registrado en los modelos disponibles.",
    )

# =====================================================================
# FILE VALIDATION UTILITIES
# =====================================================================

EXT_TO_MIME = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".png": "image/png", ".gif": "image/gif",
    ".bmp": "image/bmp", ".webp": "image/webp",
    ".mp4": "video/mp4", ".avi": "video/x-msvideo",
    ".mov": "video/quicktime", ".mkv": "video/x-matroska",
    ".webm": "video/webm",
}

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp"}

# Major brands commonly found in ISO BMFF (MP4) files.
_MP4_FTYP_BRANDS = {
    b"isom", b"iso2", b"iso3", b"iso4", b"iso5", b"iso6",
    b"mp41", b"mp42", b"avc1", b"av01", b"M4V ", b"mmp4",
    b"dash", b"MSNV", b"NDAS", b"NDSC", b"NDSH", b"NDSM", b"NDSP", b"NDSS", b"NDXC",
}


def detect_mime_by_magic(content: bytes) -> str:
    """Identify the real container/codec type from the first bytes of a file."""
    if not content:
        return "unknown"

    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if content[:2] == b"BM":
        return "image/bmp"

    # RIFF containers: WebP and AVI share the same magic prefix.
    if len(content) >= 12 and content[:4] == b"RIFF":
        form_type = content[8:12]
        if form_type == b"WEBP":
            return "image/webp"
        if form_type.startswith(b"AVI"):
            return "video/x-msvideo"
        return "unknown"

    # ISO BMFF: distinguish QuickTime (MOV) from MP4 by major brand.
    if len(content) >= 12 and content[4:8] == b"ftyp":
        brand = content[8:12]
        if brand.startswith(b"qt"):
            return "video/quicktime"
        if brand in _MP4_FTYP_BRANDS:
            return "video/mp4"
        return "unknown"

    # EBML containers: WebM and Matroska share the same magic prefix.
    if content.startswith(b"\x1a\x45\xdf\xa3"):
        header = content[:MAGIC_HEADER_SIZE].lower()
        if b"webm" in header:
            return "video/webm"
        if b"matroska" in header:
            return "video/x-matroska"
        return "unknown"

    return "unknown"


def validate_upload_metadata(filename: str, content_type: str, expected_type: str) -> str:
    """Validate cheap metadata before creating any temporary file. Returns the extension."""
    ext = os.path.splitext(filename)[1].lower()
    allowed = ALLOWED_VIDEO_EXTENSIONS if expected_type == "video" else ALLOWED_IMAGE_EXTENSIONS

    if ext not in allowed:
        raise HTTPException(400, f"La extensión '{ext}' no está permitida para archivos de tipo {expected_type}")

    normalized_ct = (content_type or "").split(";")[0].strip().lower()
    # Mobile browsers commonly send application/octet-stream (or nothing) for uploads.
    if (
        normalized_ct not in ("", "application/octet-stream")
        and not normalized_ct.startswith(f"{expected_type}/")
    ):
        raise HTTPException(400, f"El tipo de contenido debe ser {expected_type}/*, se recibió '{content_type}'")

    return ext


def validate_upload(content: bytes, filename: str, content_type: str, expected_type: str):
    ext = validate_upload_metadata(filename, content_type, expected_type)

    magic_mime = detect_mime_by_magic(content)
    if magic_mime == "unknown":
        raise HTTPException(400, "No se pudo identificar el formato real del archivo")

    expected_mime = EXT_TO_MIME.get(ext)
    if expected_mime and magic_mime != expected_mime:
        raise HTTPException(400, f"La extensión '{ext}' no coincide con el formato real del archivo ('{magic_mime}')")


def _remove_temp_file(path: Optional[str]):
    if not path:
        return
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("No se pudo eliminar el archivo temporal %s: %s", path, exc)


def _new_upload_temp_file(suffix: str):
    if TMP_DIR:
        os.makedirs(TMP_DIR, exist_ok=True)
    return tempfile.NamedTemporaryFile(delete=False, suffix=suffix, dir=TMP_DIR)


def _is_within_directory(path: str, root: str) -> bool:
    try:
        resolved_child = Path(path).resolve()
        resolved_root = Path(root).resolve()
        if resolved_child == resolved_root:
            return False
        resolved_child.relative_to(resolved_root)
        return True
    except (ValueError, OSError):
        return False


def _validate_media_path(path: Optional[str], allowed_roots) -> Optional[str]:
    """Valida que una ruta a borrar esté dentro de los directorios de medios."""
    if not path:
        return None
    if not any(_is_within_directory(path, root) for root in allowed_roots):
        raise HTTPException(400, "Ruta de archivo fuera del directorio de medios permitido")
    return path


def _delete_media_file(path: Optional[str], allowed_roots) -> None:
    safe_path = _validate_media_path(path, allowed_roots)
    if not safe_path:
        return
    try:
        os.remove(safe_path)
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("No se pudo eliminar el archivo %s: %s", safe_path, exc)


async def _stream_upload_to_file(upload: UploadFile, dest, max_size: int, max_size_mb: int) -> bytes:
    """Write an upload to disk in chunks, enforcing the size limit incrementally.

    Returns the first MAGIC_HEADER_SIZE bytes for content sniffing.
    """
    total = 0
    header = bytearray()
    while True:
        chunk = await upload.read(UPLOAD_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_size:
            raise HTTPException(413, f"El archivo excede el tamaño máximo de {max_size_mb}MB")
        if len(header) < MAGIC_HEADER_SIZE:
            remaining = MAGIC_HEADER_SIZE - len(header)
            header.extend(chunk[:remaining])
        dest.write(chunk)
    return bytes(header)


def _validate_image_file(path: str):
    from PIL import Image

    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        with Image.open(path) as img:
            img.verify()
        with Image.open(path) as img:
            width, height = img.size
    except Exception:
        raise HTTPException(400, "El archivo de imagen está corrupto o no se puede leer")

    if width <= 0 or height <= 0:
        raise HTTPException(400, "El archivo de imagen tiene dimensiones inválidas")
    if width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
        raise HTTPException(
            400,
            f"La imagen excede las dimensiones máximas permitidas ({MAX_IMAGE_DIMENSION}x{MAX_IMAGE_DIMENSION})",
        )
    if width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(400, "La imagen excede el número máximo de píxeles permitido")


# =====================================================================
# LIFESPAN MANAGEMENT (MANEJADOR DE CONTEXTO)
# =====================================================================
def _preload_default_model() -> Dict[str, Any]:
    """Precarga el modelo OpenVINO por defecto sin exportar nada en runtime."""
    catalog = _get_model_catalog()
    models = catalog.get("models") or []
    if not models:
        return {
            "state": "unavailable",
            "reason": "sin modelos OpenVINO listos",
        }
    default_model = catalog.get("default") or models[0]
    model_path = os.path.join(MODELS_DIR, default_model)
    try:
        from detection.yolo_detector import get_yolo_detector

        detector = get_yolo_detector(
            model_size=MODEL_SIZE,
            model_path=model_path,
            device=DEVICE,
            confidence_threshold=CONFIDENCE_THRESHOLD,
            crowd_threshold=CROWD_THRESHOLD,
            loiter_threshold_seconds=LOITER_THRESHOLD,
        )
        try:
            import numpy as np

            detector.model.predict(
                np.zeros((64, 64, 3), dtype=np.uint8), conf=0.99
            )
        except Exception:  # noqa: BLE001 - el calentamiento es best-effort
            logger.warning("No se pudo calentar el modelo %s", default_model, exc_info=True)
        return {"state": "ok", "model": default_model}
    except Exception as exc:  # noqa: BLE001 - modelo ausente/corrupto no tumba el worker
        logger.warning("No se pudo precargar el modelo %s: %s", default_model, exc)
        return {"state": "error", "model": default_model, "error": str(exc)}


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _startup_ready, _preload_status
    # Evento de inicialización (Startup)
    _startup_ready = False
    settings = ensure_runtime_dirs()
    init_database()
    _cleanup_expired_tasks()
    if settings.preload_model:
        _preload_status = await asyncio.to_thread(_preload_default_model)
    else:
        _preload_status = {"state": "disabled"}
    _startup_ready = True
    logger.info("Application started successfully via lifespan context")
    try:
        yield
    finally:
        _startup_ready = False
        try:
            from detection.live_stream import stop_all_streams

            stop_all_streams()
        except Exception:  # noqa: BLE001 - limpieza best-effort
            logger.exception("Error cerrando streams activos")
        logger.info("Application shutting down")

app = FastAPI(
    title="Iris System Detector",
    description="YOLOv8/YOLO11-based video and image anomaly detection",
    version=APP_VERSION,
    lifespan=lifespan
)
app.add_middleware(AuthMiddleware)

mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("video/x-msvideo", ".avi")
mimetypes.add_type("image/jpeg", ".jpg")
mimetypes.add_type("image/png", ".png")

@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.middleware("http")
async def correlation_id_middleware(request: Request, call_next):
    global _last_health_log_time
    correlation_id = request.headers.get("X-Correlation-ID", str(uuid.uuid4()))
    request.state.correlation_id = correlation_id
    response = await call_next(request)
    response.headers["X-Correlation-ID"] = correlation_id
    path = request.url.path

    if path in ("/api/logs", "/favicon.ico"):
        return response

    if path == "/health":
        now = time.time()
        if now - _last_health_log_time < 900:
            return response
        _last_health_log_time = now

    logger.info(json.dumps({
        "correlation_id": correlation_id,
        "method": request.method,
        "path": path,
        "status": response.status_code,
    }))
    return response


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    error_id = str(uuid.uuid4())
    logger.error(f"Unhandled error {error_id}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": f"Ocurrió un error. Reporte el código: {error_id}"}
    )


# Montajes separados: medios mutables (data dir) antes del prefijo general de
# recursos read-only, conservando las URLs /static/videos y /static/images.
app.mount("/static/videos", StaticFiles(directory=VIDEOS_DIR, check_dir=False), name="videos")
app.mount("/static/images", StaticFiles(directory=IMAGES_DIR, check_dir=False), name="images")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

TASKS = {}
TASKS_TTL_SECONDS = 3600
TASKS_MAX_ACTIVE = 100


def _cleanup_expired_tasks():
    """Remove completed/failed tasks older than TASKS_TTL_SECONDS"""
    now = time.time()
    expired = [
        tid for tid, t in TASKS.items()
        if t.get("status") in ("completed", "failed")
        and now - t.get("created_at", now) > TASKS_TTL_SECONDS
    ]
    for tid in expired:
        del TASKS[tid]

    expired_keys = [
        k for k, v in _idempotency_cache.items()
        if now - v.get("created_at", now) > IDEMPOTENCY_TTL
    ]
    for k in expired_keys:
        del _idempotency_cache[k]

    active = [tid for tid, t in TASKS.items() if t.get("status") in ("queued", "processing")]
    while len(active) > TASKS_MAX_ACTIVE:
        oldest = active.pop(0)
        TASKS[oldest]["status"] = "failed"
        TASKS[oldest]["error"] = "Tarea descartada: demasiadas tareas activas"

    timer = threading.Timer(60, _cleanup_expired_tasks)
    timer.daemon = True
    timer.start()

_video_semaphore = threading.Semaphore(2)
_image_semaphore = threading.Semaphore(1)
_stream_semaphore = threading.Semaphore(2)
IMAGE_TASK_ACQUIRE_TIMEOUT = 30

IDEMPOTENCY_TTL = 3600
_idempotency_cache: Dict[str, Dict[str, Any]] = {}


def _get_cached_result(key: str):
    entry = _idempotency_cache.get(key)
    if entry and time.time() - entry["created_at"] < IDEMPOTENCY_TTL:
        return entry["result"]
    if entry:
        del _idempotency_cache[key]
    return None


def _store_result(key: str, result: Any):
    _idempotency_cache[key] = {"result": result, "created_at": time.time()}


def run_analysis_task(
    task_id: str,
    file_path: str,
    output_path: str,
    crowd_threshold: int,
    confidence: float,
    original_filename: str,
    model_name: Optional[str] = None,
):
    if not _video_semaphore.acquire(timeout=30):
        TASKS[task_id]["status"] = "failed"
        TASKS[task_id]["error"] = "Servidor ocupado, todos los slots de video ocupados. Intente nuevamente."
        logger.warning(json.dumps({
            "event": "analysis_rejected",
            "type": "video",
            "filename": original_filename,
            "reason": "concurrency_limit",
        }))
        return

    try:
        from detection.yolo_detector import get_yolo_detector

        TASKS[task_id]["status"] = "processing"

        def update_progress(p):
            TASKS[task_id]["progress"] = p

        model_path = os.path.join(MODELS_DIR, model_name) if model_name else None
        yolo = get_yolo_detector(
            model_size=MODEL_SIZE,
            model_path=model_path,
            device=DEVICE,
            confidence_threshold=confidence,
            crowd_threshold=crowd_threshold,
            loiter_threshold_seconds=LOITER_THRESHOLD,
        )
        stats = yolo.process_video(
            file_path, output_path, progress_callback=update_progress
        )

        final_risk = "normal"
        risk_percentage = 0

        anomaly_rate = stats["anomaly_rate"]
        max_weapons = stats["max_weapons"]
        max_people = stats["max_people"]
        has_altercado = "ALTERCADO_POTENCIAL" in stats["anomaly_types_count"]

        if max_weapons > 0:
            severity = min(max_weapons / 5.0, 1.0)
            if max_people > 0:
                severity = min(severity + 0.1, 1.0)
            risk_percentage = round(71 + severity * 24)
            final_risk = "alto"
        elif has_altercado:
            risk_percentage = round(75 + min(anomaly_rate * 20, 20))
            final_risk = "alto"
        elif stats["anomaly_frames"] > 0:
            if anomaly_rate > 0.3:
                risk_percentage = round(41 + anomaly_rate * 29)
                final_risk = "medio"
            else:
                risk_percentage = round(21 + anomaly_rate * 19)
                final_risk = "bajo"
        else:
            risk_percentage = round(1 + anomaly_rate * 19)
            final_risk = "normal"

        video_id = save_video_analysis(
            filename=original_filename,
            frame_count=stats["total_frames"],
            anomaly_count=stats["anomaly_frames"],
            anomaly_rate=stats["anomaly_rate"],
            processing_time=stats["processing_time"],
            threshold_used=confidence,
            crowd_threshold=crowd_threshold,
            anomaly_scores=[
                1.0 if r["is_anomaly"] else 0.0 for r in stats["frame_results"]
            ],
            anomaly_flags=[r["is_anomaly"] for r in stats["frame_results"]],
            output_video_path=output_path,
            original_video_path=file_path,
            model_name=model_name or "default",
            class_counts=stats.get("class_counts", {}),
            risk_level=final_risk,
            risk_percentage=risk_percentage,
            max_people_detected=stats["max_people"],
            max_weapons_detected=stats["max_weapons"],
        )

        if stats["anomaly_frames"] > 0:
            try:
                from alerts.email_alerts import send_anomaly_alert

                send_anomaly_alert(
                    anomaly_types=list(stats["anomaly_types_count"].keys()),
                    details=[
                        f"Video: {original_filename}",
                        f"Anomalias: {stats['anomaly_frames']} cuadros",
                        f"Tasa: {stats['anomaly_rate'] * 100:.1f}%",
                    ],
                    video_filename=original_filename,
                    video_id=video_id,
                )
            except Exception as e:
                logger.error(f"Error de email: {e}")

        TASKS[task_id]["status"] = "completed"
        TASKS[task_id]["progress"] = 100
        
        TASKS[task_id]["result"] = {
            "video_id": video_id,
            "total_frames": stats["total_frames"],
            "anomaly_frames": stats["anomaly_frames"],
            "anomaly_rate": stats["anomaly_rate"],
            "max_people_detected": stats["max_people"],
            "max_weapons_detected": stats["max_weapons"],
            "crowd_threshold": crowd_threshold,
            "anomaly_types": stats["anomaly_types_count"],
            "processing_time": stats["processing_time"],
            "annotated_video_url": f"/static/videos/{os.path.basename(output_path)}",
            "risk_level": final_risk,
            "risk_percentage": risk_percentage,
            "model_name": model_name or "default",
            "class_counts": stats.get("class_counts", {}),
            "model_classes": list(yolo.model_class_names.values()) if hasattr(yolo, 'model_class_names') else [],
            "class_groups": compute_class_groups(
                model_name or "default",
                stats.get("class_counts", {}),
                getattr(yolo, 'model_class_names', {})
            )
        }

        logger.info(json.dumps({
            "event": "analysis_complete",
            "type": "video",
            "filename": original_filename,
            "model": model_name or "default",
            "risk_level": final_risk,
            "risk_percentage": risk_percentage,
            "frames": stats["total_frames"],
            "anomaly_frames": stats["anomaly_frames"],
            "processing_time": round(stats["processing_time"], 2),
        }))

    except Exception as e:
        error_id = str(uuid.uuid4())
        logger.error(json.dumps({
            "event": "analysis_failed",
            "type": "video",
            "filename": original_filename,
            "model": model_name or "default",
            "error_id": error_id,
            "error": str(e),
        }))
        TASKS[task_id]["status"] = "failed"
        TASKS[task_id]["error"] = f"Ocurrió un error. Reporte el código: {error_id}"
    finally:
        _video_semaphore.release()
        if os.path.exists(file_path):
            try:
                os.unlink(file_path)
            except:
                pass


def run_image_analysis_task(
    task_id: str,
    temp_path: str,
    output_path: str,
    crowd_threshold: int,
    confidence: float,
    original_filename: str,
    model_name: str,
    model_path: str,
):
    """Ejecuta el análisis de imagen fuera del event loop y actualiza TASKS."""
    acquired = False
    try:
        if not _image_semaphore.acquire(timeout=IMAGE_TASK_ACQUIRE_TIMEOUT):
            TASKS[task_id]["status"] = "failed"
            TASKS[task_id]["error"] = (
                "Servidor ocupado, el análisis de imagen está en curso. Intente nuevamente."
            )
            logger.warning(json.dumps({
                "event": "analysis_rejected",
                "type": "image",
                "filename": original_filename,
                "reason": "concurrency_limit",
            }))
            return

        acquired = True
        TASKS[task_id]["status"] = "processing"
        TASKS[task_id]["progress"] = 10

        from detection.image_detector import get_image_detector

        detector = get_image_detector(
            model_path=model_path,
            default_confidence=confidence,
            crowd_threshold=crowd_threshold,
            device=DEVICE,
        )
        TASKS[task_id]["progress"] = 40

        raw_results = detector.process_image(
            temp_path,
            output_path,
            confidence,
            original_filename=original_filename,
        )
        TASKS[task_id]["progress"] = 80

        # Calcular porcentaje de riesgo analogo al pipeline de videos
        risk_level = raw_results["risk_level"]
        weapon_count = raw_results.get("weapons_count", 0)
        persons_count = raw_results.get("persons_count", 0)

        if risk_level == "alto":
            severity = min(weapon_count / 5.0, 1.0)
            if persons_count > 0 and weapon_count > 0:
                severity = min(severity + 0.1, 1.0)
            risk_pct = round(71 + severity * 24)
        elif raw_results.get("is_anomaly"):
            risk_pct = round(41 + 29)
        else:
            risk_pct = round(1 + 10)

        # Guardar en base de datos
        db_id = save_image_analysis(raw_results, risk_percentage=risk_pct)

        # Agregar metadata web complementaria para el frontend
        raw_results["image_id"] = db_id
        raw_results["annotated_image_url"] = (
            f"/static/images/{os.path.basename(output_path)}"
        )
        raw_results["risk_percentage"] = risk_pct
        raw_results["crowd_threshold"] = crowd_threshold
        raw_results["model_classes"] = (
            list(detector.model_class_names.values())
            if hasattr(detector, "model_class_names")
            else []
        )
        raw_results["class_groups"] = compute_class_groups(
            raw_results.get("model_used", ""),
            raw_results.get("class_counts", {}),
            getattr(detector, "model_class_names", {}),
        )

        TASKS[task_id]["status"] = "completed"
        TASKS[task_id]["progress"] = 100
        TASKS[task_id]["result"] = raw_results

        logger.info(json.dumps({
            "event": "analysis_complete",
            "type": "image",
            "filename": original_filename,
            "model": model_name,
            "risk_level": risk_level,
            "risk_percentage": risk_pct,
            "persons": persons_count,
            "weapons": weapon_count,
        }))

    except Exception as e:
        error_id = str(uuid.uuid4())
        logger.error(json.dumps({
            "event": "analysis_failed",
            "type": "image",
            "filename": original_filename,
            "model": model_name,
            "error_id": error_id,
            "error": str(e),
        }))
        TASKS[task_id]["status"] = "failed"
        TASKS[task_id]["error"] = f"Ocurrió un error. Reporte el código: {error_id}"
    finally:
        if acquired:
            _image_semaphore.release()
        _remove_temp_file(temp_path)


class HealthResponse(BaseModel):
    status: str
    version: str


# =====================================================================
# TEMPLATE VIEWS ROUTING
# =====================================================================

_INCLUDE_DIRECTIVE = re.compile(r"<!--\s*@include\s+([A-Za-z0-9_./-]+)\s*-->")


def _read_template(relative_path: str) -> str:
    template_path = os.path.join(TEMPLATES_DIR, relative_path)
    with open(template_path, "r", encoding="utf-8") as f:
        return f.read()


def render_page(template_name: str, title_suffix: str = "") -> HTMLResponse:
    """Renderiza una plantilla con los parciales y tokens compartidos."""
    content = _read_template(template_name)

    def include_partial(match: re.Match) -> str:
        return _read_template(match.group(1))

    content = _INCLUDE_DIRECTIVE.sub(include_partial, content)
    page_title = f"{SITE_TITLE} - {title_suffix}" if title_suffix else SITE_TITLE
    content = content.replace("{{SITE_TITLE}}", SITE_TITLE)
    content = content.replace("{{PAGE_TITLE}}", page_title)
    content = content.replace("{{YEAR}}", str(datetime.now().year))
    return HTMLResponse(content=content)


@app.get("/", response_class=HTMLResponse)
async def view_root():
    return render_page("index.html")


@app.get("/logs", response_class=HTMLResponse)
async def view_logs():
    return render_page("logs.html", "Historial")


@app.get("/video-analysis", response_class=HTMLResponse)
async def view_video_analysis():
    return render_page("video.html", "Analizar video")


@app.get("/stream-analysis", response_class=HTMLResponse)
async def view_stream_analysis():
    return render_page("stream.html", "Monitoreo en tiempo real")


@app.get("/image-analysis", response_class=HTMLResponse)
async def view_image_analysis():
    return render_page("images.html", "Analizar imagen")


@app.get("/contributors", response_class=HTMLResponse)
async def view_contributors():
    return render_page("contributing.html", "Contribuidores")


@app.get("/health")
async def health():
    from storage.database import get_connection

    health_status = {
        "status": "healthy",
        "version": app.version,
        "api_min": API_MIN,
        "ready": False,
        "pid": os.getpid(),
        "timestamp": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.") + "Z",
        "checks": {}
    }

    database_ok = False
    try:
        conn = get_connection()
        conn.execute("SELECT 1")
        conn.close()
        health_status["checks"]["database"] = "ok"
        database_ok = True
    except Exception:
        health_status["checks"]["database"] = "error"
        health_status["status"] = "degraded"

    health_status["ready"] = bool(_startup_ready and database_ok)

    try:
        usage = shutil.disk_usage(BASE_DIR)
        free_gb = usage.free / (1024 ** 3)
        health_status["checks"]["disk_free_gb"] = round(free_gb, 1)
        if usage.free / usage.total < 0.1:
            health_status["status"] = "degraded"
    except Exception:
        health_status["checks"]["disk"] = "unknown"

    catalog = _get_model_catalog()
    if catalog["models"]:
        health_status["checks"]["models"] = "ok"
    else:
        health_status["checks"]["models"] = "missing: sin modelos OpenVINO listos"
        health_status["status"] = "degraded"
    if catalog["pending"]:
        health_status["checks"]["models_pending"] = catalog["pending"]
    if catalog["stale"]:
        health_status["checks"]["models_stale"] = catalog["stale"]
    if catalog["invalid"]:
        health_status["checks"]["models_invalid"] = [
            item["name"] for item in catalog["invalid"]
        ]
    health_status["checks"]["preload"] = _preload_status.get("state", "unknown")
    if _preload_status.get("error"):
        health_status["checks"]["preload_error"] = _preload_status["error"]

    status_code = 200 if health_status["status"] == "healthy" else 503
    return JSONResponse(content=health_status, status_code=status_code)


@app.post("/internal/shutdown", status_code=202)
async def internal_shutdown(
    request: Request,
    background_tasks: BackgroundTasks,
    x_iris_session: Optional[str] = Header(None),
):
    """Apagado limpio del worker (solo si IRIS_SESSION_TOKEN está definido)."""
    expected = os.getenv("IRIS_SESSION_TOKEN", "").strip()
    if not expected:
        raise HTTPException(404, "Endpoint de apagado deshabilitado")

    supplied = x_iris_session
    if not supplied:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            supplied = auth_header[7:].strip()
    if not supplied or not hmac.compare_digest(supplied, expected):
        raise HTTPException(401, "Token de sesión inválido")

    background_tasks.add_task(request_shutdown, "http")
    return {"status": "shutting_down"}


@app.get("/api/logs")
async def get_logs(
    level: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
):
    return memory_log_handler.get_logs(level=level, limit=limit, offset=offset)


@app.get("/terminal-logs", response_class=HTMLResponse)
async def terminal_logs_page():
    return render_page("terminal_logs.html", "Logs del sistema")


# =====================================================================
# MODEL MANIFEST UTILITIES
# =====================================================================

@app.get("/models")
async def get_available_models():
    """Retorna los modelos OpenVINO usables y el estado del registro."""
    return _get_model_catalog()


@app.get("/config")
async def get_config():
    """Retorna configuración pública del servidor para el frontend"""
    return {"max_file_size_mb": MAX_FILE_SIZE_MB}


# =====================================================================
# VIDEO INFERENCE ENDPOINTS
# =====================================================================

@app.post("/analyze-yolo")
async def analyze_yolo(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    crowd_threshold: int = Query(5),
    confidence: float = Query(CONFIDENCE_THRESHOLD),
    model_name: Optional[str] = Query(None),
    x_idempotency_key: Optional[str] = Header(None)
):
    if x_idempotency_key:
        cached = _get_cached_result(x_idempotency_key)
        if cached is not None:
            return cached

    safe_filename = os.path.basename(file.filename or "video.mp4")

    # Validate the model before creating any temporary file (BUG-06).
    selected_model = _resolve_model_selection(model_name)

    ext = validate_upload_metadata(safe_filename, file.content_type or "", "video")
    temp_path = None
    try:
        temp = _new_upload_temp_file(ext)
        temp_path = temp.name
        with temp:
            header = await _stream_upload_to_file(file, temp, MAX_FILE_SIZE, MAX_FILE_SIZE_MB)

        validate_upload(header, safe_filename, file.content_type or "", "video")

        import cv2
        cap = cv2.VideoCapture(temp_path)
        try:
            if not cap.isOpened():
                raise HTTPException(400, "El archivo de video está corrupto o no se puede leer")
        finally:
            cap.release()
    except HTTPException:
        _remove_temp_file(temp_path)
        raise
    except Exception:
        _remove_temp_file(temp_path)
        logger.error("No se pudo guardar el archivo de video", exc_info=True)
        raise HTTPException(500, "No se pudo guardar el archivo")

    task_id = str(uuid.uuid4())
    output_filename = f"yolo_{task_id}.mp4"
    output_path = os.path.join(VIDEOS_DIR, output_filename)

    handed_off = False
    try:
        TASKS[task_id] = {"status": "queued", "progress": 0, "result": None, "created_at": time.time()}

        background_tasks.add_task(
            run_analysis_task,
            task_id,
            temp_path,
            output_path,
            crowd_threshold,
            confidence,
            safe_filename,
            selected_model,
        )
        # The background task now owns the temporary file and removes it in its finally block.
        handed_off = True

        result = {"task_id": task_id}
        if x_idempotency_key:
            _store_result(x_idempotency_key, result)

        return result
    finally:
        if not handed_off:
            _remove_temp_file(temp_path)


@app.get("/tasks/{task_id}")
async def get_task_status(task_id: str):
    task = TASKS.get(task_id)
    if not task:
        raise HTTPException(404, "Tarea no encontrada")
    return task


@app.get("/history")
async def get_history(
    filename: Optional[str] = None, min_anomaly_rate: Optional[float] = None
):
    if filename or min_anomaly_rate:
        return search_videos(filename=filename, min_anomaly_rate=min_anomaly_rate)
    return get_all_videos()


@app.get("/history/{video_id}")
async def get_history_item(video_id: int):
    result = get_video_by_id(video_id)
    if not result:
        raise HTTPException(404, "Video no encontrado")
    return result


@app.delete("/history/{video_id}")
async def delete_history_item(video_id: int):
    video = get_video_by_id(video_id)
    if not video:
        raise HTTPException(404, "Video no encontrado")

    _delete_media_file(video.get("output_video_path"), (VIDEOS_DIR,))

    success = delete_video(video_id)
    if not success:
        raise HTTPException(404, "Video no encontrado")
    return {"deleted": True}


# =====================================================================
# STATIC IMAGE INFERENCE ENDPOINTS (CON SOPORTE PARA CARPETA MODELS/)
# =====================================================================

@app.post("/analyze-image", status_code=202)
async def analyze_image(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    crowd_threshold: int = Query(5),
    confidence: float = Query(CONFIDENCE_THRESHOLD),
    model_name: Optional[str] = Query(None),
    x_idempotency_key: Optional[str] = Header(None)
):
    if x_idempotency_key:
        cached = _get_cached_result(x_idempotency_key)
        if cached is not None:
            return cached

    # Validar y resolver que modelo usar
    selected_model = _resolve_model_selection(model_name)

    model_path = os.path.join(MODELS_DIR, selected_model)

    safe_filename = os.path.basename(file.filename or "image.jpg")
    ext = validate_upload_metadata(safe_filename, file.content_type or "", "image")
    temp_path = None
    try:
        temp_input = _new_upload_temp_file(ext)
        temp_path = temp_input.name
        with temp_input:
            header = await _stream_upload_to_file(
                file, temp_input, MAX_IMAGE_FILE_SIZE, MAX_IMAGE_FILE_SIZE_MB
            )

        validate_upload(header, safe_filename, file.content_type or "", "image")
        await asyncio.to_thread(_validate_image_file, temp_path)
    except HTTPException:
        _remove_temp_file(temp_path)
        raise
    except Exception:
        _remove_temp_file(temp_path)
        logger.error("No se pudo guardar la imagen", exc_info=True)
        raise HTTPException(500, "No se pudo guardar la imagen")

    task_id = str(uuid.uuid4())
    output_filename = f"out_{task_id}{ext}"
    output_path = os.path.join(IMAGES_DIR, output_filename)

    handed_off = False
    try:
        TASKS[task_id] = {
            "status": "queued",
            "progress": 0,
            "result": None,
            "error": None,
            "created_at": time.time(),
        }

        background_tasks.add_task(
            run_image_analysis_task,
            task_id,
            temp_path,
            output_path,
            crowd_threshold,
            confidence,
            safe_filename,
            selected_model,
            model_path,
        )
        # The background task now owns the temporary file and removes it in its finally block.
        handed_off = True

        result = {"task_id": task_id}
        if x_idempotency_key:
            _store_result(x_idempotency_key, result)

        logger.info(json.dumps({
            "event": "analysis_queued",
            "type": "image",
            "filename": safe_filename,
            "model": selected_model,
            "task_id": task_id,
        }))

        return result
    finally:
        if not handed_off:
            TASKS.pop(task_id, None)
            _remove_temp_file(temp_path)

@app.get("/image-history")
async def get_image_history(limit: int = Query(50), offset: int = Query(0)):
    """Recupera la lista paginada de imagenes analizadas de la base de datos"""
    return get_all_images(limit=limit, offset=offset)


@app.get("/image-history/{image_id}")
async def get_image_history_item(image_id: int):
    """Obtiene detalles especificos de una imagen registrada"""
    result = get_image_by_id(image_id)
    if not result:
        raise HTTPException(404, "Registro de imagen no encontrado")
    return result


@app.delete("/image-history/{image_id}")
async def delete_image_history_item(image_id: int):
    """Elimina la imagen de la BD y purga su archivo de disco"""
    image = get_image_by_id(image_id)
    if not image:
        raise HTTPException(404, "Imagen no encontrada")

    _delete_media_file(image.get("output_path"), (IMAGES_DIR,))

    success = delete_image(image_id)
    if not success:
        raise HTTPException(404, "Imagen no encontrada")
    return {"deleted": True}


# =====================================================================
# STREAM HISTORY ENDPOINTS
# =====================================================================

@app.get("/stream-history")
async def get_stream_history(limit: int = Query(50), offset: int = Query(0)):
    return get_all_streams(limit=limit, offset=offset)


@app.get("/stream-history/{stream_id}")
async def get_stream_history_item(stream_id: int):
    result = get_stream_by_id(stream_id)
    if not result:
        raise HTTPException(404, "Registro de stream no encontrado")
    return result


@app.delete("/stream-history/{stream_id}")
async def delete_stream_history_item(stream_id: int):
    success = delete_stream(stream_id)
    if not success:
        raise HTTPException(404, "Registro de stream no encontrado")
    return {"deleted": True}


# =====================================================================
# COMBINED HISTORY (videos + images + streams)
# =====================================================================

@app.get("/combined-history")
async def get_combined_history(
    filename: Optional[str] = Query(None),
    record_type: Optional[str] = Query(None),
):
    videos = get_all_videos(limit=1000)
    images = get_all_images(limit=1000)
    streams = get_all_streams(limit=1000)

    result = []

    for v in videos:
        item = dict(v)
        item["record_type"] = "video"
        result.append(item)

    for img in images:
        result.append({
            "id": img["id"],
            "filename": img.get("original_filename") or os.path.basename(img["input_path"]),
            "upload_time": img["created_at"],
            "frame_count": None,
            "anomaly_count": 1 if img["is_anomaly"] else 0,
            "anomaly_rate": 1.0 if img["is_anomaly"] else 0.0,
            "threshold_used": img["used_confidence"],
            "model_used": img.get("model_used", ""),
            "risk_level": img["risk_level"],
            "processing_time": img["processing_time_ms"] / 1000.0 if img.get("processing_time_ms") else None,
            "record_type": "image",
        })

    for s in streams:
        result.append({
            "id": s["id"],
            "filename": s.get("source", "Desconocido"),
            "upload_time": s.get("start_time", ""),
            "frame_count": s.get("total_frames", 0),
            "anomaly_count": s.get("anomaly_frames", 0),
            "anomaly_rate": s.get("anomaly_rate", 0.0),
            "threshold_used": s.get("confidence", 0),
            "model_used": s.get("model_used", ""),
            "risk_level": s.get("risk_level", "normal"),
            "processing_time": s.get("duration_seconds", 0),
            "record_type": "stream",
        })

    if record_type == "video":
        result = [r for r in result if r["record_type"] == "video"]
    elif record_type == "image":
        result = [r for r in result if r["record_type"] == "image"]
    elif record_type == "stream":
        result = [r for r in result if r["record_type"] == "stream"]

    if filename:
        fl = filename.lower()
        result = [r for r in result if fl in r.get("filename", "").lower()]

    result.sort(key=lambda r: r.get("upload_time", "") or "", reverse=True)

    return result


# =====================================================================
# RECORD DETAIL (para modal de logs)
# =====================================================================

@app.get("/record-detail/{record_type}/{record_id}")
async def get_record_detail(record_type: str, record_id: int):
    if record_type == "video":
        record = get_video_by_id(record_id)
        if not record:
            raise HTTPException(404, "Video no encontrado")
        events = get_anomaly_events(record_id)
        record["anomaly_events"] = events
        record["record_type"] = "video"

        class_counts = record.get("class_counts", {})
        if isinstance(class_counts, str):
            try:
                class_counts = json.loads(class_counts)
            except Exception:
                class_counts = {}
        record["class_counts"] = class_counts

        model_name = record.get("model_name") or record.get("model_used", "")
        native_names = get_native_class_names_for_model(model_name, MODELS_DIR)
        if not native_names:
            native_names = list(class_counts.keys())
        record["model_classes"] = native_names

        names_map = {i: name for i, name in enumerate(native_names)}
        record["class_groups"] = compute_class_groups(model_name, class_counts, names_map)
        return record

    elif record_type == "image":
        record = get_image_by_id(record_id)
        if not record:
            raise HTTPException(404, "Imagen no encontrada")
        record["record_type"] = "image"
        model_name = record.get("model_used", "")
        native_names = get_native_class_names_for_model(model_name, MODELS_DIR)
        if not native_names:
            native_names = record.get("detected_classes", [])
        record["model_classes"] = native_names
        names_map = {i: name for i, name in enumerate(native_names)}
        class_counts = record.get("class_counts", {})
        if isinstance(class_counts, str):
            try:
                class_counts = json.loads(class_counts)
            except Exception:
                class_counts = {}
        record["class_groups"] = compute_class_groups(model_name, class_counts, names_map)
        return record

    elif record_type == "stream":
        record = get_stream_by_id(record_id)
        if not record:
            raise HTTPException(404, "Stream no encontrado")
        record["record_type"] = "stream"
        model_name = record.get("model_name") or record.get("model_used", "")
        native_names = get_native_class_names_for_model(model_name, MODELS_DIR)
        record["model_classes"] = native_names
        class_counts = record.get("class_counts", {})
        if isinstance(class_counts, str):
            try:
                class_counts = json.loads(class_counts)
            except Exception:
                class_counts = {}
        record["class_counts"] = class_counts
        names_map = {i: name for i, name in enumerate(native_names)}
        record["class_groups"] = compute_class_groups(model_name, class_counts, names_map)
        return record

    else:
        raise HTTPException(400, f"Tipo de registro inválido: {record_type}. Use video, image o stream.")


# =====================================================================
# GLOBAL STATS & CORE OPERATIONS
# =====================================================================

@app.get("/statistics")
async def get_global_statistics():
    return get_statistics()


@app.post("/configure-email")
async def configure_email(
    smtp_server: str = "smtp.gmail.com",
    smtp_port: int = 587,
    sender_email: str = "",
    sender_password: str = "",
    admin_emails: str = "",
):
    from alerts.email_alerts import configure_email as config_email

    admin_list = [e.strip() for e in admin_emails.split(",") if e.strip()]
    success = config_email(
        smtp_server, smtp_port, sender_email, sender_password, admin_list
    )

    return {"configured": success}


@app.get("/email-status")
async def email_status():
    from alerts.email_alerts import get_email_status
    return get_email_status()


@app.get("/live", response_class=HTMLResponse)
async def live_page():
    return render_page("live.html", "Monitoreo en vivo · vista clásica")


@app.post("/live/start")
async def start_live_stream(data: dict):
    from detection.live_stream import create_stream

    if not _stream_semaphore.acquire(blocking=False):
        raise HTTPException(503, "Máximo de streams alcanzado, cierre uno primero")

    stream_id = data.get("stream_id", "main")
    source = data.get("source", 0)
    threshold = data.get("crowd_threshold", 3)
    confidence = data.get("confidence", 0.5)
    model_name = data.get("model_name")

    selected_model = _resolve_model_selection(model_name)

    if isinstance(source, str) and source.isdigit():
        source = int(source)

    stream = create_stream(
        stream_id=stream_id, source=source, crowd_threshold=threshold,
        confidence=confidence, model_name=selected_model, device=DEVICE,
    )

    success = stream.start()

    if not success:
        _stream_semaphore.release()

    return {"success": success, "stream_id": stream_id}


@app.post("/live/stop")
async def stop_live_stream(data: dict):
    from detection.live_stream import get_stream, stop_stream

    stream_id = data.get("stream_id", "main")
    stream = get_stream(stream_id)
    if stream and stream.is_running:
        summary = stream.get_summary()
        try:
            sr_level = summary.get("risk_level", "normal")
            sr_rate = summary.get("anomaly_rate", 0)
            sw_count = summary.get("max_weapon_count", 0)
            sp_count = summary.get("max_person_count", 0)
            if sr_level == "alto":
                severity = min(sw_count / 5.0, 1.0)
                if sp_count > 0 and sw_count > 0:
                    severity = min(severity + 0.1, 1.0)
                stream_risk_pct = round(71 + severity * 24)
            elif sr_rate > 0.25:
                stream_risk_pct = round(41 + sr_rate * 29)
            elif sr_rate > 0:
                stream_risk_pct = round(21 + sr_rate * 19)
            else:
                stream_risk_pct = round(1 + sr_rate * 19)
            save_stream_analysis(summary, risk_percentage=stream_risk_pct)
        except Exception as e:
            logger.error(f"Failed to save stream summary: {e}")

    success = stop_stream(stream_id)
    if success:
        _stream_semaphore.release()

    return {"success": success}


@app.get("/live/feed/{stream_id}")
async def live_feed(stream_id: str):
    from detection.live_stream import get_stream

    stream = get_stream(stream_id)
    if not stream or not stream.is_running:
        raise HTTPException(404, "Stream no encontrado o no está activo")

    return StreamingResponse(
        stream.generate_frames(), media_type="multipart/x-mixed-replace; boundary=frame"
    )


@app.get("/live/status/{stream_id}")
async def live_status(stream_id: str):
    from detection.live_stream import get_stream

    stream = get_stream(stream_id)
    if not stream:
        return {"is_running": False}

    return stream.get_status()


@app.get("/live/cameras")
async def detect_cameras():
    from detection.live_stream import detect_cameras as scan_cameras

    try:
        return await asyncio.wait_for(asyncio.to_thread(scan_cameras), timeout=1.5)
    except asyncio.TimeoutError:
        logger.warning("Detección de cámaras agotó el tiempo límite")
        return []


if __name__ == "__main__":
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)