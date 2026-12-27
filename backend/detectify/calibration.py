"""Turn raw detector outputs into comparable scores.

Raw outputs are not comparable between networks, and a sigmoid of 0.9 does not mean
"90% likely fake". Instead each detector is measured on real photos it never saw:

    score 0.10  typical (median) real photo
    score 0.50  suspicious: about 5% of real faces reach this on any detector
    score 0.80  deepfake:   about 1% of real faces reach this on any detector

The final score is the highest one, because each detector covers a different kind of
manipulation: silence from the others is not evidence of authenticity. Taking the highest
also adds up the false alarms, so the detectors share one false-alarm budget.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

SUSPICIOUS, DEEPFAKE = 0.5, 0.8
BUDGET = {"specialist": 0.6, "ffpp": 0.2, "dfdc": 0.2}  # share of the 5% and 1% allowances


@dataclass(frozen=True)
class Reference:
    median: float
    suspicious: float
    deepfake: float

    @classmethod
    def fit(cls, real_logits, share: float = 1.0) -> "Reference":
        median, low, high = np.quantile(np.asarray(real_logits, float), [0.5, 1 - 0.05 * share, 1 - 0.01 * share])
        low = max(low, median + 1e-3)
        return cls(float(median), float(low), float(max(high, low + 1e-3)))

    def score(self, logit: float) -> float:
        span = max(self.deepfake - self.suspicious, 0.5)
        xs = [self.median - 2 * (self.suspicious - self.median), self.median,
              self.suspicious, self.deepfake, self.deepfake + 2 * span]
        return float(np.interp(logit, xs, [0.01, 0.10, SUSPICIOUS, DEEPFAKE, 0.99]))


def fuse(scores: dict[str, float]) -> float:
    return max(scores.values())


def verdict(score: float) -> str:
    return "deepfake" if score >= DEEPFAKE else "suspicious" if score >= SUSPICIOUS else "authentic"


def load(path: Path) -> dict[str, Reference]:
    data = json.loads(path.read_text())
    return {name: Reference(**ref) for name, ref in data["detectors"].items()}
