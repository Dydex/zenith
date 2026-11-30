import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Abi, Address } from "viem";

import { poolSwapTestAbi } from "../../generated/abis";
import { deployment } from "../../generated/deployment";
import type { UserState, ZenithState } from "../../data/state";
import { simulate } from "../../lib/simulate";
import { fmtPrice, fmtToken, parseToken } from "../../lib/format";
import { MAX_SQRT_PRICE, MIN_SQRT_PRICE, priceFromSqrt } from "../../lib/math";
import { poolKey } from "../../lib/pool";
import { explain, useTx } from "../../wallet/tx";
import { useWallet } from "../../wallet/wallet";
import { QUOTER, TOKENS, TokenInput, tokenOverrides, useDebounced } from "./common";

const router = deployment.unichain.swapRouter as Address;
const settings = { takeClaims: false, settleUsingBurn: false };

/** How far past the quoted move the price may go before the swap stops selling: the rest of the order is not filled. */
const TOLERANCE = 0.01;

/**
 * A price limit for a swap whose quote moved the average price by `impact`. The last unit sold moves the price about
 * twice as far as the average, so the limit is twice the impact plus the tolerance. PoolSwapTest has no minimum
 * output: this limit is what bounds the price a user can be filled at.
 */
function priceLimit(sqrtPriceX96: bigint, zeroForOne: boolean, impact: number): bigint {
  const move = Math.min(0.5, 2 * Math.max(impact, 0) + TOLERANCE);
  const factor = Math.sqrt(zeroForOne ? 1 - move : 1 + move);
  const limit = (sqrtPriceX96 * BigInt(Math.round(factor * 1e9))) / 1_000_000_000n;
  if (zeroForOne) return limit > MIN_SQRT_PRICE ? limit : MIN_SQRT_PRICE + 1n;
  return limit < MAX_SQRT_PRICE ? limit : MAX_SQRT_PRICE - 1n;
}

function swapCall(zeroForOne: boolean, amountIn: bigint, limit?: bigint) {
  return {
    address: router,
    abi: poolSwapTestAbi as Abi,
    functionName: "swap",
    args: [
      poolKey,
      {
        zeroForOne,
        amountSpecified: -amountIn, // exact input
        sqrtPriceLimitX96: limit ?? (zeroForOne ? MIN_SQRT_PRICE + 1n : MAX_SQRT_PRICE - 1n),
      },
      settings,
      "0x",
    ],
  } as const;
}

/** BalanceDelta packs two int128s: amount0 in the high half, amount1 in the low half. */
const unpack = (delta: bigint) => ({ amount0: BigInt.asIntN(128, delta >> 128n), amount1: BigInt.asIntN(128, delta) });

export function Trade({ state, user }: { state: ZenithState; user?: UserState }) {
  const { account } = useWallet();
  const { send, approve, busy } = useTx();
  const [sell0, setSell0] = useState(true);
  const [amount, setAmount] = useState("1");
  const parsed = parseToken(amount);
  const debounced = useDebounced(parsed);
  const from = sell0 ? TOKENS.token0 : TOKENS.token1;
  const to = sell0 ? TOKENS.token1 : TOKENS.token0;

  const quote = useQuery({
    queryKey: ["quote", sell0, debounced?.toString(), Number(state.block) >> 2],
    enabled: debounced !== null && debounced > 0n,
    placeholderData: (p) => p,
    queryFn: async () => {
      const who = account ?? QUOTER;
      try {
        const result = await simulate(swapCall(sell0, debounced!), who, tokenOverrides(who, router));
        const { amount0, amount1 } = unpack(result as bigint);
        const paid = sell0 ? -amount0 : -amount1;
        const got = sell0 ? amount1 : amount0;
        return { paid, got, error: null as string | null };
      } catch (e) {
        return { paid: 0n, got: 0n, error: explain(e) };
      }
    },
  });

  const spot = priceFromSqrt(state.sqrtPriceX96); // zETH per zUSD
  const q = quote.data;
  const exec = q && q.paid > 0n ? (sell0 ? Number(q.got) / Number(q.paid) : Number(q.paid) / Number(q.got)) : undefined;
  const impact = exec !== undefined ? (sell0 ? 1 - exec / spot : exec / spot - 1) : undefined;
  const balance = user ? (sell0 ? user.balance0 : user.balance1) : undefined;
  const short = balance !== undefined && parsed !== null && parsed > balance;

  async function go() {
    if (!parsed) return;
    if (!(await approve(from.address, from.symbol, router, "router", parsed))) return;
    // The limit comes from this amount's quote: the swap stops if the price has moved against it since.
    if (impact === undefined || debounced !== parsed) return;
    await send(`Sell ${amount} ${from.symbol} for ${to.symbol}`, swapCall(sell0, parsed, priceLimit(state.sqrtPriceX96, sell0, impact)));
  }

  return (
    <div className="act-pane">
      <p className="act-lede">
        Every swap meets the twin and every curator's ranges at once. Zenith's hook only notes the block's opening
        price: no fee override, no delta, so the pool routes like any other 0.30% pool.
      </p>
      <div className="panel panel-pad stack trade">
        <div className="seg" role="group" aria-label="Direction">
          <button aria-pressed={sell0} onClick={() => setSell0(true)}>
            Sell zUSD
          </button>
          <button aria-pressed={!sell0} onClick={() => setSell0(false)}>
            Sell zETH
          </button>
        </div>
        <TokenInput label="You sell" symbol={from.symbol} value={amount} onChange={setAmount} balance={balance} />
        <div className="quote">
          <div className="spread">
            <span className="muted small">You receive</span>
            <span className={`num ${quote.isFetching ? "muted" : ""}`} style={{ fontSize: 20 }}>
              {q && !q.error ? `${fmtToken(q.got, 4)} ${to.symbol}` : "—"}
            </span>
          </div>
          <div className="spread tiny muted">
            <span>Price now {fmtPrice(spot)} zETH per zUSD</span>
            <span>
              {impact === undefined ? "" : `impact and fee ${(impact * 100).toFixed(2)}%`}
            </span>
          </div>
          {q?.error && <div className="tiny bad">{q.error}</div>}
        </div>
        <button className="btn block" disabled={!account || busy || !parsed || short || !!q?.error} onClick={go}>
          {!account ? "Connect a wallet to trade" : short ? `Not enough ${from.symbol}` : `Sell ${from.symbol}`}
        </button>
        <span className="tiny muted">
          Quoted by simulating the real swap through Uniswap's test router, hook included. The swap stops if the price
          moves {TOLERANCE * 100}% past the quote; anything left is not sold. Big trades move the price past the
          curators' ranges; watch the pool map react.
        </span>
      </div>
    </div>
  );
}
