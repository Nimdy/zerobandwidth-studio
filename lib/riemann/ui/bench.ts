/**
 * Riemann Lab data and benchmark view models: pure, browser-safe readings of the artifact, fixture, dataset,
 * experiment and report routes, plus the exact request bodies the page sends. Nothing here fetches.
 *
 * Held here because each is a way the page could overstate a result:
 *  - an incomplete arm has no totals, no timing and no comparison — its outcome counts and reasons are shown instead;
 *  - a paired interval that includes 1 reads "No conclusion", and one that excludes it is still phrased as a
 *    finding "on this dataset revision", never as a winner or a general speedup;
 *  - a missing number is "Not measured", never 0, in the page and in the CSV (an empty cell);
 *  - the CSV is built from the report's own raw trial records, one row per planned trial, failures included.
 * Shapes follow the frozen API agreed with the backend integrator (2026-12-01) and riemann-bench-report/v1
 * (lib/riemann/benchmarks/report.ts, imported for its types only).
 */

import { RIEMANN_API_VERSION, isCount, isSha256, isUuid, toCount } from "@/lib/riemann/contracts";
import type { ArmDerived, BenchReport, PairedDerived } from "@/lib/riemann/benchmarks/report";
import type { TrialRecord } from "@/lib/riemann/benchmarks/trial";
import { NOT_MEASURED, formatByteDelta, formatBytes, formatBytesShort, formatWhen } from "@/lib/riemann/ui/view-model";

// ── Server artifacts ────────────────────────────────────────────────────────────────────────────────────────────

export interface ServerArtifact {
  readonly artifactId: string;
  readonly sha256: string;
  readonly byteLength: string;
  readonly kind: string;
  readonly owner: string;
  readonly createdAt: string | null;
  readonly label: string | null;
  /** The server's provenance record, as sent (a fixture's generator, seed and family; an upload's origin). */
  readonly provenance: Readonly<Record<string, unknown>> | null;
}

export interface ArtifactPage { readonly items: ServerArtifact[]; readonly nextCursor: string | null }

export function parseServerArtifact(value: unknown): ServerArtifact | null {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const ref = record && "artifact" in record && record.artifact && typeof record.artifact === "object" ? (record.artifact as Record<string, unknown>) : record;
  if (!ref || !isUuid(ref.artifactId) || !isSha256(ref.sha256) || !isCount(ref.byteLength)) return null;
  return {
    artifactId: ref.artifactId,
    sha256: ref.sha256,
    byteLength: ref.byteLength,
    kind: typeof ref.kind === "string" ? ref.kind : "opaque-source",
    owner: typeof ref.owner === "string" ? ref.owner : "riemann",
    createdAt: typeof ref.createdAt === "string" ? ref.createdAt : null,
    label: typeof ref.label === "string" && ref.label.trim() ? ref.label : null,
    provenance: ref.provenance && typeof ref.provenance === "object" && !Array.isArray(ref.provenance) ? (ref.provenance as Record<string, unknown>) : null,
  };
}

export function parseArtifactPage(body: unknown): ArtifactPage {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const items = Array.isArray(record.items) ? record.items.map(parseServerArtifact).filter((item): item is ServerArtifact => item !== null) : [];
  return { items, nextCursor: typeof record.nextCursor === "string" && record.nextCursor ? record.nextCursor : null };
}

