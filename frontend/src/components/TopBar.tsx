import { useEffect, useRef, useState } from "react";

import { useLasna, useZenith } from "../data/hooks";
import { fmtDuration, fmtInt, shortAddress } from "../lib/format";
import { useWallet } from "../wallet/wallet";
import { useNow } from "./ui";

const NAV = [
  ["pool", "Pool"],
  ["scoreboard", "Scoreboard"],
  ["breaker", "Breaker"],
  ["loop", "Reactive"],
  ["act", "Take part"],
  ["ledger", "Ledger"],
] as const;

/** Seconds until Reactive's next Cron tick: it fires on every Lasna block divisible by 1,000. */
export function useNextTick(): number | undefined {
  const lasna = useLasna();
  const now = useNow();
  if (!lasna.data) return undefined;
  const { block, secondsPerBlock } = lasna.data;
  const next = (block / 1000n + 1n) * 1000n;
  const eta = Number(next - block) * secondsPerBlock;
  return eta - (now - Math.floor(lasna.dataUpdatedAt / 1000));
}

export function TopBar() {
  const zenith = useZenith();
  const tick = useNextTick();
  return (
    <header className="topbar">
      <div className="wrap topbar-inner">
        <a href="#top" className="wordmark" aria-label="Zenith, back to top">
          <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="8" r="4" fill="var(--trip)" />
            <path d="M3 26h26" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M16 14v12" stroke="currentColor" strokeWidth="2" strokeDasharray="2 3" />
          </svg>
          Zenith
        </a>
        <nav className="topnav" aria-label="Sections">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>
        <div className="row topbar-status">
          <span className="chip live" title="Unichain Sepolia, read live">
            {zenith.data ? `#${fmtInt(zenith.data.block)}` : "connecting"}
          </span>
          {tick !== undefined && (
            <a href="#loop" className="chip hide-sm" title="Reactive Network calls the keeper on every 1,000th Lasna block">
              tick {tick > 1 ? `in ${fmtDuration(tick)}` : "now"}
            </a>
          )}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (w.account && !w.onRightChain) {
    return (
      <button className="btn signal small" onClick={() => w.switchChain().catch(() => undefined)}>
        Switch to Unichain Sepolia
      </button>
    );
  }
  if (w.account) {
    return (
      <div className="menu" ref={ref}>
        <button className="btn ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {w.wallet?.icon && <img src={w.wallet.icon} alt="" width={14} height={14} />}
          <span className="mono">{shortAddress(w.account)}</span>
        </button>
        {open && (
          <div className="menu-pop">
            <div className="tiny muted">Connected with {w.wallet?.name}</div>
            <div className="mono small" style={{ wordBreak: "break-all" }}>
              {w.account}
            </div>
            <button className="btn ghost small block" onClick={() => (w.disconnect(), setOpen(false))}>
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="menu" ref={ref}>
      <button className="btn small" onClick={() => setOpen(!open)} disabled={w.connecting} aria-expanded={open}>
        {w.connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div className="menu-pop">
          {w.options.length === 0 && (
            <div className="small">
              No browser wallet found. Install one, such as{" "}
              <a href="https://rabby.io" target="_blank" rel="noreferrer">
                Rabby
              </a>{" "}
              or{" "}
              <a href="https://metamask.io" target="_blank" rel="noreferrer">
                MetaMask
              </a>
              , then reload.
            </div>
          )}
          {w.options.map((o) => (
            <button
              key={o.id}
              className="menu-item"
              onClick={() => {
                setOpen(false);
                w.connect(o);
              }}
            >
              {o.icon ? <img src={o.icon} alt="" width={18} height={18} /> : <span className="swatch" />}
              {o.name}
            </button>
          ))}
          {w.error && <div className="tiny bad">{w.error}</div>}
        </div>
      )}
    </div>
  );
}
