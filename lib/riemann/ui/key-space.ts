/**
 * THE KEY-SPACE QUESTION IN THE LAB (H-CRYPTO-2 / H-ZK-4, 2026-12-03): the browser's side. Pure and browser-safe.
 *
 *  - The live sketch runs the Lab's own engine (lib/riemann/research/atlas/key-space.ts: reduced forms of discriminant
 *    −4p, the closed-form certificate) on small toy primes in the reader's browser. It is a sketch, never a record.
 *  - The governed requests (POST /api/riemann/computations, kinds "key-space-toy" and "key-space-certificate") and the
 *    readings of their VERIFIED results from GET /api/riemann/atlas/computed and /atlas/layers/[runId].
 *  - The RECORDED offline table (lib/riemann/research/key-space-recorded.ts, run qual-80e1f2d8 on the DGX Spark): always
 *    labelled recorded/offline, never shown as measured here.
 * Injectivity is not hardness, not uniform sampling and not a post-quantum security level; every view says so.
 */

import {
  certificate, certifiedMargin, classNumber, composeForms, formKey, keyCount, primeForm, reducedForms, toyFamilyBlocks, toyKeySpace, toyPanel,
  type Form,
} from "@/lib/riemann/research/atlas/key-space";
import { RECORDED_KEY_SPACE_ROWS, type RecordedKeySpaceRow } from "@/lib/riemann/research/key-space-recorded";
import type { KeySpaceCertificateRequest, KeySpaceToyRequest } from "@/lib/riemann/ui/atlas";
import type { KeySpaceCertificateLimits, KeySpaceToyLimits } from "@/lib/riemann/ui/view-model";

// ── The verified results (GET /api/riemann/atlas/computed and /atlas/layers/[runId]) ──────────────────────────────

export interface KeySpaceCertificateSummary {
  readonly runId: string;
  readonly completedAt: string | null;
  readonly setId: string;
  readonly scheme: string | null;
  readonly variant: string | null;
  readonly pBits: number | null;
  readonly nKeyed: number | null;
  readonly log2Keys: number | null;
  readonly log2W: number | null;
  readonly log2Bound: number | null;
  readonly marginBits: number | null;
  readonly certified: boolean | null;
  readonly level: number | null;
  readonly agreesWithRecord: boolean | null;
  readonly recordedRun: string | null;
}

export interface KeySpaceToySummary {
  readonly runId: string;
  readonly completedAt: string | null;
  readonly p: number;
  readonly family: string;
  readonly keys: number | null;
  readonly classes: number | null;
  readonly classNumber: number | null;
  readonly collidingPairs: number | null;
  readonly violations: number | null;
  readonly minCollisionN: string | null;
  readonly W: string | null;
  readonly log2W: number | null;
  readonly log2Bound: number | null;
  readonly marginBits: number | null;
  readonly certified: boolean | null;
}

export interface KeySpaceLayers {
  readonly certificate: KeySpaceCertificateSummary | null;
  readonly toy: KeySpaceToySummary | null;
}

