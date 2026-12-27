"""Turn raw detector outputs into comparable scores.

Raw outputs are not comparable between networks, and a sigmoid of 0.9 does not mean
"90% likely fake". Instead each detector is measured on real photos it never saw:

    score 0.10  typical (median) real photo
    score 0.50  only 5% of real photos score this high   -> suspicious
    score 0.80  only 1% of real photos score this high   -> deepfake

The final score is the highest one, because each detector covers a different kind of
manipulation: silence from the others is not evidence of authenticity.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

SUSPICIOUS, DEEPFAKE = 0.5, 0.8


@dataclass(frozen=True)
class Reference:
    median: float
    fpr5: float
    fpr1: float

    @classmethod
    def fit(cls, real_logits) -> "Reference":
        q50, q95, q99 = np.quantile(np.asarray(real_logits, float), [0.5, 0.95, 0.99])
        return cls(float(q50), float(max(q95, q50 + 1e-3)), float(max(q99, q95 + 1e-3)))

    def score(self, logit: float) -> float:
        span = max(self.fpr1 - self.fpr5, 0.5)
        xs = [self.median - 2 * (self.fpr5 - self.median), self.median, self.fpr5, self.fpr1, self.fpr1 + 2 * span]
        return float(np.interp(logit, xs, [0.01, 0.10, SUSPICIOUS, DEEPFAKE, 0.99]))


def fuse(scores: dict[str, float]) -> float:
    return max(scores.values())


def verdict(score: float) -> str:
    return "deepfake" if score >= DEEPFAKE else "suspicious" if score >= SUSPICIOUS else "authentic"


def load(path: Path) -> dict[str, Reference]:
    data = json.loads(path.read_text())
    return {name: Reference(**ref) for name, ref in data["detectors"].items()}
