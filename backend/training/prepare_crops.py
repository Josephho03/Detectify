"""Detect faces in a folder of images or videos and save loose square crops plus landmarks.

    python -m training.prepare_crops --src data/real_test --out data/crops/train/real
"""
from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from detectify.faces import FaceDetector, square_crop
from detectify.video import sample_frames

LOOSE_SCALE = 2.0  # room for augmentation and blending; training crops tighter
MAX_SIDE = 480
IMAGES = {".jpg", ".jpeg", ".png", ".webp"}
VIDEOS = {".mp4", ".avi", ".mov", ".mkv"}


def frames_of(path: Path, count: int):
    if path.suffix.lower() in IMAGES:
        return [np.asarray(Image.open(path).convert("RGB"))]
    return [rgb for _, rgb in sample_frames(str(path), count)[1]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--frames", type=int, default=8, help="frames taken from each video")
    ap.add_argument("--min-face", type=int, default=90)
    ap.add_argument("--max-faces", type=int, default=2)
    ap.add_argument("--shard", default="0/1", help="i/n, to split work across processes")
    a = ap.parse_args()
    i, n = map(int, a.shard.split("/"))
    a.out.mkdir(parents=True, exist_ok=True)
    detector = FaceDetector(min_score=0.88)
    files = sorted(p for p in a.src.rglob("*") if p.suffix.lower() in IMAGES | VIDEOS)[i::n]
    saved = 0
    for path in files:
        try:
            frames = frames_of(path, a.frames)
        except (OSError, ValueError):
            continue
        found = [(rgb, face) for rgb in frames for face in detector.detect(rgb, a.max_faces)]
        for k, (rgb, face) in enumerate(found):
            if face.size < a.min_face:
                continue
            crop, (x0, y0, x1, _) = square_crop(rgb, face.box, LOOSE_SCALE)
            scale = min(1.0, MAX_SIDE / (x1 - x0))
            if scale < 1:
                side = round((x1 - x0) * scale)
                crop = cv2.resize(crop, (side, side), interpolation=cv2.INTER_AREA)
            offset = np.array([x0, y0])
            np.savez(a.out / f"{path.stem}_{k}.npz", image=cv2.imencode(".png", crop[..., ::-1])[1],
                     box=(np.array(face.box).reshape(2, 2) - offset).ravel() * scale,
                     landmarks=(face.landmarks - offset) * scale)
            saved += 1
    print(f"{saved} crops from {len(files)} files")


if __name__ == "__main__":
    main()
