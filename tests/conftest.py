import os
import shutil
import tempfile

import pytest

# Redirect the database to a session-scoped temporary file BEFORE any test
# imports app / src.storage.database, so the real anomaly_history.db is never
# touched by the test suite (database.py calls init_database() on import).
_SESSION_TMP = tempfile.mkdtemp(prefix="iris-tests-")
os.environ["IRIS_DB_PATH"] = os.path.join(_SESSION_TMP, "test_anomaly_history.db")
# Evita cargar/compilar modelos reales en la suite unitaria; los tests de
# precarga lo habilitan explícitamente con monkeypatch.
os.environ.setdefault("IRIS_PRELOAD_MODEL", "0")


def pytest_sessionfinish(session, exitstatus):
    shutil.rmtree(_SESSION_TMP, ignore_errors=True)


@pytest.fixture
def client():
    """FastAPI TestClient with lifespan enabled (isolated DB via env var)."""
    from fastapi.testclient import TestClient

    from app import app

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def test_db(monkeypatch):
    """Crea una base de datos temporal y redirige dinámicamente el módulo de producción"""
    with tempfile.NamedTemporaryFile(delete=False, suffix='.db') as f:
        temp_db_path = f.name
    import src.storage.database as db_module
    monkeypatch.setattr(db_module, "DB_PATH", temp_db_path)
    db_module.init_database()

    yield temp_db_path
    if os.path.exists(temp_db_path):
        try:
            os.unlink(temp_db_path)
        except OSError:
            pass


@pytest.fixture
def make_openvino_export():
    """Crea una exportación OpenVINO mínima válida para tests de registro."""

    def _make(models_dir, stem, names=None, task="detect"):
        from pathlib import Path

        names = names or {0: "person", 1: "weapon"}
        export_dir = Path(models_dir) / f"{stem}_openvino_model"
        export_dir.mkdir(parents=True, exist_ok=True)
        (export_dir / f"{stem}.xml").write_text("<net/>", encoding="utf-8")
        (export_dir / f"{stem}.bin").write_text("weights", encoding="utf-8")
        lines = [
            f"task: {task}",
            "stride: 32",
            "imgsz:",
            "  - 640",
            "  - 640",
            "names:",
        ]
        for class_id, name in names.items():
            lines.append(f"  {class_id}: {name}")
        (export_dir / "metadata.yaml").write_text(
            "\n".join(lines) + "\n", encoding="utf-8"
        )
        return export_dir

    return _make


@pytest.fixture
def test_video(tmp_path):
    """Create test video file in an isolated temporary directory"""
    import cv2
    import numpy as np

    video_path = str(tmp_path / "test_video.mp4")
    fourcc = cv2.VideoWriter_fourcc(*'mp4v')
    video = cv2.VideoWriter(video_path, fourcc, 30.0, (640, 480))

    for i in range(30):
        frame = np.random.randint(0, 255, (480, 640, 3), dtype=np.uint8)
        video.write(frame)

    video.release()
    yield video_path
