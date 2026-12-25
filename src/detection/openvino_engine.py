"""Inferencia YOLO con OpenVINO Runtime y seguimiento ligero.

Este módulo es el único punto de entrada a los modelos OpenVINO preexportados.
No importa Ultralytics ni PyTorch en tiempo de ejecución: esas dependencias
solo se usan, de forma opcional, si hay que exportar un modelo .pt nuevo.
"""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import yaml

logger = logging.getLogger(__name__)

DEFAULT_IMGSZ = (640, 640)
DEFAULT_STRIDE = 32


def load_model_metadata(model_dir: str | os.PathLike[str]) -> dict[str, Any]:
    """Lee nombres de clase, resolución y stride del metadata.yaml exportado."""
    model_path = Path(model_dir)
    metadata_path = model_path / "metadata.yaml"
    data: dict[str, Any] = {}
    if metadata_path.is_file():
        with metadata_path.open(encoding="utf-8") as handle:
            loaded = yaml.safe_load(handle)
        if isinstance(loaded, dict):
            data = loaded

    raw_names = data.get("names") or {}
    if isinstance(raw_names, Mapping):
        names = {int(key): str(value) for key, value in raw_names.items()}
    elif isinstance(raw_names, Sequence) and not isinstance(raw_names, (str, bytes)):
        names = {index: str(value) for index, value in enumerate(raw_names)}
    else:
        names = {}

    raw_imgsz = data.get("imgsz", DEFAULT_IMGSZ)
    if isinstance(raw_imgsz, (int, float)):
        imgsz = (int(raw_imgsz), int(raw_imgsz))
    elif isinstance(raw_imgsz, Sequence) and not isinstance(raw_imgsz, (str, bytes)):
        values = [int(value) for value in raw_imgsz]
        imgsz = (values[0], values[0]) if len(values) == 1 else (values[0], values[1])
    else:
        imgsz = DEFAULT_IMGSZ

    try:
        stride = int(data.get("stride") or DEFAULT_STRIDE)
    except (TypeError, ValueError):
        stride = DEFAULT_STRIDE

    return {
        "names": names,
        "imgsz": imgsz,
        "stride": stride,
        "task": data.get("task", "detect"),
        "end2end": bool(data.get("end2end", False)),
    }


def _missing_model_message(model_path: str | os.PathLike[str]) -> str:
    return (
        f"Modelo OpenVINO no encontrado para '{model_path}'. "
        "Exporta el modelo .pt con: "
        f"uv run --extra export python scripts/export_openvino.py {model_path}"
    )


def resolve_openvino_model_dir(
    model_path: str | os.PathLike[str], *, auto_export: bool = False
) -> Path:
    """Devuelve el directorio *_openvino_model correspondiente a un modelo.

    Acepta tanto la ruta al .pt como directamente el directorio exportado.
    """
    path = Path(model_path)
    if path.is_dir():
        return path

    exported_dir = path.parent / f"{path.stem}_openvino_model"
    if exported_dir.is_dir():
        return exported_dir

    if auto_export:
        try:
            from ultralytics import YOLO
        except ImportError as exc:
            raise FileNotFoundError(_missing_model_message(model_path)) from exc

        logger.info("Exportando %s a OpenVINO (requiere Ultralytics/PyTorch)...", path)
        exported = YOLO(str(path)).export(format="openvino")
        candidate = Path(exported) if exported else exported_dir
        if candidate.is_dir():
            return candidate
        if exported_dir.is_dir():
            return exported_dir
        raise FileNotFoundError(_missing_model_message(model_path))

    raise FileNotFoundError(_missing_model_message(model_path))


def _as_bgr(frame: np.ndarray) -> np.ndarray:
    if frame.ndim == 2:
        return cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR)
    if frame.ndim == 3 and frame.shape[2] == 4:
        return cv2.cvtColor(frame, cv2.COLOR_BGRA2BGR)
    return frame