function provenanceText(provenance: ServerArtifact["provenance"], key: string): string | null {
  const value = provenance?.[key];
  return typeof value === "string" && value.trim() ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

/**
 * The family a dataset entry records for this artifact: its recorded family, else its fixture generator's family (from
 * the generator list), else "synthetic" for a fixture whose generator is not listed, else "uploaded".
 */
export function artifactFamily(artifact: Pick<ServerArtifact, "provenance">, generatorFamilies?: ReadonlyMap<string, string>): string {
  const recorded = provenanceText(artifact.provenance, "family");
  if (recorded) return recorded;
  const generator = provenanceText(artifact.provenance, "generatorId");
  if (generator) return generatorFamilies?.get(generator) ?? "synthetic";
  return "uploaded";
}

export function generatorFamilies(generators: readonly FixtureGenerator[]): ReadonlyMap<string, string> {
  return new Map(generators.map((generator) => [generator.generatorId, generator.family]));
}

/** A one-line description of where an artifact came from, from the server's own provenance fields. */
export function describeProvenance(artifact: Pick<ServerArtifact, "provenance" | "createdAt">): string {
  const generator = provenanceText(artifact.provenance, "generatorId");
  const parts: string[] = [];
  if (generator) {
    const version = provenanceText(artifact.provenance, "generatorVersion") ?? provenanceText(artifact.provenance, "version");
    const seed = provenanceText(artifact.provenance, "seed");
    parts.push(`Fixture ${generator}${version ? ` v${version}` : ""}${seed ? `, seed ${seed}` : ""}`);
  } else {
    const kind = provenanceText(artifact.provenance, "kind") ?? provenanceText(artifact.provenance, "source");
    parts.push(kind ? `Origin: ${kind.replace(/_/g, " ")}` : "Uploaded bytes (no further provenance recorded)");
  }
  if (artifact.createdAt) parts.push(`recorded ${formatWhen(artifact.createdAt)}`);
  return parts.join(" · ");
}

/** The name a reader sees first: the server's label, else the fixture generator, else the size. */
export function artifactTitle(artifact: ServerArtifact): string {
  if (artifact.label) return artifact.label;
  const generator = provenanceText(artifact.provenance, "generatorId");
  return generator ? `${generator} fixture · ${formatBytesShort(artifact.byteLength)}` : `Uploaded file · ${formatBytesShort(artifact.byteLength)}`;
}

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface FixtureGenerator {
  readonly generatorId: string;
  readonly version: number | string;
  readonly family: string;
  readonly description: string;
  /** Upper bound on byteLength, from the route. null when not stated (then no request is offered). */
  readonly maxBytes: bigint | null;
}

export function parseGenerators(body: unknown): FixtureGenerator[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!record || typeof record.generatorId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(record.generatorId)) return [];
    const max = isCount(record.maxBytes) ? BigInt(record.maxBytes) : Number.isSafeInteger(record.maxBytes) && (record.maxBytes as number) >= 0 ? BigInt(record.maxBytes as number) : null;
    return [{
      generatorId: record.generatorId,
      version: typeof record.version === "number" || typeof record.version === "string" ? record.version : "?",
      family: typeof record.family === "string" ? record.family : "unspecified",
      description: typeof record.description === "string" ? record.description : "",
      maxBytes: max,
    }];
  });
}

export interface FixtureRequest { readonly apiVersion: typeof RIEMANN_API_VERSION; readonly generatorId: string; readonly seed: string; readonly byteLength: string }

export type Built<T> = { readonly ok: true; readonly request: T } | { readonly ok: false; readonly problems: string[] };

/** The server's seed alphabet (experiment-server SEED): a letter or digit, then [A-Za-z0-9._:/-], 200 at most. */
const SEED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
/** A fixture seed is a canonical decimal Count. */
const DECIMAL_SEED = /^(0|[1-9][0-9]{0,18})$/;
const SEED_WORDS = "The seed must be 1–200 characters: letters, digits and . _ : / - (starting with a letter or digit).";

/** The exact fixture body, or the reasons it cannot be sent (size within the generator's bound, seed printable). */
export function buildFixtureRequest(generator: FixtureGenerator | null, seed: string, byteLengthText: string): Built<FixtureRequest> {
  const problems: string[] = [];
  if (!generator) problems.push("Choose a generator.");
  if (!DECIMAL_SEED.test(seed)) problems.push("A fixture seed is a whole number (0 or more, no leading zeros).");
  const size = /^(0|[1-9][0-9]{0,18})$/.test(byteLengthText.trim()) ? BigInt(byteLengthText.trim()) : null;
  if (size === null) problems.push("The size must be a whole number of bytes.");
  else if (size < BigInt(1)) problems.push("The size must be at least 1 byte.");
  else if (generator && generator.maxBytes === null) problems.push("The generator states no maximum size, so no bounded request can be made.");
  else if (generator && generator.maxBytes !== null && size > generator.maxBytes) problems.push(`At most ${formatBytes(generator.maxBytes.toString())} for ${generator.generatorId}.`);
  if (problems.length || !generator || size === null) return { ok: false, problems };
  return { ok: true, request: { apiVersion: RIEMANN_API_VERSION, generatorId: generator.generatorId, seed, byteLength: toCount(size, "byteLength") } };
}

