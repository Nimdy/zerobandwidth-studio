"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchPlanningExecutionTrace,
  subscribePlanningExecutionTrace,
  type PlanningExecutionTraceReceipt,
  type PlanningJobView,
} from "@/lib/api-client";

export const PLANNING_TRACE_POLL_MS = 5_000;

/** Read-only trace recovery. The planning table remains the owner of job status and heartbeat. */
export function usePlanningExecution(projectId: string, job: PlanningJobView | null) {
  const scope = JSON.stringify([projectId, job?.id ?? null]);
  const currentScope = useRef(scope); currentScope.current = scope;
  const sequence = useRef(0);
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    receipts: readonly PlanningExecutionTraceReceipt[];
    error: string | null;
  } | null>(null);
  const [connection, setConnection] = useState<{ scope: string; state: "connected" | "reconnecting" } | null>(null);
  const active = job?.status === "queued" || job?.status === "running";
  const jobId = job?.id ?? null;

  const apply = useCallback((receipts: readonly PlanningExecutionTraceReceipt[]) => {
    const incoming = receipts.filter(row => row.projectId === projectId && row.jobId === jobId && row.source === "planning" && row.kind === "planning.execution")
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
    setSnapshot(previous => {
      // A snapshot taken before a newer event must not rewind visible activity.
      const kept = previous?.scope === scope ? previous.receipts : [];
      if (kept.length && (!incoming.length || Date.parse(incoming[0].ts) < Date.parse(kept[0].ts))) return { scope, receipts: kept, error: null };
      return { scope, receipts: incoming, error: null };
    });
  }, [projectId, jobId, scope]);

  const refresh = useCallback(async () => {
    if (!jobId) return;
    const request = ++sequence.current;
    try {
      const result = await fetchPlanningExecutionTrace(projectId, jobId);
      if (request !== sequence.current || scope !== currentScope.current) return;
      apply(result.receipts);
    } catch (error) {
      if (request !== sequence.current || scope !== currentScope.current) return;
      setSnapshot(previous => ({ scope, receipts: previous?.scope === scope ? previous.receipts : [],
        error: error instanceof Error ? error.message : "Planner activity could not refresh." }));
    }
  }, [projectId, jobId, scope, apply]);
  const refreshRef = useRef(refresh); refreshRef.current = refresh;

  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    void refreshRef.current();
    let cleanup: (() => void) | null = null;
    try { if (active) cleanup = subscribePlanningExecutionTrace(projectId, jobId, {
      onSnapshot: result => {
        if (!alive || scope !== currentScope.current) return;
        // A late HTTP read must not replace a newer stream snapshot.
        sequence.current++;
        apply(result.receipts);
      },
      onConnection: state => {
        if (!alive || scope !== currentScope.current) return;
        setConnection({ scope, state });
        if (state === "connected") void refreshRef.current();
      },
    }); } catch {
      setConnection({ scope, state: "reconnecting" });
    }
    // The same history read also works when EventSource is unavailable or reconnecting.
    const timer = active ? setInterval(() => { void refreshRef.current(); }, PLANNING_TRACE_POLL_MS) : null;
    return () => {
      alive = false;
      sequence.current++;
      cleanup?.();
      if (timer !== null) clearInterval(timer);
    };
  }, [projectId, jobId, scope, active, apply]);

  const visible = snapshot?.scope === scope ? snapshot : null;
  return {
    receipts: visible?.receipts ?? [],
    error: visible?.error ?? null,
    connection: connection?.scope === scope ? connection.state : null,
    refresh,
  };
}
