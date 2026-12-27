"""The three detectors and the preprocessing each one was trained with.

- specialist  EfficientNet-B0, trained in this repo. Classes: real, blended, synthetic.
- ffpp        EfficientNet-B4 from DeepfakeBench, trained on FaceForensics++ (c23).
- dfdc        EfficientNet-B7 from the winning DFDC entry (Seferbekov, 2020).

Every detector takes an RGB frame plus a face box and returns P(manipulated).
"""
from __future__ import annotations

import re
from pathlib import Path

import cv2
import numpy as np
import timm
import torch
import torch.nn as nn

from .faces import crop_with_margin, square_crop

SPECIALIST_ARCH = "tf_efficientnet_b0"
SPECIALIST_SIZE = 224
CROP_SCALE = 1.4
CLASSES = ("real", "blended", "synthetic")

IMAGENET = ((0.485, 0.456, 0.406), (0.229, 0.224, 0.225))
HALF = ((0.5,) * 3, (0.5,) * 3)


def to_tensor(rgb: np.ndarray, size: int, norm=IMAGENET) -> torch.Tensor:
    if rgb.shape[:2] != (size, size):
        interp = cv2.INTER_AREA if rgb.shape[0] > size else cv2.INTER_CUBIC
        rgb = cv2.resize(rgb, (size, size), interpolation=interp)
    x = torch.from_numpy(np.ascontiguousarray(rgb)).permute(2, 0, 1).float() / 255
    mean, std = (torch.tensor(v).view(3, 1, 1) for v in norm)
    return (x - mean) / std


class Detector(nn.Module):
    name: str
    size: int
    norm = IMAGENET

    def crop(self, rgb: np.ndarray, box) -> tuple[np.ndarray, tuple[int, int, int, int]]:
        """Return the model's view of the face and the image region it came from."""
        raise NotImplementedError

    def prepare(self, rgb: np.ndarray, box) -> torch.Tensor:
        return to_tensor(self.crop(rgb, box)[0], self.size, self.norm)

    def fake_logit(self, x: torch.Tensor) -> torch.Tensor:
        raise NotImplementedError

    def forward(self, x):
        return self.fake_logit(x)


class Specialist(Detector):
    name, size = "specialist", SPECIALIST_SIZE

    def __init__(self):
        super().__init__()
        self.net = timm.create_model(SPECIALIST_ARCH, num_classes=len(CLASSES), drop_rate=0.3, drop_path_rate=0.1)

    def crop(self, rgb, box):
        return square_crop(rgb, box, CROP_SCALE)

    def class_logits(self, x):
        return self.net(x)

    def fake_logit(self, x):
        z = self.net(x)
        return torch.logsumexp(z[:, 1:], 1) - z[:, 0]


class FixedPadConv(nn.Conv2d):
    """Strided convolution with constant (left/top, right/bottom) padding."""

    pad = (0, 0)

    def forward(self, x):
        a, b = self.pad
        return self._conv_forward(nn.functional.pad(x, (a, b, a, b)), self.weight, self.bias)


class FFppB4(Detector):
    name, size, norm = "ffpp", 256, HALF

    def __init__(self):
        super().__init__()
        self.net = timm.create_model("tf_efficientnet_b4", num_classes=2)
        # DeepfakeBench swapped the stem for an unpadded convolution.
        self.net.conv_stem = nn.Conv2d(3, 48, 3, stride=2, bias=False)
        # efficientnet_pytorch fixes "same" padding for 380px input whatever the real size
        # is; timm adapts it. Reproduce the padding the weights were trained with.
        for stage, pad in {1: (0, 1), 2: (2, 2), 3: (0, 1), 5: (1, 2)}.items():
            conv = self.net.blocks[stage][0].conv_dw
            conv.__class__, conv.padding, conv.pad = FixedPadConv, (0, 0), pad

    def crop(self, rgb, box):
        return square_crop(rgb, box, 1.3)

    def fake_logit(self, x):
        z = self.net(x)
        return z[:, 1] - z[:, 0]

    @staticmethod
    def convert(state: dict) -> dict:
        """Rename efficientnet_pytorch parameters to their timm equivalents."""
        reference = timm.create_model("tf_efficientnet_b4", num_classes=2)
        order = [f"blocks.{s}.{b}" for s, stage in enumerate(reference.blocks) for b in range(len(stage))]
        top = {"_conv_stem": "conv_stem", "_bn0": "bn1", "_conv_head": "conv_head", "_bn1": "bn2"}
        inner = {"_expand_conv": "conv_pw", "_bn0": "bn1", "_depthwise_conv": "conv_dw", "_bn1": "bn2",
                 "_se_reduce": "se.conv_reduce", "_se_expand": "se.conv_expand",
                 "_project_conv": "conv_pwl", "_bn2": "bn3"}
        first = {**inner, "_bn1": "bn1", "_project_conv": "conv_pw", "_bn2": "bn2"}  # stage 0 has no expansion
        out = {}
        for key, value in state.items():
            key = key.removeprefix("backbone.").removeprefix("efficientnet.")
            if m := re.match(r"_blocks\.(\d+)\.(\w+)\.(.+)", key):
                block = order[int(m[1])]
                names = first if block.startswith("blocks.0.") else inner
                out[f"{block}.{names[m[2]]}.{m[3]}"] = value
            elif key.startswith("last_layer."):
                out["classifier." + key.split(".", 1)[1]] = value
            else:
                head, rest = key.split(".", 1)
                out[f"{top[head]}.{rest}"] = value
        return out


class DfdcB7(Detector):
    name, size = "dfdc", 380

    def __init__(self):
        super().__init__()
        self.net = timm.create_model("tf_efficientnet_b7", num_classes=1)

    def crop(self, rgb, box):
        crop, (x0, y0) = crop_with_margin(rgb, box, 1 / 3)
        return crop, (x0, y0, x0 + crop.shape[1], y0 + crop.shape[0])

    def prepare(self, rgb, box):
        crop, _ = self.crop(rgb, box)
        h, w = crop.shape[:2]
        k = self.size / max(h, w)
        crop = cv2.resize(crop, (max(1, int(w * k)), max(1, int(h * k))),
                          interpolation=cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA)
        canvas = np.zeros((self.size, self.size, 3), np.uint8)
        y, x = (self.size - crop.shape[0]) // 2, (self.size - crop.shape[1]) // 2
        canvas[y : y + crop.shape[0], x : x + crop.shape[1]] = crop
        return to_tensor(canvas, self.size, self.norm)

    def fake_logit(self, x):
        return self.net(x)[:, 0]

    @staticmethod
    def convert(checkpoint: dict) -> dict:
        out = {}
        for key, value in checkpoint["state_dict"].items():
            key = key.removeprefix("module.")
            if key.startswith("encoder.classifier."):
                continue
            out[key.replace("encoder.", "", 1) if key.startswith("encoder.") else key.replace("fc.", "classifier.")] = value
        return out


DETECTORS = {c.name: c for c in (Specialist, FFppB4, DfdcB7)}


def load_detector(name: str, weights_dir: Path, device="cpu") -> Detector:
    """Load converted weights (plain tensors, safe to unpickle)."""
    model = DETECTORS[name]()
    state = torch.load(weights_dir / f"{name}.pth", map_location="cpu", weights_only=True)
    model.net.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in state.items()})
    return model.eval().to(device)
