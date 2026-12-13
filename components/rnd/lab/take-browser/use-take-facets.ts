"use client";

import { useEffect, useRef, useState } from "react";
import type { LabTakeFacetsResponse } from "@/lib/lab/lab-take-search-server";

/**
 * THE RUNS BROWSER'S FACETS, read for a search (`GET /api/lab/runs/facets`).
 *
 * Read when the search changes (the caller debounces the typing; the previous
 * read is aborted), and when the caller asks (`reload`: after new takes merge,
 * after an in-flight take lands, after a curation write). Never on a bare
 * timer. Until the viewer's time zone is known (after mount) nothing is read,
 * so the server's markup and the first client render are the same.
 */

export interface LabTakeQueryProblem {
  readonly message: string;
  readonly code: string;
  readonly at: { readonly start: number; readonly end: number; readonly in: "q" | "lock" } | null;
  readonly suggestion: string | null;
}

export interface LabTakeFacetsState {
  readonly facets: LabTakeFacetsResponse | null;
  readonly loading: boolean;
  readonly problem: LabTakeQueryProblem | null;
  /** Bumped on every settled read, so the library reconciles once per answer. */
  readonly version: number;
  readonly reload: () => void;
}

export function labTakeSearchParams(input: { readonly q: string; readonly lock?: string | null; readonly tz: string }): URLSearchParams {
  const params = new URLSearchParams({ takes: "1", tz: input.tz });
  if (input.q.trim()) params.set("q", input.q);
  if (input.lock && input.lock.trim()) params.set("lock", input.lock);
  return params;
}

export async function readLabTakeProblem(response: Response): Promise<LabTakeQueryProblem> {
  const body = (await response.json().catch(() => null)) as { error?: unknown; code?: unknown; at?: LabTakeQueryProblem["at"]; suggestion?: unknown } | null;
  return {
    message: typeof body?.error === "string" ? body.error : `The search answered ${response.status}.`,
    code: typeof body?.code === "string" ? body.code : "error",
    at: body?.at ?? null,
    suggestion: typeof body?.suggestion === "string" ? body.suggestion : null,
  };
}

export function useTakeFacets({ query, lock, tz, enabled }: { query: string; lock?: string | null; tz: string | null; enabled: boolean }): LabTakeFacetsState {
  const [facets, setFacets] = useState<LabTakeFacetsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<LabTakeQueryProblem | null>(null);
  const [version, setVersion] = useState(0);
  const [tick, setTick] = useState(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled || !tz) return;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setLoading(true);
    fetch(`/api/lab/runs/facets?${labTakeSearchParams({ q: query, lock, tz }).toString()}`, { cache: "no-store", signal: mine.signal })
      .then(async (response) => {
        if (!response.ok) {
          const refused = await readLabTakeProblem(response);
          if (!mine.signal.aborted) setProblem(refused);
          return;
        }
        const body = (await response.json()) as LabTakeFacetsResponse;
        if (mine.signal.aborted) return;
        setFacets(body);
        setProblem(null);
        setVersion((value) => value + 1);
      })
      .catch((error: unknown) => {
        if (!mine.signal.aborted) setProblem({ message: error instanceof Error ? error.message : String(error), code: "error", at: null, suggestion: null });
      })
      .finally(() => { if (!mine.signal.aborted) setLoading(false); });
    return () => mine.abort();
  }, [query, lock ?? "", tz, enabled, tick]);

  return { facets, loading, problem, version, reload: () => setTick((value) => value + 1) };
}
