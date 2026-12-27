import asyncio
import io
import os
import sqlite3
import tempfile
import uuid
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from PIL import Image

import app as app_module
import src.storage.database as db_module
from src.detection.image_detector import YOLOImageDetector


# ---------------------------------------------------------------------------
# Magic sniffing / upload validation (SEC-06)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "header, expected",
    [
        (b"\xff\xd8\xff\xe0" + b"\x00" * 16, "image/jpeg"),
        (b"\x89PNG\r\n\x1a\n" + b"\x00" * 16, "image/png"),
        (b"GIF89a" + b"\x00" * 16, "image/gif"),
        (b"GIF87a" + b"\x00" * 16, "image/gif"),
        (b"BM" + b"\x00" * 16, "image/bmp"),
        (b"RIFF" + b"\x00\x00\x00\x00" + b"WEBP" + b"VP8 ", "image/webp"),
        (b"RIFF" + b"\x00\x00\x00\x00" + b"AVI " + b"LIST", "video/x-msvideo"),
        (b"\x00\x00\x00\x18ftypqt  " + b"\x00" * 16, "video/quicktime"),
        (b"\x00\x00\x00\x18ftypisom" + b"\x00" * 16, "video/mp4"),
        (b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 16, "video/mp4"),
        (b"\x1a\x45\xdf\xa3" + b"\x00" * 8 + b"webm" + b"\x00" * 8, "video/webm"),
        (b"\x1a\x45\xdf\xa3" + b"\x00" * 8 + b"matroska" + b"\x00" * 8, "video/x-matroska"),
        (b"RIFF" + b"\x00\x00\x00\x00" + b"WAVE" + b"fmt ", "unknown"),
        (b"\x00\x00\x00\x18ftyp3gp4" + b"\x00" * 16, "unknown"),
        (b"not a real media file", "unknown"),
        (b"", "unknown"),
    ],
)
def test_detect_mime_by_magic(header, expected):
    assert app_module.detect_mime_by_magic(header) == expected


@pytest.mark.parametrize(
    "filename, expected_type, content_type, magic, should_pass",
    [
        ("foto.webp", "image", "image/webp", b"RIFF\x00\x00\x00\x00WEBPVP8 ", True),
        ("video.avi", "video", "video/x-msvideo", b"RIFF\x00\x00\x00\x00AVI LIST", True),
        ("video.mov", "video", "video/quicktime", b"\x00\x00\x00\x18ftypqt  ", True),
        ("video.mkv", "video", "video/x-matroska", b"\x1a\x45\xdf\xa3matroska", True),
        ("video.webm", "video", "video/webm", b"\x1a\x45\xdf\xa3webm", True),
        ("foto.jpg", "image", "application/octet-stream", b"\xff\xd8\xff\xe0", True),
        ("foto.jpg", "image", "", b"\xff\xd8\xff\xe0", True),
        ("foto.jpg", "image", "image/jpeg; charset=binary", b"\xff\xd8\xff\xe0", True),
        ("foto.png", "image", "image/png", b"\x00\x00\x00\x18ftypisom", False),
        ("foto.jpg", "image", "text/plain", b"\xff\xd8\xff\xe0", False),
        ("foto.jpg", "image", "image/jpeg", b"random bytes", False),
        ("foto.exe", "image", "image/jpeg", b"\xff\xd8\xff\xe0", False),
    ],
)
def test_validate_upload(filename, expected_type, content_type, magic, should_pass):
    if should_pass:
        app_module.validate_upload(magic, filename, content_type, expected_type)
    else:
        with pytest.raises(HTTPException) as exc_info:
            app_module.validate_upload(magic, filename, content_type, expected_type)
        assert exc_info.value.status_code == 400


@pytest.fixture
def tracking_temps(monkeypatch):
    created = []
    real_named_temp = tempfile.NamedTemporaryFile

    def tracking_named_temp(*args, **kwargs):
        temp = real_named_temp(*args, **kwargs)
        created.append(temp.name)
        return temp

    monkeypatch.setattr(app_module.tempfile, "NamedTemporaryFile", tracking_named_temp)
    return created


