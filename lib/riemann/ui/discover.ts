/**
 * DISCOVER (the Riemann Lab's default view, 2026-12-02): nine guided questions (the ninth, keys, 2026-12-03) for someone who is not (yet) a
 * mathematician. This module is pure and browser-safe: the guide list, the live sketches each guide draws while the
 * reader moves a slider, and the plain readings of the results the Lab's existing governed runs recorded.
 *
 * NO SECOND ENGINE. A live sketch calls the Lab's own operators (the prime sieve of research/arith/psi.ts, ζ by
 * Euler–Maclaurin and Hardy's Z(t) of research/zeta) in the reader's browser on a small, bounded range, and is always
 * labelled as a sketch drawn in this browser, never as a recorded computation. A measured result is only ever read
 * from a governed run (the existing computation, pack, restore and custom-experiment routes) that this installation
 * completed. Published reference values (lib/riemann/sources/reference-data.ts) are named as published wherever shown.
 */

import { primesUpTo } from "@/lib/riemann/research/arith/psi";
import { zetaEM } from "@/lib/riemann/research/zeta/euler-maclaurin";
import { hardyZ } from "@/lib/riemann/research/zeta/hardy";
import { PRIME_COUNTS } from "@/lib/riemann/sources/reference-data";
import { smoothZeroCount, decadeRows, type PrimeLayer, type ZeroList } from "@/lib/riemann/ui/atlas-layers";
import { customOperator, type OperatorSpec } from "@/lib/riemann/custom-research";
import { defaultCriteria, defaultParameters, emptyForm, type CustomForm } from "@/lib/riemann/ui/custom-flow";
import type { RunRecord } from "@/lib/riemann/ui/view-model";
import { DEFAULT_GUIDE, GUIDE_IDS, type GuideId } from "@/lib/riemann/ui/links";

// ── The guides ───────────────────────────────────────────────────────────────────────────────────────────────────

export { DEFAULT_GUIDE, GUIDE_IDS, type GuideId };

export interface Guide {
  readonly id: GuideId;
  /** The rail's short name. */
  readonly short: string;
  /** The question, in ordinary words. */
  readonly question: string;
  /** Why it matters, in one or two sentences. */
  readonly why: string;
  /** A one-glyph mark for the rail (decorative). */
  readonly glyph: string;
}

export const GUIDES: readonly Guide[] = [
  {
    id: "primes", short: "Prime numbers", glyph: "π",
    question: "How are the prime numbers spread out?",
    why: "Primes are the numbers that cannot be split into smaller whole factors: 2, 3, 5, 7, 11… They look scattered at random, yet how many there are below any point follows a surprisingly smooth law. That law is where the Riemann zeta function enters.",
  },
  {
    id: "zeta", short: "The zeta function", glyph: "ζ",
    question: "What is the Riemann zeta function?",
    why: "Add up 1, ½ˢ, ⅓ˢ, ¼ˢ, … forever and you get ζ(s). Euler showed this sum secretly encodes every prime; Riemann extended it to complex numbers, where its behaviour controls how the primes are spread.",
  },
  {
    id: "zeros", short: "Its zeros", glyph: "ρ",
    question: "Where does the zeta function equal zero?",
    why: "Besides some easy zeros, ζ has infinitely many “nontrivial” zeros. The Riemann Hypothesis says all of them sit on one vertical line, real part ½. It is one of the most famous unsolved problems in mathematics.",
  },
  {
    id: "predictions", short: "Predicting primes", glyph: "li",
    question: "How well can a formula predict how many primes there are?",
    why: "Simple formulas guess the number of primes below x. Some guesses are far better than others, and how small their error stays is exactly what the Riemann Hypothesis would decide.",
  },
  {
    id: "compression", short: "Compression", glyph: "⇲",
    question: "How much can a piece of data be squeezed?",
    why: "Compression finds repetition and structure and writes it more briefly. How much it saves depends on the data, and measuring that honestly is the first step before testing any new idea, including ideas inspired by number theory.",
  },
  {
    id: "roundtrip", short: "Exact round trip", glyph: "⟲",
    question: "Can I compress a file and get exactly the same file back?",
    why: "A compressed file is only useful if every byte comes back unchanged. Here you pack a real file, restore it, and check its fingerprint, a SHA-256 digest that changes if a single bit differs.",
  },
  {
    id: "claims", short: "Claims and proofs", glyph: "⊢",
    question: "What is actually known, and how do we know it?",
    why: "A computation over a finite range can support a statement; only a proof settles it. Every claim here shows who says it is true, what kind of evidence stands behind it, and what this installation checked itself.",
  },
  {
    id: "keys", short: "Secret keys", glyph: "cl",
    question: "Can two secret keys give the same public key?",
    why: "In CSIDH-style cryptography a secret key is a list of small whole numbers, one per prime, and the public key is a curve reached by walking a class group with them. If two different secret keys reached the same curve, the count of possible keys would be smaller than it looks. A simple size test, the norm budget, can prove that this never happens.",
  },
  {
    id: "design", short: "Your own experiment", glyph: "?",
    question: "Can I test a question of my own?",
    why: "Pick a statement about primes, choose how far to check it, and the Lab runs a fair, recorded test: the design is frozen before it runs, so the result cannot be bent after the fact.",
  },
];

