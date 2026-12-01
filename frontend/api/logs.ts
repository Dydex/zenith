/**
 * Zenith's event logs for a past block range, fetched from Blockscout and cached at Vercel's edge.
 *
 * The app ships a snapshot of events taken at build time and fetches everything after it. The public RPCs cannot serve
 * that gap (publicnode prunes old logs; the official endpoint caps a request at 1,000 blocks), and Blockscout limits
 * each visitor's IP to a few requests a minute. So the browser asks here for the gap, in ranges aligned so that every
 * visitor in the same window asks for the same one. A past range never changes, so a successful answer is cached for
 * good and Blockscout sees about one request per stream per window.
 *
 * GET /api/logs?source=hook|settler|keeper|pool&from=<block>&to=<block>
 */
import { encodeAbiParameters, keccak256 } from "viem";

// BEGIN DEPLOYMENT (written by scripts/sync.mjs)
const D = {
  "poolManager": "0x00B036B58a818B1BC34d502D3fE730Db729e62AC",
  "hook": "0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080",
  "settler": "0x0F88c668bc4FD2eb23aC8C8Bff596B55Eb84bA69",
  "keeper": "0x40E93646c2E31f390E734C62b33f9A7e589aC95A",
  "token0": "0x40ADac60aae076D45Ad6D2cd38CC19EA16049E05",
  "token1": "0xF854d8AB5F8A53D78c17b16062E60eE0308e5d0f",
  "fee": 3000,
  "tickSpacing": 60,
  "deployBlock": 69210950
} as const;
// END DEPLOYMENT

const BLOCKSCOUT = "https://unichain-sepolia.blockscout.com/api";
const RPC = "https://sepolia.unichain.org";
/** Blockscout indexes a little behind the head; a range this close to it might come back incomplete. */
const TAIL = 900;
const PAGE = 1_000;

const poolId = keccak256(
  encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
    [D.token0, D.token1, D.fee, D.tickSpacing, D.hook],
  ),
);

const STREAMS: Record<string, { address: string; topic1?: string }> = {
  hook: { address: D.hook },
  settler: { address: D.settler },
  keeper: { address: D.keeper },
  pool: { address: D.poolManager, topic1: poolId },
};

interface RawLog {
  blockNumber: string;
  logIndex: string;
  transactionHash: string;
  data: string;
  topics: (string | null)[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const json = (body: unknown, status: number, cache: string) =>
  new Response(JSON.stringify(body), {
    status,
    // Any origin may read it: a local copy of the app, pointed at a fork, uses the same cached ranges.
    headers: { "content-type": "application/json", "cache-control": cache, "access-control-allow-origin": "*" },
  });

async function head(): Promise<number> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
  });
  const body = (await res.json()) as { result: string };
  return Number(BigInt(body.result));
}

async function page(stream: { address: string; topic1?: string }, from: number, to: number): Promise<RawLog[]> {
  const params = new URLSearchParams({
    module: "logs",
    action: "getLogs",
    fromBlock: String(from),
    toBlock: String(to),
    address: stream.address,
    ...(stream.topic1 ? { topic1: stream.topic1 } : {}),
  });
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`${BLOCKSCOUT}?${params}`);
    if (res.status === 429) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`Blockscout ${res.status}`);
    const body = (await res.json()) as { result?: unknown; message?: string };
    if (Array.isArray(body.result)) return body.result as RawLog[];
    if (body.message === "No logs found" || body.result === null) return [];
    throw new Error(`Blockscout: ${body.message}`);
  }
  throw new Error("Blockscout kept rate-limiting");
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const stream = STREAMS[url.searchParams.get("source") ?? ""];
  const from = Number(url.searchParams.get("from"));
  const to = Number(url.searchParams.get("to"));
  if (!stream || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < D.deployBlock || to < from) {
    return json({ error: "bad request" }, 400, "no-store");
  }
  try {
    if (to > (await head()) - TAIL) return json({ error: "range too close to the head" }, 400, "no-store");
    const found: RawLog[] = [];
    for (let start = from; ; ) {
      const batch = await page(stream, start, to);
      found.push(...batch);
      if (batch.length < PAGE) break;
      const last = Number(BigInt(batch[batch.length - 1].blockNumber));
      if (last === start) throw new Error(`more than a page of logs in block ${start}`);
      start = last; // duplicates from the restart block are dropped by the app
    }
    const logs = found.map((l) => ({ ...l, topics: l.topics.filter((t) => t !== null) }));
    return json({ logs }, 200, "public, max-age=3600, s-maxage=31536000, immutable");
  } catch (e) {
    return json({ error: (e as Error).message }, 502, "no-store");
  }
}