// ── Datasets ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DatasetRevisionView {
  readonly revisionId: string;
  readonly datasetId: string;
  readonly manifestSha256: string | null;
  readonly entries: number | null;
  readonly createdAt: string | null;
  /** Each entry as the route lists it (artifact, family, split, source group, size); empty when the route lists only a count. */
  readonly entryList: readonly RevisionEntryView[];
}

export interface RevisionEntryView { readonly artifactId: string; readonly family: string; readonly split: string | null; readonly sourceGroup: string | null; readonly byteLength: string | null }

function revisionEntries(value: unknown): RevisionEntryView[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const r = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!r || !isUuid(r.artifactId)) return [];
    return [{
      artifactId: r.artifactId, family: typeof r.family === "string" ? r.family : "unspecified",
      split: typeof r.split === "string" ? r.split : null, sourceGroup: typeof r.sourceGroup === "string" ? r.sourceGroup : null,
      byteLength: isCount(r.byteLength) ? r.byteLength : null,
    }];
  });
}

export interface DatasetView { readonly datasetId: string; readonly label: string; readonly purpose: string | null; readonly latestRevision: DatasetRevisionView | null }

export function parseRevision(value: unknown): DatasetRevisionView | null {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const revision = record && "revision" in record && record.revision && typeof record.revision === "object" ? (record.revision as Record<string, unknown>) : record;
  if (!revision || !isUuid(revision.revisionId)) return null;
  return {
    revisionId: revision.revisionId,
    datasetId: isUuid(revision.datasetId) ? revision.datasetId : "",
    manifestSha256: isSha256(revision.manifestSha256) ? revision.manifestSha256 : null,
    entries: Array.isArray(revision.entries) ? revision.entries.length : Number.isSafeInteger(revision.entries) ? (revision.entries as number) : null,
    createdAt: typeof revision.createdAt === "string" ? revision.createdAt : null,
    entryList: revisionEntries(revision.entries),
  };
}

export function parseDataset(value: unknown): { datasetId: string; label: string; purpose: string | null } | null {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const dataset = record && "dataset" in record && record.dataset && typeof record.dataset === "object" ? (record.dataset as Record<string, unknown>) : record;
  if (!dataset || !isUuid(dataset.datasetId)) return null;
  return { datasetId: dataset.datasetId, label: typeof dataset.label === "string" && dataset.label.trim() ? dataset.label : "Unlabelled dataset", purpose: typeof dataset.purpose === "string" ? dataset.purpose : null };
}

export function parseDatasetList(body: unknown): DatasetView[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const dataset = parseDataset(item && typeof item === "object" ? (item as Record<string, unknown>).dataset : null);
    if (!dataset) return [];
    return [{ ...dataset, latestRevision: parseRevision((item as Record<string, unknown>).latestRevision) }];
  });
}

export interface DatasetRequest { readonly apiVersion: typeof RIEMANN_API_VERSION; readonly label: string; readonly purpose: "benchmark" }

export function buildDatasetRequest(label: string): Built<DatasetRequest> {
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > 120) return { ok: false, problems: ["Name the dataset (1–120 characters)."] };
  return { ok: true, request: { apiVersion: RIEMANN_API_VERSION, label: trimmed, purpose: "benchmark" } };
}

export interface RevisionEntry { readonly artifactId: string; readonly expectedSha256: string; readonly family: string; readonly sourceGroup: string }
export interface SplitRule { readonly seed: string; readonly heldOutFraction: number; readonly developmentFraction: number }
export interface RevisionRequest {
  readonly apiVersion: typeof RIEMANN_API_VERSION;
  readonly expectedParentRevisionId: string | null;
  readonly entries: readonly RevisionEntry[];
  readonly splitRule: SplitRule;
}

/** One dataset entry per artifact: its own source group, so no two files are ever treated as one sample. */
export function revisionEntry(artifact: Pick<ServerArtifact, "artifactId" | "sha256" | "provenance">, families?: ReadonlyMap<string, string>): RevisionEntry {
  return { artifactId: artifact.artifactId, expectedSha256: artifact.sha256, family: artifactFamily(artifact, families), sourceGroup: `artifact/${artifact.artifactId}` };
}

