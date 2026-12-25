import threading
from pathlib import Path

import pytest

from src.detection.model_export import (
    ExportLockError,
    export_single_model,
    exporter_lock,
    sync_models,
    watch_models,
)
from src.detection.model_registry import (
    build_catalog,
    read_source_marker,
    validate_export_dir,
)


def _write_metadata(export_dir: Path, stem: str, names: dict, task="detect"):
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


def _fake_exporter(calls, names_factory=None):
    def exporter(pt_path: Path, *, imgsz=None, dynamic=False):
        calls.append(
            {
                "pt_path": pt_path,
                "imgsz": imgsz,
                "dynamic": dynamic,
            }
        )
        stem = pt_path.stem
        export_dir = pt_path.parent / f"{stem}_openvino_model"
        export_dir.mkdir()
        (export_dir / f"{stem}.xml").write_text("<net/>", encoding="utf-8")
        (export_dir / f"{stem}.bin").write_text("weights", encoding="utf-8")
        names = (
            names_factory(pt_path)
            if names_factory is not None
            else {0: "person", 1: "weapon"}
        )
        _write_metadata(export_dir, stem, names)
        return export_dir

    return exporter


def test_export_single_model_publishes_valid_export_and_marker(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    source = models_dir / "demo.pt"
    source.write_bytes(b"model-v1")
    calls = []

    target = export_single_model(
        source,
        models_dir=models_dir,
        exporter=_fake_exporter(calls),
        imgsz=800,
        dynamic=True,
    )

    assert target == models_dir / "demo_openvino_model"
    assert validate_export_dir(target).valid
    assert len(calls) == 1
    assert calls[0]["imgsz"] == 800
    assert calls[0]["dynamic"] is True
    marker = read_source_marker(models_dir, "demo")
    assert marker["source_name"] == "demo.pt"
    assert marker["source_sha256"]
    assert marker["dynamic"] is True
    assert marker["imgsz"] == 800
    assert not (models_dir / ".staging").exists() or not any(
        (models_dir / ".staging").iterdir()
    )


def test_export_single_model_skips_current_and_reexports_when_source_changes(
    tmp_path,
):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    source = models_dir / "demo.pt"
    source.write_bytes(b"model-v1")
    calls = []

    exporter = _fake_exporter(
        calls,
        names_factory=lambda pt_path: (
            {0: "person", 1: "weapon"}
            if pt_path.read_bytes() == b"model-v1"
            else {0: "person", 1: "knife"}
        ),
    )
    first = export_single_model(source, models_dir=models_dir, exporter=exporter)
    (first / "old_extra.txt").write_text("stale", encoding="utf-8")

    export_single_model(source, models_dir=models_dir, exporter=exporter)
    assert len(calls) == 1
    assert (first / "old_extra.txt").exists()

    source.write_bytes(b"model-v2")
    export_single_model(source, models_dir=models_dir, exporter=exporter)

    assert len(calls) == 2  # exportación inicial + reexportación tras cambiar
    assert validate_export_dir(first).valid
    assert not (first / "old_extra.txt").exists()
    metadata = (first / "metadata.yaml").read_text(encoding="utf-8")
    assert "knife" in metadata
    marker = read_source_marker(models_dir, "demo")
    assert marker["source_size"] == len(b"model-v2")


def test_failed_export_keeps_previous_valid_export(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    source = models_dir / "demo.pt"
    source.write_bytes(b"model-v1")
    calls = []
    good_exporter = _fake_exporter(calls)
    target = export_single_model(
        source, models_dir=models_dir, exporter=good_exporter
    )
    old_xml = (target / "demo.xml").read_text(encoding="utf-8")
    old_marker = read_source_marker(models_dir, "demo")

    source.write_bytes(b"model-v2")

    def failing_exporter(pt_path, *, imgsz=None, dynamic=False):
        raise RuntimeError("fallo simulado de exportación")

    with pytest.raises(RuntimeError, match="fallo simulado"):
        export_single_model(source, models_dir=models_dir, exporter=failing_exporter)

    assert target.is_dir()
    assert (target / "demo.xml").read_text(encoding="utf-8") == old_xml
    assert validate_export_dir(target).valid
    assert read_source_marker(models_dir, "demo") == old_marker
    assert not (models_dir / ".staging").exists() or not any(
        (models_dir / ".staging").iterdir()
    )


def test_invalid_exporter_output_is_rejected_without_replacing_target(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    source = models_dir / "demo.pt"
    source.write_bytes(b"model-v1")
    target = export_single_model(
        source,
        models_dir=models_dir,
        exporter=_fake_exporter([]),
    )

    source.write_bytes(b"model-v2")

    def bad_exporter(pt_path, *, imgsz=None, dynamic=False):
        export_dir = pt_path.parent / f"{pt_path.stem}_openvino_model"
        export_dir.mkdir()
        (export_dir / "demo.xml").write_text("<net/>", encoding="utf-8")
        return export_dir

    with pytest.raises(RuntimeError, match="inválida"):
        export_single_model(source, models_dir=models_dir, exporter=bad_exporter)

    assert target.is_dir()
    assert validate_export_dir(target).valid


def test_export_force_reexports_current_model(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    source = models_dir / "demo.pt"
    source.write_bytes(b"model")
    calls = []
    exporter = _fake_exporter(calls)

    export_single_model(source, models_dir=models_dir, exporter=exporter)
    export_single_model(
        source, models_dir=models_dir, exporter=exporter, force=True
    )

    assert len(calls) == 2


def test_sync_models_handles_current_pending_and_failed(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    current = models_dir / "actual.pt"
    current.write_bytes(b"current")
    calls = []
    export_single_model(current, models_dir=models_dir, exporter=_fake_exporter(calls))
    calls.clear()

    pending = models_dir / "nuevo.pt"
    pending.write_bytes(b"pending")
    bad = models_dir / "roto.pt"
    bad.write_bytes(b"bad")

    base_exporter = _fake_exporter(calls)

    def exporter(pt_path, *, imgsz=None, dynamic=False):
        if pt_path.name == "roto.pt":
            raise RuntimeError("no se puede exportar")
        return base_exporter(pt_path, imgsz=imgsz, dynamic=dynamic)

    outcomes = sync_models(
        models_dir, exporter=exporter, use_lock=False
    )
    by_model = {outcome.model: outcome for outcome in outcomes}

    assert by_model["actual.pt"].status == "skipped"
    assert by_model["nuevo.pt"].status == "exported"
    assert by_model["roto.pt"].status == "failed"
    assert "no se puede exportar" in by_model["roto.pt"].error
    assert [call["pt_path"].name for call in calls] == ["nuevo.pt"]
    catalog = build_catalog(models_dir, auto_discovery=True)
    assert "nuevo.pt" in catalog["models"]
    assert "actual.pt" in catalog["models"]
    assert catalog["pending"] == ["roto.pt"]


def test_exporter_lock_blocks_second_process(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    with exporter_lock(models_dir):
        with pytest.raises(ExportLockError), exporter_lock(models_dir):
            pass
        with pytest.raises(ExportLockError):
            sync_models(models_dir, exporter=_fake_exporter([]))


def test_watch_models_exports_once_and_stops(tmp_path):
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    (models_dir / "demo.pt").write_bytes(b"model")
    calls = []
    seen = []

    stop = threading.Event()

    def on_cycle(outcomes):
        seen.append([(o.model, o.status) for o in outcomes])
        stop.set()

    watch_models(
        models_dir,
        interval=0.01,
        stop_event=stop,
        exporter=_fake_exporter(calls),
        on_cycle=on_cycle,
    )

    assert seen == [[("demo.pt", "exported")]]
    assert len(calls) == 1
    assert validate_export_dir(models_dir / "demo_openvino_model").valid


def test_missing_model_raises(tmp_path):
    with pytest.raises(FileNotFoundError):
        export_single_model(tmp_path / "no.pt", exporter=_fake_exporter([]))
