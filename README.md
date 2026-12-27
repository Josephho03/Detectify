# Detectify

Checks photos and videos for face swaps, blended faces and AI-generated faces, and shows the
evidence behind each result. Final year project.

- **Detect**: queue up to 10 files. Every face gets a calibrated score, a breakdown by detector and a
  heatmap. Videos get a timeline. Reports can be printed, saved as PDF or downloaded.
- **History**: past results, with CSV export. Files are never stored.
- **Accuracy**: measured results, including false alarms and known limits.
- **Learn**: quizzes, news and a chat assistant.
- **Admin**: users, scans, news and quiz management.

## Run it

You need Node.js 22.12+, Python 3.11+ and a [Supabase](https://supabase.com) project.

1. Copy `.env.example` to `.env.local` and fill it in.
2. Compare `supabase/schema.sql` with your database, then run it in the Supabase SQL editor.
3. Start the backend: see [backend/README.md](backend/README.md).
4. Start the website:

```bash
npm install
npm run dev
```

## Layout

| Folder | Contents |
| --- | --- |
| `app/`, `components/`, `lib/` | Next.js website |
| `backend/detectify/` | Detection pipeline |
| `backend/training/` | Data preparation, training and evaluation |
| `supabase/` | Database tables and access rules |

Detectify makes mistakes in both directions. Do not use a result as the only basis for an accusation.