/** The exact revision body: entries in artifact order, fractions within [0, 1) and summing below 1. */
export function buildRevisionRequest(parentRevisionId: string | null, artifacts: readonly Pick<ServerArtifact, "artifactId" | "sha256" | "provenance">[], rule: SplitRule, families?: ReadonlyMap<string, string>): Built<RevisionRequest> {
  const problems: string[] = [];
  if (artifacts.length === 0) problems.push("Choose at least one input for the dataset.");
  if (artifacts.length > 1024) problems.push("A revision holds at most 1,024 inputs.");
  if (!SEED.test(rule.seed)) problems.push(`Split seed: ${SEED_WORDS}`);
  const fractions = [rule.heldOutFraction, rule.developmentFraction];
  if (fractions.some((value) => !Number.isFinite(value) || value < 0 || value >= 1)) problems.push("Each split fraction must be at least 0 and below 1.");
  else if (rule.heldOutFraction + rule.developmentFraction >= 1) problems.push("Held-out and development fractions must leave some inputs for training.");
  if (parentRevisionId !== null && !isUuid(parentRevisionId)) problems.push("The parent revision is not a valid identifier.");
  if (problems.length) return { ok: false, problems };
  const seen = new Set<string>();
  const entries = artifacts.filter((artifact) => (seen.has(artifact.artifactId) ? false : (seen.add(artifact.artifactId), true))).map((artifact) => revisionEntry(artifact, families));
  return { ok: true, request: { apiVersion: RIEMANN_API_VERSION, expectedParentRevisionId: parentRevisionId, entries, splitRule: { ...rule } } };
}

// ── Experiments ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The production arms every compression experiment can include (lib/riemann/benchmarks/arms.ts closed set). */
export const PRODUCTION_ARM_IDS = ["raw/v1", "zstd/v1@1", "zstd/v1@3", "zstd/v1@9"] as const;
export const RESEARCH_ARM_LEVELS = [1, 3, 9] as const;

export function researchArmId(transformId: string, level: number): string {
  return `${transformId}+zstd/v1@${level}`;
}

/** An arm id in words: "zstd/v1 L3", "raw/v1 store", "byte_shuffle.v1/w4 → zstd/v1 L3 (research)". */
export function armLabel(armId: string): string {
  if (armId === "raw/v1") return "raw/v1 store";
  const zstd = /^zstd\/v1@(\d+)$/.exec(armId);
  if (zstd) return `zstd/v1 L${zstd[1]}`;
  const research = /^research:([^+]+)\+zstd\/v1@(\d+)$/.exec(armId);
  if (research) return `${research[1]} → zstd/v1 L${research[2]} (research)`;
  return armId;
}

export const EXPERIMENT_PURPOSES = ["development", "qualification"] as const;
export type ExperimentPurpose = (typeof EXPERIMENT_PURPOSES)[number];

export interface ExperimentRequest {
  readonly apiVersion: typeof RIEMANN_API_VERSION;
  readonly hypothesisId: string;
  readonly datasetRevisionId: string;
  readonly arms: readonly string[];
  readonly repetitions: number;
  readonly seed: string;
  readonly purpose: ExperimentPurpose;
  readonly budget: { readonly profileId: string };
}

/** The server admits 1–20 timed repetitions per file and arm (experiment-server). */
export const MAX_REPETITIONS = 20;

/** The baseline the server pairs every other arm with: its first preference among the chosen arms (experiment-server). */
export const BASELINE_PREFERENCE = ["zstd/v1@3", "zstd/v1@1", "zstd/v1@9", "raw/v1"] as const;
export function expectedBaseline(arms: readonly string[]): string | null {
  return BASELINE_PREFERENCE.find((arm) => arms.includes(arm)) ?? [...arms].sort()[0] ?? null;
}