def letterbox_preprocess(
    frame: np.ndarray,
    new_shape: tuple[int, int] = DEFAULT_IMGSZ,
    *,
    stride: int = DEFAULT_STRIDE,
    auto: bool = False,
    scaleup: bool = True,
) -> tuple[np.ndarray, float, tuple[int, int]]:
    """Replica el preprocesado de Ultralytics para modelos OpenVINO estáticos.

    Devuelve el tensor NCHW RGB normalizado, el ratio de escala y el padding
    (izquierda, arriba) necesario para volver a coordenadas originales.
    """
    image = _as_bgr(frame)
    height, width = image.shape[:2]
    new_height, new_width = new_shape

    ratio = min(new_height / height, new_width / width)
    if not scaleup:
        ratio = min(ratio, 1.0)

    resized_w = round(width * ratio)
    resized_h = round(height * ratio)
    pad_w = new_width - resized_w
    pad_h = new_height - resized_h

    if auto:
        pad_w, pad_h = np.mod(pad_w, stride), np.mod(pad_h, stride)
    pad_w /= 2
    pad_h /= 2

    top = round(pad_h - 0.1)
    bottom = round(pad_h + 0.1)
    left = round(pad_w - 0.1)
    right = round(pad_w + 0.1)

    if (width, height) != (resized_w, resized_h):
        image = cv2.resize(
            image, (resized_w, resized_h), interpolation=cv2.INTER_LINEAR
        )
    if any((top, bottom, left, right)):
        image = cv2.copyMakeBorder(
            image,
            top,
            bottom,
            left,
            right,
            cv2.BORDER_CONSTANT,
            value=(114, 114, 114),
        )

    image = image[:, :, ::-1].transpose(2, 0, 1)
    tensor = np.ascontiguousarray(image, dtype=np.float32)[None] / 255.0
    return tensor, ratio, (left, top)


def _iou_matrix(boxes_a: np.ndarray, boxes_b: np.ndarray) -> np.ndarray:
    if len(boxes_a) == 0 or len(boxes_b) == 0:
        return np.empty((len(boxes_a), len(boxes_b)), dtype=np.float32)

    a = np.asarray(boxes_a, dtype=np.float32)[:, None, :]
    b = np.asarray(boxes_b, dtype=np.float32)[None, :, :]
    inter_x1 = np.maximum(a[..., 0], b[..., 0])
    inter_y1 = np.maximum(a[..., 1], b[..., 1])
    inter_x2 = np.minimum(a[..., 2], b[..., 2])
    inter_y2 = np.minimum(a[..., 3], b[..., 3])
    inter = np.clip(inter_x2 - inter_x1, 0, None) * np.clip(
        inter_y2 - inter_y1, 0, None
    )
    area_a = np.clip(a[..., 2] - a[..., 0], 0, None) * np.clip(
        a[..., 3] - a[..., 1], 0, None
    )
    area_b = np.clip(b[..., 2] - b[..., 0], 0, None) * np.clip(
        b[..., 3] - b[..., 1], 0, None
    )
    union = area_a + area_b - inter
    return np.divide(inter, union, out=np.zeros_like(inter), where=union > 0)


def _nms(boxes: np.ndarray, scores: np.ndarray, iou_threshold: float) -> list[int]:
    order = np.argsort(-scores, kind="stable")
    keep: list[int] = []
    while order.size:
        current = int(order[0])
        keep.append(current)
        if order.size == 1:
            break
        remaining = order[1:]
        ious = _iou_matrix(boxes[current : current + 1], boxes[remaining])[0]
        order = remaining[ious <= iou_threshold]
    return keep


