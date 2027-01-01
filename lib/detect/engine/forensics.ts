/**
 * Checks that do not use a model: camera details, provenance marks and compression.
 * They support the result. Only an explicit AI label changes the verdict.
 */
import type { ImageMetadata } from "../types"
import { INFERNO, paint } from "./colours"
import { resizeMap, type Picture } from "./pixels"

const EDITORS = /photoshop|gimp|lightroom|snapseed|facetune|faceapp|picsart|canva|meitu|pixelmator|affinity/i
const GENERATORS =
  /stable[ _-]?diffusion|midjourney|dall[·. -]?e|comfyui|automatic1111|invokeai|novelai|adobe firefly|leonardo\.ai|gpt-image|imagen \d|google ai/i
/** IPTC's official marker for media made by a trained model. */
const IPTC_AI = /digitalsourcetype\/(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia)/
const TAGS: Record<number, string> = {
  0x010e: "ImageDescription", 0x010f: "Make", 0x0110: "Model", 0x0131: "Software", 0x0132: "DateTime", 0x013b: "Artist",
}

/** The text fields of a TIFF block, which is how JPEG, PNG and WebP store camera details. */
function readTiff(view: DataView): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    const little = view.getUint16(0) === 0x4949
    const u16 = (at: number) => view.getUint16(at, little), u32 = (at: number) => view.getUint32(at, little)
    if (u16(2) !== 42) return out
    const start = u32(4), count = Math.min(u16(start), 200)
    for (let i = 0; i < count; i++) {
      const entry = start + 2 + i * 12, name = TAGS[u16(entry)], size = u32(entry + 4)
      if (!name || u16(entry + 2) !== 2 || size > 65_536) continue // type 2 is text
      const at = size > 4 ? u32(entry + 8) : entry + 8
      const text = new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at, size))
      out[name] = text.replace(/\0/g, "").trim().slice(0, 120)
    }
  } catch {
    // A damaged or cut-off block: keep what was read.
  }
  return out
}

const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length))

/** Camera fields, plus any text stored in the file by other programs. */
function readFields(bytes: Uint8Array): { format: string | null; exif: Record<string, string>; text: Record<string, string> } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const part = (at: number, size: number) => new DataView(bytes.buffer, bytes.byteOffset + at, Math.max(0, Math.min(size, bytes.length - at)))
  const text: Record<string, string> = {}
  let exif: Record<string, string> = {}

  if (bytes.length > 4 && view.getUint16(0) === 0xffd8) {
    for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; ) {
      const size = view.getUint16(at + 2)
      if (bytes[at + 1] === 0xe1 && ascii(bytes, at + 4, 4) === "Exif") exif = readTiff(part(at + 10, size - 8))
      if (bytes[at + 1] === 0xfe) text.comment = new TextDecoder().decode(bytes.subarray(at + 4, at + 2 + size))
      at += 2 + size
    }
    return { format: "JPEG", exif, text }
  }
  if (bytes.length > 24 && ascii(bytes, 1, 3) === "PNG") {
    for (let at = 8; at + 12 <= bytes.length; ) {
      const size = view.getUint32(at), kind = ascii(bytes, at + 4, 4), body = bytes.subarray(at + 8, at + 8 + size)
      if (kind === "eXIf") exif = readTiff(part(at + 8, size))
      if (kind === "tEXt" || kind === "iTXt" || kind === "zTXt") {
        const end = body.indexOf(0)
        if (end > 0) text[ascii(body, 0, Math.min(end, 80))] = new TextDecoder().decode(body.subarray(end + 1, end + 2001))
      }
      at += 12 + size
    }
    return { format: "PNG", exif, text }
  }
  if (bytes.length > 16 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = view.getUint32(at + 4, true)
      if (ascii(bytes, at, 4) === "EXIF") exif = readTiff(part(ascii(bytes, at + 8, 4) === "Exif" ? at + 14 : at + 8, size))
      at += 8 + size + (size & 1)
    }
    return { format: "WEBP", exif, text }
  }
  return { format: null, exif, text }
}

export function readMetadata(bytes: Uint8Array, type: string, width: number, height: number): ImageMetadata {
  const { format, exif, text } = readFields(bytes)
  const raw = new TextDecoder("latin1").decode(bytes)
  const said = [exif.Software, exif.ImageDescription, exif.Artist, ...Object.entries(text).map(([k, v]) => `${k} ${v}`)].join(" ")
  const generator = said.match(GENERATORS)?.[0]
  // Automatic1111 and ComfyUI store the prompt in these PNG fields.
  const prompt = format === "PNG" && ["parameters", "prompt", "workflow"].some((k) => k in text)
  return {
    format: format ?? type.split("/")[1]?.toUpperCase() ?? null,
    width,
    height,
    camera: [exif.Make, exif.Model].filter(Boolean).join(" ") || null,
    taken_at: exif.DateTime || null,
    software: exif.Software || null,
    editor_detected: exif.Software?.match(EDITORS)?.[0] ?? null,
    has_content_credentials: raw.includes("c2pa") && raw.includes("jumb"),
    ai_label: IPTC_AI.test(raw)
      ? "Marked as AI-generated in its IPTC metadata"
      : generator
        ? `Generator named in metadata: ${generator}`
        : prompt
          ? "Contains image-generation prompt data"
          : null,
  }
}

/** Saves the picture once more as JPEG and shows where it changes most. Areas saved a different number of times stand out. */
export async function compressionMap(canvas: HTMLCanvasElement, picture: Picture, most = 640): Promise<string> {
  const again = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9))
  if (!again) return ""
  const copy = await createImageBitmap(again)
  const second = document.createElement("canvas")
  second.width = picture.width
  second.height = picture.height
  const context = second.getContext("2d", { willReadFrequently: true })!
  context.drawImage(copy, 0, 0)
  const after = context.getImageData(0, 0, picture.width, picture.height).data
  const change = new Float32Array(picture.width * picture.height)
  for (let i = 0; i < change.length; i++) {
    const a = i * 3, b = i * 4
    change[i] = Math.max(
      Math.abs(picture.data[a] - after[b]), Math.abs(picture.data[a + 1] - after[b + 1]), Math.abs(picture.data[a + 2] - after[b + 2])
    )
  }
  const k = Math.min(1, most / Math.max(picture.width, picture.height))
  const w = Math.max(1, Math.round(picture.width * k)), h = Math.max(1, Math.round(picture.height * k))
  const small = k < 1 ? resizeMap(change, picture.width, picture.height, w, h) : change
  const top = Math.max(4, Float32Array.from(small).sort()[Math.floor((small.length - 1) * 0.995)])
  return paint(w, h, (i) => INFERNO(Math.min(1, small[i] / top)))
}