def test_stream_upload_reads_in_chunks_and_enforces_limit(monkeypatch):
    class FakeUpload:
        def __init__(self, data):
            self.data = data
            self.calls = []

        async def read(self, size=-1):
            self.calls.append(size)
            chunk = self.data[:size]
            self.data = self.data[len(chunk):]
            return chunk

    monkeypatch.setattr(app_module, "UPLOAD_CHUNK_SIZE", 4)
    upload = FakeUpload(b"abcdefghij")
    dest = io.BytesIO()
    header = asyncio.run(app_module._stream_upload_to_file(upload, dest, 100, 1))

    assert header == b"abcdefghij"
    assert dest.getvalue() == b"abcdefghij"
    assert upload.calls == [4, 4, 4, 4]

    limited = FakeUpload(b"abcdefghij")
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(app_module._stream_upload_to_file(limited, io.BytesIO(), 5, 1))
    assert exc_info.value.status_code == 413


def test_analyze_yolo_invalid_model_creates_no_temp(client, tracking_temps):
    response = client.post(
        "/analyze-yolo",
        files={"file": ("video.mp4", b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64, "video/mp4")},
        params={"model_name": "modelo_inexistente.pt"},
    )

    assert response.status_code == 400
    assert "no está registrado" in response.json()["detail"]
    assert tracking_temps == []


def test_analyze_yolo_unknown_magic_rejects_and_cleans_temp(client, tracking_temps):
    response = client.post(
        "/analyze-yolo",
        files={"file": ("video.mp4", b"this is definitely not a video", "video/mp4")},
    )

    assert response.status_code == 400
    assert tracking_temps
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_yolo_size_limit_returns_413_and_cleans_temp(client, tracking_temps, monkeypatch):
    monkeypatch.setattr(app_module, "MAX_FILE_SIZE", 100)
    monkeypatch.setattr(app_module, "MAX_FILE_SIZE_MB", 1)
    payload = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 200

    response = client.post(
        "/analyze-yolo",
        files={"file": ("video.mp4", payload, "video/mp4")},
    )

    assert response.status_code == 413
    assert tracking_temps
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_yolo_handoff_keeps_temp_for_background_task(client, tracking_temps):
    fake_capture = MagicMock()
    fake_capture.isOpened.return_value = True
    with (
        patch.object(app_module, "run_analysis_task") as mock_task,
        patch("cv2.VideoCapture", return_value=fake_capture),
    ):
        response = client.post(
            "/analyze-yolo",
            files={"file": ("video.mp4", b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64, "video/mp4")},
        )

    assert response.status_code == 200
    assert tracking_temps
    # The background task received ownership of the temp file.
    assert mock_task.called
    assert mock_task.call_args[0][1] == tracking_temps[0]
    assert os.path.exists(tracking_temps[0])
    # Cleanup for the test process.
    os.unlink(tracking_temps[0])


# ---------------------------------------------------------------------------
# Image uploads
# ---------------------------------------------------------------------------

def _png_bytes(size=(20, 20)):
    buf = io.BytesIO()
    Image.new("RGB", size, color="red").save(buf, format="PNG")
    return buf.getvalue()


