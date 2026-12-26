import json

from src.detection.class_mapper import resolve_model_config
from src.detection.model_info import build_model_info


BEST_CLASSES = [
    "weapon",
    "person",
    "rifle",
    "pistol",
    "gun",
    "knife",
    "guns",
    "Knife",
]

SUSPICIOUS_CLASSES = [
    "Assaulting",
    "Fighting",
    "Kidnapping",
    "Man_With_Gun",
    "Man_with_Knife",
    "People",
    "Police",
    "Prisoner",
    "Terrorist_With_Time_Bomb",
    "Theaf_Robbery",
]


def _config_for(name, classes):
    return resolve_model_config(name, {index: value for index, value in enumerate(classes)})


def test_build_model_info_returns_curated_spanish_info_for_best():
    info = build_model_info(
        "best.pt",
        BEST_CLASSES,
        config=_config_for("best.pt", BEST_CLASSES),
    )

    assert info["display_name"] == "Detección general"
    assert "personas" in info["summary"].lower()
    assert info["recommended_for"]
    assert info["native_classes"] == BEST_CLASSES

    groups = {group["id"]: group for group in info["groups"]}
    assert groups["person"]["label"] == "Personas"
    assert groups["person"]["classes"] == ["Persona"]
    assert groups["weapon"]["label"] == "Armas"
    assert "Rifle" in groups["weapon"]["classes"]
    assert "Cuchillo" in groups["weapon"]["classes"]
    assert len(groups["weapon"]["classes"]) == len(set(groups["weapon"]["classes"]))

    alerts = {alert["type"]: alert for alert in info["anomalies"]}
    assert alerts["ARMA_DETECTADA"]["label"] == "Arma detectada"
    assert alerts["ARMA_DETECTADA"]["risk"] == "alto"
    assert alerts["AGLOMERACION_DE_PERSONAS"]["risk"] == "medio"
    assert alerts["ALTERCADO_POTENCIAL"]["risk"] == "alto"

    serialized = json.dumps(info, ensure_ascii=False)
    assert "/content/" not in serialized
    assert "dataset" not in serialized.lower()


def test_build_model_info_includes_behavior_and_role_alerts_for_suspicious():
    info = build_model_info(
        "suspicious.pt",
        SUSPICIOUS_CLASSES,
        config=_config_for("suspicious.pt", SUSPICIOUS_CLASSES),
    )

    groups = {group["id"]: group for group in info["groups"]}
    assert groups["police"]["label"] == "Policía"
    assert groups["armed_person"]["label"] == "Personas armadas"
    assert groups["behavior_assault"]["label"] == "Asalto"
    assert groups["behavior_kidnap"]["classes"] == ["Secuestro"]
    assert groups["person"]["classes"] == ["Personas"]
    assert groups["prisoner"]["classes"] == ["Prisionero"]

    alerts = {alert["type"]: alert for alert in info["anomalies"]}
    for expected in (
        "PERSONA_ARMADA",
        "AUTORIDAD_DETECTADA",
        "PRESO_DETECTADO",
        "ASALTO",
        "PELEA",
        "SECUESTRO",
        "TERRORISMO",
        "ROBO",
    ):
        assert expected in alerts
        assert alerts[expected]["label"]
        assert alerts[expected]["risk"] in {"bajo", "medio", "alto"}


def test_build_model_info_generates_fallback_for_new_model():
    classes = ["person", "gun", "chair"]
    info = build_model_info("nuevo.pt", classes)

    assert info["display_name"]
    assert info["summary"]
    assert info["recommended_for"]
    assert info["native_classes"] == classes

    groups = {group["id"]: group for group in info["groups"]}
    assert "person" in groups
    assert "weapon" in groups
    assert "other" in groups
    assert groups["other"]["classes"] == ["Silla"]
    assert groups["other"]["native_classes"] == ["chair"]

    alert_types = {alert["type"] for alert in info["anomalies"]}
    assert "ARMA_DETECTADA" in alert_types


def test_build_model_info_handles_missing_classes_and_config_without_error():
    info = build_model_info("sin-datos.pt", [], config={})

    assert info["display_name"]
    assert info["summary"]
    assert info["recommended_for"]
    assert info["groups"] == []
    assert info["anomalies"] == []
    assert info["native_classes"] == []


def test_build_model_info_accepts_state_and_reports_technical_status():
    info = build_model_info(
        "gun_detector.pt",
        ["Gun", "Knife"],
        config=_config_for("gun_detector.pt", ["Gun", "Knife"]),
        state="ready",
    )

    assert info["state"] == "ready"
    assert info["model"] == "gun_detector.pt"
    assert info["display_name"] == "Detección de armas"
    assert [alert["type"] for alert in info["anomalies"]] == ["ARMA_DETECTADA"]
