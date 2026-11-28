import { parseEther, type Abi } from "viem";

import { mockErc20Abi } from "../../generated/abis";
import type { UserState } from "../../data/state";
import { fmtToken } from "../../lib/format";
import { useTx } from "../../wallet/tx";
import { useWallet } from "../../wallet/wallet";
import { TOKENS } from "./common";

export function Faucet({ user }: { user?: UserState }) {
  const { send, busy } = useTx();
  const { account } = useWallet();
  const mint = (t: (typeof TOKENS)[keyof typeof TOKENS]) =>
    send(`Mint 1,000 ${t.symbol}`, {
      address: t.address,
      abi: mockErc20Abi as Abi,
      functionName: "mint",
      args: [account, parseEther("1000")],
    });
  return (
    <div className="act-pane">
      <p className="act-lede">
        The pool trades two open-mint demo tokens. Mint some, then trade, deposit or curate with them. You pay only gas,
        in Unichain Sepolia ETH (<a href="https://docs.unichain.org/docs/tools/faucets" target="_blank" rel="noreferrer">faucets</a>).
      </p>
      <div className="grid-2">
        {(["token0", "token1"] as const).map((k) => (
          <div key={k} className="panel panel-pad stack">
            <div className="spread">
              <span className="serif" style={{ fontSize: 20 }}>
                {TOKENS[k].symbol}
              </span>
              <span className="mono small muted">{user ? fmtToken(k === "token0" ? user.balance0 : user.balance1, 2) : "—"}</span>
            </div>
            <button className="btn block" disabled={busy || !account} onClick={() => mint(TOKENS[k])}>
              Mint 1,000 {TOKENS[k].symbol}
            </button>
          </div>
        ))}
      </div>
      <p className="tiny muted">Gas on hand: {user ? `${fmtToken(user.eth, 5)} ETH` : "—"}</p>
    </div>
  );
}
