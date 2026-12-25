"""Mapeo de clases de modelos a categorías y configuración de anomalías.

Si ``models/model_config.json`` contiene una entrada para el modelo, se respeta
tal cual. Si no existe, se genera una configuración automática a partir de los
nombres de clase del ``metadata.yaml`` para que los modelos nuevos funcionen sin
edición manual. La configuración manual sigue teniendo prioridad.
"""

from __future__ import annotations

import json
import os
import re
import threading
import unicodedata
from typing import Any

WEAPON_KEYWORDS = [
    "gun", "knife", "weapon", "bomb", "terror", "assault",
    "fight", "kidnap", "robbery", "theaf", "suspicious",
    "arma", "cuchillo", "pistol", "rifle", "fuego", "robo",
    "violence", "attack", "murder", "hostil", "peligro",
]

PERSON_KEYWORDS = [
    "person", "people", "man", "woman", "police", "prisoner",
    "persona", "gente", "hombre", "mujer", "policia", "prisionero",
]

# Reglas usadas para generar la configuración automática. El orden importa:
# los comportamientos se evalúan antes que armas/personas y "armed_person"
# antes que arma o persona individual.
_BEHAVIOR_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("behavior_assault", (
        "assault", "asalt", "agresion", "aggression", "attack", "ataque",
        "violence", "violencia",
    )),
    ("behavior_fight", ("fight", "pelea", "rina", "brawl")),
    ("behavior_kidnap", ("kidnap", "secuestr", "abduct")),
    ("behavior_terror", ("terror",)),
    ("behavior_robbery", (
        "robbery", "robo", "theaf", "theft", "saqueo", "pillaje",
    )),
)

_AUTO_WEAPON_KEYWORDS = (
    "gun", "knife", "weapon", "bomb", "bomba", "pistol", "rifle",
    "firearm", "revolver", "shotgun", "machete", "cuchillo", "arma",
    "explosiv", "explosi", "granada",
)
_AUTO_PERSON_KEYWORDS = (
    "person", "people", "man", "woman", "persona", "gente",
    "hombre", "mujer", "nino", "child",
)
_ARMED_PERSON_KEYWORDS = (
    "armed", "gunman", "shooter", "armed_person",
)
_POLICE_KEYWORDS = (
    "police", "policia", "officer", "autoridad", "guardia",
)
_PRISONER_KEYWORDS = (
    "prisoner", "prisionero", "preso", "inmate",
)

_AUTO_ANOMALY_MAP: dict[str, dict[str, str]] = {
    "weapon": {"type": "ARMA_DETECTADA", "risk": "alto"},
    "armed_person": {"type": "PERSONA_ARMADA", "risk": "alto"},
    "crowd": {"type": "AGLOMERACION_DE_PERSONAS", "risk": "medio"},
    "proximity": {"type": "ALTERCADO_POTENCIAL", "risk": "alto"},
    "behavior_assault": {"type": "ASALTO", "risk": "alto"},
    "behavior_fight": {"type": "PELEA", "risk": "alto"},
    "behavior_kidnap": {"type": "SECUESTRO", "risk": "alto"},
    "behavior_terror": {"type": "TERRORISMO", "risk": "alto"},
    "behavior_robbery": {"type": "ROBO", "risk": "alto"},
    "police": {"type": "AUTORIDAD_DETECTADA", "risk": "bajo"},
    "prisoner": {"type": "PRESO_DETECTADO", "risk": "medio"},
}

_CONFIG_CACHE: dict[str, Any] | None = None
_CONFIG_MTIME_NS: int | None = None
_CONFIG_PATH: str | None = None
_CONFIG_LOCK = threading.Lock()


def _get_config_path() -> str:
    return os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        "models",
        "model_config.json",
    )


def clear_config_cache() -> None:
    global _CONFIG_CACHE, _CONFIG_MTIME_NS, _CONFIG_PATH
    with _CONFIG_LOCK:
        _CONFIG_CACHE = None
        _CONFIG_MTIME_NS = None
        _CONFIG_PATH = None


def _load_config() -> dict[str, Any]:
    global _CONFIG_CACHE, _CONFIG_MTIME_NS, _CONFIG_PATH
    config_path = _get_config_path()
    try:
        mtime_ns = os.stat(config_path).st_mtime_ns
    except OSError:
        with _CONFIG_LOCK:
            _CONFIG_CACHE = {}
            _CONFIG_MTIME_NS = None
            _CONFIG_PATH = config_path
        return {}

    with _CONFIG_LOCK:
        if (
            _CONFIG_CACHE is not None
            and _CONFIG_PATH == config_path
            and _CONFIG_MTIME_NS == mtime_ns
        ):
            return _CONFIG_CACHE
        try:
            with open(config_path, encoding="utf-8") as handle:
                loaded = json.load(handle)
            _CONFIG_CACHE = loaded if isinstance(loaded, dict) else {}
        except (OSError, json.JSONDecodeError):
            _CONFIG_CACHE = {}
        _CONFIG_MTIME_NS = mtime_ns
        _CONFIG_PATH = config_path
        return _CONFIG_CACHE


