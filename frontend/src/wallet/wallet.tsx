import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, getAddress, numberToHex, type Address, type EIP1193Provider, type WalletClient } from "viem";

import { unichain } from "../lib/chains";
import { isFork } from "../lib/fork";

/** A wallet announced through EIP-6963, or the legacy injected provider. */
export interface WalletOption {
  id: string;
  name: string;
  icon?: string;
  provider: EIP1193Provider;
}

interface WalletState {
  options: WalletOption[];
  account?: Address;
  chainId?: number;
  wallet?: WalletOption;
  client?: WalletClient;
  connecting: boolean;
  error?: string;
  connect: (option: WalletOption) => Promise<void>;
  disconnect: () => void;
  /** Asks the wallet to switch to Unichain Sepolia, adding it if the wallet does not know it. */
  switchChain: () => Promise<void>;
  onRightChain: boolean;
}

const Ctx = createContext<WalletState | null>(null);
const REMEMBER = "zenith.wallet";

function remembered(): string | null {
  try {
    return localStorage.getItem(REMEMBER);
  } catch {
    return null;
  }
}
function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(REMEMBER, id);
    else localStorage.removeItem(REMEMBER);
  } catch {
    /* storage unavailable: nothing to remember */
  }
}

interface AnnounceDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: EIP1193Provider;
}

function useWalletOptions(): WalletOption[] {
  const [options, setOptions] = useState<WalletOption[]>([]);
  useEffect(() => {
    const found = new Map<string, WalletOption>();
    const publish = () => setOptions([...found.values()]);
    const onAnnounce = (event: Event) => {
      const { info, provider } = (event as CustomEvent<AnnounceDetail>).detail;
      // On a fork only the fork wallet makes sense: an extension would send to the live chain, or nowhere.
      if (isFork && info.rdns !== "zenith.fork") return;
      found.set(info.rdns || info.uuid, { id: info.rdns || info.uuid, name: info.name, icon: info.icon, provider });
      publish();
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    // Wallets that predate EIP-6963 only inject window.ethereum.
    const legacy = setTimeout(() => {
      const injected = (window as { ethereum?: EIP1193Provider }).ethereum;
      if (!isFork && found.size === 0 && injected) {
        found.set("injected", { id: "injected", name: "Browser wallet", provider: injected });
        publish();
      }
    }, 400);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(legacy);
    };
  }, []);
  return options;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const options = useWalletOptions();
  const [wallet, setWallet] = useState<WalletOption>();
  const [account, setAccount] = useState<Address>();
  const [chainId, setChainId] = useState<number>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();

  const attach = useCallback(async (option: WalletOption, ask: boolean) => {
    const accounts = (await option.provider.request({
      method: ask ? "eth_requestAccounts" : "eth_accounts",
    } as never)) as string[];
    if (accounts.length === 0) return false;
    const chain = (await option.provider.request({ method: "eth_chainId" } as never)) as string;
    setWallet(option);
    setAccount(getAddress(accounts[0]));
    setChainId(Number(chain));
    remember(option.id);
    return true;
  }, []);

  // Reconnect silently to the wallet used last time, if it still has this site's permission. On a fork, connect the
  // fork wallet at once: it is the only one there.
  useEffect(() => {
    if (wallet) return;
    const id = isFork ? "zenith.fork" : remembered();
    const option = options.find((o) => o.id === id);
    if (option) attach(option, false).catch(() => undefined);
  }, [options, wallet, attach]);

  useEffect(() => {
    if (!wallet) return;
    const p = wallet.provider as EIP1193Provider & {
      on?: (e: string, f: (x: never) => void) => void;
      removeListener?: (e: string, f: (x: never) => void) => void;
    };
    const onAccounts = (accounts: string[]) => {
      if (accounts.length === 0) {
        setAccount(undefined);
        setWallet(undefined);
        remember(null);
      } else setAccount(getAddress(accounts[0]));
    };
    const onChain = (id: string) => setChainId(Number(id));
    p.on?.("accountsChanged", onAccounts as never);
    p.on?.("chainChanged", onChain as never);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts as never);
      p.removeListener?.("chainChanged", onChain as never);
    };
  }, [wallet]);

  const connect = useCallback(
    async (option: WalletOption) => {
      setConnecting(true);
      setError(undefined);
      try {
        await attach(option, true);
      } catch (e) {
        setError((e as { message?: string }).message ?? "The wallet refused to connect.");
      } finally {
        setConnecting(false);
      }
    },
    [attach],
  );

  const disconnect = useCallback(() => {
    setWallet(undefined);
    setAccount(undefined);
    setChainId(undefined);
    remember(null);
  }, []);

  const switchChain = useCallback(async () => {
    if (!wallet) return;
    const hex = numberToHex(unichain.id);
    try {
      await wallet.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] } as never);
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e;
      await wallet.provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hex,
            chainName: "Unichain Sepolia",
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            rpcUrls: ["https://sepolia.unichain.org"],
            blockExplorerUrls: [unichain.blockExplorers.default.url],
          },
        ],
      } as never);
    }
  }, [wallet]);

  const client = useMemo(
    () =>
      wallet && account
        ? createWalletClient({ account, chain: unichain, transport: custom(wallet.provider) })
        : undefined,
    [wallet, account],
  );

  const value: WalletState = {
    options,
    account,
    chainId,
    wallet,
    client,
    connecting,
    error,
    connect,
    disconnect,
    switchChain,
    onRightChain: chainId === unichain.id,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}
