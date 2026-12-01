import { decodeEventLog, hexToBigInt, toHex, type Abi, type Address, type Hex } from "viem";

import { poolManagerAbi, zenithHookAbi, zenithKeeperAbi, zenithSettlerAbi } from "../generated/abis";
import { deployment } from "../generated/deployment";
import history from "../generated/history.json";
import { unichainClient } from "./chains";
import { isFork } from "./fork";
import { poolId } from "./pool";

/**
 * Zenith's events: a snapshot taken at build time from Blockscout's archive (scripts/snapshot.mjs), then new blocks
 * polled live from the RPC. The public RPC prunes old logs and Blockscout rate-limits polling, so each does the part
 * it is good at.
 */
/**
 * The gap between the snapshot and the head comes from Blockscout, which keeps every log. The RPCs cannot serve it:
 * publicnode prunes old logs, and the official endpoint caps a request at 1,000 blocks while Unichain makes 86,400 a
 * day. Blockscout limits each visitor's IP to a few requests a minute, so the app asks the site's own /api/logs, which
 * fetches from Blockscout and caches each range at Vercel's edge for every visitor; the range ends on a WINDOW
 * boundary, so every visitor in the same window asks for the same one. Without the function (local development, tests)
 * the app asks Blockscout directly. The newest blocks, which Blockscout may not have indexed yet, come from the RPC.
 */
