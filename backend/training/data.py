"""Training and evaluation datasets built from the crops made by prepare_crops.py."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import torch
from torch.utils.data import Dataset

from detectify.faces import square_crop
from detectify.models import CROP_SCALE, SPECIALIST_SIZE, to_tensor
from training.blending import degrade, self_blend

REAL, BLENDED, SYNTHETIC = 0, 1, 2


def load_crop(path: Path):
    with np.load(path) as d:
        return cv2.imdecode(d["image"], cv2.IMREAD_COLOR), d["box"].astype(int), d["landmarks"]


class CropDataset(Dataset):
    """Items are (crop file, class). BLENDED items in real/ are blended on the fly; those in swapped/ are used as they are."""

    def __init__(self, items, train: bool, seed: int = 0, wear: bool = True):
        self.items, self.train, self.seed, self.wear = items, train, seed, wear
        self.epoch = 0

    def __len__(self):
        return len(self.items)

    def bgr(self, i) -> tuple[np.ndarray, int]:
        path, label = self.items[i]
        rng = np.random.default_rng((self.seed, self.epoch if self.train else 0, i))
        img, box, lm = load_crop(path)
        if label == BLENDED and path.parent.name == "real":
            img = self_blend(img, lm, box, rng)
        scale = rng.uniform(1.15, 1.75) if self.train else CROP_SCALE
        if self.train:
            jitter = rng.uniform(-0.06, 0.06, 2) * (box[2] - box[0])
            box = box + np.tile(jitter, 2).astype(int)
        img, _ = square_crop(img, box, scale)
        if self.wear:
            img = degrade(img, rng)
        if self.train and rng.random() < 0.5:
            img = img[:, ::-1]
        return img, label

    def __getitem__(self, i):
        img, label = self.bgr(i)
        return to_tensor(img[..., ::-1], SPECIALIST_SIZE), torch.tensor(label)
