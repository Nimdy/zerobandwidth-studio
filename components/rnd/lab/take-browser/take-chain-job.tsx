"use client";

import { useEffect, useState } from "react";
import { LabChainCard } from "@/components/rnd/lab/chain-card";
import type { LabChainView } from "@/lib/lab/lab-chain-contract";

/**
 * AN UPSCALE OR VIDEO → VIDEO JOB, OPENED FROM RUNS (owner, 2026-12-09: "it should be listed with all the other
 * files"). The job's first window is its take in the list; opening that take shows the job itself: what it made from
 * its windows, with the before/after wipe against its source, and Stop or Resume while it runs. Read after the
 * inspector's dwell (`ready`), so stepping through the grid asks nothing.
 */
export function LabTakeChainJob({ chainId, ready, fallback }: { chainId: string; ready: boolean; fallback: React.ReactNode }) {
  const [chain, setChain] = useState<LabChainView | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setChain(null);
    setFailed(false);
    if (!ready) return;
    const controller = new AbortController();
    fetch(`/api/lab/chains/${encodeURIComponent(chainId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        setChain(((await response.json()) as { chain: LabChainView }).chain);
      })
      .catch((error) => { if (!controller.signal.aborted) { void error; setFailed(true); } });
    return () => controller.abort();
  }, [chainId, ready]);
  if (!chain || failed) return <>{fallback}</>;
  return <div data-take-chain-job={chainId}><LabChainCard chain={chain} onChanged={setChain} /></div>;
}
