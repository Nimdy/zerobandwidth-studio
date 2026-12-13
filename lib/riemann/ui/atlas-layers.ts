/**
 * THE ATLAS INSTRUMENTS' DATA, as pure browser-safe functions over the verified layers the server serves
 * (GET /api/riemann/atlas/layers/[runId]): decoding each layer kind, the domain colouring's colour maps, the shared
 * t-window's zoom and brush arithmetic, zero lookup and spacing statistics, the Hardy scan's honest shortfall, and the
 * prime-counting residuals and Schoenfeld band. Nothing here fetches and nothing here invents a value: a layer that
 * is not the shape the route documents decodes to null, and the page then says the layer is unreadable.
 *
 * Held here because each is a way an instrument could mislead:
 *  - the phase map is a PERCEPTUAL cyclic map (constant OKLab lightness and chroma, hue = arg ζ), so brightness carries
 *    log|ζ| alone and −π and +π are the same colour; brand colours are not used for data;
 *  - brightness is log₁₀|ζ| with log₂ contour bands, clamped and labelled 10⁻³ … 10²; a zero is dark, not a colour;
 *  - the pole cell (s = 1) and any cell the route sends as null are drawn as "no value", never interpolated;
 *  - the Wigner surmise is a labelled visual reference, never fitted;
 *  - a Hardy scan that bracketed fewer sign changes than N(T) predicts says so (the provider reports the shortfall).
 */

// ── Layers ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The layer member of a route body `{layer}`, or the body itself when it already is one. */
function layerOf(body: unknown, kind: string): Json | null {
  const record = obj(body);
  const layer = record && obj(record.layer) ? obj(record.layer) : record;
  return layer && layer.kind === kind ? layer : null;
}

/** The i-th of n equally spaced points from lo to hi, endpoints exact (the server's own grid rule). */
export function gridCoordinate(lo: number, hi: number, n: number, i: number): number {
  if (i <= 0) return lo;
  if (i >= n - 1) return hi;
  return lo + ((hi - lo) * i) / (n - 1);
}

/** ζ(σ + it) on a grid: `width` columns in σ, `height` rows in t, row-major, row 0 = t.min. NaN = no value (the pole). */
export interface DomainLayer {
  readonly runId: string;
  readonly width: number;
  readonly height: number;
  readonly sigma: readonly [number, number];
  readonly t: readonly [number, number];
  readonly poleIndex: number | null;
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly err: Float64Array;
}

const pair = (value: unknown): [number, number] | null => (Array.isArray(value) && value.length === 2 && finite(value[0]) && finite(value[1]) && value[0] < value[1] ? [value[0], value[1]] : null);

function floats(value: unknown, length: number): Float64Array | null {
  if (!Array.isArray(value) || value.length !== length) return null;
  const out = new Float64Array(length);
  for (let k = 0; k < length; k++) {
    const v = value[k];
    if (v === null) out[k] = NaN;
    else if (finite(v)) out[k] = v;
    else return null;
  }
  return out;
}

export function parseDomainLayer(body: unknown): DomainLayer | null {
  const l = layerOf(body, "zeta-domain");
  if (!l || typeof l.runId !== "string" || !UUID.test(l.runId)) return null;
  const width = l.width; const height = l.height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || (width as number) < 2 || (height as number) < 2) return null;
  const sigma = pair(l.sigma); const t = pair(l.t);
  if (!sigma || !t) return null;
  const n = (width as number) * (height as number);
  const re = floats(l.re, n); const im = floats(l.im, n); const err = floats(l.err, n);
  if (!re || !im || !err) return null;
  const poleIndex = Number.isSafeInteger(l.poleIndex) ? (l.poleIndex as number) : null;
  return { runId: l.runId, width: width as number, height: height as number, sigma, t, poleIndex, re, im, err };
}

export interface DomainSample {
  readonly sigma: number;
  readonly t: number;
  readonly re: number;
  readonly im: number;
  /** |ζ| and arg ζ (radians, (−π, π]) at the grid cell nearest the cursor; null at a cell with no value. */
  readonly abs: number | null;
  readonly arg: number | null;
  readonly err: number | null;
  readonly row: number;
  readonly column: number;
}

