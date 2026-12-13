import "server-only";

import { RiemannContractError, isCount } from "./contracts";
import { assertOnlyFields } from "./http-server";
import { canonicalJson } from "./store-server";
import { ZETA_PROVIDER_VERSION } from "./experiment-lanes";
import { DOMAIN_ERROR_THRESHOLD, DOMAIN_LIMITS, domainRequestProblem, gridCoordinate } from "./research/atlas/domain";
import { HARDY_LIMITS, hardyRequestProblem } from "./research/atlas/hardy-scan";
import { PRIME_COUNTING_LIMITS, logSpacedPoints, primeCountingRequestProblem } from "./research/atlas/prime-counting";
import {
  B0, B4, TOY_MAX_KEYS, certificate as keySpaceCertificateOf, certifiedMargin, isKey, keyCount, maxLevel, toyFamilyBlocks, toyKeySpaceRequestProblem, toyPanel,
} from "./research/atlas/key-space";
import { decodeBlocks, keySpaceCertificateRequestProblem, keySpaceSet, keySpaceSetIds, publishedCertificate } from "./research/atlas/key-space-published";

/**
 * THE ATLAS COMPUTATIONS (the scientific instruments' data): three computation kinds beside "zeta-zeros", each a
 * governed run through the shared worker exactly like it — admitted by POST /api/riemann/computations with an
 * Idempotency-Key, frozen as a computation configuration (its SHA-256 in the run's spec), executed by the pinned zeta
 * provider (scripts/riemann/providers/zeta-provider.mjs, the same owned scope and limits), its report and records
 * verified before publication and again before anything is served.
 *
 *  - "zeta-domain"    ζ(σ + it) on a grid (research/atlas/domain.ts): records = grid rows.
 *  - "hardy-z"        Hardy's Z(t) samples and refined sign-change brackets (research/atlas/hardy-scan.ts): records =
 *                     samples; brackets in the report.
 *  - "prime-counting" π(x) exact, ψ(x) enclosure, Schoenfeld band, li(x), R(x) at log-spaced x
 *                     (research/atlas/prime-counting.ts): records = rows.
 *  - "key-space-certificate" (H-CRYPTO-2 / H-ZK-4, 2026-12-03) the injectivity certificate W(K) of one published
 *                     CSIDH-family parameter set from the committed registry (research/atlas/key-space-published.ts),
 *                     exactly, by the closed forms per block: records = one per 2-adic level. Verified by re-deriving
 *                     every level here, and compared with the recorded offline qualification run.
 *  - "key-space-toy"  one panel-T toy set (≤ 20,000 keys) placed on its classes by reduced binary quadratic forms of
 *                     discriminant −4p (research/atlas/key-space.ts): records = the classes two or more keys share,
 *                     with their keys and least colliding norm. Not a hardness or post-quantum security claim.
 *
 * This module is pure policy over those kinds (request parsing, frozen configuration, descriptor, the structural
 * verification of a report against its records, and the layer and atlas views built from VERIFIED records). It never
 * reads storage itself; research-lanes-server owns verification of the stored bytes.
 */

export type AtlasLane = "zeta-domain" | "hardy-z" | "prime-counting" | "key-space-certificate" | "key-space-toy";
export const ATLAS_LANES: readonly AtlasLane[] = ["zeta-domain", "hardy-z", "prime-counting", "key-space-certificate", "key-space-toy"];
export function isAtlasLane(lane: string): lane is AtlasLane {
  return (ATLAS_LANES as readonly string[]).includes(lane);
}

