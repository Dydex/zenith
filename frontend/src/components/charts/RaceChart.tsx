import { useState } from "react";

import type { Point } from "../../data/series";
import { useWidth } from "../ui";
import { linear, niceTicks, pathOf, stepPathOf, timeLabel } from "./scale";

export interface Marker {
  time: number;
  label: string;
  tone: "trip" | "ink";
}

const pctLabel = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(Math.abs(v) < 0.01 ? 2 : 1)}%`;

/**
 * The race against the twin: the sleeve's value per share over the twin's (0 = level), the best it has reached, and
 * the trip line 5% below that best. Everything under the line is where the breaker takes the sleeve passive.
 */
export function RaceChart({
  points,
  color,
  breaker = 0.05,
  markers = [],
  height = 280,
}: {
  points: Point[];
  color: string;
  breaker?: number;
  markers?: Marker[];
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  if (points.length < 2) {
    return (
      <div ref={ref} className="chart-empty" style={{ height }}>
        The breaker's history appears here once this sleeve has run for a few minutes.
      </div>
    );
  }

  // The best so far, as the breaker sees it: the recorded peak, or the value itself once it rises above.
  let best = 0;
  const rows = points.map((p) => {
    best = Math.max(best, p.peak, p.relative);
    return { ...p, best, line: best * (1 - breaker) };
  });

  const margin = { top: 16, right: 56, bottom: 28, left: 8 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const t0 = rows[0].time;
  const t1 = rows[rows.length - 1].time;
  const vals = rows.flatMap((r) => [r.relative - 1, r.best - 1, r.line - 1]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals, 0);
  const pad = (hi - lo) * 0.12 || 0.005;
  const x = linear(t0, t1, margin.left, margin.left + innerW);
  const y = linear(lo - pad, hi + pad, margin.top + innerH, margin.top);

  const value = rows.map((r) => [x(r.time), y(r.relative - 1)] as [number, number]);
  const bestPath = stepPathOf(rows.map((r) => [x(r.time), y(r.best - 1)]));
  const linePts = rows.map((r) => [x(r.time), y(r.line - 1)] as [number, number]);
  const tripLine = stepPathOf(linePts);
  const zone = `${tripLine}V${margin.top + innerH}H${linePts[0][0]}Z`;
  const yTicks = niceTicks(lo - pad, hi + pad, 5);
  const nX = Math.max(2, Math.floor(innerW / 130));
  const xTicks = Array.from({ length: nX + 1 }, (_, i) => t0 + ((t1 - t0) * i) / nX);

  const hovered = hover === null ? undefined : rows.reduce((a, b) => (Math.abs(b.time - hover) < Math.abs(a.time - hover) ? b : a));
  const last = rows[rows.length - 1];

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <svg
        className="chart"
        width={width}
        height={height}
        role="img"
        aria-label="The sleeve's value against the twin over time, with the breaker's trip line"
        onMouseMove={(e) => setHover(x.invert(e.clientX - (e.currentTarget as SVGSVGElement).getBoundingClientRect().left))}
        onMouseLeave={() => setHover(null)}
      >
        <g className="grid">
          {yTicks.map((v) => (
            <line key={v} x1={margin.left} x2={margin.left + innerW} y1={y(v)} y2={y(v)} />
          ))}
        </g>
        <path d={zone} fill="var(--trip-fill)" />
        <path d={tripLine} fill="none" stroke="var(--trip)" strokeWidth={1.25} strokeDasharray="5 4" />
        <path d={bestPath} fill="none" stroke="var(--ink-3)" strokeWidth={1} />
        <line x1={margin.left} x2={margin.left + innerW} y1={y(0)} y2={y(0)} stroke="var(--twin)" strokeWidth={1.25} />
        <path d={pathOf(value)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        {markers
          .filter((m) => m.time >= t0 && m.time <= t1)
          .map((m, i) => (
            <g key={i} transform={`translate(${x(m.time)},0)`}>
              <line y1={margin.top} y2={margin.top + innerH} stroke={m.tone === "trip" ? "var(--trip)" : "var(--ink-3)"} strokeDasharray="1 3" />
              <text y={margin.top - 4} textAnchor="middle" style={{ fill: m.tone === "trip" ? "var(--trip)" : undefined }}>
                {m.label}
              </text>
            </g>
          ))}
        {yTicks.map((v) => (
          <text key={v} x={margin.left + innerW + 6} y={y(v) + 3}>
            {pctLabel(v)}
          </text>
        ))}
        {xTicks.map((t, i) => (
          <text key={i} x={x(t)} y={height - 8} textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}>
            {timeLabel(t, t1 - t0)}
          </text>
        ))}
        {/* Direct labels at the right edge instead of a legend. */}
        <text x={margin.left + innerW - 4} y={y(0) - 5} textAnchor="end" style={{ fill: "var(--twin)" }}>
          the twin
        </text>
        <text x={margin.left + innerW - 4} y={y(last.line - 1) + 12} textAnchor="end" style={{ fill: "var(--trip)" }}>
          trip line
        </text>
        <circle cx={x(last.time)} cy={y(last.relative - 1)} r={3.5} fill={color} />
        {hovered && (
          <g>
            <line x1={x(hovered.time)} x2={x(hovered.time)} y1={margin.top} y2={margin.top + innerH} stroke="var(--ink-3)" strokeWidth={0.75} />
            <circle cx={x(hovered.time)} cy={y(hovered.relative - 1)} r={3.5} fill="var(--paper)" stroke={color} strokeWidth={2} />
          </g>
        )}
      </svg>
      {hovered && (
        <div className="tooltip" style={{ left: x(hovered.time), top: y(hovered.relative - 1) }}>
          <div>{new Date(hovered.time * 1000).toLocaleString()}</div>
          <div>against the twin {pctLabel(hovered.relative - 1)}</div>
          <div>best {pctLabel(hovered.best - 1)} · trips at {pctLabel(hovered.line - 1)}</div>
          {hovered.passive && <div>passive</div>}
        </div>
      )}
    </div>
  );
}
