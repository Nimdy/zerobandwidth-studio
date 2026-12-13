"use client";

import { useEffect, useState } from "react";
import { PILL } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { takeModelWeightsFromReceipt, type TakeModelWeights } from "@/lib/projects/take-model-weights";

const WORDS: Readonly<Record<TakeModelWeights["weights"], string>> = {
  int8: "INT8 weights",
  bf16: "BF16 weights",
  mixed: "Mixed weights",
};

/**
 * "Rendered with INT8 weights" / "BF16 weights" beside a take (owner, 2026-12-09), read from that take's own receipt.
 * Says nothing until the receipt is read, and nothing for a Run whose receipt names no LTX transformer: a badge that
 * guessed from the project's current setting would be wrong for every take rendered before it changed.
 */
export function TakeWeightsBadge({ runId, className }: { runId: string | null | undefined; className?: string }) {
  const [read, setRead] = useState<{ runId: string; weights: TakeModelWeights | null } | null>(null);
  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    fetch(`/api/receipts/${encodeURIComponent(runId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? takeModelWeightsFromReceipt(await response.json()) : null)
      .then((weights) => setRead({ runId, weights }))
      .catch(() => { /* Unread stays silent; the Glass Box has the receipt. */ });
    return () => controller.abort();
  }, [runId]);
  const weights = read && read.runId === runId ? read.weights : null;
  if (!weights) return null;
  return <span data-take-weights={weights.weights}
    title={`This take was rendered with ${weights.transformer}${weights.textEncoder ? ` and ${weights.textEncoder}` : ""}.`}
    className={className ?? cn(PILL, "inline-flex items-center px-2 py-0.5 font-mono text-meta text-muted")}>
    {WORDS[weights.weights]}
  </span>;
}
