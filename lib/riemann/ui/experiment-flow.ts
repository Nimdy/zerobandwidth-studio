/**
 * THE RESEARCH WORKBENCH'S READINGS: the frozen experiment revisions (GET /api/riemann/experiments), the ten-stage flow
 * Question → Method → Data → Candidate → Controls → Parameters → Criteria → Budget → Execution → Result, a run's
 * execution timeline from its own events, and the held-out ledger. Pure and browser-safe; nothing here fetches.
 *
 * A stage is "frozen" when the hypothesis record or a registered experiment revision fixes it, "open" when the operator
 * still chooses it, and the last two read the latest run's recorded state only — a stage never claims a result the
 * ledger does not hold.
 */

import { isSha256, isUuid } from "@/lib/riemann/contracts";
import type { ResearchHypothesis } from "@/lib/riemann/research/hypotheses";
import type { RunEvent } from "@/lib/riemann/ui/view-model";
import type { ResultEntry } from "@/lib/riemann/ui/results";
import { hypothesisVerdict } from "@/lib/riemann/ui/results";

export interface ExperimentRevision {
  readonly experimentRevisionId: string;
  readonly hypothesisId: string;
  readonly hypothesisVersion: number | null;
  readonly kind: "dataset-arms" | "frozen-protocol" | null;
  readonly harness: string | null;
  readonly datasetRevisionId: string | null;
  readonly manifestSha256: string | null;
  readonly configSha256: string | null;
  readonly protocolId: string | null;
  readonly protocolSha256: string | null;
  readonly purpose: "development" | "qualification" | null;
  readonly splits: readonly string[];
  readonly arms: readonly string[];
  readonly baselineArmId: string | null;
  readonly repetitions: number | null;
  readonly warmup: number | null;
  readonly seed: string | null;
  readonly budgetProfileId: string | null;
  readonly chunkRawBytes: string | null;
  readonly contention: string | null;
  readonly createdAt: string | null;
}

const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseExperimentRevisions(body: unknown): ExperimentRevision[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  return (Array.isArray(items) ? items : []).flatMap((value) => {
    const r = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
    if (!r || !isUuid(r.experimentRevisionId) || typeof r.hypothesisId !== "string") return [];
    const budget = r.budget && typeof r.budget === "object" ? (r.budget as Record<string, unknown>) : null;
    return [{
      experimentRevisionId: r.experimentRevisionId, hypothesisId: r.hypothesisId, hypothesisVersion: n(r.hypothesisVersion),
      kind: r.kind === "dataset-arms" || r.kind === "frozen-protocol" ? r.kind : null, harness: s(r.harness),
      datasetRevisionId: isUuid(r.datasetRevisionId) ? r.datasetRevisionId : null, manifestSha256: isSha256(r.manifestSha256) ? r.manifestSha256 : null,
      configSha256: isSha256(r.configSha256) ? r.configSha256 : null, protocolId: s(r.protocolId), protocolSha256: isSha256(r.protocolSha256) ? r.protocolSha256 : null,
      purpose: r.purpose === "development" || r.purpose === "qualification" ? r.purpose : null,
      splits: Array.isArray(r.splits) ? r.splits.filter((x): x is string => typeof x === "string") : [],
      arms: Array.isArray(r.arms) ? r.arms.filter((x): x is string => typeof x === "string") : [],
      baselineArmId: s(r.baselineArmId), repetitions: n(r.repetitions), warmup: n(r.warmup), seed: s(r.seed),
      budgetProfileId: budget ? s(budget.profileId) : null, chunkRawBytes: s(r.chunkRawBytes), contention: s(r.contention), createdAt: s(r.createdAt),
    }];
  });
}

/** The revision a hypothesis' workbench shows: its latest qualification, else its latest revision (newest first). */
export function revisionFor(revisions: readonly ExperimentRevision[], hypothesisId: string): ExperimentRevision | null {
  const mine = revisions.filter((r) => r.hypothesisId === hypothesisId).sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return mine.find((r) => r.purpose === "qualification") ?? mine[0] ?? null;
}

// ── The flow ribbon ───────────────────────────────────────────────────────────────────────────────────────────────

