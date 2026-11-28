import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Abi, Address } from "viem";

import { zenithHookAbi } from "../../generated/abis";
import { deployment } from "../../generated/deployment";
import type { Sleeve, UserState, ZenithState } from "../../data/state";
import type { ChainEvent } from "../../lib/events";
import { STATUS_LABEL, holdings, sleeveColor, sleeveName, statusOf } from "../../lib/derive";
import { simulate } from "../../lib/simulate";
import { fmtToken, parseToken } from "../../lib/format";
import { explain, useTx } from "../../wallet/tx";
import { useWallet } from "../../wallet/wallet";
import { QUOTER, TOKENS, TokenInput, tokenOverrides, trimDecimals, useDebounced } from "./common";

const hook = { address: deployment.unichain.hook as Address, abi: zenithHookAbi as Abi };
const SLACK = 1005n; // offer 0.5% more of the second token than the ratio needs; the hook takes only what it needs

export function Deposit({ state, user, events }: { state: ZenithState; user?: UserState; events?: ChainEvent[] }) {
  const [sleeveId, setSleeveId] = useState(() => (state.sleeves.length > 1 ? 1 : 0));
  const sleeve = state.sleeves.find((s) => s.id === sleeveId) ?? state.sleeves[0];
  return (
    <div className="act-pane">
      <p className="act-lede">
        Deposit into a sleeve and you own the same fraction of everything it holds, every position included. The
        curator can shape your money but never take it, and you can always leave.
      </p>
      <div className="sleeve-picker" role="radiogroup" aria-label="Sleeve">
        {state.sleeves.map((s) => {
          const status = statusOf(s, events);
          return (
            <button
              key={s.id}
              role="radio"
              aria-checked={s.id === sleeve.id}
              className="sleeve-option"
              onClick={() => setSleeveId(s.id)}
            >
              <span className="row">
                <span className="swatch" style={{ background: sleeveColor(s.id) }} />
                <span className="serif">{sleeveName(s.id)}</span>
              </span>
              <span className="tiny muted">
                {STATUS_LABEL[status]} · {s.value === undefined ? "—" : `${fmtToken(s.value, 2)} zETH`}
                {user && user.shares[s.id] > 0n ? " · yours" : ""}
              </span>
            </button>
          );
        })}
      </div>
      <div className="grid-2">
        <FundForm key={`f${sleeve.id}`} state={state} sleeve={sleeve} user={user} events={events} />
        <WithdrawForm key={`w${sleeve.id}`} state={state} sleeve={sleeve} user={user} />
      </div>
    </div>
  );
}