export const ATLAS_REPORT_SCHEMA: Readonly<Record<AtlasLane, string>> = {
  "zeta-domain": "riemann-zeta-domain-report/v1", "hardy-z": "riemann-hardy-z-report/v1", "prime-counting": "riemann-prime-counting-report/v1",
  "key-space-certificate": "riemann-key-space-certificate-report/v1", "key-space-toy": "riemann-key-space-toy-report/v1",
};
export const ATLAS_RECORD_SCHEMA: Readonly<Record<AtlasLane, string>> = {
  "zeta-domain": "riemann-zeta-domain-row/v1", "hardy-z": "riemann-hardy-z-sample/v1", "prime-counting": "riemann-prime-count/v1",
  "key-space-certificate": "riemann-key-space-level/v1", "key-space-toy": "riemann-key-space-collision/v1",
};
export const ATLAS_JOB_SCHEMA: Readonly<Record<AtlasLane, string>> = {
  "zeta-domain": "riemann-zeta-domain-job/v1", "hardy-z": "riemann-hardy-z-job/v1", "prime-counting": "riemann-prime-counting-job/v1",
  "key-space-certificate": "riemann-key-space-certificate-job/v1", "key-space-toy": "riemann-key-space-toy-job/v1",
};
export const ATLAS_RECORDS_NAME: Readonly<Record<AtlasLane, string>> = {
  "zeta-domain": "domain.ndjson", "hardy-z": "samples.ndjson", "prime-counting": "counts.ndjson",
  "key-space-certificate": "levels.ndjson", "key-space-toy": "collisions.ndjson",
};
// RunView.progressUnit ("grid-rows", "samples", "points") and the stage words are store-server's (COMPUTATION_*).
/** Request members per kind (besides apiVersion and kind). */
export const ATLAS_FIELDS: Readonly<Record<AtlasLane, readonly string[]>> = {
  "zeta-domain": ["sigma", "t", "width", "height"], "hardy-z": ["t", "samples"], "prime-counting": ["xMax", "samples"],
  "key-space-certificate": ["setId"], "key-space-toy": ["p", "family"],
};

interface ConfigBase { schema: "riemann-computation-config/v1"; provider: string; budget: { profileId: string } }
export interface ZetaDomainConfig extends ConfigBase { kind: "zeta-domain"; sigma: [number, number]; t: [number, number]; width: number; height: number; errorThreshold: number }
export interface HardyZConfig extends ConfigBase { kind: "hardy-z"; t: [number, number]; samples: number }
export interface PrimeCountingConfig extends ConfigBase { kind: "prime-counting"; xMax: number; samples: number }
export interface KeySpaceCertificateConfig extends ConfigBase { kind: "key-space-certificate"; setId: string }
export interface KeySpaceToyConfig extends ConfigBase { kind: "key-space-toy"; p: number; family: string; maxKeys: number }
export type AtlasConfig = ZetaDomainConfig | HardyZConfig | PrimeCountingConfig | KeySpaceCertificateConfig | KeySpaceToyConfig;

function refuse(message: string, reason: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError("SPEC_INVALID", message, { reason, ...details });
}

const REFUSALS: Readonly<Record<string, string>> = {
  sigma: "sigma must be [min, max] with min < max.",
  sigma_range: `sigma must lie within [${DOMAIN_LIMITS.sigmaMin}, ${DOMAIN_LIMITS.sigmaMax}] (σ < 0 through the functional equation is not offered).`,
  t: "t must be [min, max] with min < max.",
  t_range: "t is outside the kind's range.",
  width: `width must be an integer from ${DOMAIN_LIMITS.minSide} to ${DOMAIN_LIMITS.maxSide}.`,
  height: `height must be an integer from ${DOMAIN_LIMITS.minSide} to ${DOMAIN_LIMITS.maxSide}.`,
  cells: `width × height must be at most ${DOMAIN_LIMITS.maxCells} cells.`,
  samples: "samples is outside the kind's range.",
  x_max: `xMax must be a canonical decimal string (Count) from ${PRIME_COUNTING_LIMITS.xMin} to ${PRIME_COUNTING_LIMITS.xMax}.`,
  set_id: "setId must name one of the published parameter sets the H-ZK-4 run evaluated (GET /api/riemann/capabilities lists how many).",
  toy_p: "p must be one of the 20 primes of the frozen toy panel T (419, 1259, 839, 3359, …).",
  toy_family: "family must be one of panel T's key-set families for that prime: box[-m,m], [0,m], S(m) (m 1–4), {-1,+1}, ball r=1–8, wombat<=M or wombat==M (M up to the number of keyed primes).",
  toy_keys: `That key set has more than ${TOY_MAX_KEYS.toLocaleString("en-US")} keys; the governed toy computation is bounded to ${TOY_MAX_KEYS.toLocaleString("en-US")}.`,
};

