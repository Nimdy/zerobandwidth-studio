/**
 * The Riemann Lab's mathematical atlas: the computed layer's parsing and summaries, and the computation requests the
 * atlas sends, beside the published reference tables (lib/riemann/sources/reference-data.ts). Reference values carry
 * provenance, not local proof evidence; the page says so beside every chart.
 */

import { ZETA_ZERO_ORDINATES } from "@/lib/riemann/sources/reference-data";
import type { DomainLimits, HardyLimits, PrimeCountingLimits } from "@/lib/riemann/ui/view-model";

/** Exact decimal with thousands separators. */
export function groupDigits(count: string): string {
  return count.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// ── The computed layer (GET /api/riemann/atlas/computed) ─────────────────────────────────────────────────────────

export interface ComputedZero {
  readonly index: number;
  /** As recorded (kept as text for display); `value` is for plotting only. */
  readonly t: string;
  readonly value: number;
  readonly uncertainty: string | null;
  readonly uncertaintyValue: number | null;
}

export interface CountCheck { readonly T: string; readonly formulaN: string; readonly foundN: string; readonly ok: boolean }

export interface ComputedZeros {
  readonly runId: string;
  readonly completedAt: string | null;
  readonly count: number;
  readonly maxT: string | null;
  readonly method: string | null;
  readonly maxUncertainty: string | null;
  readonly countChecks: readonly CountCheck[];
  readonly items: readonly ComputedZero[];
  readonly artifactId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const numberText = (value: unknown): string | null => (typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value.trim()) ? value.trim() : null);

/** One instrument layer's summary from /atlas/computed: the latest completed, verified run of its kind. */
export interface ComputedLayerSummary {
  readonly runId: string;
  readonly completedAt: string | null;
  /** GET /api/riemann/atlas/layers/[runId]. */
  readonly layerUrl: string;
  /** The window the run was computed over (zeta-domain: sigma and t; hardy-z: t), when the route states it. */
  readonly sigma: readonly [number, number] | null;
  readonly t: readonly [number, number] | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly samples: number | null;
  readonly zeroCount: number | null;
  readonly xMax: number | null;
  readonly maxError: number | null;
}

export interface ComputedLayers {
  readonly domain: ComputedLayerSummary | null;
  readonly hardyZ: ComputedLayerSummary | null;
  readonly primeCounting: ComputedLayerSummary | null;
}

export const NO_COMPUTED_LAYERS: ComputedLayers = Object.freeze({ domain: null, hardyZ: null, primeCounting: null });

function layerSummary(value: unknown): ComputedLayerSummary | null {
  const r = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!r || typeof r.runId !== "string" || !UUID.test(r.runId)) return null;
  const pair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? [v[0] as number, v[1] as number] : null);
  const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
  const layerUrl = typeof r.layerUrl === "string" && r.layerUrl === `/api/riemann/atlas/layers/${r.runId}` ? r.layerUrl : `/api/riemann/atlas/layers/${r.runId}`;
  return {
    runId: r.runId, completedAt: typeof r.completedAt === "string" ? r.completedAt : null, layerUrl,
    sigma: pair(r.sigma), t: pair(r.t), width: n(r.width), height: n(r.height), samples: n(r.samples), zeroCount: n(r.zeroCount), xMax: n(r.xMax), maxError: n(r.maxError),
  };
}

/** The instrument layers of /atlas/computed (`domain`, `hardyZ`, `primeCounting`), each null when not computed yet. */
export function parseComputedLayers(body: unknown): ComputedLayers {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return { domain: layerSummary(record.domain), hardyZ: layerSummary(record.hardyZ), primeCounting: layerSummary(record.primeCounting) };
}

/**
 * Reads the computed layer: `{ zeros: null | {...}, primeCounts: null }`. Returns `{ zeros: null }` for an honest
 * "nothing computed yet", and null when the body is not that shape (the caller says the route answered unreadably).
 * The instrument layers (domain, Hardy Z, prime counting) are read by parseComputedLayers from the same body.
 */
