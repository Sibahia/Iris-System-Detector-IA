"""Exportación atómica de modelos YOLO ``.pt`` a OpenVINO.

Ultralytics y PyTorch solo se importan dentro del exportador cuando realmente
se convierte un modelo. El runtime de inferencia no depende de este módulo.
"""

from __future__ import annotations

import logging
import os
import shutil
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from .model_registry import (
    EXPORT_DIR_SUFFIX,
    MODELS_DIR,
    export_dir_for_stem,
    get_source_export_status,
    read_source_marker,
    source_fingerprint,
    staging_dir,
    state_dir,
    validate_export_dir,
    write_source_marker,
)

logger = logging.getLogger(__name__)

ExporterFn = Callable[..., Path]
LOCK_STALE_SECONDS = 6 * 60 * 60


class ExportDependencyError(RuntimeError):
    """Faltan Ultralytics/PyTorch para convertir un modelo."""


class ExportLockError(RuntimeError):
    """Ya existe otro proceso de exportación trabajando en ``models/``."""


@dataclass(frozen=True)
class ExportOutcome:
    model: str
    status: str
    model_dir: Path | None = None
    error: str | None = None

    def as_dict(self) -> dict[str, object]:
        return {
            "model": self.model,
            "status": self.status,
            "model_dir": str(self.model_dir) if self.model_dir else None,
            "error": self.error,
        }


def _lock_path(models_dir: Path) -> Path:
    return state_dir(models_dir) / "exporter.lock"


@contextmanager
def exporter_lock(
    models_dir: str | os.PathLike[str],
    *,
    stale_after_seconds: float = LOCK_STALE_SECONDS,
) -> Iterator[None]:
    """Lock simple entre procesos para evitar exportaciones simultáneas."""
    base_dir = Path(models_dir)
    lock_file = _lock_path(base_dir)
    lock_file.parent.mkdir(parents=True, exist_ok=True)
    acquired = False
    try:
        for _attempt in range(2):
            try:
                fd = os.open(
                    str(lock_file),
                    os.O_CREAT | os.O_EXCL | os.O_WRONLY,
                )
            except FileExistsError:
                try:
                    age = time.time() - lock_file.stat().st_mtime
                except OSError:
                    age = 0
                if age > stale_after_seconds:
                    try:
                        lock_file.unlink()
                        continue
                    except OSError:
                        pass
                raise ExportLockError(
                    "Ya hay otro exportador ejecutándose sobre esta carpeta de modelos"
                )
            else:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(f"pid={os.getpid()}\ntime={time.time()}\n")
                acquired = True
                break
        if not acquired:
            raise ExportLockError("No se pudo adquirir el lock del exportador")
        yield
    finally:
        if acquired:
            try:
                lock_file.unlink()
            except OSError:
                pass


def _ultralytics_exporter(
    pt_path: Path,
    *,
    imgsz: int | None = None,
    dynamic: bool = False,
) -> Path:
    try:
        from ultralytics import YOLO
    except ImportError as exc:
        raise ExportDependencyError(
            "Falta Ultralytics/PyTorch para exportar. Instala el extra con: "
            "uv sync --extra export"
        ) from exc

    export_args: dict[str, object] = {
        "format": "openvino",
        "dynamic": bool(dynamic),
    }
    if imgsz is not None:
        export_args["imgsz"] = imgsz
    exported = YOLO(str(pt_path)).export(**export_args)
    return Path(str(exported)) if exported else pt_path.parent / f"{pt_path.stem}{EXPORT_DIR_SUFFIX}"


def _ensure_source_marker(
    pt_path: Path,
    models_dir: Path,
) -> None:
    try:
        stat = pt_path.stat()
    except OSError:
        return
    marker = read_source_marker(models_dir, pt_path.stem)
    if (
        marker
        and marker.get("source_sha256")
        and marker.get("source_size") == stat.st_size
        and marker.get("source_mtime_ns") == stat.st_mtime_ns
    ):
        return

    fingerprint = source_fingerprint(pt_path)
    fingerprint["exported_at"] = (
        marker.get("exported_at", time.time()) if marker else time.time()
    )
    write_source_marker(models_dir, pt_path.stem, fingerprint)


def _publish_export(
    staged_export: Path,
    target: Path,
    staging_root: Path,
) -> None:
    """Reemplaza la exportación final de forma atómica dentro de ``models/``."""
    backup = staging_root / f".{target.name}.backup-{uuid.uuid4().hex}"
    had_previous = target.exists()
    if had_previous:
        os.replace(str(target), str(backup))
    try:
        os.replace(str(staged_export), str(target))
    except Exception:
        if had_previous and backup.exists() and not target.exists():
            os.replace(str(backup), str(target))
        raise
    if backup.exists():
        shutil.rmtree(backup, ignore_errors=True)


