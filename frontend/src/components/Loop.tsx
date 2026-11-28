import { useQuery } from "@tanstack/react-query";
import type { Abi, Hex } from "viem";

import { zenithKeeperAbi } from "../generated/abis";
import { deployment } from "../generated/deployment";
import { useLasna } from "../data/hooks";
import type { ZenithState } from "../data/state";
import { lasnaAddressUrl, txUrl, unichainClient } from "../lib/chains";
import type { ChainEvent } from "../lib/events";
import { fmtAgo, fmtDuration, fmtInt, fmtToken, shortAddress } from "../lib/format";
import { useTx } from "../wallet/tx";
import { useWallet } from "../wallet/wallet";
import { useNextTick } from "./TopBar";
import { Addr, useNow } from "./ui";

const d = deployment;

function useTxGas(hash: Hex) {
  return useQuery({
    queryKey: ["tx-gas", hash],
    staleTime: Infinity,
    queryFn: async () => {
      const [tx, receipt] = await Promise.all([
        unichainClient.getTransaction({ hash }),
        unichainClient.getTransactionReceipt({ hash }),
      ]);
      return { from: tx.from, to: tx.to, gasLimit: tx.gas, gasUsed: receipt.gasUsed };
    },
  });
}

function sweptText(args: Record<string, unknown>) {
  const n = (k: string) => Number(args[k] as bigint);
  const parts = [
    n("settled") && `settled ${n("settled")}`,
    n("tripped") && `tripped ${n("tripped")}`,
    n("closed") && `closed or rebalanced ${n("closed")}`,
    n("released") && `released ${n("released")}`,
  ].filter(Boolean);
  return `visited ${n("visited")} sleeve${n("visited") === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ", nothing due"}`;
}

function FeedRow({ e, now }: { e: ChainEvent; now: number }) {
  const gas = useTxGas(e.transactionHash);
  const viaReactive = gas.data && gas.data.to?.toLowerCase() === d.unichain.callbackProxy.toLowerCase();
  return (
    <tr>
      <td className="mono tiny nowrap">{fmtAgo(now - e.timestamp)}</td>
      <td>
        {e.eventName === "Swept" ? (
          <span>{sweptText(e.args)}</span>
        ) : (
          <span className="bad">
            {String(e.args.action).slice(0, 10)} failed on sleeve {String(e.args.sleeveId)}
          </span>
        )}
      </td>
      <td className="tiny">
        {gas.data ? (
          viaReactive ? (
            <span className="chip">Reactive</span>
          ) : (
            <span className="chip" title={gas.data.from}>
              {shortAddress(gas.data.from)}
            </span>
          )
        ) : null}
      </td>
      <td className="r mono tiny nowrap">
        {gas.data ? `${fmtInt(gas.data.gasUsed)} / ${fmtInt(gas.data.gasLimit)}` : "…"}
      </td>
      <td className="r">
        <a className="mono tiny" href={txUrl(e.transactionHash)} target="_blank" rel="noreferrer">
          {e.transactionHash.slice(0, 8)}… ↗
        </a>
      </td>
    </tr>
  );
}