/**
 * Parse one atlas computation request into its frozen configuration (the route already refused members outside
 * COMPUTATION_FIELDS); a member of another kind is UNKNOWN_FIELD, an out-of-bound value SPEC_INVALID with its reason.
 */
export function atlasConfig(kind: AtlasLane, body: Record<string, unknown>, profileId: string): { config: AtlasConfig; request: Record<string, unknown> } {
  assertOnlyFields(body, ["apiVersion", "kind", ...ATLAS_FIELDS[kind]], "body");
  const base: ConfigBase = { schema: "riemann-computation-config/v1", provider: ZETA_PROVIDER_VERSION, budget: { profileId } };
  if (kind === "zeta-domain") {
    const problem = domainRequestProblem(body.sigma, body.t, body.width, body.height);
    if (problem) refuse(REFUSALS[problem] ?? "The domain request is invalid.", problem, problem === "t_range" ? { tAbsMax: DOMAIN_LIMITS.tAbsMax } : {});
    const sigma = body.sigma as [number, number];
    const t = body.t as [number, number];
    const config: ZetaDomainConfig = {
      ...base, kind, sigma: [sigma[0], sigma[1]], t: [t[0], t[1]], width: body.width as number, height: body.height as number, errorThreshold: DOMAIN_ERROR_THRESHOLD,
    };
    return { config, request: { kind, sigma: config.sigma, t: config.t, width: config.width, height: config.height } };
  }
  if (kind === "hardy-z") {
    const problem = hardyRequestProblem(body.t, body.samples);
    if (problem) refuse(REFUSALS[problem] ?? "The Hardy Z request is invalid.", problem, problem === "t_range" ? { tMax: HARDY_LIMITS.tMax } : {});
    const t = body.t as [number, number];
    const config: HardyZConfig = { ...base, kind, t: [t[0], t[1]], samples: body.samples as number };
    return { config, request: { kind, t: config.t, samples: config.samples } };
  }
  if (kind === "key-space-certificate") {
    const problem = keySpaceCertificateRequestProblem(body.setId);
    if (problem) refuse(REFUSALS[problem], problem, { sets: keySpaceSetIds().length });
    const config: KeySpaceCertificateConfig = { ...base, kind, setId: body.setId as string };
    return { config, request: { kind, setId: config.setId } };
  }
  if (kind === "key-space-toy") {
    const problem = toyKeySpaceRequestProblem(body.p, body.family);
    if (problem) refuse(REFUSALS[problem], problem, problem === "toy_keys" ? { maxKeys: TOY_MAX_KEYS } : {});
    const config: KeySpaceToyConfig = { ...base, kind, p: body.p as number, family: body.family as string, maxKeys: TOY_MAX_KEYS };
    return { config, request: { kind, p: config.p, family: config.family } };
  }
  if (!isCount(body.xMax)) refuse(REFUSALS.x_max, "x_max");
  const xMax = Number(body.xMax);
  const problem = primeCountingRequestProblem(xMax, body.samples);
  if (problem) refuse(REFUSALS[problem] ?? "The prime-counting request is invalid.", problem, problem === "x_max" ? { maxXMax: PRIME_COUNTING_LIMITS.xMax } : {});
  const config: PrimeCountingConfig = { ...base, kind, xMax, samples: body.samples as number };
  return { config, request: { kind, xMax: body.xMax, samples: config.samples } };
}

/**
 * The run's progress total: how many records a complete run writes, except for a toy key space, whose progress counts
 * the keys placed (its records are the colliding classes, known only at the end).
 */
export function atlasPlannedRecords(config: AtlasConfig): number {
  if (config.kind === "zeta-domain") return config.height;
  if (config.kind === "hardy-z") return config.samples;
  if (config.kind === "key-space-certificate") { const entry = keySpaceSet(config.setId); return entry ? maxLevel(decodeBlocks(entry)) + 1 : 0; }
  if (config.kind === "key-space-toy") { const blocks = toyFamilyBlocks(config.p, config.family); return blocks ? Number(keyCount(blocks)) : 0; }
  return logSpacedPoints(config.xMax, config.samples).length;
}

