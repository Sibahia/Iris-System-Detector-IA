from collections import OrderedDict
from unittest.mock import MagicMock, patch

import pytest

from src.detection import image_detector, yolo_detector
from src.detection.live_stream import LiveStreamDetector


@pytest.fixture(autouse=True)
def _clear_detector_caches():
    image_detector._image_detector_cache.clear()
    yolo_detector._detector_cache.clear()
    yield
    image_detector._image_detector_cache.clear()
    yolo_detector._detector_cache.clear()


def test_image_detector_cache_reuses_and_reloads_when_export_changes(
    tmp_path, make_openvino_export, monkeypatch
):
    calls = []

    class FakeDetector:
        def __init__(self, **kwargs):
            calls.append(kwargs)

    monkeypatch.setattr(image_detector, "YOLOImageDetector", FakeDetector)
    monkeypatch.setattr(
        image_detector, "_image_detector_cache", OrderedDict()
    )
    make_openvino_export(tmp_path, "demo")
    model_path = str(tmp_path / "demo.pt")

    first = image_detector.get_image_detector(model_path, default_confidence=0.5)
    second = image_detector.get_image_detector(model_path, default_confidence=0.8)

    assert first is second
    assert len(calls) == 1

    xml_path = tmp_path / "demo_openvino_model" / "demo.xml"
    xml_path.write_text("<net version='2'/>", encoding="utf-8")

    third = image_detector.get_image_detector(model_path)
    assert third is not first
    assert len(calls) == 2


def test_video_detector_cache_reloads_when_export_changes(
    tmp_path, make_openvino_export, monkeypatch
):
    calls = []

    class FakeDetector:
        def __init__(self, **kwargs):
            calls.append(kwargs)

    monkeypatch.setattr(yolo_detector, "YOLOAnomalyDetector", FakeDetector)
    monkeypatch.setattr(yolo_detector, "_detector_cache", OrderedDict())
    make_openvino_export(tmp_path, "demo")
    model_path = str(tmp_path / "demo.pt")

    first = yolo_detector.get_yolo_detector(model_path=model_path)
    second = yolo_detector.get_yolo_detector(model_path=model_path)
    assert first is second
    assert len(calls) == 1

    (tmp_path / "demo_openvino_model" / "demo.bin").write_text(
        "new-weights", encoding="utf-8"
    )
    third = yolo_detector.get_yolo_detector(model_path=model_path)
    assert third is not first
    assert len(calls) == 2


@patch("src.detection.live_stream.cv2")
def test_live_stream_start_passes_configured_device(mock_cv2):
    mock_cv2.VideoCapture.return_value.isOpened.return_value = True
    mock_detector_module = MagicMock()
    mock_detector_module.get_yolo_detector.return_value = MagicMock()

    with patch.dict(
        "sys.modules",
        {
            "detection": MagicMock(),
            "detection.yolo_detector": mock_detector_module,
        },
    ):
        detector = LiveStreamDetector(source=0, device="auto")
        assert detector.start() is True

    assert mock_detector_module.get_yolo_detector.call_args.kwargs["device"] == "auto"
