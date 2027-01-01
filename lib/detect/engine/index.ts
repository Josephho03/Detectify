/**
 * The whole scan, inside the visitor's browser. The file never leaves the device.
 * It follows backend/detectify/pipeline.py step by step, with the same models and thresholds.
 */
import type { DetectionResult, DetectorScore, FaceResult, Verdict } from "../types"
import { scoreOf, verdictOf } from "./calibration"
import { TURBO, paint } from "./colours"
import { findFaces } from "./faces"
import { compressionMap, readMetadata } from "./forensics"
import { fromRgba, resize, resizeMap, squareCrop, type Box, type Picture } from "./pixels"
import { run, type ModelName } from "./runtime"
import { linkTracks, sampleFrames } from "./video"

type Detector = { id: ModelName; name: string; size: number; margin: number; mean: number[]; spread: number[] }

const DETECTORS: Detector[] = [
  { id: "specialist", name: "Blending & synthetic-face detector", size: 224, margin: 1.4, mean: [0.485, 0.456, 0.406], spread: [0.229, 0.224, 0.225] },
  { id: "ffpp", name: "Face-swap detector (FaceForensics++)", size: 256, margin: 1.3, mean: [0.5, 0.5, 0.5], spread: [0.5, 0.5, 0.5] },
]
export const NEEDED: readonly ModelName[] = ["faces", ...DETECTORS.map((d) => d.id)]

const TITLES: Record<Verdict, [string, string]> = {
  deepfake: ["Likely manipulated", "At least one detector scored this at a level that only about 1 in 100 real faces reaches."],
  suspicious: ["Suspicious", "This scored above the normal range for real faces, but not high enough for a firm call. Check it another way."],
  authentic: ["No manipulation found", "Both detectors scored this in the normal range for real faces. That lowers the risk but is not proof."],
  no_face: ["No face to analyse", "The detectors only examine faces, and none was found. This is not a judgement on the media."],
}
const SMALL_FACE = 64, FRAMES = 16, MAX_PIXELS = 16_000_000 // phones refuse larger canvases
const REGIONS = ["forehead", "eyes", "nose and cheeks", "mouth and chin"]

type Options = { signal?: AbortSignal; onStage?: (text: string) => void }
type Look = { logit: number; heat: Float32Array; classes: Float32Array; crop: Picture; region: Box }

async function look(detector: Detector, picture: Picture, box: Box): Promise<Look> {
  const { size, mean, spread } = detector, { crop, region } = squareCrop(picture, box, detector.margin)
  const { data } = resize(crop, size, size), plane = size * size, input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) input[c * plane + i] = (data[i * 3 + c] / 255 - mean[c]) / spread[c]
  const { logit, heat, classes } = await run(detector.id, input, [1, 3, size, size])
  return { logit: logit[0], heat, classes, crop, region }
}

/** A heatmap over the face, and the name of the part that raised the score most. */
function explain({ heat, crop, region }: Look, [x1, y1, x2, y2]: Box, detector: Detector) {
  const side = Math.sqrt(heat.length), size = 384
  const wide = resizeMap(heat, side, side, size, size).map((v) => Math.max(0, v))
  const top = wide.reduce((a, b) => Math.max(a, b), 0) || 1
  const face = resize(crop, size, size).data
  const heatmap = paint(size, size, (i) => {
    const v = wide[i] / top, colour = TURBO(v), a = 0.6 * v
    return [0, 1, 2].map((c) => face[i * 3 + c] * (1 - a) + colour[c] * a) as [number, number, number]
  })
  const sum = [0, 0, 0, 0], count = [0, 0, 0, 0]
  for (let y = 0; y < size; y++) {
    const at = (((y + 0.5) / size) * (region[3] - region[1]) + region[1] - y1) / Math.max(1, y2 - y1)
    const band = at < 0 || at >= 1 ? -1 : at < 0.25 ? 0 : at < 0.48 ? 1 : at < 0.68 ? 2 : 3
    if (band < 0) continue
    for (let x = 0; x < size; x++) {
      const across = ((x + 0.5) / size) * (region[2] - region[0]) + region[0]
      if (across < x1 || across > x2) continue
      sum[band] += wide[y * size + x]
      count[band]++
    }
  }
  const warmth = sum.map((s, i) => (count[i] ? s / count[i] : 0)), most = Math.max(...warmth)
  return { heatmap, heatmap_detector: detector.name, region: most > 0 ? REGIONS[warmth.indexOf(most)] : null }
}

