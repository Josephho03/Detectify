/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  // The detectors carry a version in their address (lib/detect/engine/runtime.ts), so browsers may keep them for good.
  headers: async () => [
    { source: "/engine/models/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    { source: "/engine/ort/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
  ],
}

export default nextConfig
