import json
import os
import time

from src.detection import class_mapper
from src.detection.model_registry import (
    build_catalog,
    discover_models,
    read_class_names,
    reset_model_registry_cache,
    source_fingerprint,
    write_source_marker,
)


def _write_source(path, content=b"fake-pt"):
    path.write_bytes(content)
    return path


def test_discover_valid_and_pending_models(tmp_path, make_openvino_export, monkeypatch):
    monkeypatch.setenv("AVAILABLE_MODELS", "")
    make_openvino_export(
        tmp_path, "best", names={0: "weapon", 1: "person"}
    )
    only_source = _write_source(tmp_path / "nuevo.pt")

    catalog = build_catalog(tmp_path, env_default="best.pt")

    assert catalog["models"] == ["best.pt"]
    assert catalog["details"]["best.pt"]["state"] == "ready"
    assert catalog["details"]["best.pt"]["classes"] == ["weapon", "person"]
    assert catalog["pending"] == ["nuevo.pt"]
    assert catalog["invalid"] == []
    assert catalog["details"]["nuevo.pt"]["state"] == "pending"
    assert only_source.exists()


def test_invalid_export_is_reported_as_invalid_or_pending(
    tmp_path, make_openvino_export
):
    bad_dir = tmp_path / "roto_openvino_model"
    bad_dir.mkdir()
    (bad_dir / "roto.xml").write_text("<net/>", encoding="utf-8")

    entries = discover_models(tmp_path)
    assert entries["roto.pt"].state == "invalid"
    assert "pesos" in entries["roto.pt"].error

    _write_source(tmp_path / "roto.pt")
    entries = discover_models(tmp_path)
    assert entries["roto.pt"].state == "pending"
    assert "inválida" in entries["roto.pt"].error

    make_openvino_export(tmp_path, "clasificador", task="classify")
    entries = discover_models(tmp_path)
    assert entries["clasificador.pt"].state == "invalid"
    assert "no soportada" in entries["clasificador.pt"].error


def test_source_newer_than_export_marks_stale_and_marker_controls_changes(
    tmp_path, make_openvino_export
):
    source = _write_source(tmp_path / "demo.pt")
    export = make_openvino_export(tmp_path, "demo")

    old = time.time() - 1000
    os.utime(source, (old, old))
    future = time.time() + 1000
    for item in export.iterdir():
        os.utime(item, (future, future))

    entries = discover_models(tmp_path)
    assert entries["demo.pt"].state == "ready"

    os.utime(source, (future + 100, future + 100))
    entries = discover_models(tmp_path)
    assert entries["demo.pt"].state == "stale"

    marker = source_fingerprint(source)
    write_source_marker(tmp_path, "demo", marker)
    assert discover_models(tmp_path)["demo.pt"].state == "ready"

    source.write_bytes(b"different-weights")
    entries = discover_models(tmp_path)
    assert entries["demo.pt"].state == "stale"


def test_dynamic_registry_sees_new_models_without_restart(
    tmp_path, make_openvino_export
):
    from src.detection.model_registry import DynamicModelRegistry

    registry = DynamicModelRegistry(tmp_path)
    assert registry.snapshot().usable_names() == []

    make_openvino_export(tmp_path, "primero")
    assert registry.snapshot().usable_names() == ["primero.pt"]

    make_openvino_export(tmp_path, "segundo")
    assert registry.snapshot().usable_names() == ["primero.pt", "segundo.pt"]

    # Cambiar metadata también invalida la caché.
    second_dir = tmp_path / "segundo_openvino_model"
    (second_dir / "metadata.yaml").write_text(
        "task: detect\nstride: 32\nimgsz:\n  - 640\n  - 640\n"
        "names:\n  0: person\n  1: rifle\n",
        encoding="utf-8",
    )
    snapshot = registry.snapshot()
    assert snapshot.entries["segundo.pt"].classes == {0: "person", 1: "rifle"}


def test_catalog_respects_env_allowlist_when_auto_discovery_is_disabled(
    tmp_path, make_openvino_export, monkeypatch
):
    make_openvino_export(tmp_path, "best")
    make_openvino_export(tmp_path, "custom")
    monkeypatch.setenv("AVAILABLE_MODELS", "best.pt,listado_inexistente.pt")

    auto = build_catalog(tmp_path, env_default="best.pt")
    assert auto["models"] == ["best.pt", "custom.pt"]
    assert auto["default"] == "best.pt"

    restricted = build_catalog(
        tmp_path, env_default="best.pt", auto_discovery=False
    )
    assert restricted["models"] == ["best.pt"]

    monkeypatch.setenv("AVAILABLE_MODELS", "listado_inexistente.pt")
    empty_restricted = build_catalog(
        tmp_path, env_default="inexistente.pt", auto_discovery=False
    )
    assert empty_restricted["models"] == []


