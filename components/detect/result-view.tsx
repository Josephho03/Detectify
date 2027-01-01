"use client"

import { useRef, useState, type ReactNode } from "react"
import { AlertTriangle, CheckCircle2, Download, Printer, ScanFace, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { VERDICT_STYLE, toPercent, type DetectionResult } from "@/lib/detect/types"
import { DetectorBars, ScoreScale } from "./score-scale"
import { Timeline } from "./timeline"

const ICONS = { authentic: CheckCircle2, suspicious: AlertTriangle, deepfake: XCircle, no_face: ScanFace }

function Panel({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="break-inside-avoid rounded-2xl border border-border bg-card p-5 sm:p-6">
      <h3 className="mb-4 text-base font-semibold">{title}</h3>
      {children}
      {note && <p className="mt-4 text-sm text-muted-foreground">{note}</p>}
    </section>
  )
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right">{value}</dd>
    </div>
  )
}

export function ResultView({ result, file, url }: { result: DetectionResult; file: File; url: string }) {
  const top = result.faces.reduce((best, f, i) => (f.score > (result.faces[best]?.score ?? -1) ? i : best), 0)
  const [selected, setSelected] = useState(top)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const face = result.faces[selected]
  const style = VERDICT_STYLE[result.verdict]
  const Icon = ICONS[result.verdict]

  const downloadJson = () => {
    const slim = { file: file.name, ...result, ela: undefined, faces: result.faces.map((f) => ({ ...f, heatmap: undefined })) }
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([JSON.stringify(slim, null, 2)], { type: "application/json" }))
    link.download = `detectify-${file.name.replace(/\.[^.]+$/, "")}.json`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div id="detectify-report" className="space-y-5">
      <section className={`rounded-2xl border p-5 sm:p-7 ${style.soft}`} aria-live="polite">
        <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
          <div className="flex min-w-0 items-start gap-4">
            <Icon className={`mt-1 h-8 w-8 shrink-0 ${style.text}`} />
            <div className="min-w-0">
              <h2 className="text-2xl font-bold sm:text-3xl">{result.title}</h2>
              <p className="mt-1 max-w-prose text-muted-foreground">{result.message}</p>
              <p className="mt-2 truncate text-sm text-muted-foreground">{file.name}</p>
            </div>
          </div>
          {result.score !== null && (
            <div className="shrink-0 sm:text-right">
              <p className={`text-4xl font-bold tabular-nums ${style.text}`}>{toPercent(result.score)}</p>
              <p className="text-sm text-muted-foreground">suspicion score</p>
            </div>
          )}
        </div>
        {result.score !== null && (
          <div className="mt-6">
            <ScoreScale score={result.score} />
          </div>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title={result.faces.length > 1 ? `${result.faces.length} faces found. Select one` : "Analysed media"}>
          {result.media === "image" ? (
            <div className="relative mx-auto w-fit">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={`Your file ${file.name}`}
                className="max-h-[26rem] w-auto rounded-lg"
                onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              />
              {natural &&
                result.faces.map((f, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelected(i)}
                    aria-pressed={i === selected}
                    aria-label={`Face ${i + 1}, score ${toPercent(f.score)}`}
                    className="absolute rounded-md transition-opacity"
                    style={{
                      left: `${(f.box[0] / natural.w) * 100}%`,
                      top: `${(f.box[1] / natural.h) * 100}%`,
                      width: `${((f.box[2] - f.box[0]) / natural.w) * 100}%`,
                      height: `${((f.box[3] - f.box[1]) / natural.h) * 100}%`,
                      border: `${i === selected ? 3 : 2}px solid ${VERDICT_STYLE[f.verdict].hex}`,
                      opacity: i === selected ? 1 : 0.65,
                    }}
                  >
                    <span
                      className="absolute -top-6 left-[-3px] rounded px-1.5 text-xs font-semibold leading-5 text-black"
                      style={{ background: VERDICT_STYLE[f.verdict].hex }}
                    >
                      {toPercent(f.score)}
                    </span>
                  </button>
                ))}
            </div>
          ) : (
            <>
              <video ref={video} src={url} controls className="mx-auto max-h-[26rem] rounded-lg" />
              {result.faces.length > 1 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {result.faces.map((f, i) => (
                    <Button key={i} size="sm" variant={i === selected ? "default" : "outline"} onClick={() => setSelected(i)}>
                      Person {i + 1}: {toPercent(f.score)}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
        </Panel>

        <Panel title="Why this result">
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
            {result.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {face && (
            <div className="mt-6 border-t border-border pt-5">
              <DetectorBars detectors={face.detectors} />
              <p className="mt-4 text-sm text-muted-foreground">
                Each detector covers different manipulations, so the highest score counts.
              </p>
            </div>
          )}
        </Panel>

        {face?.timeline && face.timeline.length > 1 && (
          <div className="lg:col-span-2">
            <Panel title="Score over time" note="Select a point to jump to that moment. The verdict uses the average, so one odd frame cannot decide it.">
              <Timeline
                points={face.timeline}
                onSeek={(t) => {
                  if (video.current) video.current.currentTime = t
                }}
              />
            </Panel>
          </div>
        )}

        {face?.heatmap && (
          <Panel
            title="Where the detector looked"
            note={`Warmer areas pushed the score up the most (${face.heatmap_detector}). ${
              face.verdict === "authentic" ? "The score stayed low, so this is not evidence of editing." : ""
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={face.heatmap} alt="Heatmap over the selected face" className="mx-auto max-h-80 rounded-lg" />
          </Panel>
        )}

        {result.ela && (
          <Panel
            title="Compression map"
            note="Supporting evidence only. A pasted region can stand out from its surroundings, but so can sharp edges and text."
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={result.ela} alt="Error level analysis of the image" className="mx-auto max-h-80 rounded-lg" />
          </Panel>
        )}

        <Panel title="File details">
          <dl className="divide-y divide-border">
            {result.metadata && (
              <>
                <Row label="Size" value={`${result.metadata.width} × ${result.metadata.height} ${result.metadata.format ?? ""}`} />
                <Row label="Camera" value={result.metadata.camera ?? "Not recorded"} />
                <Row label="Taken" value={result.metadata.taken_at ?? "Not recorded"} />
                <Row label="Software" value={result.metadata.software ?? "Not recorded"} />
                <Row label="AI label" value={result.metadata.ai_label ?? "None found"} />
                <Row label="Content Credentials" value={result.metadata.has_content_credentials ? "Present" : "None found"} />
              </>
            )}
            {result.video && (
              <>
                <Row label="Size" value={`${result.video.width} × ${result.video.height}`} />
                <Row label="Length" value={`${result.video.duration}s${result.video.fps ? ` at ${result.video.fps} fps` : ""}`} />
                <Row label="Frames analysed" value={result.video.frames_analysed} />
              </>
            )}
            <Row label="Processing time" value={`${result.processing_time}s`} />
          </dl>
          {result.detectors_missing.length > 0 && (
            <p className="mt-4 text-sm text-amber-700 dark:text-amber-400">
              {result.detectors_missing.length} of the detectors did not run, so this scan can miss more.
            </p>
          )}
        </Panel>
      </div>

      <div className="flex flex-wrap gap-3 print:hidden">
        <Button onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print or save as PDF
        </Button>
        <Button variant="outline" onClick={downloadJson}>
          <Download className="h-4 w-4" /> Download data
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Detectify is a research tool and makes mistakes in both directions. Do not use it as the only basis for an
        accusation or an important decision.
      </p>
    </div>
  )
}