export function guideOf(id: string | null | undefined): Guide {
  return GUIDES.find((guide) => guide.id === id) ?? GUIDES[0];
}

export function isGuideId(value: unknown): value is GuideId {
  return typeof value === "string" && (GUIDE_IDS as readonly string[]).includes(value);
}

// ── Live sketches (in the reader's browser, never recorded) ──────────────────────────────────────────────────────

/** The sketch's words, shown beside every live drawing. */
export const SKETCH_NOTE = "Live sketch: drawn in your browser as you move the controls. It is not a recorded computation.";

/** Slider positions on a log scale: 10^(min…max) in `steps` steps, each rounded to a readable number. */
export function logStops(minExp: number, maxExp: number, perDecade = 4): number[] {
  const out: number[] = [];
  for (let i = 0; i <= (maxExp - minExp) * perDecade; i += 1) {
    const raw = Math.pow(10, minExp + i / perDecade);
    const p = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
    out.push(Math.round(raw / p) * p);
  }
  return [...new Set(out)];
}

export const PRIME_SKETCH_STOPS = logStops(2, 6);
export const PRIME_SKETCH_DEFAULT = 10000;

export interface PrimeSketch {
  readonly limit: number;
  readonly count: number;
  /** The first primes (at most 40), for the number strip. */
  readonly first: readonly number[];
  /** π(x) as a staircase, thinned to at most `points` corners, from x = 2 to the limit. */
  readonly staircase: readonly (readonly [number, number])[];
  /** x / ln x at the same x positions (the simplest prediction). */
  readonly guess: readonly (readonly [number, number])[];
  readonly largestGap: { readonly gap: number; readonly after: number } | null;
  /** The average distance between neighbouring primes up to the limit, and ln(limit) beside it. */
  readonly meanGap: number | null;
  readonly logLimit: number;
}

/** π(x) up to `limit` (2 … 10⁶) by the Lab's own sieve, thinned for drawing. */
export function primeSketch(limit: number, points = 240): PrimeSketch {
  const n = Math.max(2, Math.min(1_000_000, Math.floor(limit)));
  const primes = primesUpTo(n);
  const stair: [number, number][] = [];
  const guess: [number, number][] = [];
  const step = Math.max(1, Math.ceil(primes.length / points));
  for (let i = 0; i < primes.length; i += step) stair.push([primes[i], i + 1]);
  if (primes.length && stair[stair.length - 1][0] !== primes[primes.length - 1]) stair.push([primes[primes.length - 1], primes.length]);
  stair.push([n, primes.length]);
  for (let k = 1; k <= points; k += 1) {
    const x = 2 + ((n - 2) * k) / points;
    guess.push([x, x / Math.log(x)]);
  }
  let largestGap: PrimeSketch["largestGap"] = null;
  for (let i = 1; i < primes.length; i += 1) {
    const gap = primes[i] - primes[i - 1];
    if (!largestGap || gap > largestGap.gap) largestGap = { gap, after: primes[i - 1] };
  }
  return {
    limit: n, count: primes.length, first: primes.slice(0, 40), staircase: stair, guess, largestGap,
    meanGap: primes.length > 1 ? (primes[primes.length - 1] - primes[0]) / (primes.length - 1) : null, logLimit: Math.log(n),
  };
}

export interface ZetaSumSketch {
  readonly s: number;
  /** Partial sums 1 + 2⁻ˢ + … + n⁻ˢ for n = 1 … terms. */
  readonly sums: readonly number[];
  /** ζ(s) itself (Euler–Maclaurin, the Lab's evaluator), or null at s ≤ 1 where the sum has no finite value. */
  readonly limit: number | null;
}

/** The defining sum of ζ(s) for real s, term by term, beside its value (s from 1 to 4). */
export function zetaSumSketch(s: number, terms = 60): ZetaSumSketch {
  const sums: number[] = [];
  let total = 0;
  for (let n = 1; n <= terms; n += 1) { total += Math.pow(n, -s); sums.push(total); }
  return { s, sums, limit: s > 1 ? zetaEM(s, 0).re : null };
}

