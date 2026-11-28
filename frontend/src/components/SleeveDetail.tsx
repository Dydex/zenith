import type { Abi } from "viem";

import { zenithHookAbi, zenithSettlerAbi } from "../generated/abis";
import { deployment } from "../generated/deployment";
import type { Series } from "../data/series";
import type { ZenithState } from "../data/state";
import type { ChainEvent } from "../lib/events";
import { STATUS_LABEL, bondCover, periodEnd, sleeveColor, sleeveName, statusOf, tripDue } from "../lib/derive";
import { fmtDuration, fmtSigned, fmtToken } from "../lib/format";
import { useTx, type ContractCall } from "../wallet/tx";
import { useWallet } from "../wallet/wallet";
import { ExcessChart, type ExcessPoint } from "./charts/ExcessChart";
import { RaceChart, type Marker } from "./charts/RaceChart";
import { Addr, Figure, useNow } from "./ui";

const settler = { address: deployment.unichain.settler, abi: zenithSettlerAbi as Abi };
const hook = { address: deployment.unichain.hook, abi: zenithHookAbi as Abi };

export function SleeveDetail({
  state,
  sleeveId,
  series,
  events,
}: {
  state: ZenithState;
  sleeveId: number;
  series: Series;
  events?: ChainEvent[];
}) {
  const now = useNow();
  const sleeve = state.sleeves.find((s) => s.id === sleeveId);
  if (!sleeve) return <div className="chart-empty">No curator sleeve yet. Open one in § 05.</div>;

  const mine = (events ?? []).filter((e) => Number(e.args.sleeveId) === sleeveId);
  const markers: Marker[] = mine.flatMap((e): Marker[] => {
    if (e.source !== "settler") return [];
    if (e.eventName === "Tripped") return [{ time: e.timestamp, label: "tripped", tone: "trip" }];
    if (e.eventName === "ForceClosed") return [{ time: e.timestamp, label: "closed", tone: "trip" }];
    if (e.eventName === "Resumed") return [{ time: e.timestamp, label: "resumed", tone: "ink" }];
    if (e.eventName === "Settled") return [{ time: e.timestamp, label: "settled", tone: "ink" }];
    return [];
  });
  const excess: ExcessPoint[] = mine
    .filter((e) => e.source === "hook" && e.eventName === "Checkpointed")
    .map((e) => ({ time: e.timestamp, excess: e.args.excess as bigint }));
  const settles = mine.filter((e) => e.eventName === "Settled").map((e) => e.timestamp);

  const status = statusOf(sleeve, events);
  const a = sleeve.account!;
  const { required } = bondCover(sleeve, state.bondBps);
  const end = periodEnd(sleeve, state);
  const releasing = a.pending > 0n && Number(a.releaseEnd) > now;
  const released =
    a.pending > 0n && a.releaseEnd > a.lastRelease
      ? Math.min(1, (now - Number(a.lastRelease)) / Number(a.releaseEnd - a.lastRelease))
      : 0;
  const color = sleeveColor(sleeveId);

  return (
    <div className="stack detail">
      <div className="spread detail-head">
        <div className="row-wrap">
          <span className="serif" style={{ fontSize: 22 }}>
            {sleeveName(sleeveId)}
          </span>
          <span className="small muted">
            curated by <Addr address={sleeve.curator} />
          </span>
          <span className={`chip ${status === "tripped" || status === "closed" ? "warn" : ""}`}>{STATUS_LABEL[status]}</span>
        </div>
        <span className="tiny muted">value per share against the twin's, at the block-open price, fees included</span>
      </div>

      <div className="panel panel-pad">
        <RaceChart points={series[sleeveId] ?? []} color={color} breaker={Number(state.breakerBps) / 10_000} markers={markers} />
      </div>

      <div className="grid-2">
        <div className="panel panel-pad">
          <div className="spread">
            <span className="kicker">Excess over the twin</span>
            <span className="tiny muted mono">zETH</span>
          </div>
          <ExcessChart points={excess} closes={settles} now={now} color={color} />
          <p className="tiny muted" style={{ margin: "8px 0 0" }}>
            Σ (in-range liquidity − its level at the period's start) × (the twin's result per unit − its long-run average).
            Holding still scores zero; timing scores.
          </p>
        </div>
        <div className="panel panel-pad account">
          <div className="kicker">Settlement account</div>
          <div className="grid-2 account-grid">
            <Figure label="Bond posted" value={fmtToken(a.bond, 3)} sub={`needs ${fmtToken(required, 3)} zETH`} />
            <Figure label="Period settles" value={end === undefined ? "—" : end <= now ? "due now" : fmtDuration(end - now)} sub="every 7 days" />
            <Figure label="Cumulative excess" value={fmtSigned(a.cumulative, 5)} sub={`high ${fmtSigned(a.highWater, 4)} · low ${fmtSigned(a.lowWater, 4)}`} />
            <Figure label="Fee owed to curator" value={fmtToken(a.feeOwed, 5)} sub="20% of each new high, capped at the bond" />
          </div>
          <hr className="hairline" />
          <div className="spread small">
            <span className="muted">Slash being released to depositors</span>
            <span className="num">{fmtToken(a.pending, 5)} zETH</span>
          </div>
          {releasing && (
            <div className="tiny muted mono">
              {(released * 100).toFixed(0)}% vested · ends in {fmtDuration(Number(a.releaseEnd) - now)}
            </div>
          )}
        </div>
      </div>

      <PublicActions state={state} sleeveId={sleeveId} now={now} />
    </div>
  );
}

