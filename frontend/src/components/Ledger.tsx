import { useState } from "react";

import { txUrl } from "../lib/chains";
import type { ChainEvent } from "../lib/events";
import { sleeveColor, sleeveName } from "../lib/derive";
import { fmtAgo, fmtSigned, fmtToken, shortAddress } from "../lib/format";
import { useNow } from "./ui";

type Kind = "all" | "curators" | "depositors" | "keeper" | "swaps";

const t = (v: unknown) => fmtToken(v as bigint, 4);
const id = (e: ChainEvent) => Number(e.args.sleeveId as bigint);

/** One line in plain words for each event this app understands, or null to leave it out. */
function describe(e: ChainEvent): { kind: Kind; text: string; sleeve?: number } | null {
  const a = e.args;
  switch (`${e.source}.${e.eventName}`) {
    case "hook.SleeveOpened":
      return id(e) === 0
        ? { kind: "curators", sleeve: 0, text: "the twin was opened: full range, managed by nobody" }
        : { kind: "curators", sleeve: id(e), text: `${shortAddress(a.curator as string)} opened a sleeve` };
    case "hook.SleeveFunded":
      return { kind: "depositors", sleeve: id(e), text: `${shortAddress(a.funder as string)} deposited ${t(a.amount0)} zUSD and ${t(a.amount1)} zETH` };
    case "hook.Withdrawn":
      return { kind: "depositors", sleeve: id(e), text: `${shortAddress(a.owner as string)} withdrew ${t(a.amount0)} zUSD and ${t(a.amount1)} zETH` };
    case "hook.ShapeSet":
      return { kind: "curators", sleeve: id(e), text: `shape set: ${a.rangeCount} range${a.rangeCount === 1n ? "" : "s"}` };
    case "hook.Checkpointed":
      return { kind: "curators", sleeve: id(e), text: `checkpoint: excess ${fmtSigned(a.excess as bigint, 6)}` };
    case "hook.PeriodClosed":
      return { kind: "curators", sleeve: id(e), text: `period closed at ${fmtSigned(a.excess as bigint, 6)} excess` };
    case "settler.BondPosted":
      return { kind: "curators", sleeve: id(e), text: `bond posted: ${t(a.amount)} zETH` };
    case "settler.BondWithdrawn":
      return { kind: "curators", sleeve: id(e), text: `bond withdrawn: ${t(a.amount)} zETH` };
    case "settler.Settled":
      return {
        kind: "curators",
        sleeve: id(e),
        text: `settled: excess ${fmtSigned(a.excess as bigint, 5)}, fee ${t(a.feePaid)}, slash ${t(a.slashed)}`,
      };
    case "settler.Released":
      return { kind: "depositors", sleeve: id(e), text: `${t(a.amount)} zETH of slash released to depositors` };
    case "settler.Tripped":
      return { kind: "curators", sleeve: id(e), text: `breaker tripped at ${(((Number(a.relative) / Number(a.peak)) - 1) * 100).toFixed(2)}% from its best` };
    case "settler.ForceClosed":
      return { kind: "curators", sleeve: id(e), text: "force-closed: the bond fell short" };
    case "settler.Resumed":
      return { kind: "curators", sleeve: id(e), text: "curator resumed managing" };
    case "keeper.Swept":
      return { kind: "keeper", text: `keeper swept ${a.visited} sleeve${a.visited === 1n ? "" : "s"}` };
    case "keeper.ActionFailed":
      return { kind: "keeper", sleeve: id(e), text: "a keeper action failed and was skipped" };
    case "pool.Swap": {
      const a0 = a.amount0 as bigint;
      const a1 = a.amount1 as bigint;
      // PoolManager's Swap amounts are from the swapper's side: negative is what it paid in.
      return a0 < 0n
        ? { kind: "swaps", text: `swap: ${fmtToken(-a0, 4)} zUSD in, ${fmtToken(a1, 4)} zETH out` }
        : { kind: "swaps", text: `swap: ${fmtToken(-a1, 4)} zETH in, ${fmtToken(a0, 4)} zUSD out` };
    }
    default:
      return null;
  }
}

export function Ledger({ events }: { events?: ChainEvent[] }) {
  const now = useNow();
  const [kind, setKind] = useState<Kind>("all");
  const [limit, setLimit] = useState(25);
  const rows = (events ?? [])
    .map((e) => ({ e, d: describe(e) }))
    .filter((r): r is { e: ChainEvent; d: NonNullable<ReturnType<typeof describe>> } => r.d !== null)
    .filter((r) => kind === "all" || r.d.kind === kind)
    .reverse();
  return (
    <div className="stack">
      <div className="seg" role="group" aria-label="Filter">
        {(["all", "curators", "depositors", "keeper", "swaps"] as Kind[]).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      <ol className="ledger">
        {rows.length === 0 && <li className="muted small">{events ? "Nothing yet." : "Loading the chain's history…"}</li>}
        {rows.slice(0, limit).map(({ e, d }) => (
          <li key={`${e.transactionHash}:${e.logIndex}`}>
            <span className="mono tiny muted ledger-when">{fmtAgo(now - e.timestamp)}</span>
            <span className="ledger-who tiny">
              {d.sleeve !== undefined && !Number.isNaN(d.sleeve) ? (
                <>
                  <span className="swatch" style={{ background: sleeveColor(d.sleeve) }} /> {sleeveName(d.sleeve)}
                </>
              ) : (
                <span className="muted">{d.kind === "keeper" ? "Keeper" : "Pool"}</span>
              )}
            </span>
            <span className="small ledger-what">{d.text}</span>
            <a className="mono tiny" href={txUrl(e.transactionHash)} target="_blank" rel="noreferrer">
              ↗
            </a>
          </li>
        ))}
      </ol>
      {rows.length > limit && (
        <button className="btn ghost small" onClick={() => setLimit(limit + 50)}>
          Show more ({rows.length - limit} older)
        </button>
      )}
    </div>
  );
}
