/** Finds faces with YuNet. The same steps as FaceDetector in backend/detectify/faces.py. */
import { resize, type Box, type Picture } from "./pixels"
import { run } from "./runtime"

export type Face = { box: Box; score: number; size: number }

const MAX_SIDE = 800, MIN_SCORE = 0.8, MIN_FACE = 24

type Row = { x: number; y: number; w: number; h: number; score: number }

function overlap(a: Row, b: Row) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const both = Math.max(0, w) * Math.max(0, h)
  return both / (a.w * a.h + b.w * b.h - both)
}

/** Largest face first. */
export async function findFaces(picture: Picture, most = 8): Promise<Face[]> {
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height))
  const w = Math.max(1, Math.round(picture.width * scale)), h = Math.max(1, Math.round(picture.height * scale))
  if (Math.min(w, h) < 32) return []
  const small = resize(picture, w, h)

  const width = Math.ceil(w / 32) * 32, height = Math.ceil(h / 32) * 32, plane = width * height
  const input = new Float32Array(3 * plane)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 3, to = y * width + x
      for (let c = 0; c < 3; c++) input[c * plane + to] = small.data[from + 2 - c] // the model reads blue first
    }
  const out = await run("faces", input, [1, 3, height, width])

  const unit = (v: number) => Math.min(1, Math.max(0, v)), found: Row[] = []
  for (const stride of [8, 16, 32]) {
    const cls = out[`cls_${stride}`], obj = out[`obj_${stride}`], bbox = out[`bbox_${stride}`], columns = width / stride
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(unit(cls[i]) * unit(obj[i]))
      if (score < MIN_SCORE) continue
      const bw = Math.exp(bbox[i * 4 + 2]) * stride, bh = Math.exp(bbox[i * 4 + 3]) * stride
      const cx = ((i % columns) + bbox[i * 4]) * stride, cy = (Math.floor(i / columns) + bbox[i * 4 + 1]) * stride
      found.push({ x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, score })
    }
  }
  found.sort((a, b) => b.score - a.score)
  const kept: Row[] = []
  for (const row of found.slice(0, 100)) if (kept.every((k) => overlap(row, k) <= 0.3)) kept.push(row)

  return kept
    .map(({ x, y, w: bw, h: bh, score }) => {
      const box: Box = [
        Math.max(0, Math.trunc(x / scale)),
        Math.max(0, Math.trunc(y / scale)),
        Math.min(picture.width, Math.trunc((x + bw) / scale)),
        Math.min(picture.height, Math.trunc((y + bh) / scale)),
      ]
      return { box, score, size: Math.min(box[2] - box[0], box[3] - box[1]) }
    })
    .filter((f) => f.size >= MIN_FACE)
    .sort((a, b) => b.size - a.size)
    .slice(0, most)
}
