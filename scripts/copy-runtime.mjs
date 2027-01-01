// Puts ONNX Runtime where the browser can fetch it. Runs before every `npm run dev` and `npm run build`.
import { cpSync, mkdirSync } from "node:fs"

const from = new URL("../node_modules/onnxruntime-web/dist/", import.meta.url)
const to = new URL("../public/engine/ort/", import.meta.url)
mkdirSync(to, { recursive: true })
for (const file of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  cpSync(new URL(file, from), new URL(file, to))
}
