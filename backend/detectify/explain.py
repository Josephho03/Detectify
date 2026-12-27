"""Heatmaps showing which face regions raised a detector's fake score (Grad-CAM++-style)."""
from __future__ import annotations

import cv2
import numpy as np
import torch

from .models import Detector

REGIONS = ("forehead", "eyes", "nose and cheeks", "mouth and chin")


def grad_cam(model: Detector, x: torch.Tensor) -> np.ndarray:
    """Return an (S, S) map in 0..1 for one prepared input."""
    kept = {}
    hook = model.net.blocks[-1].register_forward_hook(lambda _m, _i, out: kept.update(a=out))
    try:
        with torch.enable_grad():
            logit = model.fake_logit(x[None].requires_grad_(True))
            grads = torch.autograd.grad(logit.sum(), kept["a"])[0]
    finally:
        hook.remove()
    a = kept["a"].detach()
    cam = torch.relu((a * grads.mean((2, 3), keepdim=True)).sum(1))[0].cpu().numpy()
    cam = cv2.resize(cam, (model.size, model.size), interpolation=cv2.INTER_CUBIC).clip(0)
    return cam / cam.max() if cam.max() > 0 else cam


def overlay(rgb: np.ndarray, cam: np.ndarray, size=384) -> np.ndarray:
    face = cv2.resize(rgb, (size, size), interpolation=cv2.INTER_AREA if rgb.shape[0] > size else cv2.INTER_CUBIC)
    heat = cv2.resize(cam.astype(np.float32), (size, size))
    colour = cv2.applyColorMap((heat * 255).astype(np.uint8), cv2.COLORMAP_TURBO)[..., ::-1]
    alpha = (0.6 * heat)[..., None]
    return (face * (1 - alpha) + colour * alpha).astype(np.uint8)


def strongest_region(cam: np.ndarray, region, box) -> str | None:
    """Name the horizontal band of the face holding most of the heat."""
    x0, y0, x1, y1 = region
    ys = (np.arange(cam.shape[0]) + 0.5) / cam.shape[0] * (y1 - y0) + y0
    xs = (np.arange(cam.shape[1]) + 0.5) / cam.shape[1] * (x1 - x0) + x0
    rel = (ys - box[1]) / max(1, box[3] - box[1])
    inside = (xs >= box[0]) & (xs <= box[2])
    heat = [cam[(rel >= lo) & (rel < hi)][:, inside].mean() if ((rel >= lo) & (rel < hi)).any() else 0
            for lo, hi in ((0, 0.25), (0.25, 0.48), (0.48, 0.68), (0.68, 1.0))]
    return REGIONS[int(np.argmax(heat))] if max(heat) > 0 else None
