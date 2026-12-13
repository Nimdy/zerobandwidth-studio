/**
 * PER-LANE CHART DATA FROM A RUN'S OWN REPORT. Pure and browser-safe; nothing here fetches and nothing is invented:
 * every plotted value is a field of the report (or the frozen H-CMP-2 rule applied to the report's own trials, the
 * same code the server's verdict uses), and a value the report does not carry is absent — no point is drawn for it.
 *
 *  - compression (riemann-bench-report/v1): per-file dumbbells baseline → candidate with H-CMP-2's (B) allowance, the
 *    size-against-time Pareto frontier over complete arms, encode/decode latency with p95 whiskers and sample counts,
 *    and the paired bootstrap forest. Incomplete arms are listed, never plotted.
 *  - H-ARITH-1: enclosure width against the exact control per decade, contained/violated counts.
 *  - H-PRIM-1: per method and bit length, the RANGE of per-class median times (never a median of medians) and the
 *    correctness counts per band.
 *  - H-SPEC-1: per family, every basis at its development-selected configuration and the ζ basis' rank; a negative
 *    result's explanation is written from those numbers.
 *  - H-NQR-1, H-GAP-1, H-APR-1 (riemann-conseq-report/v1): per group, where the search stopped as a share of the
 *    certified bound (largest and mean), and the secondary bound's ratio.
 */

import { evaluateHCmp2, H_CMP_2_RULE } from "@/lib/riemann/benchmarks/h-cmp-2";
import type { TrialRecord } from "@/lib/riemann/benchmarks/trial";
import { armLabel } from "@/lib/riemann/ui/bench";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The report object of a GET /runs/[id]/report body (bare or under `report`). */
export function reportObject(body: unknown): Json | null {
  const outer = obj(body);
  return obj(outer?.report) ?? outer;
}

/** The artifact id at the end of a bench fileId ("pcm-wav/<uuid>"), or null. */
export function fileArtifactId(fileId: string): string | null {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(fileId);
  return m ? m[1] : null;
}

/** A short arm name for a chart axis: "adaptive.v1/pcm", "zstd L3", "raw/v1". */
export function shortArm(armId: string): string {
  const research = /^research:(.+)\+zstd\/v1@(\d+)$/.exec(armId);
  if (research) return research[1];
  const zstd = /^zstd\/v1@(\d+)$/.exec(armId);
  if (zstd) return `zstd L${zstd[1]}`;
  return armId;
}

// ── Compression ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface ArmPoint {
  readonly armId: string;
  readonly label: string;
  readonly baseline: boolean;
  readonly candidate: boolean;
  readonly research: boolean;
  /** Complete artifact bytes ÷ input bytes over every file (totals.sizeFraction, else out/in). */
  readonly sizeFraction: number;
  readonly outputBytes: number;
  readonly encodeMedianNs: number;
  readonly encodeP95Ns: number;
  readonly decodeMedianNs: number;
  readonly decodeP95Ns: number;
  readonly samples: number;
  readonly tailReliable: boolean;
  readonly onFrontier: boolean;
}

export interface FilePair {
  readonly fileId: string;
  readonly artifactId: string | null;
  readonly inputBytes: number;
  readonly baselineBytes: number;
  readonly candidateBytes: number;
  /** H-CMP-2 (B) allowance max(⌈Z/100⌉, 64), when the rule applies to this report; else null. */
  readonly allowanceBytes: number | null;
  readonly within: boolean | null;
}

export interface ForestRow { readonly armId: string; readonly label: string; readonly estimate: number; readonly low: number; readonly high: number; readonly groups: number; readonly candidate: boolean }

export interface CompressionCharts {
  readonly baselineArmId: string | null;
  readonly candidateArmId: string | null;
  readonly arms: readonly ArmPoint[];
  readonly incomplete: readonly { readonly armId: string; readonly reasons: readonly string[] }[];
  readonly files: readonly FilePair[];
  readonly forest: readonly ForestRow[];
  readonly confidence: number | null;
  readonly bootstrapIterations: number | null;
  /** The frozen H-CMP-2 rule over this report's trials, when the report is an H-CMP-2 qualification set. */
  readonly hcmp2: ReturnType<typeof evaluateHCmp2> | null;
  readonly fileCount: number;
  readonly purpose: string | null;
}

