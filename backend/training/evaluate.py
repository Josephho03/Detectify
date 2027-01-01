"""Set the thresholds on validation faces, then measure everything once on test faces.

    python -m training.evaluate --data data/crops

    data/crops/val/real               sets the limits for photos. Names start with the source: <source>-<photo>_0.npz
    data/crops/val/clips              sets the limits for videos: real clips that were not used for training
    data/crops/val/clips-<detector>   the same for one detector, if it was trained on some of the others.
                                      A detector scores clips it knows too low, which makes the limits too loose.
    data/crops/test/real/<group>      e.g. portraits, videos
    data/crops/test/fake/<group>      e.g. Deepfakes, FaceSwap, ai-portraits

Faces named <clip>_<number>.npz belong to one clip and are averaged, as the app does. Test groups
with several faces per clip count as videos.
Writes weights/calibration.json (used by the app) and weights/evaluation.json (shown in it).
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import torch
from sklearn.metrics import roc_auc_score, roc_curve
from torch.utils.data import DataLoader, Dataset

from detectify.calibration import BUDGET, DEEPFAKE, SUSPICIOUS, Reference
from detectify.models import CLASSES, DETECTORS, load_detector
from training.blending import degrade, jpeg
from training.data import load_crop
from training.train_detector import items_for

WEAR = {
    "as they are": lambda img, rng: img,
    "heavy JPEG compression": lambda img, rng: jpeg(img, 40),
    "half the resolution": lambda img, rng: cv2.resize(img, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA),
    "random wear": degrade,
}


class Faces(Dataset):
    """Loose crops run through a detector's own cropping, exactly as in the app. Items are (file, number, wear)."""

    def __init__(self, items, prepare):
        self.items, self.prepare = items, prepare

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        path, number, wear = self.items[i]
        img, box, _ = load_crop(path)
        h = img.shape[0]
        img = WEAR[wear](img, np.random.default_rng((99, number)))
        box = np.maximum((box * (img.shape[0] / h)).astype(int), 0)
        return self.prepare(img[..., ::-1], box)


@torch.inference_mode()
def score(model, jobs, workers=4, batch=32):
    """One answer per job, where a job is (files, wear). All in one pass, because starting workers is slow."""
    items = [(p, n, wear) for paths, wear in jobs for n, p in enumerate(paths)]
    # The workers get their own copy on the CPU. Sending them the model on the graphics card erases it on Windows.
    loader = DataLoader(Faces(items, DETECTORS[model.name]().prepare), batch, num_workers=workers)
    device = next(model.parameters()).device
    out = []
    for n, x in enumerate(loader):
        out.append(model(x.to(device)).float().cpu().numpy())
        if n % 100 == 0:
            print(f"  {model.name} {n * batch}/{len(items)}", flush=True)
    out = np.concatenate(out)
    if out.std() < 1e-3:
        raise SystemExit(f"{model.name} gave every face the same answer, so something is broken.")
    return np.split(out, np.cumsum([len(paths) for paths, _ in jobs])[:-1])


def clip_of(path):
    return path.stem.rsplit("_", 1)[0]


def by_clip(paths, logits):
    clips = [clip_of(p) for p in paths]
    return np.array([logits[[i for i, c in enumerate(clips) if c == clip]].mean() for clip in dict.fromkeys(clips)])


