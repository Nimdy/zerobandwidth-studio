"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HYPOTHESES } from "@/lib/riemann/research/hypotheses";
import { THEOREMS } from "@/lib/riemann/sources/theorems";
import { mayHaveVerifiedReport, mergeLineage, parseLineage, resourceAdmission, type LineageGraph, type ResourceAdmission } from "@/lib/riemann/ui/lineage";
import { errorText, parseEventPage, type RunEvent } from "@/lib/riemann/ui/view-model";
import type { RunsState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * THE EVIDENCE VIEW'S READS (GETs only). The ring is the union of the lineages the route gives for every registered
 * hypothesis and theorem record, plus each recorded computation run (a computation tests no hypothesis, so only its
 * own lineage reaches it): GET /api/riemann/lineage?subject=… for each, four at a time. A selected run's recorded
 * events (GET /runs/[id]/events) and its verified report (GET /runs/[id]/report, for resource admission) are read when
 * it is selected. Nothing here writes. A route this server does not have is said to be missing, never an empty graph.
 */

export type LineageState =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly graph: LineageGraph; readonly failures: readonly string[] }
  | { readonly phase: "unreadable"; readonly reason: string };

export type RunReadState<T> = { readonly phase: "loading" } | { readonly phase: "ready"; readonly value: T } | { readonly phase: "unreadable"; readonly reason: string };

/** Reads a response's JSON (each call site names its own route, so the UI-API wiring scanner can resolve it). */
async function readJson(pending: Promise<Response>): Promise<{ ok: boolean; status: number; body: unknown }> {
  const response = await pending;
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}
const missingRoute = (r: { status: number; body: unknown }) => r.status === 404 && !(r.body && typeof r.body === "object" && "error" in r.body);
const COMPUTATION_SUBJECTS = 12;

const USER_HYPOTHESIS_SUBJECTS = 8;

export function lineageSubjects(runs: RunsState): string[] {
  const computed = runs.phase === "ready" ? runs.runs.filter((run) => run.computation).slice(0, COMPUTATION_SUBJECTS).map((run) => run.runId) : [];
  // An operator's own U- hypotheses that recent runs tested: the route draws each as a user-defined hypothesis node.
  const user = runs.phase === "ready" ? [...new Set(runs.runs.map((run) => run.hypothesisId).filter((id): id is string => typeof id === "string" && id.startsWith("U-")))].slice(0, USER_HYPOTHESIS_SUBJECTS) : [];
  return [...HYPOTHESES.map((h) => h.hypothesisId), ...user, ...THEOREMS.map((t) => t.name), ...computed];
}

type SubjectRead = { readonly phase: "loading" } | { readonly phase: "ready"; readonly graph: LineageGraph } | { readonly phase: "failed"; readonly reason: string; readonly missing: boolean };

