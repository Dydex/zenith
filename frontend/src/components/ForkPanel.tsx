import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Address } from "viem";

import { FORK_ACCOUNTS, forkAccount, isFork, moveTime, switchForkAccount } from "../lib/fork";
import { shortAddress } from "../lib/format";
import { useWallet } from "../wallet/wallet";

const STEPS = [
  ["+1 hour", 3_600],
  ["+1 day", 86_400],
  ["+7 days", 7 * 86_400],
] as const;

/**
 * Only on a local fork: who you are acting as, and the fork's clock. Moving time forward is what lets a demo show a
 * period ending, a settlement, and a slash releasing over the following week.
 */
export function ForkPanel() {
  const queries = useQueryClient();
  const { wallet } = useWallet();
  const [account, setAccount] = useState<Address>(forkAccount());
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(0);
  if (!isFork) return null;
  const onForkWallet = wallet?.id === "zenith.fork";

  async function act(f: () => Promise<void>) {
    setBusy(true);
    try {
      await f();
      // Refresh everything, without waiting: the panel is free again as soon as the fork has moved.
      queries.invalidateQueries().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fork-panel" role="region" aria-label="Local fork controls">
      <div className="spread">
        <span className="kicker">Local fork</span>
        <span className="tiny muted">{moved > 0 ? `clock moved ${fmtMoved(moved)}` : "clock as live"}</span>
      </div>
      <label className="tiny muted" htmlFor="fork-account">
        Acting as {onForkWallet ? "" : "(connect the fork wallet)"}
      </label>
      <select
        id="fork-account"
        value={account}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value as Address;
          act(async () => {
            await switchForkAccount(next);
            setAccount(next);
          });
        }}
      >
        {FORK_ACCOUNTS.map((a) => (
          <option key={a.address} value={a.address}>
            {a.label} · {shortAddress(a.address)}
          </option>
        ))}
      </select>
      <div className="row-wrap">
        {STEPS.map(([label, seconds]) => (
          <button
            key={label}
            className="btn small ghost"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await moveTime(seconds);
                setMoved((m) => m + seconds);
              })
            }
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function fmtMoved(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  return [days && `${days}d`, hours && `${hours}h`].filter(Boolean).join(" ") || "0h";
}
