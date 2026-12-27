"use client"

import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { THRESHOLDS, VERDICT_STYLE, toPercent } from "@/lib/detect/types"

export function Timeline({
  points,
  onSeek,
}: {
  points: { time: number; score: number }[]
  onSeek: (seconds: number) => void
}) {
  const data = points.map((p) => ({ time: p.time, score: toPercent(p.score) }))
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer>
        <AreaChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: -20 }}
          onClick={(e) => e?.activeLabel !== undefined && onSeek(Number(e.activeLabel))}
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="time"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t) => `${Number(t).toFixed(1)}s`}
            tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            stroke="var(--border)"
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 50, 80, 100]}
            tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            stroke="var(--border)"
          />
          <ReferenceLine y={THRESHOLDS.suspicious} stroke={VERDICT_STYLE.suspicious.hex} strokeDasharray="4 4" />
          <ReferenceLine y={THRESHOLDS.deepfake} stroke={VERDICT_STYLE.deepfake.hex} strokeDasharray="4 4" />
          <Tooltip
            formatter={(v) => [`${v} / 100`, "Score"]}
            labelFormatter={(t) => `At ${Number(t).toFixed(1)}s`}
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--popover-foreground)",
            }}
          />
          <Area
            dataKey="score"
            stroke="var(--primary)"
            strokeWidth={2}
            fill="var(--primary)"
            fillOpacity={0.15}
            dot={{ r: 3, fill: "var(--primary)" }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