def export_single_model(
    pt_path: str | os.PathLike[str],
    *,
    models_dir: str | os.PathLike[str] | None = None,
    imgsz: int | None = None,
    dynamic: bool = False,
    force: bool = False,
    exporter: ExporterFn | None = None,
) -> Path:
    """Exporta un ``.pt`` a ``<name>_openvino_model`` de forma atómica.

    Devuelve la ruta de la exportación final. Si ya está actualizada y
    ``force`` es falso, no vuelve a exportar.
    """
    source = Path(pt_path)
    if not source.is_file() or source.suffix.lower() != ".pt":
        raise FileNotFoundError(f"No existe el modelo .pt: {source}")

    base_dir = Path(models_dir) if models_dir is not None else source.parent
    base_dir.mkdir(parents=True, exist_ok=True)
    target = export_dir_for_stem(base_dir, source.stem)

    if not force:
        status = get_source_export_status(source, base_dir)
        if status.state == "current" and target.is_dir():
            _ensure_source_marker(source, base_dir)
            return target

    work_root = staging_dir(base_dir)
    work_dir = work_root / f"{source.stem}-{uuid.uuid4().hex}"
    work_dir.mkdir(parents=True, exist_ok=True)
    try:
        staged_source = work_dir / source.name
        shutil.copy2(source, staged_source)

        export_fn = exporter or _ultralytics_exporter
        exported = Path(export_fn(staged_source, imgsz=imgsz, dynamic=dynamic))
        candidates = [
            exported,
            work_dir / f"{source.stem}{EXPORT_DIR_SUFFIX}",
        ]
        staged_export = next(
            (candidate for candidate in candidates if candidate.is_dir()),
            None,
        )
        if staged_export is None:
            raise RuntimeError(
                f"El exportador no generó una carpeta OpenVINO para {source.name}"
            )

        validation = validate_export_dir(staged_export)
        if not validation.valid:
            raise RuntimeError(
                f"Exportación OpenVINO inválida para {source.name}: "
                f"{validation.error}"
            )

        marker = source_fingerprint(source)
        marker["exported_at"] = time.time()
        marker["dynamic"] = bool(dynamic)
        if imgsz is not None:
            marker["imgsz"] = int(imgsz)

        _publish_export(staged_export, target, work_root)
        write_source_marker(base_dir, source.stem, marker)
        logger.info("Modelo %s exportado a %s", source.name, target)
        return target
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
        try:
            work_root.rmdir()
        except OSError:
            pass


def sync_models(
    models_dir: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    imgsz: int | None = None,
    dynamic: bool = False,
    exporter: ExporterFn | None = None,
    use_lock: bool = True,
) -> list[ExportOutcome]:
    """Sincroniza todos los ``.pt`` de la carpeta con sus exportaciones."""
    base_dir = Path(models_dir or MODELS_DIR)
    base_dir.mkdir(parents=True, exist_ok=True)
    outcomes: list[ExportOutcome] = []

    @contextmanager
    def _maybe_lock() -> Iterator[None]:
        if use_lock:
            with exporter_lock(base_dir):
                yield
        else:
            yield

    with _maybe_lock():
        try:
            sources = sorted(
                (
                    item
                    for item in base_dir.iterdir()
                    if item.is_file()
                    and item.suffix.lower() == ".pt"
                    and not item.name.startswith(".")
                ),
                key=lambda item: item.name,
            )
        except OSError as exc:
            return [
                ExportOutcome(
                    model="*",
                    status="failed",
                    error=f"No se pudo leer {base_dir}: {exc}",
                )
            ]

        for source in sources:
            try:
                status = get_source_export_status(source, base_dir)
                target = export_dir_for_stem(base_dir, source.stem)
                if (
                    not force
                    and status.state == "current"
                    and target.is_dir()
                    and validate_export_dir(target).valid
                ):
                    _ensure_source_marker(source, base_dir)
                    outcomes.append(
                        ExportOutcome(source.name, "skipped", model_dir=target)
                    )
                    continue

                exported_dir = export_single_model(
                    source,
                    models_dir=base_dir,
                    imgsz=imgsz,
                    dynamic=dynamic,
                    force=force,
                    exporter=exporter,
                )
                outcomes.append(
                    ExportOutcome(source.name, "exported", model_dir=exported_dir)
                )
            except Exception as exc:  # noqa: BLE001 - seguir con los demás modelos
                logger.error("No se pudo exportar %s: %s", source.name, exc)
                outcomes.append(
                    ExportOutcome(source.name, "failed", error=str(exc))
                )
    return outcomes


def watch_models(
    models_dir: str | os.PathLike[str] | None = None,
    *,
    interval: float = 4.0,
    stop_event: threading.Event | None = None,
    force: bool = False,
    imgsz: int | None = None,
    dynamic: bool = False,
    exporter: ExporterFn | None = None,
    on_cycle: Callable[[list[ExportOutcome]], None] | None = None,
) -> None:
    """Vigila ``models/`` y exporta automáticamente los ``.pt`` nuevos."""
    base_dir = Path(models_dir or MODELS_DIR)
    event = stop_event or threading.Event()
    logger.info("Exportador OpenVINO vigilando %s (cada %.1fs)", base_dir, interval)
    while not event.is_set():
        try:
            outcomes = sync_models(
                base_dir,
                force=force,
                imgsz=imgsz,
                dynamic=dynamic,
                exporter=exporter,
            )
        except ExportLockError as exc:
            logger.warning("%s; se reintentará en el próximo ciclo", exc)
            event.wait(interval)
            continue
        except Exception:
            logger.exception("Error inesperado en el ciclo del exportador")
            event.wait(interval)
            continue
        if on_cycle is not None and any(
            outcome.status != "skipped" for outcome in outcomes
        ):
            on_cycle(outcomes)
        event.wait(interval)
