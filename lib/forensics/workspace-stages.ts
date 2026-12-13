/** Presentation model for the investigator workspace: the four investigative stages that group the
 * workspace views, a case-wide progress projection read from recorded instrument states, and the recent
 * recorded activity. Nothing here admits work, infers a result or counts a refusal at admission as a run:
 * every number is read from sealed receipts, recorded attempts or the case audit. */
import { instrumentStatus, mediaKind, type InstrumentState } from "./investigation-map";
import type { ForensicCaseView } from "./view-types";
import { sceneViewNoteName } from "./scene-source-types";

export type WorkspaceView = "overview" | "evidence" | "analyze" | "coverage" | "compare" | "findings" | "lineage" | "reports" | "history";
export type WorkspaceStageId = "explore" | "examine" | "interpret" | "report";
export interface WorkspaceStage { id: WorkspaceStageId; label: string; purpose: string; views: readonly (readonly [WorkspaceView, string])[] }

/** Explore → Examine → Interpret → Report. Every view stays directly reachable; the stage only groups it. */
export const WORKSPACE_STAGES: readonly WorkspaceStage[] = Object.freeze([
  { id: "explore", label: "Explore", purpose: "What evidence is in this investigation", views: [["overview", "Overview"], ["evidence", "Evidence"]] },
  { id: "examine", label: "Examine", purpose: "Run and review instruments on the evidence", views: [["analyze", "Analyze"], ["coverage", "Coverage"], ["compare", "Compare"]] },
  { id: "interpret", label: "Interpret", purpose: "Record findings and trace what supports them", views: [["findings", "Findings"], ["lineage", "Lineage"]] },
  { id: "report", label: "Report", purpose: "Seal reports and review the durable record", views: [["reports", "Reports"], ["history", "History"]] },
] as const);
export const WORKSPACE_VIEWS: readonly (readonly [WorkspaceView, string])[] = WORKSPACE_STAGES.flatMap(s => s.views);
export const stageOf = (view: WorkspaceView): WorkspaceStage => WORKSPACE_STAGES.find(s => s.views.some(([id]) => id === view)) ?? WORKSPACE_STAGES[0];

export const STATE_ORDER: readonly InstrumentState[] = ["completed", "unsupported", "failed", "running", "not-run"];

/** Each source's recorded instrument states, and their sum over the case. A source with no recorded attempt for an
 * instrument counts as "not-run", which is never a measurement of absence. */
export interface CaseProgress {
  counts: Record<InstrumentState, number>;
  total: number;
  sources: { evidenceId: string; kind: ReturnType<typeof mediaKind>; counts: Record<InstrumentState, number>; total: number }[];
}
const emptyCounts = (): Record<InstrumentState, number> => ({ completed: 0, unsupported: 0, failed: 0, running: 0, "not-run": 0 });
export function caseProgress(detail: ForensicCaseView): CaseProgress {
  const counts = emptyCounts(), sources: CaseProgress["sources"] = [];
  for (const e of detail.evidence) {
    const own = emptyCounts(), rows = instrumentStatus(detail, e.id);
    for (const row of rows) { own[row.state]++; counts[row.state]++; }
    sources.push({ evidenceId: e.id, kind: mediaKind(e.declaredMime), counts: own, total: rows.length });
  }
  return { counts, total: STATE_ORDER.reduce((n, s) => n + counts[s], 0), sources };
}

/** Recorded activity, newest first: sealed receipts, settled or active attempts without a receipt, exports and
 * notes. Each row names the record it was read from. */
