"""Frame sampling and simple face tracking for video."""
from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

from .faces import Face


def sample_frames(path: str, count: int, max_side=1280, max_seconds=600):
    """Return (metadata, [(timestamp, rgb)]) with frames spread evenly over the clip."""
    cap = cv2.VideoCapture(path)
    try:
        total, fps = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)), cap.get(cv2.CAP_PROP_FPS)
        if not cap.isOpened() or total <= 0 or not 1 <= fps <= 1000:
            raise ValueError("This file could not be read as a video.")
        if total / fps > max_seconds:
            raise ValueError(f"Please upload a clip shorter than {max_seconds // 60} minutes.")
        # Skip the very start and end, which are often fades or black frames.
        wanted = np.unique(np.linspace(total * 0.02, max(0, total * 0.98 - 1), count).astype(int))
        frames, dense = [], total <= count * 12
        position = 0
        for index in wanted:
            if dense:  # decoding straight through beats seeking on short clips
                while position < index and cap.grab():
                    position += 1
            else:
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(index))
            ok, bgr = cap.read()
            position = index + 1
            if not ok:
                continue
            k = max_side / max(bgr.shape[:2])
            if k < 1:
                bgr = cv2.resize(bgr, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
            frames.append((float(index / fps), cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)))
        if not frames:
            raise ValueError("No frames could be decoded from this video.")
        info = {"duration": round(total / fps, 2), "fps": round(fps, 2),
                "width": int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), "height": int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)),
                "frames_analysed": len(frames)}
        return info, frames
    finally:
        cap.release()


@dataclass
class Track:
    faces: dict[int, Face] = field(default_factory=dict)  # frame index -> face

    @property
    def last(self) -> Face:
        return self.faces[max(self.faces)]


def _centre(f: Face):
    return np.array([(f.box[0] + f.box[2]) / 2, (f.box[1] + f.box[3]) / 2])


def link_tracks(detections: list[list[Face]], min_fraction=0.2) -> list[Track]:
    """Join faces that stay near the same place and size, so people are scored separately."""
    tracks: list[Track] = []
    for i, faces in enumerate(detections):
        free = [t for t in tracks if i not in t.faces]
        for face in faces:
            def cost(t):
                a, b = t.last.size, face.size
                near = np.linalg.norm(_centre(t.last) - _centre(face)) / max(a, b)
                return near if near < 1.2 and 0.5 < a / b < 2 else np.inf
            best = min(free, key=cost, default=None)
            if best is not None and np.isfinite(cost(best)):
                best.faces[i] = face
                free = [t for t in free if t is not best]
            else:
                tracks.append(Track({i: face}))
    need = max(1, round(min_fraction * sum(bool(d) for d in detections)))
    return sorted((t for t in tracks if len(t.faces) >= need), key=lambda t: -len(t.faces))