def _normalize_class_name(name: Any) -> str:
    text = unicodedata.normalize("NFKD", str(name))
    text = text.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "_", text).strip("_")


def _matches_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


def _auto_category_for_class(name: Any) -> str | None:
    text = _normalize_class_name(name)
    if not text:
        return None

    for category, keywords in _BEHAVIOR_RULES:
        if _matches_any(text, keywords):
            return category

    has_person = _matches_any(text, _AUTO_PERSON_KEYWORDS)
    has_weapon = _matches_any(text, _AUTO_WEAPON_KEYWORDS)
    if has_person and has_weapon:
        return "armed_person"
    if _matches_any(text, _ARMED_PERSON_KEYWORDS):
        return "armed_person"
    if _matches_any(text, _POLICE_KEYWORDS):
        return "police"
    if _matches_any(text, _PRISONER_KEYWORDS):
        return "prisoner"
    if has_weapon:
        return "weapon"
    if has_person:
        return "person"
    return None


def build_auto_model_config(model_names: dict[Any, Any]) -> dict[str, Any]:
    """Genera una configuración compatible con ``model_config.json``."""
    class_groups: dict[str, list[int]] = {}
    for raw_id in sorted(model_names, key=lambda value: int(value)):
        try:
            class_id = int(raw_id)
        except (TypeError, ValueError):
            continue
        category = _auto_category_for_class(model_names[raw_id])
        if category:
            class_groups.setdefault(category, []).append(class_id)

    anomaly_map = {
        key: dict(_AUTO_ANOMALY_MAP[key])
        for key in ("crowd", "proximity")
    }
    for category in class_groups:
        if category in _AUTO_ANOMALY_MAP:
            anomaly_map[category] = dict(_AUTO_ANOMALY_MAP[category])
    return {"class_groups": class_groups, "anomaly_map": anomaly_map}


def _metadata_names_for_model(model_name: str) -> dict[int, str]:
    try:
        from .model_registry import read_class_names
    except ImportError:
        return {}
    names = read_class_names(model_name)
    return {index: name for index, name in enumerate(names)}


def resolve_model_config(
    model_name: str | None = None,
    model_names: dict[Any, Any] | None = None,
) -> dict[str, Any]:
    """Devuelve la configuración explícita o una generada automáticamente."""
    config = _load_config()
    if model_name:
        explicit = config.get(model_name)
        if isinstance(explicit, dict) and explicit:
            return explicit

    names = model_names
    if not names and model_name:
        names = _metadata_names_for_model(model_name)
    if names:
        return build_auto_model_config(names)
    return {}


def classify_classes(
    model_names: dict[Any, Any],
    model_name: str | None = None,
) -> dict[str, Any]:
    result = {
        "weapon_ids": set(),
        "person_ids": set(),
        "armed_person_ids": set(),
        "behavior_categories": {},
        "class_names": dict(model_names) if model_names else {},
        "categories": {},
        "anomaly_map": {},
        "model_name": model_name,
    }

    model_config = resolve_model_config(model_name, model_names)
    if model_config:
        class_groups = model_config.get("class_groups", {}) or {}
        for category, ids in class_groups.items():
            id_set = {int(cls_id) for cls_id in ids}
            result["behavior_categories"][category] = id_set
            for cls_id in id_set:
                result["categories"][cls_id] = category
                if category == "weapon":
                    result["weapon_ids"].add(cls_id)
                elif category == "person":
                    result["person_ids"].add(cls_id)
                elif category == "armed_person":
                    result["person_ids"].add(cls_id)
                    result["weapon_ids"].add(cls_id)
                    result["armed_person_ids"].add(cls_id)

        result["anomaly_map"] = model_config.get("anomaly_map", {})
        return result

    # Fallback genérico cuando todavía no hay nombres de clase disponibles.
    result["anomaly_map"] = {
        "weapon": {"type": "ARMA_DETECTADA", "risk": "alto"},
        "armed_person": {"type": "PERSONA_ARMADA", "risk": "alto"},
        "crowd": {"type": "AGLOMERACION_DE_PERSONAS", "risk": "medio"},
        "proximity": {"type": "ALTERCADO_POTENCIAL", "risk": "alto"},
    }
    return result
