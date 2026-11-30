import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  encodeFunctionData,
  erc20Abi,
  maxUint256,
  type Abi,
  type Address,
  type Hex,
} from "viem";

import { txUrl, unichainClient } from "../lib/chains";
import { Reverted, simulate, type Call } from "../lib/simulate";
import { useWallet } from "./wallet";

/** What each of Zenith's custom errors means, for whoever just hit it. */
const REASONS: Record<string, string> = {
  NotBonded: "The curator's bond would not cover this sleeve (5% of its value), the sleeve is passive, or the twin has no funds.",
  PriceMoved: "The price has moved more than 30 ticks since the block opened. Liquidity can be added again next block.",
  NoControl: "The control has no liquidity yet, so there is nothing to score against.",
  NotCurator: "Only this sleeve's curator can do that.",
  DepositExceedsMax: "The sleeve's ratio needs more of one token than you offered.",
  ZeroDeposit: "That deposit buys no shares. Offer more of both tokens.",
  InsufficientShares: "You hold fewer shares than that.",
  InsufficientIdle: "The sleeve does not hold enough tokens for this shape.",
  TooManyRanges: "A shape can have at most four ranges.",
  TooManySleeves: "Every curator slot in this pool is taken.",
  DuplicateRange: "Two ranges in the shape are identical. Merge them.",
  InvalidRange: "A range's bounds are invalid: the lower tick must be below the upper, on the tick spacing.",
  UnknownSleeve: "There is no such sleeve.",
  ControlIsPassive: "The control cannot be shaped: it is always full range.",
  PeriodNotOver: "The period is not over yet.",
  StillBonded: "This sleeve is bonded, so it cannot be force-closed.",
  NothingToClose: "This sleeve has no liquidity placed, so there is nothing to close.",
  AlreadyPassive: "This sleeve is already passive.",
  NotTripping: "The sleeve is within 5% of its best against the control, so the breaker cannot trip.",
  CannotResume: "The sleeve cannot resume yet: re-bond it, and after a breaker trip wait until every depositor has left.",
  Balanced: "The sleeve is already balanced: there is nothing to rebalance.",
  InsufficientBond: "The bond is smaller than that.",
  StillManaging: "Withdraw the bond after the sleeve has stepped down and settled.",
};

export function explain(error: unknown): string {
  if (error instanceof Reverted) return (error.errorName && REASONS[error.errorName]) || error.message;
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You rejected the request in your wallet.";
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && REASONS[name]) return REASONS[name];
    if (name) return `Reverted with ${name}.`;
    if (/insufficient funds/i.test(error.message)) return "Not enough Unichain Sepolia ETH to pay for gas.";
    return error.shortMessage;
  }
  return (error as { message?: string })?.message ?? "Something went wrong.";
}

export type ContractCall = Call;

type Status = "signing" | "pending" | "done" | "failed";
interface Entry {
  id: number;
  label: string;
  status: Status;
  hash?: Hex;
  error?: string;
  gasUsed?: bigint;
}

interface TxApi {
  entries: Entry[];
  busy: boolean;
  /** Simulates, sends and waits for one call. Returns the receipt's hash, or undefined if it failed. */
  send: (label: string, call: ContractCall) => Promise<Hex | undefined>;
  /** Approves `spender` for the maximum if its allowance is below `amount`. */
  approve: (token: Address, symbol: string, spender: Address, spenderName: string, amount: bigint) => Promise<boolean>;
  /** Checks a call without sending it; returns why it would fail, or null. */
  check: (call: ContractCall) => Promise<string | null>;
  dismiss: (id: number) => void;
}

const Ctx = createContext<TxApi | null>(null);

/**
 * A gas limit with 30% headroom. Zenith's calls nest several levels deep (router or hook, PoolManager, callbacks,
 * the settler), and under the 63/64 rule a bare estimate can come in a fraction short: on a fork, a first deposit
 * estimated at 338,560 ran out of gas and needed 339,295. Undefined lets the wallet estimate if this one fails.
 */
