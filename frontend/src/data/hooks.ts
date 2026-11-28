import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";

import { eventLog } from "../lib/events";
import { readLasna, readState, readUser } from "./state";

export const useZenith = () =>
  useQuery({ queryKey: ["zenith"], queryFn: readState, refetchInterval: 4000, staleTime: 2000 });

export const useLasna = () =>
  useQuery({ queryKey: ["lasna"], queryFn: readLasna, refetchInterval: 8000, staleTime: 4000 });

export function useEvents(latest: { number: bigint; timestamp: bigint } | undefined) {
  return useQuery({
    queryKey: ["events", latest?.number.toString()],
    queryFn: () => eventLog.update(latest!),
    enabled: latest !== undefined,
    placeholderData: (previous) => previous,
    staleTime: Infinity,
  });
}

export function useUser(user: Address | undefined, sleeveCount: number | undefined) {
  return useQuery({
    queryKey: ["user", user, sleeveCount],
    queryFn: () => readUser(user!, sleeveCount!),
    enabled: user !== undefined && sleeveCount !== undefined,
    refetchInterval: 6000,
  });
}
