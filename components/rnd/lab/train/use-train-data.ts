"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TrainingLiveView } from "@/lib/training/training-live-server";
import type { TrainingSetSummary, TrainingSetView } from "@/lib/training/training-contract";
import type { TrainingRecipe } from "@/lib/training/training-recipes";
import type { TrainingSetAuditEnvelope } from "@/lib/training/training-set-audit";
import type { TrainingRunRow } from "@/lib/training/training-run-store";

/**
 * THE TRAIN TAB'S READS (Training Studio §11, issue #181). Every one is a GET;
 * the writes are the buttons' own, in the stops that own them.
 *
 * The live read is polled every 2 s while the page is visible and every 15 s
 * while it is hidden (Page Visibility), with its ETag (a 304 changes nothing)
 * and its byte cursors: each answer carries only what was appended since the
 * last, and this hook appends it. A settled run is read once, whole
 * (`full=1`, for Replay).
 */

export interface Character {
  readonly id: string;
  readonly name: string;
  readonly castForm?: { readonly embodiment: string; readonly form: string; readonly pronoun: string } | null;
  readonly views?: Readonly<Record<string, { readonly filename: string; readonly subfolder?: string; readonly type?: string } | null | undefined>>;
  /** The Look Plans, with each one's adopted (or uploaded) picture when it has one. */
  readonly looks?: readonly { readonly id: string; readonly name: string; readonly image: { readonly filename: string; readonly subfolder?: string; readonly type?: string } | null }[];
}

export interface TrainingOffers {
  readonly recipes: readonly TrainingRecipe[];
  readonly backends: readonly { readonly id: string; readonly label: string; readonly licence?: string; readonly status: string; readonly notBuiltReason: string | null }[];
  readonly host: string;
  readonly hostRefusal: string | null;
  readonly active: string | null;
}

export interface TrainingRunSummary {
  readonly run: TrainingRunRow;
  readonly status: string;
  readonly attempts: readonly { readonly jobId: string; readonly launchId: string | null; readonly outcome: string | null; readonly mode: string; readonly status: string; readonly stopRequested: boolean; readonly lastError: string | null; readonly createdAt: string; readonly startedAt: string | null; readonly finishedAt: string | null }[];
  readonly active: { readonly jobId: string; readonly status: string; readonly phase: string | null; readonly label: string; readonly stopMode: string | null } | null;
}

export interface AdapterView {
  readonly sha256: string;
  readonly subject: string;
  readonly trigger: string;
  readonly state: string;
  readonly stateReason: string | null;
  readonly byteLength: number;
  readonly importedAt: string;
  readonly provenance: { readonly trainingRunId: string | null; readonly checkpointStep: number | null; readonly datasetSha256: string | null };
  readonly keyMap?: { readonly bases: readonly { readonly baseSha256?: string; readonly loadedKeys?: number; readonly notLoaded?: number; readonly loraKeys?: number }[] };
}

/** A route's answer, or its refusal in the route's own words (every refusal the server gives, when it gives several). */
export async function answer<T>(pending: Promise<Response>): Promise<T> {
  const response = await pending;
  const body = await response.json().catch(() => ({})) as T & { error?: string; refusals?: { message: string }[] };
  if (!response.ok) throw new Error(body.error ?? `the route answered ${response.status}`);
  return body;
}

export const NO_STORE: RequestInit = { cache: "no-store" };
export const JSON_HEADERS = { "content-type": "application/json" };