export function useRiemannLineage(runs: RunsState) {
  /* Each subject is read once; the registry's subjects at once, the computation runs as soon as the run list arrives. */
  const [reads, setReads] = useState<Readonly<Record<string, SubjectRead>>>({});
  const [events, setEvents] = useState<Readonly<Record<string, RunReadState<RunEvent[]>>>>({});
  const [reports, setReports] = useState<Readonly<Record<string, RunReadState<ResourceAdmission | null>>>>({});
  const asked = useRef(new Set<string>());
  const askedSubjects = useRef(new Set<string>());
  const subjects = lineageSubjects(runs);
  const subjectsKey = subjects.join("|");

  useEffect(() => {
    const pending = subjectsKey.split("|").filter((subject) => subject && !askedSubjects.current.has(subject));
    if (!pending.length) return;
    for (const subject of pending) askedSubjects.current.add(subject);
    setReads((current) => ({ ...current, ...Object.fromEntries(pending.map((subject) => [subject, { phase: "loading" } as SubjectRead])) }));
    let next = 0;
    const worker = async () => {
      while (next < pending.length) {
        const subject = pending[next++];
        let read: SubjectRead;
        try {
          const result = await readJson(fetch(`/api/riemann/lineage?subject=${encodeURIComponent(subject)}`, { cache: "no-store" }));
          const graph = result.ok ? parseLineage(result.body) : null;
          read = graph ? { phase: "ready", graph } : result.ok ? { phase: "failed", reason: `${subject}: not a lineage graph`, missing: false }
            : { phase: "failed", reason: `${subject}: ${errorText(result.body, result.status)}`, missing: missingRoute(result) };
          if (!result.ok && result.status === 404 && !missingRoute(result)) read = { phase: "failed", reason: "", missing: false };
        } catch (error) {
          askedSubjects.current.delete(subject);
          read = { phase: "failed", reason: `${subject}: ${error instanceof Error ? error.message : "network error"}`, missing: false };
        }
        setReads((current) => ({ ...current, [subject]: read }));
      }
    };
    void Promise.all([worker(), worker(), worker(), worker()]);
  }, [subjectsKey]);

  const values = subjects.map((subject) => reads[subject]).filter((read): read is SubjectRead => Boolean(read));
  const graphs = values.flatMap((read) => (read.phase === "ready" ? [read.graph] : []));
  const failures = values.flatMap((read) => (read.phase === "failed" && read.reason ? [read.reason] : []));
  const graphKey = graphs.length;
  const merged = useMemo(() => mergeLineage(graphs), [graphKey, reads]); // eslint-disable-line react-hooks/exhaustive-deps
  let state: LineageState;
  if (values.length < subjects.length || values.some((read) => read.phase === "loading")) state = graphs.length ? { phase: "ready", graph: merged, failures } : { phase: "loading" };
  else if (values.length && values.every((read) => read.phase === "failed" && read.missing)) state = { phase: "unreadable", reason: "The lineage route is not installed on this server (HTTP 404)." };
  else if (!graphs.length && failures.length) state = { phase: "unreadable", reason: failures[0] };
  else state = { phase: "ready", graph: merged, failures };

  /** Read a run's recorded events and its report once (both GETs), for the execution panel. */
  const loadRun = useCallback((runId: string) => {
    if (asked.current.has(runId)) return;
    asked.current.add(runId);
    setEvents((current) => ({ ...current, [runId]: { phase: "loading" } }));
    setReports((current) => ({ ...current, [runId]: { phase: "loading" } }));
    void (async () => {
      let recorded: RunEvent[] | null = null;
      try {
        const result = await readJson(fetch(`/api/riemann/runs/${runId}/events?after=0&limit=200`, { cache: "no-store" }));
        if (result.ok) recorded = parseEventPage(result.body).events;
        setEvents((current) => ({ ...current, [runId]: recorded ? { phase: "ready", value: recorded } : { phase: "unreadable", reason: errorText(result.body, result.status) } }));
      } catch (error) {
        asked.current.delete(runId);
        setEvents((current) => ({ ...current, [runId]: { phase: "unreadable", reason: error instanceof Error ? error.message : "network error" } }));
      }
      if (recorded && !mayHaveVerifiedReport(recorded)) {
        setReports((current) => ({ ...current, [runId]: { phase: "ready", value: null } }));
        return;
      }
      try {
        const result = await readJson(fetch(`/api/riemann/runs/${runId}/report`, { cache: "no-store" }));
        setReports((current) => ({ ...current, [runId]: result.ok ? { phase: "ready", value: resourceAdmission(result.body) } : { phase: "unreadable", reason: errorText(result.body, result.status) } }));
      } catch (error) {
        setReports((current) => ({ ...current, [runId]: { phase: "unreadable", reason: error instanceof Error ? error.message : "network error" } }));
      }
    })();
  }, []);

  return { state, events, reports, loadRun };
}

export type RiemannLineageState = ReturnType<typeof useRiemannLineage>;