/** The grid cell nearest (σ, t), or null outside the layer. The values are that cell's, never interpolated. */
export function domainSample(layer: DomainLayer, sigma: number, t: number): DomainSample | null {
  if (sigma < layer.sigma[0] || sigma > layer.sigma[1] || t < layer.t[0] || t > layer.t[1]) return null;
  const column = Math.round(((sigma - layer.sigma[0]) / (layer.sigma[1] - layer.sigma[0])) * (layer.width - 1));
  const row = Math.round(((t - layer.t[0]) / (layer.t[1] - layer.t[0])) * (layer.height - 1));
  const k = row * layer.width + column;
  const re = layer.re[k]; const im = layer.im[k];
  const has = Number.isFinite(re) && Number.isFinite(im);
  return {
    sigma: gridCoordinate(layer.sigma[0], layer.sigma[1], layer.width, column),
    t: gridCoordinate(layer.t[0], layer.t[1], layer.height, row),
    re, im, abs: has ? Math.hypot(re, im) : null, arg: has ? Math.atan2(im, re) : null, err: Number.isFinite(layer.err[k]) ? layer.err[k] : null, row, column,
  };
}

/** The largest error statement over the layer's cells (the pole excluded). */
export function domainMaxError(layer: DomainLayer): number | null {
  let max = -1;
  for (let k = 0; k < layer.err.length; k++) if (layer.err[k] > max) max = layer.err[k];
  return max < 0 ? null : max;
}

/** Hardy's Z(t): samples on an even grid with their error estimates and evaluator, and the refined sign-change brackets. */
export interface HardyLayer {
  readonly runId: string;
  readonly t: Float64Array;
  readonly z: Float64Array;
  readonly err: Float64Array;
  /** true where the sample was evaluated by Riemann–Siegel (t ≥ 200), false for Euler–Maclaurin. */
  readonly riemannSiegel: Uint8Array;
  readonly brackets: readonly { readonly lo: number; readonly hi: number; readonly t: number; readonly separated: boolean }[];
}

export function parseHardyLayer(body: unknown): HardyLayer | null {
  const l = layerOf(body, "hardy-z");
  if (!l || typeof l.runId !== "string" || !UUID.test(l.runId) || !Array.isArray(l.samples) || l.samples.length < 2 || !Array.isArray(l.zeros)) return null;
  const n = l.samples.length;
  const t = new Float64Array(n); const z = new Float64Array(n); const err = new Float64Array(n); const rs = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const s = obj(l.samples[i]);
    if (!s || !finite(s.t) || !finite(s.z) || !finite(s.err) || (s.method !== "euler-maclaurin" && s.method !== "riemann-siegel")) return null;
    if (i > 0 && !(s.t > t[i - 1])) return null;
    t[i] = s.t; z[i] = s.z; err[i] = s.err; rs[i] = s.method === "riemann-siegel" ? 1 : 0;
  }
  const brackets: HardyLayer["brackets"][number][] = [];
  for (const entry of l.zeros) {
    const b = obj(entry);
    if (!b || !finite(b.lo) || !finite(b.hi) || !finite(b.t) || typeof b.separated !== "boolean") return null;
    brackets.push({ lo: b.lo, hi: b.hi, t: b.t, separated: b.separated });
  }
  return { runId: l.runId, t, z, err, riemannSiegel: rs, brackets };
}

