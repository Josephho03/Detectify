// Runs the detectors away from the page, so the page stays responsive. Nothing here is sent anywhere.
import * as ort from "./ort/ort.wasm.min.mjs"

ort.env.wasm.wasmPaths = new URL("./ort/", import.meta.url).href
// More threads need a page that is cut off from other sites ("cross-origin isolated"). Without it, one thread works everywhere.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)) : 1
ort.env.logLevel = "error"

const sessions = new Map()

async function download(name, url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download ${res.status}`)
  const reader = res.body.getReader(), parts = []
  for (let got = 0; ; ) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    postMessage({ progress: name, got })
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

function open(name, url) {
  if (!sessions.has(name)) {
    const session = download(name, url).then((file) => ort.InferenceSession.create(file, { executionProviders: ["wasm"] }))
    session.catch(() => sessions.delete(name)) // a dropped connection may be tried again
    sessions.set(name, session)
  }
  return sessions.get(name)
}

let line = Promise.resolve() // one calculation at a time keeps memory bounded
onmessage = ({ data: ask }) => {
  line = line.then(async () => {
    try {
      const session = await open(ask.name, ask.url)
      if (!ask.data) return postMessage({ id: ask.id })
      const answer = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", ask.data, ask.dims) })
      const out = Object.fromEntries(Object.entries(answer).map(([k, t]) => [k, t.data.slice()]))
      postMessage({ id: ask.id, out }, Object.values(out).map((a) => a.buffer))
    } catch (e) {
      postMessage({ id: ask.id, error: String(e?.message ?? e) })
    }
  })
}
