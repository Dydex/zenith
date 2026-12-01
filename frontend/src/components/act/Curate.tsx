import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { Abi, Address } from "viem";

import { zenithHookAbi, zenithSettlerAbi } from "../../generated/abis";
import { deployment } from "../../generated/deployment";
import type { Range, Sleeve, UserState, ZenithState } from "../../data/state";
import { bondCover, holdings, sleeveColor, sleeveName } from "../../lib/derive";
import { fmtPrice, fmtToken, parseToken } from "../../lib/format";
import { liquidityForAmounts, maxUsableTick, minUsableTick, positionCost, priceAtTick } from "../../lib/math";
import { useTx } from "../../wallet/tx";
import { useWallet } from "../../wallet/wallet";
import { LiquidityMap } from "../charts/LiquidityMap";
import { TOKENS, TokenInput, trimDecimals, useDebounced } from "./common";

const hook = { address: deployment.unichain.hook as Address, abi: zenithHookAbi as Abi };
const settler = { address: deployment.unichain.settler as Address, abi: zenithSettlerAbi as Abi };
const SPACING = 60;
const snap = (t: number) => Math.round(t / SPACING) * SPACING;

export function Curate({ state, user }: { state: ZenithState; user?: UserState }) {
  const { account } = useWallet();
  const { send, busy } = useTx();
  const mine = state.sleeves.filter((s) => s.id !== 0 && account && s.curator.toLowerCase() === account.toLowerCase());
  const [chosen, setChosen] = useState<number>();
  const sleeve = mine.find((s) => s.id === chosen) ?? mine[0];
  const free = 3 - (state.sleeves.length - 1);

  return (
    <div className="act-pane">
      <p className="act-lede">
        Open a sleeve, bond it, and shape it. You are scored on how you time liquidity against the twin, paid 20% of each
        new high, and slashed 20% of each new low from your bond. Fall 5% behind the twin and the breaker takes over.
      </p>
      {!account ? (
        <div className="panel panel-pad small muted">Connect a wallet to curate.</div>
      ) : (
        <>
          <div className="row-wrap">
            {mine.map((s) => (
              <button key={s.id} className={`btn small ${s.id === sleeve?.id ? "" : "ghost"}`} onClick={() => setChosen(s.id)}>
                {sleeveName(s.id)}
              </button>
            ))}
            <button
              className="btn small ghost"
              disabled={busy || free <= 0}
              title={free <= 0 ? "Every curator slot in this pool is taken" : undefined}
              onClick={() => send("Open a curator sleeve", { ...hook, functionName: "openSleeve", args: [account] })}
            >
              {mine.length === 0 ? "Open a curator sleeve" : "Open another"} · {free} of 3 free
            </button>
          </div>
          {sleeve ? (
            <CuratorDesk key={sleeve.id} state={state} sleeve={sleeve} user={user} />
          ) : (
            <ol className="steps small">
              <li>Open a sleeve: you become its curator. It holds no money yet.</li>
              <li>Post a bond in zETH. The sleeve can grow to 20 times it: every deposit must leave the bond at 5% or more of the sleeve's value.</li>
              <li>Deposit into it, or let depositors do it, in the Deposit tab.</li>
              <li>Set a shape: up to four ranges. Reshape whenever you like.</li>
            </ol>
          )}
        </>
      )}
    </div>
  );
}