/** The provider descriptor (zeta.json) of an atlas computation: a pure function of the frozen configuration. */
export function atlasDescriptor(config: AtlasConfig, common: Record<string, unknown>, configSha256: string): Record<string, unknown> {
  const governed = { schema: "riemann-governed-job/v1", purpose: "computation", configSha256 };
  if (config.kind === "zeta-domain") {
    return { schema: ATLAS_JOB_SCHEMA[config.kind], ...common, sigma: [...config.sigma], t: [...config.t], width: config.width, height: config.height, errorThreshold: config.errorThreshold, governed };
  }
  if (config.kind === "hardy-z") return { schema: ATLAS_JOB_SCHEMA[config.kind], ...common, t: [...config.t], samples: config.samples, governed };
  if (config.kind === "key-space-certificate") return { schema: ATLAS_JOB_SCHEMA[config.kind], ...common, setId: config.setId, governed };
  if (config.kind === "key-space-toy") return { schema: ATLAS_JOB_SCHEMA[config.kind], ...common, p: config.p, family: config.family, maxKeys: config.maxKeys, governed };
  return { schema: ATLAS_JOB_SCHEMA[config.kind], ...common, xMax: config.xMax, samples: config.samples, governed };
}

// ---------------------------------------------------------------------------------------------------------------
// Report verification (structural, against the frozen configuration and the records)

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Json : null);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sameJson = (a: unknown, b: unknown): boolean => { try { return canonicalJson(a) === canonicalJson(b); } catch { return false; } };

/**
 * The first problem with an atlas report, or null. `records` are the parsed canonical records in order (their schema,
 * digest and count were already checked against the report's `records` block by the caller).
 */
