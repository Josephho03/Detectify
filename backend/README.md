# Detectify backend

One FastAPI service for images and video.

## Run

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows; on macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python scripts/download_weights.py
uvicorn main:app --port 8000
```

For an NVIDIA card, install the CUDA build of PyTorch from pytorch.org first.
`download_weights.py` fetches the two public face-swap detectors (about 340 MB). Without
them the API still runs on the model in this repository, and says what is missing.

| Endpoint | Purpose |
| --- | --- |
| `POST /detect/image` | Analyse one image (20 MB) |
| `POST /detect/video?thorough=true` | Analyse one video (100 MB, 10 minutes). `thorough=false` skips the largest model |
| `GET /model-info` | Measured accuracy |
| `GET /health` | Status and installed detectors |

Set `ALLOWED_ORIGINS` (comma separated) when the website is not on `localhost:3000`.

## How a result is made

1. YuNet finds the faces. In video, 16 frames are sampled and each person is tracked.
2. Each detector scores each face with the cropping it was trained with.
3. Scores are calibrated on real photos, so that about 5% of real faces reach 50 and 1% reach 80
   on any detector. The detectors share that false-alarm budget.
4. The highest detector decides, because each one covers different manipulations.
5. A metadata label saying the image is AI-generated outranks the models.

| Detector | Trained on | Source and licence |
| --- | --- | --- |
| `specialist` (EfficientNet-B0) | Open Images photos, self-blended photos, StyleGAN2 faces | This repository |
| `ffpp` (EfficientNet-B4) | FaceForensics++ c23 | [DeepfakeBench](https://github.com/SCLBD/DeepfakeBench), CC BY-NC 4.0 |
| `dfdc` (EfficientNet-B7) | DFDC | [DFDC winning entry](https://github.com/selimsef/dfdc_deepfake_challenge), MIT |

The CC BY-NC licence means the full ensemble is for non-commercial use, such as a university project.
Face detection uses [YuNet](https://github.com/ShiqiYu/libfacedetection.train) (BSD 3-Clause).

## Train it further on your GPU

The included model was trained on a CPU with a small data set. More data will improve it.

```bash
pip install -r requirements-dev.txt

# Any folder of images or videos works as a source.
python -m training.prepare_crops --src PATH/TO/real_photos      --out data/crops/train/real
python -m training.prepare_crops --src PATH/TO/ai_faces         --out data/crops/train/synthetic
python -m training.prepare_crops --src PATH/TO/face_swap_videos --out data/crops/train/swapped
# Do the same into data/crops/heldout/... with different people and videos.

python -m training.train_detector --data data/crops --epochs 10
python -m training.evaluate --data data/crops
```

- For FaceForensics++, use its official split. Fakes are made from the original videos, so a
  random split puts the same people in training and test and inflates the accuracy. The first
  version of this project had that problem.
- Add faces from several generators, including diffusion models, to `synthetic`.
- Put test-only fakes in `data/crops/extra/<name>/` to measure methods the model never saw.
- To compare with the first version: `python -m training.evaluate --v1 models/image/image_model.pth`.

Always run `evaluate` after training. It writes the calibration the API needs and the numbers
shown on the Accuracy page.

## Tests

```bash
pytest
```
