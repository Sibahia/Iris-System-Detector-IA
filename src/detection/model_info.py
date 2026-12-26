"""Fichas legibles de modelos para la interfaz de usuario.

Las fichas curadas cubren los modelos incluidos en el repositorio. Cualquier
modelo nuevo descubierto en caliente obtiene una ficha generada a partir de sus
clases nativas y de ``resolve_model_config`` sin exponer rutas internas ni
descripciones de datasets.
"""

from __future__ import annotations

import re
from typing import Any, Iterable

from .class_mapper import resolve_model_config

GROUP_LABELS: dict[str, str] = {
    "person": "Personas",
    "weapon": "Armas",
    "armed_person": "Personas armadas",
    "police": "Policía",
    "prisoner": "Prisioneros",
    "behavior_assault": "Asalto",
    "behavior_fight": "Pelea",
    "behavior_kidnap": "Secuestro",
    "behavior_terror": "Terrorismo",
    "behavior_robbery": "Robo",
    "other": "Otros",
}

CLASS_LABELS: dict[str, str] = {
    "person": "Persona",
    "people": "Personas",
    "weapon": "Arma",
    "weapons": "Armas",
    "gun": "Arma de fuego",
    "guns": "Armas de fuego",
    "rifle": "Rifle",
    "pistol": "Pistola",
    "knife": "Cuchillo",
    "armed_person": "Persona armada",
    "man_with_gun": "Persona con arma",
    "man_with_knife": "Persona con cuchillo",
    "police": "Policía",
    "prisoner": "Prisionero",
    "assaulting": "Agresión",
    "assault": "Asalto",
    "fighting": "Pelea",
    "fight": "Pelea",
    "kidnapping": "Secuestro",
    "terrorist_with_time_bomb": "Terrorista con bomba",
    "terrorism": "Terrorismo",
    "theaf_robbery": "Robo",
    "robbery": "Robo",
    "car": "Vehículo",
    "vehicle": "Vehículo",
    "chair": "Silla",
    "object": "Objeto",
}

ALERT_LABELS: dict[str, str] = {
    "ARMA_DETECTADA": "Arma detectada",
    "PERSONA_ARMADA": "Persona armada",
    "AGLOMERACION_DE_PERSONAS": "Aglomeración de personas",
    "ALTERCADO_POTENCIAL": "Altercado potencial",
    "AUTORIDAD_DETECTADA": "Autoridad detectada",
    "PRESO_DETECTADO": "Prisionero detectado",
    "ASALTO": "Asalto",
    "PELEA": "Pelea",
    "SECUESTRO": "Secuestro",
    "TERRORISMO": "Terrorismo",
    "ROBO": "Robo",
}

CURATED_MODELS: dict[str, dict[str, str]] = {
    "best.pt": {
        "display_name": "Detección general",
        "summary": (
            "Detecta personas y distintos tipos de armas en imágenes y video. "
            "Es la opción más equilibrada para supervisión general."
        ),
        "recommended_for": (
            "Supervisión general de imágenes, video y transmisiones en tiempo "
            "real cuando buscas una visión amplia sin analizar conductas."
        ),
    },
    "gun.pt": {
        "display_name": "Detección de armas y personas",
        "summary": (
            "Detecta armas de fuego y personas. Genera alertas por arma, "
            "aglomeración de personas y acercamiento sospechoso."
        ),
        "recommended_for": (
            "Vigilancia de espacios donde interesa relacionar la presencia de "
            "personas con armas de fuego."
        ),
    },
    "gun_detector.pt": {
        "display_name": "Detección de armas",
        "summary": (
            "Detecta armas de fuego y armas blancas. No identifica personas, "
            "por lo que se centra únicamente en la presencia de armas."
        ),
        "recommended_for": (
            "Revisión rápida de armas en imágenes o video cuando no necesitas "
            "distinguir personas, roles ni conductas."
        ),
    },
    "suspicious.pt": {
        "display_name": "Conductas y roles sospechosos",
        "summary": (
            "Detecta personas, autoridad, prisioneros, personas armadas y "
            "conductas como asalto, pelea, secuestro, terrorismo o robo."
        ),
        "recommended_for": (
            "Análisis de conductas y contexto en grabaciones o transmisiones "
            "donde necesitas alertas más específicas que la detección de armas."
        ),
    },
}


def _humanize_class_name(name: Any) -> str:
    text = str(name or "").strip()
    if not text:
        return "Clase sin nombre"
    normalized = re.sub(r"[_\-]+", " ", text)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    return normalized[:1].upper() + normalized[1:].lower() if normalized else text


def _class_label(name: Any) -> str:
    raw = str(name or "").strip()
    key = re.sub(r"[^a-z0-9]+", "_", raw.lower()).strip("_")
    return CLASS_LABELS.get(key) or _humanize_class_name(raw)


def _group_label(group_id: str) -> str:
    if group_id in GROUP_LABELS:
        return GROUP_LABELS[group_id]
    if group_id.startswith("behavior_"):
        return _humanize_class_name(group_id.removeprefix("behavior_"))
    return _humanize_class_name(group_id)


