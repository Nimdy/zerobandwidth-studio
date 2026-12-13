"use client";

import { useEffect, useRef, useState } from "react";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";

/**
 * Which job is open: the artist's click; with none, the newest; a job started here (`follow`) opens itself once. The
 * Upscale shelf (chain-shelf.tsx) and the Video → Video workbench (its stage and rail, lab-workbench.tsx) share it.
 */
export function useLabChainSelection(chains: readonly LabChainView[], follow: string | null): {
  readonly openId: string | null;
  readonly choose: (chainId: string) => void;
  readonly now: number | null;
} {
  const [chosen, setChosen] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  /* The tiles' clock ticks only while a job runs (the tool polls then too). */
  const ticking = chains.some((chain) => chain.status === "running");
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [ticking]);
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (follow && follow !== followed.current && chains.some((chain) => chain.chainId === follow)) {
      followed.current = follow;
      setChosen(follow);
    }
  }, [follow, chains]);
  const openId = chains.length === 0 ? null : chosen !== null && chains.some((chain) => chain.chainId === chosen) ? chosen : chains[0].chainId;
  return { openId, choose: setChosen, now };
}
