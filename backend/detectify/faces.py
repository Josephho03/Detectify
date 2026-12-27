"""Face detection and cropping, shared by training and inference.

Training and serving MUST use this same module: a detector trained on one crop
style and served another silently loses accuracy.
"""
from __future__ import annotations

import threading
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


class FaceDetector:
    """OpenCV YuNet. Small, fast on CPU, and bundled with the repository."""

    def __init__(self, min_score: float = 0.8):
        self._net = cv2.FaceDetectorYN.create(str(YUNET), "", (320, 320), min_score, 0.3, 100)
        self._lock = threading.Lock()  # input size is mutable state on the network

    def detect(self, rgb: np.ndarray, max_faces: int = 8) -> list[Face]:
        """Return faces in `rgb` (H, W, 3 uint8), largest first."""
        h, w = rgb.shape[:2]
        scale = min(1.0, MAX_DETECT_SIDE / max(h, w))
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        if min(size) < 32:
            return []
        small = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA) if scale < 1 else rgb
        with self._lock:
            self._net.setInputSize(size)
            _, rows = self._net.detect(cv2.cvtColor(small, cv2.COLOR_RGB2BGR))
        faces = []
        for row in rows if rows is not None else []:
            x, y, bw, bh = row[:4] / scale
            x1, y1 = max(0, int(x)), max(0, int(y))
            x2, y2 = min(w, int(x + bw)), min(h, int(y + bh))
            if x2 - x1 < 24 or y2 - y1 < 24:
                continue
            faces.append(Face((x1, y1, x2, y2), float(row[14]), row[4:14].reshape(5, 2) / scale))
        faces.sort(key=lambda f: -f.size)
        return faces[:max_faces]


def crop_with_margin(rgb: np.ndarray, box, margin: float) -> tuple[np.ndarray, tuple[int, int]]:
    """Rectangular crop, the box grown by `margin` of its size on every side."""
    x1, y1, x2, y2 = box
    mx, my = int((x2 - x1) * margin), int((y2 - y1) * margin)
    x0, y0 = max(0, x1 - mx), max(0, y1 - my)
    return rgb[y0 : y2 + my, x0 : x2 + mx], (x0, y0)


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
