# Detectify

**Checks photos and videos for signs of deepfakes, and shows the evidence behind each result.** My final year project at Asia Pacific University (APU).

### Try it: https://detectify-psi.vercel.app

[![The Detectify home page](docs/home.webp)](https://detectify-psi.vercel.app)

## What it does

- **Scan photos and videos**, up to 10 at once, without an account. Every face gets a score, a breakdown by detector and a heatmap of where the traces are. Videos get a timeline.
- **Keep files private.** The scan runs inside your own browser, so a photo or video is never uploaded.
- **Show how often it is wrong**, on the Accuracy page, including false alarms on real faces.
- **Learn to spot fakes yourself** with quizzes, news and a chat assistant.
- **Keep a history** of results when you log in, with CSV export. Admins manage users, news and quizzes.

## How it works

```mermaid
flowchart LR
  A[Photo] --> C[Find the faces]
  B[Video] -->|16 frames| C
  C --> D[EfficientNet-B0: blending and AI-made faces]
  C --> E[EfficientNet-B4: face swaps]
  D --> F[Compare with real faces]
  E --> F
  F --> G[Score, reasons and heatmap]
  A --> H[Metadata: AI labels and editing software] --> G
```

The website is built with Next.js, TypeScript and Tailwind CSS. The PyTorch models are converted to ONNX and run in the browser with ONNX Runtime Web. Supabase handles accounts and saved results.

## Know its limits

Detectify can be wrong in both directions, and new AI fakes are getting harder to catch. Treat a result as a reason to look closer, never as proof.

## Run it yourself

You need Node.js 22.12 or newer and a [Supabase](https://supabase.com) project.

1. Copy `.env.example` to `.env.local` and fill it in.
2. Compare [`supabase/schema.sql`](supabase/schema.sql) with your database, then run it in the Supabase SQL editor.
3. Start the website:

```bash
npm install
npm run dev
```

The chat assistant needs an `OPENAI_API_KEY` with credit. Without one it gives prepared answers, and the response header `X-Assistant-Offline` says why, for example `insufficient_quota`.

Python is only needed to train the detectors or to run them on a server: see [`backend`](backend).

## Where things are

| Folder | What is in it |
|---|---|
| [`app`](app), [`components`](components) | The website |
| [`lib/detect/engine`](lib/detect/engine) | The scan that runs in the browser |
| [`public/engine`](public/engine) | The converted detectors, with [licence notes](public/engine/NOTICE.txt) |
| [`backend`](backend) | Training, measuring and an optional server |
| [`supabase`](supabase) | Database tables and access rules |

The detectors use research data and a face-swap model for non-commercial use only.