export function atlasReportProblem(config: AtlasConfig, report: Json, records: readonly Json[]): string | null {
  const descriptor = obj(report.descriptor);
  if (!descriptor || descriptor.schema !== ATLAS_JOB_SCHEMA[config.kind]) return "descriptor";
  const outcome = String(report.outcome);
  if (outcome !== "completed" && outcome !== "truncated") return "outcome";
  const truncated = outcome === "truncated";
  const summary = obj(report.summary);
  if (!summary) return "summary";
  if (config.kind === "key-space-toy") return keySpaceToyProblem(config, descriptor, summary, records, truncated);
  const planned = atlasPlannedRecords(config);
  if (records.length > planned || (!truncated && records.length !== planned)) return "record_count";
  if (config.kind === "key-space-certificate") return keySpaceCertificateProblem(config, descriptor, summary, records, truncated);

  if (config.kind === "zeta-domain") {
    if (!sameJson(descriptor.sigma, config.sigma) || !sameJson(descriptor.t, config.t) || descriptor.width !== config.width || descriptor.height !== config.height
      || descriptor.errorThreshold !== config.errorThreshold) return "descriptor";
    let maxError = 0;
    let over = 0;
    let pole: number | null = null;
    for (let j = 0; j < records.length; j++) {
      const r = records[j];
      if (r.row !== j || r.t !== gridCoordinate(config.t[0], config.t[1], config.height, j)) return "domain_row";
      const re = r.re; const im = r.im; const err = r.err;
      if (!Array.isArray(re) || !Array.isArray(im) || !Array.isArray(err) || re.length !== config.width || im.length !== config.width || err.length !== config.width) return "domain_row";
      for (let i = 0; i < config.width; i++) {
        const isPole = gridCoordinate(config.sigma[0], config.sigma[1], config.width, i) === 1 && r.t === 0;
        if (isPole) {
          if (re[i] !== null || im[i] !== null || err[i] !== null) return "domain_pole";
          pole = j * config.width + i;
          continue;
        }
        if (!num(re[i]) || !num(im[i]) || !num(err[i]) || (err[i] as number) < 0) return "domain_cell";
        if ((err[i] as number) > maxError) maxError = err[i] as number;
        if ((err[i] as number) > config.errorThreshold) over++;
      }
    }
    if (summary.rowsComputed !== records.length || summary.maxError !== maxError || summary.cellsOverErrorThreshold !== over || summary.poleIndex !== pole
      || summary.errorThreshold !== config.errorThreshold) return "summary";
    return null;
  }

  if (config.kind === "hardy-z") {
    if (!sameJson(descriptor.t, config.t) || descriptor.samples !== config.samples) return "descriptor";
    for (let i = 0; i < records.length; i++) {
      const s = records[i];
      if (s.index !== i || s.t !== gridCoordinate(config.t[0], config.t[1], config.samples, i) || !num(s.z) || !num(s.err) || (s.err as number) < 0
        || (s.method !== "euler-maclaurin" && s.method !== "riemann-siegel")) return "hardy_sample";
    }
    const zeros = report.zeros;
    if (!Array.isArray(zeros)) return "hardy_zeros";
    const lastT = records.length ? records[records.length - 1].t as number : config.t[0];
    let previous = -Infinity;
    for (let k = 0; k < zeros.length; k++) {
      const z = obj(zeros[k]);
      if (!z || z.index !== k || !num(z.lo) || !num(z.hi) || !num(z.t) || typeof z.separated !== "boolean") return "hardy_zeros";
      const lo = z.lo as number; const hi = z.hi as number; const t = z.t as number;
      if (!(lo <= t && t <= hi && lo >= config.t[0] && hi <= lastT && lo >= previous)) return "hardy_zeros";
      previous = hi;
    }
    if (summary.samples !== records.length || summary.zerosFound !== zeros.length || summary.unseparated !== zeros.filter((z) => obj(z)?.separated === false).length) return "summary";
    return null;
  }

  if (descriptor.xMax !== config.xMax || descriptor.samples !== config.samples) return "descriptor";
  const points = logSpacedPoints(config.xMax, config.samples);
  let previousPi = 0;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.index !== i || r.x !== points[i] || !Number.isSafeInteger(r.pi) || (r.pi as number) < previousPi) return "prime_row";
    previousPi = r.pi as number;
    for (const k of ["li", "liErr", "r", "rErr", "psiLo", "psiHi", "piMinusLi", "piMinusR"]) if (!num(r[k])) return "prime_row";
    if (!((r.psiLo as number) <= (r.psiHi as number)) || (r.liErr as number) < 0 || (r.rErr as number) < 0) return "prime_row";
    const inScope = (r.x as number) >= 74; // integer x ≥ 73.2
    if (inScope) {
      if (!num(r.bandLo) || !num(r.bandHi) || !((r.bandLo as number) <= (r.bandHi as number))) return "prime_band";
      if (!["contained", "violated", "indeterminate"].includes(String(r.schoenfeld))) return "prime_band";
    } else if (r.bandLo !== null || r.bandHi !== null || r.schoenfeld !== "out_of_scope") return "prime_band";
  }
  if (summary.rows !== records.length) return "summary";
  return null;
}

const DECIMAL = /^(0|[1-9][0-9]*)$/;
const decimalOrNull = (v: unknown): boolean => v === null || (typeof v === "string" && DECIMAL.test(v));

/**
 * A key-space certificate report, RE-DERIVED: the server recomputes the set's certificate from the committed registry
 * (cheap, exact) and requires every level record and every summary value to be exactly that.
 */
function keySpaceCertificateProblem(config: KeySpaceCertificateConfig, descriptor: Json, summary: Json, records: readonly Json[], truncated: boolean): string | null {
  if (descriptor.setId !== config.setId) return "descriptor";
  const expected = publishedCertificate(config.setId);
  if (!expected) return "descriptor";
  for (let k = 0; k < records.length; k++) {
    const r = records[k];
    const lv = expected.levels[k];
    if (!lv || r.level !== k || !decimalOrNull(r.value) || r.value !== (lv.value === null ? null : lv.value.toString()) || r.block !== lv.block) return "key_level";
  }
  if (truncated) return null;
  const want: Record<string, unknown> = {
    setId: expected.setId, scheme: expected.scheme, variant: expected.variant, pBits: expected.pBits, pMod8: expected.pMod8, nKeyed: expected.nKeyed,
    keyCount: expected.keyCount, log2Keys: expected.log2Keys, W: expected.W, log2W: expected.log2W, log2Bound: expected.log2Bound, marginBits: expected.marginBits,
    certified: expected.certified, level: expected.level, agreesWithRecord: expected.agreesWithRecord,
  };
  for (const [key, value] of Object.entries(want)) if (summary[key] !== value) return "summary";
  return null;
}

