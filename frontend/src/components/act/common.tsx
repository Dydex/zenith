import { useEffect, useState, type ReactNode } from "react";
import { encodeAbiParameters, formatUnits, keccak256, numberToHex, type Address, type Hex } from "viem";

import { deployment } from "../../generated/deployment";
import { fmtToken } from "../../lib/format";

export const TOKENS = {
  token0: { address: deployment.unichain.token0, symbol: "zUSD" },
  token1: { address: deployment.unichain.token1, symbol: "zETH" },
} as const;

/** A dummy sender for quotes when no wallet is connected. */
export const QUOTER = "0x000000000000000000000000000000000000dEaD" as Address;

export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const word = (a: Address, slot: bigint | Hex) =>
  keccak256(encodeAbiParameters([{ type: "address" }, { type: typeof slot === "bigint" ? "uint256" : "bytes32" }], [a, slot as never]));
const PLENTY = numberToHex(1n << 200n, { size: 32 });

/**
 * Storage overrides that give `owner` plenty of both demo tokens and an allowance for `spender`, so a call can be
 * simulated before the user has the tokens or has approved anything. The demo tokens are solmate ERC20s:
 * balances live at slot 3 and allowances at slot 4.
 */
export function tokenOverrides(owner: Address, spender: Address) {
  return [TOKENS.token0.address, TOKENS.token1.address].map((address) => ({
    address,
    stateDiff: [
      { slot: word(owner, 3n), value: PLENTY },
      { slot: word(spender, word(owner, 4n)), value: PLENTY },
    ],
  }));
}

export function TokenInput({
  label,
  symbol,
  value,
  onChange,
  balance,
  hint,
}: {
  label: ReactNode;
  symbol: string;
  value: string;
  onChange: (v: string) => void;
  balance?: bigint;
  hint?: ReactNode;
}) {
  return (
    <div className="field">
      <div className="spread">
        <span className="label">{label}</span>
        {balance !== undefined && (
          <button className="max" type="button" onClick={() => onChange(trimDecimals(balance))} style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}>
            <span className="tiny muted mono">balance {fmtToken(balance, 2)}</span>
          </button>
        )}
      </div>
      <div className="input">
        <input inputMode="decimal" placeholder="0.0" value={value} onChange={(e) => onChange(e.target.value.replace(",", "."))} aria-label={`${symbol} amount`} />
        <span className="unit">{symbol}</span>
      </div>
      {hint && <span className="tiny muted">{hint}</span>}
    </div>
  );
}

/** An 18-decimal amount as an editable decimal string, without trailing zeros. */
export function trimDecimals(v: bigint, decimals = 6): string {
  const [whole, frac = ""] = formatUnits(v, 18).split(".");
  const cut = frac.slice(0, decimals).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole; // truncated, never rounded up past the balance
}

export function Gate({ children }: { children: ReactNode }) {
  return <div className="gate">{children}</div>;
}
