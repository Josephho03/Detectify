/** Turns raw answers into comparable scores. Explained in backend/detectify/calibration.py. */
import calibration from "@/backend/weights/calibration.json"
import { THRESHOLDS, type Verdict } from "../types"

/** A video is judged on the average of its frames, which needs other limits than a single photo. */
export type Media = "photo" | "video"
type Reference = { median: number; suspicious: number; deepfake: number }
const REFERENCES: Record<Media, Record<string, Reference>> = calibration

function between(x: number, xs: number[], ys: number[]) {
  if (x <= xs[0]) return ys[0]
  for (let i = 1; i < xs.length; i++) if (x < xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1])
  return ys[ys.length - 1]
}

export function scoreOf(media: Media, detector: string, logit: number): number {
  const { median, suspicious, deepfake } = REFERENCES[media][detector], span = Math.max(deepfake - suspicious, 0.5)
  return between(
    logit,
    [median - 2 * (suspicious - median), median, suspicious, deepfake, deepfake + 2 * span],
    [0.01, 0.1, THRESHOLDS.suspicious / 100, THRESHOLDS.deepfake / 100, 0.99]
  )
}

export const verdictOf = (score: number): Verdict =>
  score >= THRESHOLDS.deepfake / 100 ? "deepfake" : score >= THRESHOLDS.suspicious / 100 ? "suspicious" : "authentic"
