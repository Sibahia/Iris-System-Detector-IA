import numpy as np
import pytest

from src.detection.model_utils import is_model_available
from src.detection.openvino_engine import (
    IoUTracker,
    letterbox_preprocess,
    load_model_metadata,
    postprocess_detections,
    resolve_openvino_model_dir,
)


def test_letterbox_preprocess_pads_and_converts_bgr_to_rgb():
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    frame[:, :] = (10, 20, 30)  # BGR
    image, ratio, (pad_left, pad_top) = letterbox_preprocess(frame, (640, 640))

    assert ratio == pytest.approx(1.0)
    assert (pad_left, pad_top) == (0, 80)
    assert image.shape == (1, 3, 640, 640)
    assert image.dtype == np.float32
    assert image.flags.c_contiguous
    # Padding superior: gris 114 en los tres canales.
    np.testing.assert_allclose(
        image[0, :, 0, 0], np.array([114, 114, 114]) / 255.0
    )
    # Pixel original convertido de BGR (10, 20, 30) a RGB (30, 20, 10).
    np.testing.assert_allclose(
        image[0, :, pad_top, 0], np.array([30, 20, 10]) / 255.0
    )


def test_letterbox_preprocess_respects_model_resolution_and_stride():
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    image, ratio, (pad_left, pad_top) = letterbox_preprocess(
        frame, (800, 800), stride=32
    )

    assert ratio == pytest.approx(1.25)
    assert image.shape == (1, 3, 800, 800)
    # OpenVINO estático no usa letterbox "auto": rellena hasta 800x800.
    assert (pad_left, pad_top) == (0, 100)


def test_postprocess_filters_confidence_decodes_boxes_and_applies_class_nms():
    # Salida YOLO sin NMS: [1, 4 + clases, anchors] en coordenadas 640x640.
    output = np.zeros((1, 6, 5), dtype=np.float32)
    names = {0: "person", 1: "weapon"}
    # class 0 score 0.9; class 1 score 0.1 (filtrada por confianza)
    output[0, :, 0] = [320, 320, 100, 200, 0.9, 0.1]
    # class 0 duplicada, solapada, score 0.8 -> eliminada por NMS
    output[0, :, 1] = [321, 320, 100, 200, 0.8, 0.1]
    # otra clase solapada, score 0.75 -> NMS es class-aware
    output[0, :, 2] = [320, 320, 100, 200, 0.1, 0.75]
    # class 0 debajo del umbral -> filtrada
    output[0, :, 3] = [100, 100, 20, 20, 0.49, 0.0]
    # class 0 separada -> conservada
    output[0, :, 4] = [500, 300, 40, 60, 0.6, 0.0]

    detections = postprocess_detections(
        output,
        ratio=1.0,
        pad=(0, 80),
        original_shape=(480, 640),
        names=names,
        confidence=0.5,
        iou=0.7,
        max_det=300,
    )

    assert [d["class_name"] for d in detections] == ["person", "weapon", "person"]
    assert detections[0]["confidence"] == pytest.approx(0.9)
    assert detections[0]["bbox"] == [270, 140, 370, 340]
    assert detections[0]["center"] == (320, 240)
    assert detections[1]["class_id"] == 1
    assert detections[1]["bbox"] == [270, 140, 370, 340]
    assert detections[2]["bbox"] == [480, 190, 520, 250]


def test_postprocess_clips_boxes_and_respects_max_det():
    output = np.zeros((1, 5, 3), dtype=np.float32)
    output[0, :, 0] = [5, 5, 100, 100, 0.9]
    output[0, :, 1] = [300, 300, 20, 20, 0.8]
    output[0, :, 2] = [500, 600, 20, 20, 0.7]

    detections = postprocess_detections(
        output,
        ratio=1.0,
        pad=(0, 0),
        original_shape=(480, 640),
        names={0: "person"},
        confidence=0.25,
        iou=0.7,
        max_det=2,
    )

    assert len(detections) == 2
    assert detections[0]["bbox"] == [0, 0, 55, 55]
    assert detections[1]["bbox"] == [290, 290, 310, 310]


def test_tracker_keeps_ids_for_overlapping_boxes_and_assigns_new_ones():
    tracker = IoUTracker(iou_threshold=0.3)

    first = tracker.update([[10, 10, 110, 110], [300, 300, 400, 400]])
    assert [d["id"] for d in first] == [1, 2]

    second = tracker.update([[12, 12, 112, 112], [305, 305, 405, 405]])
    assert [d["id"] for d in second] == [1, 2]

    third = tracker.update([[12, 12, 112, 112], [500, 100, 600, 200]])
    assert [d["id"] for d in third] == [1, 3]


def test_load_model_metadata_reads_names_imgsz_and_stride(tmp_path):
    model_dir = tmp_path / "custom_openvino_model"
    model_dir.mkdir()
    (model_dir / "metadata.yaml").write_text(
        "stride: 32\n"
        "imgsz:\n"
        "  - 800\n"
        "  - 640\n"
        "names:\n"
        "  1: person\n"
        "  0: weapon\n",
        encoding="utf-8",
    )

    metadata = load_model_metadata(model_dir)

    assert metadata["names"] == {0: "weapon", 1: "person"}
    assert metadata["imgsz"] == (800, 640)
    assert metadata["stride"] == 32


def test_resolve_openvino_model_dir_prefers_checked_in_export(tmp_path):
    openvino_dir = tmp_path / "demo_openvino_model"
    openvino_dir.mkdir()

    resolved = resolve_openvino_model_dir(
        str(tmp_path / "demo.pt"), auto_export=False
    )

    assert resolved == openvino_dir


def test_resolve_openvino_model_dir_accepts_export_directory_directly(tmp_path):
    openvino_dir = tmp_path / "demo_openvino_model"
    openvino_dir.mkdir()

    resolved = resolve_openvino_model_dir(str(openvino_dir), auto_export=False)

    assert resolved == openvino_dir


def test_model_is_available_when_only_openvino_export_is_present(
    tmp_path, make_openvino_export
):
    assert is_model_available("best.pt", models_dir=tmp_path) is False

    make_openvino_export(tmp_path, "best")

    assert is_model_available("best.pt", models_dir=tmp_path) is True


def test_resolve_openvino_model_dir_raises_clear_error_when_missing(tmp_path):
    with pytest.raises(FileNotFoundError, match="export_openvino.py"):
        resolve_openvino_model_dir(str(tmp_path / "missing.pt"), auto_export=False)