export const NO_KEY_SPACE_LAYERS: KeySpaceLayers = Object.freeze({ certificate: null, toy: null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const dec = (v: unknown): string | null => (typeof v === "string" && DECIMAL.test(v) ? v : null);

export function parseKeySpaceCertificate(value: unknown): KeySpaceCertificateSummary | null {
  const r = rec(value);
  if (!r || typeof r.runId !== "string" || !UUID.test(r.runId) || typeof r.setId !== "string") return null;
  return {
    runId: r.runId, completedAt: str(r.completedAt), setId: r.setId, scheme: str(r.scheme), variant: str(r.variant), pBits: num(r.pBits), nKeyed: num(r.nKeyed),
    log2Keys: num(r.log2Keys), log2W: num(r.log2W), log2Bound: num(r.log2Bound), marginBits: num(r.marginBits), certified: bool(r.certified), level: num(r.level),
    agreesWithRecord: bool(r.agreesWithRecord), recordedRun: str(r.recordedRun),
  };
}

export function parseKeySpaceToy(value: unknown): KeySpaceToySummary | null {
  const r = rec(value);
  if (!r || typeof r.runId !== "string" || !UUID.test(r.runId) || !Number.isSafeInteger(r.p) || typeof r.family !== "string") return null;
  return {
    runId: r.runId, completedAt: str(r.completedAt), p: r.p as number, family: r.family, keys: num(r.keys), classes: num(r.classes), classNumber: num(r.classNumber),
    collidingPairs: num(r.collidingPairs), violations: num(r.violations), minCollisionN: dec(r.minCollisionN), W: dec(r.W), log2W: num(r.log2W), log2Bound: num(r.log2Bound),
    marginBits: num(r.marginBits), certified: bool(r.certified),
  };
}

/** The two key-space members of GET /api/riemann/atlas/computed (absent on an older server: null each). */
export function parseKeySpaceLayers(body: unknown): KeySpaceLayers {
  const r = rec(body) ?? {};
  return { certificate: parseKeySpaceCertificate(r.keySpaceCertificate), toy: parseKeySpaceToy(r.keySpaceToy) };
}

/** One verified certificate layer (GET /api/riemann/atlas/layers/[runId]): the set, W and how it compares with the record. */
export interface KeySpaceCertificateLayer extends Omit<KeySpaceCertificateSummary, "completedAt"> { readonly W: string | null }

export function parseKeySpaceCertificateLayer(body: unknown): KeySpaceCertificateLayer | null {
  const layer = rec(rec(body)?.layer);
  if (!layer || layer.kind !== "key-space-certificate") return null;
  const summary = parseKeySpaceCertificate(layer);
  if (!summary) return null;
  return { ...summary, W: dec(layer.W) };
}

// ── The governed requests ────────────────────────────────────────────────────────────────────────────────────────

type Built<T> = { ok: true; request: T } | { ok: false; problem: string };

export function buildKeySpaceToyRequest(limits: KeySpaceToyLimits | null, p: number, family: string): Built<KeySpaceToyRequest> {
  if (!limits) return { ok: false, problem: "The server did not state the toy key-space computation's limits." };
  if (!limits.primes.includes(p)) return { ok: false, problem: `p = ${p} is not one of the toy primes this server offers.` };
  const blocks = toyFamilyBlocks(p, family);
  if (!blocks) return { ok: false, problem: `${family} is not a key-set family of p = ${p}.` };
  const keys = Number(keyCount(blocks));
  if (keys > limits.maxKeys) return { ok: false, problem: `${family} at p = ${p} has ${keys.toLocaleString("en-US")} keys; the server places at most ${limits.maxKeys.toLocaleString("en-US")}.` };
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "key-space-toy", p, family } };
}

export function buildKeySpaceCertificateRequest(limits: KeySpaceCertificateLimits | null, setId: string): Built<KeySpaceCertificateRequest> {
  if (!limits) return { ok: false, problem: "The server did not state the key-space certificate computation's limits." };
  const row = RECORDED_KEY_SPACE_ROWS.find((r) => r.id === setId);
  if (!row || (row.status !== "CERTIFIED" && row.status !== "NOT_CERTIFIED")) return { ok: false, problem: "That parameter set was not evaluated by the recorded run, so the server does not hold its blocks." };
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "key-space-certificate", setId } };
}

// ── The live sketch (in the reader's browser, never recorded) ────────────────────────────────────────────────────

/** The toy primes the sketch offers: panel T's n = 3 and n = 4 primes (class groups of at most a few hundred classes). */
export const SKETCH_PRIMES: readonly number[] = toyPanel().filter((t) => t.n <= 4).map((t) => t.p);
export const SKETCH_DEFAULT_PRIME = 3359;

/** The key-set shapes the sketch offers, with plain words (each a panel-T family, so the same set the server runs). */
export const SKETCH_FAMILIES: readonly { readonly family: string; readonly label: string; readonly words: string }[] = [
  { family: "{-1,+1}", label: "±1", words: "every exponent is −1 or +1 (the dCSIDH style)" },
  { family: "box[-1,1]", label: "−1 … 1", words: "every exponent is −1, 0 or +1" },
  { family: "[0,2]", label: "0 … 2", words: "every exponent is 0, 1 or 2" },
  { family: "S(2)", label: "−2, 0, 2", words: "every exponent is −2, 0 or +2" },
  { family: "box[-2,2]", label: "−2 … 2", words: "every exponent is from −2 to +2 (a small CSIDH box)" },
  { family: "ball r=2", label: "2 steps", words: "at most 2 steps in total across all primes (a CTIDH-style ball)" },
  { family: "ball r=3", label: "3 steps", words: "at most 3 steps in total (a CTIDH-style ball)" },
  { family: "wombat<=2", label: "2 primes ±1", words: "at most 2 primes used, each ±1 (a WOMBat-style set)" },
];
export const SKETCH_DEFAULT_FAMILY = "box[-2,2]";
/** The browser sketch's own bound (the governed run goes to 20,000 keys). */
export const SKETCH_MAX_KEYS = 2500;

