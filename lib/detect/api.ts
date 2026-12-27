import { supabaseBrowser } from "@/lib/supabase/client"
import { toPercent, type DetectionResult } from "./types"

export const API_URL =
  process.env.NEXT_PUBLIC_DETECT_API_URL ?? process.env.NEXT_PUBLIC_IMAGE_API_URL ?? "http://127.0.0.1:8000"

export const LIMITS = { image: 20, video: 100 } // MB, enforced again by the backend

export function mediaKind(file: File): "image" | "video" | null {
  if (file.type.startsWith("image/")) return "image"
  if (file.type.startsWith("video/")) return "video"
  return null
}

/** Returns a message when the file cannot be analysed. */
export function validateFile(file: File): string | null {
  const kind = mediaKind(file)
  if (!kind) return `${file.name} is not an image or video.`
  if (file.size > LIMITS[kind] * 1024 * 1024) return `${file.name} is larger than ${LIMITS[kind]} MB.`
  return null
}

export async function analyse(file: File, signal?: AbortSignal): Promise<DetectionResult> {
  const kind = mediaKind(file)
  const body = new FormData()
  body.append("file", file)
  let res: Response
  try {
    res = await fetch(`${API_URL}/detect/${kind}`, { method: "POST", body, signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error("The detection server is not reachable. Start the backend and try again.")
  }
  if (!res.ok) {
    const detail = await res.json().then((d) => d?.detail).catch(() => null)
    throw new Error(typeof detail === "string" ? detail : `The analysis failed (error ${res.status}).`)
  }
  return res.json()
}

/** Save the outcome (never the file) to the user's history. */
export async function logScan(result: DetectionResult) {
  if (result.score === null) return
  const supabase = supabaseBrowser()
  const { data } = await supabase.auth.getUser()
  if (!data.user) return
  const score = toPercent(result.score)
  const { error } = await supabase.from("scan_logs").insert({
    user_id: data.user.id,
    media_type: result.media === "image" ? "IMAGE" : "VIDEO",
    result: result.verdict === "authentic" ? "REAL" : result.verdict === "deepfake" ? "FAKE" : "SUSPICIOUS",
    confidence: result.verdict === "authentic" ? 100 - score : score,
  })
  if (error) console.error("Could not save the scan:", error.message)
}
