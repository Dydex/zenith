import type { Sleeve, ZenithState } from "../data/state";
import type { ChainEvent } from "./events";
import { positionAmounts, valueInToken1 } from "./math";

const WAD = 10n ** 18n;

export const SLEEVE_COLORS = ["var(--twin)", "var(--s1)", "var(--s2)", "var(--s3)"];
export const sleeveColor = (id: number) => SLEEVE_COLORS[id] ?? "var(--ink-2)";
export const sleeveName = (id: number) => (id === 0 ? "The twin" : `Sleeve ${id}`);

export type Status = "twin" | "managing" | "tripped" | "closed" | "unshaped" | "empty";

export const STATUS_LABEL: Record<Status, string> = {
  twin: "Benchmark",
  managing: "Managing",
  tripped: "Breaker tripped",
  closed: "Closed: bond short",
  unshaped: "Waiting for a shape",
  empty: "Empty",
};

/** Why a passive sleeve is passive: the last of its Tripped or ForceClosed events says. */
export function statusOf(sleeve: Sleeve, events: ChainEvent[] | undefined): Status {
  if (sleeve.id === 0) return "twin";
  if (sleeve.totalShares === 0n) return "empty";
  if (sleeve.breaker?.passive) {
    const last = [...(events ?? [])]
      .reverse()
      .find(
        (e) =>
          e.source === "settler" &&
          (e.eventName === "Tripped" || e.eventName === "ForceClosed") &&
          Number(e.args.sleeveId) === sleeve.id,
      );
    return last?.eventName === "ForceClosed" ? "closed" : "tripped";
  }
  return sleeve.ranges.length === 0 ? "unshaped" : "managing";
}

/** Value per share against the twin, as a signed fraction (0.0004 = 0.04% ahead). */
export const vsTwin = (sleeve: Sleeve) =>
  sleeve.breaker && sleeve.breaker.relative > 0n ? Number(sleeve.breaker.relative) / 1e18 - 1 : undefined;

/**
 * How far the sleeve is above the trip line, as a fraction of its best: 0.05 when at its best, 0 at the line.
 * Undefined until the breaker has recorded a best.
 */
export function headroom(sleeve: Sleeve, breakerBps: bigint): number | undefined {
  const b = sleeve.breaker;
  if (!b || b.relative === 0n) return undefined;
  const peak = b.peak > b.relative ? b.peak : b.relative; // the next observe() would record a new best
  const line = (peak * (10_000n - breakerBps)) / 10_000n;
  return Number(((b.relative - line) * WAD) / peak) / 1e18;
}

export function tripDue(sleeve: Sleeve, breakerBps: bigint): boolean {
  const b = sleeve.breaker;
  if (!b || b.passive || b.relative === 0n || b.peak === 0n) return false;
  return b.relative * 10_000n < b.peak * (10_000n - breakerBps);
}

/** The bond the sleeve needs, and how many times over the posted bond covers it. */
export function bondCover(sleeve: Sleeve, bondBps: bigint) {
  const required = ((sleeve.value ?? 0n) * bondBps) / 10_000n;
  const bond = sleeve.account?.bond ?? 0n;
  return { bond, required, cover: required === 0n ? undefined : Number((bond * 1000n) / required) / 1000 };
}

/** When the sleeve's current scoring period ends, in seconds since the epoch. */
export const periodEnd = (sleeve: Sleeve, state: ZenithState) =>
  sleeve.score.periodStart === 0n ? undefined : Number(sleeve.score.periodStart + state.period);

/** Tokens in a sleeve right now: idle plus every position at the current price. */
export function holdings(sleeve: Sleeve, sqrtPriceX96: bigint) {
  let amount0 = sleeve.idle0;
  let amount1 = sleeve.idle1;
  for (const r of sleeve.ranges) {
    const a = positionAmounts(r.tickLower, r.tickUpper, r.liquidity, sqrtPriceX96);
    amount0 += a.amount0;
    amount1 += a.amount1;
  }
  return { amount0, amount1, value: valueInToken1(amount0, amount1, sqrtPriceX96) };
}

export const perShare = (sleeve: Sleeve) =>
  sleeve.totalShares === 0n || sleeve.value === undefined ? undefined : (sleeve.value * WAD) / sleeve.totalShares;

export const pct = (x: number, digits = 2) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(digits)}%`;