def test_analyze_image_corrupt_file_rejects_and_cleans_temp(client, tracking_temps):
    response = client.post(
        "/analyze-image",
        files={"file": ("corrupta.png", b"\x89PNG\r\n\x1a\n" + b"garbage" * 10, "image/png")},
    )

    assert response.status_code == 400
    assert tracking_temps
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_size_limit_returns_413_and_cleans_temp(client, tracking_temps, monkeypatch):
    monkeypatch.setattr(app_module, "MAX_IMAGE_FILE_SIZE", 100)
    monkeypatch.setattr(app_module, "MAX_IMAGE_FILE_SIZE_MB", 1)
    payload = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200

    response = client.post(
        "/analyze-image",
        files={"file": ("grande.png", payload, "image/png")},
    )

    assert response.status_code == 413
    assert tracking_temps
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_dimension_limit_returns_400_and_cleans_temp(client, tracking_temps, monkeypatch):
    monkeypatch.setattr(app_module, "MAX_IMAGE_DIMENSION", 10)

    response = client.post(
        "/analyze-image",
        files={"file": ("grande.png", _png_bytes((20, 20)), "image/png")},
    )

    assert response.status_code == 400
    assert tracking_temps
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_passes_original_filename_to_detector(client, tracking_temps):
    detector_result = {
        "is_anomaly": False,
        "risk_level": "normal",
        "persons_count": 0,
        "weapons_count": 0,
        "objects_count": 0,
    }
    mock_detector = MagicMock()
    mock_detector.process_image.return_value = detector_result

    with (
        patch("app.save_image_analysis", return_value=7),
        patch("detection.image_detector.get_image_detector", return_value=mock_detector),
    ):
        response = client.post(
            "/analyze-image",
            files={"file": ("foto_prueba.png", _png_bytes(), "application/octet-stream")},
        )

    assert response.status_code == 202
    task = client.get(f"/tasks/{response.json()['task_id']}").json()
    assert task["status"] == "completed"
    assert mock_detector.process_image.call_args.kwargs["original_filename"] == "foto_prueba.png"
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_handoff_keeps_temp_for_background_task(client, tracking_temps):
    with patch.object(app_module, "run_image_analysis_task") as mock_task:
        response = client.post(
            "/analyze-image",
            files={"file": ("foto.png", _png_bytes(), "image/png")},
        )

    assert response.status_code == 202
    payload = response.json()
    assert set(payload) == {"task_id"}
    assert tracking_temps
    assert mock_task.called
    assert mock_task.call_args[0][0] == payload["task_id"]
    assert mock_task.call_args[0][1] == tracking_temps[0]
    assert os.path.exists(tracking_temps[0])

    app_module.TASKS.pop(payload["task_id"], None)
    os.unlink(tracking_temps[0])


def test_analyze_image_background_failure_marks_task_failed(client, tracking_temps):
    mock_detector = MagicMock()
    mock_detector.process_image.side_effect = RuntimeError("fallo de inferencia")

    with patch("detection.image_detector.get_image_detector", return_value=mock_detector):
        response = client.post(
            "/analyze-image",
            files={"file": ("foto.png", _png_bytes(), "image/png")},
        )

    assert response.status_code == 202
    task = client.get(f"/tasks/{response.json()['task_id']}").json()
    assert task["status"] == "failed"
    assert task["error"].startswith("Ocurrió un error. Reporte el código:")
    assert "fallo de inferencia" not in task["error"]
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_semaphore_timeout_marks_task_failed(client, tracking_temps, monkeypatch):
    monkeypatch.setattr(app_module, "IMAGE_TASK_ACQUIRE_TIMEOUT", 0)
    assert app_module._image_semaphore.acquire(blocking=False)
    try:
        response = client.post(
            "/analyze-image",
            files={"file": ("foto.png", _png_bytes(), "image/png")},
        )
    finally:
        app_module._image_semaphore.release()

    assert response.status_code == 202
    task = client.get(f"/tasks/{response.json()['task_id']}").json()
    assert task["status"] == "failed"
    assert "Servidor ocupado" in task["error"]
    assert all(not os.path.exists(path) for path in tracking_temps)


def test_analyze_image_idempotency_returns_same_task_id(client, tracking_temps):
    detector_result = {
        "is_anomaly": False,
        "risk_level": "normal",
        "persons_count": 0,
        "weapons_count": 0,
        "objects_count": 0,
    }
    mock_detector = MagicMock()
    mock_detector.process_image.return_value = detector_result
    headers = {"X-Idempotency-Key": f"idem-{uuid.uuid4()}"}

    with (
        patch("app.save_image_analysis", return_value=7),
        patch(
            "detection.image_detector.get_image_detector",
            return_value=mock_detector,
        ) as mock_get_detector,
    ):
        first = client.post(
            "/analyze-image",
            files={"file": ("foto.png", _png_bytes(), "image/png")},
            headers=headers,
        )
        second = client.post(
            "/analyze-image",
            files={"file": ("foto.png", _png_bytes(), "image/png")},
            headers=headers,
        )

    assert first.status_code == 202
    assert second.status_code == 202
    assert first.json()["task_id"] == second.json()["task_id"]
    assert mock_get_detector.call_count == 1
    assert len(tracking_temps) == 1
    assert all(not os.path.exists(path) for path in tracking_temps)