/**
 * Pareto frontier over (size, time), both minimised: a point is on the frontier when no other point is at most as large
 * AND at most as slow with one strictly better. Returned in time order.
 */
export function paretoFrontier<T extends { readonly x: number; readonly y: number }>(points: readonly T[]): T[] {
  const frontier = points.filter((p) => !points.some((q) => q !== p && q.x <= p.x && q.y <= p.y && (q.x < p.x || q.y < p.y)));
  return [...frontier].sort((a, b) => a.x - b.x || a.y - b.y);
}

function candidateOf(armIds: readonly string[], hypothesisId: string | null): string | null {
  if (hypothesisId === "H-CMP-2" || armIds.includes(H_CMP_2_RULE.candidateArm)) return armIds.includes(H_CMP_2_RULE.candidateArm) ? H_CMP_2_RULE.candidateArm : null;
  return null;
}

/** Chart data for a riemann-bench-report/v1; null for anything else. */
export function compressionCharts(body: unknown, hypothesisId: string | null = null): CompressionCharts | null {
  const report = reportObject(body);
  if (!report || report.schema !== "riemann-bench-report/v1") return null;
  const derived = obj(report.derived);
  const recipe = obj(report.recipe);
  const baselineArmId = str(recipe?.baselineArmId);
  const armsRaw = arr(derived?.arms).map(obj).filter((a): a is Json => a !== null && typeof a.armId === "string");
  const candidateArmId = candidateOf(armsRaw.map((a) => a.armId as string), hypothesisId);
  const incomplete = armsRaw.filter((a) => a.complete !== true).map((a) => ({ armId: a.armId as string, reasons: arr(a.incompleteReasons).filter((x): x is string => typeof x === "string") }));
  const raw = armsRaw.filter((a) => a.complete === true).flatMap((a) => {
    const totals = obj(a.totals);
    const timing = obj(a.timing);
    const out = num(totals?.outputBytes);
    const input = num(totals?.inputBytes);
    const enc = obj(timing?.encodeNs);
    const dec = obj(timing?.decodeNs);
    const sizeFraction = num(totals?.sizeFraction) ?? (out !== null && input ? out / input : null);
    const em = num(enc?.median);
    if (out === null || sizeFraction === null || em === null) return [];
    const armId = a.armId as string;
    return [{
      armId, label: shortArm(armId), baseline: armId === baselineArmId, candidate: armId === candidateArmId, research: armId.startsWith("research:"),
      sizeFraction, outputBytes: out, encodeMedianNs: em, encodeP95Ns: num(enc?.p95) ?? em, decodeMedianNs: num(dec?.median) ?? 0, decodeP95Ns: num(dec?.p95) ?? num(dec?.median) ?? 0,
      samples: num(timing?.samples) ?? 0, tailReliable: timing?.tailReliable === true,
    }];
  });
  const frontierIds = new Set(paretoFrontier(raw.map((p) => ({ ...p, x: p.encodeMedianNs, y: p.sizeFraction }))).map((p) => p.armId));
  const arms: ArmPoint[] = raw.map((p) => ({ ...p, onFrontier: frontierIds.has(p.armId) })).sort((a, b) => a.sizeFraction - b.sizeFraction);

  const trials = arr(report.trials) as TrialRecord[];
  const datasetPurpose = str(obj(report.dataset)?.purpose);
  const splits = arr(obj(report.dataset)?.splits).filter((s): s is string => typeof s === "string");
  const hcmp2 = candidateArmId === H_CMP_2_RULE.candidateArm && trials.length > 0 && splits.includes(H_CMP_2_RULE.split) ? evaluateHCmp2(trials) : null;

  const compareTo = candidateArmId ?? arms.find((a) => !a.baseline)?.armId ?? null;
  const perFile = (armId: string | null) => new Map(arr(armsRaw.find((a) => a.armId === armId)?.perFile).map(obj).filter((f): f is Json => f !== null && typeof f.fileId === "string").map((f) => [f.fileId as string, f]));
  const base = perFile(baselineArmId);
  const cand = perFile(compareTo);
  const ruled = new Map((hcmp2?.files ?? []).map((f) => [f.fileId, f]));
  const files: FilePair[] = [...base.keys()].flatMap((fileId) => {
    const b = base.get(fileId);
    const c = cand.get(fileId);
    const bb = num(b?.outputBytes);
    const cb = num(c?.outputBytes);
    if (bb === null || cb === null) return [];
    const rule = ruled.get(fileId);
    return [{ fileId, artifactId: fileArtifactId(fileId), inputBytes: num(b?.inputBytes) ?? 0, baselineBytes: bb, candidateBytes: cb, allowanceBytes: rule ? rule.allowanceBytes : null, within: rule ? rule.withinWorstCase : null }];
  }).sort((a, b) => a.inputBytes - b.inputBytes);

  const forest: ForestRow[] = arr(derived?.paired).map(obj).flatMap((p) => {
    const size = obj(p?.size);
    const e = num(size?.estimate);
    const lo = num(size?.low);
    const hi = num(size?.high);
    if (!p || p.status !== "computed" || e === null || lo === null || hi === null || typeof p.armId !== "string") return [];
    return [{ armId: p.armId, label: shortArm(p.armId), estimate: e, low: lo, high: hi, groups: num(size?.groups) ?? 0, candidate: p.armId === candidateArmId }];
  }).sort((a, b) => a.estimate - b.estimate);

  return {
    baselineArmId, candidateArmId: compareTo, arms, incomplete, files, forest,
    confidence: num(recipe?.confidence), bootstrapIterations: num(recipe?.bootstrapIterations), hcmp2,
    fileCount: arr(derived?.fileIds).length, purpose: datasetPurpose,
  };
}

