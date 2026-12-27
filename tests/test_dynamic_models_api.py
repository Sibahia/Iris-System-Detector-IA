import io
from collections import namedtuple
from unittest.mock import MagicMock, patch

from PIL import Image

import app as app_module


def _png_bytes():
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), color="red").save(buffer, format="PNG")
    return buffer.getvalue()


def test_models_endpoint_discovers_new_models_without_restart(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best", names={0: "weapon", 1: "person"})

    first = client.get("/models").json()
    assert first["models"] == ["best.pt"]
    assert first["default"] == "best.pt"
    assert first["details"]["best.pt"]["state"] == "ready"

    make_openvino_export(
        tmp_path, "nuevo", names={0: "person", 1: "gun"}
    )
    second = client.get("/models").json()

    assert second["models"] == ["best.pt", "nuevo.pt"]
    assert "nuevo.pt" in second["details"]
    assert second["details"]["nuevo.pt"]["classes"] == ["person", "gun"]


def test_models_endpoint_includes_model_info_for_curated_and_dynamic_models(
    client, tmp_path, make_openvino_export, monkeypatch
):
    import json

    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best", names={0: "weapon", 1: "person"})
    make_openvino_export(
        tmp_path,
        "nuevo",
        names={0: "person", 1: "gun", 2: "chair"},
    )

    payload = client.get("/models").json()

    assert payload["models"] == ["best.pt", "nuevo.pt"]
    best = payload["details"]["best.pt"]
    nuevo = payload["details"]["nuevo.pt"]

    # Las claves existentes se conservan intactas.
    assert best["state"] == "ready"
    assert best["classes"] == ["weapon", "person"]
    assert best["error"] is None

    assert best["info"]["display_name"] == "Detección general"
    assert best["info"]["model"] == "best.pt"
    assert any(group["label"] == "Armas" for group in best["info"]["groups"])

    assert nuevo["info"]["display_name"]
    assert nuevo["info"]["model"] == "nuevo.pt"
    assert any(group["label"] == "Personas" for group in nuevo["info"]["groups"])
    assert any(group["label"] == "Otros" for group in nuevo["info"]["groups"])

    serialized = json.dumps(payload, ensure_ascii=False)
    assert str(tmp_path) not in serialized
    assert "/content/" not in serialized


def test_models_endpoint_info_does_not_break_pending_or_invalid_entries(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best")
    (tmp_path / "demo.pt").write_bytes(b"pt pendiente")
    broken = tmp_path / "roto_openvino_model"
    broken.mkdir()
    (broken / "roto.xml").write_text("<net/>", encoding="utf-8")

    payload = client.get("/models").json()

    assert payload["details"]["best.pt"]["info"]["groups"]
    assert "info" in payload["details"]["demo.pt"]
    assert "info" in payload["details"]["roto.pt"]
    assert payload["details"]["demo.pt"]["info"]["native_classes"] == []
    assert payload["details"]["roto.pt"]["info"]["native_classes"] == []


def test_models_endpoint_reports_pending_and_invalid(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best")
    (tmp_path / "demo.pt").write_bytes(b"pt pendiente")
    broken = tmp_path / "roto_openvino_model"
    broken.mkdir()
    (broken / "roto.xml").write_text("<net/>", encoding="utf-8")

    payload = client.get("/models").json()

    assert payload["models"] == ["best.pt"]
    assert payload["pending"] == ["demo.pt"]
    assert len(payload["invalid"]) == 1
    assert payload["invalid"][0]["name"] == "roto.pt"
    assert "pesos" in payload["invalid"][0]["error"]


def test_pending_model_is_rejected_with_clear_message(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best")
    (tmp_path / "demo.pt").write_bytes(b"pt pendiente")

    response = client.post(
        "/analyze-image",
        params={"model_name": "demo.pt"},
        files={"file": ("foto.png", _png_bytes(), "image/png")},
    )

    assert response.status_code == 409
    assert "pendiente de exportación a OpenVINO" in response.json()["detail"]


def test_newly_exported_model_is_accepted_without_restart(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best")
    assert client.get("/models").json()["models"] == ["best.pt"]

    make_openvino_export(tmp_path, "demo")
    assert client.get("/models").json()["models"] == ["best.pt", "demo.pt"]

    mock_detector = MagicMock()
    mock_detector.model_class_names = {0: "person", 1: "weapon"}
    mock_detector.process_image.return_value = {
        "input_path": "tmp.png",
        "original_filename": "foto.png",
        "output_path": "out.png",
        "model_used": "demo.pt",
        "used_confidence": 0.5,
        "is_anomaly": False,
        "risk_level": "normal",
        "persons_count": 0,
        "weapons_count": 0,
        "objects_count": 0,
        "class_counts": {},
        "anomaly_types": [],
        "detected_classes": [],
        "processing_time_ms": 1,
    }

    with (
        patch("app.save_image_analysis", return_value=7),
        patch(
            "detection.image_detector.get_image_detector",
            return_value=mock_detector,
        ) as mock_get_detector,
    ):
        response = client.post(
            "/analyze-image",
            params={"model_name": "demo.pt"},
            files={"file": ("foto.png", _png_bytes(), "image/png")},
        )

    assert response.status_code == 202
    assert mock_get_detector.call_args.kwargs["model_path"].endswith("demo.pt")
    task = client.get(f"/tasks/{response.json()['task_id']}").json()
    assert task["status"] == "completed"
    assert task["result"]["model_used"] == "demo.pt"


def test_unknown_model_keeps_400_message(
    client, tmp_path, make_openvino_export, monkeypatch
):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    make_openvino_export(tmp_path, "best")

    response = client.post(
        "/analyze-image",
        params={"model_name": "inexistente.pt"},
        files={"file": ("foto.png", _png_bytes(), "image/png")},
    )

    assert response.status_code == 400
    assert "no está registrado" in response.json()["detail"]


def test_health_reports_models_pending_and_ready(
    client, tmp_path, make_openvino_export, monkeypatch
):
    disk_usage = namedtuple("disk_usage", "total used free")
    monkeypatch.setattr(
        "shutil.disk_usage",
        lambda _path: disk_usage(100 * 1024 ** 3, 1, 99 * 1024 ** 3),
    )
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))

    empty = client.get("/health")
    assert empty.status_code == 503
    assert "missing" in empty.json()["checks"]["models"]

    make_openvino_export(tmp_path, "best")
    (tmp_path / "nuevo.pt").write_bytes(b"pt pendiente")

    healthy = client.get("/health")
    assert healthy.status_code == 200
    checks = healthy.json()["checks"]
    assert checks["models"] == "ok"
    assert checks["models_pending"] == ["nuevo.pt"]