/** The exact experiment body, arms in a canonical order (production first, then research by id). */
export function buildExperimentRequest(input: {
  hypothesisId: string; datasetRevisionId: string | null; arms: readonly string[]; repetitions: number; seed: string; purpose: ExperimentPurpose; profileId: string;
}): Built<ExperimentRequest> {
  const problems: string[] = [];
  if (!input.datasetRevisionId || !isUuid(input.datasetRevisionId)) problems.push("Choose or create a dataset revision.");
  const arms = [...new Set(input.arms)];
  if (arms.length < 2) problems.push("Choose at least two arms, so there is something to compare.");
  if (arms.length > 32) problems.push("At most 32 arms per experiment.");
  if (!Number.isSafeInteger(input.repetitions) || input.repetitions < 1 || input.repetitions > MAX_REPETITIONS) problems.push(`Repetitions must be a whole number from 1 to ${MAX_REPETITIONS}.`);
  if (!SEED.test(input.seed)) problems.push(SEED_WORDS);
  if (!(EXPERIMENT_PURPOSES as readonly string[]).includes(input.purpose)) problems.push("Choose development or qualification.");
  if (problems.length || !input.datasetRevisionId) return { ok: false, problems };
  const production = PRODUCTION_ARM_IDS.filter((arm) => arms.includes(arm));
  const research = arms.filter((arm) => !(PRODUCTION_ARM_IDS as readonly string[]).includes(arm)).sort();
  return {
    ok: true,
    request: {
      apiVersion: RIEMANN_API_VERSION, hypothesisId: input.hypothesisId, datasetRevisionId: input.datasetRevisionId,
      arms: [...production, ...research], repetitions: input.repetitions, seed: input.seed, purpose: input.purpose, budget: { profileId: input.profileId },
    },
  };
}

/**
 * A FROZEN-PROTOCOL experiment (H-ARITH-1, H-PRIM-1, H-SPEC-1): the grids, samples, families and verdict rule are
 * frozen in the hypothesis's protocol, so the request carries only which split to read (purpose), a seed and a budget
 * profile — no dataset revision and no arms.
 */
export interface ProtocolExperimentRequest {
  readonly apiVersion: typeof RIEMANN_API_VERSION;
  readonly hypothesisId: string;
  readonly purpose: ExperimentPurpose;
  readonly seed: string;
  readonly budget: { readonly profileId: string };
}

/** The protocol routes' seed alphabet: the experiment seed's, at most 128 characters. */
const PROTOCOL_SEED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export function buildProtocolExperimentRequest(input: { hypothesisId: string; purpose: ExperimentPurpose; seed: string; profileId: string }): Built<ProtocolExperimentRequest> {
  const problems: string[] = [];
  if (!/^H-[A-Z0-9-]{1,40}$/.test(input.hypothesisId)) problems.push("Choose a frozen hypothesis.");
  if (!PROTOCOL_SEED.test(input.seed)) problems.push("The seed must be 1–128 characters: letters, digits and . _ : / - (starting with a letter or digit).");
  if (!(EXPERIMENT_PURPOSES as readonly string[]).includes(input.purpose)) problems.push("Choose development or qualification.");
  if (!input.profileId) problems.push("Choose a resource budget.");
  if (problems.length) return { ok: false, problems };
  return { ok: true, request: { apiVersion: RIEMANN_API_VERSION, hypothesisId: input.hypothesisId, purpose: input.purpose, seed: input.seed, budget: { profileId: input.profileId } } };
}

/** The registered experiment revision's id from a 201 body (the id POST /experiments/[id]/runs takes). */
export function parseExperimentRevisionId(body: unknown): string | null {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const revision = record && record.experimentRevision && typeof record.experimentRevision === "object" ? (record.experimentRevision as Record<string, unknown>) : record;
  for (const key of ["experimentRevisionId", "revisionId", "id"]) if (revision && isUuid(revision[key])) return revision[key] as string;
  return null;
}

// ── Benchmark reports ───────────────────────────────────────────────────────────────────────────────────────────

/** Nanoseconds (a report's rounded number) as milliseconds with three decimals, truncated; else "Not measured". */
export function formatNanosNumber(ns: unknown): string {
  if (typeof ns !== "number" || !Number.isFinite(ns) || ns < 0) return NOT_MEASURED;
  const micros = Math.floor(ns / 1000);
  const whole = Math.floor(micros / 1000);
  return `${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(micros % 1000).padStart(3, "0")} ms`;
}

function ratio(value: number): string {
  return value.toFixed(4);
}

export interface IntervalView { readonly estimate: string; readonly low: string; readonly high: string; readonly groups: number; readonly excludesOne: boolean; readonly direction: "below" | "above" | "includes" }

