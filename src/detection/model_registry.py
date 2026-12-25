"""Registro dinámico de modelos OpenVINO y detección de cambios en sus fuentes.

El registro descubre carpetas ``*_openvino_model`` dentro de ``models/`` sin
necesidad de reiniciar la aplicación. Cada modelo lógico ``foo.pt`` puede estar:

- ``ready``: exportación OpenVINO válida y disponible para inferencia.
- ``stale``: la exportación es válida, pero el ``.pt`` fuente cambió después.
- ``pending``: existe un ``.pt`` pero todavía no hay una exportación válida.
- ``invalid``: hay una carpeta de exportación corrupta o no soportada.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .openvino_engine import load_model_metadata

logger = logging.getLogger(__name__)

try:  # import como paquete (src.detection.model_registry) o top-level
    from ..config import get_settings as _get_settings
except ImportError:  # pragma: no cover - ejecución con src/ en sys.path
    from config import get_settings as _get_settings

MODELS_DIR = str(_get_settings().models_dir)
EXPORT_DIR_SUFFIX = "_openvino_model"
STATE_DIR_NAME = ".model_state"
STAGING_DIR_NAME = ".staging"
SUPPORTED_TASK = "detect"
USABLE_STATES = frozenset({"ready", "stale"})


@dataclass(frozen=True)
class ExportValidation:
    """Resultado de validar una carpeta exportada a OpenVINO."""

    valid: bool
    metadata: dict[str, Any] = field(default_factory=dict)
    error: str | None = None


@dataclass(frozen=True)
class SourceExportStatus:
    """Estado de una exportación respecto a su modelo fuente ``.pt``."""

    state: str
    error: str | None = None


@dataclass(frozen=True)
class ModelEntry:
    """Estado de un modelo lógico dentro del registro."""

    name: str
    state: str
    model_dir: Path | None = None
    classes: dict[int, str] = field(default_factory=dict)
    error: str | None = None
    signature: str = ""
    source_path: Path | None = None

    @property
    def is_usable(self) -> bool:
        return self.state in USABLE_STATES

    def as_dict(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "classes": [self.classes[key] for key in sorted(self.classes)],
            "error": self.error,
        }


@dataclass(frozen=True)
class ModelRegistrySnapshot:
    """Instantánea inmutable del contenido de ``models/``."""

    entries: dict[str, ModelEntry]
    captured_at: float
    signature: str

    def usable_names(self) -> list[str]:
        return sorted(
            name for name, entry in self.entries.items() if entry.is_usable
        )

    def names_with_state(self, *states: str) -> list[str]:
        wanted = set(states)
        return sorted(
            name for name, entry in self.entries.items() if entry.state in wanted
        )

    @property
    def pending_names(self) -> list[str]:
        return self.names_with_state("pending")

    @property
    def invalid_names(self) -> list[str]:
        return self.names_with_state("invalid")

    @property
    def stale_names(self) -> list[str]:
        return self.names_with_state("stale")


# ---------------------------------------------------------------------------
# Utilidades de archivos y metadatos
# ---------------------------------------------------------------------------

def export_dir_for_stem(models_dir: str | os.PathLike[str], stem: str) -> Path:
    return Path(models_dir) / f"{stem}{EXPORT_DIR_SUFFIX}"


def export_dir_for_model(
    models_dir: str | os.PathLike[str], model_name: str
) -> Path:
    return export_dir_for_stem(models_dir, Path(model_name).stem)


def state_dir(models_dir: str | os.PathLike[str]) -> Path:
    return Path(models_dir) / STATE_DIR_NAME


def staging_dir(models_dir: str | os.PathLike[str]) -> Path:
    return Path(models_dir) / STAGING_DIR_NAME


def marker_path(models_dir: str | os.PathLike[str], stem: str) -> Path:
    return state_dir(models_dir) / f"{stem}.json"


def logical_name_from_export_dir(export_dir: str | os.PathLike[str]) -> str | None:
    name = Path(export_dir).name
    if not name.endswith(EXPORT_DIR_SUFFIX):
        return None
    stem = name[: -len(EXPORT_DIR_SUFFIX)]
    if not stem or stem.startswith("."):
        return None
    return f"{stem}.pt"


def sha256_file(path: str | os.PathLike[str], chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def source_fingerprint(pt_path: str | os.PathLike[str]) -> dict[str, Any]:
    path = Path(pt_path)
    stat = path.stat()
    return {
        "source_name": path.name,
        "source_sha256": sha256_file(path),
        "source_size": stat.st_size,
        "source_mtime_ns": stat.st_mtime_ns,
    }


def read_source_marker(
    models_dir: str | os.PathLike[str], stem: str
) -> dict[str, Any] | None:
    path = marker_path(models_dir, stem)
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return loaded if isinstance(loaded, dict) else None


def write_source_marker(
    models_dir: str | os.PathLike[str], stem: str, marker: dict[str, Any]
) -> Path:
    directory = state_dir(models_dir)
    directory.mkdir(parents=True, exist_ok=True)
    path = marker_path(models_dir, stem)
    temp_path = directory / f".{stem}.{uuid.uuid4().hex}.tmp"
    temp_path.write_text(
        json.dumps(marker, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )
    os.replace(temp_path, path)
    return path


def _files_signature(directory: Path) -> str:
    parts: list[tuple[str, int, int]] = []
    try:
        files = sorted(
            (item for item in directory.rglob("*") if item.is_file()),
            key=lambda item: item.relative_to(directory).as_posix(),
        )
        for item in files:
            stat = item.stat()
            parts.append(
                (
                    item.relative_to(directory).as_posix(),
                    stat.st_size,
                    stat.st_mtime_ns,
                )
            )
    except OSError:
        return "unreadable"
    payload = repr(parts).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def get_model_fingerprint(
    model_path: str | os.PathLike[str] | None,
    models_dir: str | os.PathLike[str] | None = None,
) -> str:
    """Firma del contenido de la exportación asociada a un modelo.

    Se usa como parte de la clave de caché de los detectores para recargar un
    modelo cuando su carpeta OpenVINO se reemplaza en caliente.
    """
    if model_path is None:
        configured = os.getenv("MODEL_NAME", "best.pt")
        export_dir = export_dir_for_model(models_dir or MODELS_DIR, configured)
    else:
        path = Path(model_path)
        export_dir = (
            path
            if path.is_dir()
            else export_dir_for_stem(path.parent, path.stem)
        )
    if not export_dir.is_dir():
        return f"missing:{export_dir}"
    return _files_signature(export_dir)


def validate_export_dir(export_dir: str | os.PathLike[str]) -> ExportValidation:
    """Valida la estructura mínima de una exportación OpenVINO de detección."""
    path = Path(export_dir)
    if not path.is_dir():
        return ExportValidation(False, error="directorio de exportación inexistente")

    try:
        xml_files = sorted(
            item
            for item in path.iterdir()
            if item.is_file() and item.suffix.lower() == ".xml"
        )
    except OSError as exc:
        return ExportValidation(False, error=f"no se pudo leer el directorio: {exc}")

    if not xml_files:
        return ExportValidation(False, error="no contiene archivos .xml de OpenVINO")

    xml_file = xml_files[0]
    if not xml_file.with_suffix(".bin").is_file():
        return ExportValidation(
            False,
            error=f"falta el archivo de pesos {xml_file.with_suffix('.bin').name}",
        )

    metadata_path = path / "metadata.yaml"
    if not metadata_path.is_file():
        return ExportValidation(False, error="falta metadata.yaml")

    try:
        metadata = load_model_metadata(path)
    except Exception as exc:  # noqa: BLE001 - YAML inválido o metadatos corruptos
        return ExportValidation(False, error=f"metadata.yaml inválido: {exc}")

    names = metadata.get("names") or {}
    if not names:
        return ExportValidation(False, error="metadata.yaml no define nombres de clase")

    task = str(metadata.get("task") or SUPPORTED_TASK).strip().lower()
    if task != SUPPORTED_TASK:
        return ExportValidation(
            False,
            error=f"tarea '{task}' no soportada (solo '{SUPPORTED_TASK}')",
        )

    return ExportValidation(True, metadata=metadata)


def _latest_export_mtime_ns(export_dir: Path) -> int:
    latest = 0
    try:
        for item in export_dir.rglob("*"):
            if item.is_file():
                latest = max(latest, item.stat().st_mtime_ns)
    except OSError:
        return 0
    return latest


def get_source_export_status(
    pt_path: str | os.PathLike[str],
    models_dir: str | os.PathLike[str] | None = None,
) -> SourceExportStatus:
    """Compara el ``.pt`` fuente con su exportación OpenVINO."""
    source = Path(pt_path)
    base_dir = Path(models_dir) if models_dir is not None else source.parent
    target = export_dir_for_stem(base_dir, source.stem)

    validation = validate_export_dir(target)
    if not validation.valid:
        state = "missing" if not target.exists() else "invalid"
        return SourceExportStatus(state, validation.error)

    if not source.is_file():
        return SourceExportStatus("current")

    stat = source.stat()
    marker = read_source_marker(base_dir, source.stem)
    if marker and marker.get("source_sha256"):
        if (
            marker.get("source_size") == stat.st_size
            and marker.get("source_mtime_ns") == stat.st_mtime_ns
        ):
            return SourceExportStatus("current")
        digest = sha256_file(source)
        if digest == marker.get("source_sha256"):
            return SourceExportStatus("current")
        return SourceExportStatus(
            "stale", "el archivo .pt cambió desde la última exportación"
        )

    if stat.st_mtime_ns > _latest_export_mtime_ns(target):
        return SourceExportStatus(
            "stale", "el archivo .pt es más reciente que la exportación"
        )
    return SourceExportStatus("current")


# ---------------------------------------------------------------------------
# Descubrimiento y caché
# ---------------------------------------------------------------------------

def _directory_signature(models_dir: Path) -> str:
    if not models_dir.is_dir():
        return "missing"
    parts: list[Any] = []
    try:
        entries = sorted(models_dir.iterdir(), key=lambda item: item.name)
    except OSError:
        return "unreadable"

    for entry in entries:
        if entry.name == STAGING_DIR_NAME:
            continue
        if entry.name == STATE_DIR_NAME and entry.is_dir():
            try:
                for marker in sorted(
                    item for item in entry.rglob("*") if item.is_file()
                ):
                    stat = marker.stat()
                    parts.append(
                        (
                            entry.name,
                            marker.relative_to(entry).as_posix(),
                            stat.st_size,
                            stat.st_mtime_ns,
                        )
                    )
            except OSError:
                continue
            continue
        if entry.is_file() and entry.suffix.lower() == ".pt":
            try:
                stat = entry.stat()
            except OSError:
                continue
            parts.append(("pt", entry.name, stat.st_size, stat.st_mtime_ns))
            continue
        if entry.is_dir() and entry.name.endswith(EXPORT_DIR_SUFFIX):
            try:
                files = sorted(
                    (item for item in entry.rglob("*") if item.is_file()),
                    key=lambda item: item.relative_to(entry).as_posix(),
                )
                for item in files:
                    stat = item.stat()
                    parts.append(
                        (
                            entry.name,
                            item.relative_to(entry).as_posix(),
                            stat.st_size,
                            stat.st_mtime_ns,
                        )
                    )
            except OSError:
                parts.append((entry.name, "unreadable"))
    return hashlib.sha256(repr(parts).encode("utf-8")).hexdigest()


def _build_entry(
    name: str,
    models_dir: Path,
    source: Path | None,
    export_dir: Path | None,
) -> ModelEntry:
    if export_dir is not None and export_dir.exists():
        validation = validate_export_dir(export_dir)
        if validation.valid:
            state = "ready"
            error = None
            if source is not None:
                status = get_source_export_status(source, models_dir)
                if status.state == "stale":
                    state = "stale"
                    error = status.error
            return ModelEntry(
                name=name,
                state=state,
                model_dir=export_dir,
                classes=dict(validation.metadata["names"]),
                error=error,
                signature=_files_signature(export_dir),
                source_path=source,
            )
        invalid_reason = validation.error or "exportación inválida"
        if source is not None:
            return ModelEntry(
                name=name,
                state="pending",
                error=f"exportación OpenVINO inválida: {invalid_reason}",
                signature=get_model_fingerprint(export_dir),
                source_path=source,
            )
        return ModelEntry(
            name=name,
            state="invalid",
            model_dir=export_dir,
            error=invalid_reason,
            signature=get_model_fingerprint(export_dir),
            source_path=None,
        )

    if source is not None:
        return ModelEntry(
            name=name,
            state="pending",
            error="pendiente de exportación a OpenVINO",
            signature=get_model_fingerprint(source, models_dir),
            source_path=source,
        )
    return ModelEntry(
        name=name,
        state="invalid",
        error="modelo sin exportación ni archivo fuente",
    )


def discover_models(
    models_dir: str | os.PathLike[str] | None = None,
) -> dict[str, ModelEntry]:
    """Escanea ``models/`` y devuelve los modelos lógicos encontrados."""
    base_dir = Path(models_dir or MODELS_DIR)
    sources: dict[str, Path] = {}
    exports: dict[str, Path] = {}

    if base_dir.is_dir():
        try:
            entries = sorted(base_dir.iterdir(), key=lambda item: item.name)
        except OSError:
            entries = []
        for entry in entries:
            if entry.name.startswith("."):
                continue
            if entry.is_file() and entry.suffix.lower() == ".pt":
                sources[entry.name] = entry
            elif entry.is_dir() and entry.name.endswith(EXPORT_DIR_SUFFIX):
                logical_name = logical_name_from_export_dir(entry)
                if logical_name:
                    exports[logical_name] = entry

    result: dict[str, ModelEntry] = {}
    for name in sorted(set(sources) | set(exports)):
        result[name] = _build_entry(
            name,
            base_dir,
            sources.get(name),
            exports.get(name),
        )
    return result


class DynamicModelRegistry:
    """Registro con caché invalidada por firma de archivos de ``models/``."""

    def __init__(self, models_dir: str | os.PathLike[str] | None = None) -> None:
        self.models_dir = Path(models_dir or MODELS_DIR)
        self._lock = threading.Lock()
        self._snapshot: ModelRegistrySnapshot | None = None
        self._last_signature: str | None = None

    def snapshot(self, *, force: bool = False) -> ModelRegistrySnapshot:
        signature = _directory_signature(self.models_dir)
        with self._lock:
            if (
                not force
                and self._snapshot is not None
                and self._last_signature == signature
            ):
                return self._snapshot
            entries = discover_models(self.models_dir)
            snapshot = ModelRegistrySnapshot(
                entries=entries,
                captured_at=time.time(),
                signature=signature,
            )
            self._snapshot = snapshot
            self._last_signature = signature
            return snapshot


_registries: dict[str, DynamicModelRegistry] = {}
_registries_lock = threading.Lock()


def get_model_registry(
    models_dir: str | os.PathLike[str] | None = None,
) -> DynamicModelRegistry:
    path = Path(models_dir or MODELS_DIR)
    key = os.path.normcase(str(path.resolve()))
    with _registries_lock:
        registry = _registries.get(key)
        if registry is None:
            registry = DynamicModelRegistry(path)
            _registries[key] = registry
        return registry


def reset_model_registry_cache() -> None:
    """Limpia los registros en memoria (útil en tests)."""
    with _registries_lock:
        _registries.clear()


# ---------------------------------------------------------------------------
# Catálogo para la API y selección de modelos
# ---------------------------------------------------------------------------

def _env_model_names() -> list[str]:
    raw = os.getenv("AVAILABLE_MODELS", "")
    return [item.strip() for item in raw.split(",") if item.strip()]


def _auto_discovery_enabled() -> bool:
    raw = os.getenv("MODELS_AUTO_DISCOVERY")
    if raw is None:
        return True
    return raw.strip().lower() not in {"0", "false", "no", "off"}


def build_catalog(
    models_dir: str | os.PathLike[str] | None = None,
    *,
    env_default: str | None = None,
    auto_discovery: bool | None = None,
) -> dict[str, Any]:
    """Construye la respuesta de ``/models`` y la lista de modelos usables."""
    registry = get_model_registry(models_dir)
    snapshot = registry.snapshot()

    usable = snapshot.usable_names()
    env_models = _env_model_names()
    auto = _auto_discovery_enabled() if auto_discovery is None else auto_discovery

    if auto:
        preferred = [name for name in env_models if name in usable]
        available = preferred + [name for name in usable if name not in preferred]
    else:
        available = [name for name in env_models if name in usable]

    configured_default = (
        env_default if env_default is not None else os.getenv("MODEL_NAME", "best.pt")
    )
    if configured_default in available:
        default = configured_default
    elif "best.pt" in available:
        default = "best.pt"
    elif available:
        default = available[0]
    else:
        default = configured_default or "best.pt"

    invalid = [
        {"name": name, "error": entry.error}
        for name, entry in sorted(snapshot.entries.items())
        if entry.state == "invalid"
    ]
    pending = sorted(snapshot.pending_names)
    stale = [name for name in available if snapshot.entries[name].state == "stale"]

    return {
        "models": available,
        "default": default,
        "details": {
            name: entry.as_dict()
            for name, entry in sorted(snapshot.entries.items())
        },
        "pending": pending,
        "stale": stale,
        "invalid": invalid,
    }


def get_available_model_names(
    models_dir: str | os.PathLike[str] | None = None,
) -> list[str]:
    return build_catalog(models_dir)["models"]


def get_default_model_name(
    models_dir: str | os.PathLike[str] | None = None,
) -> str:
    return build_catalog(models_dir)["default"]


_names_cache: dict[str, tuple[int, tuple[str, ...]]] = {}
_names_cache_lock = threading.Lock()


def read_class_names(
    model_name: str | None,
    models_dir: str | os.PathLike[str] | None = None,
) -> list[str]:
    """Lee los nombres de clase del ``metadata.yaml`` de una exportación.

    Funciona aunque el modelo ya no esté en el registro (por ejemplo para
    mostrar registros históricos). No importa PyTorch ni Ultralytics.
    """
    if not model_name:
        return []
    base_name = Path(str(model_name).replace("\\", "/")).name
    stem = Path(base_name).stem
    if not stem:
        return []
    export_dir = export_dir_for_stem(models_dir or MODELS_DIR, stem)
    metadata_path = export_dir / "metadata.yaml"
    try:
        mtime_ns = metadata_path.stat().st_mtime_ns
    except OSError:
        return []

    cache_key = str(metadata_path.resolve())
    with _names_cache_lock:
        cached = _names_cache.get(cache_key)
        if cached is not None and cached[0] == mtime_ns:
            return list(cached[1])

    try:
        metadata = load_model_metadata(export_dir)
    except Exception:  # noqa: BLE001 - metadata ausente o corrupta
        return []
    names_dict = metadata.get("names") or {}
    try:
        names = [str(names_dict[key]) for key in sorted(names_dict)]
    except (TypeError, KeyError):
        return []
    with _names_cache_lock:
        _names_cache[cache_key] = (mtime_ns, tuple(names))
    return names


def clear_class_names_cache() -> None:
    with _names_cache_lock:
        _names_cache.clear()
