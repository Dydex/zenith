import type { Address, EIP1193Provider } from "viem";

/**
 * Fork mode: the app pointed at a local anvil fork of Unichain Sepolia (VITE_UNICHAIN_RPC), for demos and testing.
 * It adds a wallet that needs no browser extension, backed by anvil's own unlocked test accounts, and a panel that
 * switches between them and moves the fork's clock forward, so a week-long settlement can be shown in a minute.
 * None of this exists on the deployed site.
 */
export const forkRpc = import.meta.env.VITE_UNICHAIN_RPC as string | undefined;
export const isFork = forkRpc !== undefined;

/** anvil's default accounts: their keys are public, and they hold test ETH on any anvil node. */
export const FORK_ACCOUNTS: { label: string; address: Address; impersonate?: boolean }[] = [
  { label: "Curator", address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" },
  { label: "Depositor", address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" },
  { label: "Trader", address: "0x90F79bf6EB2c4F870365E785982E1f101E93b906" },
  // The live deployer, who curates sleeve 1 and funds the twin; anvil can act as any address on a fork.
  { label: "Sleeve 1's curator", address: "0xEFC8df3c41fB1A5fB7774D1F696A1568a091028A", impersonate: true },
];

let rpcId = 1;
export async function forkRequest(method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(forkRpc!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string; data?: unknown } };
  if (body.error) throw Object.assign(new Error(body.error.message), { data: body.error.data });
  return body.result;
}

/** Moves the fork's clock forward and mines a block at the new time. */
export async function moveTime(seconds: number): Promise<void> {
  await forkRequest("evm_increaseTime", [seconds]);
  await forkRequest("evm_mine");
}

type Listener = (value: never) => void;
const listeners = new Map<string, Set<Listener>>();
let current: Address = FORK_ACCOUNTS[0].address;

export function forkAccount(): Address {
  return current;
}

/** Acts as another test account; the app hears it as the wallet's account changing. */
export async function switchForkAccount(address: Address): Promise<void> {
  const entry = FORK_ACCOUNTS.find((a) => a.address === address);
  if (entry?.impersonate) {
    await forkRequest("anvil_impersonateAccount", [address]);
    await forkRequest("anvil_setBalance", [address, "0x8AC7230489E80000"]); // 10 ETH for gas
  }
  current = address;
  listeners.get("accountsChanged")?.forEach((f) => f([address] as never));
}

/** An EIP-1193 provider that forwards everything to the fork, sending from the chosen account. */
const provider = {
  async request({ method, params }: { method: string; params?: unknown[] }) {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [current];
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return null;
      case "eth_sendTransaction": {
        const [tx] = params as [Record<string, unknown>];
        return forkRequest(method, [{ ...tx, from: current }]);
      }
      default:
        return forkRequest(method, params ?? []);
    }
  },
  on(event: string, f: Listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(f);
  },
  removeListener(event: string, f: Listener) {
    listeners.get(event)?.delete(f);
  },
} as unknown as EIP1193Provider;

const ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='6' fill='#c2410c'/><text x='12' y='16' font-size='11' text-anchor='middle' fill='white' font-family='monospace'>fork</text></svg>",
  );

/** Announces the fork wallet to the app's wallet picker, as a browser extension would (EIP-6963). */
export function announceForkWallet(): void {
  if (!isFork) return;
  const detail = Object.freeze({
    info: { uuid: "zenith-fork-wallet", name: "Fork wallet (test accounts)", icon: ICON, rdns: "zenith.fork" },
    provider,
  });
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}
