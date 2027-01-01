# Detectify

**Looks for signs of deepfakes in photos and videos, and explains the result in plain words.** My final year project at Asia Pacific University (APU).

### Try it: https://detectify-psi.vercel.app

[![The Detectify home page](home.webp)](https://detectify-psi.vercel.app)

## What it does

- **Scan a photo or video.** A photo comes back as authentic, filtered, suspicious or deepfake, and a video as authentic or deepfake. Scanning needs an account.
- **Learn to spot fakes yourself**, with a quiz and a news page.
- **Ask the assistant** what a result means.
- **Run the site from an admin area:** users, scans, news and quiz questions.

## How it works

```mermaid
flowchart LR
  A[Photo] --> B[EfficientNet-B4]
  A --> C[Texture, lighting and pixel checks]
  B --> D[Verdict and reasons]
  C --> D
  E[Video] --> F[Find the face in each sampled frame]
  F --> G[EfficientNet-B0 reads each frame]
  G --> H[GRU follows the changes over time]
  H --> D
```

The website is built with Next.js, TypeScript and Tailwind CSS. Two FastAPI services run the PyTorch models, and Supabase handles accounts and stored results.

## Know its limits

Detectify can be wrong in both directions, and new AI fakes are getting harder to catch. Treat a result as a reason to look closer, never as proof.

## Run it yourself

You need Node.js 18.17 or newer, Python 3 and a [Supabase](https://supabase.com) project.

**1. Website.** Create `.env.local` in the main folder:

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
NEXT_PUBLIC_IMAGE_API_URL=http://127.0.0.1:8000
NEXT_PUBLIC_VIDEO_API_URL=http://127.0.0.1:8002
OPENAI_API_KEY=
```

```bash
npm install
npm run dev
```

The site uses these Supabase tables: `profiles`, `scan_logs`, `news`, `quiz_categories` and `quiz_questions`.

**2. Detection services.** The trained model files are too large for this repository. Train your own with the scripts in [`backend/training`](../backend/training), then save them as `backend/models/image/image_model.pth` and `backend/models/video/video_best_model.pth`.

```bash
cd backend
pip install -r requirements.txt fastapi uvicorn python-multipart
uvicorn main:app --port 8000
```

In a second terminal, also in `backend`:

```bash
uvicorn main_video:app --port 8002
```

## Where things are

| Folder | What is in it |
|---|---|
| [`app`](../app) | Pages: scan, quiz, news, accounts and admin |
| [`components`](../components) | Shared parts of the pages, and the chat assistant |
| [`backend`](../backend) | The photo and video detection services |
| [`backend/training`](../backend/training) | Scripts that train both models |
| [`lib`](../lib) | Supabase connection and helpers |
