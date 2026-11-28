import { useState } from "react";

import { fmtSigned } from "../../lib/format";
import { useWidth } from "../ui";
import { linear, niceTicks, stepPathOf, timeLabel } from "./scale";

export interface ExcessPoint {
  time: number;
  excess: bigint;
}

/** The period's excess over the twin, as each checkpoint left it. Vertical marks are period ends. */
export function ExcessChart({
  points,
  closes,
  now,
  color,
  height = 200,
}: {
  points: ExcessPoint[];
  closes: number[];
  now: number;
  color: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) {
    return (
      <div ref={ref} className="chart-empty" style={{ height }}>
        No checkpoints yet. Every deposit, withdrawal, reshape and poke scores the sleeve.
      </div>
    );
  }
  const margin = { top: 12, right: 72, bottom: 26, left: 8 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const t0 = points[0].time;
  const t1 = Math.max(now, points[points.length - 1].time + 1);
  const vals = points.map((p) => Number(p.excess) / 1e18);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const pad = (hi - lo) * 0.15 || 1e-6;
  const x = linear(t0, t1, margin.left, margin.left + innerW);
  const y = linear(lo - pad, hi + pad, margin.top + innerH, margin.top);
  const pts: [number, number][] = points.map((p, i) => [x(p.time), y(vals[i])]);
  pts.push([x(t1), pts[pts.length - 1][1]]);
  const yTicks = niceTicks(lo - pad, hi + pad, 4);
  const step = yTicks.length > 1 ? Math.abs(yTicks[1] - yTicks[0]) : 1;
  const digits = Math.min(8, (String(+step.toPrecision(2)).split(".")[1] ?? "").length);
  const hovered = hover === null ? undefined : [...points].reverse().find((p) => p.time <= hover);

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <svg
        className="chart"
        width={width}
        height={height}
        role="img"
        aria-label="The sleeve's excess over the twin this period"
        onMouseMove={(e) => setHover(x.invert(e.clientX - (e.currentTarget as SVGSVGElement).getBoundingClientRect().left))}
        onMouseLeave={() => setHover(null)}
      >
        <g className="grid">
          {yTicks.map((v) => (
            <line key={v} x1={margin.left} x2={margin.left + innerW} y1={y(v)} y2={y(v)} />
          ))}
        </g>
        <line x1={margin.left} x2={margin.left + innerW} y1={y(0)} y2={y(0)} stroke="var(--twin)" />
        {closes
          .filter((t) => t >= t0 && t <= t1)
          .map((t) => (
            <g key={t} transform={`translate(${x(t)},0)`}>
              <line y1={margin.top} y2={margin.top + innerH} stroke="var(--ink)" strokeDasharray="1 3" />
              <text y={margin.top + innerH + 22} textAnchor="middle">
                settled
              </text>
            </g>
          ))}
        <path d={stepPathOf(pts)} fill="none" stroke={color} strokeWidth={1.75} />
        {yTicks.map((v) => (
          <text key={v} x={margin.left + innerW + 6} y={y(v) + 3}>
            {Math.abs(v) < step / 1e6 ? "0" : v.toFixed(digits)}
          </text>
        ))}
        <text x={margin.left} y={height - 6}>
          {timeLabel(t0, t1 - t0)}
        </text>
        <text x={margin.left + innerW} y={height - 6} textAnchor="end">
          now
        </text>
      </svg>
      {hovered && hover !== null && (
        <div className="tooltip" style={{ left: x(hover), top: y(Number(hovered.excess) / 1e18) }}>
          <div>{new Date(hovered.time * 1000).toLocaleString()}</div>
          <div>excess {fmtSigned(hovered.excess, 6)} zETH</div>
        </div>
      )}
    </div>
  );
}
