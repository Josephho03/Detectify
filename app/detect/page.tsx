"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { FileVideo, Loader2, Upload, X } from "lucide-react"
import ChatWidget from "@/components/ChatWidget"
import { ResultView } from "@/components/detect/result-view"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { LIMITS, analyse, logScan, mediaKind, validateFile } from "@/lib/detect/api"
import { VERDICT_STYLE, toPercent, type DetectionResult } from "@/lib/detect/types"

type Item = {
  id: string
  file: File
  url: string
  status: "waiting" | "running" | "done" | "failed"
  result?: DetectionResult
  error?: string
}

const MAX_FILES = 10

export default function DetectPage() {
  const [items, setItems] = useState<Item[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const running = useRef<{ id: string; abort: AbortController } | null>(null)

  const update = (id: string, patch: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...patch } : i)))

  const addFiles = useCallback((files: File[]) => {
    const room = MAX_FILES - itemsRef.current.length
    const issues = files.map(validateFile).filter((m): m is string => m !== null)
    const valid = files.filter((f) => validateFile(f) === null)
    if (valid.length > room) issues.push(`You can queue up to ${MAX_FILES} files at a time.`)
    const added = valid.slice(0, room).map<Item>((file) => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
      status: "waiting",
    }))
    setProblems(issues)
    if (added.length) {
      setItems((all) => [...all, ...added])
      setSelectedId((current) => current ?? added[0].id)
    }
  }, [])

  // Work through the queue one file at a time.
  useEffect(() => {
    if (running.current) return
    const next = items.find((i) => i.status === "waiting")
    if (!next) return
    const abort = new AbortController()
    running.current = { id: next.id, abort }
    update(next.id, { status: "running" })
    analyse(next.file, abort.signal)
      .then((result) => {
        running.current = null
        update(next.id, { status: "done", result })
        logScan(result).catch((e) => console.error("Could not save the scan:", e))
      })
      .catch((e: Error) => {
        running.current = null
        update(next.id, { status: "failed", error: e.message })
      })
  }, [items])

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length) addFiles(files)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [addFiles])

  useEffect(
    () => () => {
      running.current?.abort.abort()
      itemsRef.current.forEach((i) => URL.revokeObjectURL(i.url))
    },
    []
  )

  const remove = (item: Item) => {
    if (running.current?.id === item.id) running.current.abort.abort()
    URL.revokeObjectURL(item.url)
    const rest = items.filter((i) => i.id !== item.id)
    setItems(rest)
    if (selectedId === item.id) setSelectedId(rest[0]?.id ?? null)
  }

  const selected = items.find((i) => i.id === selectedId) ?? null
  const result = selected?.result

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
        <div className="mb-8 print:hidden">
          <h1 className="text-3xl font-bold sm:text-5xl">Check a photo or video</h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Every face is examined for face swaps, blending and AI generation. You see the evidence behind each result.
          </p>
        </div>

        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept="image/*,video/*"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ""
          }}
        />

        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            addFiles(Array.from(e.dataTransfer.files))
          }}
          className={`w-full rounded-2xl border-2 border-dashed transition-colors print:hidden ${
            items.length ? "px-4 py-5" : "px-4 py-16"
          } ${dragging ? "border-primary bg-primary/10" : "border-border hover:border-primary/60 hover:bg-primary/5"}`}
        >
          <Upload className={`mx-auto text-primary ${items.length ? "h-6 w-6" : "h-12 w-12"}`} />
          <span className="mt-3 block font-medium">
            {items.length ? "Add more files" : "Drop files here, paste, or click to choose"}
          </span>
          {!items.length && (
            <span className="mt-1 block text-sm text-muted-foreground">
              Images up to {LIMITS.image} MB, videos up to {LIMITS.video} MB. Clear, front-facing faces work best.
            </span>
          )}
        </button>

        {problems.length > 0 && (
          <ul role="alert" className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm print:hidden">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}

        {items.length > 0 && (
          <ul className="mt-5 flex gap-3 overflow-x-auto pb-2 print:hidden">
            {items.map((item) => (
              <li key={item.id} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  aria-pressed={item.id === selectedId}
                  className={`w-36 overflow-hidden rounded-xl border-2 bg-card text-left ${
                    item.id === selectedId ? "border-primary" : "border-border"
                  }`}
                >
                  {mediaKind(item.file) === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.url} alt="" className="h-20 w-full object-cover" />
                  ) : (
                    <span className="flex h-20 items-center justify-center bg-muted">
                      <FileVideo className="h-7 w-7 text-muted-foreground" />
                    </span>
                  )}
                  <span className="block truncate px-2 pt-1.5 text-xs">{item.file.name}</span>
                  <span className="block px-2 pb-2 text-xs text-muted-foreground">
                    {item.status === "waiting" && "Waiting"}
                    {item.status === "running" && "Analysing…"}
                    {item.status === "failed" && <span className="text-red-600 dark:text-red-400">Failed</span>}
                    {item.result && (
                      <span className={VERDICT_STYLE[item.result.verdict].text}>
                        {VERDICT_STYLE[item.result.verdict].label}
                      </span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => remove(item)}
                  aria-label={`Remove ${item.file.name}`}
                  className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-black"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6">
          {selected && (selected.status === "running" || selected.status === "waiting") && (
            <div className="rounded-2xl border border-border bg-card p-12 text-center" aria-live="polite">
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />
              <p className="mt-4 font-medium">
                {selected.status === "running" ? `Analysing ${selected.file.name}` : "Waiting for the file before it"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {mediaKind(selected.file) === "video"
                  ? "Videos can take a minute without a graphics card."
                  : "This usually takes a few seconds."}
              </p>
            </div>
          )}
          {selected?.status === "failed" && (
            <div role="alert" className="rounded-2xl border border-red-500/40 bg-red-500/10 p-8 text-center">
              <p className="font-medium">{selected.error}</p>
              <Button className="mt-4" onClick={() => update(selected.id, { status: "waiting", error: undefined })}>
                Try again
              </Button>
            </div>
          )}
          {selected && result && <ResultView key={selected.id} result={result} file={selected.file} url={selected.url} />}
        </div>
      </main>

      <div className="print:hidden">
        <ChatWidget
          title="Detectify Assistant"
          context={{
            page: "detect",
            mode: result?.media,
            verdict: result?.verdict,
            score: result?.score != null ? toPercent(result.score) : undefined,
            reasons: result?.reasons,
            detectors: result?.faces[0]?.detectors.map((d) => `${d.name}: ${toPercent(d.score)}`),
          }}
        />
      </div>
    </div>
  )
}
