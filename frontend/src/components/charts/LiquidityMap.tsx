import { useMemo, useState } from "react";

import type { Range, ZenithState } from "../../data/state";
import { sleeveColor, sleeveName } from "../../lib/derive";
import { fmtPrice } from "../../lib/format";
import { maxUsableTick, minUsableTick, priceAtTick } from "../../lib/math";
import { useWidth } from "../ui";
import { linear } from "./scale";

const STEADY_TICKS = 30;

interface Layer {
  id: number;
  ranges: Range[];
}

/**
 * Every sleeve's liquidity over price, stacked, the twin at the bottom. Heights are liquidity, the quantity a swap
 * actually trades against, so a narrow range stands tall and the full-range twin lies flat across everything.
 */
export function LiquidityMap({
  state,
  preview,
  previewColor = "var(--ink)",
  height = 300,
  compact,
}: {
  state: ZenithState;
  preview?: Range[];
  previewColor?: string;
  height?: number;
  compact?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [zoom, setZoom] = useState<"fit" | "wide">("fit");
  const [hover, setHover] = useState<{ x: number; tick: number } | null>(null);
  const spacing = 60;
  const fullLo = minUsableTick(spacing);
  const fullHi = maxUsableTick(spacing);

  const layers: Layer[] = useMemo(
    () => state.sleeves.filter((s) => s.ranges.length > 0).map((s) => ({ id: s.id, ranges: s.ranges })),
    [state.sleeves],
  );

  // The window: wide enough for every concentrated range and the preview, centred near the price.
  const [lo, hi] = useMemo(() => {
    if (zoom === "wide") return [state.tick - 7000, state.tick + 7000];
    const bounds: number[] = [state.tick - 900, state.tick + 900];
    for (const l of layers)
      for (const r of l.ranges) {
        if (r.tickLower > fullLo) bounds.push(r.tickLower);
        if (r.tickUpper < fullHi) bounds.push(r.tickUpper);
      }
    for (const r of preview ?? []) bounds.push(r.tickLower, r.tickUpper);
    const a = Math.min(...bounds);
    const b = Math.max(...bounds);
    const pad = Math.max(240, (b - a) * 0.12);
    return [Math.max(fullLo, a - pad), Math.min(fullHi, b + pad)];
  }, [zoom, state.tick, layers, preview, fullLo, fullHi]);

  // Piecewise-constant stacks between every range boundary inside the window.
  const segments = useMemo(() => {
    const cuts = new Set<number>([lo, hi]);
    for (const l of layers) for (const r of l.ranges) [r.tickLower, r.tickUpper].forEach((t) => t > lo && t < hi && cuts.add(t));
    for (const r of preview ?? []) [r.tickLower, r.tickUpper].forEach((t) => t > lo && t < hi && cuts.add(t));
    const xs = [...cuts].sort((a, b) => a - b);
    return xs.slice(0, -1).map((a, i) => {
      const b = xs[i + 1];
      const mid = (a + b) / 2;
      const stack = layers.map((l) => ({
        id: l.id,
        liquidity: l.ranges.reduce((sum, r) => (r.tickLower <= mid && mid < r.tickUpper ? sum + Number(r.liquidity) : sum), 0),
      }));
      const ghost = (preview ?? []).reduce((sum, r) => (r.tickLower <= mid && mid < r.tickUpper ? sum + Number(r.liquidity) : sum), 0);
      return { a, b, stack, ghost };
    });
  }, [layers, preview, lo, hi]);

  const margin = { top: 34, right: 12, bottom: 30, left: 12 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const yMax = Math.max(1, ...segments.map((s) => Math.max(s.stack.reduce((t, x) => t + x.liquidity, 0), s.ghost))) * 1.08;
  const x = linear(lo, hi, margin.left, margin.left + innerW);
  const y = linear(0, yMax, margin.top + innerH, margin.top);

  const open = state.openTick;
  const priceTicks = useMemo(() => {
    const n = Math.max(3, Math.floor(innerW / 110));
    return Array.from({ length: n + 1 }, (_, i) => Math.round(lo + ((hi - lo) * i) / n));
  }, [lo, hi, innerW]);

  const hovered = hover ? segments.find((s) => s.a <= hover.tick && hover.tick < s.b) : undefined;
  const hoveredTotal = hovered ? hovered.stack.reduce((t, s) => t + s.liquidity, 0) : 0;

  return (
    <div className="liqmap" ref={ref}>
      {!compact && (
        <div className="spread chart-head">
          <div className="legend">
            {layers.map((l) => (
              <span key={l.id}>
                <span className="swatch" style={{ background: sleeveColor(l.id) }} />
                {sleeveName(l.id)}
                {l.id === 0 ? ", full range" : ""}
              </span>
            ))}
            {preview && preview.length > 0 && (
              <span>
                <span className="swatch" style={{ border: `1.5px dashed ${previewColor}` }} /> Your new shape
              </span>
            )}
            <span>
              <span className="swatch" style={{ background: "var(--trip)", width: 2 }} /> Price
            </span>
            <span>
              <span className="swatch" style={{ background: "var(--ink)", height: 4 }} /> Steady band: ±30 ticks of the block's open
            </span>
          </div>
          <div className="seg" role="group" aria-label="Zoom">
            <button aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")}>
              Fit shapes
            </button>
            <button aria-pressed={zoom === "wide"} onClick={() => setZoom("wide")}>
              Wide
            </button>
          </div>
        </div>
      )}
      <div style={{ position: "relative" }}>
        <svg
          className="chart"
          width={width}
          height={height}
          role="img"
          aria-label="Liquidity of every Zenith sleeve over price"
          onMouseMove={(e) => {
            const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = e.clientX - rect.left;
            setHover({ x: px, tick: x.invert(px) });
          }}
          onMouseLeave={() => setHover(null)}
        >
          {segments.map((s) => {
            let base = 0;
            return (
              <g key={s.a}>
                {s.stack.map((l) => {
                  if (l.liquidity === 0) return null;
                  const y0 = y(base);
                  base += l.liquidity;
                  const y1 = y(base);
                  return (
                    <rect
                      key={l.id}
                      x={x(s.a)}
                      width={Math.max(0.5, x(s.b) - x(s.a))}
                      y={y1}
                      height={Math.max(0.5, y0 - y1)}
                      fill={sleeveColor(l.id)}
                      fillOpacity={l.id === 0 ? 0.45 : 0.82}
                    />
                  );
                })}
              </g>
            );
          })}
          {(preview ?? []).map((r, i) => (
            <rect
              key={`p${i}`}
              x={x(Math.max(lo, r.tickLower))}
              width={Math.max(1, x(Math.min(hi, r.tickUpper)) - x(Math.max(lo, r.tickLower)))}
              y={y(Number(r.liquidity))}
              height={Math.max(1, y(0) - y(Number(r.liquidity)))}
              fill="none"
              stroke={previewColor}
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          ))}
          <line x1={margin.left} x2={margin.left + innerW} y1={y(0)} y2={y(0)} stroke="var(--ink)" />
          {/* The steady band: liquidity can only be added while the price is within 30 ticks of the block's open. */}
          <rect
            x={x(Math.max(lo, open - STEADY_TICKS))}
            width={Math.max(2, x(Math.min(hi, open + STEADY_TICKS)) - x(Math.max(lo, open - STEADY_TICKS)))}
            y={margin.top - 4}
            height={4}
            fill="var(--ink)"
          />
          {priceTicks.map((t) => (
            <g key={t} transform={`translate(${x(t)},${y(0)})`}>
              <line y2={4} stroke="var(--ink)" />
              <text y={18} textAnchor="middle">
                {fmtPrice(priceAtTick(t))}
              </text>
            </g>
          ))}
          {open !== state.tick && (
            <line x1={x(open)} x2={x(open)} y1={margin.top} y2={y(0)} stroke="var(--ink)" strokeDasharray="3 3" />
          )}
          <g transform={`translate(${x(state.tick)},0)`}>
            <line y1={margin.top - 6} y2={y(0)} stroke="var(--trip)" strokeWidth={1.5} />
            <text y={margin.top - 12} textAnchor="middle" style={{ fill: "var(--trip)" }}>
              {fmtPrice(Number(state.sqrtPriceX96) ** 2 / 2 ** 192)} zETH per zUSD
            </text>
          </g>
          {hover && <line x1={hover.x} x2={hover.x} y1={margin.top} y2={y(0)} stroke="var(--ink-3)" strokeWidth={0.75} />}
        </svg>
        {hover && hovered && (
          <div className="tooltip" style={{ left: hover.x, top: margin.top + 8 }}>
            <div>
              price {fmtPrice(priceAtTick(hover.tick))} · tick {Math.round(hover.tick)}
            </div>
            {hovered.stack
              .filter((s) => s.liquidity > 0)
              .map((s) => (
                <div key={s.id}>
                  {sleeveName(s.id)} {((s.liquidity / hoveredTotal) * 100).toFixed(1)}% of Zenith's liquidity here
                </div>
              ))}
            {hovered.ghost > 0 && <div>new shape: {(hovered.ghost / Math.max(hoveredTotal, 1)).toFixed(2)}× today's stack</div>}
          </div>
        )}
      </div>
      {!compact && (
        <div className="spread tiny muted chart-foot">
          <span>
            Height is liquidity: what a swap trades against at that price. Narrow ranges stand tall; the twin lies flat.
          </span>
          <span>Dashed: the price at the block's open, which Zenith values everything at.</span>
        </div>
      )}
    </div>
  );
}