export interface KeySketch {
  readonly p: number;
  readonly family: string;
  readonly ells: readonly number[];
  readonly keys: number;
  readonly classNumber: number;
  readonly classesHit: number;
  readonly collidingPairs: number;
  readonly violations: number;
  readonly minCollisionN: bigint | null;
  readonly W: bigint;
  readonly bound: bigint;
  readonly certified: boolean;
  readonly log2W: number;
  readonly log2Bound: number;
  /** Every class, laid out as cosets of the subgroup generated by the first prime's class: `ring` and `slot` of `size`. */
  readonly layout: readonly { readonly ring: number; readonly slot: number; readonly size: number; readonly keys: number }[];
  readonly rings: number;
  /** An example colliding pair (two keys and their difference's norm), when any. */
  readonly example: { readonly a: readonly number[]; readonly b: readonly number[]; readonly norm: bigint } | null;
}

/** The sketch: keys of a small toy set placed on the classes of Z[√−p], drawn as rings of cosets. Null when too large. */
export function keySketch(p: number, family: string): KeySketch | null {
  const blocks = toyFamilyBlocks(p, family);
  if (!blocks || p > 1_000_000 || Number(keyCount(blocks)) > SKETCH_MAX_KEYS) return null;
  const r = toyKeySpace(p, family, { maxKeys: SKETCH_MAX_KEYS, withAssignment: true });
  const P = BigInt(p);
  const D = -BigInt(4) * P;
  const forms = reducedForms(p);
  const step = primeForm(P, r.ells[0]);
  const place = new Map<string, { ring: number; slot: number }>();
  const sizes: number[] = [];
  for (const g of forms) {
    if (place.has(formKey(g))) continue;
    const ring = sizes.length;
    let h: Form = g;
    let slot = 0;
    do { place.set(formKey(h), { ring, slot }); h = composeForms(h, step, D); slot += 1; } while (formKey(h) !== formKey(g) && slot <= forms.length);
    sizes.push(slot);
  }
  const counts = new Map<string, number>();
  r.assignment!.forEach((index) => { const key = formKey(r.classOrder![index]); counts.set(key, (counts.get(key) ?? 0) + 1); });
  const layout = forms.map((f) => { const at = place.get(formKey(f))!; return { ring: at.ring, slot: at.slot, size: sizes[at.ring], keys: counts.get(formKey(f)) ?? 0 }; });
  let example: KeySketch["example"] = null;
  for (const c of r.colliding) {
    if (c.minPairNorm === null) continue;
    if (!example || c.minPairNorm < example.norm) example = { a: c.members[0], b: c.members[1], norm: c.minPairNorm };
  }
  // The example pair: the class's least-norm pair is not necessarily its first two members; find it exactly.
  if (example) {
    const cls = r.colliding.find((c) => c.minPairNorm === example!.norm)!;
    outer: for (let i = 0; i < cls.members.length; i += 1) {
      for (let j = i + 1; j < cls.members.length; j += 1) {
        const v = cls.members[i].map((x, k) => x - cls.members[j][k]);
        let kmin = Infinity;
        for (const x of v) if (x) { let y = Math.abs(x); let t = 0; while (y % 2 === 0) { y /= 2; t += 1; } kmin = Math.min(kmin, t); }
        let n = BigInt(1);
        v.forEach((x, k) => { if (x) n *= BigInt(r.ells[k]) ** BigInt(Math.abs(x) / 2 ** kmin); });
        if (n === example.norm) { example = { a: cls.members[i], b: cls.members[j], norm: n }; break outer; }
      }
    }
  }
  return {
    p, family, ells: r.ells, keys: r.keys, classNumber: forms.length, classesHit: r.classes, collidingPairs: r.collidingPairs, violations: r.violations,
    minCollisionN: r.minCollisionN, W: r.certificate.W, bound: r.margin.bound, certified: r.margin.certified, log2W: r.margin.log2W, log2Bound: r.margin.log2Bound,
    layout, rings: sizes.length, example,
  };
}

export { certificate, certifiedMargin, classNumber };

// ── The recorded offline table (run qual-80e1f2d8) ───────────────────────────────────────────────────────────────