export function parseComputedAtlas(body: unknown): { readonly zeros: ComputedZeros | null } | null {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!record || !("zeros" in record)) return null;
  if (record.zeros === null) return { zeros: null };
  const z = record.zeros && typeof record.zeros === "object" ? (record.zeros as Record<string, unknown>) : null;
  if (!z || typeof z.runId !== "string" || !UUID.test(z.runId)) return null;
  const items: ComputedZero[] = (Array.isArray(z.items) ? z.items : []).flatMap((entry) => {
    const item = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const t = numberText(item?.t);
    if (!item || !Number.isSafeInteger(item.index) || (item.index as number) < 1 || t === null) return [];
    const uncertainty = numberText(item.uncertainty);
    return [{ index: item.index as number, t, value: Number(t), uncertainty, uncertaintyValue: uncertainty === null ? null : Number(uncertainty) }];
  }).sort((a, b) => a.index - b.index);
  const countChecks: CountCheck[] = (Array.isArray(z.countChecks) ? z.countChecks : []).flatMap((entry) => {
    const check = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const T = numberText(check?.T);
    const formulaN = numberText(check?.formulaN);
    const foundN = numberText(check?.foundN);
    return check && T !== null && formulaN !== null && foundN !== null && typeof check.ok === "boolean" ? [{ T, formulaN, foundN, ok: check.ok }] : [];
  });
  return {
    zeros: {
      runId: z.runId,
      completedAt: typeof z.completedAt === "string" ? z.completedAt : null,
      count: Number.isSafeInteger(z.count) ? (z.count as number) : items.length,
      maxT: numberText(z.maxT),
      method: typeof z.method === "string" && z.method.trim() ? z.method : null,
      maxUncertainty: numberText(z.maxUncertainty),
      countChecks,
      items,
      artifactId: typeof z.artifactId === "string" && UUID.test(z.artifactId) ? z.artifactId : null,
    },
  };
}

/** The published table is truncated to 12 decimal places, so it is itself uncertain by up to 10⁻¹². */
export const PUBLISHED_TRUNCATION = 1e-12;

export interface ZeroAgreement {
  readonly index: number;
  readonly published: string;
  readonly computed: string;
  /** |computed − published|, in the notation the comparison was made in. */
  readonly difference: string;
  readonly uncertainty: string | null;
  /** true: within the computed value's own uncertainty plus the table's truncation; null: no uncertainty recorded. */
  readonly agrees: boolean | null;
}

/** Each published reference zero beside the zero computed here with the same index (the first ten at most). */
export function zeroAgreement(zeros: ComputedZeros): ZeroAgreement[] {
  return ZETA_ZERO_ORDINATES.values.flatMap((row) => {
    const computed = zeros.items.find((item) => item.index === row.index);
    if (!computed) return [];
    const difference = Math.abs(computed.value - Number(row.ordinate));
    return [{
      index: row.index,
      published: row.ordinate,
      computed: computed.t,
      difference: difference.toExponential(2),
      uncertainty: computed.uncertainty,
      agrees: computed.uncertaintyValue === null ? null : difference <= computed.uncertaintyValue + PUBLISHED_TRUNCATION,
    }];
  });
}

/**
 * The inspector's "Checked here" for one published zero when this host computed a zero with the same index: whether
 * they agree, with the difference and the tolerance it was judged against, and the run. Null when nothing computed
 * here shares the index, so the published table's own localCheck stands. Neither value is a proof of RH.
 */
export function zeroLocalCheck(zeros: ComputedZeros | null, index: number): string | null {
  const published = ZETA_ZERO_ORDINATES.values.find((row) => row.index === index);
  const computed = zeros?.items.find((item) => item.index === index);
  if (!zeros || !published || !computed) return null;
  const difference = Math.abs(computed.value - Number(published.ordinate));
  const delta = `|Δ| = ${difference.toExponential(2)}`;
  const run = `run ${shortRunId(zeros.runId)}`;
  const u = computed.uncertaintyValue;
  const verdict = u === null
    ? `Computed here: ${delta} from the published value; the run recorded no uncertainty, so agreement is not judged (${run}).`
    : difference <= u
      ? `Computed here: agrees with the published value within its uncertainty (${delta} ≤ ${u.toExponential(2)}), ${run}.`
      : difference <= u + PUBLISHED_TRUNCATION
        ? `Computed here: agrees with the published value within its uncertainty plus the table's 10⁻¹² truncation (${delta} ≤ ${u.toExponential(2)} + 1e-12), ${run}.`
        : `Computed here: differs from the published value by more than its uncertainty and the table's 10⁻¹² truncation (${delta} > ${u.toExponential(2)} + 1e-12), ${run}.`;
  return `${verdict} Neither the published nor the computed value is a proof of RH.`;
}

/** The first eight characters of a run ID, for a legend; the full ID is shown beside it in the inspector. */
export function shortRunId(runId: string): string {
  return runId.slice(0, 8);
}

/** The computed-zeros compute request's bounds (POST /api/riemann/computations, kind zeta-zeros). */
export const ZERO_COUNT_MIN = 10;
export const ZERO_COUNT_MAX = 10000;
export const ZERO_COUNT_DEFAULT = 100;

