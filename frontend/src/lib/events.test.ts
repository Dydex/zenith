import { afterEach, describe, expect, it, vi } from "vitest";

import { deployment } from "../generated/deployment";
import history from "../generated/history.json";
import { unichainClient } from "./chains";
import { EventLog } from "./events";

// Past both the snapshot and every stream's start, so each stream has blocks to fetch.
const last = Math.max(history.toBlock, deployment.unichain.deployBlock, deployment.unichain.keeperBlock);
const latest = { number: BigInt(last) + 10n, timestamp: 1_800_000_000n };

describe("EventLog", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the snapshot and retries after a failed request", async () => {
    const request = vi.spyOn(unichainClient, "request");
    request.mockResolvedValue([] as never);
    const clean = await new EventLog().update(latest);
    expect(clean.length).toBeGreaterThan(0);

    request.mockReset();
    request.mockRejectedValueOnce(new Error("rate limited")).mockResolvedValue([] as never);
    const log = new EventLog();
    await expect(log.update(latest)).rejects.toThrow("rate limited");
    const retried = await log.update(latest);

    expect(retried.length).toBe(clean.length);
    expect(retried.map((e) => `${e.transactionHash}:${e.logIndex}`)).toEqual(
      clean.map((e) => `${e.transactionHash}:${e.logIndex}`),
    );
  });
});
