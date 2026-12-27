"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { Download } from "lucide-react"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { VERDICT_STYLE, type Verdict } from "@/lib/detect/types"
import { supabaseBrowser } from "@/lib/supabase/client"

type Scan = {
  id: string
  media_type: "IMAGE" | "VIDEO"
  result: "REAL" | "FAKE" | "SUSPICIOUS"
  confidence: number
  created_at: string
}

const VERDICT: Record<Scan["result"], Verdict> = { REAL: "authentic", FAKE: "deepfake", SUSPICIOUS: "suspicious" }
const FILTERS = ["ALL", "FAKE", "SUSPICIOUS", "REAL"] as const

export default function HistoryPage() {
  const [scans, setScans] = useState<Scan[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("ALL")

  useEffect(() => {
    const load = async () => {
      const supabase = supabaseBrowser()
      const { data: auth } = await supabase.auth.getUser()
      if (!auth.user) return setFailed(true)
      const { data, error } = await supabase
        .from("scan_logs")
        .select("id, media_type, result, confidence, created_at")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false })
        .limit(500)
      if (error) {
        console.error("Could not load history:", error.message)
        return setFailed(true)
      }
      setScans(data as Scan[])
    }
    load().catch(() => setFailed(true))
  }, [])

  const visible = useMemo(() => (scans ?? []).filter((s) => filter === "ALL" || s.result === filter), [scans, filter])
  const count = (r: Scan["result"]) => (scans ?? []).filter((s) => s.result === r).length

  const exportCsv = () => {
    const rows = visible.map((s) => [s.created_at, s.media_type, s.result, s.confidence].join(","))
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([["date,type,result,confidence", ...rows].join("\n")], { type: "text/csv" }))
    link.download = "detectify-history.csv"
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold sm:text-4xl">Your scans</h1>
            <p className="mt-2 text-muted-foreground">Only results are saved here, never your files.</p>
          </div>
          {visible.length > 0 && (
            <Button variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4" /> Export CSV
            </Button>
          )}
        </div>

        {failed ? (
          <p role="alert" className="mt-8 rounded-xl border border-red-500/40 bg-red-500/10 p-6">
            Your history could not be loaded. Refresh the page or log in again.
          </p>
        ) : scans === null ? (
          <p className="mt-8 text-muted-foreground">Loading…</p>
        ) : scans.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-border bg-card p-12 text-center">
            <p className="font-medium">No scans yet</p>
            <Button asChild className="mt-4">
              <Link href="/detect">Check a photo or video</Link>
            </Button>
          </div>
        ) : (
          <>
            <div className="mt-8 flex flex-wrap gap-2">
              {FILTERS.map((f) => (
                <Button key={f} size="sm" variant={f === filter ? "default" : "outline"} onClick={() => setFilter(f)}>
                  {f === "ALL" ? `All (${scans.length})` : `${VERDICT_STYLE[VERDICT[f]].label} (${count(f)})`}
                </Button>
              ))}
            </div>
            <div className="mt-5 overflow-x-auto rounded-2xl border border-border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-3 py-3 sm:px-5 font-medium">Date</th>
                    <th className="hidden px-3 py-3 font-medium sm:table-cell sm:px-5">Type</th>
                    <th className="px-3 py-3 sm:px-5 font-medium">Result</th>
                    <th className="px-3 py-3 sm:px-5 text-right font-medium">Confidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visible.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-3 sm:px-5">{new Date(s.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td>
                      <td className="hidden px-3 py-3 sm:table-cell sm:px-5">{s.media_type === "IMAGE" ? "Image" : "Video"}</td>
                      <td className={`px-3 py-3 sm:px-5 ${VERDICT_STYLE[VERDICT[s.result]].text}`}>
                        {VERDICT_STYLE[VERDICT[s.result]].label}
                      </td>
                      <td className="px-3 py-3 sm:px-5 text-right tabular-nums">{Math.round(s.confidence)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </div>
  )
}