/** The first index with value ≥ x in an increasing array (binary search). */
export function lowerBound(values: ArrayLike<number>, x: number): number {
  let lo = 0; let hi = values.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (values[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Z(t) by linear interpolation between the two nearest samples (drawing only), or null outside the scan. */
export function hardyAt(layer: HardyLayer, t: number): { z: number; err: number } | null {
  const n = layer.t.length;
  if (t < layer.t[0] || t > layer.t[n - 1]) return null;
  const i = Math.min(n - 1, Math.max(1, lowerBound(layer.t, t)));
  const f = (t - layer.t[i - 1]) / (layer.t[i] - layer.t[i - 1]);
  return { z: layer.z[i - 1] + f * (layer.z[i] - layer.z[i - 1]), err: Math.max(layer.err[i - 1], layer.err[i]) };
}

/** Largest error estimate among the samples within [t0, t1], or null when none falls inside. */
export function hardyMaxError(layer: HardyLayer, t0: number, t1: number): number | null {
  let max = -1;
  for (let i = lowerBound(layer.t, t0); i < layer.t.length && layer.t[i] <= t1; i++) if (layer.err[i] > max) max = layer.err[i];
  return max < 0 ? null : max;
}

/** The scan's own comparison with the Riemann–von Mangoldt count, read from its verified report (summary.expected). */
export interface HardyShortfall { readonly expected: number; readonly found: number; readonly shortfall: number; readonly unresolved: boolean; readonly unseparated: number | null }

export function hardyShortfall(reportBody: unknown): HardyShortfall | null {
  const record = obj(reportBody);
  const report = record && obj(record.report) ? obj(record.report) : record;
  const summary = obj(report?.summary);
  const expected = obj(summary?.expected);
  if (!summary || !expected || !finite(expected.count) || !finite(summary.zerosFound)) return null;
  return {
    expected: expected.count, found: summary.zerosFound, shortfall: finite(expected.shortfall) ? expected.shortfall : expected.count - summary.zerosFound,
    unresolved: expected.unresolved === true, unseparated: finite(summary.unseparated) ? summary.unseparated : null,
  };
}

// ── Zeros ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Zero { readonly index: number; readonly t: number; readonly uncertainty: number | null }
export interface ZeroCheck { readonly T: number; readonly formulaN: number; readonly foundN: number; readonly ok: boolean }
export interface ZeroList { readonly runId: string; readonly zeros: readonly Zero[]; readonly ts: Float64Array; readonly countChecks: readonly ZeroCheck[] }

function zeroChecks(value: unknown): ZeroCheck[] {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    const c = obj(entry);
    const num = (v: unknown) => (finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
    const T = num(c?.T); const formulaN = num(c?.formulaN); const foundN = num(c?.foundN);
    return c && T !== null && formulaN !== null && foundN !== null && typeof c.ok === "boolean" ? [{ T, formulaN, foundN, ok: c.ok }] : [];
  });
}

/** A zero list from the full layer (kind zeta-zeros) or, failing that, from /atlas/computed's first-100 summary items. */
export function parseZeroLayer(body: unknown): ZeroList | null {
  const l = layerOf(body, "zeta-zeros");
  if (!l || typeof l.runId !== "string" || !UUID.test(l.runId) || !Array.isArray(l.zeros)) return null;
  return zeroList(l.runId, l.zeros, l.countChecks);
}

/** Builds a sorted zero list from `[{index, t, uncertainty}]` items (numbers or decimal strings); null if malformed. */
export function zeroList(runId: string, items: readonly unknown[], checks: unknown): ZeroList | null {
  const zeros: Zero[] = [];
  for (const entry of items) {
    const z = obj(entry);
    const t = finite(z?.t) ? z!.t as number : typeof z?.t === "string" ? Number(z.t) : NaN;
    const u = finite(z?.uncertainty) ? z!.uncertainty as number : typeof z?.uncertainty === "string" && z.uncertainty.trim() !== "" ? Number(z.uncertainty) : null;
    if (!z || !Number.isSafeInteger(z.index) || (z.index as number) < 1 || !Number.isFinite(t)) return null;
    zeros.push({ index: z.index as number, t, uncertainty: u !== null && Number.isFinite(u) ? u : null });
  }
  zeros.sort((a, b) => a.t - b.t);
  return { runId, zeros, ts: Float64Array.from(zeros.map((z) => z.t)), countChecks: zeroChecks(checks) };
}

/** The zero nearest t (by ordinate) and its signed distance t − tₙ, or null for an empty list. */
export function nearestZero(list: ZeroList, t: number): { zero: Zero; dt: number; position: number } | null {
  const n = list.zeros.length;
  if (!n) return null;
  const i = lowerBound(list.ts, t);
  let best = Math.min(i, n - 1);
  if (i > 0 && (i === n || Math.abs(list.ts[i - 1] - t) <= Math.abs(list.ts[i] - t))) best = i - 1;
  return { zero: list.zeros[best], dt: t - list.ts[best], position: best };
}

/** The zeros with t in [t0, t1]. */
export function zerosInRange(list: ZeroList, t0: number, t1: number): readonly Zero[] {
  return list.zeros.slice(lowerBound(list.ts, t0), lowerBound(list.ts, t1 + 1e-12));
}

export function zeroByIndex(list: ZeroList, index: number): Zero | null {
  return list.zeros.find((z) => z.index === index) ?? null;
}

/** The count check that covers ordinate t: the first check at a height T ≥ t, else the last one. */
export function countCheckFor(list: ZeroList, t: number): ZeroCheck | null {
  const sorted = [...list.countChecks].sort((a, b) => a.T - b.T);
  return sorted.find((c) => c.T >= t) ?? sorted[sorted.length - 1] ?? null;
}

/** Normalized spacings δₙ = (tₙ₊₁ − tₙ)·log(tₙ/2π)/2π, mean 1 asymptotically, for consecutive zeros. */
export function normalizedSpacings(list: ZeroList): { readonly t: number; readonly index: number; readonly delta: number }[] {
  const out: { t: number; index: number; delta: number }[] = [];
  for (let n = 0; n + 1 < list.zeros.length; n++) {
    const a = list.zeros[n]; const b = list.zeros[n + 1];
    if (b.index !== a.index + 1 || a.t <= 2 * Math.PI) continue;
    out.push({ t: a.t, index: a.index, delta: ((b.t - a.t) * Math.log(a.t / (2 * Math.PI))) / (2 * Math.PI) });
  }
  return out;
}

export interface Histogram { readonly binWidth: number; readonly bins: readonly { readonly lo: number; readonly count: number; readonly density: number }[]; readonly total: number; readonly outside: number }

/** A density histogram of values in [0, max) with `binWidth` bins; values outside are counted, not dropped silently. */
export function histogram(values: readonly number[], binWidth = 0.1, max = 3): Histogram {
  const n = Math.round(max / binWidth);
  const counts = new Array<number>(n).fill(0);
  let outside = 0;
  for (const v of values) { const b = Math.floor(v / binWidth); if (b >= 0 && b < n) counts[b]++; else outside++; }
  const total = values.length;
  return { binWidth, total, outside, bins: counts.map((count, i) => ({ lo: i * binWidth, count, density: total ? count / (total * binWidth) : 0 })) };
}

/** The Wigner surmise (32/π²)s²·e^(−4s²/π): a visual reference only, never fitted. */
export function wignerSurmise(s: number): number {
  return (32 / (Math.PI * Math.PI)) * s * s * Math.exp((-4 * s * s) / Math.PI);
}

/** The Riemann–Siegel theta function by its asymptotic series (t ≥ 1), for the smooth part of N(T). */
export function riemannSiegelTheta(t: number): number {
  return (t / 2) * Math.log(t / (2 * Math.PI)) - t / 2 - Math.PI / 8 + 1 / (48 * t) + 7 / (5760 * t * t * t);
}

/** The smooth term θ(T)/π + 1 of N(T) (without S(T)): what the staircase oscillates around. */
export function smoothZeroCount(T: number): number {
  return T < 1 ? 0 : riemannSiegelTheta(T) / Math.PI + 1;
}

// ── Prime counting ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PrimeRow { readonly x: number; readonly pi: number; readonly li: number; readonly r: number; readonly psiLo: number; readonly psiHi: number; readonly bandLo: number | null; readonly bandHi: number | null }
export interface PrimeLayer { readonly runId: string; readonly rows: readonly PrimeRow[] }

export function parsePrimeLayer(body: unknown): PrimeLayer | null {
  const l = layerOf(body, "prime-counting");
  if (!l || typeof l.runId !== "string" || !UUID.test(l.runId) || !Array.isArray(l.rows) || l.rows.length === 0) return null;
  const rows: PrimeRow[] = [];
  for (const entry of l.rows) {
    const r = obj(entry);
    if (!r || !finite(r.x) || !finite(r.pi) || !finite(r.li) || !finite(r.r) || !finite(r.psiLo) || !finite(r.psiHi)) return null;
    const band = finite(r.bandLo) && finite(r.bandHi);
    if (!band && (r.bandLo !== null || r.bandHi !== null)) return null;
    rows.push({ x: r.x, pi: r.pi, li: r.li, r: r.r, psiLo: r.psiLo, psiHi: r.psiHi, bandLo: band ? r.bandLo as number : null, bandHi: band ? r.bandHi as number : null });
  }
  rows.sort((a, b) => a.x - b.x);
  return { runId: l.runId, rows };
}

/** The rows nearest each power of ten in range (within 0.02 decades), for the decade table; the true x is kept. */
export function decadeRows(layer: PrimeLayer): PrimeRow[] {
  const out: PrimeRow[] = [];
  const first = layer.rows[0].x; const last = layer.rows[layer.rows.length - 1].x;
  for (let e = Math.ceil(Math.log10(first) - 0.02); e <= Math.floor(Math.log10(last) + 0.02); e++) {
    let best: PrimeRow | null = null;
    for (const row of layer.rows) if (Math.abs(Math.log10(row.x) - e) <= 0.02 && (!best || Math.abs(Math.log10(row.x) - e) < Math.abs(Math.log10(best.x) - e))) best = row;
    if (best) out.push(best);
  }
  return out;
}

export type BandVerdict = "contained" | "violated" | "indeterminate";
export interface BandPoint { readonly x: number; readonly lo: number; readonly hi: number; readonly verdict: BandVerdict }

/**
 * ψ(x) against the Schoenfeld band [x − B, x + B] (B = half the band's width), normalized: (ψ − x)/B for both ends of
 * the ψ enclosure. Contained when the whole enclosure is inside the band, violated when it is wholly outside, else
 * indeterminate. Rows below 73.2 have no band and are out of scope (not drawn).
 */
export function schoenfeldPoints(layer: PrimeLayer): BandPoint[] {
  return layer.rows.flatMap((row) => {
    if (row.bandLo === null || row.bandHi === null) return [];
    const B = (row.bandHi - row.bandLo) / 2;
    if (!(B > 0)) return [];
    const verdict: BandVerdict = row.psiLo >= row.bandLo && row.psiHi <= row.bandHi ? "contained" : row.psiHi < row.bandLo || row.psiLo > row.bandHi ? "violated" : "indeterminate";
    return [{ x: row.x, lo: (row.psiLo - row.x) / B, hi: (row.psiHi - row.x) / B, verdict }];
  });
}

export interface BandSummary { readonly inScope: number; readonly outOfScope: number; readonly contained: number; readonly violated: number; readonly indeterminate: number; readonly closest: { readonly x: number; readonly margin: number } | null }

/** Counts by verdict and the closest approach: the least distance from the enclosure to a band edge, in units of B. */
export function schoenfeldSummary(layer: PrimeLayer): BandSummary {
  const points = schoenfeldPoints(layer);
  let closest: { x: number; margin: number } | null = null;
  for (const p of points) {
    const margin = Math.min(1 - p.hi, p.lo + 1);
    if (!closest || margin < closest.margin) closest = { x: p.x, margin };
  }
  return {
    inScope: points.length, outOfScope: layer.rows.length - points.length, closest,
    contained: points.filter((p) => p.verdict === "contained").length,
    violated: points.filter((p) => p.verdict === "violated").length,
    indeterminate: points.filter((p) => p.verdict === "indeterminate").length,
  };
}

/** The checked H-ARITH-1 run's own counts, read from its verified report's summary (never re-derived here). */
export interface ArithCounts { readonly holds: number | null; readonly outOfScope: number | null; readonly certifiedBlocks: number | null; readonly blocks: number | null; readonly range: string | null; readonly firstFailure: boolean; readonly checkpoints: number | null; readonly minMargin: { readonly value: number; readonly at: string } | null }

export function arithCounts(reportBody: unknown): ArithCounts | null {
  const record = obj(reportBody);
  const report = record && obj(record.report) ? obj(record.report) : record;
  const s = obj(report?.summary);
  if (!s) return null;
  const theorem = obj(s.theoremAtX); const coverage = obj(s.coverage); const margin = obj(coverage?.minLowerMarginApprox);
  const n = (v: unknown) => (finite(v) ? v : null);
  if (!theorem && !coverage) return null;
  return {
    holds: n(theorem?.holds), outOfScope: n(theorem?.out_of_scope), certifiedBlocks: n(coverage?.certified), blocks: n(coverage?.blocks),
    range: typeof coverage?.range === "string" ? coverage.range : null, firstFailure: s.firstFailure !== null && s.firstFailure !== undefined,
    checkpoints: n(s.checkpointsRun), minMargin: margin && finite(margin.value) ? { value: margin.value, at: typeof margin.atStart === "string" ? margin.atStart : "" } : null,
  };
}

// ── Colour ────────────────────────────────────────────────────────────────────────────────────────────────────────

/* Chroma as high as the sRGB gamut allows at this lightness for nearly every hue (a few blue-violet slots clip slightly). */
const PHASE_L = 0.72;
const PHASE_C = 0.13;

function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, Math.max(0, v)));
}