/** One arm's label in full words, for an inspector line. */
export const armWords = armLabel;

// ── H-ARITH-1 ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ArithCharts {
  readonly widths: readonly { readonly x: number; readonly candidate: number; readonly control: number | null }[];
  readonly contained: number | null;
  readonly violated: number | null;
  readonly outOfScope: number | null;
  readonly checkpointsRun: number | null;
  readonly firstFailure: string | null;
}

export function arithCharts(body: unknown): ArithCharts | null {
  const report = reportObject(body);
  const summary = obj(report?.summary);
  if (!report || !summary || !Array.isArray(summary.widthsAtDecades)) return null;
  const verdicts = obj(summary.verdicts) ?? {};
  const count = (keys: string[]) => { let total: number | null = null; for (const key of keys) { const n = num(verdicts[key]); if (n !== null) total = (total ?? 0) + n; } return total; };
  return {
    widths: arr(summary.widthsAtDecades).map(obj).flatMap((w) => {
      const x = num(w?.x);
      const c = num(w?.candidateWidthApprox);
      return x !== null && c !== null ? [{ x, candidate: c, control: num(w?.controlWidthUpper) }] : [];
    }).sort((a, b) => a.x - b.x),
    contained: Object.keys(verdicts).length ? count(["contained", "certified_contains"]) ?? 0 : null,
    violated: Object.keys(verdicts).length ? count(["violated", "certified_violates", "excluded"]) ?? 0 : null,
    outOfScope: count(["out_of_scope"]),
    checkpointsRun: num(summary.checkpointsRun),
    firstFailure: summary.firstFailure === null || summary.firstFailure === undefined ? null : String(summary.firstFailure),
  };
}

// ── H-PRIM-1 ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PrimSeries { readonly method: string; readonly points: readonly { readonly band: number; readonly low: number; readonly high: number; readonly classes: number }[] }
export interface PrimBand { readonly band: number; readonly trials: number; readonly correct: number; readonly incorrect: number; readonly refused: number; readonly answered: number }
export interface PrimCharts { readonly series: readonly PrimSeries[]; readonly bands: readonly PrimBand[]; readonly failures: number | null; readonly trialsRun: number | null }

