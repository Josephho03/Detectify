/** Pictures as plain RGB bytes, with the same resizing rules as OpenCV, which the models were trained with. */

export type Box = [number, number, number, number] // x1, y1, x2, y2

export type Picture = { width: number; height: number; data: Uint8ClampedArray } // three bytes per pixel

export function fromRgba({ width, height, data }: { width: number; height: number; data: Uint8ClampedArray }): Picture {
  const out = new Uint8ClampedArray(width * height * 3)
  for (let i = 0, o = 0; i < data.length; i += 4) {
    out[o++] = data[i]
    out[o++] = data[i + 1]
    out[o++] = data[i + 2]
  }
  return { width, height, data: out }
}

export function toImageData(p: Picture): ImageData {
  const out = new ImageData(p.width, p.height)
  for (let i = 0, o = 0; i < p.data.length; o += 4) {
    out.data[o] = p.data[i++]
    out.data[o + 1] = p.data[i++]
    out.data[o + 2] = p.data[i++]
    out.data[o + 3] = 255
  }
  return out
}

export function cut(p: Picture, [x0, y0, x1, y1]: Box): Picture {
  const width = x1 - x0, height = y1 - y0
  const data = new Uint8ClampedArray(width * height * 3)
  for (let y = 0; y < height; y++) {
    const from = ((y + y0) * p.width + x0) * 3
    data.set(p.data.subarray(from, from + width * 3), y * width * 3)
  }
  return { width, height, data }
}

/** For each output position: which inputs count, and how much. */
type Weights = { start: Int32Array; count: number; weight: Float32Array }

/** INTER_AREA: every output pixel is the average of the area it covers. */
function areaWeights(from: number, to: number): Weights {
  const scale = from / to, count = Math.ceil(scale) + 1
  const start = new Int32Array(to), weight = new Float32Array(to * count)
  for (let i = 0; i < to; i++) {
    const a = i * scale, b = Math.min((i + 1) * scale, from)
    start[i] = Math.floor(a)
    for (let k = 0; k < count; k++) {
      const cell = start[i] + k
      weight[i * count + k] = Math.max(0, Math.min(b, cell + 1) - Math.max(a, cell)) / (b - a)
    }
  }
  return { start, count, weight }
}

/** INTER_CUBIC, with OpenCV's constant of -0.75. Positions outside the picture repeat its edge. */
function cubicWeights(from: number, to: number): Weights {
  const A = -0.75, start = new Int32Array(to), weight = new Float32Array(to * 4)
  for (let i = 0; i < to; i++) {
    const at = ((i + 0.5) * from) / to - 0.5, base = Math.floor(at), t = at - base, u = 1 - t
    start[i] = base - 1
    const w0 = ((A * (t + 1) - 5 * A) * (t + 1) + 8 * A) * (t + 1) - 4 * A
    const w1 = ((A + 2) * t - (A + 3)) * t * t + 1
    const w2 = ((A + 2) * u - (A + 3)) * u * u + 1
    weight.set([w0, w1, w2, 1 - w0 - w1 - w2], i * 4)
  }
  return { start, count: 4, weight }
}

function resample(src: ArrayLike<number>, sw: number, sh: number, channels: number, dw: number, dh: number): Float32Array {
  const pick = (from: number, to: number) => (to < from ? areaWeights(from, to) : cubicWeights(from, to))
  const wx = pick(sw, dw), wy = pick(sh, dh)
  const rows = new Float32Array(dw * sh * channels)
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < dw; x++)
      for (let k = 0; k < wx.count; k++) {
        const w = wx.weight[x * wx.count + k]
        if (w === 0) continue
        const from = (y * sw + Math.min(sw - 1, Math.max(0, wx.start[x] + k))) * channels, to = (y * dw + x) * channels
        for (let c = 0; c < channels; c++) rows[to + c] += src[from + c] * w
      }
  const out = new Float32Array(dw * dh * channels), line = dw * channels
  for (let y = 0; y < dh; y++)
    for (let k = 0; k < wy.count; k++) {
      const w = wy.weight[y * wy.count + k]
      if (w === 0) continue
      const from = Math.min(sh - 1, Math.max(0, wy.start[y] + k)) * line, to = y * line
      for (let i = 0; i < line; i++) out[to + i] += rows[from + i] * w
    }
  return out
}

export function resize(p: Picture, width: number, height: number): Picture {
  if (width === p.width && height === p.height) return p
  return { width, height, data: Uint8ClampedArray.from(resample(p.data, p.width, p.height, 3, width, height)) }
}

/** The same for a single sheet of numbers, such as a heatmap. */
export const resizeMap = (map: ArrayLike<number>, w: number, h: number, width: number, height: number) =>
  resample(map, w, h, 1, width, height)

/** Square around the face, side = scale × its longest side. It stays inside the picture, so borders never become a clue. */
export function squareCrop(p: Picture, [x1, y1, x2, y2]: Box, scale: number): { crop: Picture; region: Box } {
  const side = Math.trunc(Math.min(Math.max(x2 - x1, y2 - y1) * scale, p.height, p.width))
  const place = (a: number, b: number, room: number) => Math.trunc(Math.min(Math.max((a + b) / 2 - side / 2, 0), room - side))
  const x0 = place(x1, x2, p.width), y0 = place(y1, y2, p.height)
  const region: Box = [x0, y0, x0 + side, y0 + side]
  return { crop: cut(p, region), region }
}
