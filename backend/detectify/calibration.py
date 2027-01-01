"""Turn raw detector outputs into comparable scores.

Raw outputs are not comparable between networks, and a sigmoid of 0.9 does not mean
"90% likely fake". Instead each detector is measured on real photos it never saw:

    score 0.10  typical (median) real photo
    score 0.50  suspicious: about 5% of real faces reach this on any detector
    score 0.80  deepfake:   about 1% of real faces reach this on any detector

The final score is the highest one, because each detector covers a different kind of
manipulation: silence from the others is not evidence of authenticity. Taking the highest
also adds up the false alarms, so the detectors share one false-alarm budget.

Photos and videos have their own references. A video is judged on the average of its frames,
which varies less than a single photo, so the same limits would let most fake videos through.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from statistics import NormalDist

import numpy as np

SUSPICIOUS, DEEPFAKE = 0.5, 0.8
BUDGET = {"specialist": 0.6, "ffpp": 0.4}  # share of the 5% and 1% allowances


@dataclass(frozen=True)
class Reference:
    median: float
    suspicious: float
    deepfake: float

    @classmethod
    def fit(cls, *sources, share: float = 1.0, few: bool = False) -> "Reference":
        """`sources` are raw outputs for different kinds of real media. The strictest kind sets the limits.

        With `few` samples the highest 1% is mostly luck. The limits are then at least as far out
        as on a normal curve with the same spread.
        """
        at = [1 - 0.05 * share, 1 - 0.01 * share]
        points = [np.quantile(np.asarray(s, float), [0.5, *at]) for s in sources]
        if few:
            for p, s in zip(points, sources):
                spread = (np.quantile(s, 0.95) - p[0]) / NormalDist().inv_cdf(0.95)
                p[1:] = np.maximum(p[1:], [p[0] + NormalDist().inv_cdf(q) * spread for q in at])
        median, low, high = np.mean([p[0] for p in points]), max(p[1] for p in points), max(p[2] for p in points)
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


def load(path: Path) -> dict[str, dict[str, Reference]]:
    """References by media ("photo" or "video") and detector."""
    return {media: {name: Reference(**ref) for name, ref in refs.items()}
            for media, refs in json.loads(path.read_text()).items()}