export function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** The library's characters (the subjects a set can teach). */
export function useCharacters(): { readonly characters: readonly Character[] | null; readonly error: string | null; readonly reload: () => void } {
  const [characters, setCharacters] = useState<readonly Character[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /* Bumped after a character's own record changes here (its cast form, recorded from the Plan's Who card). */
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    answer<{ characters: Character[] }>(fetch("/api/characters", NO_STORE))
      .then((body) => { if (live) setCharacters(body.characters); })
      .catch((cause) => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [version]);
  return { characters, error, reload: () => setVersion((current) => current + 1) };
}

/** Every Training Set and Training Run, and the recipes on offer: the home's and the stops' shared read. */
export function useTrainingIndex(): {
  readonly sets: readonly TrainingSetSummary[] | null;
  readonly runs: readonly TrainingRunSummary[] | null;
  readonly offers: TrainingOffers | null;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
} {
  const [sets, setSets] = useState<readonly TrainingSetSummary[] | null>(null);
  const [runs, setRuns] = useState<readonly TrainingRunSummary[] | null>(null);
  const [offers, setOffers] = useState<TrainingOffers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [setBody, runBody] = await Promise.all([
        answer<{ sets: TrainingSetSummary[] }>(fetch("/api/training/sets", NO_STORE)),
        answer<{ runs: TrainingRunSummary[]; offers: TrainingOffers }>(fetch("/api/training/runs", NO_STORE)),
      ]);
      setSets(setBody.sets);
      setRuns(runBody.runs);
      setOffers(runBody.offers);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { sets, runs, offers, error, reload };
}

/** One set, with its items, lint and Brief. */
export function useTrainingSet(setId: string | null): { readonly set: TrainingSetView | null; readonly error: string | null; readonly reload: () => Promise<void>; readonly replace: (set: TrainingSetView) => void } {
  const [set, setSet] = useState<TrainingSetView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!setId) {
      setSet(null);
      return;
    }
    try {
      const body = await answer<{ set: TrainingSetView }>(fetch(`/api/training/sets/${setId}`, NO_STORE));
      setSet(body.set);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [setId]);
  useEffect(() => { void reload(); }, [reload]);
  return { set, error, reload, replace: setSet };
}

/** Read the latest immutable set inspection. Only the Set button creates an audit. */
export function useTrainingSetAudit(setId: string | null, enabled = true): TrainingSetAuditEnvelope & {
  readonly loading: boolean;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
  readonly replace: (value: TrainingSetAuditEnvelope) => boolean;
} {
  const [state, setState] = useState<{ setId: string; value: TrainingSetAuditEnvelope } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const serial = useRef(0);
  const activeSetId = useRef(setId);
  activeSetId.current = setId;
  const replace = useCallback((value: TrainingSetAuditEnvelope) => {
    if (!setId || activeSetId.current !== setId || (value.audit && value.audit.setId !== setId)) return false;
    serial.current += 1;
    setState({ setId, value });
    setError(null);
    setLoading(false);
    return true;
  }, [setId]);
  const reload = useCallback(async () => {
    if (!setId || !enabled) return;
    const request = ++serial.current;
    setLoading(true);
    setError(null);
    try {
      const value = await answer<TrainingSetAuditEnvelope>(fetch(`/api/training/sets/${setId}/audit`, NO_STORE));
      if (request !== serial.current || activeSetId.current !== setId) return;
      if (value.audit && value.audit.setId !== setId) throw new Error("The inspection belongs to another set.");
      setState({ setId, value });
    } catch (cause) {
      if (request === serial.current && activeSetId.current === setId) setError(errorText(cause));
    } finally {
      if (request === serial.current && activeSetId.current === setId) setLoading(false);
    }
  }, [setId, enabled]);
  useEffect(() => {
    if (!enabled || !setId) { setLoading(false); return; }
    void reload();
    return () => { serial.current += 1; };
  }, [reload, enabled, setId]);
  const value = state?.setId === setId ? state.value : { audit: null, auditSha256: null };
  return { ...value, loading, error, reload, replace };
}

type LiveCursors = TrainingLiveView["cursors"];

function merge(previous: TrainingLiveView | null, next: TrainingLiveView, reset: boolean): TrainingLiveView {
  if (!previous || reset) return next;
  const logLines = [...previous.log.lines, ...next.log.lines].slice(-400);
  return {
    ...next,
    series: [...previous.series, ...next.series],
    events: [...previous.events, ...next.events],
    samples: [...previous.samples, ...next.samples],
    memory: [...previous.memory, ...next.memory],
    nvsmi: [...previous.nvsmi, ...next.nvsmi],
    log: { ...next.log, lines: logLines },
  };
}

/**
 * One run as it happens. `live` polls (2 s visible, 15 s hidden); otherwise
 * one whole read. `nowMs` is the clock the page last heard from the server's
 * answer, so every "ago" and every estimate reads one clock.
 */
