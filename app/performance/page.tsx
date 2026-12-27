"use client"

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import report from "@/backend/weights/evaluation.json"
import { SiteHeader } from "@/components/site-header"

type Rate = { count: number; flagged_suspicious: number; flagged_deepfake: number }

const NAMES: Record<string, string> = {
  specialist: "Blending & synthetic-face detector (trained here)",
  ffpp: "Face-swap detector (FaceForensics++)",
  dfdc: "Face-swap detector (DFDC challenge)",
}
const CLASS_NAMES: Record<string, string> = {
  real: "Real photos",
  blended: "Blended faces",
  synthetic: "AI-generated faces",
}
const percent = (v: number) => `${(v * 100).toFixed(1)}%`

export default function PerformancePage() {
  const { ensemble, detectors } = report
  const rates = ensemble.rates as Record<string, Rate>
  const fakes = Object.entries(rates).filter(([k]) => k !== "real")
  const robustness = Object.entries(detectors.specialist.robustness)

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-4xl space-y-12 px-4 py-10">
        <div>
          <h1 className="text-3xl font-bold sm:text-5xl">How accurate is it?</h1>
          <p className="mt-3 max-w-prose text-muted-foreground">
            Measured on faces the models never saw in training or calibration. Last run {report.date}.
          </p>
        </div>

        <section>
          <h2 className="text-xl font-bold">Results on the test set</h2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Test faces</th>
                  <th className="px-5 py-3 text-right font-medium">Count</th>
                  <th className="px-5 py-3 text-right font-medium">Flagged at all (50+)</th>
                  <th className="px-5 py-3 text-right font-medium">Called likely fake (80+)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...fakes, ["real", rates.real] as [string, Rate]].map(([k, r]) => (
                  <tr key={k}>
                    <td className="px-5 py-3">
                      {CLASS_NAMES[k] ?? k}
                      {k === "real" && <span className="text-muted-foreground"> (false alarms, lower is better)</span>}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">{r.count}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{percent(r.flagged_suspicious)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{percent(r.flagged_deepfake)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="text-xl font-bold">Fakes caught against false alarms</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The closer the curve is to the top left, the better. Area under the curve: {ensemble.auc.toFixed(3)} (guessing
            scores 0.5).
          </p>
          <div className="mt-4 h-80 rounded-2xl border border-border bg-card p-4">
            <ResponsiveContainer>
              <LineChart data={ensemble.roc.map(([x, y]) => ({ x: x * 100, y: y * 100 }))} margin={{ bottom: 18, left: 0, right: 12, top: 8 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  label={{ value: "Real photos flagged", position: "bottom", offset: 0, fontSize: 12, fill: "var(--muted-foreground)" }}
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
                  labelFormatter={(v) => `${Number(v).toFixed(1)}% of real photos flagged`}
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
            Area under the curve by type of fake: 1.0 is perfect, 0.5 is guessing. This test set has no face-swap videos,
            so it cannot show what the two face-swap detectors were built for.
          </p>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Detector</th>
                  <th className="px-5 py-3 text-right font-medium">Blended</th>
                  <th className="px-5 py-3 text-right font-medium">AI-generated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {Object.entries(detectors).map(([k, d]) => (
                  <tr key={k}>
                    <td className="px-5 py-3">{NAMES[k] ?? k}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{d.auc_blended.toFixed(3)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{d.auc_synthetic.toFixed(3)}</td>
                  </tr>
                ))}
                {robustness.map(([k, r]) => (
                  <tr key={k} className="text-muted-foreground">
                    <td className="px-5 py-3 pl-10">Trained here, images with {k === "clean" ? "no added wear" : k}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{r.auc_blended.toFixed(3)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{r.auc_synthetic.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="text-xl font-bold">Known limits</h2>
          <ul className="mt-3 max-w-prose list-disc space-y-2 pl-5 text-muted-foreground">
            <li>Test AI faces come from the same generator as the training faces, StyleGAN2. Expect weaker results on others.</li>
            <li>Faces made by diffusion models such as Stable Diffusion or Midjourney have not been measured.</li>
            <li>Blended test faces are simulated. Real face-swap videos have not been measured on this version.</li>
            <li>The false alarm rate was measured on photos. Video compression may change it.</li>
            <li>Only faces are examined. Voices, backgrounds and text are not.</li>
          </ul>
        </section>
      </main>
    </div>
  )
}