/** An OKLab colour (L, a, b) as 8-bit sRGB (clamped to the gamut). */
export function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_; const m = m_ * m_ * m_; const s = s_ * s_ * s_;
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * The cyclic phase map: hue angle = arg ζ at constant OKLab lightness and chroma, so equal steps in phase are equal
 * perceptual steps and no phase is brighter than another. arg = 0 is a teal-cyan, ±π its opposite (a warm rose).
 */
export function phaseColor(arg: number): [number, number, number] {
  const h = arg + 3.4; // rotate so arg 0 lands on teal-cyan and ±π on rose
  return oklabToRgb(PHASE_L, PHASE_C * Math.cos(h), PHASE_C * Math.sin(h));
}

/** 256 phase colours over [−π, π), for drawing (RGB triplets). */
export const PHASE_LUT: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 3);
  for (let k = 0; k < 256; k++) { const [r, g, b] = phaseColor(-Math.PI + (2 * Math.PI * k) / 256); lut[3 * k] = r; lut[3 * k + 1] = g; lut[3 * k + 2] = b; }
  return lut;
})();

/** The phase-LUT slot of an angle (wrapping, so −π and +π share one colour). */
export function phaseSlot(arg: number): number {
  const u = (arg + Math.PI) / (2 * Math.PI);
  return ((Math.floor((u - Math.floor(u)) * 256) % 256) + 256) % 256;
}