export function useTrainingLive(runId: string | null, live: boolean): { readonly view: TrainingLiveView | null; readonly error: string | null; readonly refresh: () => void } {
  const [view, setView] = useState<TrainingLiveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const state = useRef<{ runId: string | null; etag: string | null; cursors: LiveCursors | null; view: TrainingLiveView | null }>({ runId: null, etag: null, cursors: null, view: null });
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  useEffect(() => {
    if (!runId) {
      state.current = { runId: null, etag: null, cursors: null, view: null };
      setView(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (state.current.runId !== runId) state.current = { runId, etag: null, cursors: null, view: null };
    const poll = async () => {
      const current = state.current;
      const params = new URLSearchParams();
      if (!live) params.set("full", "1");
      else if (current.cursors) for (const [key, value] of Object.entries(current.cursors)) params.set(key, String(value));
      try {
        const response = await fetch(`/api/training/runs/${runId}/live${params.size ? `?${params.toString()}` : ""}`, {
          cache: "no-store",
          headers: live && current.etag ? { "if-none-match": current.etag } : {},
        });
        if (cancelled) return;
        if (response.status !== 304) {
          const body = await response.json().catch(() => ({})) as TrainingLiveView & { error?: string };
          if (!response.ok) throw new Error(body.error ?? `the live read answered ${response.status}`);
          const merged = merge(current.view, body, !live || !current.cursors);
          state.current = { runId, etag: body.etag, cursors: body.cursors, view: merged };
          setView(merged);
          setError(null);
        }
      } catch (cause) {
        if (!cancelled) setError(errorText(cause));
      }
      if (cancelled || !live) return;
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      timer = setTimeout(() => { void poll(); }, hidden ? 15_000 : 2_000);
    };
    void poll();
    const wake = () => {
      if (!live || document.visibilityState !== "visible") return;
      if (timer) clearTimeout(timer);
      void poll();
    };
    if (live && typeof document !== "undefined") document.addEventListener("visibilitychange", wake);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (live && typeof document !== "undefined") document.removeEventListener("visibilitychange", wake);
    };
  }, [runId, live, tick]);
  return { view, error, refresh };
}

/** The adapter registry's candidates and available adapters trained by these runs. */
export function useRunAdapters(runIds: readonly string[], refreshKey = ""): { readonly adapters: readonly AdapterView[] | null; readonly error: string | null; readonly reload: () => Promise<void> } {
  const key = runIds.join(",");
  // The existing summary/explicit Refresh owns freshness; this hook adds no timer.
  const scope = useRef({ key, refreshKey });
  if (scope.current.key !== key || scope.current.refreshKey !== refreshKey) scope.current = { key, refreshKey };
  const currentScope = scope.current;
  const serial = useRef(0);
  const [result, setResult] = useState<{ scope: typeof currentScope; adapters: readonly AdapterView[] | null; error: string | null } | null>(null);
  const reload = useCallback(async () => {
    if (scope.current !== currentScope) return;
    const request = ++serial.current;
    const current = () => scope.current === currentScope && serial.current === request;
    setResult({ scope: currentScope, adapters: null, error: null });
    try {
      const body = await answer<{ adapters: AdapterView[] }>(fetch("/api/adapters", NO_STORE));
      const ids = new Set(key.split(",").filter(Boolean));
      if (current()) setResult({ scope: currentScope, adapters: body.adapters.filter((adapter) => adapter.provenance?.trainingRunId && ids.has(adapter.provenance.trainingRunId)), error: null });
    } catch (cause) {
      if (current()) setResult({ scope: currentScope, adapters: null, error: errorText(cause) });
    }
  }, [key, currentScope]);
  useEffect(() => {
    void reload();
    return () => { if (scope.current === currentScope) serial.current++; };
  }, [reload, currentScope]);
  const shown = result?.scope === currentScope ? result : null;
  return { adapters: shown?.adapters ?? null, error: shown?.error ?? null, reload };
}

/** A base64url of a JSON value, for a GET query (the compile's and the columns' own encoding). */
export function base64url(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
