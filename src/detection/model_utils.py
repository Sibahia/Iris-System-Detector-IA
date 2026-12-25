from __future__ import annotations

from typing import Any

from .class_mapper import resolve_model_config
from .model_registry import (
    MODELS_DIR,
    get_model_registry,
    read_class_names,
)


def is_model_available(model_name: str, models_dir: str | None = None) -> bool:
    """Indica si el modelo está listo para inferencia con OpenVINO."""
    if not model_name:
        return False
    snapshot = get_model_registry(models_dir or MODELS_DIR).snapshot()
    entry = snapshot.entries.get(model_name)
    return bool(entry and entry.is_usable)


def get_native_class_names_for_model(
    model_name: str, models_dir: str | None = None
) -> list[str]:
    """Nombres de clase desde metadata.yaml (sin cargar PyTorch/Ultralytics)."""
    return read_class_names(model_name, models_dir)


def compute_class_groups(
    model_name: str,
    class_counts: dict[str, Any],
    class_names: dict[int, str],
) -> dict[str, Any]:
    if not model_name:
        return {}
    model_cfg = resolve_model_config(model_name, class_names or None)
    class_groups = model_cfg.get("class_groups", {})
    if not class_groups:
        return {}

    result = {}
    for group_name, ids in class_groups.items():
        if not ids:
            continue
        native_names = []
        for cls_id in ids:
            name = class_names.get(cls_id)
            if name is None:
                try:
                    name = class_names.get(int(cls_id))
                except (TypeError, ValueError):
                    name = None
            if name and name not in native_names:
                native_names.append(name)
        if not native_names:
            continue
        detected = {
            name: class_counts.get(name, 0)
            for name in native_names
            if class_counts.get(name, 0) > 0
        }
        total = sum(detected.values())
        result[group_name] = {
            "count": total,
            "natives": native_names,
            "detected_natives": detected,
        }
    return result