function FundForm({ state, sleeve, user, events }: { state: ZenithState; sleeve: Sleeve; user?: UserState; events?: ChainEvent[] }) {
  const { account } = useWallet();
  const { send, approve, busy } = useTx();
  const held = holdings(sleeve, state.openSqrtPriceX96);
  const first = sleeve.totalShares === 0n;
  const [a0, setA0] = useState("10");
  const [a1, setA1] = useState(() => (first ? "10" : ratioOther(parseToken("10")!, held.amount0, held.amount1)));

  const onA0 = (v: string) => {
    setA0(v);
    const p = parseToken(v);
    if (!first && p !== null && held.amount0 > 0n) setA1(ratioOther(p, held.amount0, held.amount1));
  };
  const onA1 = (v: string) => {
    setA1(v);
    const p = parseToken(v);
    if (!first && p !== null && held.amount1 > 0n) setA0(ratioOther(p, held.amount1, held.amount0));
  };

  const m0 = parseToken(a0);
  const m1 = parseToken(a1);
  const args = useDebounced([m0, m1] as const);
  const status = statusOf(sleeve, events);
  const passive = status === "tripped" || status === "closed";

  const sim = useQuery({
    queryKey: ["fund-sim", sleeve.id, args[0]?.toString(), args[1]?.toString(), Number(state.block) >> 2],
    enabled: args[0] !== null && args[1] !== null && !passive,
    placeholderData: (p) => p,
    queryFn: async () => {
      const who = account ?? QUOTER;
      try {
        const result = await simulate(
          { ...hook, functionName: "fund", args: [BigInt(sleeve.id), args[0]!, args[1]!] },
          who,
          tokenOverrides(who, hook.address),
        );
        const [shares, used0, used1] = result as readonly [bigint, bigint, bigint];
        return { shares, used0, used1, error: null as string | null };
      } catch (e) {
        return { shares: 0n, used0: 0n, used1: 0n, error: explain(e) };
      }
    },
  });
  const r = sim.data;
  const share = r && r.shares > 0n ? Number((r.shares * 1_000_000n) / (sleeve.totalShares + r.shares)) / 10_000 : undefined;
  const short = user && m0 !== null && m1 !== null && (m0 > user.balance0 || m1 > user.balance1);
  // A managed sleeve can grow only as far as its curator's bond covers: bond / 5% of value.
  const room =
    sleeve.id !== 0 && sleeve.ranges.length > 0 && sleeve.account && sleeve.value !== undefined
      ? (sleeve.account.bond * 10_000n) / state.bondBps - sleeve.value
      : undefined;

  async function go() {
    if (m0 === null || m1 === null) return;
    if (!(await approve(TOKENS.token0.address, "zUSD", hook.address, "Zenith hook", m0))) return;
    if (!(await approve(TOKENS.token1.address, "zETH", hook.address, "Zenith hook", m1))) return;
    await send(`Deposit into ${sleeveName(sleeve.id)}`, { ...hook, functionName: "fund", args: [BigInt(sleeve.id), m0, m1] });
  }

  return (
    <div className="panel panel-pad stack">
      <div className="kicker">Deposit</div>
      {passive ? (
        <p className="small">
          {sleeveName(sleeve.id)} is passive: its {status === "tripped" ? "breaker tripped" : "bond fell short"}, so it
          takes no new money. Its depositors can still leave.
        </p>
      ) : (
        <>
          <TokenInput label="zUSD, at most" symbol="zUSD" value={a0} onChange={onA0} balance={user?.balance0} />
          <TokenInput
            label="zETH, at most"
            symbol="zETH"
            value={a1}
            onChange={onA1}
            balance={user?.balance1}
            hint={first ? "The first deposit sets the sleeve's ratio." : "Filled at the sleeve's current ratio, plus 0.5% slack."}
          />
          {room !== undefined && (
            <span className="tiny muted">
              Room left before this sleeve outgrows its curator's bond: <span className="num">{fmtToken(room > 0n ? room : 0n, 3)}</span> zETH of value.
            </span>
          )}
          <div className="quote small">
            {r?.error ? (
              <span className="bad tiny">{r.error}</span>
            ) : r ? (
              <span>
                Uses <span className="num">{fmtToken(r.used0, 4)}</span> zUSD and <span className="num">{fmtToken(r.used1, 4)}</span> zETH for{" "}
                <span className="num">{share === undefined ? "—" : `${share.toFixed(2)}%`}</span> of the sleeve.
              </span>
            ) : (
              <span className="muted">Enter amounts to see what they buy.</span>
            )}
          </div>
          <button className="btn block" disabled={!account || busy || !!r?.error || !!short || m0 === null || m1 === null} onClick={go}>
            {!account ? "Connect a wallet to deposit" : short ? "Not enough tokens: mint some first" : `Deposit into ${sleeveName(sleeve.id)}`}
          </button>
        </>
      )}
    </div>
  );
}

function WithdrawForm({ state, sleeve, user }: { state: ZenithState; sleeve: Sleeve; user?: UserState }) {
  const { account } = useWallet();
  const { send, busy } = useTx();
  const [percent, setPercent] = useState(100);
  const mine = user?.shares[sleeve.id] ?? 0n;
  const shares = (mine * BigInt(percent)) / 100n;
  const held = holdings(sleeve, state.sqrtPriceX96);
  const out0 = sleeve.totalShares === 0n ? 0n : (held.amount0 * shares) / sleeve.totalShares;
  const out1 = sleeve.totalShares === 0n ? 0n : (held.amount1 * shares) / sleeve.totalShares;
  const ownPct = sleeve.totalShares === 0n ? 0 : Number((mine * 1_000_000n) / sleeve.totalShares) / 10_000;

  return (
    <div className="panel panel-pad stack">
      <div className="kicker">Withdraw</div>
      {mine === 0n ? (
        <p className="small muted">You hold no shares in {sleeveName(sleeve.id)}.</p>
      ) : (
        <>
          <div className="spread small">
            <span>You own {ownPct.toFixed(2)}% of {sleeveName(sleeve.id)}</span>
            <span className="num">{percent}%</span>
          </div>
          <input type="range" min={1} max={100} value={percent} onChange={(e) => setPercent(Number(e.target.value))} aria-label="Share to withdraw" />
          <div className="quote small">
            About <span className="num">{fmtToken(out0, 4)}</span> zUSD and <span className="num">{fmtToken(out1, 4)}</span> zETH, taken
            out of every position pro rata. Nobody's permission needed.
          </div>
          <button
            className="btn ghost block"
            disabled={!account || busy || shares === 0n}
            onClick={() => send(`Withdraw ${percent}% from ${sleeveName(sleeve.id)}`, { ...hook, functionName: "withdraw", args: [BigInt(sleeve.id), shares, account] })}
          >
            Withdraw {percent}%
          </button>
        </>
      )}
    </div>
  );
}

/** The other token's amount at the sleeve's ratio, with a little slack. */
function ratioOther(amount: bigint, have: bigint, other: bigint): string {
  if (have === 0n) return "0";
  return trimDecimals((amount * other * SLACK) / (have * 1000n));
}
