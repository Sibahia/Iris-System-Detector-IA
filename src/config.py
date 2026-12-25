"""Configuración central de Iris System Detector.

Resuelve todas las rutas y opciones de servidor a partir de variables de
entorno. Sin variables ``IRIS_*`` definidas se conserva el comportamiento
histórico del repo/Docker (host ``0.0.0.0:8000``, DB en ``src/storage``,
medios en ``static/videos`` y ``static/images``, modelos en ``models``).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

LEGACY_HOST = "0.0.0.0"
LEGACY_PORT = 8000
LEGACY_LOG_LEVEL = "INFO"
APP_VERSION = "4.0.0"


def _env_path(name: str) -> Path | None:
    raw = os.getenv(name, "").strip()
    if not raw:
        return None
    return Path(raw).expanduser().resolve()


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_str(name: str, default: str) -> str:
    raw = os.getenv(name, "").strip()
    return raw or default


def _env_flag(name: str, default: bool = True) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() not in {"0", "false", "no", "off"}


@dataclass(frozen=True)
class Settings:
    """Rutas y opciones efectivas del proceso."""

    base_dir: Path
    resource_dir: Path
    data_dir: Path | None
    models_dir: Path
    templates_dir: Path
    static_dir: Path
    videos_dir: Path
    images_dir: Path
    media_dir: Path
    db_path: Path
    logs_dir: Path | None
    tmp_dir: Path | None
    cache_dir: Path | None
    host: str
    port: int
    log_level: str
    preload_model: bool
    is_desktop: bool

    @property
    def data_mode(self) -> bool:
        return self.data_dir is not None

    def mutable_dirs(self) -> list[Path]:
        """Directorios que se crean al arrancar (nunca recursos read-only)."""
        dirs = [self.videos_dir, self.images_dir, self.db_path.parent]
        for extra in (self.logs_dir, self.tmp_dir, self.cache_dir):
            if extra is not None:
                dirs.append(extra)
        if self.data_dir is not None:
            dirs.append(self.data_dir)
        # Mantener orden estable y evitar duplicados.
        unique: list[Path] = []
        for item in dirs:
            if item not in unique:
                unique.append(item)
        return unique


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    base_dir = BASE_DIR
    resource_dir = _env_path("IRIS_RESOURCE_DIR") or base_dir
    data_dir = _env_path("IRIS_DATA_DIR")

    models_dir = _env_path("IRIS_MODELS_DIR") or (resource_dir / "models")
    templates_dir = resource_dir / "templates"
    static_dir = resource_dir / "static"

    if data_dir is not None:
        media_dir = data_dir / "media"
        videos_dir = media_dir / "videos"
        images_dir = media_dir / "images"
        db_override = _env_path("IRIS_DB_PATH")
        db_path = db_override or (data_dir / "storage" / "anomaly_history.db")
        logs_dir: Path | None = data_dir / "logs"
        tmp_dir: Path | None = data_dir / "tmp"
        cache_dir: Path | None = data_dir / "cache"
    else:
        # Compatibilidad Docker/VPS: mismas rutas que antes.
        videos_dir = static_dir / "videos"
        images_dir = static_dir / "images"
        media_dir = static_dir
        db_override = _env_path("IRIS_DB_PATH")
        db_path = db_override or (base_dir / "src" / "storage" / "anomaly_history.db")
        logs_dir = None
        tmp_dir = None
        cache_dir = None

    host = _env_str("IRIS_HOST", _env_str("HOST", LEGACY_HOST))
    port = _env_int("IRIS_PORT", _env_int("PORT", LEGACY_PORT))
    log_level = _env_str("IRIS_LOG_LEVEL", _env_str("LOG_LEVEL", LEGACY_LOG_LEVEL))
    preload_model = _env_flag("IRIS_PRELOAD_MODEL", True)
    is_desktop = bool(
        os.getenv("IRIS_SESSION_TOKEN", "").strip()
        or os.getenv("IRIS_DESKTOP", "").strip().lower() in {"1", "true", "yes"}
    )

    return Settings(
        base_dir=base_dir,
        resource_dir=resource_dir,
        data_dir=data_dir,
        models_dir=models_dir,
        templates_dir=templates_dir,
        static_dir=static_dir,
        videos_dir=videos_dir,
        images_dir=images_dir,
        media_dir=media_dir,
        db_path=db_path,
        logs_dir=logs_dir,
        tmp_dir=tmp_dir,
        cache_dir=cache_dir,
        host=host,
        port=port,
        log_level=log_level,
        preload_model=preload_model,
        is_desktop=is_desktop,
    )


def reset_settings_cache() -> None:
    """Limpia la caché de configuración (para tests)."""
    get_settings.cache_clear()


def ensure_runtime_dirs(settings: Settings | None = None) -> Settings:
    """Crea los directorios mutables necesarios al arrancar."""
    resolved = settings or get_settings()
    for directory in resolved.mutable_dirs():
        directory.mkdir(parents=True, exist_ok=True)
    return resolved