def postprocess_detections(
    output: np.ndarray,
    *,
    ratio: float,
    pad: tuple[int, int],
    original_shape: tuple[int, int],
    names: Mapping[int, str],
    confidence: float,
    iou: float,
    max_det: int,
) -> list[dict[str, Any]]:
    """Decodifica la salida YOLO sin NMS, filtra, aplica NMS y escala cajas."""
    predictions = np.asarray(output)
    if predictions.ndim == 3:
        predictions = predictions[0]
    if predictions.ndim != 2:
        raise ValueError(f"Salida de modelo inesperada: forma {output.shape}")

    expected_channels = len(names) + 4
    needs_transpose = (
        (predictions.shape[0] == expected_channels and predictions.shape[1] != expected_channels)
        or (predictions.shape[1] != expected_channels and predictions.shape[0] < predictions.shape[1])
    )
    if needs_transpose:
        predictions = predictions.T

    if predictions.shape[1] < 5:
        return []

    boxes_xywh = predictions[:, :4]
    class_scores = predictions[:, 4:]
    class_ids = np.argmax(class_scores, axis=1)
    scores = class_scores[np.arange(len(class_scores)), class_ids]

    mask = scores > confidence
    if not np.any(mask):
        return []

    boxes_xywh = boxes_xywh[mask]
    class_ids = class_ids[mask]
    scores = scores[mask]

    pad_left, pad_top = pad
    orig_h, orig_w = original_shape
    x_center = (boxes_xywh[:, 0] - pad_left) / ratio
    y_center = (boxes_xywh[:, 1] - pad_top) / ratio
    half_w = boxes_xywh[:, 2] / ratio / 2
    half_h = boxes_xywh[:, 3] / ratio / 2
    boxes = np.stack(
        [
            np.clip(x_center - half_w, 0, orig_w),
            np.clip(y_center - half_h, 0, orig_h),
            np.clip(x_center + half_w, 0, orig_w),
            np.clip(y_center + half_h, 0, orig_h),
        ],
        axis=1,
    )

    kept: list[int] = []
    for class_id in np.unique(class_ids):
        indices = np.flatnonzero(class_ids == class_id)
        local_keep = _nms(boxes[indices], scores[indices], iou)
        kept.extend(int(indices[index]) for index in local_keep)

    kept.sort(key=lambda index: (-float(scores[index]), int(class_ids[index])))
    kept = kept[:max_det]

    detections: list[dict[str, Any]] = []
    for index in kept:
        x1, y1, x2, y2 = (int(value) for value in boxes[index])
        class_id = int(class_ids[index])
        detections.append(
            {
                "class_id": class_id,
                "class_name": names.get(class_id, f"Clase_{class_id}"),
                "confidence": float(scores[index]),
                "bbox": [x1, y1, x2, y2],
                "center": ((x1 + x2) // 2, (y1 + y2) // 2),
            }
        )
    return detections


class IoUTracker:
    """Tracker mínimo por solapamiento para conservar IDs entre frames."""

    def __init__(self, iou_threshold: float = 0.3) -> None:
        self.iou_threshold = iou_threshold
        self._tracks: dict[int, np.ndarray] = {}
        self._next_id = 1

    def reset(self) -> None:
        self._tracks.clear()
        self._next_id = 1

    def update(self, detections: Iterable[Any]) -> list[dict[str, Any]]:
        items = list(detections)
        if not items:
            self._tracks.clear()
            return []

        result: list[dict[str, Any]] = []
        boxes: list[list[float]] = []
        for item in items:
            if isinstance(item, Mapping):
                entry = dict(item)
                boxes.append(entry["bbox"])
            else:
                entry = {"bbox": list(item)}
                boxes.append(entry["bbox"])
            result.append(entry)

        track_ids = list(self._tracks)
        track_boxes = [self._tracks[track_id] for track_id in track_ids]
        matches: dict[int, int] = {}

        if track_ids:
            overlaps = _iou_matrix(np.asarray(track_boxes), np.asarray(boxes))
            candidates = [
                (float(overlaps[t_index, d_index]), t_index, d_index)
                for t_index in range(len(track_ids))
                for d_index in range(len(boxes))
                if overlaps[t_index, d_index] >= self.iou_threshold
            ]
            candidates.sort(reverse=True)
            used_tracks: set[int] = set()
            used_detections: set[int] = set()
            for _overlap, t_index, d_index in candidates:
                if t_index in used_tracks or d_index in used_detections:
                    continue
                used_tracks.add(t_index)
                used_detections.add(d_index)
                matches[d_index] = track_ids[t_index]

        updated_tracks: dict[int, np.ndarray] = {}
        for d_index, entry in enumerate(result):
            track_id = matches.get(d_index)
            if track_id is None:
                track_id = self._next_id
                self._next_id += 1
            entry["id"] = track_id
            updated_tracks[track_id] = np.asarray(boxes[d_index], dtype=np.float32)

        self._tracks = updated_tracks
        return result


def _map_device(device: str) -> str:
    normalized = (device or "cpu").strip().lower()
    if normalized.startswith(("cuda", "gpu")):
        return "GPU"
    if normalized in {"cpu", "mps", "auto"}:
        return "CPU"
    return normalized.upper()


def select_openvino_device(core: Any, device: str = "cpu") -> str:
    """Elige un dispositivo realmente disponible en OpenVINO."""
    normalized = (device or "cpu").strip().lower()
    try:
        available = [str(item) for item in core.available_devices]
    except Exception:
        available = ["CPU"]
    if not available:
        available = ["CPU"]
    upper_available = {item.upper(): item for item in available}

    if normalized in {"", "cpu"}:
        return "CPU"
    if normalized == "auto":
        for candidate in ("GPU", "GPU.0"):
            if candidate in upper_available:
                return upper_available[candidate]
        if any(name.startswith("GPU") for name in upper_available):
            return next(
                value for key, value in sorted(upper_available.items())
                if key.startswith("GPU")
            )
        return "CPU"
    if normalized == "mps":
        logger.warning(
            "DEVICE=mps (Apple Metal) no está soportado por OpenVINO; usando CPU"
        )
        return "CPU"

    if normalized.startswith(("cuda", "gpu")):
        gpu_candidates = sorted(
            key for key in upper_available if key == "GPU" or key.startswith("GPU.")
        )
        if gpu_candidates:
            if normalized.startswith("cuda"):
                logger.warning(
                    "DEVICE=cuda no habilita CUDA en OpenVINO; usando GPU Intel %s",
                    gpu_candidates[0],
                )
            return upper_available[gpu_candidates[0]]
        logger.warning(
            "Se solicitó GPU OpenVINO pero no hay GPU Intel compatible; usando CPU"
        )
        return "CPU"

    target = normalized.upper()
    if target in upper_available:
        return upper_available[target]
    logger.warning(
        "Dispositivo OpenVINO '%s' no disponible en %s; usando CPU",
        device,
        available,
    )
    return "CPU"


class OpenVINOYOLO:
    """Adaptador mínimo con la misma salida de detección que usa la app."""

    def __init__(
        self,
        model_path: str | os.PathLike[str],
        device: str = "cpu",
        *,
        auto_export: bool = False,
    ) -> None:
        self.model_path = str(model_path)
        self.model_dir = resolve_openvino_model_dir(
            model_path, auto_export=auto_export
        )
        metadata = load_model_metadata(self.model_dir)
        self.names: dict[int, str] = metadata["names"]
        self.imgsz: tuple[int, int] = metadata["imgsz"]
        self.stride: int = metadata["stride"]
        self.end2end: bool = metadata["end2end"]
        if not self.names:
            raise ValueError(
                f"El modelo {self.model_dir} no contiene nombres de clase en metadata.yaml"
            )

        xml_files = sorted(self.model_dir.glob("*.xml"))
        if not xml_files:
            raise FileNotFoundError(f"No se encontró ningún archivo .xml en {self.model_dir}")

        import openvino as ov

        core = ov.Core()
        model = core.read_model(str(xml_files[0]))
        input_shape = list(model.inputs[0].get_partial_shape())
        if len(input_shape) == 4:
            height, width = input_shape[2], input_shape[3]
            if height.is_static and width.is_static:
                self.imgsz = (int(height.get_length()), int(width.get_length()))
        requested_device = select_openvino_device(core, device)
        try:
            self.compiled_model = core.compile_model(model, requested_device)
        except Exception:
            if requested_device == "CPU":
                raise
            logger.warning(
                "No se pudo compilar el modelo en %s; reintentando en CPU",
                requested_device,
                exc_info=True,
            )
            requested_device = "CPU"
            self.compiled_model = core.compile_model(model, requested_device)
        self.device = requested_device
        try:
            available_devices = list(core.available_devices)
        except Exception:  # noqa: BLE001 - solo diagnóstico
            available_devices = []
        logger.info(
            "Modelo %s compilado en OpenVINO dispositivo %s (disponibles: %s)",
            self.model_dir,
            self.device,
            available_devices,
        )
        self.output_port = self.compiled_model.outputs[0]
        self.tracker = IoUTracker()
        self._lock = threading.Lock()
        self._input_type = self.compiled_model.inputs[0].get_element_type()

    def _detect_unlocked(
        self,
        frame: np.ndarray,
        *,
        conf: float,
        iou: float,
        max_det: int,
    ) -> list[dict[str, Any]]:
        if frame is None or getattr(frame, "size", 0) == 0:
            return []
        tensor, ratio, pad = letterbox_preprocess(
            frame, self.imgsz, stride=self.stride, auto=False
        )
        if str(self._input_type) == "f16":
            tensor = tensor.astype(np.float16)
        raw = self.compiled_model([tensor])[self.output_port]
        return postprocess_detections(
            raw,
            ratio=ratio,
            pad=pad,
            original_shape=frame.shape[:2],
            names=self.names,
            confidence=conf,
            iou=iou,
            max_det=max_det,
        )

    def predict(
        self,
        frame: np.ndarray,
        *,
        conf: float = 0.25,
        iou: float = 0.7,
        max_det: int = 300,
    ) -> list[dict[str, Any]]:
        with self._lock:
            return self._detect_unlocked(frame, conf=conf, iou=iou, max_det=max_det)

    def track(
        self,
        frame: np.ndarray,
        *,
        conf: float = 0.25,
        iou: float = 0.7,
        max_det: int = 300,
    ) -> list[dict[str, Any]]:
        with self._lock:
            detections = self._detect_unlocked(
                frame, conf=conf, iou=iou, max_det=max_det
            )
            return self.tracker.update(detections)
