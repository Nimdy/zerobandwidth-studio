"use client";
import { useEffect, useState } from "react";
import type { KnownLineageView } from "@/lib/forensics/known-lineage-types";

/** The case's recorded known-transformation declarations, read through the existing lineage route. */
export function useKnownLineages(caseId: string, refreshKey: unknown) {
  const [lineages, setLineages] = useState<KnownLineageView[]>([]), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/forensics/cases/${caseId}/lineage`, { signal: abort.signal })
      .then(async r => { const body = await r.json(); if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`); setLineages(body.lineages ?? []); setError(null); })
      .catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); });
    return () => abort.abort();
  }, [caseId, refreshKey]);
  return { lineages, error };
}
