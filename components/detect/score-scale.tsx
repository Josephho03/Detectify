"use client"

import { THRESHOLDS, VERDICT_STYLE, toPercent, type Verdict } from "@/lib/detect/types"

const ZONES: { verdict: Verdict; from: number; to: number }[] = [
  { verdict: "authentic", from: 0, to: THRESHOLDS.suspicious },
  { verdict: "suspicious", from: THRESHOLDS.suspicious, to: THRESHOLDS.deepfake },
  { verdict: "deepfake", from: THRESHOLDS.deepfake, to: 100 },
]

/** Where the score falls between the two calibrated thresholds. */
export function ScoreScale({ score }: { score: number }) {
  const value = toPercent(score)
  return (
    <div role="img" aria-label={`Suspicion score ${value} out of 100`}>
      <div className="relative pt-3">
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
          {ZONES.map((z) => (
            <div
              key={z.verdict}
              style={{
                width: `${z.to - z.from}%`,
                background: VERDICT_STYLE[z.verdict].hex,
                opacity: value >= z.from && (value < z.to || z.to === 100) ? 1 : 0.28,
              }}
            />
          ))}
        </div>
        <div
          className="absolute top-1 h-7 w-1 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-card"
          style={{ left: `${Math.min(99, Math.max(1, value))}%` }}
        />
      </div>
      <div className="relative mt-3 h-4 text-xs text-muted-foreground" aria-hidden>
        <span className="absolute left-0">0</span>
        <span className="absolute -translate-x-1/2" style={{ left: "50%" }}>50 suspicious</span>
        <span className="absolute -translate-x-1/2" style={{ left: "80%" }}>80 likely fake</span>
      </div>
    </div>
  )
}

export function DetectorBars({ detectors }: { detectors: { id: string; name: string; score: number; verdict: Verdict }[] }) {
  return (
    <ul className="space-y-4">
      {detectors.map((d) => (
        <li key={d.id}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
            <span>{d.name}</span>
            <span className={`font-mono tabular-nums ${VERDICT_STYLE[d.verdict].text}`}>{toPercent(d.score)}</span>
          </div>
          <div className="h-2 rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{ width: `${toPercent(d.score)}%`, background: VERDICT_STYLE[d.verdict].hex }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}
