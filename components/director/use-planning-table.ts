"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPlanningTable, previewStoryboardBuild, type PlanningStageRow } from "@/lib/api-client";
import { planningInFlight } from "@/lib/projects/planning/planning-card-model";
import type { StoryboardShotPlanV1 } from "@/lib/projects/storyboard-shot-plan";

/*
 * While a pass runs, the table is re-read to notice it end; its live words come by the trace stream. Every 1.5 s was the
 * single biggest load on Next while a film planned (take 4, 2026-11-20): each read costs about a second of CPU, so one
 * open page kept a core busy, and with two pages and the Director's read Next sat at 100% and an accept took 45 s.
 */
export const PLANNING_POLL_MS = 4_000;
export const PLANNING_IDLE_POLL_MS = 5_000;

export interface PlanningTableReading {
  /** False while the current scope awaits a successful read; cached same-project rows preserve editor continuity. */
  readonly current: boolean;
  readonly stages: readonly PlanningStageRow[] | null;
  readonly error: string | null;
  readonly build: { readonly approved: boolean; readonly builtPanelIds: readonly string[]; readonly plan: StoryboardShotPlanV1 } | null;
  readonly refresh: () => Promise<void>;
}

interface PlanningTableFlight {
  readonly scope: string;
  readonly request: number;
  readonly promise: Promise<void>;
}

/** One read-only stage-table subscription, shared by the Film dock and every guidance surface. */
export function usePlanningTable(projectId: string, enabled: boolean, refreshKey: string, readBuild = false): PlanningTableReading {
  const scope = JSON.stringify([projectId, enabled, refreshKey, readBuild]);
  const [snapshot, setSnapshot] = useState<{ scope: string; projectId: string; stages: readonly PlanningStageRow[] | null; error: string | null; build: PlanningTableReading["build"] } | null>(null);
  const sequence = useRef(0), currentScope = useRef(scope); currentScope.current = scope;
  const pendingRead = useRef<PlanningTableFlight | null>(null);
  const refresh = useCallback(() => {
    if (!enabled) return Promise.resolve();
    const pending = pendingRead.current;
    // A poll must not supersede the slow read whose heartbeat it is waiting for.
    if (pending?.scope === scope && pending.request === sequence.current) return pending.promise;
    const request = ++sequence.current;
    const flight: PlanningTableFlight = { scope, request, promise: Promise.resolve().then(async () => {
      if (request !== sequence.current || scope !== currentScope.current) return;
      try {
        const [table, build] = await Promise.all([fetchPlanningTable(projectId), readBuild ? previewStoryboardBuild(projectId).catch(() => null) : Promise.resolve(null)]);
        if (request !== sequence.current || scope !== currentScope.current) return;
        setSnapshot({ scope, projectId, stages: [...table.stages].sort((a,b) => (a.order ?? 9999) - (b.order ?? 9999)), error: null,
          build: build ? { approved: build.approved, builtPanelIds: build.builtPanelIds ?? [], plan: build.plan } : null });
      } catch (error) {
        if (request !== sequence.current || scope !== currentScope.current) return;
        setSnapshot(previous => ({ scope, projectId,
          stages: previous?.projectId === projectId ? previous.stages : null,
          build: previous?.projectId === projectId ? previous.build : null,
          error: error instanceof Error ? error.message : "The planning stages could not be read." }));
      }
    }).finally(() => {
      if (pendingRead.current === flight) pendingRead.current = null;
    }) };
    pendingRead.current = flight;
    return flight.promise;
  }, [enabled, projectId, readBuild, scope]);
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => { void refreshRef.current(); return () => { sequence.current++; }; }, [scope]);
  const visible = enabled && snapshot?.projectId === projectId ? snapshot : null;
  const current = !!visible && visible.scope === scope && visible.error === null;
  const inFlight = planningInFlight(visible?.stages ?? null);
  useEffect(() => {
    if (!enabled) return;
    // A pass admitted elsewhere changes no project field; this same reader discovers it while idle.
    const timer = setInterval(() => { void refreshRef.current(); }, inFlight ? PLANNING_POLL_MS : PLANNING_IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, inFlight, scope]);
  return { current, stages: visible?.stages ?? null, error: visible?.error ?? null, build: current ? visible?.build ?? null : null, refresh };
}