/** Per method and band, the range [min, max] of the per-class median times as recorded — never a median of medians. */
export function primCharts(body: unknown): PrimCharts | null {
  const report = reportObject(body);
  const summary = obj(report?.summary);
  if (!summary || !Array.isArray(summary.cells)) return null;
  const cells = arr(summary.cells).map(obj).filter((c): c is Json => c !== null && num(c.band) !== null);
  const byMethod = new Map<string, Map<number, number[]>>();
  const bands = new Map<number, PrimBand>();
  for (const c of cells) {
    const band = num(c.band) as number;
    const tally = bands.get(band) ?? { band, trials: 0, correct: 0, incorrect: 0, refused: 0, answered: 0 };
    const trials = tally.trials + (num(c.trials) ?? 0);
    let { correct, incorrect, refused, answered } = tally;
    for (const [method, raw] of Object.entries(obj(c.byMethod) ?? {})) {
      const s = obj(raw) ?? {};
      const median = num(s.medianTimeNs);
      if (median !== null && median > 0) {
        const m = byMethod.get(method) ?? new Map<number, number[]>();
        m.set(band, [...(m.get(band) ?? []), median]);
        byMethod.set(method, m);
      }
      correct += num(s.correct) ?? 0; incorrect += num(s.incorrect) ?? 0; refused += num(s.refused) ?? 0; answered += num(s.answered) ?? 0;
    }
    bands.set(band, { band, trials, correct, incorrect, refused, answered });
  }
  const series: PrimSeries[] = [...byMethod.entries()].map(([method, m]) => ({
    method,
    points: [...m.entries()].map(([band, medians]) => ({ band, low: Math.min(...medians), high: Math.max(...medians), classes: medians.length })).sort((a, b) => a.band - b.band),
  })).sort((a, b) => a.method.localeCompare(b.method));
  return { series, bands: [...bands.values()].sort((a, b) => a.band - b.band), failures: num(summary.failures), trialsRun: num(summary.trialsRun) };
}

// ── H-SPEC-1 ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SpectralFamily {
  readonly family: string;
  readonly designedControl: boolean;
  readonly bases: readonly { readonly basis: string; readonly ratio: number; readonly bytes: number }[];
  /** 1 = fewest development bytes among the bases; null when the ζ basis was not selected for this family. */
  readonly zetaRank: number | null;
  readonly basisCount: number;
  readonly best: { readonly basis: string; readonly ratio: number } | null;
}
export interface SpectralCharts {
  readonly families: readonly SpectralFamily[];
  readonly hypothesisResult: string | null;
  readonly heldOutTrials: number | null;
  readonly developmentTrials: number | null;
  readonly explanation: readonly string[];
}

/** Every basis per family at its development-selected configuration (bytes ÷ input bytes), the ζ rank, and why. */
export function spectralCharts(body: unknown): SpectralCharts | null {
  const report = reportObject(body);
  const summary = obj(report?.summary);
  if (!summary || !Array.isArray(summary.selections)) return null;
  const designed = new Set(arr(obj(summary.protocol)?.designedControls).filter((x): x is string => typeof x === "string"));
  const byFamily = new Map<string, { basis: string; ratio: number; bytes: number }[]>();
  for (const s of arr(summary.selections).map(obj)) {
    const family = str(s?.family);
    const basis = str(s?.basis);
    const bytes = num(s?.developmentBytes);
    const input = num(s?.developmentInputBytes);
    if (!family || !basis || bytes === null || !input) continue;
    byFamily.set(family, [...(byFamily.get(family) ?? []), { basis, ratio: bytes / input, bytes }]);
  }
  const families: SpectralFamily[] = [...byFamily.entries()].map(([family, list]) => {
    const bases = [...list].sort((a, b) => a.ratio - b.ratio);
    const zi = bases.findIndex((b) => b.basis === "zeta");
    return { family, designedControl: designed.has(family), bases, zetaRank: zi >= 0 ? zi + 1 : null, basisCount: bases.length, best: bases[0] ? { basis: bases[0].basis, ratio: bases[0].ratio } : null };
  }).sort((a, b) => Number(a.designedControl) - Number(b.designedControl) || a.family.localeCompare(b.family));
  const heldOutTrials = num(obj(summary.heldOut)?.trials);
  const developmentTrials = num(obj(summary.development)?.trials);
  const result = str(summary.hypothesisResult);
  return { families, hypothesisResult: result, heldOutTrials, developmentTrials, explanation: spectralExplanation(families, result, heldOutTrials) };
}

