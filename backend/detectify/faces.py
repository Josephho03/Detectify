"""Face detection and cropping, shared by training and inference.

Training and serving MUST use this same module: a detector trained on one crop
style and served another silently loses accuracy.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

MAX_DETECT_SIDE = 800
YUNET = Path(__file__).resolve().parent.parent / "weights" / "yunet_n_dynamic.onnx"


@dataclass
class Face:
    box: tuple[int, int, int, int]  # x1, y1, x2, y2 in full-image pixels
    score: float
    landmarks: np.ndarray  # (5, 2): two eyes, nose, two mouth corners

    @property
    def size(self) -> int:
        return min(self.box[2] - self.box[0], self.box[3] - self.box[1])


def _overlap(box: np.ndarray, others: np.ndarray) -> np.ndarray:
    """Intersection over union of one x, y, w, h box with many."""
    x1, y1 = np.maximum(box[0], others[:, 0]), np.maximum(box[1], others[:, 1])
    x2 = np.minimum(box[0] + box[2], others[:, 0] + others[:, 2])
    y2 = np.minimum(box[1] + box[3], others[:, 1] + others[:, 3])
    both = np.maximum(0, x2 - x1) * np.maximum(0, y2 - y1)
    return both / (box[2] * box[3] + others[:, 2] * others[:, 3] - both)


class FaceDetector:
    """YuNet. Small, fast on CPU, and bundled with the repository.

    It runs on ONNX Runtime, as in the browser (lib/detect/engine/faces.ts). OpenCV's own
    loader rejects this model before version 4.12, which used to stop the whole service.
    """

    def __init__(self, min_score: float = 0.8):
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self._net = ort.InferenceSession(str(YUNET), options, providers=["CPUExecutionProvider"])
        self._names = [o.name for o in self._net.get_outputs()]
        self._min_score = min_score

    def _rows(self, bgr: np.ndarray) -> list[np.ndarray]:
        """x, y, w, h, five landmarks and the score of each face, best first."""
        h, w = bgr.shape[:2]
        x = np.zeros((1, 3, -(-h // 32) * 32, -(-w // 32) * 32), np.float32)
        x[0, :, :h, :w] = bgr.transpose(2, 0, 1)
        out = dict(zip(self._names, self._net.run(None, {"input": x})))
        found = []
        for stride in (8, 16, 32):
            columns = x.shape[3] // stride
            score = np.sqrt(out[f"cls_{stride}"][0, :, 0].clip(0, 1) * out[f"obj_{stride}"][0, :, 0].clip(0, 1))
            for i in np.flatnonzero(score >= self._min_score):
                cell = np.array([i % columns, i // columns], np.float32)
                box, points = out[f"bbox_{stride}"][0, i], out[f"kps_{stride}"][0, i].reshape(5, 2)
                size = np.exp(box[2:]) * stride
                found.append(np.concatenate([(cell + box[:2]) * stride - size / 2, size, ((points + cell) * stride).ravel(), score[i : i + 1]]))
        found.sort(key=lambda r: -r[14])
        kept: list[np.ndarray] = []
        for row in found[:100]:
            if not kept or _overlap(row, np.array(kept)).max() <= 0.3:
                kept.append(row)
        return kept

    def detect(self, rgb: np.ndarray, max_faces: int = 8) -> list[Face]:
        """Return faces in `rgb` (H, W, 3 uint8), largest first."""
        h, w = rgb.shape[:2]
        scale = min(1.0, MAX_DETECT_SIDE / max(h, w))
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        if min(size) < 32:
            return []
        small = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA) if scale < 1 else rgb
        faces = []
        for row in self._rows(small[..., ::-1]):
            x, y, bw, bh = row[:4] / scale
            x1, y1 = max(0, int(x)), max(0, int(y))
            x2, y2 = min(w, int(x + bw)), min(h, int(y + bh))
            if x2 - x1 < 24 or y2 - y1 < 24:
                continue
            faces.append(Face((x1, y1, x2, y2), float(row[14]), row[4:14].reshape(5, 2) / scale))
        faces.sort(key=lambda f: -f.size)
        return faces[:max_faces]


def square_crop(rgb: np.ndarray, box, scale: float) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    """Square crop centred on the face, side = scale * longest box side.

    Stays inside the image (no padding), so borders never become a cue.
    """
    h, w = rgb.shape[:2]
    x1, y1, x2, y2 = box
    side = int(min(max(x2 - x1, y2 - y1) * scale, h, w))
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    x0 = int(np.clip(cx - side / 2, 0, w - side))
    y0 = int(np.clip(cy - side / 2, 0, h - side))
    return rgb[y0 : y0 + side, x0 : x0 + side], (x0, y0, x0 + side, y0 + side)