/**
 * A toy key-space report: the certificate and the key count re-derived exactly; the colliding classes structurally
 * (each a reduced form of discriminant −4p shared by two or more distinct keys of the set) and summed into the summary.
 */
function keySpaceToyProblem(config: KeySpaceToyConfig, descriptor: Json, summary: Json, records: readonly Json[], truncated: boolean): string | null {
  if (descriptor.p !== config.p || descriptor.family !== config.family || descriptor.maxKeys !== config.maxKeys) return "descriptor";
  const blocks = toyFamilyBlocks(config.p, config.family);
  if (!blocks) return "descriptor";
  const keys = Number(keyCount(blocks));
  const cert = keySpaceCertificateOf(blocks);
  const margin = certifiedMargin(BigInt(config.p), cert.W);
  if (summary.keys !== keys || summary.W !== cert.W.toString() || summary.level !== cert.level || summary.certified !== margin.certified
    || summary.marginBits !== margin.marginBits || summary.log2W !== margin.log2W || summary.log2Bound !== margin.log2Bound) return "summary";
  const D = -B4 * BigInt(config.p);
  let pairs = 0;
  let violations = 0;
  let members = 0;
  let minN: bigint | null = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const form = r.form;
    const list = r.members;
    if (r.index !== i || !Array.isArray(form) || form.length !== 3 || !form.every((x) => Number.isSafeInteger(x)) || !Array.isArray(list) || list.length < 2) return "key_collision";
    const [a, b, c] = (form as number[]).map((x) => BigInt(x));
    if (b * b - B4 * a * c !== D || !(-a < b && b <= a && a <= c) || (a === c && b < B0)) return "key_collision";
    const seen = new Set<string>();
    for (const m of list) {
      if (!Array.isArray(m) || !isKey(blocks, m as number[])) return "key_collision";
      const k = (m as number[]).join(",");
      if (seen.has(k)) return "key_collision";
      seen.add(k);
    }
    const n = list.length;
    // A class whose pairs were not compared (the pair cap) has no least norm; only a capped run may carry one.
    const uncompared = r.minPairNorm === null && summary.stoppedBy === "pair_cap";
    if (r.pairs !== (n * (n - 1)) / 2 || !Number.isSafeInteger(r.violations) || (r.violations as number) < 0
      || !(uncompared || (typeof r.minPairNorm === "string" && DECIMAL.test(r.minPairNorm)))) return "key_collision";
    pairs += (n * (n - 1)) / 2;
    violations += r.violations as number;
    members += n;
    if (typeof r.minPairNorm === "string") {
      const nv = BigInt(r.minPairNorm);
      if (minN === null || nv < minN) minN = nv;
    }
  }
  if (summary.collidingPairs !== pairs || summary.violations !== violations || summary.minCollisionN !== (minN === null ? null : minN.toString())) return "summary";
  if (!Number.isSafeInteger(summary.keysPlaced) || (summary.keysPlaced as number) > keys || members > (summary.keysPlaced as number)) return "summary";
  if (!truncated && (summary.keysPlaced !== keys || summary.classes !== keys - (members - records.length))) return "summary";
  if (summary.classNumber !== null && (!Number.isSafeInteger(summary.classNumber) || (summary.classes as number) > (summary.classNumber as number))) return "summary";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Layers and atlas summaries (from verified records only)