export interface HardySketch {
  readonly t1: number;
  readonly samples: readonly (readonly [number, number])[];
  /** Where Z(t) changes sign: each is a zero of ζ on the line Re(s) = ½ (located to the sample spacing). */
  readonly crossings: readonly number[];
  /** The smooth part of the zero count N(T) at T = t1: about how many zeros lie below height t1. */
  readonly expected: number;
}

/** Hardy's Z(t) on 0 < t ≤ t1 (t1 ≤ 120) at `samples` points, by the Lab's own Z(t) evaluator. */
export function hardySketch(t1: number, samples = 480): HardySketch {
  const top = Math.max(5, Math.min(120, t1));
  const out: [number, number][] = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = 0.5 + ((top - 0.5) * i) / samples;
    out.push([t, hardyZ(t).z]);
  }
  const crossings: number[] = [];
  for (let i = 1; i < out.length; i += 1) {
    const [ta, za] = out[i - 1]; const [tb, zb] = out[i];
    if (za === 0 || za * zb < 0) crossings.push(za === 0 ? ta : ta + ((tb - ta) * Math.abs(za)) / (Math.abs(za) + Math.abs(zb)));
  }
  return { t1: top, samples: out, crossings, expected: smoothZeroCount(top) };
}

// ── Reading what this installation measured ──────────────────────────────────────────────────────────────────────

export interface PrimeReading {
  readonly x: number;
  readonly pi: number;
  /** "1 in every n numbers is prime" near x. */
  readonly oneIn: number;
  readonly guess: number;
  readonly li: number;
  readonly r: number;
  /** The published π(10ⁿ) when x is exactly 10ⁿ, else null; `agrees` is exact equality. */
  readonly published: { readonly count: string; readonly agrees: boolean } | null;
}

/** The measured π(x) nearest each power of ten, with the three predictions and the published count beside it. */
export function primeReadings(layer: PrimeLayer): PrimeReading[] {
  if (!layer.rows.length) return [];
  return decadeRows(layer).map((row) => {
    const exponent = Math.round(Math.log10(row.x));
    const ref = Math.pow(10, exponent) === row.x ? PRIME_COUNTS.values.find((value) => value.exponent === exponent) ?? null : null;
    return {
      x: row.x, pi: row.pi, oneIn: row.pi > 0 ? row.x / row.pi : NaN, guess: row.x / Math.log(row.x), li: row.li, r: row.r,
      published: ref ? { count: ref.count, agrees: ref.count === String(row.pi) } : null,
    };
  });
}

