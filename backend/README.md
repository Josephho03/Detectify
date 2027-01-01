# Detectify detectors

Training, measuring and an optional server. **The website does not need any of this to run:** it
scans inside the visitor's browser with the converted models in `public/engine/models`.

Use the server if you want scans to run on your own computer or graphics card instead.

## Run the optional server

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows; on macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python scripts/download_weights.py
uvicorn main:app --port 8000
```

For an NVIDIA card, install the CUDA build of PyTorch from pytorch.org first.
`download_weights.py` fetches the public face-swap detector. Without it the server still runs on
the model in this repository, and says what is missing.

Then set `NEXT_PUBLIC_DETECT_API_URL=http://127.0.0.1:8000` in the website's `.env.local`. If the
server does not answer, the website goes back to scanning in the browser.

| Endpoint | Purpose |
| --- | --- |
| `POST /detect/image` | Analyse one image (20 MB) |
| `POST /detect/video` | Analyse one video (100 MB, 10 minutes) |
| `GET /model-info` | Measured accuracy |
| `GET /health` | Status and installed detectors |

Set `ALLOWED_ORIGINS` (comma separated) when the website is not on `localhost:3000`.

## How a result is made

1. YuNet finds the faces. In video, 16 frames are sampled and each person is tracked.
2. Each detector scores each face with the cropping it was trained with.
3. Scores are calibrated on real photos and videos, which have separate limits, so that about 5% of real faces reach 50 and 1% reach 80
   on any detector. The detectors share that false-alarm budget.
4. The highest detector decides, because each one covers different manipulations.
5. A metadata label saying the image is AI-generated outranks the models.

| Detector | Trained on | Source and licence |
| --- | --- | --- |
| `specialist` (EfficientNet-B0) | Open Images and FFHQ photos, FaceForensics++ clips, self-blended photos, StyleGAN faces | This repository |
| `ffpp` (EfficientNet-B4) | FaceForensics++ c23 | [DeepfakeBench](https://github.com/SCLBD/DeepfakeBench), CC BY-NC 4.0 |

The CC BY-NC licence means Detectify is for non-commercial use, such as a university project.
Face detection uses [YuNet](https://github.com/ShiqiYu/libfacedetection.train) (BSD 3-Clause).

## Train it further

More varied data is the best way to improve it.

```bash
pip install -r requirements-dev.txt

# Any folder of images or videos works as a source.
python -m training.prepare_crops --src PATH/TO/real_photos      --out data/crops/train/real
python -m training.prepare_crops --src PATH/TO/ai_faces         --out data/crops/train/synthetic
python -m training.prepare_crops --src PATH/TO/face_swap_videos --out data/crops/train/swapped
# The same for data/crops/val/..., and for data/crops/test/real/<group> and test/fake/<group>,
# each with different people and videos.

python -m training.train_detector --data data/crops --init weights/specialist.pth --epochs 4 --lr 2e-4
python -m training.evaluate --data data/crops
python scripts/export_web.py        # converts the models for the browser
```

- **Frame real and fake faces alike.** The first version of this model saw tight portraits only among
  the generated faces, and then called 7 in 10 real portraits fake.
- **Keep people apart.** FaceForensics++ fakes are made from the original videos, so use its official
  split. A random split puts the same people in training and test and inflates the accuracy.
- **Add newer generators**, including diffusion models, to `synthetic`. They are not covered yet.
- **Always run `evaluate` after training.** It writes the thresholds and the numbers on the Accuracy page.
- GTX 16-series cards need `--full-precision`, and with 4 GB of memory `--batch 12`.

## Tests

```bash
pytest
```