/** The negative or positive reading of H-SPEC-1, written only from its numbers. */
export function spectralExplanation(families: readonly SpectralFamily[], result: string | null, heldOutTrials: number | null): string[] {
  const natural = families.filter((f) => !f.designedControl && f.zetaRank !== null);
  const controls = families.filter((f) => f.designedControl && f.zetaRank !== null);
  const lines: string[] = [];
  if (natural.length) {
    const ranks = natural.map((f) => f.zetaRank as number);
    const best = natural.filter((f) => f.zetaRank === 1).length;
    const winners = new Map<string, number>();
    for (const f of natural) if (f.best && f.best.basis !== "zeta") winners.set(f.best.basis, (winners.get(f.best.basis) ?? 0) + 1);
    const lo = Math.min(...ranks);
    const hi = Math.max(...ranks);
    const of = natural[0].basisCount;
    lines.push(best === 0
      ? `On the ${natural.length} families not built from ζ, the ζ-ordinate basis ranks ${lo === hi ? `${lo}` : `between ${lo} and ${hi}`} of ${of} at its own best development setting and is never the best; the fewest bytes went to ${[...winners.entries()].map(([basis, n]) => `${basis} (${n})`).join(", ")}.`
      : `The ζ-ordinate basis is the best on ${best} of the ${natural.length} families not built from ζ (ranks ${lo}–${hi} of ${of}).`);
  }
  for (const f of controls) {
    lines.push(f.zetaRank === 1
      ? `It is best only on ${f.family}, the positive control whose signal is made of those frequencies: the instrument can see a ζ advantage when one exists.`
      : `On ${f.family}, the positive control built from those frequencies, it ranks ${f.zetaRank} of ${f.basisCount} — the instrument did not show the advantage it was built to show.`);
  }
  if (result === "inconclusive") lines.push(`The frozen verdict needs one held-out pass at matched (k, B); ${heldOutTrials === 0 || heldOutTrials === null ? "it has not run (0 held-out trials)" : `${heldOutTrials} held-out trials ran without a decision`}, so the result is inconclusive, not refuted.`);
  else if (result) lines.push(`The frozen verdict over the held-out pass: ${result.replace(/_/g, " ")}.`);
  lines.push("Zero locations carry no predictive value by themselves — this is an RH-inspired heuristic, not a consequence of RH.");
  return lines;
}

// ── P08 follow-ons (H-NQR-1, H-GAP-1, H-APR-1) ────────────────────────────────────────────────────────────────────

export interface ConseqGroup {
  readonly group: string;
  readonly instances: number;
  readonly maxRatio: number;
  readonly meanRatio: number | null;
  readonly controlRatio: number | null;
  readonly failures: number;
}
export interface ConseqCharts {
  readonly groups: readonly ConseqGroup[];
  readonly instances: number | null;
  readonly failures: number | null;
  readonly boundLabel: string | null;
  readonly controlBoundLabel: string | null;
  readonly observedLabel: string | null;
}

/** Per group of a riemann-conseq-report: the largest and mean stop ÷ certified bound, as the report records them. */
export function conseqCharts(body: unknown): ConseqCharts | null {
  const report = reportObject(body);
  const summary = obj(report?.summary);
  if (!report || report.schema !== "riemann-conseq-report/v1" || !summary) return null;
  const verdicts = obj(summary.verdicts);
  const fails = (v: Json | null) => (v ? (num(v.bound_violated) ?? 0) + (num(v.method_disagreement) ?? 0) : 0);
  return {
    groups: arr(summary.groups).map(obj).flatMap((g) => {
      const maxRatio = num(g?.maxRatioApprox);
      const instances = num(g?.instances);
      return g && maxRatio !== null && maxRatio > 0 && instances !== null
        ? [{ group: String(g.group), instances, maxRatio, meanRatio: num(g.meanRatioApprox), controlRatio: num(g.maxControlRatioApprox), failures: fails(obj(g.verdicts)) }]
        : [];
    }),
    instances: num(summary.instances),
    failures: verdicts ? fails(verdicts) : null,
    boundLabel: str(summary.boundLabel),
    controlBoundLabel: str(summary.controlBoundLabel),
    observedLabel: str(summary.observedLabel),
  };
}