export const FLOW_STAGES = [
  ["question", "Question", "Q"], ["method", "Method", "M"], ["data", "Data", "D"], ["candidate", "Candidate", "A"], ["controls", "Controls", "B"],
  ["parameters", "Parameters", "θ"], ["criteria", "Criteria", "⊨"], ["budget", "Budget", "β"], ["execution", "Execution", "▶"], ["result", "Result", "✓"],
] as const;
export type FlowStageId = (typeof FLOW_STAGES)[number][0];
export type FlowState = "frozen" | "open" | "done" | "refused" | "closed" | "pending";
export interface FlowStage { readonly id: FlowStageId; readonly label: string; readonly glyph: string; readonly sub: string; readonly state: FlowState }

/** One sentence that names the input set without saying "dataset revision" for a lane that has none. */
function dataSub(hypothesis: ResearchHypothesis, revision: ExperimentRevision | null, laneKind: "dataset-arms" | "frozen-protocol" | null): string {
  if (laneKind === "frozen-protocol" || revision?.kind === "frozen-protocol") return "frozen in the protocol";
  if (revision?.splits.length) return revision.splits.join(" + ").replace(/_/g, "-");
  return hypothesis.lane === "compression" ? "chosen per run" : "frozen in the protocol";
}

export function flowStages(input: {
  hypothesis: ResearchHypothesis;
  laneKind: "dataset-arms" | "frozen-protocol" | null;
  closed: boolean;
  revision: ExperimentRevision | null;
  latest: ResultEntry | null;
  events: readonly RunEvent[];
}): FlowStage[] {
  const { hypothesis, laneKind, closed, revision, latest, events } = input;
  const execState: FlowState = !latest ? "pending" : latest.executionState === "completed" ? "done" : latest.executionState === "refused" || latest.executionState === "failed" ? "refused" : "pending";
  const wall = executionTimeline(events);
  const sub: Record<FlowStageId, string> = {
    question: `frozen v${hypothesis.version}`,
    method: hypothesis.derivation.replace(/_/g, " "),
    data: dataSub(hypothesis, revision, laneKind),
    candidate: revision?.arms.find((a) => a.startsWith("research:adaptive")) ? "adaptive.v1" : hypothesis.lane === "compression" ? "research arms" : "frozen method",
    controls: revision?.arms.length ? `${Math.max(0, revision.arms.length - 1)} arms` : `${hypothesis.controls.length} named`,
    parameters: revision ? [revision.repetitions !== null ? `${revision.repetitions} reps` : null, revision.seed ? "seed" : null].filter(Boolean).join(" · ") || "frozen" : laneKind === "frozen-protocol" ? "purpose · seed" : "open",
    criteria: "frozen rule",
    budget: revision?.budgetProfileId ?? "profile",
    execution: latest ? `${latest.executionState}${wall ? ` · ${(wall.totalMs / 1000).toFixed(1)} s` : ""}` : "not run",
    result: latest ? hypothesisVerdict(latest).label.toLowerCase() : "—",
  };
  return FLOW_STAGES.map(([id, label, glyph]) => {
    let state: FlowState;
    if (closed) state = id === "question" ? "frozen" : "closed";
    else if (id === "execution") state = execState;
    else if (id === "result") state = latest && latest.executionState === "completed" ? "done" : "pending";
    else if (id === "question" || id === "method" || id === "criteria" || id === "candidate" || id === "controls") state = "frozen";
    else state = revision ? "frozen" : "open";
    return { id, label, glyph, sub: closed && id !== "question" ? "closed" : sub[id], state };
  });
}

// ── Execution timeline ───────────────────────────────────────────────────────────────────────────────────────────

export interface TimelineEvent { readonly sequence: number; readonly at: number; readonly kind: string; readonly stage: string | null; readonly message: string | null; readonly heldOut: boolean }
export interface ExecutionTimeline {
  readonly startMs: number;
  readonly totalMs: number;
  readonly events: readonly TimelineEvent[];
  /** Contiguous phases between state changes: queued/claimed, running (named by its stage), finalizing. */
  readonly phases: readonly { readonly label: string; readonly from: number; readonly to: number; readonly kind: "wait" | "run" | "finish" }[];
}

