"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, parseEventPage, type RunEvent } from "@/lib/riemann/ui/view-model";
import { parseResults, type ResultEntry } from "@/lib/riemann/ui/results";
import { parsePreview, type PreviewView } from "@/lib/riemann/ui/preview";
import { parseExperimentRevisions, type ExperimentRevision } from "@/lib/riemann/ui/experiment-flow";
import { parseCustomRevisions, type CustomRevision } from "@/lib/riemann/ui/custom-flow";
import { parseProfileStatus, type ProfileStatusView } from "@/lib/riemann/ui/export-flow";
import { localChecksFromReport, type LocalLeanCheck } from "@/lib/riemann/research/proof/lean-results";

/**
 * THE WORKBENCH VIEWS' OWN READS (Data, Experiments, Compare, Exports), beside the Lab's one connection
 * (use-riemann-lab.ts). Every request here is a GET; nothing writes. A route this server does not have (404 with no
 * Riemann error body) is a precise "not installed" state, never empty data, and the views fall back to what the Lab
 * already holds.
 *
 *  - the results index (GET /api/riemann/results) — what every run found;
 *  - the registered experiment revisions (GET /api/riemann/experiments) — the frozen designs;
 *  - raw run reports (GET /api/riemann/runs/[id]/report), cached per run, for the per-lane instruments;
 *  - one artifact's bounded preview (GET /api/riemann/artifacts/[id]/preview), cached per artifact;
 *  - one run's events (GET /api/riemann/runs/[id]/events), for its execution timeline.
 */

export type Loaded<T> =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly value: T }
  | { readonly phase: "unreadable"; readonly reason: string; readonly missing: boolean };

const IDLE = { phase: "idle" } as const;

/* Each read names its route literally at its own fetch call (the UI-to-route wiring scanner resolves them statically). */
const NO_STORE = { cache: "no-store" } as const;
const readResultsRoute = () => fetch("/api/riemann/results?limit=50", NO_STORE);
const readExperimentsRoute = () => fetch("/api/riemann/experiments?limit=50", NO_STORE);
const readCustomRevisionsRoute = () => fetch("/api/riemann/experiments?limit=100", NO_STORE);
const readEventsRoute = (runId: string) => fetch(`/api/riemann/runs/${runId}/events?limit=200`, NO_STORE);
const readReportRoute = (runId: string) => fetch(`/api/riemann/runs/${runId}/report`, NO_STORE);
const readPreviewRoute = (artifactId: string) => fetch(`/api/riemann/artifacts/${artifactId}/preview`, NO_STORE);
const readProfilesRoute = (artifactId: string) => fetch(`/api/riemann/profiles?artifactId=${artifactId}`, NO_STORE);