def share(scores, limit):
    return round(float((scores >= limit).mean()), 4)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("data/crops"))
    ap.add_argument("--weights", type=Path, default=Path("weights"))
    ap.add_argument("--cache", type=Path, help="folder for raw answers; delete it after changing data or weights")
    ap.add_argument("--only", nargs="*", default=["specialist", "ffpp"])
    a = ap.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"

    photos = sorted((a.data / "val" / "real").glob("*.npz"))
    groups = {(kind, d.name): sorted(d.glob("*.npz")) for kind in ("real", "fake")
              for d in sorted((a.data / "test" / kind).iterdir()) if d.is_dir()}
    media = {g: "video" if len({clip_of(p) for p in paths}) < len(paths) else "photo" for g, paths in groups.items()}
    source = np.array([p.stem.split("-")[0] for p in photos])

    refs, scores = {"photo": {}, "video": {}}, {w: {g: [] for g in groups} for w in WEAR}
    detectors = {}
    for name in a.only:
        model = load_detector(name, a.weights, device)
        own = a.data / "val" / f"clips-{name}"
        clips = sorted((own if own.is_dir() else a.data / "val" / "clips").glob("*.npz"))
        worn = ("as they are", "random wear")  # real uploads are both
        sets = {"val photos": photos, own.name: clips, **{"-".join(g): paths for g, paths in groups.items()}}
        jobs = [(s, w) for s in list(sets)[:2] for w in worn] + [(s, w) for w in WEAR for s in list(sets)[2:]]
        answers, file = {}, lambda job: a.cache / name / f"{job[0]}, {job[1]}.npy"
        if a.cache:
            (a.cache / name).mkdir(parents=True, exist_ok=True)
            answers = {job: np.load(file(job)) for job in jobs if file(job).exists()}
        if todo := [job for job in jobs if job not in answers]:
            for job, answer in zip(todo, score(model, [(sets[s], w) for s, w in todo])):
                answers[job] = answer
                if a.cache:
                    np.save(file(job), answer)
        (p1, p2), (c1, c2) = ([answers[s, w] for w in worn] for s in list(sets)[:2])
        refs["photo"][name] = Reference.fit(*(np.r_[p1[source == s], p2[source == s]] for s in np.unique(source)), share=BUDGET[name])
        refs["video"][name] = Reference.fit(np.r_[by_clip(clips, c1), by_clip(clips, c2)], share=BUDGET[name], few=True)
        raw = {}
        for (g, wear) in ((g, w) for w in WEAR for g in groups):
            clip = by_clip(groups[g], answers["-".join(g), wear])
            scores[wear][g].append(np.vectorize(refs[media[g]][name].score)(clip))
            if wear == "as they are":
                raw[g] = clip
        # Fake photos are compared with real photos, fake videos with real videos.
        real = {m: np.concatenate([v for g, v in raw.items() if g[0] == "real" and media[g] == m]) for m in set(media.values())}
        detectors[name] = {"auc": {g[1]: round(float(roc_auc_score(np.r_[np.zeros(len(real[media[g]])), np.ones(len(v))],
                                                                  np.r_[real[media[g]], v])), 4)
                                   for g, v in raw.items() if g[0] == "fake"}}
        print(name, {m: vars(r[name]) for m, r in refs.items()}, detectors[name], flush=True)

    final = {w: {g: np.max(s, axis=0) for g, s in d.items()} for w, d in scores.items()}
    clean = final["as they are"]
    labels = np.concatenate([np.full(len(s), kind == "fake") for (kind, _), s in clean.items()])
    every = np.concatenate(list(clean.values()))
    fpr, tpr, _ = roc_curve(labels, every)
    keep = np.unique(np.linspace(0, len(fpr) - 1, 60).astype(int))
    report = {
        "date": date.today().isoformat(),
        "groups": {g: {"real": kind == "real", "count": len(s), "suspicious_or_higher": share(s, SUSPICIOUS),
                       "likely_fake": share(s, DEEPFAKE)} for (kind, g), s in clean.items()},
        "detectors": detectors,
        "wear": {w: {kind: share(np.concatenate([s for (k, _), s in d.items() if k == kind]), SUSPICIOUS)
                     for kind in ("real", "fake")} for w, d in final.items()},
        "auc": round(float(roc_auc_score(labels, every)), 4),
        "roc": [[round(float(f), 4), round(float(t), 4)] for f, t in zip(fpr[keep], tpr[keep])],
        "training_faces": {CLASSES[c]: n for c, n in sorted(Counter(l for _, l in items_for(a.data / "train")).items())},
    }
    print(json.dumps({k: v for k, v in report.items() if k != "roc"}, indent=1))
    (a.weights / "calibration.json").write_text(json.dumps({m: {n: vars(x) for n, x in r.items()} for m, r in refs.items()}, indent=2) + "\n")
    (a.weights / "evaluation.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