function interval(value: PairedDerived["size"] | undefined | null): IntervalView | null {
  if (!value || ![value.estimate, value.low, value.high].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const direction = value.high < 1 ? "below" : value.low > 1 ? "above" : "includes";
  return { estimate: ratio(value.estimate), low: ratio(value.low), high: ratio(value.high), groups: Number.isSafeInteger(value.groups) ? value.groups : 0, excludesOne: direction !== "includes", direction };
}

const NOT_COMPUTED_WORDS: Readonly<Record<string, string>> = {
  baseline_absent: "the baseline arm is not in this run",
  baseline_incomplete: "the baseline arm is incomplete",
  arm_incomplete: "this arm is incomplete",
  zero_duration_median: "a median duration was zero, so no time ratio exists",
};

export interface PairedView {
  readonly status: "computed" | "not_computed";
  readonly reason: string | null;
  readonly files: number;
  readonly size: IntervalView | null;
  readonly time: IntervalView | null;
  /** One sentence per dimension; "No conclusion" unless the interval excludes 1. */
  readonly sizeFinding: string;
  readonly timeFinding: string;
}

function finding(kind: "size" | "time", view: IntervalView | null, arm: string, baseline: string, confidence: string, notComputed: string | null): string {
  if (notComputed) return `Not computed: ${notComputed}.`;
  if (!view) return kind === "time" ? "Not computed: no time ratio was recorded." : "Not computed.";
  const range = `${confidence} interval ${view.low}–${view.high} over ${view.groups} source ${view.groups === 1 ? "group" : "groups"}`;
  if (view.direction === "includes") return `No conclusion: the ${kind} ratio ${view.estimate} has a ${range}, which includes 1.`;
  const word = kind === "size" ? (view.direction === "below" ? "smaller" : "larger") : (view.direction === "below" ? "less" : "more");
  const what = kind === "size" ? `artifacts were ${word} than ${baseline}'s` : `took ${word} end-to-end time than ${baseline}`;
  return `On this dataset revision, ${arm} ${what}: ratio ${view.estimate}, ${range}, which excludes 1.`;
}

export interface ReportArmView {
  readonly armId: string;
  readonly label: string;
  readonly research: boolean;
  readonly baseline: boolean;
  readonly complete: boolean;
  readonly incompleteReasons: readonly string[];
  readonly trials: string;
  readonly inputBytes: string;
  readonly outputBytes: string;
  readonly framingBytes: string;
  readonly delta: string;
  readonly encodeMedian: string;
  readonly encodeP95: string;
  readonly decodeMedian: string;
  readonly decodeP95: string;
  readonly tailNote: string | null;
  readonly perFamily: readonly { readonly family: string; readonly files: number; readonly inputBytes: string; readonly outputBytes: string; readonly delta: string }[];
  readonly paired: PairedView | null;
}

export interface FailedTrialView {
  readonly trialIndex: number;
  readonly fileId: string;
  readonly armId: string;
  readonly phase: string;
  readonly repetition: number;
  readonly outcome: string;
  readonly reason: string;
}

export interface ReportView {
  readonly runLabel: string;
  readonly datasetId: string;
  readonly manifestSha256: string;
  readonly purpose: string;
  readonly splits: readonly string[];
  readonly heldOut: string | null;
  readonly baselineArmId: string;
  readonly confidence: string;
  readonly plan: { readonly files: number; readonly arms: number; readonly repetitions: number; readonly warmup: number; readonly plannedTrials: number; readonly seed: string };
  readonly trialCount: number;
  readonly outcomes: string;
  readonly truncated: string | null;
  readonly arms: readonly ReportArmView[];
  readonly failedTrials: readonly FailedTrialView[];
  readonly unavailableBaselines: readonly { readonly armId: string; readonly reason: string }[];
  readonly limitations: readonly string[];
  readonly claimNote: string;
  readonly timingScope: string;
  readonly contention: string;
  readonly host: string;
  readonly trials: readonly TrialRecord[];
}

function outcomeLine(counts: ArmDerived["outcomes"]["timed"] | undefined): string {
  if (!counts) return "not reported";
  const parts = [`${counts.ok} ok`];
  for (const key of ["failed", "timeout", "cancelled"] as const) if (counts[key]) parts.push(`${counts[key]} ${key}`);
  return parts.join(", ");
}

/** Reads GET /api/riemann/runs/[id]/report. null when it is not a riemann-bench-report/v1 (the caller says so). */
export function parseBenchReport(body: unknown): ReportView | null {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const report = (record && record.report && typeof record.report === "object" ? record.report : record) as Partial<BenchReport> | null;
  if (!report || report.schema !== "riemann-bench-report/v1" || !report.derived || !Array.isArray(report.derived.arms)) return null;
  const derived = report.derived;
  const recipe = report.recipe;
  const baselineArmId = typeof recipe?.baselineArmId === "string" ? recipe.baselineArmId : "not reported";
  const confidence = typeof recipe?.confidence === "number" ? `${Math.round(recipe.confidence * 1000) / 10}%` : "Stated";
  const pairedById = new Map((Array.isArray(derived.paired) ? derived.paired : []).map((entry) => [entry.armId, entry]));
  const arms: ReportArmView[] = derived.arms.map((arm) => {
    const totals = arm.complete ? arm.totals : null;
    const timing = arm.complete ? arm.timing : null;
    const paired = pairedById.get(arm.armId) ?? null;
    const notComputed = paired && paired.status !== "computed" ? NOT_COMPUTED_WORDS[paired.reason ?? ""] ?? (paired.reason ?? "no reason recorded").replace(/_/g, " ") : null;
    const size = paired ? interval(paired.size) : null;
    const time = paired ? interval(paired.time) : null;
    const timeNotComputed = notComputed ?? (paired?.timeReason ? NOT_COMPUTED_WORDS[paired.timeReason] ?? paired.timeReason.replace(/_/g, " ") : null);
    return {
      armId: arm.armId,
      label: armLabel(arm.armId),
      research: arm.armId.startsWith("research:"),
      baseline: arm.armId === baselineArmId,
      complete: arm.complete === true,
      incompleteReasons: Array.isArray(arm.incompleteReasons) ? arm.incompleteReasons : [],
      trials: `${outcomeLine(arm.outcomes?.timed)} timed · ${outcomeLine(arm.outcomes?.warmup)} warmup`,
      inputBytes: formatBytes(totals?.inputBytes),
      outputBytes: formatBytes(totals?.outputBytes),
      framingBytes: formatBytes(totals?.framingBytes),
      delta: formatByteDelta(totals?.inputBytes, totals?.outputBytes),
      encodeMedian: formatNanosNumber(timing?.encodeNs?.median),
      encodeP95: formatNanosNumber(timing?.encodeNs?.p95),
      decodeMedian: formatNanosNumber(timing?.decodeNs?.median),
      decodeP95: formatNanosNumber(timing?.decodeNs?.p95),
      tailNote: timing ? (timing.tailReliable ? null : `p95 from ${timing.samples} timed samples (fewer than 100): the tail is not reliable.`) : null,
      perFamily: (arm.complete && Array.isArray(arm.perFamily) ? arm.perFamily : []).map((family) => ({
        family: family.family, files: family.files, inputBytes: formatBytes(family.inputBytes), outputBytes: formatBytes(family.outputBytes), delta: formatByteDelta(family.inputBytes, family.outputBytes),
      })),
      paired: paired ? {
        status: paired.status === "computed" ? "computed" : "not_computed",
        reason: notComputed,
        files: Number.isSafeInteger(paired.files) ? paired.files : 0,
        size,
        time,
        sizeFinding: finding("size", size, armLabel(arm.armId), armLabel(baselineArmId), confidence, notComputed),
        timeFinding: finding("time", time, armLabel(arm.armId), armLabel(baselineArmId), confidence, timeNotComputed),
      } : null,
    };
  });
  const trials = Array.isArray(report.trials) ? report.trials : [];
  const failedTrials = trials.filter((trial) => trial && trial.outcome !== "ok").map((trial) => ({
    trialIndex: trial.trialIndex, fileId: trial.fileId, armId: trial.armId, phase: trial.phase, repetition: trial.repetition, outcome: trial.outcome,
    reason: trial.reason ? `${trial.reason.code}${trial.reason.detail ? `: ${trial.reason.detail}` : ""}` : "no reason recorded",
  }));
  const outcomes = derived.outcomes;
  const plan = report.plan;
  const dataset = report.dataset;
  const held = dataset?.heldOut && typeof dataset.heldOut === "object" ? dataset.heldOut : null;
  const heldOut = held ? `${held.grantedHeldOutAccesses} held-out ${held.grantedHeldOutAccesses === 1 ? "access" : "accesses"} granted, ${held.refusedHeldOutRequests} refused${held.heldOutAccessedMoreThanOnce ? " — the held-out split has been read more than once and is no longer untouched" : ""}` : null;
  const host = report.host;
  return {
    runLabel: typeof report.runLabel === "string" ? report.runLabel : "",
    datasetId: typeof dataset?.datasetId === "string" ? dataset.datasetId : "not reported",
    manifestSha256: typeof dataset?.manifestSha256 === "string" ? dataset.manifestSha256 : "not reported",
    purpose: typeof dataset?.purpose === "string" ? dataset.purpose : "not reported",
    splits: Array.isArray(dataset?.splits) ? dataset.splits.map(String) : [],
    heldOut,
    baselineArmId,
    confidence,
    plan: {
      files: Array.isArray(plan?.fileIds) ? plan.fileIds.length : 0,
      arms: Array.isArray(plan?.armIds) ? plan.armIds.length : arms.length,
      repetitions: typeof plan?.repetitions === "number" ? plan.repetitions : 0,
      warmup: typeof plan?.warmup === "number" ? plan.warmup : 0,
      plannedTrials: typeof plan?.plannedTrials === "number" ? plan.plannedTrials : trials.length,
      seed: typeof plan?.seed === "string" ? plan.seed : "not reported",
    },
    trialCount: typeof report.trialCount === "number" ? report.trialCount : trials.length,
    outcomes: outcomes ? `${outcomes.ok} ok, ${outcomes.failed} failed, ${outcomes.timeout} timed out, ${outcomes.cancelled} cancelled` : "not reported",
    truncated: report.truncated ? `Stopped early (${report.truncation?.code ?? "no code"} at trial ${report.truncation?.atTrialIndex ?? "?"}); every planned cell after it is recorded as not run.` : null,
    arms,
    failedTrials,
    unavailableBaselines: Array.isArray(report.unavailableBaselines) ? report.unavailableBaselines.map((entry) => ({ armId: entry.armId, reason: String(entry.reason).replace(/_/g, " ") })) : [],
    limitations: Array.isArray(report.limitations) ? report.limitations.filter((item): item is string => typeof item === "string") : [],
    claimNote: typeof report.claims?.note === "string" ? report.claims.note : "This report makes no performance claim.",
    timingScope: typeof report.timingScope === "string" ? report.timingScope : "not reported",
    contention: typeof report.contention === "string" ? report.contention.replace(/_/g, " ") : "not reported",
    host: host && typeof host.cpuModel === "string" ? `${host.cpuModel} · ${host.logicalCores} logical cores · ${host.platform}/${host.arch}` : "not reported",
    trials,
  };
}

// ── CSV of raw trials ───────────────────────────────────────────────────────────────────────────────────────────

export const TRIAL_CSV_COLUMNS = [
  "trialIndex", "fileId", "family", "sourceGroup", "split", "armId", "phase", "repetition", "blockOrder", "outcome", "reasonCode", "reasonDetail",
  "inputBytes", "inputSha256", "outputBytes", "payloadBytes", "framingBytes", "encodeNs", "decodeNs", "totalNs", "restorationVerified",
  "independentVerification", "timingScope",
] as const;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : JSON.stringify(value);
  return /[",\r\n]/.test(text) || /^[=+\-@\t]/.test(text) ? `"${(/^[=+\-@\t]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"` : text;
}

/**
 * Every trial record as one CSV row (RFC 4180, CRLF), built in the browser from the report's raw trials. A null
 * measurement is an empty cell, never 0; a cell that a spreadsheet would read as a formula is quoted and prefixed.
 */
export function trialsCsv(trials: readonly Partial<TrialRecord>[]): string {
  const rows = trials.map((trial) => TRIAL_CSV_COLUMNS.map((column) => {
    if (column === "reasonCode") return csvCell(trial.reason?.code ?? null);
    if (column === "reasonDetail") return csvCell(trial.reason?.detail ?? null);
    return csvCell((trial as Record<string, unknown>)[column]);
  }).join(","));
  return `${[TRIAL_CSV_COLUMNS.join(","), ...rows].join("\r\n")}\r\n`;
}
