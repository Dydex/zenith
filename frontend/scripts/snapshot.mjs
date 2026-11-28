// Saves every Zenith event so far into src/generated/history.json, so the app starts from a full history and only
// polls new blocks live. History comes from Blockscout's archive (the public RPC prunes old logs). Run before a
// deploy; Vercel runs it in the build, and keeps the committed snapshot if Blockscout is unavailable.
//
//   npm run snapshot
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, keccak256 } from "viem";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const target = join(here, "..", "src", "generated", "history.json");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

const zenith = read("deployments/1301.json");
const keeper = read("deployments/keeper-1301.json");
const BLOCKSCOUT = "https://unichain-sepolia.blockscout.com/api";
const RPC = "https://unichain-sepolia-rpc.publicnode.com";
// The pool's ID, computed from the deployment as the PoolManager computes it, so it never goes stale.
const POOL_ID = keccak256(
  encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
    [zenith.token0, zenith.token1, zenith.fee, zenith.tickSpacing, zenith.hook],
  ),
);

const streams = [
  { source: "hook", address: zenith.hook, from: zenith.block },
  { source: "settler", address: zenith.settler, from: zenith.block },
  { source: "keeper", address: keeper.keeper, from: keeper.block },
  { source: "pool", address: zenith.poolManager, topic1: POOL_ID, from: zenith.block },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(stream, from, to) {
  const url = new URL(BLOCKSCOUT);
  url.search = new URLSearchParams({
    module: "logs",
    action: "getLogs",
    fromBlock: String(from),
    toBlock: String(to),
    address: stream.address,
    ...(stream.topic1 ? { topic1: stream.topic1 } : {}),
  }).toString();
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url);
    if (res.status === 429) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`Blockscout ${res.status}`);
    const body = await res.json();
    if (Array.isArray(body.result)) return body.result;
    if (body.message === "No logs found" || body.result === null) return [];
    throw new Error(`Blockscout: ${body.message}`);
  }
  throw new Error("Blockscout kept rate-limiting");
}

async function main() {
  const head = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
  }).then((r) => r.json());
  // Stop a few blocks short of the head, so nothing still being indexed is skipped.
  const toBlock = Number(BigInt(head.result)) - 10;
  const logs = {};
  for (const stream of streams) {
    const found = [];
    let from = stream.from;
    for (;;) {
      const batch = await page(stream, from, toBlock);
      found.push(...batch.map((l) => ({ ...l, topics: l.topics.filter((t) => t !== null) })));
      if (batch.length < 1000) break;
      from = Number(BigInt(batch[batch.length - 1].blockNumber));
      await sleep(500);
    }
    const unique = new Map(found.map((l) => [`${l.transactionHash}:${l.logIndex}`, l]));
    logs[stream.source] = [...unique.values()];
    console.log(`${stream.source}: ${logs[stream.source].length} logs`);
    await sleep(500);
  }
  writeFileSync(target, JSON.stringify({ toBlock, logs }) + "\n");
  console.log(`wrote ${target} up to block ${toBlock}`);
}

main().catch((e) => {
  console.error(`snapshot not refreshed: ${e.message}`);
  process.exit(process.env.VERCEL ? 0 : 1); // on Vercel, build with the committed snapshot
});