async function gasFor(call: Call, account: Address): Promise<bigint | undefined> {
  try {
    const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args } as never);
    const estimate = await unichainClient.estimateGas({ account, to: call.address, data, value: call.value, blockTag: "pending" });
    return (estimate * 13n) / 10n;
  } catch {
    return undefined;
  }
}
let nextId = 1;

export function TxProvider({ children }: { children: ReactNode }) {
  const { client, account, onRightChain, switchChain } = useWallet();
  const queries = useQueryClient();
  const [entries, setEntries] = useState<Entry[]>([]);

  const update = (id: number, patch: Partial<Entry>) =>
    setEntries((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const send = useCallback(
    async (label: string, call: ContractCall) => {
      const id = nextId++;
      setEntries((list) => [{ id, label, status: "signing" as Status }, ...list].slice(0, 6));
      try {
        if (!client || !account) throw new Error("Connect a wallet first.");
        if (!onRightChain) await switchChain();
        await simulate(call, account); // as the next block: says why the hook would refuse, before the wallet opens
        const gas = call.gas ?? (await gasFor(call, account));
        const { gas: _fixed, ...request } = call;
        const hash = await client.writeContract({ ...request, account, chain: client.chain, gas } as never);
        update(id, { status: "pending", hash });
        const receipt = await unichainClient.waitForTransactionReceipt({ hash, pollingInterval: 1000 });
        if (receipt.status !== "success") throw new Error("The transaction reverted on chain.");
        update(id, { status: "done", gasUsed: receipt.gasUsed });
        await queries.invalidateQueries();
        setTimeout(() => setEntries((list) => list.filter((e) => e.id !== id)), 12_000);
        return hash;
      } catch (e) {
        update(id, { status: "failed", error: explain(e) });
        return undefined;
      }
    },
    [client, account, onRightChain, switchChain, queries],
  );

  const approve = useCallback(
    async (token: Address, symbol: string, spender: Address, spenderName: string, amount: bigint) => {
      if (!account) return false;
      const allowance = await unichainClient.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, spender],
      });
      if (allowance >= amount) return true;
      const hash = await send(`Approve ${symbol} for the ${spenderName}`, {
        address: token,
        abi: erc20Abi as Abi,
        functionName: "approve",
        args: [spender, maxUint256],
      });
      return hash !== undefined;
    },
    [account, send],
  );

  const check = useCallback(
    async (call: ContractCall) => {
      if (!account) return "Connect a wallet first.";
      try {
        await simulate(call, account);
        return null;
      } catch (e) {
        return explain(e);
      }
    },
    [account],
  );

  const dismiss = (id: number) => setEntries((list) => list.filter((e) => e.id !== id));
  const busy = entries.some((e) => e.status === "signing" || e.status === "pending");

  return (
    <Ctx.Provider value={{ entries, busy, send, approve, check, dismiss }}>
      {children}
      <TxTray entries={entries} dismiss={dismiss} />
    </Ctx.Provider>
  );
}

export function useTx(): TxApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTx outside TxProvider");
  return v;
}

const STATUS: Record<Status, string> = {
  signing: "Confirm in your wallet",
  pending: "Waiting for the block",
  done: "Confirmed",
  failed: "Failed",
};

function TxTray({ entries, dismiss }: { entries: Entry[]; dismiss: (id: number) => void }) {
  if (entries.length === 0) return null;
  return (
    <div className="tx-tray" role="status" aria-live="polite">
      {entries.map((e) => (
        <div key={e.id} className={`tx tx-${e.status}`}>
          <div className="spread">
            <span className="tx-label">{e.label}</span>
            <button className="tx-x" onClick={() => dismiss(e.id)} aria-label="Dismiss">
              ×
            </button>
          </div>
          <div className="row tiny">
            <span className={`tx-dot tx-dot-${e.status}`} />
            <span>{STATUS[e.status]}</span>
            {e.gasUsed !== undefined && <span className="muted mono">{e.gasUsed.toLocaleString()} gas</span>}
            {e.hash && (
              <a className="mono" href={txUrl(e.hash)} target="_blank" rel="noreferrer">
                {e.hash.slice(0, 10)}… ↗
              </a>
            )}
          </div>
          {e.error && <div className="tx-error tiny">{e.error}</div>}
        </div>
      ))}
    </div>
  );
}
