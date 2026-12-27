"""Download the two pretrained detectors, verify them, and convert them.

    python scripts/download_weights.py

The published files are old-style pickles, which can run code when loaded. They are
only opened after their SHA-256 matches, and are re-saved as plain half-precision tensors.
"""
from __future__ import annotations

import hashlib
import sys
import tempfile
import urllib.request
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from detectify.models import DfdcB7, FFppB4  # noqa: E402

WEIGHTS = Path(__file__).resolve().parent.parent / "weights"
SOURCES = {
    "ffpp": (FFppB4,
             "https://github.com/SCLBD/DeepfakeBench/releases/download/v1.0.1/effnb4_best.pth",
             "74cbd82d7be1bf5e6adec717824274a95b4509b02e1e78401608d32b3cbeaf0f"),
    "dfdc": (DfdcB7,
             "https://github.com/selimsef/dfdc_deepfake_challenge/releases/download/0.0.1/"
             "final_111_DeepFakeClassifier_tf_efficientnet_b7_ns_0_36",
             "9db77ab9318863e2f8ab287c8eb83c2232584b82dc2fb41f1d614ddd7900cccb"),
}


def install(name: str, source: Path):
    cls, _, sha = SOURCES[name]
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != sha:
        raise SystemExit(f"{name}: checksum mismatch ({digest}); refusing to load it")
    state = cls.convert(torch.load(source, map_location="cpu", weights_only=False))
    cls().net.load_state_dict(state)  # fails loudly if anything is missing
    half = {k: v.half() if v.is_floating_point() else v for k, v in state.items()}
    torch.save(half, WEIGHTS / f"{name}.pth")


def main():
    WEIGHTS.mkdir(exist_ok=True)
    for name, (_, url, _) in SOURCES.items():
        if (WEIGHTS / f"{name}.pth").exists():
            print(f"{name}: already installed")
            continue
        print(f"{name}: downloading {url}")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "weights"
            urllib.request.urlretrieve(url, path)
            install(name, path)
        print(f"{name}: ready")


if __name__ == "__main__":
    main()
