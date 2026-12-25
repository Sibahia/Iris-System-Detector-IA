import sys
from types import SimpleNamespace

from src.detection.openvino_engine import OpenVINOYOLO, select_openvino_device


class _FakeDim:
    is_static = True

    def get_length(self):
        return 640


class _FakeInput:
    def get_partial_shape(self):
        return [1, 3, _FakeDim(), _FakeDim()]

    def get_element_type(self):
        return "f32"


class _FakeOutput:
    pass


class _FakeCompiledModel:
    def __init__(self):
        self.inputs = [_FakeInput()]
        self.outputs = [_FakeOutput()]


class _FakeCore:
    def __init__(self, devices, fail_devices=()):
        self.available_devices = list(devices)
        self.fail_devices = set(fail_devices)
        self.compile_calls = []

    def read_model(self, path):
        assert str(path).endswith(".xml")
        return SimpleNamespace(inputs=[_FakeInput()])

    def compile_model(self, model, device):
        self.compile_calls.append(device)
        if device in self.fail_devices:
            raise RuntimeError(f"dispositivo no soportado: {device}")
        return _FakeCompiledModel()


def test_select_device_cpu_only_falls_back_to_cpu():
    core = _FakeCore(["CPU"])

    assert select_openvino_device(core, "cpu") == "CPU"
    assert select_openvino_device(core, "auto") == "CPU"
    assert select_openvino_device(core, "gpu") == "CPU"
    assert select_openvino_device(core, "cuda") == "CPU"
    assert select_openvino_device(core, "mps") == "CPU"
    assert select_openvino_device(core, "GPU.9") == "CPU"


def test_select_device_auto_and_gpu_use_available_intel_gpu():
    core = _FakeCore(["CPU", "GPU.0"])

    assert select_openvino_device(core, "auto") == "GPU.0"
    assert select_openvino_device(core, "gpu") == "GPU.0"
    assert select_openvino_device(core, "cuda") == "GPU.0"
    assert select_openvino_device(core, "GPU.0") == "GPU.0"


def test_openvino_engine_falls_back_to_cpu_if_gpu_compile_fails(
    tmp_path, make_openvino_export, monkeypatch
):
    make_openvino_export(tmp_path, "demo")
    core = _FakeCore(["CPU", "GPU.0"], fail_devices={"GPU.0"})
    monkeypatch.setitem(
        sys.modules, "openvino", SimpleNamespace(Core=lambda: core)
    )

    engine = OpenVINOYOLO(
        tmp_path / "demo_openvino_model", device="gpu", auto_export=False
    )

    assert engine.device == "CPU"
    assert core.compile_calls == ["GPU.0", "CPU"]


def test_openvino_engine_uses_gpu_when_requested_and_available(
    tmp_path, make_openvino_export, monkeypatch
):
    make_openvino_export(tmp_path, "demo")
    core = _FakeCore(["CPU", "GPU.0"])
    monkeypatch.setitem(
        sys.modules, "openvino", SimpleNamespace(Core=lambda: core)
    )

    engine = OpenVINOYOLO(
        tmp_path / "demo_openvino_model", device="gpu", auto_export=False
    )

    assert engine.device == "GPU.0"
    assert core.compile_calls == ["GPU.0"]


def test_openvino_engine_requested_unavailable_gpu_uses_cpu(
    tmp_path, make_openvino_export, monkeypatch
):
    make_openvino_export(tmp_path, "demo")
    core = _FakeCore(["CPU"])
    monkeypatch.setitem(
        sys.modules, "openvino", SimpleNamespace(Core=lambda: core)
    )

    engine = OpenVINOYOLO(
        tmp_path / "demo_openvino_model", device="cuda", auto_export=False
    )

    assert engine.device == "CPU"
    assert core.compile_calls == ["CPU"]
