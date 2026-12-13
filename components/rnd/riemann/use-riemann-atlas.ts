"use client";

import { useEffect, useRef, useState } from "react";
import { NO_COMPUTED_LAYERS, type ComputedLayers } from "@/lib/riemann/ui/atlas";
import {
  arithCounts, hardyShortfall, parseDomainLayer, parseHardyLayer, parsePrimeLayer, parseZeroLayer, zeroList,
  type ArithCounts, type DomainLayer, type HardyLayer, type HardyShortfall, type PrimeLayer, type ZeroList,
} from "@/lib/riemann/ui/atlas-layers";
import { errorText, type RunRecord } from "@/lib/riemann/ui/view-model";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * THE ATLAS'S LAYERS (GETs only). /atlas/computed names the latest verified run of each instrument layer; this reads
 * those layers (GET /api/riemann/atlas/layers/[runId], immutable once completed) and, for the domain colouring and
 * Hardy's Z(t), up to three earlier completed runs of the same kind from the run list, so a zoomed grid computed for
 * the first zeros and the full-strip grid both stay drawable (the finer one is drawn over the coarser). It also reads
 * the full zero list of the latest zero computation (its layer), the Hardy scan's own report (its shortfall against
 * N(T)) and the latest completed H-ARITH-1 run's report (its checked counts). Nothing here writes or starts work; a
 * layer that cannot be read is an unreadable state with the route's words, never an empty plot.
 */

export type Load<T> =
  | { readonly phase: "absent" }
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly value: T }
  | { readonly phase: "unreadable"; readonly reason: string };

const ABSENT = { phase: "absent" } as const;
const LOADING = { phase: "loading" } as const;
const EXTRA_LAYERS = 3;

/** Reads a response's JSON (each call site names its own route, so the UI-API wiring scanner can resolve it). */
async function readJson(pending: Promise<Response>): Promise<{ ok: boolean; status: number; body: unknown }> {
  const response = await pending;
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  return { ok: response.ok, status: response.status, body };
}

function why(result: { status: number; body: unknown }, what: string): string {
  const missing = result.status === 404 && !(result.body && typeof result.body === "object" && "error" in result.body);
  return missing ? `The ${what} route is not installed on this server (HTTP 404).` : errorText(result.body, result.status);
}

/** Completed runs of one computation kind, newest first, as the run list holds them. */
function completedOf(runs: readonly RunRecord[], kind: string): string[] {
  return runs.filter((run) => run.computation === kind && run.state === "completed").map((run) => run.runId);
}

export interface AtlasData {
  readonly layers: ComputedLayers;
  /** Every domain layer read, coarse to fine (the latest verified one included). */
  readonly domains: readonly DomainLayer[];
  readonly domain: Load<DomainLayer>;
  readonly hardies: readonly HardyLayer[];
  readonly hardy: Load<HardyLayer>;
  readonly shortfall: Load<HardyShortfall | null>;
  readonly primes: Load<PrimeLayer>;
  /** The full zero list of the latest zero computation; `partial` while only the summary's first 100 are held. */
  readonly zeros: Load<ZeroList & { readonly partial: boolean }>;
  readonly arith: Load<{ readonly runId: string; readonly counts: ArithCounts | null }>;
}