export function atlasLayer(config: AtlasConfig, report: Json, records: readonly Json[]): Record<string, unknown> {
  if (config.kind === "zeta-domain") {
    const re: (number | null)[] = []; const im: (number | null)[] = []; const err: (number | null)[] = [];
    for (const r of records) {
      for (const v of r.re as (number | null)[]) re.push(v);
      for (const v of r.im as (number | null)[]) im.push(v);
      for (const v of r.err as (number | null)[]) err.push(v);
    }
    const summary = obj(report.summary)!;
    return {
      kind: "zeta-domain", width: config.width, height: records.length, sigma: [...config.sigma], t: [...config.t],
      rowOrder: "row 0 is t.min; column 0 is sigma.min; endpoints included", poleIndex: summary.poleIndex ?? null,
      re, im, err,
    };
  }
  if (config.kind === "hardy-z") {
    return {
      kind: "hardy-z",
      samples: records.map((s) => ({ t: s.t, z: s.z, err: s.err, method: s.method })),
      zeros: (report.zeros as Json[]).map((z) => ({ lo: z.lo, hi: z.hi, t: z.t, separated: z.separated })),
    };
  }
  if (config.kind === "key-space-certificate") {
    return { kind: "key-space-certificate", ...keySpaceCertificateSummary(report), W: obj(report.summary)?.W ?? null, levels: records.map((r) => ({ level: r.level, value: r.value, block: r.block })) };
  }
  if (config.kind === "key-space-toy") {
    return { kind: "key-space-toy", ...keySpaceToySummary(report), collisions: records.map((r) => ({ form: r.form, members: r.members, minPairNorm: r.minPairNorm, violations: r.violations })) };
  }
  return {
    kind: "prime-counting",
    rows: records.map((r) => ({ x: r.x, pi: r.pi, li: r.li, r: r.r, psiLo: r.psiLo, psiHi: r.psiHi, bandLo: r.bandLo, bandHi: r.bandHi })),
  };
}

export function atlasSummary(config: AtlasConfig, report: Json, recordCount: number): Record<string, unknown> {
  const summary = obj(report.summary) ?? {};
  if (config.kind === "zeta-domain") {
    return { sigma: [...config.sigma], t: [...config.t], width: config.width, height: config.height, maxError: summary.maxError ?? null, cellsOverErrorThreshold: summary.cellsOverErrorThreshold ?? null };
  }
  if (config.kind === "hardy-z") return { t: [...config.t], samples: recordCount, zeroCount: summary.zerosFound ?? null };
  if (config.kind === "key-space-certificate") return keySpaceCertificateSummary(report);
  if (config.kind === "key-space-toy") return keySpaceToySummary(report);
  return { xMax: config.xMax, samples: recordCount };
}

const KEY_CERT_SUMMARY = ["setId", "scheme", "variant", "pBits", "pMod8", "nKeyed", "keyCount", "log2Keys", "log2W", "log2Bound", "marginBits", "certified", "level", "agreesWithRecord", "recordedRun"] as const;
const KEY_TOY_SUMMARY = ["p", "family", "ells", "keys", "keysPlaced", "classes", "classNumber", "collidingPairs", "violations", "minCollisionN", "W", "log2W", "log2Bound", "marginBits", "certified", "level"] as const;

/** A verified key-space certificate's headline values (W itself is in the layer and the report, not repeated here). */
function keySpaceCertificateSummary(report: Json): Record<string, unknown> {
  const s = obj(report.summary) ?? {};
  return { ...Object.fromEntries(KEY_CERT_SUMMARY.map((k) => [k, s[k] ?? null])), outcome: report.outcome ?? null };
}

function keySpaceToySummary(report: Json): Record<string, unknown> {
  const s = obj(report.summary) ?? {};
  return { ...Object.fromEntries(KEY_TOY_SUMMARY.map((k) => [k, s[k] ?? null])), outcome: report.outcome ?? null };
}

/** A zero computation's N(T) checks from its verified report, in the atlas's shape: ok only when nothing mismatched and N(T) resolved. */
export function zeroCountChecks(report: Json): { T: number; formulaN: number; foundN: number; ok: boolean }[] {
  const counts = obj(report.counts);
  const checks = Array.isArray(counts?.checks) ? (counts!.checks as unknown[]) : [];
  return checks.flatMap((entry) => {
    const c = obj(entry);
    const formula = obj(c?.formula);
    if (!c || !num(c.T) || !num(formula?.N) || !num(c.found)) return [];
    return [{ T: c.T as number, formulaN: formula!.N as number, foundN: c.found as number, ok: c.mismatch === 0 && formula!.unresolved === false }];
  });
}

