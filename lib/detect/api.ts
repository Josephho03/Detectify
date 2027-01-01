import { supabaseBrowser } from "@/lib/supabase/client"
import { analyseImage, analyseVideo } from "./engine"
import { toPercent, type DetectionResult } from "./types"

/** Optional. Without it, or when it does not answer, scans run in the visitor's browser. */
const SERVER = process.env.NEXT_PUBLIC_DETECT_API_URL

export const LIMITS = { image: 20, video: 100 } // MB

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

export async function analyse(file: File, signal: AbortSignal, onStage: (text: string) => void): Promise<DetectionResult> {
  const kind = mediaKind(file)
  if (SERVER) {
    const answer = await askServer(SERVER, file, kind, signal)
    if (answer) return answer
  }
  return (kind === "video" ? analyseVideo : analyseImage)(file, { signal, onStage })
}

/** Null when no server answers. */
async function askServer(server: string, file: File, kind: string | null, signal: AbortSignal): Promise<DetectionResult | null> {
  const body = new FormData()
  body.append("file", file)
  let res: Response
  try {
    res = await fetch(`${server}/detect/${kind}`, { method: "POST", body, signal })
  } catch (e) {
    if (signal.aborted) throw e
    console.warn("The detection server did not answer, so this scan runs in the browser.")
    return null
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
  // The admin pages read this as "last active".
  await supabase.from("profiles").update({ updated_at: new Date().toISOString() }).eq("id", data.user.id)
}
