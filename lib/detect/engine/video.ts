/** Takes frames from a video and follows each person through them. As in backend/detectify/video.py. */
import { fromRgba, type Picture } from "./pixels"
import type { Face } from "./faces"

const MAX_SIDE = 1280, MAX_SECONDS = 600

export type Frame = { time: number; picture: Picture }

const once = (video: HTMLVideoElement, event: string, ms: number) =>
  new Promise<void>((done, fail) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      video.removeEventListener(event, good)
      video.removeEventListener("error", bad)
      if (ok) done()
      else fail(new Error("This browser cannot play this video. Try an MP4 file."))
    }
    const good = () => finish(true), bad = () => finish(false), timer = setTimeout(bad, ms)
    video.addEventListener(event, good)
    video.addEventListener("error", bad)
  })

export async function sampleFrames(file: File, count: number, onFrame: (i: number) => void, signal?: AbortSignal) {
  const video = document.createElement("video"), url = URL.createObjectURL(file)
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  try {
    const ready = once(video, "loadeddata", 30_000)
    video.src = url
    video.load()
    await ready
    if (!Number.isFinite(video.duration)) {
      // Clips recorded in a browser do not say how long they are until their end has been visited.
      const known = once(video, "durationchange", 15_000)
      video.currentTime = 1e7
      await known
    }
    const { duration, videoWidth, videoHeight } = video
    if (!videoWidth || !Number.isFinite(duration) || duration <= 0) throw new Error("This file could not be read as a video.")
    if (duration > MAX_SECONDS) throw new Error(`Please choose a clip shorter than ${MAX_SECONDS / 60} minutes.`)

    const k = Math.min(1, MAX_SIDE / Math.max(videoWidth, videoHeight)), canvas = document.createElement("canvas")
    canvas.width = Math.round(videoWidth * k)
    canvas.height = Math.round(videoHeight * k)
    const context = canvas.getContext("2d", { willReadFrequently: true })!
    context.imageSmoothingQuality = "high"
    const frames: Frame[] = []
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted()
      onFrame(i)
      // Skip the very start and end, which are often fades or black frames.
      const time = duration * (0.02 + (0.96 * i) / (count - 1))
      const arrived = once(video, "seeked", 15_000)
      video.currentTime = time
      await arrived
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      frames.push({ time, picture: fromRgba(context.getImageData(0, 0, canvas.width, canvas.height)) })
    }
    return { frames, duration, width: videoWidth, height: videoHeight }
  } finally {
    video.removeAttribute("src")
    video.load()
    URL.revokeObjectURL(url)
  }
}

/** One person: the face found in each frame, by frame number. */
export type Track = Map<number, Face>

/** Joins faces that stay near the same place and size, so that people are scored separately. */
export function linkTracks(found: Face[][], least = 0.2): Track[] {
  const tracks: { faces: Track; last: Face }[] = []
  const centre = ({ box: [x1, y1, x2, y2] }: Face) => [(x1 + x2) / 2, (y1 + y2) / 2]
  found.forEach((faces, i) => {
    let free = [...tracks]
    for (const face of faces) {
      const cost = ({ last }: { last: Face }) => {
        const [ax, ay] = centre(last), [bx, by] = centre(face), ratio = last.size / face.size
        const near = Math.hypot(ax - bx, ay - by) / Math.max(last.size, face.size)
        return near < 1.2 && ratio > 0.5 && ratio < 2 ? near : Infinity
      }
      const best = free.reduce<(typeof tracks)[number] | null>((a, t) => (cost(t) < (a ? cost(a) : Infinity) ? t : a), null)
      if (best) {
        best.faces.set(i, face)
        best.last = face
        free = free.filter((t) => t !== best)
      } else tracks.push({ faces: new Map([[i, face]]), last: face })
    }
  })
  const need = Math.max(1, Math.round(least * found.filter((f) => f.length).length))
  return tracks.map((t) => t.faces).filter((t) => t.size >= need).sort((a, b) => b.size - a.size)
}