/** The brightness legend's ends: log₁₀|ζ| from −3 (dark) to 2 (bright). */
export const MODULUS_RANGE = [-3, 2] as const;

/**
 * Brightness for log₁₀|ζ|: dark at 10⁻³ and below, bright at 10² and above; with `contours`, a sawtooth over each
 * doubling of |ζ| (log₂ bands) so the level sets show as rings around every zero and the pole.
 */
export function modulusShade(log10Abs: number, contours = true): number {
  if (!Number.isFinite(log10Abs)) return log10Abs > 0 ? 1 : 0.08;
  const base = Math.min(1, Math.max(0, (log10Abs - MODULUS_RANGE[0]) / (MODULUS_RANGE[1] - MODULUS_RANGE[0])));
  const level = 0.1 + 0.9 * base;
  if (!contours) return level;
  const l2 = log10Abs / Math.LOG10E / Math.LN2; // log₂|ζ|
  const fr = l2 - Math.floor(l2);
  return level * (0.72 + 0.28 * fr);
}

/**
 * The domain colouring as an RGBA image ROTATED to the Atlas's orientation: x runs along t (row j → pixel x = j), y runs
 * down σ (column i → pixel y = width − 1 − i, so σ increases upwards). A cell with no value is drawn dark grey.
 */
export function domainImage(layer: DomainLayer, options: { phase?: boolean; contours?: boolean } = {}): { data: Uint8ClampedArray; width: number; height: number } {
  const phase = options.phase ?? true; const contours = options.contours ?? true;
  const W = layer.height; const H = layer.width;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < layer.height; j++) {
    for (let i = 0; i < layer.width; i++) {
      const k = j * layer.width + i;
      const p = 4 * ((H - 1 - i) * W + j);
      const re = layer.re[k]; const im = layer.im[k];
      if (!Number.isFinite(re) || !Number.isFinite(im)) { data[p] = 34; data[p + 1] = 36; data[p + 2] = 52; data[p + 3] = 255; continue; }
      const shade = modulusShade(Math.log10(Math.hypot(re, im)), contours);
      if (phase) {
        const s = 3 * phaseSlot(Math.atan2(im, re));
        data[p] = PHASE_LUT[s] * shade; data[p + 1] = PHASE_LUT[s + 1] * shade; data[p + 2] = PHASE_LUT[s + 2] * shade;
      } else { const g = 235 * shade; data[p] = g; data[p + 1] = g; data[p + 2] = g + 8; }
      data[p + 3] = 255;
    }
  }
  return { data, width: W, height: H };
}

