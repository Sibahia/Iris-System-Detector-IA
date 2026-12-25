"""TASK-002: configuración central, rutas desacopladas y borrado seguro."""

import sqlite3
from pathlib import Path


import app as app_module
import src.config as config_module
import sys

app_db = sys.modules["storage.database"]


def test_settings_defaults_preserve_legacy_layout(monkeypatch):
    for name in (
        "IRIS_HOST",
        "IRIS_PORT",
        "IRIS_DATA_DIR",
        "IRIS_MODELS_DIR",
        "IRIS_RESOURCE_DIR",
        "IRIS_DB_PATH",
        "HOST",
        "PORT",
    ):
        monkeypatch.delenv(name, raising=False)
    config_module.reset_settings_cache()
    try:
        settings = config_module.get_settings()
        assert settings.host == "0.0.0.0"
        assert settings.port == 8000
        assert settings.data_dir is None
        assert settings.videos_dir == config_module.BASE_DIR / "static" / "videos"
        assert settings.images_dir == config_module.BASE_DIR / "static" / "images"
        assert settings.models_dir == config_module.BASE_DIR / "models"
        assert settings.db_path == (
            config_module.BASE_DIR / "src" / "storage" / "anomaly_history.db"
        )
        assert settings.logs_dir is None
        assert settings.tmp_dir is None
    finally:
        config_module.reset_settings_cache()


def test_settings_data_dir_decouples_all_mutable_paths(tmp_path, monkeypatch):
    data = tmp_path / "iris-data"
    resources = tmp_path / "resources"
    models = tmp_path / "models-custom"
    monkeypatch.delenv("IRIS_DB_PATH", raising=False)
    monkeypatch.setenv("IRIS_DATA_DIR", str(data))
    monkeypatch.setenv("IRIS_RESOURCE_DIR", str(resources))
    monkeypatch.setenv("IRIS_MODELS_DIR", str(models))
    monkeypatch.setenv("IRIS_HOST", "127.0.0.1")
    monkeypatch.setenv("IRIS_PORT", "8765")
    config_module.reset_settings_cache()
    try:
        settings = config_module.get_settings()
        assert settings.host == "127.0.0.1"
        assert settings.port == 8765
        assert settings.data_dir == data.resolve()
        assert settings.resource_dir == resources.resolve()
        assert settings.models_dir == models.resolve()
        assert settings.templates_dir == resources.resolve() / "templates"
        assert settings.static_dir == resources.resolve() / "static"
        assert settings.videos_dir == data.resolve() / "media" / "videos"
        assert settings.images_dir == data.resolve() / "media" / "images"
        assert settings.db_path == data.resolve() / "storage" / "anomaly_history.db"
        assert settings.logs_dir == data.resolve() / "logs"
        assert settings.tmp_dir == data.resolve() / "tmp"
        assert settings.cache_dir == data.resolve() / "cache"

        config_module.ensure_runtime_dirs(settings)
        for directory in (
            settings.videos_dir,
            settings.images_dir,
            settings.db_path.parent,
            settings.logs_dir,
            settings.tmp_dir,
            settings.cache_dir,
        ):
            assert directory.is_dir()
        # Los recursos read-only no se crean ni se tocan.
        assert not resources.exists()
        assert not models.exists()
    finally:
        config_module.reset_settings_cache()


def _insert_video(db_path: str, output_path: str) -> int:
    conn = sqlite3.connect(db_path)
    try:
        cur = conn.execute(
            "INSERT INTO videos (filename, output_video_path) VALUES (?, ?)",
            ("video.mp4", output_path),
        )
        conn.commit()
        return int(cur.lastrowid)
    finally:
        conn.close()


def test_delete_history_rejects_path_outside_media(client, tmp_path, monkeypatch):
    videos_dir = tmp_path / "media" / "videos"
    videos_dir.mkdir(parents=True)
    monkeypatch.setattr(app_module, "VIDEOS_DIR", str(videos_dir))
    outside_file = tmp_path / "secret.txt"
    outside_file.write_text("no tocar", encoding="utf-8")
    video_id = _insert_video(app_db.DB_PATH, str(outside_file))

    response = client.delete(f"/history/{video_id}")

    assert response.status_code == 400
    assert outside_file.exists()
    conn = sqlite3.connect(app_db.DB_PATH)
    try:
        assert conn.execute("SELECT COUNT(*) FROM videos WHERE id=?", (video_id,)).fetchone()[0] == 1
    finally:
        conn.close()


def test_delete_history_removes_file_inside_media(client, tmp_path, monkeypatch):
    videos_dir = tmp_path / "media" / "videos"
    videos_dir.mkdir(parents=True)
    monkeypatch.setattr(app_module, "VIDEOS_DIR", str(videos_dir))
    target = videos_dir / "yolo_test.mp4"
    target.write_bytes(b"video")
    video_id = _insert_video(app_db.DB_PATH, str(target))

    response = client.delete(f"/history/{video_id}")

    assert response.status_code == 200
    assert not target.exists()


def test_delete_image_rejects_path_outside_media(client, tmp_path, monkeypatch):
    images_dir = tmp_path / "media" / "images"
    images_dir.mkdir(parents=True)
    monkeypatch.setattr(app_module, "IMAGES_DIR", str(images_dir))
    outside_file = tmp_path / "secret-image.txt"
    outside_file.write_text("no tocar", encoding="utf-8")

    conn = sqlite3.connect(app_db.DB_PATH)
    try:
        cur = conn.execute(
            """INSERT INTO images
            (input_path, output_path, model_used, used_confidence, is_anomaly,
             risk_level, persons_count, weapons_count, objects_count, processing_time_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ("in.png", str(outside_file), "best.pt", 0.5, 0, "normal", 0, 0, 0, 1),
        )
        conn.commit()
        image_id = int(cur.lastrowid)
    finally:
        conn.close()

    response = client.delete(f"/image-history/{image_id}")

    assert response.status_code == 400
    assert outside_file.exists()


def test_worker_temp_uploads_go_to_data_tmp():
    assert app_module.TMP_DIR is None or Path(app_module.TMP_DIR).name == "tmp"
