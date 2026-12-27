"""Self-blended training fakes, written from the idea in Shiohara & Yamasaki, CVPR 2022.

A face swap pastes one processed face onto another photo, which leaves a blending
boundary and mismatched colour, sharpness and noise. We recreate exactly those traces
by blending a slightly altered copy of a photo back onto itself. The identity never
changes, no face-swap tool is needed, and the detector has to learn the traces
themselves instead of memorising one swap method.
"""
from __future__ import annotations

import cv2
import numpy as np


def jpeg(img, quality: int):
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, int(quality)])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


def down_up(img, factor: float):
    h, w = img.shape[:2]
    small = cv2.resize(img, (max(8, int(w * factor)), max(8, int(h * factor))), interpolation=cv2.INTER_AREA)
    return cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)


def _colour_shift(img, rng, strength=1.0):
    out = img.astype(np.float32)
    out *= rng.uniform(1 - 0.12 * strength, 1 + 0.12 * strength)
    out += rng.uniform(-14, 14, 3) * strength
    mean = out.mean((0, 1), keepdims=True)
    out = (out - mean) * rng.uniform(1 - 0.12 * strength, 1 + 0.12 * strength) + mean
    return np.clip(out, 0, 255).astype(np.uint8)


def _alter(img, rng):
    if rng.random() < 0.85:
        img = _colour_shift(img, rng)
    r = rng.random()
    if r < 0.45:
        img = down_up(img, rng.uniform(0.35, 0.8))
    elif r < 0.75:
        soft = cv2.GaussianBlur(img, (0, 0), 1.5)
        a = rng.uniform(0.4, 1.0)
        img = cv2.addWeighted(img, 1 + a, soft, -a, 0)
    elif r < 0.9:
        img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.6, 1.6))
    return img


def _warp_field(h, w, rng, amplitude, cells):
    field = rng.normal(0, amplitude, (cells, cells, 2)).astype(np.float32)
    return cv2.resize(field, (w, h), interpolation=cv2.INTER_CUBIC)


def face_mask(shape, landmarks, box, rng):
    """Random soft region: whole face, lower face or eye band, irregular in outline."""
    h, w = shape[:2]
    lm = landmarks.astype(np.float32)
    eyes, mouth = lm[:2].mean(0), lm[3:].mean(0)
    size = float(max(box[2] - box[0], box[3] - box[1]))
    angle = np.degrees(np.arctan2(*(lm[1] - lm[0])[::-1]))
    if abs(angle) > 90:
        angle -= np.sign(angle) * 180
    kind = rng.random()
    if kind < 0.7:
        centre, axes = (eyes + mouth) / 2, (0.40 * size, 0.50 * size)
    elif kind < 0.88:
        centre, axes = mouth, (0.32 * size, 0.22 * size)
    else:
        centre, axes = eyes, (0.40 * size, 0.17 * size)
    axes = tuple(int(max(6, a * rng.uniform(0.8, 1.15))) for a in axes)
    mask = np.zeros((h, w), np.float32)
    cv2.ellipse(mask, tuple(int(v) for v in centre), axes, float(angle), 0, 360, 1.0, -1)
    field = _warp_field(h, w, rng, size * 0.035, 6)
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    mask = cv2.remap(mask, gx + field[..., 0], gy + field[..., 1], cv2.INTER_LINEAR)
    mask = cv2.GaussianBlur(mask, (0, 0), size * rng.uniform(0.008, 0.05))
    return mask * rng.choice([0.5, 0.75, 1.0, 1.0, 1.0])


def self_blend(img, landmarks, box, rng):
    h, w = img.shape[:2]
    source, target = img, img
    if rng.random() < 0.5:
        source = _alter(img, rng)
    else:
        target = _alter(img, rng)
    size = max(box[2] - box[0], box[3] - box[1])
    s = rng.uniform(0.96, 1.04)
    dx, dy = rng.uniform(-0.03, 0.03, 2) * size
    m = np.float32([[s, 0, (1 - s) * w / 2 + dx], [0, s, (1 - s) * h / 2 + dy]])
    source = cv2.warpAffine(source, m, (w, h), borderMode=cv2.BORDER_REFLECT)
    mask = face_mask(img.shape, landmarks, box, rng)[..., None]
    return np.clip(source * mask + target * (1 - mask), 0, 255).astype(np.uint8)


def degrade(img, rng):
    """The same random wear for every class, so compression is never the giveaway."""
    if rng.random() < 0.3:
        img = _colour_shift(img, rng, 0.8)
    if rng.random() < 0.35:
        img = down_up(img, rng.uniform(0.4, 0.95))
    if rng.random() < 0.15:
        img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.4, 1.4))
    if rng.random() < 0.15:
        img = np.clip(img + rng.normal(0, rng.uniform(1, 7), img.shape), 0, 255).astype(np.uint8)
    if rng.random() < 0.8:
        img = jpeg(img, rng.integers(45, 99))
    return img