function CuratorDesk({ state, sleeve, user }: { state: ZenithState; sleeve: Sleeve; user?: UserState }) {
  const { send, approve, busy } = useTx();
  const { bond, required, cover } = bondCover(sleeve, state.bondBps);
  // Default to twice what the sleeve needs now, so it has room to grow; 2 zETH for a sleeve not funded yet.
  const [bondIn, setBondIn] = useState(() => {
    const want = required > 0n ? required * 2n - bond : 2n * 10n ** 18n;
    return trimDecimals(want > 0n ? want : required, 4);
  });
  const bondAmount = parseToken(bondIn);

  async function postBond() {
    if (!bondAmount) return;
    if (!(await approve(TOKENS.token1.address, "zETH", settler.address, "settler", bondAmount))) return;
    await send(`Bond ${bondIn} zETH on ${sleeveName(sleeve.id)}`, { ...settler, functionName: "postBond", args: [BigInt(sleeve.id), bondAmount] });
  }

  const steps = [
    { done: true, text: "Sleeve opened" },
    { done: bond > 0n, text: bond > 0n ? `Bonded ${cover === undefined ? `${fmtToken(bond, 3)} zETH` : `${cover.toFixed(2)}×`}` : "Post a bond" },
    { done: sleeve.totalShares > 0n, text: sleeve.totalShares > 0n ? `Funded: ${fmtToken(sleeve.value ?? 0n, 3)} zETH` : "Fund it in the Deposit tab" },
    { done: sleeve.ranges.length > 0 && !sleeve.breaker?.passive, text: sleeve.ranges.length > 0 ? `Shaped: ${sleeve.ranges.length} range${sleeve.ranges.length > 1 ? "s" : ""}` : "Set a shape" },
  ];

  return (
    <div className="stack">
      <div className="checklist">
        {steps.map((s, i) => (
          <span key={i} className={`check ${s.done ? "done" : ""}`}>
            <span className="check-n mono">{s.done ? "✓" : i + 1}</span>
            {s.text}
          </span>
        ))}
      </div>

      {sleeve.breaker?.passive && (
        <div className="panel panel-pad small warn-panel">
          {sleeve.totalShares === 0n
            ? "Every depositor has left this passive sleeve, so you can resume it now, starting afresh."
            : sleeve.breaker.tripped
              ? "The breaker tripped: this sleeve is passive at full range. You can resume once every depositor has left."
              : "The bond fell short or the twin was withdrawn, and the sleeve was moved to full range. Post more bond, then resume."}
          <div style={{ marginTop: 8 }}>
            <button className="btn small" disabled={busy} onClick={() => send(`Resume ${sleeveName(sleeve.id)}`, { ...settler, functionName: "resume", args: [BigInt(sleeve.id)] })}>
              Resume managing
            </button>
          </div>
        </div>
      )}

      <div className="grid-2 desk">
        <div className="panel panel-pad stack">
          <div className="kicker">Bond</div>
          <div className="spread small">
            <span className="muted">Posted</span>
            <span className="num">{fmtToken(bond, 4)} zETH</span>
          </div>
          <div className="spread small">
            <span className="muted">Needed now, 5% of the sleeve</span>
            <span className="num">{fmtToken(required, 4)} zETH</span>
          </div>
          <TokenInput label="Add to the bond" symbol="zETH" value={bondIn} onChange={setBondIn} balance={user?.balance1} hint="A bigger bond lets the sleeve grow bigger: deposits that would outgrow it revert." />
          <button className="btn block" disabled={busy || !bondAmount} onClick={postBond}>
            Post bond
          </button>
          <StepDown sleeve={sleeve} />
        </div>
        <ShapeEditor state={state} sleeve={sleeve} />
      </div>
    </div>
  );
}

/**
 * Leaving: pull all liquidity out with an empty shape, then take the bond back. The settler returns the bond only once
 * the sleeve holds no liquidity and has nothing left to settle: no excess in the running period and no liquidity at
 * its start, which the settlement closing the period the curator stepped down in gives it.
 */
