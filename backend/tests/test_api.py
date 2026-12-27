"""End-to-end checks with the real weights. Detectors that are not installed are simply absent."""
from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from main import app

SAMPLES = Path(__file__).parent / "samples"  # generated faces, no real people


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def post(client, kind, data, mime):
    return client.post(f"/detect/{kind}", files={"file": ("f", data, mime)})


def test_health(client):
    body = client.get("/health").json()
    assert body["status"] == "ok" and "specialist" in body["detectors"]


@pytest.mark.parametrize("path", sorted(SAMPLES.glob("synthetic_*.jpg")), ids=lambda p: p.stem)
def test_generated_faces_are_flagged(client, path):
    r = post(client, "image", path.read_bytes(), "image/jpeg").json()
    assert r["verdict"] in {"suspicious", "deepfake"}, r["score"]
    face = r["faces"][0]
    assert face["heatmap"].startswith("data:image/jpeg") and face["kind"]["synthetic"] > 0.5
    assert r["score"] == max(d["score"] for d in face["detectors"])


def test_picture_without_a_face_gets_no_verdict(client):
    buf = BytesIO()
    Image.new("RGB", (400, 300), "steelblue").save(buf, "JPEG")
    r = post(client, "image", buf.getvalue(), "image/jpeg").json()
    assert r["verdict"] == "no_face" and r["score"] is None


def test_video_has_a_timeline(client, tmp_path):
    face = cv2.imread(str(next(SAMPLES.glob("synthetic_*.jpg"))))
    path = tmp_path / "clip.mp4"
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 25, face.shape[1::-1])
    for i in range(50):
        out.write(np.roll(face, i // 5, axis=1))
    out.release()
    r = post(client, "video", path.read_bytes(), "video/mp4").json()
    assert r["video"]["frames_analysed"] == 16
    assert len(r["faces"]) == 1 and len(r["faces"][0]["timeline"]) >= 12
    assert r["verdict"] in {"suspicious", "deepfake"}


@pytest.mark.parametrize("kind,data,mime,status", [
    ("image", b"x", "text/plain", 415),
    ("image", b"broken", "image/png", 422),
    ("video", b"broken", "video/mp4", 422),
])
def test_bad_uploads(client, kind, data, mime, status):
    assert post(client, kind, data, mime).status_code == status
