import { useState } from "react";

import { useUser } from "../../data/hooks";
import type { ZenithState } from "../../data/state";
import type { ChainEvent } from "../../lib/events";
import { useWallet } from "../../wallet/wallet";
import { Curate } from "./Curate";
import { Deposit } from "./Deposit";
import { Faucet } from "./Faucet";
import { Trade } from "./Trade";

const TABS = [
  ["tokens", "Get tokens"],
  ["trade", "Trade"],
  ["deposit", "Deposit"],
  ["curate", "Curate"],
] as const;
type Tab = (typeof TABS)[number][0];

export function Act({ state, events }: { state: ZenithState; events?: ChainEvent[] }) {
  const [tab, setTab] = useState<Tab>("tokens");
  const w = useWallet();
  const user = useUser(w.account, state.sleeves.length).data;
  return (
    <div className="act">
      <div className="tabs" role="tablist" aria-label="Take part">
        {TABS.map(([id, label], i) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="tab">
            <span className="mono tiny">{String(i + 1).padStart(2, "0")}</span> {label}
          </button>
        ))}
      </div>
      {w.account && !w.onRightChain && (
        <div className="panel panel-pad small warn-panel row-wrap">
          Your wallet is on another network.
          <button className="btn small signal" onClick={() => w.switchChain().catch(() => undefined)}>
            Switch to Unichain Sepolia
          </button>
        </div>
      )}
      <div role="tabpanel">
        {tab === "tokens" && <Faucet user={user} />}
        {tab === "trade" && <Trade state={state} user={user} />}
        {tab === "deposit" && <Deposit state={state} user={user} events={events} />}
        {tab === "curate" && <Curate state={state} user={user} events={events} />}
      </div>
    </div>
  );
}
