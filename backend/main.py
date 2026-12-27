"""Detectify API: images and video in one service.

    uvicorn main:app --port 8000
"""
from __future__ import annotations

import json
import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from detectify.pipeline import WEIGHTS, Pipeline

MAX_IMAGE = 20 * 1024 * 1024
MAX_VIDEO = 100 * 1024 * 1024
ORIGINS = os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pipeline = Pipeline()
    yield


app = FastAPI(title="Detectify API", version="2.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in ORIGINS],
                   allow_methods=["GET", "POST"], allow_headers=["*"])


def check(file: UploadFile, kind: str, limit: int):
    if not (file.content_type or "").startswith(f"{kind}/"):
        raise HTTPException(415, f"Please upload {'an image' if kind == 'image' else 'a video'} file.")
    if (file.size or 0) > limit:
        raise HTTPException(413, f"The file is larger than {limit // 1024 // 1024} MB.")


# Plain `def` endpoints run in a worker thread, so a long video never blocks /health.
@app.post("/detect/image")
def detect_image(request: Request, file: UploadFile = File(...)):
    check(file, "image", MAX_IMAGE)
    try:
        return request.app.state.pipeline.analyse_image(file.file.read())
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@app.post("/detect/video")
def detect_video(request: Request, file: UploadFile = File(...), thorough: bool = Query(True)):
    check(file, "video", MAX_VIDEO)
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}:
        suffix = ".mp4"
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"upload{suffix}"
        with path.open("wb") as out:
            while chunk := file.file.read(1 << 20):
                out.write(chunk)
        try:
            return request.app.state.pipeline.analyse_video(str(path), thorough=thorough)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e


@app.get("/health")
def health(request: Request):
    p = request.app.state.pipeline
    return {"status": "ok", "device": str(p.device), "detectors": list(p.models), "missing": p.missing}


@app.get("/model-info")
def model_info():
    """Measured performance, straight from the last evaluation run."""
    path = WEIGHTS / "evaluation.json"
    if not path.exists():
        raise HTTPException(404, "The model has not been evaluated yet.")
    return json.loads(path.read_text())