function PublicActions({ state, sleeveId, now }: { state: ZenithState; sleeveId: number; now: number }) {
  const { send, busy } = useTx();
  const { account } = useWallet();
  const sleeve = state.sleeves.find((s) => s.id === sleeveId)!;
  const end = periodEnd(sleeve, state);
  const passive = sleeve.breaker?.passive ?? false;
  const id = BigInt(sleeveId);
  const isCurator = account?.toLowerCase() === sleeve.curator.toLowerCase();

  const actions: { label: string; why: string; enabled: boolean; call: ContractCall; signal?: boolean; curator?: boolean }[] = [
    {
      label: "Checkpoint",
      why: "Collects fees and scores every sleeve at the block-open price.",
      enabled: true,
      call: { ...hook, functionName: "poke", args: [id] },
    },
    {
      label: "Trip the breaker",
      why: "Possible once the sleeve is 5% below its best.",
      enabled: tripDue(sleeve, state.breakerBps),
      call: { ...settler, functionName: "trip", args: [id] },
      signal: true,
    },
    {
      label: "Rebalance",
      why: "A passive sleeve walks into full range a bounded swap at a time.",
      enabled: passive && (sleeve.breaker?.unbalanced ?? false),
      call: { ...settler, functionName: "rebalance", args: [id] },
    },
    {
      label: "Force close",
      why: "Possible when the bond is under 5% of the sleeve.",
      enabled: !passive && sleeve.ranges.length > 0 && sleeve.bonded === false,
      call: { ...settler, functionName: "forceClose", args: [id] },
      signal: true,
    },
    {
      label: "Settle",
      why: "Pays or slashes the curator once the 7-day period is over.",
      enabled: end !== undefined && end <= now,
      call: { ...settler, functionName: "settle", args: [id] },
    },
    {
      label: "Release slash",
      why: "Pays depositors the part of a slash that has vested.",
      enabled: (sleeve.account?.pending ?? 0n) > 0n,
      call: { ...settler, functionName: "release", args: [id] },
    },
    {
      label: "Resume managing",
      why: "The curator only: after re-bonding, or after a trip once every depositor has left.",
      enabled: passive && isCurator,
      call: { ...settler, functionName: "resume", args: [id] },
      curator: true,
    },
  ];

  return (
    <div className="panel panel-pad">
      <div className="spread">
        <span className="kicker">Anyone can do what the keeper does</span>
        <span className="tiny muted">Reactive Network calls these on a schedule. You can too.</span>
      </div>
      <div className="actions-grid">
        {actions.map((x) => (
          <div key={x.label} className={`action ${x.enabled ? "" : "off"}`}>
            <button
              className={`btn small ${x.signal && x.enabled ? "signal" : "ghost"}`}
              disabled={!x.enabled || busy || !account}
              onClick={() => send(`${x.label}: ${sleeveName(sleeveId)}`, x.call)}
              title={!account ? "Connect a wallet to send transactions" : undefined}
            >
              {x.label}
            </button>
            <span className="tiny muted">{x.why}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
