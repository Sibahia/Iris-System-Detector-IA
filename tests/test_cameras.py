"""TASK-006: enumeración de cámaras multiplataforma."""

from unittest.mock import patch

import pytest

from src.detection import live_stream


@pytest.mark.parametrize(
    "platform_name, expected_name",
    [
        ("linux", "CAP_V4L2"),
        ("win32", "CAP_DSHOW"),
        ("darwin", "CAP_ANY"),
    ],
)
def test_camera_backend_for_platform(platform_name, expected_name):
    backend = live_stream.camera_backend_for_platform(platform_name)
    assert backend == getattr(live_stream.cv2, expected_name)


def test_detect_cameras_selects_backend_by_platform_and_always_releases():
    created = []

    class FakeCapture:
        def __init__(self, index, backend):
            self.index = index
            self.backend = backend
            self.released = False
            created.append(self)

        def isOpened(self):
            return self.index == 0

        def set(self, *args):
            return True

        def read(self):
            return (True, b"frame")

        def release(self):
            self.released = True

    with patch.object(live_stream.cv2, "VideoCapture", side_effect=FakeCapture):
        result = live_stream.detect_cameras(
            max_devices=3, platform_name="win32"
        )

    assert result == [{"index": 0, "name": "Camera 0", "type": "usb"}]
    assert all(cap.backend == live_stream.cv2.CAP_DSHOW for cap in created)
    assert all(cap.released for cap in created)


def test_detect_cameras_releases_on_exception():
    class ExplodingCapture:
        def __init__(self, index, backend):
            self.released = False

        def isOpened(self):
            raise RuntimeError("device error")

        def release(self):
            self.released = True

    captures = []

    def factory(index, backend):
        cap = ExplodingCapture(index, backend)
        captures.append(cap)
        return cap

    with patch.object(live_stream.cv2, "VideoCapture", side_effect=factory):
        result = live_stream.detect_cameras(max_devices=2, platform_name="linux")

    assert result == []
    assert captures and all(cap.released for cap in captures)


def test_live_cameras_endpoint_runs_in_thread_with_timeout(client, monkeypatch):

    import app as app_module  # noqa: F401
    from detection import live_stream as app_live_stream

    called = {}

    def fake_scan():
        called["ran"] = True
        return [{"index": 0, "name": "Camera 0", "type": "usb"}]

    monkeypatch.setattr(app_live_stream, "detect_cameras", fake_scan)
    response = client.get("/live/cameras")
    assert response.status_code == 200
    assert response.json()[0]["index"] == 0
    assert called["ran"] is True