async function getJson(request: () => Promise<Response>, what: string): Promise<{ ok: true; body: unknown } | { ok: false; reason: string; missing: boolean }> {
  try {
    const response = await request();
    let body: unknown = null;
    try { body = await response.json(); } catch { body = null; }
    if (response.ok) return { ok: true, body };
    const missing = response.status === 404 && !(body && typeof body === "object" && "error" in body);
    return { ok: false, reason: missing ? `The ${what} route is not installed on this server (HTTP 404).` : errorText(body, response.status), missing };
  } catch (error) {
    return { ok: false, reason: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).`, missing: false };
  }
}

/** One GET-backed value, read when `id` is set (null: not wanted) and again when `refresh` changes. */
function useGet<T>(id: string | null, request: (id: string) => Promise<Response>, what: string, parse: (body: unknown) => T | null, refresh: unknown = null): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>(IDLE);
  useEffect(() => {
    if (id === null) { setState(IDLE); return; }
    let live = true;
    setState((current) => (current.phase === "ready" ? current : { phase: "loading" }));
    void getJson(() => request(id), what).then((result) => {
      if (!live) return;
      if (!result.ok) { setState({ phase: "unreadable", reason: result.reason, missing: result.missing }); return; }
      const value = parse(result.body);
      setState(value === null ? { phase: "unreadable", reason: `The ${what} route answered with something this page cannot read.`, missing: false } : { phase: "ready", value });
    });
    return () => { live = false; };
    // request, parse and what are module-level constants at every call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, refresh]);
  return state;
}

const readResults = (body: unknown) => parseResults(body).items;
const readRevisions = (body: unknown) => parseExperimentRevisions(body);
const readEvents = (body: unknown) => parseEventPage(body).events;

const readProfiles = (body: unknown) => parseProfileStatus(body);

/** The export profile's state for one source (GET /api/riemann/profiles?artifactId=): eligibility, admission, source. */
export function useProfileStatus(artifactId: string | null, refresh: unknown = null): Loaded<ProfileStatusView> {
  return useGet(artifactId, readProfilesRoute, "export profiles", readProfiles, refresh);
}

/** What every run found (newest first), read when `enabled`; read again when `refresh` changes (a run finished). */
export function useResultsIndex(enabled: boolean, refresh: unknown = null): Loaded<ResultEntry[]> {
  return useGet(enabled ? "index" : null, readResultsRoute, "results", readResults, refresh);
}

export function useExperimentRevisions(enabled: boolean, refresh: unknown = null): Loaded<ExperimentRevision[]> {
  return useGet(enabled ? "list" : null, readExperimentsRoute, "experiment list", readRevisions, refresh);
}

/** The custom research revisions (an operator's own U- hypotheses) among the experiment revisions, newest first. */
export function useCustomRevisions(enabled: boolean, refresh: unknown = null): Loaded<CustomRevision[]> {
  return useGet(enabled ? "custom" : null, readCustomRevisionsRoute, "experiment list", parseCustomRevisions, refresh);
}

export function useRunEvents(runId: string | null): Loaded<RunEvent[]> {
  return useGet(runId, readEventsRoute, "run events", readEvents);
}

/**
 * GETs cached per id for this view's life: each id in `want` is read once (at most `concurrency` at a time) and the map
 * holds its state. Used for raw run reports (kept as sent, so the instruments read their own fields) and artifact
 * previews.
 */
function useCachedGets<T>(want: readonly string[], request: (id: string) => Promise<Response>, what: string, parse: (body: unknown) => T | null, concurrency: number): ReadonlyMap<string, Loaded<T>> {
  const cache = useRef(new Map<string, Loaded<T>>());
  const [, setVersion] = useState(0);
  const key = want.join(",");
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const queue = (key ? key.split(",") : []).filter((id) => !cache.current.has(id));
    for (const id of queue) cache.current.set(id, { phase: "loading" });
    const next = async (): Promise<void> => {
      const id = queue.shift();
      if (id === undefined) return;
      const result = await getJson(() => request(id), what);
      const value = result.ok ? parse(result.body) : null;
      cache.current.set(id, result.ok
        ? value === null ? { phase: "unreadable", reason: `The ${what} route answered with something this page cannot read.`, missing: false } : { phase: "ready", value }
        : { phase: "unreadable", reason: result.reason, missing: result.missing });
      bump(); // a finished read always re-renders, even one started for an earlier `want`
      return next();
    };
    for (let i = 0; i < Math.max(1, concurrency); i += 1) void next();
    // request, what and parse are module-level constants at every call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bump]);
  return cache.current;
}

const asIs = (body: unknown) => body;

/** Raw run reports for the named runs (GET /api/riemann/runs/[id]/report), read once each. */
export function useRawReports(want: readonly string[]): ReadonlyMap<string, Loaded<unknown>> {
  return useCachedGets(want, readReportRoute, "run report", asIs, 2);
}

/** Bounded previews for the named artifacts (GET /api/riemann/artifacts/[id]/preview), three at a time. */
export function usePreviews(want: readonly string[]): ReadonlyMap<string, Loaded<PreviewView>> {
  return useCachedGets(want, readPreviewRoute, "artifact preview", parsePreview, 3);
}

/** This installation's lean-export-check runs (the 100 newest), from the results index filtered by lane. */
const readLeanRunsRoute = () => fetch("/api/riemann/results?lane=lean-export-check&limit=100", NO_STORE);

export interface LocalLeanChecks {
  /** "ready" once the run list and every completed run's report have been read (a report that failed is said so). */
  readonly phase: "idle" | "loading" | "ready" | "unreadable";
  readonly reason: string | null;
  /** This installation's lean-export-check runs, newest first, whatever their state. */
  readonly runs: readonly ResultEntry[];
  /** Every check its VERIFIED reports record; the only source of a "done here" state. */
  readonly checks: readonly LocalLeanCheck[];
  /** Completed runs whose report could not be read or verified here: they count for nothing. */
  readonly unreadable: readonly string[];
}

/**
 * What THIS installation's Lean export checks found: GET /api/riemann/results?lane=lean-export-check, then each
 * completed run's verified report (GET /api/riemann/runs/[id]/report). Read again when `refresh` changes (a run
 * ended). Nothing from the development record enters here.
 */
export function useLocalLeanChecks(enabled: boolean, refresh: unknown = null): LocalLeanChecks {
  const runs = useGet(enabled ? "lean-export-check" : null, readLeanRunsRoute, "results", readResults, refresh);
  const completed = runs.phase === "ready" ? runs.value.filter((r) => r.executionState === "completed" && r.reportVerified === true).map((r) => r.runId) : [];
  const reports = useRawReports(completed);
  if (runs.phase === "idle") return { phase: "idle", reason: null, runs: [], checks: [], unreadable: [] };
  if (runs.phase === "loading") return { phase: "loading", reason: null, runs: [], checks: [], unreadable: [] };
  if (runs.phase === "unreadable") return { phase: "unreadable", reason: runs.reason, runs: [], checks: [], unreadable: [] };
  const checks: LocalLeanCheck[] = [];
  const unreadable: string[] = [];
  let pending = false;
  for (const runId of completed) {
    const report = reports.get(runId);
    if (!report || report.phase === "loading" || report.phase === "idle") { pending = true; continue; }
    const rows = report.phase === "ready" ? localChecksFromReport(runId, report.value) : [];
    if (rows.length) checks.push(...rows); else unreadable.push(runId);
  }
  return { phase: pending ? "loading" : "ready", reason: null, runs: runs.value, checks, unreadable };
}

/** The newest completed compression runs (H-CMP-*) of the index: whose reports may hold a measured size for a file. */
export function compressionRunsOf(results: Loaded<ResultEntry[]>, limit = 3): ResultEntry[] {
  if (results.phase !== "ready") return [];
  return results.value.filter((item) => item.kind === "experiment" && item.executionState === "completed" && item.reportVerified !== false && /^H-CMP-/.test(item.lane)).slice(0, limit);
}
