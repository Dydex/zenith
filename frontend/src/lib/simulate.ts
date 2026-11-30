import {
  BaseError,
  decodeErrorResult,
  decodeFunctionResult,
  encodeFunctionData,
  type Abi,
  type Address,
  type Hex,
  type StateOverride,
} from "viem";

import { zenithHookAbi, zenithSettlerAbi } from "../generated/abis";
import { unichainClient } from "./chains";

export interface Call {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  /** A fixed gas limit, for calls whose work depends on the gas they are given, such as the keeper's sweep. */
  gas?: bigint;
}

/** A revert, with Zenith's custom error decoded when the data is one of ours. */
export class Reverted extends Error {
  constructor(
    public errorName: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

// The hook reverts with the settler's errors too when it calls through, so try every ABI that might know the data.
const ERROR_ABIS = [zenithHookAbi, zenithSettlerAbi] as unknown as Abi[];

function revertData(e: unknown): Hex | undefined {
  let found: Hex | undefined;
  if (e instanceof BaseError)
    e.walk((x) => {
      const d = (x as { data?: unknown }).data;
      if (typeof d === "string" && d.startsWith("0x") && d.length >= 10) found = d as Hex;
      else if (d && typeof d === "object" && typeof (d as { data?: unknown }).data === "string") found = (d as { data: Hex }).data;
      return false;
    });
  return found;
}

/**
 * Runs a call as it would run in the next block. A plain eth_call runs inside the latest block, where Zenith's hook
 * sees that block's opening price; right after a swap that makes adding liquidity look refused (PriceMoved) though the
 * transaction itself would land in a fresh block. Every RPC this app uses honours block overrides.
 */
export async function simulate(call: Call, account: Address, stateOverride?: StateOverride): Promise<unknown> {
  const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args } as never);
  const latest = await unichainClient.getBlock({ blockTag: "latest" });
  try {
    const { data: result } = await unichainClient.call({
      account,
      to: call.address,
      data,
      value: call.value,
      stateOverride,
      // The next block, one second on: Unichain makes a block every second, so a settlement due at a period's end is
      // predicted as it will run.
      blockOverrides: { number: latest.number + 1n, time: latest.timestamp + 1n },
    });
    return result ? decodeFunctionResult({ abi: call.abi, functionName: call.functionName, data: result } as never) : undefined;
  } catch (e) {
    const raw = revertData(e);
    if (raw && raw !== "0x") {
      for (const abi of [call.abi, ...ERROR_ABIS]) {
        try {
          const { errorName } = decodeErrorResult({ abi, data: raw });
          throw new Reverted(errorName, `Reverted with ${errorName}.`);
        } catch (inner) {
          if (inner instanceof Reverted) throw inner;
        }
      }
    }
    throw e;
  }
}
