/** A linear map from a domain to a range, with "nice" ticks. Enough for every chart here. */
export function linear(d0: number, d1: number, r0: number, r1: number) {
  const span = d1 - d0 || 1;
  const f = (x: number) => r0 + ((x - d0) / span) * (r1 - r0);
  f.invert = (y: number) => d0 + ((y - r0) / (r1 - r0)) * span;
  f.ticks = (count = 5) => niceTicks(d0, d1, count);
  return f;
}

export function niceTicks(a: number, b: number, count = 5): number[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => (hi - lo) / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** "14:05" for today, "Nov 28 14:05" otherwise. */
export function timeLabel(seconds: number, span: number): string {
  const d = new Date(seconds * 1000);
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  if (span < 20 * 3600) return hm;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}${span < 5 * 86400 ? ` ${hm}` : ""}`;
}

export const pathOf = (pts: [number, number][]) =>
  pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join("");

export const stepPathOf = (pts: [number, number][]) =>
  pts
    .map(([x, y], i) => (i === 0 ? `M${x.toFixed(1)},${y.toFixed(1)}` : `H${x.toFixed(1)}V${y.toFixed(1)}`))
    .join("");