const BLOCKSCOUT = "https://unichain-sepolia.blockscout.com/api";
const RPC_SPAN = 1_000n;
const TAIL = 900n;
const WINDOW = 1_200n;
const BLOCKSCOUT_PAGE = 1_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function blockscoutPage(stream: Stream, from: bigint, to: bigint): Promise<RawLog[]> {
  const params: Record<string, string> = {
    module: "logs",
    action: "getLogs",
    fromBlock: from.toString(),
    toBlock: to.toString(),
    address: stream.address,
  };
  if (stream.topics?.[1]) params.topic1 = stream.topics[1];
  const url = `${BLOCKSCOUT}?${new URLSearchParams(params)}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url);
    if (res.status === 429) {
      await sleep(1500 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`Blockscout ${res.status}`);
    const body = (await res.json()) as { result?: unknown; message?: string };
    if (Array.isArray(body.result)) {
      return (body.result as RawLog[]).map((l) => ({ ...l, topics: l.topics.filter((t): t is Hex => t !== null) }));
    }
    if (body.message === "No logs found" || body.result === null) return [];
    throw new Error(`Blockscout: ${body.message}`);
  }
  throw new Error("Blockscout kept rate-limiting");
}

/** A range from the site's cached /api/logs function, or null where there is none. */
async function cachedLogs(stream: Stream, from: bigint, to: bigint): Promise<RawLog[] | null> {
  if (typeof window === "undefined" || !window.location.protocol.startsWith("http")) return null;
  // The deployed site serves it at its own origin; a local copy, such as one pointed at a fork, uses the deployed one.
  const base = window.location.hostname === "zenith-hook.vercel.app" ? "" : "https://zenith-hook.vercel.app";
  try {
    const res = await fetch(`${base}/api/logs?source=${stream.source}&from=${from}&to=${to}`);
    if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return null;
    return ((await res.json()) as { logs: RawLog[] }).logs;
  } catch {
    return null;
  }
}

/** Every log of a stream in [from, to] from Blockscout, a page at a time. */
async function blockscoutLogs(stream: Stream, from: bigint, to: bigint): Promise<RawLog[]> {
  const found: RawLog[] = [];
  for (let start = from; ; ) {
    const batch = await blockscoutPage(stream, start, to);
    found.push(...batch);
    if (batch.length < BLOCKSCOUT_PAGE) return found;
    // A full page restarts at its last block; duplicates are dropped when merged.
    const last = hexToBigInt(batch[batch.length - 1].blockNumber);
    if (last === start) throw new Error(`more than a page of logs in block ${start}`);
    start = last;
  }
}

export type Source = "hook" | "settler" | "keeper" | "pool";

export interface ChainEvent {
  source: Source;
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  /** Seconds since the epoch. Unichain Sepolia makes exactly one block a second. */
  timestamp: number;
}

interface Stream {
  source: Source;
  abi: Abi;
  address: Address;
  topics?: (Hex | null)[];
  from: bigint;
}

const streams: Stream[] = [
  { source: "hook", abi: zenithHookAbi as Abi, address: deployment.unichain.hook, from: BigInt(deployment.unichain.deployBlock) },
  { source: "settler", abi: zenithSettlerAbi as Abi, address: deployment.unichain.settler, from: BigInt(deployment.unichain.deployBlock) },
  { source: "keeper", abi: zenithKeeperAbi as Abi, address: deployment.unichain.keeper, from: BigInt(deployment.unichain.keeperBlock) },
  { source: "pool", abi: poolManagerAbi as Abi, address: deployment.unichain.poolManager, topics: [null, poolId], from: BigInt(deployment.unichain.deployBlock) },
];

interface RawLog {
  blockNumber: Hex;
  logIndex: Hex;
  transactionHash: Hex;
  data: Hex;
  topics: Hex[];
  /** Blockscout's logs carry their block's time; the RPC's do not. */
  timeStamp?: Hex;
}

function decode(stream: Stream, raw: RawLog, timestamp: (block: bigint) => number): ChainEvent | null {
  try {
    const { eventName, args } = decodeEventLog({ abi: stream.abi, data: raw.data, topics: raw.topics as [Hex, ...Hex[]] });
    const blockNumber = hexToBigInt(raw.blockNumber);
    return {
      source: stream.source,
      eventName: String(eventName),
      args: (args ?? {}) as Record<string, unknown>,
      blockNumber,
      logIndex: Number(hexToBigInt(raw.logIndex)),
      transactionHash: raw.transactionHash,
      timestamp: raw.timeStamp ? Number(hexToBigInt(raw.timeStamp)) : timestamp(blockNumber),
    };
  } catch {
    return null; // an event this app does not use
  }
}

async function stampFromBlocks(raws: RawLog[]) {
  const blocks = [...new Set(raws.filter((r) => !r.timeStamp).map((r) => r.blockNumber))];
  const times = new Map(
    await Promise.all(
      blocks.map(async (b) => [b, (await unichainClient.getBlock({ blockNumber: hexToBigInt(b) })).timestamp] as const),
    ),
  );
  for (const r of raws) if (!r.timeStamp) r.timeStamp = toHex(times.get(r.blockNumber)!);
}

const key = (e: ChainEvent) => `${e.transactionHash}:${e.logIndex}`;

export class EventLog {
  private events: ChainEvent[] = [];
  private seen = new Set<string>();
  private next = new Map<Source, bigint>();
  private anchor: { block: bigint; timestamp: number } | null = null;

  constructor() {
    const snapshotEnd = BigInt(history.toBlock);
    for (const stream of streams) {
      const start = snapshotEnd >= stream.from ? snapshotEnd + 1n : stream.from;
      this.next.set(stream.source, start);
    }
  }

  private timestamp = (block: bigint) =>
    this.anchor ? this.anchor.timestamp - Number(this.anchor.block - block) : 0;

  private snapshotLoaded = false;

  /**
   * Loads the snapshot once, then any blocks after it up to `latest`. Each batch is kept before its stream's cursor
   * moves, so a failed request loses nothing: the next call retries from where that stream stopped.
   */
  async update(latest: { number: bigint; timestamp: bigint }): Promise<ChainEvent[]> {
    this.anchor = { block: latest.number, timestamp: Number(latest.timestamp) };
    if (!this.snapshotLoaded) {
      const snapshot = history.logs as Record<Source, RawLog[]>;
      const fromSnapshot: ChainEvent[] = [];
      for (const stream of streams) {
        for (const raw of snapshot[stream.source] ?? []) {
          const e = decode(stream, raw, this.timestamp);
          if (e) fromSnapshot.push(e);
        }
      }
      this.merge(fromSnapshot);
      this.snapshotLoaded = true;
    }
    for (const stream of streams) {
      const from = this.next.get(stream.source)!;
      if (from > latest.number) continue;
      const batch: ChainEvent[] = [];
      const raws = await this.fetchRange(stream, from, latest.number);
      // On a fork the clock can jump, so a block's time cannot be worked out from its number: ask for it.
      if (isFork) await stampFromBlocks(raws);
      for (const raw of raws) {
        const e = decode(stream, raw, this.timestamp);
        if (e) batch.push(e);
      }
      this.merge(batch);
      this.next.set(stream.source, latest.number + 1n);
    }
    return this.events;
  }

  private merge(added: ChainEvent[]) {
    const fresh = added.filter((e) => !this.seen.has(key(e)));
    if (fresh.length === 0) return;
    for (const e of fresh) this.seen.add(key(e));
    this.events = [...this.events, ...fresh].sort((a, b) =>
      a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
    );
  }

  private async fetchRange(stream: Stream, from: bigint, to: bigint): Promise<RawLog[]> {
    const found: RawLog[] = [];
    let start = from;
    const until = ((to - TAIL) / WINDOW) * WINDOW; // on a window boundary, at least TAIL behind the head
    if (until >= from) {
      found.push(...((await cachedLogs(stream, from, until)) ?? (await blockscoutLogs(stream, from, until))));
      start = until + 1n;
    }
    for (; start <= to; start += RPC_SPAN) {
      const end = start + RPC_SPAN - 1n < to ? start + RPC_SPAN - 1n : to;
      const logs = await unichainClient.request({
        method: "eth_getLogs",
        params: [{ address: stream.address, topics: stream.topics as never, fromBlock: toHex(start), toBlock: toHex(end) }],
      });
      found.push(...(logs as unknown as RawLog[]));
    }
    return found;
  }
}

export const eventLog = new EventLog();