/**
 * The full zero list of a COMPLETED zeta-zero computation (GET /api/riemann/atlas/layers/[runId]), built from its
 * VERIFIED records exactly as stored: every zero's index, ordinate and estimated uncertainty, and the run's N(T)
 * checks. /atlas/computed serves only the first 100; this is the whole run (at most 10,000 zeros).
 */
export function zeroListLayer(report: Json, records: readonly Json[]): Record<string, unknown> {
  return {
    kind: "zeta-zeros",
    zeros: records.map((z) => ({ index: z.index, t: z.t, uncertainty: z.uncertainty })),
    countChecks: zeroCountChecks(report),
  };
}

/** Up to four real numbers from a verified atlas report, for the results list. */
export function atlasHeadline(lane: AtlasLane, report: Json): { label: string; value: number; unit: string }[] {
  const s = obj(report.summary) ?? {};
  const out: { label: string; value: number; unit: string }[] = [];
  const add = (label: string, value: unknown, unit: string) => { if (num(value)) out.push({ label, value, unit }); };
  if (lane === "zeta-domain") {
    add("Cells", s.cellsComputed, "cells"); add("Largest error bound", s.maxError, "absolute"); add("Cells over threshold", s.cellsOverErrorThreshold, "cells");
  } else if (lane === "hardy-z") {
    add("Samples", s.samples, "samples"); add("Sign-change brackets", s.zerosFound, "zeros");
    const expected = obj(s.expected); add("Riemann–von Mangoldt count", expected?.count, "zeros");
    add("Largest error estimate", s.maxError, "absolute");
  } else if (lane === "key-space-certificate") {
    add("Margin log₂(p + 4) − log₂ W", s.marginBits, "bits"); add("Keyed primes", s.nKeyed, "primes"); add("log₂ of the key count", s.log2Keys, "bits");
    add("2-adic level", s.level, "level");
  } else if (lane === "key-space-toy") {
    add("Keys", s.keys, "keys"); add("Classes reached", s.classes, "classes"); add("Colliding pairs", s.collidingPairs, "pairs");
    add("Pairs below p + 4", s.violations, "pairs");
  } else {
    add("Points", s.rows, "points"); add("π(xMax)", s.piAtXMax, "primes"); add("Largest |π − li|", s.maxAbsPiMinusLi, "primes");
    const sch = obj(s.schoenfeld); add("Schoenfeld violations", sch?.violated, "points");
  }
  return out.slice(0, 4);
}

/** The additive capabilities entry for the atlas computations (and the two key-space computations, 2026-12-03). */
export function atlasCapabilities(enabled: boolean, reason: string | null) {
  const state = { available: enabled, reason: enabled ? null : reason };
  return {
    keySpaceCertificate: { ...state, limits: { sets: keySpaceSetIds().length } },
    keySpaceToy: { ...state, limits: { maxKeys: TOY_MAX_KEYS, primes: toyPanel().map((t) => t.p) } },
    zetaDomain: { ...state, limits: { sigma: [DOMAIN_LIMITS.sigmaMin, DOMAIN_LIMITS.sigmaMax], tAbsMax: DOMAIN_LIMITS.tAbsMax, minSide: DOMAIN_LIMITS.minSide, maxSide: DOMAIN_LIMITS.maxSide, maxCells: DOMAIN_LIMITS.maxCells, errorThreshold: DOMAIN_ERROR_THRESHOLD, functionalEquation: false } },
    hardyZ: { ...state, limits: { t: [HARDY_LIMITS.tMin, HARDY_LIMITS.tMax], minSamples: HARDY_LIMITS.minSamples, maxSamples: HARDY_LIMITS.maxSamples } },
    primeCounting: { ...state, limits: { minXMax: String(PRIME_COUNTING_LIMITS.xMin), maxXMax: String(PRIME_COUNTING_LIMITS.xMax), minSamples: PRIME_COUNTING_LIMITS.minSamples, maxSamples: PRIME_COUNTING_LIMITS.maxSamples } },
  };
}
