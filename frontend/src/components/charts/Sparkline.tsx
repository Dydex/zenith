import type { Point } from "../../data/series";
import { linear, pathOf } from "./scale";

/** The sleeve against the twin over its life, at a glance. The dashed line is level with the twin. */
export function Sparkline({ points, color }: { points: Point[]; color: string }) {
  const W = 240;
  const H = 56;
  if (points.length < 2) return <svg className="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden />;
  const vals = points.map((p) => p.relative - 1);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const pad = Math.max((hi - lo) * 0.15, 0.0005);
  const x = linear(points[0].time, points[points.length - 1].time, 2, W - 2);
  const y = linear(lo - pad, hi + pad, H - 4, 4);
  const line = pathOf(points.map((p) => [x(p.time), y(p.relative - 1)]));
  const last = points[points.length - 1];
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The sleeve's value against the twin over time">
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--rule-2)" strokeDasharray="2 3" />
      <path d={line} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" />
      <circle cx={x(last.time)} cy={y(last.relative - 1)} r={3} fill={color} />
    </svg>
  );
}
