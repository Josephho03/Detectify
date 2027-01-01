"""End-to-end analysis of one image or video."""
from __future__ import annotations

import logging
import threading
import time
from pathlib import Path

import numpy as np
import torch

from . import calibration, explain, forensics, video
from .faces import FaceDetector
from .models import CLASSES, DETECTORS, load_detector

log = logging.getLogger("detectify")
WEIGHTS = Path(__file__).resolve().parent.parent / "weights"
MIN_RELIABLE_FACE = 64

ABOUT = {
    "specialist": "Blending & synthetic-face detector",
    "ffpp": "Face-swap detector (FaceForensics++)",
}
TITLES = {
    "deepfake": ("Likely manipulated", "At least one detector scored this at a level that only about 1 in 100 real faces reaches."),
    "suspicious": ("Suspicious", "This scored above the normal range for real faces, but not high enough for a firm call. Check it another way."),
    "authentic": ("No manipulation found", "Every detector scored this in the normal range for real faces. That lowers the risk but is not proof."),
    "no_face": ("No face to analyse", "The detectors only examine faces, and none was found. This is not a judgement on the media."),
}


class Pipeline:
    def __init__(self, weights: Path = WEIGHTS, device: str | None = None):
        self.device = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))
        self.faces = FaceDetector()
        references = calibration.load(weights / "calibration.json")
        self.models, self.references = {}, references
        for name in DETECTORS:
            if name in references["photo"] and (weights / f"{name}.pth").exists():
                self.models[name] = load_detector(name, weights, self.device)
        if not self.models:
            raise RuntimeError(f"No detector weights in {weights}. See backend/README.md.")
        self.missing = [n for n in DETECTORS if n not in self.models]
        if self.missing:
            log.warning("Running without %s. Run scripts/download_weights.py.", ", ".join(self.missing))
        self.lock = threading.Lock()  # one inference at a time keeps memory bounded

    # ---- model calls -------------------------------------------------------------

    @torch.inference_mode()
    def _logits(self, name: str, crops: list[tuple[np.ndarray, tuple]], batch=8) -> np.ndarray:
        model, out = self.models[name], []
        for i in range(0, len(crops), batch):
            x = torch.stack([model.prepare(rgb, box) for rgb, box in crops[i : i + batch]]).to(self.device)
            out.append(model(x).float().cpu())
        return torch.cat(out).numpy()

    @torch.inference_mode()
    def _kind(self, crops) -> dict[str, float]:
        """Which class the specialist prefers, averaged over crops."""
        model = self.models["specialist"]
        x = torch.stack([model.prepare(rgb, box) for rgb, box in crops]).to(self.device)
        return dict(zip(CLASSES, model.class_logits(x).float().softmax(1).mean(0).cpu().tolist()))

    def _explain(self, rgb, box, scores: dict[str, float]) -> dict:
        """Heatmap from whichever detector was most convinced."""
        name = max(scores, key=scores.get)
        model = self.models[name]
        cam = explain.grad_cam(model, model.prepare(rgb, box).to(self.device))
        crop, region = model.crop(rgb, box)
        image = explain.overlay(crop, cam)
        return {"heatmap": forensics.to_data_url(image), "heatmap_detector": ABOUT[name],
                "region": explain.strongest_region(cam, region, box)}

    # ---- assembling results --------------------------------------------------------

    def _subject(self, scores: dict[str, float]) -> dict:
        total = calibration.fuse(scores)
        return {
            "score": round(total, 4),
            "verdict": calibration.verdict(total),
            "detectors": [{"id": n, "name": ABOUT[n], "score": round(s, 4), "verdict": calibration.verdict(s)}
                          for n, s in scores.items()],
        }

    @staticmethod
    def _reasons(subject: dict, notes: list[str]) -> list[str]:
        reasons = []
        for d in subject["detectors"]:
            if d["verdict"] == "deepfake":
                reasons.append(f"{d['name']}: far above the normal range for real faces.")
            elif d["verdict"] == "suspicious":
                reasons.append(f"{d['name']}: above the normal range for real faces.")
        if not reasons:
            reasons.append("Every detector scored in the normal range for real faces.")
        flagged = subject["verdict"] != "authentic"
        kind = subject.get("kind")
        if flagged and kind and max(kind, key=kind.get) != "real":
            reasons.append("The traces look most like a fully AI-generated face." if kind["synthetic"] > kind["blended"]
                           else "The traces look most like one face blended onto another photo.")
        if flagged and subject.get("region"):
            reasons.append(f"The strongest evidence is around the {subject['region']}.")
        return reasons + notes

    def _result(self, media: str, start: float, subjects: list[dict], notes: list[str], **extra) -> dict:
        if subjects:
            top = max(subjects, key=lambda s: s["score"])
            score, label, reasons = top["score"], top["verdict"], self._reasons(top, notes)
        else:
            score, label, reasons = None, "no_face", notes
        title, message = TITLES[label]
        return {"media": media, "verdict": label, "title": title, "message": message, "score": score,
                "reasons": reasons, "faces": subjects, "detectors_used": list(self.models),
                "detectors_missing": self.missing, "processing_time": round(time.time() - start, 2), **extra}

    # ---- public API ------------------------------------------------------------------

    def analyse_image(self, raw: bytes, max_pixels=50_000_000) -> dict:
        start = time.time()
        image, rgb = forensics.decode(raw, max_pixels)
        meta = forensics.metadata(image, raw)
        notes, subjects = [], []
        with self.lock:
            faces = self.faces.detect(rgb)
            if faces:
                crops = [(rgb, f.box) for f in faces]
                logits = {n: self._logits(n, crops) for n in self.models}
                for i, face in enumerate(faces):
                    scores = {n: self.references["photo"][n].score(logits[n][i]) for n in self.models}
                    subject = {**self._subject(scores), "box": list(face.box)}
                    if "specialist" in self.models:
                        subject["kind"] = self._kind([crops[i]])
                    if i < 4:
                        subject.update(self._explain(rgb, face.box, scores))
                    if face.size < MIN_RELIABLE_FACE:
                        subject["low_resolution"] = True
                    subjects.append(subject)
        if any(s.get("low_resolution") for s in subjects):
            notes.append("One or more faces are very small, so their scores are less reliable.")
        if meta["editor_detected"]:
            notes.append(f"Metadata says the file was saved with {meta['editor_detected']}. Editing alone does not mean it is fake.")
        if meta["has_content_credentials"]:
            notes.append("The file carries Content Credentials (C2PA). Verify them at contentcredentials.org/verify.")
        result = self._result("image", start, subjects, notes, metadata=meta,
                              ela=forensics.to_data_url(forensics.error_level(rgb)))
        if meta["ai_label"]:  # a declared label outranks any model
            result.update(verdict="deepfake", title="Labelled as AI-generated", score=max(result["score"] or 0, 0.99),
                          message="The file itself carries a label or data left by an AI image generator.",
                          reasons=[meta["ai_label"] + "."] + result["reasons"])
        return result

    def analyse_video(self, path: str, frames=16) -> dict:
        start = time.time()
        info, sampled = video.sample_frames(path, frames)
        with self.lock:
            tracks = video.link_tracks([self.faces.detect(rgb, 4) for _, rgb in sampled])[:3]
            subjects = []
            for track in tracks:
                order = sorted(track.faces)
                crops = [(sampled[i][1], track.faces[i].box) for i in order]
                scores, per_frame = {}, np.zeros(len(order))
                for name in self.models:
                    logits, reference = self._logits(name, crops), self.references["video"][name]
                    # Averaging before calibration stops one odd frame from deciding the video.
                    scores[name] = reference.score(float(logits.mean()))
                    for j, value in enumerate(logits):
                        per_frame[j] = max(per_frame[j], reference.score(float(value)))
                worst = int(per_frame.argmax())
                subject = {**self._subject(scores), "box": list(track.faces[order[worst]].box),
                           "timeline": [{"time": round(sampled[i][0], 2), "score": round(float(s), 4)}
                                        for i, s in zip(order, per_frame)],
                           "peak_time": round(sampled[order[worst]][0], 2)}
                if "specialist" in self.models:
                    subject["kind"] = self._kind(crops[:8])
                subject.update(self._explain(*crops[worst], scores))
                subjects.append(subject)
        notes = []
        if subjects and max(len(s["timeline"]) for s in subjects) < 4:
            notes.append("A face was visible in only a few frames, so this result is less reliable.")
        return self._result("video", start, subjects, notes, video=info)
