/** Two colour scales for heatmaps, each given as 33 steps of red, green and blue. */
type Colour = [number, number, number]

const scale = (hex: string) => {
  const steps = hex.match(/.{6}/g)!.map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Colour)
  return (v: number): Colour => {
    const at = Math.min(1, Math.max(0, v)) * (steps.length - 1), i = Math.min(steps.length - 2, Math.floor(at))
    return steps[i].map((c, k) => c + (steps[i + 1][k] - c) * (at - i)) as Colour
  }
}

export const INFERNO = scale(
  "0000040403120b0724150b37210c4a2f0a5b3d09654a0c6b57106e64156e71196e7d1e6d8a226a972766a32c61b0315bbc3754c73e4cd24644db503be45a31eb6628f1731df68013f98e09fb9d07fcac11fbbc21f9cb35f5db4cf2ea69f3f68afcffa4"
)
export const TURBO = scale(
  "30123b392a734040a24456c7466be34680f64294ff37a8fa28bceb1ccdd818ddc21fe9af32f2984ef97d6dfe628bff4ba4fc3cb9f635cdec34dfdf37eecf3af8be39fdac34fe962bfb7e21f46617eb500edf3f08d02f05be2102a91601920b017a0403"
)

/** Draws a picture from a function and returns it as a JPEG address. */
export function paint(width: number, height: number, colour: (i: number) => Colour): string {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")!, image = context.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    image.data.set(colour(i), i * 4)
    image.data[i * 4 + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL("image/jpeg", 0.88)
}
