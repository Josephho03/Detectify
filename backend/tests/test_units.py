import numpy as np
import pytest
import torch
from PIL import Image, PngImagePlugin
from io import BytesIO

from detectify import calibration, forensics
from detectify.faces import Face, square_crop
from detectify.models import FFppB4, FixedPadConv
from detectify.video import link_tracks
from training.blending import self_blend


def png(info=None, size=(64, 48)):
    buf = BytesIO()
    Image.new("RGB", size, "white").save(buf, "PNG", pnginfo=info)
    return buf.getvalue()


def test_calibration_hits_its_documented_points():
    logits = np.linspace(-5, 5, 10_001)
    ref = calibration.Reference.fit(logits)
    assert ref.score(0) == pytest.approx(0.10, abs=1e-3)
    assert np.mean([ref.score(x) >= calibration.SUSPICIOUS for x in logits]) == pytest.approx(0.05, abs=2e-3)
    assert np.mean([ref.score(x) >= calibration.DEEPFAKE for x in logits]) == pytest.approx(0.01, abs=2e-3)
    strictest = calibration.Reference.fit(logits, logits - 3)
    assert (strictest.suspicious, strictest.deepfake) == (ref.suspicious, ref.deepfake)
    bell = np.random.default_rng(1).normal(0, 1, 100)
    assert calibration.Reference.fit(bell, few=True).deepfake >= calibration.Reference.fit(bell).deepfake
    half = calibration.Reference.fit(logits, share=0.5)
    assert np.mean([half.score(x) >= calibration.SUSPICIOUS for x in logits]) == pytest.approx(0.025, abs=2e-3)
    assert sum(calibration.BUDGET.values()) == pytest.approx(1)
    scores = [ref.score(x) for x in np.linspace(-50, 50, 500)]
    assert scores == sorted(scores) and 0 < scores[0] and scores[-1] < 1


def test_one_convinced_detector_is_enough():
    assert calibration.verdict(calibration.fuse({"a": 0.05, "b": 0.9})) == "deepfake"


def test_square_crop_stays_inside_the_image():
    img = np.zeros((100, 60, 3), np.uint8)
    crop, (x0, y0, x1, y1) = square_crop(img, (0, 0, 50, 50), 3.0)
    assert crop.shape[0] == crop.shape[1] == 60 and x0 >= 0 and y1 <= 100 and x1 - x0 == 60


def test_ai_prompt_metadata_is_found():
    info = PngImagePlugin.PngInfo()
    info.add_text("parameters", "a portrait, Steps: 20, Sampler: Euler")
    image, _ = forensics.decode(png(info), 10_000)
    assert forensics.metadata(image, b"")["ai_label"]


def test_plain_file_has_no_ai_label():
    raw = png()
    image, _ = forensics.decode(raw, 10_000)
    assert forensics.metadata(image, raw)["ai_label"] is None


def test_bad_and_oversized_images_are_rejected():
    with pytest.raises(ValueError):
        forensics.decode(b"not an image", 10_000)
    with pytest.raises(ValueError, match="too many pixels"):
        forensics.decode(png(size=(200, 200)), 10_000)


def test_two_people_get_two_tracks():
    def face(x):
        return Face((x, 0, x + 50, 50), 1.0, np.zeros((5, 2)))
    tracks = link_tracks([[face(0 + i), face(300 - i)] for i in range(6)])
    assert len(tracks) == 2
    assert all(len(t.faces) == 6 for t in tracks)
    assert {t.faces[0].box[0] for t in tracks} == {0, 300}


def test_ffpp_keeps_the_padding_it_was_trained_with():
    pads = [m.pad for m in FFppB4().modules() if isinstance(m, FixedPadConv)]
    assert pads == [(0, 1), (2, 2), (0, 1), (1, 2)]


def test_self_blend_changes_the_face_only_slightly():
    rng = np.random.default_rng(0)
    img = rng.integers(60, 200, (200, 200, 3), dtype=np.uint8)
    lm = np.array([[80, 80], [120, 80], [100, 105], [85, 130], [115, 130]], float)
    out = self_blend(img, lm, (60, 50, 140, 150), rng)
    assert out.shape == img.shape and not np.array_equal(out, img)
