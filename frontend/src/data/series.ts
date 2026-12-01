import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { zenithSettlerAbi } from "../generated/abis";
import { deployment } from "../generated/deployment";
import history from "../generated/history.json";
import { unichainClient } from "../lib/chains";
import { isFork } from "../lib/fork";
import type { ZenithState } from "./state";

/** One sleeve at one moment: value per share against the control's (1 = level) and the breaker's best so far. */
export interface Point {
  block: number;
  time: number;
  relative: number;
  peak: number;
  passive: boolean;
}

export type Series = Record<number, Point[]>;

interface RawSample {
  block: number;
  time: number;
  sleeves: Record<string, { relative: string; peak: string; passive: boolean }>;
}

const WAD = 1e18;
const toPoint = (block: number, time: number, s: { relative: string | bigint; peak: string | bigint; passive: boolean }): Point => ({
  block,
  time,
  relative: Number(BigInt(s.relative)) / WAD,
  peak: Number(BigInt(s.peak)) / WAD,
  passive: s.passive,
});

function fromSnapshot(): Series {
  const out: Series = {};
  for (const sample of ((history as { samples?: RawSample[] }).samples ?? [])) {
    for (const [id, s] of Object.entries(sample.sleeves)) {
      (out[Number(id)] ??= []).push(toPoint(sample.block, sample.time, s));
    }
  }
  return out;
}

/** Samples between the snapshot and now, read at past blocks, so the chart has no hole after a deploy. */
async function catchUp(from: number, to: number, toTime: number, ids: number[]): Promise<Series> {
  const out: Series = {};
  if (to - from < 120 || ids.length === 0) return out;
  const count = Math.min(30, Math.floor((to - from) / 60));
  const settler = { address: deployment.unichain.settler, abi: zenithSettlerAbi } as const;
  for (let i = 1; i <= count; i++) {
    const block = Math.round(from + ((to - from) * i) / (count + 1));
    try {
      const r = await unichainClient.multicall({
        blockNumber: BigInt(block),
        allowFailure: true,
        contracts: ids.flatMap((id) => [
          { ...settler, functionName: "relativeValue", args: [BigInt(id)] },
          { ...settler, functionName: "breakers", args: [BigInt(id)] },
        ]),
      });
      ids.forEach((id, j) => {
        const rel = r[2 * j];
        const br = r[2 * j + 1];
        if (rel.status !== "success" || rel.result === 0n) return;
        const [peak, passive] = br.status === "success" ? (br.result as unknown as readonly [bigint, boolean]) : [0n, false];
        (out[id] ??= []).push(toPoint(block, toTime - (to - block), { relative: rel.result as bigint, peak, passive }));
      });
    } catch {
      /* that block's state is pruned on this node: skip it */
    }
  }
  return out;
}

const merge = (...parts: Series[]): Series => {
  const out: Series = {};
  for (const part of parts) for (const [id, pts] of Object.entries(part)) (out[Number(id)] ??= []).push(...pts);
  for (const id of Object.keys(out)) {
    const seen = new Set<number>();
    out[Number(id)] = out[Number(id)]
      .sort((a, b) => a.block - b.block)
      .filter((p) => (seen.has(p.block) ? false : (seen.add(p.block), true)));
  }
  return out;
};

/** The breaker's history for every curator sleeve: build-time snapshot, a catch-up read, then live points. */
export function useSeries(state: ZenithState | undefined): Series {
  const snapshot = useRef(fromSnapshot());
  const [live, setLive] = useState<Series>({});
  const lastBlock = useRef(0);

  const ids = state?.sleeves.filter((s) => s.id !== 0).map((s) => s.id) ?? [];
  const snapshotEnd = (history as { toBlock: number }).toBlock;
  const gap = useQuery({
    queryKey: ["series-gap", snapshotEnd, ids.join(",")],
    enabled: state !== undefined,
    staleTime: Infinity,
    queryFn: () => catchUp(snapshotEnd, Number(state!.block), Number(state!.timestamp), ids),
  });

  useEffect(() => {
    if (!state) return;
    const block = Number(state.block);
    // One point every 15 blocks live, a block a second; on a fork, blocks come only with transactions, so every one.
    if (block - lastBlock.current < (isFork ? 1 : 15)) return;
    lastBlock.current = block;
    setLive((prev) => {
      const next: Series = { ...prev };
      for (const s of state.sleeves) {
        if (!s.breaker || s.breaker.relative === 0n) continue;
        const p = toPoint(block, Number(state.timestamp), s.breaker);
        next[s.id] = [...(next[s.id] ?? []), p].slice(-2000);
      }
      return next;
    });
  }, [state]);

  return merge(snapshot.current, gap.data ?? {}, live);
}