/** `count` is a canonical decimal Count string, as every count on the Riemann routes. */
export interface ComputationRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "zeta-zeros"; readonly count: string }
export interface DomainComputationRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "zeta-domain"; readonly sigma: readonly [number, number]; readonly t: readonly [number, number]; readonly width: number; readonly height: number }
export interface HardyComputationRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "hardy-z"; readonly t: readonly [number, number]; readonly samples: number }
export interface PrimeComputationRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "prime-counting"; readonly xMax: string; readonly samples: number }
/** H-ZK-4 (2026-12-03): one published parameter set's exact injectivity certificate (lib/riemann/ui/key-space.ts builds it). */
export interface KeySpaceCertificateRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "key-space-certificate"; readonly setId: string }
/** H-ZK-4: one toy panel-T key set placed on its class group. */
export interface KeySpaceToyRequest { readonly apiVersion: "riemann-api/v1"; readonly kind: "key-space-toy"; readonly p: number; readonly family: string }
/** Every computation the Atlas (and Discover) can ask for (POST /api/riemann/computations). */
export type AtlasComputationRequest = ComputationRequest | DomainComputationRequest | HardyComputationRequest | PrimeComputationRequest | KeySpaceCertificateRequest | KeySpaceToyRequest;

type Built<T> = { ok: true; request: T } | { ok: false; problem: string };
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * ζ(σ + it) over the view window σ ∈ [0, s1], t ∈ [t0, t1], within the server's limits: up to `maxSide` rows in t and
 * as many σ columns as keep the cells roughly square on the Atlas's strip (at least `minSide`, at most 128).
 */
export function buildDomainComputation(window: { t0: number; t1: number; s1: number }, limits: DomainLimits | null): Built<DomainComputationRequest> {
  if (!limits) return { ok: false, problem: "The server did not state the domain computation's limits." };
  const s0 = Math.max(limits.sigma[0], 0); const s1 = Math.min(limits.sigma[1], window.s1);
  const t0 = Math.max(-limits.tAbsMax, window.t0); const t1 = Math.min(limits.tAbsMax, window.t1);
  if (!(s1 > s0) || !(t1 > t0)) return { ok: false, problem: `The window lies outside the domain the server computes (σ ∈ [${limits.sigma[0]}, ${limits.sigma[1]}], |t| ≤ ${limits.tAbsMax}).` };
  const height = Math.min(limits.maxSide, 512);
  const width = Math.max(limits.minSide, Math.min(128, limits.maxSide, Math.floor(limits.maxCells / height), Math.round((height * (s1 - s0) * 4) / (t1 - t0))));
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "zeta-domain", sigma: [r3(s0), r3(s1)], t: [r3(t0), r3(t1)], width, height } };
}

/** Z(t) over the view window's t-range at about 40 samples per unit of t, within the server's sample bounds. */
export function buildHardyComputation(window: { t0: number; t1: number }, limits: HardyLimits | null): Built<HardyComputationRequest> {
  if (!limits) return { ok: false, problem: "The server did not state the Hardy Z(t) computation's limits." };
  const t0 = Math.max(limits.t[0], window.t0); const t1 = Math.min(limits.t[1], window.t1);
  if (!(t1 > t0)) return { ok: false, problem: `The window lies outside the t-range the server scans (${limits.t[0]} … ${limits.t[1]}).` };
  const samples = Math.max(limits.minSamples, Math.min(limits.maxSamples, Math.round((t1 - t0) * 40)));
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "hardy-z", t: [r3(t0), r3(t1)], samples } };
}

/** π(x), ψ(x) and the Schoenfeld band up to 10⁷ (or the server's maximum if lower) at 400 log-spaced points. */
export function buildPrimeComputation(limits: PrimeCountingLimits | null, xMax = "10000000", samples = 400): Built<PrimeComputationRequest> {
  if (!limits) return { ok: false, problem: "The server did not state the prime-counting computation's limits." };
  const top = BigInt(limits.maxXMax) < BigInt(xMax) ? limits.maxXMax : BigInt(limits.minXMax) > BigInt(xMax) ? limits.minXMax : xMax;
  const n = Math.max(limits.minSamples, Math.min(limits.maxSamples, samples));
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "prime-counting", xMax: top, samples: n } };
}

export function buildZeroComputation(countText: string): { ok: true; request: ComputationRequest } | { ok: false; problem: string } {
  const trimmed = countText.trim();
  const count = /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isSafeInteger(count) || count < ZERO_COUNT_MIN || count > ZERO_COUNT_MAX) return { ok: false, problem: `A whole number of zeros from ${ZERO_COUNT_MIN} to ${groupDigits(String(ZERO_COUNT_MAX))}.` };
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "zeta-zeros", count: String(count) } };
}