// ── The shared window ─────────────────────────────────────────────────────────────────────────────────────────────

/** The Atlas's view: t from t0 to t1 (shared by the domain plot, Z(t) and the navigator's brush) and σ from 0 to s1. */
export interface AtlasWindow { readonly t0: number; readonly t1: number; readonly s1: number }

export const MIN_T_SPAN = 0.5;
export const T_LIMIT = 10000;

/** A window inside [0, T_LIMIT] with at least MIN_T_SPAN of t and σ top within [½, 4]. */
export function clampWindow(window: AtlasWindow): AtlasWindow {
  let t0 = Math.max(0, Math.min(window.t0, window.t1));
  let t1 = Math.min(T_LIMIT, Math.max(window.t0, window.t1));
  if (t1 - t0 < MIN_T_SPAN) { const mid = (t0 + t1) / 2; t0 = Math.max(0, mid - MIN_T_SPAN / 2); t1 = Math.min(T_LIMIT, t0 + MIN_T_SPAN); t0 = t1 - MIN_T_SPAN; }
  const s1 = Math.min(4, Math.max(0.5, Number.isFinite(window.s1) ? window.s1 : 4));
  return { t0: round4(t0), t1: round4(t1), s1: Math.round(s1 * 1000) / 1000 };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Pixel x (0 … width) to t, and back, for a plot spanning [t0, t1] over `width` pixels. */
export function pixelToT(x: number, width: number, t0: number, t1: number): number {
  return t0 + (Math.min(width, Math.max(0, x)) / width) * (t1 - t0);
}
export function tToPixel(t: number, width: number, t0: number, t1: number): number {
  return ((t - t0) / (t1 - t0)) * width;
}

/** A drag from pixel a to pixel b as a t-range, or null when it is too short to be a selection (under 4 px). */
export function dragRange(a: number, b: number, width: number, t0: number, t1: number): [number, number] | null {
  if (Math.abs(b - a) < 4 || width <= 0) return null;
  const lo = pixelToT(Math.min(a, b), width, t0, t1); const hi = pixelToT(Math.max(a, b), width, t0, t1);
  if (hi - lo >= MIN_T_SPAN) return [lo, hi];
  const start = Math.max(0, (lo + hi) / 2 - MIN_T_SPAN / 2);
  return [start, start + MIN_T_SPAN];
}

/** Zoom by `factor` (< 1 in, > 1 out) about t = `at`, keeping `at` at the same pixel. */
export function zoomWindow(window: AtlasWindow, at: number, factor: number): AtlasWindow {
  const t0 = at - (at - window.t0) * factor; const t1 = at + (window.t1 - at) * factor;
  return clampWindow({ t0, t1, s1: window.s1 });
}

/** Shift the window by dt, kept inside [0, T_LIMIT] without changing its span. */
export function panWindow(window: AtlasWindow, dt: number): AtlasWindow {
  const span = window.t1 - window.t0;
  const t0 = Math.min(T_LIMIT - span, Math.max(0, window.t0 + dt));
  return clampWindow({ t0, t1: t0 + span, s1: window.s1 });
}

/** Rounded tick values across [a, b] (about n of them). */
export function niceTicks(a: number, b: number, n = 6): number[] {
  const span = b - a;
  if (!(span > 0)) return [a];
  const step0 = span / n; const p = Math.pow(10, Math.floor(Math.log10(step0))); const m = step0 / p;
  const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/** A compact scientific form: 5.2×10⁻¹² (or a plain number between 10⁻³ and 10⁴). */
export function sci(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e4) return String(Number(x.toPrecision(digits + 1)));
  const e = Math.floor(Math.log10(a)); const m = x / Math.pow(10, e);
  const sup = String(e).split("").map((c) => (c === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)])).join("");
  return `${m.toFixed(digits - 1 < 0 ? 0 : digits - 1)}×10${sup}`;
}

/** Subscript digits for ρₙ. */
export function subscript(n: number): string {
  return String(n).split("").map((d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)] ?? d).join("");
}
