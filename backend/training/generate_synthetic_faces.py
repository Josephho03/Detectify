"""Generate synthetic training faces with a public StyleGAN2 (FFHQ, 512px) checkpoint.

The faces belong to no real person. Weights: the generator released with GFPGAN.

    python -m training.generate_synthetic_faces --out data/fake_sg2 --count 2500
"""
from __future__ import annotations

import argparse
import hashlib
import math
import urllib.request
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

URL = ("https://github.com/TencentARC/GFPGAN/releases/download/v0.1.0/"
       "StyleGAN2_512_Cmul1_FFHQ_B12G4_scratch_800k.pth")


def _act(x):
    return F.leaky_relu(x, 0.2) * math.sqrt(2)


SHA256 = "05f5d33d79b32a3355cae3ede30e7ee06a90e56c60b1c2efe4ddd0d0e5a2959f"


def load_checkpoint(path: Path) -> dict:
    """The file is a legacy pickle, which can run code when loaded, so check it first."""
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != SHA256:
        raise SystemExit(f"{path} is not the expected checkpoint (sha256 {digest})")
    return torch.load(path, map_location="cpu", weights_only=False)["params_ema"]


class StyleGAN2:
    """Inference-only StyleGAN2 synthesis working directly on the state dict."""

    def __init__(self, checkpoint: Path):
        self.p = load_checkpoint(checkpoint)
        k = torch.tensor([1.0, 3.0, 3.0, 1.0])
        self.blur = (k[None] * k[:, None]) / k.sum() ** 2 * 4
        self.n_up = sum(1 for n in self.p if n.startswith("to_rgbs.") and n.endswith(".bias")
                        and "modulation" not in n)
        self.w_mean = self.mapping(torch.randn(4096, 512, generator=torch.Generator().manual_seed(0))).mean(0)

    def mapping(self, z):
        x = z / z.pow(2).mean(1, keepdim=True).add(1e-8).sqrt()
        for i in range(1, 9):
            w, b = self.p[f"style_mlp.{i}.weight"], self.p[f"style_mlp.{i}.bias"]
            x = _act(F.linear(x, w * 0.01 / math.sqrt(w.shape[1]), b * 0.01))
        return x

    def _modconv(self, x, w, name, demod=True, up=False):
        p = self.p
        weight = p[f"{name}.weight"]  # (1, out, in, k, k)
        _, o, i, k, _ = weight.shape
        b = x.shape[0]
        mw = p[f"{name}.modulation.weight"]
        style = F.linear(w, mw / math.sqrt(mw.shape[1]), p[f"{name}.modulation.bias"])
        weight = weight / math.sqrt(i * k * k) * style.view(b, 1, i, 1, 1)
        if demod:
            weight = weight / weight.pow(2).sum([2, 3, 4], keepdim=True).add(1e-8).sqrt()
        h, wd = x.shape[2:]
        x = x.reshape(1, b * i, h, wd)
        if up:
            weight = weight.transpose(1, 2).reshape(b * i, o, k, k)
            x = F.conv_transpose2d(x, weight, stride=2, groups=b)
            x = x.reshape(b, o, *x.shape[2:])
            return self._filter(F.pad(x, (1, 1, 1, 1)))
        x = F.conv2d(x, weight.reshape(b * o, i, k, k), padding=k // 2, groups=b)
        return x.reshape(b, o, h, wd)

    def _filter(self, x):
        c = x.shape[1]
        return F.conv2d(x, self.blur.expand(c, 1, 4, 4), groups=c)

    def _upsample(self, x):
        b, c, h, w = x.shape
        up = x.new_zeros(b, c, h * 2, w * 2)
        up[:, :, ::2, ::2] = x
        return self._filter(F.pad(up, (2, 1, 2, 1)))

    def _style_conv(self, x, w, name, up=False):
        x = self._modconv(x, w, f"{name}.modulated_conv", up=up)
        x = x + self.p[f"{name}.weight"] * torch.randn(x.shape[0], 1, *x.shape[2:])
        return _act(x + self.p[f"{name}.activate.bias"].view(1, -1, 1, 1))

    def _rgb(self, x, w, name, skip=None):
        y = self._modconv(x, w, f"{name}.modulated_conv", demod=False) + self.p[f"{name}.bias"]
        return y if skip is None else y + self._upsample(skip)

    @torch.inference_mode()
    def __call__(self, z, truncation: float):
        w = self.w_mean + truncation * (self.mapping(z) - self.w_mean)
        x = self.p["constant_input.weight"].expand(z.shape[0], -1, -1, -1)
        x = self._style_conv(x, w, "style_conv1")
        rgb = self._rgb(x, w, "to_rgb1")
        for n in range(self.n_up):
            x = self._style_conv(x, w, f"style_convs.{2 * n}", up=True)
            x = self._style_conv(x, w, f"style_convs.{2 * n + 1}")
            rgb = self._rgb(x, w, f"to_rgbs.{n}", rgb)
        return ((rgb.clamp(-1, 1) + 1) * 127.5).round().byte().permute(0, 2, 3, 1).numpy()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", type=Path, default=Path("data/stylegan2_ffhq512.pth"))
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--count", type=int, default=2500)
    ap.add_argument("--start", type=int, default=0, help="first seed, so runs can be split")
    ap.add_argument("--batch", type=int, default=4)
    a = ap.parse_args()
    if not a.checkpoint.exists():
        a.checkpoint.parent.mkdir(parents=True, exist_ok=True)
        print("Downloading generator..."); urllib.request.urlretrieve(URL, a.checkpoint)
    a.out.mkdir(parents=True, exist_ok=True)
    gan = StyleGAN2(a.checkpoint)
    for s in range(a.start, a.start + a.count, a.batch):
        torch.manual_seed(s)
        rng = np.random.default_rng(s)
        for j, img in enumerate(gan(torch.randn(a.batch, 512), float(rng.uniform(0.5, 1.0)))):
            Image.fromarray(img).save(a.out / f"{s + j:06d}.png")


if __name__ == "__main__":
    main()