/** A run's own events on one time axis (ms from the first event). Null when fewer than two events carry a time. */
export function executionTimeline(events: readonly RunEvent[]): ExecutionTimeline | null {
  const timed = events.flatMap((e) => { const t = e.at ? Date.parse(e.at) : NaN; return Number.isFinite(t) ? [{ e, t }] : []; }).sort((a, b) => a.e.sequence - b.e.sequence);
  if (timed.length < 2) return null;
  const start = timed[0].t;
  const end = Math.max(...timed.map((x) => x.t));
  const list: TimelineEvent[] = timed.map(({ e, t }) => ({ sequence: e.sequence, at: t - start, kind: e.kind, stage: e.stage, message: e.message, heldOut: /held_out/.test(e.kind) }));
  const phases: { label: string; from: number; to: number; kind: "wait" | "run" | "finish" }[] = [];
  const running = list.find((e) => e.kind === "state.running");
  const finalizing = list.find((e) => e.kind === "state.finalizing");
  const terminal = [...list].reverse().find((e) => /^state\.(completed|failed|cancelled|refused)$/.test(e.kind)) ?? list[list.length - 1];
  if (running) {
    if (running.at > 0) phases.push({ label: "admitted → claimed", from: 0, to: running.at, kind: "wait" });
    phases.push({ label: `${running.stage ?? "running"}`, from: running.at, to: finalizing ? finalizing.at : terminal.at, kind: "run" });
    if (finalizing) phases.push({ label: finalizing.stage ?? "finalizing", from: finalizing.at, to: terminal.at, kind: "finish" });
  }
  return { startMs: start, totalMs: end - start, events: list, phases };
}

// ── Held-out ledger ──────────────────────────────────────────────────────────────────────────────────────────────

export interface HeldOutLedger {
  readonly granted: number;
  readonly refused: number;
  readonly moreThanOnce: boolean;
  readonly accessedAt: string | null;
  readonly runId: string | null;
}

/** The held-out ledger a report records (bench: dataset.heldOut + accessEvents; lane: heldOut / heldOutAccess). */
export function heldOutLedger(report: Record<string, unknown> | null, runId: string | null): HeldOutLedger | null {
  if (!report) return null;
  const dataset = report.dataset && typeof report.dataset === "object" ? (report.dataset as Record<string, unknown>) : null;
  const held = (dataset?.heldOut ?? report.heldOut) as Record<string, unknown> | undefined;
  if (!held || typeof held !== "object" || typeof held.grantedHeldOutAccesses !== "number") return null;
  const events = Array.isArray(dataset?.accessEvents) ? (dataset!.accessEvents as Record<string, unknown>[]) : [];
  const granted = events.find((e) => e && (e.heldOut === true || (Array.isArray(e.splits) && (e.splits as unknown[]).includes("held_out"))) && e.outcome === "granted");
  const access = report.heldOutAccess && typeof report.heldOutAccess === "object" ? (report.heldOutAccess as Record<string, unknown>) : null;
  return {
    granted: held.grantedHeldOutAccesses as number,
    refused: typeof held.refusedHeldOutRequests === "number" ? held.refusedHeldOutRequests : 0,
    moreThanOnce: held.heldOutAccessedMoreThanOnce === true,
    accessedAt: (granted && typeof granted.at === "string" ? granted.at : null) ?? (access && typeof access.accessedAt === "string" ? access.accessedAt : null),
    runId,
  };
}

/**
 * Why "Run qualification again" cannot run, from the recorded ledger — or null when no qualification of this hypothesis
 * has read its held-out data yet (then the qualification is offered through the normal preview).
 */
export function requalificationRefusal(latestQualification: ResultEntry | null, ledger: HeldOutLedger | null): string | null {
  if (!latestQualification || latestQualification.executionState !== "completed") return null;
  if (ledger && ledger.granted < 1) return null;
  const who = `run ${latestQualification.runId.slice(0, 8)}`;
  return `The held-out set was read once, for qualification, by ${who}${ledger?.accessedAt ? ` at ${ledger.accessedAt.slice(11, 19)} UTC` : ""}. A second qualification read is refused by the held-out ledger; a new question needs new, never-read held-out data and a new pre-registration.`;
}