export function Loop({ state, events }: { state: ZenithState; events?: ChainEvent[] }) {
  const lasna = useLasna();
  const tick = useNextTick();
  const now = useNow();
  const { send, busy } = useTx();
  const { account } = useWallet();

  const keeperEvents = (events ?? []).filter((e) => e.source === "keeper" && (e.eventName === "Swept" || e.eventName === "ActionFailed"));
  const sweeps = keeperEvents.filter((e) => e.eventName === "Swept");
  const last = sweeps[sweeps.length - 1];
  const fresh = last && now - last.timestamp < 90;
  const nextCron = lasna.data ? (lasna.data.block / 1000n + 1n) * 1000n : undefined;
  const settler = (events ?? []).filter((e) => e.source === "settler");
  const count = (name: string) => settler.filter((e) => e.eventName === name).length;

  return (
    <div className="stack">
      <div className={`loop ${fresh ? "loop-fresh" : ""}`}>
        <div className="loop-node">
          <span className="kicker">Reactive Lasna</span>
          <span className="loop-title serif">Cron, every 1,000 blocks</span>
          <span className="num small">block {lasna.data ? fmtInt(lasna.data.block) : "…"}</span>
          <span className="tiny muted">
            next at {nextCron ? fmtInt(nextCron) : "…"} · {tick === undefined ? "…" : tick > 1 ? `in ${fmtDuration(tick)}` : "now"}
          </span>
        </div>
        <i className="loop-wire" aria-hidden />
        <div className="loop-node">
          <span className="kicker">Reactive Lasna</span>
          <span className="loop-title serif">ZenithReactive</span>
          <a className="mono small" href={lasnaAddressUrl(d.lasna.reactive)} target="_blank" rel="noreferrer">
            {shortAddress(d.lasna.reactive)}
          </a>
          <span className="tiny muted">
            {lasna.data ? `${fmtToken(lasna.data.reactiveBalance, 2)} REACT` : "…"} · asks for a 5M-gas callback
          </span>
        </div>
        <i className="loop-wire" aria-hidden />
        <div className="loop-node">
          <span className="kicker">Unichain Sepolia</span>
          <span className="loop-title serif">Callback proxy</span>
          <Addr address={d.unichain.callbackProxy} />
          <span className="tiny muted">vouches that our contract asked</span>
        </div>
        <i className="loop-wire" aria-hidden />
        <div className="loop-node">
          <span className="kicker">Unichain Sepolia</span>
          <span className="loop-title serif">ZenithKeeper</span>
          <Addr address={d.unichain.keeper} />
          <span className="tiny muted">
            {fmtToken(state.keeperBalance, 4)} ETH · {last ? `last ${fmtAgo(now - last.timestamp)}` : "no sweep yet"}
          </span>
        </div>
        <i className="loop-wire" aria-hidden />
        <div className="loop-node">
          <span className="kicker">Unichain Sepolia</span>
          <span className="loop-title serif">ZenithSettler</span>
          <Addr address={d.unichain.settler} />
          <span className="tiny muted">one action per sleeve: settle, trip, close, rebalance or release</span>
        </div>
      </div>

      <div className="grid-3 loop-stats">
        <div className="figure">
          <span className="figure-label">Keeper sweeps so far</span>
          <span className="figure-value">{fmtInt(sweeps.length)}</span>
          <span className="figure-sub">on this deployment</span>
        </div>
        <div className="figure">
          <span className="figure-label">Settlements · slashes released</span>
          <span className="figure-value">
            {count("Settled")} · {count("Released")}
          </span>
          <span className="figure-sub">every one by the keeper or by anyone</span>
        </div>
        <div className="figure">
          <span className="figure-label">Breaker trips · forced closes</span>
          <span className="figure-value">
            {count("Tripped")} · {count("ForceClosed")}
          </span>
          <span className="figure-sub">a curator 5% behind, or under-bonded</span>
        </div>
      </div>

      <div className="panel">
        <div className="spread panel-pad" style={{ paddingBottom: 8 }}>
          <span className="kicker">The keeper's log</span>
          <button
            className="btn ghost small"
            disabled={busy || !account}
            title={account ? "Sweep every sleeve now, paying the gas yourself" : "Connect a wallet to sweep"}
            onClick={() =>
              send("Run the keeper", {
                address: d.unichain.keeper,
                abi: zenithKeeperAbi as Abi,
                functionName: "sweep",
                // The sweep visits a sleeve only while 3.5M gas is left, so an estimate would find the cheapest
                // successful call: one that visits nothing. Give it room for every curator sleeve.
                gas: BigInt(Math.max(1, state.sleeves.length - 1)) * 3_600_000n + 400_000n,
              })
            }
          >
            Run the keeper yourself
          </button>
        </div>
        <div className="scroll-x">
          <table className="table feed">
            <thead>
              <tr>
                <th>When</th>
                <th>What the keeper did</th>
                <th>Called by</th>
                <th className="r">Gas used / limit</th>
                <th className="r">Tx</th>
              </tr>
            </thead>
            <tbody>
              {keeperEvents.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted small">
                    Waiting for the first Cron tick.
                  </td>
                </tr>
              )}
              {[...keeperEvents]
                .reverse()
                .slice(0, 8)
                .map((e) => (
                  <FeedRow key={`${e.transactionHash}:${e.logIndex}`} e={e} now={now} />
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
