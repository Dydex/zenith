import type { ZenithState } from "../data/state";
import type { Series } from "../data/series";
import { bondCover, headroom, pct, periodEnd, sleeveColor, sleeveName, vsTwin } from "../lib/derive";
import { fmtDuration, fmtSigned } from "../lib/format";
import { Sparkline } from "./charts/Sparkline";
import { Figure, Gauge, useNow } from "./ui";

const REPO = "https://github.com/Dydex/zenith";

export function Hero({ state, sleeveId, series }: { state?: ZenithState; sleeveId: number; series: Series }) {
  const now = useNow();
  const sleeve = state?.sleeves.find((s) => s.id === sleeveId);
  const loading = !state || !sleeve;
  const twin = sleeve ? vsTwin(sleeve) : undefined;
  const room = sleeve && state ? headroom(sleeve, state.breakerBps) : undefined;
  const end = sleeve && state ? periodEnd(sleeve, state) : undefined;
  const cover = sleeve && state ? bondCover(sleeve, state.bondBps).cover : undefined;
  const points = series[sleeveId] ?? [];

  return (
    <div className="hero" id="top">
      <div className="hero-copy">
        <div className="kicker">Uniswap v4 hook · UHI-11 · Active management and curated liquidity</div>
        <h1 className="hero-title">
          Curators are paid for beating a <em>passive twin</em> in the same pool, and pay depositors when they fall
          behind it.
        </h1>
        <p className="hero-lede">
          Depositors fund sleeves in one Uniswap v4 pool. A curator posts a bond and a liquidity shape, and the hook runs
          it with the sleeve's money, next to a full-range twin that nobody touches. Every week the hook measures the
          curator's excess over the twin. A new high pays the curator 20% of it; a new low takes 20% from the bond for
          the depositors. A sleeve that falls 5% behind the twin is taken out of the curator's hands.
        </p>
        <div className="row-wrap">
          <a className="btn" href="#act">
            Take part
          </a>
          <a className="btn ghost" href={REPO} target="_blank" rel="noreferrer">
            Source and evidence ↗
          </a>
        </div>
      </div>

      <aside className="instrument panel" aria-label="Live readout">
        <div className="instrument-head">
          <span className="row tiny">
            <span className="dot" /> Live from Unichain Sepolia
          </span>
          <span className="row tiny">
            <span className="swatch" style={{ background: sleeveColor(sleeveId) }} />
            {sleeveName(sleeveId)} against the twin
          </span>
        </div>
        <div className="instrument-main">
          <Figure
            big
            label="Value per share, against the twin"
            value={twin === undefined ? "—" : pct(twin, 3)}
            tone={twin === undefined || Math.abs(twin) < 5e-5 ? undefined : twin > 0 ? "good" : "bad"}
            loading={loading}
          />
          <Sparkline points={points} color={sleeveColor(sleeveId)} />
        </div>
        <div className="instrument-breaker">
          <div className="spread tiny">
            <span className="muted">Circuit breaker</span>
            <span className="mono">
              {room === undefined ? "not armed yet" : `${(room * 100).toFixed(2)} pts above the trip line`}
            </span>
          </div>
          <Gauge value={room === undefined ? 0 : room / 0.05} color={room !== undefined && room < 0.015 ? "var(--trip)" : "var(--ink)"} />
          <div className="spread tiny muted">
            <span>trips 5% below its best</span>
            <span>at its best</span>
          </div>
        </div>
        <div className="grid-3 instrument-figures">
          <Figure
            label="Excess this period"
            value={sleeve ? fmtSigned(sleeve.score.excess, 4) : "—"}
            sub="zETH, against the twin"
            loading={loading}
          />
          <Figure
            label="Settles in"
            value={end === undefined ? "—" : end <= now ? "due" : fmtDuration(end - now)}
            sub="by Reactive Network"
            loading={loading}
          />
          <Figure
            label="Bond cover"
            value={cover === undefined ? "—" : `${cover.toFixed(2)}×`}
            sub="of the 5% minimum"
            loading={loading}
          />
        </div>
      </aside>
    </div>
  );
}

export function Evidence() {
  const ev = `${REPO}/tree/main/evidence`;
  const items = [
    ["57", "managed vaults found minting into three mainnet ETH/stablecoin pools, 2021–2024."],
    ["0 of 6", "that held real money for a quarter showed significant skill over a passive LP."],
    ["4 of 6", "still took a cut of every fee, whatever the result. It is readable on chain."],
    ["−35% → −8%", "the worst vault against passive, replayed with Zenith's 5% circuit breaker."],
  ] as const;
  return (
    <div className="evidence">
      <div className="kicker">Why: our study of mainnet vaults</div>
      <div className="evidence-grid">
        {items.map(([n, text]) => (
          <a key={n} className="evidence-item" href={ev} target="_blank" rel="noreferrer">
            <span className="evidence-n serif">{n}</span>
            <span className="small ink2">{text}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