function StepDown({ sleeve }: { sleeve: Sleeve }) {
  const { send, busy } = useTx();
  const { account } = useWallet();
  const bond = sleeve.account?.bond ?? 0n;
  const shaped = sleeve.ranges.length > 0 && !sleeve.breaker?.passive;
  const free = sleeve.ranges.length === 0 && sleeve.score.startInRange === 0n && sleeve.score.excess === 0n;
  return (
    <div className="stack" style={{ gap: 6, marginTop: 4 }}>
      <div className="row-wrap">
        <button
          className="btn small ghost"
          disabled={busy || !shaped}
          title={shaped ? "Remove every range: the sleeve's money goes back to idle" : "The sleeve holds no shape of yours"}
          onClick={() => send(`Step down from ${sleeveName(sleeve.id)}`, { ...hook, functionName: "setShape", args: [BigInt(sleeve.id), []] })}
        >
          Step down
        </button>
        <button
          className="btn small ghost"
          disabled={busy || !free || bond === 0n}
          onClick={() =>
            send(`Withdraw the bond from ${sleeveName(sleeve.id)}`, {
              ...settler,
              functionName: "withdrawBond",
              args: [BigInt(sleeve.id), bond, account],
            })
          }
        >
          Withdraw bond
        </button>
      </div>
      <span className="tiny muted">
        {free
          ? "Nothing left to settle: the bond can come back."
          : sleeve.ranges.length > 0
            ? "To take the bond back, step down first, then let the period settle."
            : "Stepped down. The bond comes back once the period it was managing in has settled."}
      </span>
    </div>
  );
}

interface Draft {
  lower: number; // percent offset from the price
  upper: number;
  weight: number;
}

const PRESETS: { label: string; ranges: Draft[] }[] = [
  { label: "Tight ±1%", ranges: [{ lower: -1, upper: 1, weight: 100 }] },
  { label: "Medium ±5%", ranges: [{ lower: -5, upper: 5, weight: 100 }] },
  { label: "Ladder", ranges: [{ lower: -1, upper: 1, weight: 50 }, { lower: -5, upper: 5, weight: 30 }, { lower: -20, upper: 20, weight: 20 }] },
  { label: "Bet on a fall", ranges: [{ lower: -12, upper: -0.6, weight: 100 }] },
];

const tickAtOffset = (tick: number, pct: number) => snap(tick + Math.log(1 + pct / 100) / Math.log(1.0001));

