import shutil
from pathlib import Path

import numpy as np
import pytest

from src.detection.model_export import sync_models
from src.detection.model_registry import build_catalog, validate_export_dir
from src.detection.openvino_engine import OpenVINOYOLO

pytestmark = pytest.mark.integration

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
CHECKED_IN_MODELS = ["best", "gun", "gun_detector", "suspicious"]


@pytest.mark.parametrize("model_name", CHECKED_IN_MODELS)
def test_checked_in_openvino_model_loads_and_runs(model_name):
    model_dir = MODELS_DIR / f"{model_name}_openvino_model"

    engine = OpenVINOYOLO(model_dir, device="cpu", auto_export=False)
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    detections = engine.predict(frame, conf=0.99)

    assert engine.names
    assert isinstance(detections, list)


def test_new_pt_is_exported_and_detected_automatically(tmp_path):
    pytest.importorskip("ultralytics")
    source = MODELS_DIR / "best.pt"
    if not source.exists():
        pytest.skip("No existe models/best.pt para la prueba de exportación")

    models_dir = tmp_path / "models"
    models_dir.mkdir()
    shutil.copy2(source, models_dir / "nuevo.pt")

    outcomes = sync_models(models_dir, use_lock=False)

    assert [(item.model, item.status) for item in outcomes] == [
        ("nuevo.pt", "exported")
    ]
    target = models_dir / "nuevo_openvino_model"
    assert target.is_dir()
    assert validate_export_dir(target).valid

    catalog = build_catalog(
        models_dir, env_default="nuevo.pt", auto_discovery=True
    )
    assert "nuevo.pt" in catalog["models"]
    assert catalog["default"] == "nuevo.pt"

    engine = OpenVINOYOLO(models_dir / "nuevo.pt", device="cpu", auto_export=False)
    detections = engine.predict(
        np.zeros((480, 640, 3), dtype=np.uint8), conf=0.99
    )
    assert isinstance(detections, list)
