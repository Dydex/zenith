import { decodeEventLog, hexToBigInt, toHex, type Abi, type Address, type Hex } from "viem";

import { poolManagerAbi, zenithHookAbi, zenithKeeperAbi, zenithSettlerAbi } from "../generated/abis";
import { deployment } from "../generated/deployment";
import history from "../generated/history.json";
import { unichainClient } from "./chains";
import { poolId } from "./pool";

/**
 * Zenith's events: a snapshot taken at build time from Blockscout's archive (scripts/snapshot.mjs), then new blocks
 * polled live from the RPC. The public RPC prunes old logs and Blockscout rate-limits polling, so each does the part
 * it is good at.
 */
const CHUNK = 50_000n;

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
      timestamp: timestamp(blockNumber),
    };
  } catch {
    return null; // an event this app does not use
  }
}

const key = (e: ChainEvent) => `${e.transactionHash}:${e.logIndex}`;

class EventLog {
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

  /** Loads the snapshot once, then any blocks after it up to `latest`. */
  async update(latest: { number: bigint; timestamp: bigint }): Promise<ChainEvent[]> {
    const first = this.anchor === null;
    this.anchor = { block: latest.number, timestamp: Number(latest.timestamp) };
    const added: ChainEvent[] = [];
    if (first) {
      const snapshot = history.logs as Record<Source, RawLog[]>;
      for (const stream of streams) {
        for (const raw of snapshot[stream.source] ?? []) {
          const e = decode(stream, raw, this.timestamp);
          if (e) added.push(e);
        }
      }
    }
    for (const stream of streams) {
      const from = this.next.get(stream.source)!;
      if (from > latest.number) continue;
      for (const raw of await this.fetchRange(stream, from, latest.number)) {
        const e = decode(stream, raw, this.timestamp);
        if (e) added.push(e);
      }
      this.next.set(stream.source, latest.number + 1n);
    }
    const fresh = added.filter((e) => !this.seen.has(key(e)));
    if (fresh.length > 0) {
      for (const e of fresh) this.seen.add(key(e));
      this.events = [...this.events, ...fresh].sort((a, b) =>
        a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
      );
    }
    return this.events;
  }

  private async fetchRange(stream: Stream, from: bigint, to: bigint): Promise<RawLog[]> {
    const found: RawLog[] = [];
    for (let start = from; start <= to; start += CHUNK) {
      const end = start + CHUNK - 1n < to ? start + CHUNK - 1n : to;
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