export interface ActivityRow { id: string; at: string; kind: "receipt" | "attempt" | "export" | "note" | "evidence"; label: string; detail: string; tone: "good" | "unknown" | "danger" | "neutral"; receiptId?: string; evidenceId?: string }
export function recentActivity(detail: ForensicCaseView, limit = 8): ActivityRow[] {
  const rows: ActivityRow[] = [];
  const sourceName = (experimentId: string) => { const spec = detail.experiments.find(s => s.id === experimentId); const e = spec && detail.evidence.find(x => x.id === spec.inputs[0]?.evidenceId); return { spec, e }; };
  for (const r of detail.receipts) {
    const { e } = sourceName(r.experimentId);
    rows.push({ id: `receipt:${r.id}`, at: r.sealedAt, kind: "receipt", label: `${r.analyzer.id} receipt sealed`, detail: `${r.completion === "complete" ? "Complete" : "Failed"}${e ? ` · ${e.originalFilename}` : ""}`,
      tone: r.completion === "complete" ? "good" : "danger", receiptId: r.id, evidenceId: e?.id });
  }
  for (const a of detail.attempts) {
    if (detail.receipts.some(r => r.attemptId === a.id)) continue;
    const { spec, e } = sourceName(a.experimentId);
    rows.push({ id: `attempt:${a.id}`, at: a.updatedAt, kind: "attempt", label: `${spec?.analyzer.id ?? "Inspection"} ${a.status}`, detail: e?.originalFilename ?? "attempt without a sealed receipt",
      tone: a.status === "queued" || a.status === "running" ? "unknown" : a.status === "succeeded" ? "good" : a.status === "cancelled" ? "neutral" : "danger", evidenceId: e?.id });
  }
  for (const a of detail.audit) {
    if (a.kind === "export-created") {
      const schema = typeof a.details.schema === "string" ? a.details.schema : "", receiptId = typeof a.details.receiptId === "string" ? a.details.receiptId : undefined;
      const receipt = receiptId ? detail.receipts.find(r => r.id === receiptId) : undefined, sha = typeof a.details.sha256 === "string" ? ` · SHA-256 ${a.details.sha256.slice(0, 10)}…` : "";
      const label = schema.startsWith("forensic-case-export/") ? "Case report sealed" : schema === "forensic-investigator-export/v1" ? "Investigator report sealed" : "Receipt bundle exported";
      rows.push({ id: `export:${a.id}`, at: a.at, kind: "export", label, detail: `${receipt ? `${receipt.analyzer.id} receipt` : "archive"}${sha}`, tone: "neutral", receiptId: receipt ? receiptId : undefined });
    }
    else if (a.kind === "human-note") { const view = sceneViewNoteName(a.details.note); rows.push({ id: `note:${a.id}`, at: a.at, kind: "note", label: view === null ? "Analyst note" : "Saved scene view", detail: view ?? (typeof a.details.note === "string" ? a.details.note.slice(0, 90) : "note"), tone: "neutral" }); }
    else if (a.kind === "evidence-acquired") { const e = detail.evidence.find(x => x.id === a.subjectId); rows.push({ id: `evidence:${a.id}`, at: a.at, kind: "evidence", label: "Original preserved", detail: e?.originalFilename ?? a.subjectId, tone: "neutral", evidenceId: e?.id }); }
  }
  return rows.sort((x, y) => y.at.localeCompare(x.at) || x.id.localeCompare(y.id)).slice(0, limit);
}

/** Raster dimensions read only from a completed receipt's recorded facts (the guide's identity facts, each naming
 * its receipt). Absent or non-integer facts stay absent: nothing is decoded or estimated here. */
export function recordedPixels(facts: readonly { label: string; value: string; receiptId: string }[]): { width: number; height: number; receiptIds: string[] } | null {
  const width = facts.find(f => /\bwidth\b/i.test(f.label)), height = facts.find(f => /\bheight\b/i.test(f.label));
  const w = width && /^\d+$/.test(width.value.trim()) ? Number(width.value) : NaN, h = height && /^\d+$/.test(height.value.trim()) ? Number(height.value) : NaN;
  return Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0 ? { width: w, height: h, receiptIds: [...new Set([width!.receiptId, height!.receiptId])] } : null;
}