/** The relative error of a prediction, as a signed percentage with sensible digits. */
export function percentError(predicted: number, actual: number): string {
  if (!(actual > 0)) return "—";
  const pct = (100 * (predicted - actual)) / actual;
  const digits = Math.abs(pct) >= 10 ? 1 : Math.abs(pct) >= 0.1 ? 2 : 4;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(digits)} %`;
}

export interface ZeroReading {
  readonly count: number;
  readonly highest: number | null;
  readonly firstFew: readonly { readonly index: number; readonly t: number }[];
  readonly checks: number;
  readonly checksAgree: number;
}

export function zeroReading(list: ZeroList): ZeroReading {
  const zeros = list.zeros;
  return {
    count: zeros.length,
    highest: zeros.length ? zeros[zeros.length - 1].t : null,
    firstFew: zeros.slice(0, 6).map((zero) => ({ index: zero.index, t: zero.t })),
    checks: list.countChecks.length,
    checksAgree: list.countChecks.filter((check) => check.ok).length,
  };
}

export type RoundTripVerdict =
  | { readonly state: "identical"; readonly sha256: string }
  | { readonly state: "different"; readonly source: string; readonly restored: string }
  | { readonly state: "unknown"; readonly reason: string };

/** Whether a restore run returned exactly the bytes its pack run started from: equal SHA-256 digests, nothing else. */
export function roundTrip(pack: Pick<RunRecord, "input"> | null, restore: Pick<RunRecord, "state" | "output"> | null): RoundTripVerdict {
  const source = pack?.input?.sha256 ?? null;
  if (!source) return { state: "unknown", reason: "The pack run does not report its source fingerprint." };
  if (!restore || restore.state !== "completed") return { state: "unknown", reason: "The restore has not completed." };
  const restored = restore.output?.sha256 ?? null;
  if (!restored) return { state: "unknown", reason: "The restore run reports no restored file." };
  return restored === source ? { state: "identical", sha256: source } : { state: "different", source, restored };
}

// ── Your own experiment: plain starting points on the registered operators ───────────────────────────────────────

export interface DesignTemplate {
  readonly operatorId: OperatorSpec["operatorId"];
  /** The question in ordinary words. */
  readonly question: string;
  /** What the operator checks, in ordinary words. */
  readonly plain: string;
  /** The one parameter the guide lets the reader move (the operator's own, with its own bounds). */
  readonly parameter: string;
  readonly parameterWords: string;
  /** What "the criterion holds" means here. */
  readonly holds: string;
  readonly slug: string;
}

export const DESIGN_TEMPLATES: readonly DesignTemplate[] = [
  {
    operatorId: "H-GAP-1", slug: "gap", parameter: "exhaustiveLimit", parameterWords: "Check every number x up to",
    question: "Is there always a prime soon after any number?",
    plain: "For every x in the range, find the next prime and check it arrives inside the window (22/25)·√x·log x that the Riemann Hypothesis would guarantee.",
    holds: "No x in the range has to wait longer than the window.",
  },
  {
    operatorId: "H-NQR-1", slug: "nqr", parameter: "exhaustiveLimit", parameterWords: "Check every prime q up to",
    question: "Is the smallest “non-square” remainder always small?",
    plain: "For every prime q, find the smallest number that is not a perfect square modulo q, and check it stays below (log q)², the bound the Generalized Riemann Hypothesis would guarantee.",
    holds: "Every prime in the range has its smallest non-square below (log q)².",
  },
  {
    operatorId: "H-APR-1", slug: "apr", parameter: "exhaustiveLimit", parameterWords: "Check every modulus q up to",
    question: "Does every remainder class contain a small prime?",
    plain: "For every q and every remainder a that shares no factor with q, find the first prime in a, a + q, a + 2q, … and check it stays below (φ(q)·log q)², a bound conditional on the Generalized Riemann Hypothesis.",
    holds: "Every class in the range has a prime below the bound.",
  },
  {
    operatorId: "H-PRIM-1", slug: "prim", parameter: "perClassPerBand", parameterWords: "Numbers tested per kind and size",
    question: "Can a fast primality test be trusted?",
    plain: "Miller’s test, run with every base below 2·ln²n, is deterministic if the Generalized Riemann Hypothesis holds. Here it is checked against established truth on primes, random odd numbers and deliberately tricky composites.",
    holds: "The fast test never disagrees with the established answer.",
  },
  {
    operatorId: "H-ARITH-1", slug: "arith", parameter: "prec", parameterWords: "Interval precision (bits)",
    question: "Does the prime-power sum ψ(x) stay inside the band the Riemann Hypothesis predicts?",
    plain: "Compute ψ(x) exactly by sieve at the development checkpoints, and check each value lies inside Schoenfeld’s band x ± √x·log²x/(8π), which holds for every x ≥ 73.2 if and only if RH is true.",
    holds: "Every checkpoint lies inside the band.",
  },
];

export function designTemplate(operatorId: string): DesignTemplate {
  return DESIGN_TEMPLATES.find((template) => template.operatorId === operatorId) ?? DESIGN_TEMPLATES[0];
}

/** The parameter spec the guide's slider moves, with its own bounds and default. */
export function designParameter(template: DesignTemplate): { readonly min: number; readonly max: number; readonly defaultValue: number; readonly label: string } | null {
  const spec = customOperator(template.operatorId)?.parameters.find((p) => p.name === template.parameter && p.kind === "integer");
  if (!spec) return null;
  return { min: spec.min, max: spec.max, defaultValue: Number(spec.defaultValue), label: spec.label };
}

/** A U- hypothesis id for a guided design: the template's slug and a short random tag (unique per freeze). */
export function designId(template: DesignTemplate, tag: string): string {
  const clean = tag.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "x";
  return `U-discover-${template.slug}-${clean}`;
}

/**
 * The full custom-research form a guided design stands for: the registered operator, its defaults with the one moved
 * parameter, the operator's default criteria (no violations; the stop-ratio rule where the operator records one), the
 * default budget and seed. Exactly what the Experiments designer would build from the same choices.
 */
export function designForm(template: DesignTemplate, value: number, words: { readonly id: string; readonly title: string; readonly statement: string }): CustomForm {
  const base = emptyForm();
  const { parameters, bands } = defaultParameters(template.operatorId);
  return {
    ...base,
    id: words.id, title: words.title, statement: words.statement,
    method: "operator", operatorId: template.operatorId,
    parameters: { ...parameters, [template.parameter]: String(Math.round(value)) }, bands,
    criteria: defaultCriteria("operator", template.operatorId),
  };
}
