"use client"

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import report from "@/backend/weights/evaluation.json"
import { SiteHeader } from "@/components/site-header"

type Group = { real: boolean; count: number; suspicious_or_higher: number; likely_fake: number }

const NAMES: Record<string, string> = {
  specialist: "Blending & synthetic-face detector (trained here)",
  ffpp: "Face-swap detector (FaceForensics++)",
}
const GROUPS: Record<string, [name: string, note: string]> = {
  portraits: ["Real portraits", "photos"],
  videos: ["Real videos", "compressed clips"],
  "ai-portraits": ["AI-generated portraits", "StyleGAN"],
  Deepfakes: ["Face swap: Deepfakes", "video clips"],
  FaceSwap: ["Face swap: FaceSwap", "video clips"],
  FaceShifter: ["Face swap: FaceShifter", "video clips"],
  Face2Face: ["Changed expression: Face2Face", "video clips"],
  NeuralTextures: ["Changed mouth: NeuralTextures", "video clips"],
}
const percent = (v: number) => `${(v * 100).toFixed(1)}%`

export default function PerformancePage() {
  const groups = Object.entries(report.groups as Record<string, Group>)
  const order = Object.keys(GROUPS)
  const rows = [true, false].map((real) => groups.filter(([, g]) => g.real === real).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)))
  const fakes = rows[1].map(([k]) => k)

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-4xl space-y-12 px-4 py-10">
        <div>
          <h1 className="text-3xl font-bold sm:text-5xl">How accurate is it?</h1>
          <p className="mt-3 max-w-prose text-muted-foreground">
            Measured on people and clips the detectors never saw while learning. Last run {report.date}.
          </p>
        </div>

        {rows.map((list, i) => (
          <section key={i}>
            <h2 className="text-xl font-bold">{i ? "How many fakes are caught" : "How often real faces are wrongly flagged"}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{i ? "Higher is better." : "Lower is better."}</p>
            <div className="mt-4 overflow-x-auto rounded-2xl border border-border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Test set</th>
                    <th className="px-5 py-3 text-right font-medium">Count</th>
                    <th className="px-5 py-3 text-right font-medium">Suspicious or higher (50+)</th>
                    <th className="px-5 py-3 text-right font-medium">Likely manipulated (80+)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {list.map(([k, g]) => (
                    <tr key={k}>
                      <td className="px-5 py-3">
                        {GROUPS[k]?.[0] ?? k} <span className="text-muted-foreground">{GROUPS[k]?.[1]}</span>
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums">{g.count}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{percent(g.suspicious_or_higher)}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{percent(g.likely_fake)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}

        <section>
          <h2 className="text-xl font-bold">Fakes caught against false alarms</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The closer the curve is to the top left, the better. Area under the curve: {report.auc.toFixed(3)} (guessing
            scores 0.5).
          </p>
          <div className="mt-4 h-80 rounded-2xl border border-border bg-card p-4">
            <ResponsiveContainer>
              <LineChart data={report.roc.map(([x, y]) => ({ x: x * 100, y: y * 100 }))} margin={{ bottom: 18, left: 0, right: 12, top: 8 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  label={{ value: "Real faces flagged", position: "bottom", offset: 0, fontSize: 12, fill: "var(--muted-foreground)" }}
                />
                <YAxis
                  domain={[0, 100]}
                  unit="%"
                  width={62}
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  label={{ value: "Fakes caught", angle: -90, position: "insideLeft", fontSize: 12, fill: "var(--muted-foreground)" }}
                />
                <Tooltip
                  formatter={(v) => [`${Number(v).toFixed(1)}%`, "Fakes caught"]}
                  labelFormatter={(v) => `${Number(v).toFixed(1)}% of real faces flagged`}
                  contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8 }}
                />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
                <Line dataKey="y" stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section>
          <h2 className="text-xl font-bold">What each detector contributes</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Area under the curve by type of fake: 1.0 is perfect, 0.5 is guessing. The detectors cover different fakes,
            which is why the highest score counts.
          </p>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Type of fake</th>
                  {Object.keys(report.detectors).map((d) => (
                    <th key={d} className="px-5 py-3 text-right font-medium">{NAMES[d] ?? d}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {fakes.map((k) => (
                  <tr key={k}>
                    <td className="px-5 py-3">{GROUPS[k]?.[0] ?? k}</td>
                    {Object.entries(report.detectors).map(([d, v]) => (
                      <td key={d} className="px-5 py-3 text-right tabular-nums">{(v.auc as Record<string, number>)[k].toFixed(3)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="text-xl font-bold">When the picture quality is worse</h2>
          <p className="mt-2 text-sm text-muted-foreground">Share of all test faces that score 50 or more.</p>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Test files</th>
                  <th className="px-5 py-3 text-right font-medium">Fakes caught</th>
                  <th className="px-5 py-3 text-right font-medium">Real faces flagged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {Object.entries(report.wear).map(([k, v]) => (
                  <tr key={k}>
                    <td className="px-5 py-3 first-letter:uppercase">{k}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{percent(v.fake)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{percent(v.real)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="text-xl font-bold">Known limits</h2>
          <ul className="mt-3 max-w-prose list-disc space-y-2 pl-5 text-muted-foreground">
            <li>The test fakes were made with the same kinds of tools as the training fakes. Expect weaker results on newer ones.</li>
            <li>Pictures from Midjourney, Stable Diffusion, ChatGPT or Gemini have not been measured. Many will be missed.</li>
            <li>Filters, beauty modes and heavy editing can make a real face look suspicious.</li>
            <li>Only faces are examined. Voices, backgrounds and text are not.</li>
          </ul>
        </section>
      </main>
    </div>
  )
}