export function useRiemannAtlas(lab: RiemannLabState): AtlasData {
  const computed = lab.computed;
  const layers = computed.phase === "ready" ? computed.layers ?? NO_COMPUTED_LAYERS : NO_COMPUTED_LAYERS;
  const summaryZeros = computed.phase === "ready" ? computed.zeros : null;
  const runs = lab.runs.phase === "ready" ? lab.runs.runs : [];
  const [cache, setCache] = useState<Readonly<Record<string, Load<unknown>>>>({});
  const asked = useRef(new Set<string>());

  const domainIds = [...new Set([layers.domain?.runId, ...completedOf(runs, "zeta-domain")].filter((id): id is string => Boolean(id)))].slice(0, 1 + EXTRA_LAYERS);
  const hardyIds = [...new Set([layers.hardyZ?.runId, ...completedOf(runs, "hardy-z")].filter((id): id is string => Boolean(id)))].slice(0, 1 + EXTRA_LAYERS);
  const primeId = layers.primeCounting?.runId ?? null;
  const zerosId = summaryZeros?.runId ?? null;
  const hardyReportId = layers.hardyZ?.runId ?? null;
  const arithRun = runs.find((run) => run.hypothesisId === "H-ARITH-1" && run.state === "completed")?.runId ?? null;

  /* One key per read: the layer of a run, or the report of a run. */
  const wanted = [
    ...domainIds.map((id) => `layer:zeta-domain:${id}`), ...hardyIds.map((id) => `layer:hardy-z:${id}`),
    ...(primeId ? [`layer:prime-counting:${primeId}`] : []), ...(zerosId ? [`layer:zeta-zeros:${zerosId}`] : []),
    ...(hardyReportId ? [`report:hardy:${hardyReportId}`] : []), ...(arithRun ? [`report:arith:${arithRun}`] : []),
  ];
  const wantedKey = wanted.join("|");

  useEffect(() => {
    const keys = wantedKey ? wantedKey.split("|") : [];
    for (const key of keys) {
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      setCache((current) => ({ ...current, [key]: LOADING }));
      const [what, kind, runId] = key.split(":");
      void (async () => {
        let next: Load<unknown>;
        try {
          const result = await readJson(what === "layer" ? fetch(`/api/riemann/atlas/layers/${runId}`, { cache: "no-store" }) : fetch(`/api/riemann/runs/${runId}/report`, { cache: "no-store" }));
          if (!result.ok) next = { phase: "unreadable", reason: why(result, what === "layer" ? "atlas layer" : "report") };
          else if (what === "report") next = { phase: "ready", value: kind === "hardy" ? hardyShortfall(result.body) : arithCounts(result.body) };
          else {
            const parsed = kind === "zeta-domain" ? parseDomainLayer(result.body) : kind === "hardy-z" ? parseHardyLayer(result.body)
              : kind === "prime-counting" ? parsePrimeLayer(result.body) : parseZeroLayer(result.body);
            next = parsed ? { phase: "ready", value: parsed } : { phase: "unreadable", reason: `The ${kind} layer answered with something other than its documented shape.` };
          }
        } catch (error) {
          next = { phase: "unreadable", reason: `The Studio server could not be reached (${error instanceof Error ? error.message : "network error"}).` };
          asked.current.delete(key);
        }
        setCache((current) => ({ ...current, [key]: next }));
      })();
    }
  }, [wantedKey]);

  const get = <T,>(key: string | null): Load<T> => (key ? (cache[key] as Load<T> | undefined) ?? LOADING : ABSENT);
  const readyOf = <T,>(keys: readonly string[]): T[] => keys.flatMap((key) => { const v = cache[key]; return v?.phase === "ready" ? [v.value as T] : []; });

  const domains = readyOf<DomainLayer>(domainIds.map((id) => `layer:zeta-domain:${id}`))
    .sort((a, b) => (b.t[1] - b.t[0]) / b.height - (a.t[1] - a.t[0]) / a.height);
  const hardies = readyOf<HardyLayer>(hardyIds.map((id) => `layer:hardy-z:${id}`))
    .sort((a, b) => (b.t[b.t.length - 1] - b.t[0]) / b.t.length - (a.t[a.t.length - 1] - a.t[0]) / a.t.length);

  /* The zero list: the full layer when read, else the summary's first 100 (said to be partial), else absent. */
  const fullZeros = get<ZeroList>(zerosId ? `layer:zeta-zeros:${zerosId}` : null);
  let zeros: AtlasData["zeros"];
  if (!summaryZeros) zeros = computed.phase === "ready" ? ABSENT : computed.phase === "unreadable" ? { phase: "unreadable", reason: computed.reason } : LOADING;
  else if (fullZeros.phase === "ready") zeros = { phase: "ready", value: { ...fullZeros.value, partial: false } };
  else {
    const summary = zeroList(summaryZeros.runId, summaryZeros.items.map((z) => ({ index: z.index, t: z.t, uncertainty: z.uncertainty })), summaryZeros.countChecks);
    zeros = summary && summary.zeros.length ? { phase: "ready", value: { ...summary, partial: summaryZeros.count > summary.zeros.length } } : fullZeros as AtlasData["zeros"];
  }

  const arithLoad = get<ArithCounts | null>(arithRun ? `report:arith:${arithRun}` : null);
  return {
    layers,
    domains,
    domain: get<DomainLayer>(layers.domain ? `layer:zeta-domain:${layers.domain.runId}` : null),
    hardies,
    hardy: get<HardyLayer>(layers.hardyZ ? `layer:hardy-z:${layers.hardyZ.runId}` : null),
    shortfall: get<HardyShortfall | null>(hardyReportId ? `report:hardy:${hardyReportId}` : null),
    primes: get<PrimeLayer>(primeId ? `layer:prime-counting:${primeId}` : null),
    zeros,
    arith: arithLoad.phase === "ready" && arithRun ? { phase: "ready", value: { runId: arithRun, counts: arithLoad.value } } : arithLoad.phase === "ready" ? ABSENT : arithLoad as AtlasData["arith"],
  };
}
