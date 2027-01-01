/** Talks to the worker that holds the models. */

export const MODELS = {
  faces: { url: "/engine/models/yunet.onnx?v=1", bytes: 322_906 },
  specialist: { url: "/engine/models/specialist.onnx?v=2", bytes: 8_077_556 },
  ffpp: { url: "/engine/models/ffpp.onnx?v=1", bytes: 35_144_625 },
} as const
export type ModelName = keyof typeof MODELS

type Output = Record<string, Float32Array>
type Reply = { id?: number; out?: Output; error?: string; progress?: ModelName; got?: number }

let worker: Worker | null = null
let last = 0
const waiting = new Map<number, { done: (o: Output) => void; fail: (e: Error) => void }>()
const received = new Map<ModelName, number>()
const listeners = new Set<() => void>()

export class EngineError extends Error {}

function stop(message: string) {
  worker?.terminate()
  worker = null
  waiting.forEach((w) => w.fail(new EngineError(message)))
  waiting.clear()
}

function start(): Worker {
  const w = new Worker("/engine/worker.js", { type: "module" })
  w.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.progress) {
      received.set(data.progress, data.got ?? 0)
      listeners.forEach((tell) => tell())
      return
    }
    const ask = waiting.get(data.id!)
    waiting.delete(data.id!)
    if (!ask) return
    if (data.error) {
      console.error("Detector failed:", data.error)
      ask.fail(
        new EngineError(
          /download|fetch|network/i.test(data.error)
            ? "The detectors could not be downloaded. Check your connection and try again."
            : "This browser could not run the detectors. Close other tabs or try a newer browser."
        )
      )
    } else ask.done(data.out ?? {})
  }
  w.onerror = (e) => {
    console.error("Detector worker failed:", e.message)
    stop("This browser could not start the detectors. Please try a newer version of Chrome, Edge, Firefox or Safari.")
  }
  return w
}

function ask(name: ModelName, data?: Float32Array, dims?: number[]): Promise<Output> {
  worker ??= start()
  return new Promise((done, fail) => {
    const id = ++last
    waiting.set(id, { done, fail })
    worker!.postMessage({ id, name, url: new URL(MODELS[name].url, location.href).href, data, dims }, data ? [data.buffer] : [])
  })
}

/** `data` is handed over to the worker and cannot be used afterwards. */
export const run = (name: ModelName, data: Float32Array, dims: number[]) => ask(name, data, dims)

/** Download and open the models, so that the first scan does not have to wait. */
export const warmUp = (names: readonly ModelName[]) => Promise.all(names.map((n) => ask(n))).then(() => undefined)

/** How much of the detectors has arrived, from 0 to 1. */
export function progress(names: readonly ModelName[]): number {
  const total = names.reduce((sum, n) => sum + MODELS[n].bytes, 0)
  return Math.min(1, names.reduce((sum, n) => sum + (received.get(n) ?? 0), 0) / total)
}

export function onProgress(tell: () => void) {
  listeners.add(tell)
  return () => void listeners.delete(tell)
}
