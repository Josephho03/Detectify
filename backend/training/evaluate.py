"""Calibrate the detectors on validation data, then measure them once on test data.

    python -m training.evaluate --data data/crops
    python -m training.evaluate --data data/crops --v1 models/image/image_model.pth

Writes weights/calibration.json (used by the API) and weights/evaluation.json (shown in
the app). `--v1` also scores the original Detectify image model on the same test faces.
Extra test sets go in data/crops/extra/<name>/ (fake faces, made by prepare_crops.py).
"""
from __future__ import annotations

import argparse
import json
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import torch
from sklearn.metrics import roc_auc_score, roc_curve
from torch.utils.data import DataLoader, Dataset

from detectify.calibration import BUDGET, DEEPFAKE, SUSPICIOUS, Reference
from detectify.models import CLASSES, DETECTORS, load_detector, to_tensor
from training.blending import degrade, jpeg, self_blend
from training.data import BLENDED, REAL, SYNTHETIC, load_crop
from training.train_detector import items_for, split_validation

WEAR = {
    "clean": lambda img, rng: img,
    "random wear": degrade,
    "JPEG quality 40": lambda img, rng: jpeg(img, 40),
    "half resolution": lambda img, rng: cv2.resize(img, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA),
}


class Faces(Dataset):
    """Loose crops run through each detector's own cropping, exactly as in the API."""

    def __init__(self, items, prepare, wear="random wear", seed=99):
        self.items, self.prepare, self.wear, self.seed = items, prepare, wear, seed

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        path, label = self.items[i]
        rng = np.random.default_rng((self.seed, i))
        img, box, lm = load_crop(path)
        if label == BLENDED and path.parent.name == "real":
            img = self_blend(img, lm, box, rng)
        h = img.shape[0]
        img = WEAR[self.wear](img, rng)
        box = (box * (img.shape[0] / h)).astype(int)
        return self.prepare(img[..., ::-1], np.maximum(box, 0))


@torch.inference_mode()
def score(model, items, wear="random wear", workers=2, batch=16):
    loader = DataLoader(Faces(items, model.prepare, wear), batch, num_workers=workers)
    device = next(model.parameters()).device
    return np.concatenate([model(x.to(device)).float().cpu().numpy() for x in loader])


class V1(torch.nn.Module):
    """The first Detectify image model. It saw the whole picture, squashed to 380x380."""

    def __init__(self, path: Path):
        super().__init__()
        from torchvision.models import efficientnet_b4
        self.net = efficientnet_b4()
        nn = torch.nn
        self.net.classifier = nn.Sequential(nn.Dropout(0.5), nn.Linear(1792, 256), nn.BatchNorm1d(256),
                                            nn.ReLU(), nn.Dropout(0.3), nn.Linear(256, 1))
        state = torch.load(path, map_location="cpu", weights_only=True)
        self.net.load_state_dict({k.removeprefix("backbone."): v for k, v in state.items()})
        self.eval()

    @staticmethod
    def prepare(rgb, box):
        return to_tensor(rgb, 380)

    def forward(self, x):
        return -self.net(x)[:, 0]  # v1 used 1 = real


def auc(scores, labels, positive):
    m = (labels == REAL) | (labels == positive)
    return round(float(roc_auc_score(labels[m] == positive, scores[m])), 4)


def rates(final, labels):
    out = {}
    for c in np.unique(labels):
        s = final[labels == c]
        out[CLASSES[c]] = {"count": int(len(s)), "flagged_suspicious": round(float((s >= SUSPICIOUS).mean()), 4),
                           "flagged_deepfake": round(float((s >= DEEPFAKE).mean()), 4)}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("data/crops"))
    ap.add_argument("--weights", type=Path, default=Path("weights"))
    ap.add_argument("--v1", type=Path)
    ap.add_argument("--cache", type=Path, help="folder for raw scores; delete it after changing data or weights")
    ap.add_argument("--only", nargs="*", default=list(DETECTORS))
    a = ap.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"

    val, test = split_validation(items_for(a.data / "heldout"))
    y_test = np.array([l for _, l in test])
    val_real = [i for i in val if i[1] == REAL]
    extras = {d.name: [(p, SYNTHETIC) for p in sorted(d.glob("*.npz"))]
              for d in sorted((a.data / "extra").glob("*")) if d.is_dir()}

    refs, test_scores, extra_scores, detectors = {}, {}, {}, {}
    for name in a.only:
        if not (a.weights / f"{name}.pth").exists():
            print(f"{name}: no weights, skipped")
            continue
        model = load_detector(name, a.weights, device)

        def run(items, wear="random wear", tag=""):
            file = a.cache / f"{name}-{tag}-{wear}.npy" if a.cache else None
            if file and file.exists():
                return np.load(file)
            out = score(model, items, wear)
            if file:
                a.cache.mkdir(parents=True, exist_ok=True)
                np.save(file, out)
            return out

        # Calibrate on worn and clean copies: real uploads are both.
        refs[name] = ref = Reference.fit(
            np.concatenate([run(val_real, w, "val") for w in ("random wear", "clean")]), BUDGET[name])
        raw = run(test, tag="test")
        calibrated = np.vectorize(ref.score)
        test_scores[name] = calibrated(raw)
        detectors[name] = {"auc_blended": auc(raw, y_test, BLENDED), "auc_synthetic": auc(raw, y_test, SYNTHETIC)}
        extra_scores[name] = {k: calibrated(run(v, tag=k)) for k, v in extras.items()}
        if name == "specialist":
            robustness = {}
            for wear in WEAR:
                r = run(test, wear, "test")
                robustness[wear] = {"auc_blended": auc(r, y_test, BLENDED), "auc_synthetic": auc(r, y_test, SYNTHETIC)}
            detectors[name]["robustness"] = robustness
        print(name, detectors[name], flush=True)

    final = np.max(list(test_scores.values()), axis=0)
    fpr, tpr, _ = roc_curve(y_test != REAL, final)
    keep = np.unique(np.linspace(0, len(fpr) - 1, 60).astype(int))
    report = {
        "date": date.today().isoformat(),
        "detectors": detectors,
        "ensemble": {"auc": round(float(roc_auc_score(y_test != REAL, final)), 4),
                     "auc_blended": auc(final, y_test, BLENDED), "auc_synthetic": auc(final, y_test, SYNTHETIC),
                     "rates": rates(final, y_test),
                     "roc": [[round(float(f), 4), round(float(t), 4)] for f, t in zip(fpr[keep], tpr[keep])]},
        "extra": {},
    }
    for k in extras:
        s = np.max([extra_scores[n][k] for n in extra_scores], axis=0)
        report["extra"][k] = {"count": len(s), "flagged_suspicious": round(float((s >= SUSPICIOUS).mean()), 4),
                              "flagged_deepfake": round(float((s >= DEEPFAKE).mean()), 4)}
    if a.v1:
        raw = score(V1(a.v1).to(device), test)
        report["v1"] = {"auc_blended": auc(raw, y_test, BLENDED), "auc_synthetic": auc(raw, y_test, SYNTHETIC)}
    history = a.weights / "training_history.json"
    if history.exists():
        report["training"] = {"history": json.loads(history.read_text()),
                              "faces": {CLASSES[c]: sum(l == c for _, l in items_for(a.data / "train")) for c in range(3)}}
    print(json.dumps({k: v for k, v in report.items() if k != "training"}, indent=1)[:3000])
    (a.weights / "calibration.json").write_text(json.dumps({"detectors": {n: vars(r) for n, r in refs.items()}}, indent=2))
    (a.weights / "evaluation.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
