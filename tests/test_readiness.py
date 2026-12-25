"""TASK-004: readiness, preload y ausencia de exportación en runtime."""

from dataclasses import replace
from unittest.mock import MagicMock

import pytest

import app as app_module


def test_preload_default_model_uses_openvino_detector(tmp_path, monkeypatch, make_openvino_export):
    import app as app_module  # noqa: F401 - asegura src/ en sys.path
    from detection import yolo_detector

    make_openvino_export(tmp_path, "best", names={0: "person"})
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    fake_detector = MagicMock()
    calls = {}

    def fake_get_yolo_detector(**kwargs):
        calls.update(kwargs)
        return fake_detector

    monkeypatch.setattr(yolo_detector, "get_yolo_detector", fake_get_yolo_detector)

    result = app_module._preload_default_model()

    assert result == {"state": "ok", "model": "best.pt"}
    assert calls["model_path"].endswith("best.pt")
    assert fake_detector.model.predict.called


def test_preload_does_not_export_missing_model(tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, "MODELS_DIR", str(tmp_path))
    (tmp_path / "nuevo.pt").write_bytes(b"pt sin exportar")

    result = app_module._preload_default_model()

    assert result["state"] == "unavailable"
    assert not (tmp_path / "nuevo_openvino_model").exists()


def test_openvino_engine_never_autoexports_by_default(tmp_path):
    from src.detection.openvino_engine import OpenVINOYOLO

    pt = tmp_path / "demo.pt"
    pt.write_bytes(b"pt")
    with pytest.raises(FileNotFoundError):
        OpenVINOYOLO(pt, device="cpu")
    assert not (tmp_path / "demo_openvino_model").exists()


def test_health_reports_ready_pid_api_min(client):
    response = client.get("/health")
    payload = response.json()
    assert payload["ready"] is True
    assert isinstance(payload["pid"], int)
    assert payload["api_min"] == app_module.API_MIN
    assert response.status_code in (200, 503)


def test_lifespan_preload_sets_health_status(client, monkeypatch):
    real_settings = app_module.get_settings()

    def fake_ensure():
        return replace(real_settings, preload_model=True)

    monkeypatch.setattr(app_module, "ensure_runtime_dirs", fake_ensure)
    monkeypatch.setattr(
        app_module, "_preload_default_model", lambda: {"state": "ok", "model": "best.pt"}
    )
    with client:
        payload = client.get("/health").json()
    assert payload["checks"]["preload"] == "ok"


def test_health_not_ready_when_database_fails(client, monkeypatch):
    import sys

    database = sys.modules["storage.database"]

    def broken_connection():
        raise RuntimeError("db caída")

    monkeypatch.setattr(database, "get_connection", broken_connection)
    response = client.get("/health")
    payload = response.json()
    assert response.status_code == 503
    assert payload["ready"] is False
    assert payload["checks"]["database"] == "error"