export const RECORDED_FAMILIES: readonly { readonly id: string; readonly label: string; readonly match: (row: RecordedKeySpaceRow) => boolean }[] = [
  { id: "all", label: "All", match: () => true },
  { id: "csidh", label: "CSIDH", match: (r) => r.family === "CSIDH" },
  { id: "ctidh", label: "CTIDH", match: (r) => r.family === "CTIDH" },
  { id: "campos", label: "Campos et al. 2023", match: (r) => r.family.startsWith("high-security CSIDH") },
  { id: "dctidh", label: "dCTIDH", match: (r) => r.family === "dCTIDH" },
  { id: "hardened", label: "Hardened CTIDH", match: (r) => r.family === "Hardened CTIDH" },
  { id: "sqale", label: "SQALE", match: (r) => r.family === "SQALE" },
];

/** The recorded rows of one family filter, the evaluated ones first by p size, then the rows the run could not evaluate. */
export function recordedRows(filter: string): RecordedKeySpaceRow[] {
  const match = RECORDED_FAMILIES.find((f) => f.id === filter)?.match ?? (() => true);
  return RECORDED_KEY_SPACE_ROWS.filter(match);
}

const BUCKETS = [512, 1024, 1792, 2048, 3072, 4096, 5120, 6144, 8192, 9216] as const;
export const P_SIZE_BUCKETS: readonly number[] = BUCKETS;

function bucketOf(bits: number): number {
  let best: number = BUCKETS[0];
  for (const b of BUCKETS) if (Math.abs(b - bits) < Math.abs(best - bits)) best = b;
  return best;
}

/** Key-set styles across p sizes: for each style and size, the recorded margins (min … max) in bits. */
export const KEY_STYLES: readonly { readonly id: string; readonly label: string; readonly match: (row: RecordedKeySpaceRow) => boolean }[] = [
  { id: "box", label: "Box [−m, m] (CSIDH)", match: (r) => r.variant === "box" },
  { id: "ball", label: "1-norm balls (CTIDH, CTIDH builds)", match: (r) => r.variant === "CTIDH" || r.variant === "CTIDH build" },
  { id: "pm1", label: "{−1, +1} (dCSIDH)", match: (r) => r.variant === "dCSIDH {-1,+1}" },
  { id: "wombat", label: "WOMBat (dCTIDH, Hardened)", match: (r) => r.variant.startsWith("WOMBat") },
  { id: "df1", label: "SQALE dummy-free S(1)", match: (r) => r.variant === "SQALE df/m1" },
  { id: "wd11", label: "SQALE MCR [0, 1]", match: (r) => r.variant === "SQALE wd1/m1" },
  { id: "wd21", label: "SQALE OAYT [−1, 1]", match: (r) => r.variant === "SQALE wd2/m1" },
];

export interface StyleCell { readonly min: number; readonly max: number; readonly sets: number }

export function styleComparison(): { readonly style: string; readonly label: string; readonly cells: Readonly<Record<number, StyleCell | null>> }[] {
  return KEY_STYLES.map((style) => {
    const cells: Record<number, StyleCell | null> = Object.fromEntries(BUCKETS.map((b) => [b, null]));
    for (const row of RECORDED_KEY_SPACE_ROWS) {
      if (!style.match(row) || row.marginBits === null) continue;
      const b = bucketOf(row.pBits);
      const cell = cells[b];
      cells[b] = cell ? { min: Math.min(cell.min, row.marginBits), max: Math.max(cell.max, row.marginBits), sets: cell.sets + 1 } : { min: row.marginBits, max: row.marginBits, sets: 1 };
    }
    return { style: style.id, label: style.label, cells };
  }).filter((s) => Object.values(s.cells).some((c) => c !== null));
}

/** A margin in bits, signed and rounded for a table cell. */
export function marginWords(bits: number): string {
  const r = Math.round(bits);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toLocaleString("en-US")}`;
}

/** Representative published sets for Discover's "check a published set" (plain words; the exact id is in the request). */
export const DISCOVER_PUBLISHED_SETS: readonly { readonly setId: string; readonly label: string }[] = [
  { setId: "CSIDH-512 :: box", label: "CSIDH-512 (the original, 512-bit prime)" },
  { setId: "p2048 (secsidh 2047m1l226) :: dCSIDH {-1,+1}", label: "dCSIDH with ±1 keys (2048-bit prime)" },
  { setId: "dCTIDH-2048-194 :: WOMBat exact-M", label: "dCTIDH-2048-194 (2048-bit prime)" },
  { setId: "SQALE CSIDH-2048 :: SQALE df/m1", label: "SQALE, dummy-free, 2048-bit prime" },
];
