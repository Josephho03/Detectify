"""The browser runs converted copies of the detectors. They must give the same answers."""
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
import pytest
import torch

from detectify import calibration
from detectify.faces import FaceDetector
from detectify.models import load_detector
from detectify.pipeline import WEIGHTS

WEB = Path(__file__).resolve().parents[2] / "public" / "engine" / "models"
SAMPLES = sorted((Path(__file__).parent / "samples").glob("*.jpg"))


@pytest.mark.parametrize("name", ["specialist", "ffpp"])
def test_browser_model_scores_like_the_original(name):
    if not (WEIGHTS / f"{name}.pth").exists():
        pytest.skip("weights not installed")
    model, finder = load_detector(name, WEIGHTS), FaceDetector()
    web = ort.InferenceSession(str(WEB / f"{name}.onnx"), providers=["CPUExecutionProvider"])
    score = calibration.load(WEIGHTS / "calibration.json")["photo"][name].score
    for path in SAMPLES:
        rgb = cv2.cvtColor(cv2.imread(str(path)), cv2.COLOR_BGR2RGB)
        x = model.prepare(rgb, finder.detect(rgb, 1)[0].box)[None]
        with torch.inference_mode():
            want = float(model(x)[0])
        logit, heat, classes = web.run(["logit", "heat", "classes"], {"face": x.numpy()})
        assert score(float(logit[0])) == pytest.approx(score(want), abs=0.01)
        assert heat.min() >= 0 and heat.max() > 0 and np.isclose(classes.sum(), 1, atol=1e-3)


def test_browser_and_server_use_the_same_face_finder():
    assert (WEB / "yunet.onnx").read_bytes() == (WEIGHTS / "yunet_n_dynamic.onnx").read_bytes()
