"""Train the EfficientNet-B0 specialist (real / blended / synthetic).

    python -m training.train_detector --data data/crops --epochs 5
    python -m training.train_detector --data data/crops --init weights/specialist.pth   # learn from more data

Expected layout (made by prepare_crops.py):
    data/crops/train/real, train/synthetic, train/swapped   (swapped: genuine face swaps)
    data/crops/val/...                                      (the same, to pick the best epoch)
Nothing may be shared between train, val and test: use other photos, other people and, for
FaceForensics++, its official split.

Real and fake faces must be framed alike. The first version saw tight portraits only among
the generated faces, and then called 7 in 10 real portraits fake. Mix tight and loose photos
in both classes, and check with training/evaluate.py on photos from another source.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import time
import urllib.request
from pathlib import Path

import numpy as np
import torch
from sklearn.metrics import roc_auc_score
from torch.utils.data import DataLoader

from detectify.models import CLASSES, Specialist
from training.data import BLENDED, REAL, SYNTHETIC, CropDataset

# Noisy-student ImageNet weights, a stronger start than the plain ImageNet ones.
PRETRAINED = ("https://github.com/rwightman/pytorch-image-models/releases/download/"
              "v0.1-weights/tf_efficientnet_b0_ns-c0e6a31c.pth")


def items_for(root: Path):
    real = sorted((root / "real").glob("*.npz"))
    fake = sorted((root / "synthetic").glob("*.npz"))
    swapped = sorted((root / "swapped").glob("*.npz"))  # optional, e.g. from FaceForensics++
    return ([(p, REAL) for p in real] + [(p, BLENDED) for p in real + swapped]
            + [(p, SYNTHETIC) for p in fake])


@torch.no_grad()
def predict(model, loader, device):
    model.eval()
    probs, labels = [], []
    for x, y in loader:
        probs.append(model.class_logits(x.to(device)).float().softmax(1).cpu())
        labels.append(y)
    return torch.cat(probs).numpy(), torch.cat(labels).numpy()


def metrics(probs, labels):
    p = 1 - probs[:, REAL]
    out = {"auc": roc_auc_score(labels != REAL, p), "accuracy": float(((p > 0.5) == (labels != REAL)).mean())}
    for c in (BLENDED, SYNTHETIC):
        m = (labels == REAL) | (labels == c)
        if (labels == c).any():
            out[f"auc_{CLASSES[c]}"] = roc_auc_score(labels[m] == c, p[m])
    return {k: round(float(v), 4) for k, v in out.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("data/crops"))
    ap.add_argument("--out", type=Path, default=Path("weights"))
    ap.add_argument("--epochs", type=int, default=5)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=6e-4)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--init", type=Path, help="continue from these weights instead of starting over")
    ap.add_argument("--keep", type=float, default=0.3, help="with --init: share of the old weights mixed back in, against forgetting")
    ap.add_argument("--full-precision", action="store_true", help="needed on GTX 16xx cards, which fail in half precision")
    a = ap.parse_args()
    random.seed(a.seed); np.random.seed(a.seed); torch.manual_seed(a.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    # Channels-last is faster on CPUs and in half precision, but half as fast on a GTX 16xx card.
    layout = torch.contiguous_format if a.full_precision else torch.channels_last

    train = CropDataset(items_for(a.data / "train"), train=True, seed=a.seed)
    val = CropDataset(items_for(a.data / "val"), train=False, seed=1)
    kw = dict(num_workers=a.workers)
    loader = DataLoader(train, a.batch, shuffle=True, drop_last=True, **kw)
    val_loader = DataLoader(val, 64, **kw)
    counts = np.bincount([l for _, l in train.items], minlength=3)
    print("train", dict(zip(CLASSES, counts.tolist())), "val", len(val), flush=True)

    model, old = Specialist(), None
    if a.init:
        old = {k: v.float() if v.is_floating_point() else v for k, v in torch.load(a.init, map_location="cpu", weights_only=True).items()}
        model.net.load_state_dict(old)
    else:
        # A legacy pickle, so check_hash verifies the file before it is opened.
        state = torch.hub.load_state_dict_from_url(PRETRAINED, map_location="cpu", check_hash=True, weights_only=False)
        print(model.net.load_state_dict({k: v for k, v in state.items() if "classifier" not in k}, strict=False))
    model.to(device).to(memory_format=layout)

    def weights() -> dict[str, torch.Tensor]:
        """What is saved and measured. Averaging with the old weights keeps old skills while adding the new ones."""
        now = {k: v.detach().cpu() for k, v in model.net.state_dict().items()}
        return {k: v * (1 - a.keep) + old[k] * a.keep if old and v.is_floating_point() else v for k, v in now.items()}

    judge = Specialist().to(device)

    head = [p for n, p in model.net.named_parameters() if "classifier" in n]
    body = [p for n, p in model.net.named_parameters() if "classifier" not in n]
    opt = torch.optim.AdamW([{"params": body, "lr": a.lr}, {"params": head, "lr": a.lr * (1 if a.init else 5)}], weight_decay=0.02)
    steps = a.epochs * len(loader)
    warm = max(1, steps // 20)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1, (s + 1) / warm) * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * s / steps))))
    # Real counts as much as both fake classes together, so false alarms stay expensive.
    weight = torch.tensor([1.0, 0.5 * counts[0] / counts[1], 0.5 * counts[0] / max(1, counts[2])])
    loss_fn = torch.nn.CrossEntropyLoss(weight=(weight / weight.mean()).float().to(device), label_smoothing=0.05)
    dtype = torch.float16 if device.type == "cuda" else torch.bfloat16
    half = device.type == "cuda" and not a.full_precision
    scaler = torch.amp.GradScaler(enabled=half)

    a.out.mkdir(exist_ok=True)
    best, history = 0.0, []
    for epoch in range(a.epochs):
        train.epoch = epoch
        model.train()
        if a.init:  # small batches would spoil the statistics it already has
            for m in model.modules():
                if isinstance(m, torch.nn.BatchNorm2d):
                    m.eval()
        t0, total = time.time(), 0.0
        for step, (x, y) in enumerate(loader):
            x = x.to(device, memory_format=layout)
            with torch.autocast(device.type, dtype, enabled=half or device.type == "cpu"):
                logits = model.class_logits(x)
            loss = loss_fn(logits.float(), y.to(device))
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            scaler.step(opt); scaler.update(); sched.step()
            total += loss.item()
            if step % 20 == 0:
                print(f"epoch {epoch + 1} step {step}/{len(loader)} loss {total / (step + 1):.4f} "
                      f"{(step + 1) * a.batch / (time.time() - t0):.1f} img/s", flush=True)
        judge.net.load_state_dict(weights())
        m = metrics(*predict(judge, val_loader, device))
        history.append({"epoch": epoch + 1, "loss": round(total / len(loader), 4), **m})
        print(history[-1], flush=True)
        # Both kinds of fakes count the same, however many of each there are.
        kinds = [v for k, v in m.items() if k.startswith("auc_")]
        if np.mean(kinds) > best:
            best = float(np.mean(kinds))
            torch.save({k: v.detach().cpu().half().contiguous() if v.is_floating_point() else v.cpu()
                        for k, v in weights().items()}, a.out / "specialist.pth")
        (a.out / "training_history.json").write_text(json.dumps(history, indent=2))


if __name__ == "__main__":
    main()