def _unique(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if value and value not in seen:
            seen.add(value)
            result.append(value)
    return result


def _resolve_config(
    model_name: str,
    classes: list[str],
    config: dict[str, Any] | None,
) -> dict[str, Any]:
    if config is not None:
        return config
    model_names = {index: name for index, name in enumerate(classes)}
    return resolve_model_config(model_name, model_names)


def _build_groups(
    classes: list[str],
    config: dict[str, Any],
) -> list[dict[str, Any]]:
    class_groups = config.get("class_groups") or {}
    groups: list[dict[str, Any]] = []
    assigned_indices: set[int] = set()

    for group_id, raw_indices in class_groups.items():
        if not isinstance(raw_indices, (list, tuple, set)):
            continue
        indices: list[int] = []
        for raw_index in raw_indices:
            try:
                index = int(raw_index)
            except (TypeError, ValueError):
                continue
            if 0 <= index < len(classes):
                indices.append(index)
        if not indices:
            continue
        indices = sorted(set(indices))
        assigned_indices.update(indices)
        native_classes = [classes[index] for index in indices]
        groups.append(
            {
                "id": str(group_id),
                "label": _group_label(str(group_id)),
                "classes": _unique(_class_label(name) for name in native_classes),
                "native_classes": native_classes,
            }
        )

    unassigned = [
        classes[index]
        for index in range(len(classes))
        if index not in assigned_indices
    ]
    if unassigned:
        groups.append(
            {
                "id": "other",
                "label": GROUP_LABELS["other"],
                "classes": _unique(_class_label(name) for name in unassigned),
                "native_classes": unassigned,
            }
        )
    return groups


def _build_anomalies(config: dict[str, Any]) -> list[dict[str, str]]:
    anomaly_map = config.get("anomaly_map") or {}
    anomalies: list[dict[str, str]] = []
    seen: set[str] = set()
    for key, value in anomaly_map.items():
        if not isinstance(value, dict):
            continue
        alert_type = str(value.get("type") or "").strip()
        if not alert_type or alert_type in seen:
            continue
        seen.add(alert_type)
        anomalies.append(
            {
                "key": str(key),
                "type": alert_type,
                "label": ALERT_LABELS.get(alert_type, _humanize_class_name(alert_type)),
                "risk": str(value.get("risk") or "medio").lower(),
            }
        )
    return anomalies


def _fallback_display_name(model_name: str) -> str:
    stem = re.sub(r"\.(pt|onnx|xml|bin)$", "", str(model_name or ""), flags=re.I)
    stem = re.sub(r"[_\-]+", " ", stem).strip()
    if not stem:
        return "Modelo personalizado"
    return f"Modelo {stem[:1].upper() + stem[1:]}"


def _fallback_summary(groups: list[dict[str, Any]], anomalies: list[dict[str, str]]) -> str:
    if not groups and not anomalies:
        return (
            "No hay información de clases disponible para este modelo. "
            "Puedes usarlo igualmente, pero revisa su configuración antes de "
            "interpretar los resultados."
        )
    group_labels = [group["label"].lower() for group in groups]
    summary = "Detecta " + ", ".join(group_labels) + "."
    if anomalies:
        alert_labels = [alert["label"].lower() for alert in anomalies]
        summary += " Puede generar alertas de " + ", ".join(alert_labels) + "."
    return summary


def _fallback_recommendation(groups: list[dict[str, Any]]) -> str:
    if not groups:
        return (
            "Verifica las clases del modelo y prueba un análisis antes de "
            "usarlo en un flujo de vigilancia."
        )
    return (
        "Revisa las clases y alertas de esta ficha para confirmar que se "
        "ajustan al tipo de vigilancia que necesitas."
    )


def build_model_info(
    model_name: str,
    classes: Iterable[Any] | None = None,
    *,
    config: dict[str, Any] | None = None,
    state: str = "ready",
) -> dict[str, Any]:
    """Devuelve la ficha en español de un modelo.

    Args:
        model_name: Nombre lógico del modelo (por ejemplo ``best.pt``).
        classes: Clases nativas en el orden del ``metadata.yaml``.
        config: Configuración resuelta; si se omite se calcula con
            ``resolve_model_config`` a partir de las clases.
        state: Estado del registro (``ready``, ``stale``, etc.).
    """
    name = str(model_name or "").strip()
    native_classes = [str(item) for item in (classes or []) if str(item).strip()]
    resolved_config = _resolve_config(name, native_classes, config)

    groups = _build_groups(native_classes, resolved_config)
    anomalies = _build_anomalies(resolved_config)
    curated = CURATED_MODELS.get(name)

    if curated:
        display_name = curated["display_name"]
        summary = curated["summary"]
        recommended_for = curated["recommended_for"]
    else:
        display_name = _fallback_display_name(name)
        summary = _fallback_summary(groups, anomalies)
        recommended_for = _fallback_recommendation(groups)

    if state in {"pending", "invalid"} and not native_classes:
        display_name = curated["display_name"] if curated else display_name
        summary = (
            "El modelo todavía no tiene una exportación OpenVINO utilizable. "
            "La ficha estará disponible cuando termine la exportación."
            if state == "pending"
            else "La exportación OpenVINO del modelo no es válida. Revisa el "
            "error del registro antes de usarlo."
        )
        recommended_for = (
            "Espera a que finalice la exportación." if state == "pending"
            else "Corrige la exportación y vuelve a exportar el modelo."
        )

    return {
        "model": name,
        "display_name": display_name,
        "summary": summary,
        "recommended_for": recommended_for,
        "groups": groups,
        "anomalies": anomalies,
        "native_classes": native_classes,
        "state": state,
    }


def enrich_catalog_with_model_info(catalog: dict[str, Any]) -> dict[str, Any]:
    """Añade ``details[nombre].info`` de forma aditiva al catálogo de ``/models``."""
    details = catalog.get("details")
    if not isinstance(details, dict):
        return catalog

    for name, entry in details.items():
        if not isinstance(entry, dict):
            continue
        classes = entry.get("classes") or []
        state = str(entry.get("state") or "ready")
        entry["info"] = build_model_info(
            str(name),
            classes,
            state=state,
        )
    return catalog