# ---------------------------------------------------------------------------
# BUG-07: original filename in detector, DB and combined history
# ---------------------------------------------------------------------------

class _FakeImageDetector:
    model_path = "models/test.pt"

    def detect_and_analyze(self, frame, conf_override=None):
        return {
            "persons": [],
            "weapons": [],
            "other_objects": [],
            "all_boxes": [],
            "behaviors": {},
            "used_confidence": conf_override or 0.5,
        }

    def evaluate_anomalies(self, detections):
        return {"is_anomaly": False, "anomaly_types": [], "risk_level": "normal"}

    def draw_annotations(self, frame, detections, anomalies):
        return frame


def test_process_image_returns_original_filename(tmp_path):
    input_path = tmp_path / "tmpXYZ.png"
    Image.new("RGB", (8, 8), color="blue").save(input_path)
    output_path = tmp_path / "out.png"

    result = YOLOImageDetector.process_image(
        _FakeImageDetector(), str(input_path), str(output_path), 0.5, original_filename="foto_real.png"
    )
    assert result["original_filename"] == "foto_real.png"

    fallback = YOLOImageDetector.process_image(
        _FakeImageDetector(), str(input_path), str(output_path), 0.5
    )
    assert fallback["original_filename"] == "tmpXYZ.png"


def _image_analysis_data(input_path="/tmp/tmpABCD.png", original_filename=None):
    data = {
        "input_path": input_path,
        "output_path": "/tmp/out.png",
        "model_used": "best.pt",
        "used_confidence": 0.5,
        "is_anomaly": False,
        "risk_level": "normal",
        "persons_count": 0,
        "weapons_count": 0,
        "objects_count": 0,
        "anomaly_types": [],
        "detected_classes": [],
        "class_counts": {},
        "processing_time_ms": 12,
    }
    if original_filename is not None:
        data["original_filename"] = original_filename
    return data


def test_save_image_analysis_persists_original_filename(test_db):
    image_id = db_module.save_image_analysis(
        _image_analysis_data(original_filename="foto_real.png"), risk_percentage=11
    )

    row = db_module.get_image_by_id(image_id)
    assert row["original_filename"] == "foto_real.png"


def test_save_image_analysis_falls_back_to_input_basename(test_db):
    image_id = db_module.save_image_analysis(_image_analysis_data(), risk_percentage=11)

    row = db_module.get_image_by_id(image_id)
    assert row["original_filename"] == "tmpABCD.png"


def test_combined_history_uses_original_filename(test_db, client, monkeypatch):
    # app.py imports the database module via the `storage.database` path, which is a
    # different module object than `src.storage.database`; point both to the same DB.
    import storage.database as app_db_module

    monkeypatch.setattr(app_db_module, "DB_PATH", test_db)
    app_db_module.init_database()

    image_id = app_db_module.save_image_analysis(
        _image_analysis_data(original_filename="foto_real.png"), risk_percentage=11
    )

    response = client.get("/combined-history", params={"record_type": "image"})

    assert response.status_code == 200
    items = [item for item in response.json() if item["id"] == image_id]
    assert len(items) == 1
    assert items[0]["filename"] == "foto_real.png"


def test_init_database_adds_original_filename_to_legacy_table(tmp_path, monkeypatch):
    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(db_path)
    conn.execute(
        """
        CREATE TABLE images (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            input_path TEXT NOT NULL,
            output_path TEXT NOT NULL,
            model_used TEXT NOT NULL,
            used_confidence REAL NOT NULL,
            is_anomaly BOOLEAN NOT NULL,
            risk_level TEXT NOT NULL,
            persons_count INTEGER NOT NULL,
            weapons_count INTEGER NOT NULL,
            objects_count INTEGER NOT NULL,
            anomaly_types TEXT,
            detected_classes TEXT,
            processing_time_ms INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setattr(db_module, "DB_PATH", str(db_path))
    db_module.init_database()

    conn = sqlite3.connect(db_path)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(images)").fetchall()}
    conn.close()
    assert "original_filename" in columns