const round = (v: number, places = 4) => Number(v.toFixed(places))

function judge(scores: Record<string, number>): Pick<FaceResult, "score" | "verdict" | "detectors"> {
  const detectors: DetectorScore[] = DETECTORS.map((d) => ({ id: d.id, name: d.name, score: round(scores[d.id]), verdict: verdictOf(scores[d.id]) }))
  // Each detector covers other kinds of fakes, so silence from one says nothing about the rest: the highest counts.
  const score = Math.max(...detectors.map((d) => d.score))
  return { score, verdict: verdictOf(score), detectors }
}

const shares = (list: Float32Array[]) => {
  const [real, blended, synthetic] = [0, 1, 2].map((c) => round(list.reduce((s, x) => s + x[c], 0) / list.length))
  return { real, blended, synthetic }
}

function reasonsFor(face: FaceResult): string[] {
  const out = face.detectors
    .filter((d) => d.verdict !== "authentic")
    .map((d) => `${d.name}: ${d.verdict === "deepfake" ? "far above" : "above"} the normal range for real faces.`)
  if (!out.length) out.push("Both detectors scored in the normal range for real faces.")
  if (face.verdict !== "authentic") {
    const { kind } = face
    if (kind && Math.max(kind.blended, kind.synthetic) > kind.real)
      out.push(
        kind.synthetic > kind.blended
          ? "The traces look most like a fully AI-generated face."
          : "The traces look most like one face blended onto another photo."
      )
    if (face.region) out.push(`The strongest evidence is around the ${face.region}.`)
  }
  return out
}

function report(media: "image" | "video", began: number, faces: FaceResult[], notes: string[], extra: Partial<DetectionResult>): DetectionResult {
  const top = faces.reduce<FaceResult | null>((a, f) => (!a || f.score > a.score ? f : a), null)
  const verdict = top?.verdict ?? "no_face", [title, message] = TITLES[verdict]
  return {
    media, verdict, title, message, score: top?.score ?? null, reasons: [...(top ? reasonsFor(top) : []), ...notes], faces,
    detectors_used: DETECTORS.map((d) => d.id), detectors_missing: [], processing_time: round((performance.now() - began) / 1000, 1), ...extra,
  }
}

async function openImage(file: File): Promise<{ canvas: HTMLCanvasElement; picture: Picture }> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image", colorSpaceConversion: "none" }).catch(() => {
    throw new Error("This browser could not read the file as an image. Try a JPEG or PNG.")
  })
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (image.width * image.height))), canvas = document.createElement("canvas")
  canvas.width = Math.round(image.width * k)
  canvas.height = Math.round(image.height * k)
  const context = canvas.getContext("2d", { willReadFrequently: true })!
  context.fillStyle = "#000"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = "high"
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return { canvas, picture: fromRgba(context.getImageData(0, 0, canvas.width, canvas.height)) }
}