function ShapeEditor({ state, sleeve }: { state: ZenithState; sleeve: Sleeve }) {
  const { send, check, busy } = useTx();
  const [drafts, setDrafts] = useState<Draft[]>(PRESETS[1].ranges);
  const price = state.sqrtPriceX96;
  const held = holdings(sleeve, price);

  // Turn drafts into ranges, each funded with its weight of what the sleeve holds, then scale down until the whole
  // shape costs no more than the sleeve has, rounding as the PoolManager charges.
  const ranges: Range[] = useMemo(() => {
    const total = drafts.reduce((t, d) => t + d.weight, 0) || 1;
    const lo = minUsableTick(SPACING);
    const hi = maxUsableTick(SPACING);
    let ranges = drafts
      .map((d) => {
        const tickLower = Math.max(lo, tickAtOffset(state.tick, d.lower));
        const tickUpper = Math.min(hi, tickAtOffset(state.tick, d.upper));
        // 0.2% held back: the price can move a little before the transaction lands.
        const w = BigInt(Math.round((d.weight / total) * 9_980));
        const liquidity = tickUpper > tickLower ? liquidityForAmounts(price, tickLower, tickUpper, (held.amount0 * w) / 10_000n, (held.amount1 * w) / 10_000n) : 0n;
        return { tickLower, tickUpper, liquidity };
      })
      .filter((r) => r.liquidity > 0n);
    for (let i = 0; i < 20; i++) {
      const cost = ranges.reduce(
        (c, r) => {
          const x = positionCost(r.tickLower, r.tickUpper, r.liquidity, price);
          return { a0: c.a0 + x.amount0, a1: c.a1 + x.amount1 };
        },
        { a0: 0n, a1: 0n },
      );
      if (cost.a0 <= held.amount0 && cost.a1 <= held.amount1) break;
      ranges = ranges.map((r) => ({ ...r, liquidity: (r.liquidity * 995n) / 1000n }));
    }
    return ranges;
  }, [drafts, state.tick, price, held.amount0, held.amount1]);

  const cost = ranges.reduce(
    (c, r) => {
      const x = positionCost(r.tickLower, r.tickUpper, r.liquidity, price);
      return { a0: c.a0 + x.amount0, a1: c.a1 + x.amount1 };
    },
    { a0: 0n, a1: 0n },
  );
  const call = { ...hook, functionName: "setShape", args: [BigInt(sleeve.id), ranges] };
  const debounced = useDebounced(JSON.stringify(ranges, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  const verdict = useQuery({
    queryKey: ["shape-check", sleeve.id, debounced, Number(state.block) >> 2],
    enabled: ranges.length > 0,
    placeholderData: (p) => p,
    queryFn: () => check(call),
  });

  const others = { ...state, sleeves: state.sleeves.map((s) => (s.id === sleeve.id ? { ...s, ranges: [] } : s)) };
  const set = (i: number, patch: Partial<Draft>) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <div className="panel panel-pad stack shape-editor">
      <div className="spread">
        <span className="kicker">Shape</span>
        <span className="tiny muted">offsets from the price now, snapped to the 60-tick spacing</span>
      </div>
      <div className="row-wrap">
        {PRESETS.map((p) => (
          <button key={p.label} className="btn ghost small" onClick={() => setDrafts(p.ranges)}>
            {p.label}
          </button>
        ))}
      </div>
      <LiquidityMap state={others} preview={ranges} previewColor={sleeveColor(sleeve.id)} height={180} compact />
      <div className="ranges">
        {drafts.map((d, i) => {
          const tl = tickAtOffset(state.tick, d.lower);
          const tu = tickAtOffset(state.tick, d.upper);
          return (
            <div key={i} className="range-row">
              <span className="mono tiny muted">{i + 1}</span>
              <label className="input small-input">
                <input type="number" step="0.5" value={d.lower} onChange={(e) => set(i, { lower: Number(e.target.value) })} aria-label={`Range ${i + 1} lower bound, percent`} />
                <span className="unit">%</span>
              </label>
              <label className="input small-input">
                <input type="number" step="0.5" value={d.upper} onChange={(e) => set(i, { upper: Number(e.target.value) })} aria-label={`Range ${i + 1} upper bound, percent`} />
                <span className="unit">%</span>
              </label>
              <label className="input small-input">
                <input type="number" min={0} step="5" value={d.weight} onChange={(e) => set(i, { weight: Math.max(0, Number(e.target.value)) })} aria-label={`Range ${i + 1} weight`} />
                <span className="unit">wt</span>
              </label>
              <span className="tiny mono muted range-prices">
                {tu > tl ? `${fmtPrice(priceAtTick(tl))}–${fmtPrice(priceAtTick(tu))}` : "invalid"}
              </span>
              <button className="btn ghost small" aria-label={`Remove range ${i + 1}`} onClick={() => setDrafts(drafts.filter((_, j) => j !== i))} disabled={drafts.length === 1}>
                ×
              </button>
            </div>
          );
        })}
        {drafts.length < 4 && (
          <button className="btn ghost small" onClick={() => setDrafts([...drafts, { lower: -3, upper: 3, weight: 25 }])}>
            + Add a range
          </button>
        )}
      </div>
      <div className="quote tiny">
        Places {fmtToken(cost.a0, 3)} of {fmtToken(held.amount0, 3)} zUSD and {fmtToken(cost.a1, 3)} of {fmtToken(held.amount1, 3)} zETH;
        the rest waits idle in the sleeve.
        {verdict.data && <div className="bad" style={{ marginTop: 4 }}>{verdict.data}</div>}
        {verdict.data === null && ranges.length > 0 && <div className="good" style={{ marginTop: 4 }}>The hook accepts this shape.</div>}
      </div>
      <button className="btn block" disabled={busy || ranges.length === 0 || !!verdict.data} onClick={() => send(`Shape ${sleeveName(sleeve.id)}`, call)}>
        Set this shape
      </button>
    </div>
  );
}