def test_catalog_default_falls_back_to_available_model(
    tmp_path, make_openvino_export, monkeypatch
):
    make_openvino_export(tmp_path, "zeta")
    monkeypatch.setenv("AVAILABLE_MODELS", "")

    catalog = build_catalog(tmp_path, env_default="no-existe.pt")
    assert catalog["models"] == ["zeta.pt"]
    assert catalog["default"] == "zeta.pt"


def test_get_registry_returns_same_instance_per_path(tmp_path):
    from src.detection.model_registry import get_model_registry

    reset_model_registry_cache()
    assert get_model_registry(tmp_path) is get_model_registry(tmp_path)


def test_read_class_names_from_metadata(tmp_path, make_openvino_export):
    make_openvino_export(
        tmp_path, "demo", names={1: "person", 0: "weapon"}
    )
    assert read_class_names("demo.pt", tmp_path) == ["weapon", "person"]
    assert read_class_names("no_existe.pt", tmp_path) == []


def test_auto_config_matches_manual_suspicious_config():
    from pathlib import Path

    names = {
        0: "Assaulting",
        1: "Fighting",
        2: "Kidnapping",
        3: "Man_With_Gun",
        4: "Man_with_Knife",
        5: "People",
        6: "Police",
        7: "Prisoner",
        8: "Terrorist_With_Time_Bomb",
        9: "Theaf_Robbery",
    }
    auto = class_mapper.build_auto_model_config(names)

    config_path = Path(__file__).resolve().parent.parent / "models" / "model_config.json"
    with open(config_path, encoding="utf-8") as handle:
        explicit = json.load(handle)["suspicious.pt"]

    assert auto["class_groups"] == explicit["class_groups"]
    assert auto["anomaly_map"] == explicit["anomaly_map"]


def test_auto_classification_maps_behavior_and_weapon_classes():
    names = {
        0: "Assaulting",
        1: "Fighting",
        2: "Kidnapping",
        3: "Man_With_Gun",
        4: "People",
        5: "Terrorist_With_Time_Bomb",
        6: "Theaf_Robbery",
        7: "Knife",
        8: "Unknown_Object",
    }

    result = class_mapper.classify_classes(names, model_name="desconocido.pt")

    assert result["weapon_ids"] == {3, 7}
    assert result["person_ids"] == {3, 4}
    assert result["armed_person_ids"] == {3}
    assert result["behavior_categories"]["behavior_assault"] == {0}
    assert result["behavior_categories"]["behavior_fight"] == {1}
    assert result["behavior_categories"]["behavior_kidnap"] == {2}
    assert result["behavior_categories"]["behavior_terror"] == {5}
    assert result["behavior_categories"]["behavior_robbery"] == {6}
    assert result["anomaly_map"]["weapon"]["type"] == "ARMA_DETECTADA"
    assert 8 not in result["categories"]


def test_manual_config_has_priority_and_reloads_on_change(
    tmp_path, monkeypatch
):
    config_path = tmp_path / "model_config.json"
    config_path.write_text(
        json.dumps(
            {
                "custom.pt": {
                    "class_groups": {"person": [0]},
                    "anomaly_map": {"crowd": {"type": "CUSTOM", "risk": "alto"}},
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(class_mapper, "_get_config_path", lambda: str(config_path))
    class_mapper.clear_config_cache()

    cfg = class_mapper.resolve_model_config("custom.pt", {0: "Anything"})
    assert cfg["class_groups"] == {"person": [0]}
    assert cfg["anomaly_map"]["crowd"]["type"] == "CUSTOM"

    config_path.write_text(json.dumps({}), encoding="utf-8")
    stat = config_path.stat()
    os.utime(
        config_path,
        ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000),
    )
    cfg = class_mapper.resolve_model_config("custom.pt", {0: "person"})
    assert "person" in cfg["class_groups"]
    assert cfg["anomaly_map"]["crowd"]["type"] == "AGLOMERACION_DE_PERSONAS"
