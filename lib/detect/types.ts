export type Verdict = "authentic" | "suspicious" | "deepfake" | "no_face"

export type DetectorScore = { id: string; name: string; score: number; verdict: Verdict }

export type FaceResult = {
  score: number
  verdict: Verdict
  detectors: DetectorScore[]
  box: [number, number, number, number]
  kind?: { real: number; blended: number; synthetic: number }
  heatmap?: string
  heatmap_detector?: string
  region?: string | null
  low_resolution?: boolean
  timeline?: { time: number; score: number }[]
  peak_time?: number
}

export type ImageMetadata = {
  format: string | null
  width: number
  height: number
  camera: string | null
  taken_at: string | null
  software: string | null
  editor_detected: string | null
  has_content_credentials: boolean
  ai_label: string | null
}

export type DetectionResult = {
  media: "image" | "video"
  verdict: Verdict
  title: string
  message: string
  score: number | null
  reasons: string[]
  faces: FaceResult[]
  detectors_used: string[]
  detectors_missing: string[]
  processing_time: number
  metadata?: ImageMetadata
  ela?: string
  video?: { duration: number; fps?: number; width: number; height: number; frames_analysed: number }
}

/** Must match SUSPICIOUS and DEEPFAKE in backend/detectify/calibration.py. */
export const THRESHOLDS = { suspicious: 50, deepfake: 80 }

export const VERDICT_STYLE: Record<Verdict, { label: string; text: string; soft: string; hex: string }> = {
  authentic: {
    label: "No manipulation found",
    text: "text-emerald-700 dark:text-emerald-400",
    soft: "bg-emerald-500/10 border-emerald-500/40",
    hex: "#10b981",
  },
  suspicious: {
    label: "Suspicious",
    text: "text-amber-700 dark:text-amber-400",
    soft: "bg-amber-500/10 border-amber-500/40",
    hex: "#f59e0b",
  },
  deepfake: {
    label: "Likely manipulated",
    text: "text-red-700 dark:text-red-400",
    soft: "bg-red-500/10 border-red-500/40",
    hex: "#ef4444",
  },
  no_face: {
    label: "No face found",
    text: "text-zinc-600 dark:text-zinc-300",
    soft: "bg-zinc-500/10 border-zinc-500/30",
    hex: "#71717a",
  },
}

export const toPercent = (score: number) => Math.round(score * 100)