export async function analyseImage(file: File, { signal, onStage }: Options = {}): Promise<DetectionResult> {
  const began = performance.now()
  onStage?.("Looking for faces")
  const bytes = new Uint8Array(await file.arrayBuffer()), { canvas, picture } = await openImage(file)
  const found = await findFaces(picture), faces: FaceResult[] = []
  for (const [i, face] of found.entries()) {
    const looks: Record<string, Look> = {}, scores: Record<string, number> = {}
    for (const d of DETECTORS) {
      signal?.throwIfAborted()
      onStage?.(found.length > 1 ? `Checking face ${i + 1} of ${found.length}` : "Checking the face")
      looks[d.id] = await look(d, picture, face.box)
      scores[d.id] = scoreOf("photo", d.id, looks[d.id].logit)
    }
    const surest = DETECTORS.reduce((a, d) => (scores[d.id] > scores[a.id] ? d : a))
    faces.push({
      ...judge(scores), box: face.box, kind: shares([looks.specialist.classes]),
      ...(i < 4 ? explain(looks[surest.id], face.box, surest) : {}), ...(face.size < SMALL_FACE ? { low_resolution: true } : {}),
    })
  }
  signal?.throwIfAborted()
  onStage?.("Checking the file itself")
  const metadata = readMetadata(bytes, file.type, picture.width, picture.height), notes: string[] = []
  if (faces.some((f) => f.low_resolution)) notes.push("One or more faces are very small, so their scores are less reliable.")
  if (metadata.editor_detected) notes.push(`Metadata says the file was saved with ${metadata.editor_detected}. Editing alone does not mean it is fake.`)
  if (metadata.has_content_credentials) notes.push("The file carries Content Credentials (C2PA). Verify them at contentcredentials.org/verify.")
  const result = report("image", began, faces, notes, { metadata, ela: await compressionMap(canvas, picture) })
  if (!metadata.ai_label) return { ...result, processing_time: round((performance.now() - began) / 1000, 1) }
  // A declared label outranks any model.
  return {
    ...result, verdict: "deepfake", title: "Labelled as AI-generated", score: Math.max(result.score ?? 0, 0.99),
    message: "The file itself carries a label or data left by an AI image generator.", reasons: [`${metadata.ai_label}.`, ...result.reasons],
  }
}

export async function analyseVideo(file: File, { signal, onStage }: Options = {}): Promise<DetectionResult> {
  const began = performance.now()
  const { frames, duration, width, height } = await sampleFrames(file, FRAMES, (i) => onStage?.(`Reading frame ${i + 1} of ${FRAMES}`), signal)
  const found = []
  for (const [i, f] of frames.entries()) {
    signal?.throwIfAborted()
    onStage?.(`Looking for faces, frame ${i + 1} of ${frames.length}`)
    found.push(await findFaces(f.picture, 4))
  }
  const tracks = linkTracks(found).slice(0, 3), faces: FaceResult[] = []
  const total = tracks.reduce((n, t) => n + t.size, 0)
  let done = 0
  for (const track of tracks) {
    const order = [...track.keys()].sort((a, b) => a - b), perFrame: number[] = [], classes: Float32Array[] = []
    const sums: Record<string, number> = Object.fromEntries(DETECTORS.map((d) => [d.id, 0]))
    let worst: { at: number; score: number; looks: Record<string, Look> } | null = null
    for (const i of order) {
      onStage?.(`Checking face ${++done} of ${total}`)
      const looks: Record<string, Look> = {}
      let high = 0
      for (const d of DETECTORS) {
        signal?.throwIfAborted()
        looks[d.id] = await look(d, frames[i].picture, track.get(i)!.box)
        sums[d.id] += looks[d.id].logit
        high = Math.max(high, scoreOf("video", d.id, looks[d.id].logit))
      }
      perFrame.push(high)
      if (classes.length < 8) classes.push(looks.specialist.classes)
      if (!worst || high > worst.score) worst = { at: i, score: high, looks }
    }
    // Averaging before scoring stops one odd frame from deciding the video.
    const scores = Object.fromEntries(DETECTORS.map((d) => [d.id, scoreOf("video", d.id, sums[d.id] / order.length)]))
    const surest = DETECTORS.reduce((a, d) => (scores[d.id] > scores[a.id] ? d : a)), box = track.get(worst!.at)!.box
    faces.push({
      ...judge(scores), box, kind: shares(classes), peak_time: round(frames[worst!.at].time, 2),
      timeline: order.map((i, k) => ({ time: round(frames[i].time, 2), score: round(perFrame[k]) })), ...explain(worst!.looks[surest.id], box, surest),
    })
  }
  const notes = faces.length && Math.max(...faces.map((f) => f.timeline!.length)) < 4
    ? ["A face was visible in only a few frames, so this result is less reliable."] : []
  return report("video", began, faces, notes, { video: { duration: round(duration, 2), width, height, frames_analysed: frames.length } })
}
