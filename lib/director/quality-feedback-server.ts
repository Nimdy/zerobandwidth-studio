import "server-only";
import { createHash } from "node:crypto";
import { DIRECTOR_EVIDENCE_MARKER } from "@/lib/director/authority";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { planningTransaction } from "@/lib/projects/planning/artifact-store";
import { cockpitDb } from "@/lib/server/sqlite";
import type { DirectorQualityReview } from "@/lib/qa/director-quality-review-types";
import type { DirectorQualityFeedbackAssessment, DirectorQualityFeedbackEvent, DirectorQualityFeedbackInput, DirectorQualityFeedbackMeaning, DirectorQualityReviewReading } from "./quality-review-types";

const FEEDBACK_KIND = "project-quality-feedback";
const REPORT_KIND = "project-quality-review";
const meanings: readonly DirectorQualityFeedbackMeaning[] = ["incorrect-observation", "correct-action", "expected", "missing-observation", "calibration-specimen"];
const sha = (value: unknown) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
interface Row { readonly id: string; readonly action_json: string; }

export class DirectorQualityFeedbackError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(message: string, status: 400 | 404 | 409) { super(message); this.name = "DirectorQualityFeedbackError"; this.status = status; }
}
function refuse(message: string, status: 400 | 404 | 409 = 400): never { throw new DirectorQualityFeedbackError(message, status); }
function text(value: unknown, label: string, maximum = 256): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum) return refuse(`${label} needs a nonempty value of at most ${maximum} characters.`);
  return value;
}
function ids(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100 || value.some(id => typeof id !== "string" || !id || id.length > 256)) return refuse(`${label} must be a bounded list of evidence identities.`);
  return [...new Set(value as string[])].sort();
}
function normalize(input: DirectorQualityFeedbackInput): DirectorQualityFeedbackInput & { readonly frameIds: readonly string[]; readonly sourceIds: readonly string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return refuse("A structured quality feedback request is required.");
  const requestId = text(input.requestId, "Feedback request identity"), projectId = text(input.projectId, "Project identity");
  if (!/^[a-zA-Z0-9:_-]+$/.test(requestId)) return refuse("The feedback request identity must be stable and bounded.");
  const sourceSha = text(input.sourceSha, "Review source hash", 64);
  if (!/^[a-f0-9]{64}$/.test(sourceSha)) return refuse("The review source hash must be an exact SHA-256 identity.");
  const reportRequestId = text(input.reportRequestId, "Report request identity"), note = text(input.note, "Feedback note", 4000);
  if (!meanings.includes(input.meaning)) return refuse("Choose an explicit quality feedback meaning.");
  if (input.actor !== "human" && input.actor !== "agent") return refuse("Feedback must identify its human or agent author.");
  if (input.meaning === "missing-observation" ? input.findingId !== null : typeof input.findingId !== "string" || !input.findingId) return refuse("Missing observations need a null finding identity; other feedback must name the exact existing finding.");
  const findingId = input.findingId === null ? null : text(input.findingId, "Finding identity");
  const supersedesId = input.supersedesId === undefined ? undefined : text(input.supersedesId, "Superseded feedback identity");
  const frameIds = ids(input.frameIds, "Frame identities"), sourceIds = ids(input.sourceIds, "Source identities");
  if (input.meaning === "missing-observation" && !frameIds.length && !sourceIds.length) return refuse("A missing observation needs at least one exact report frame or source citation; a note alone cannot establish its evidence.");
  return { requestId, projectId, sourceSha, reportRequestId, findingId, meaning: input.meaning, note, actor: input.actor,
    frameIds, sourceIds, ...(supersedesId ? { supersedesId } : {}) };
}
function parseEvent(row: Row): DirectorQualityFeedbackEvent | null {
  try {
    const value = JSON.parse(row.action_json) as DirectorQualityFeedbackEvent;
    return value.schema === "director-quality-feedback-v1" && value.id === row.id && meanings.includes(value.meaning)
      && (value.actor === "human" || value.actor === "agent") && Array.isArray(value.frames) && Array.isArray(value.sources)
      && Array.isArray(value.frameIds) && Array.isArray(value.sourceIds) && Array.isArray(value.requirementIds)
      && /^[a-f0-9]{64}$/.test(value.reportSha256) ? value : null;
  } catch { return null; }
}
/** The immutable row a report is stored under: one per movie, and one more for each review that finished an incomplete one. */
export function directorQualityReportId(report: Pick<DirectorQualityReview, "projectId" | "scope" | "sourceSha" | "requestId" | "continues">): string {
  return `director-quality-review:${sha([report.projectId, report.scope, report.sourceSha, ...(report.continues?.length ? [report.requestId] : [])])}`;
}
/**
 * Feedback assesses the record it was given on. A review that finished that record keeps its findings, and the artist's
 * assessment of each of them: a finding's id is its content, so the same id is the same observation.
 */
function assesses(event: DirectorQualityFeedbackEvent, report: DirectorQualityReview, reportId: string, reportSha256: string): boolean {
  if (event.reportId === reportId && event.reportSha256 === reportSha256) return true;
  return !!report.continues?.some(earlier => earlier.reportId === event.reportId && earlier.reportSha256 === event.reportSha256)
    && (event.findingId === null || report.findings.some(finding => finding.id === event.findingId));
}
function eventTarget(event: Pick<DirectorQualityFeedbackEvent, "findingId" | "note" | "frameIds" | "sourceIds">): string {
  return event.findingId ?? `missing:${sha([event.note, event.frameIds, event.sourceIds])}`;
}
function active(events: readonly DirectorQualityFeedbackEvent[]): DirectorQualityFeedbackEvent[] {
  const superseded = new Set(events.flatMap(event => event.supersedesId ? [event.supersedesId] : []));
  return events.filter(event => !superseded.has(event.id));
}

/** Append feedback to the existing ledger; never rewrite an observation or grant execution authority. */
export function recordDirectorQualityFeedback(input: DirectorQualityFeedbackInput): DirectorQualityFeedbackEvent {
  const value = normalize(input), requestSha256 = sha(value);
  const id = `director-quality-feedback:${sha([value.projectId, value.requestId])}`;
  return planningTransaction(() => {
    const db = cockpitDb();
    const replayRow = db.prepare("SELECT id, action_json FROM director_ledger WHERE id = ? AND kind = ?").get(id, FEEDBACK_KIND) as Row | undefined;
    if (replayRow) {
      const replay = parseEvent(replayRow);
      if (!replay || replay.requestSha256 !== requestSha256) return refuse("This feedback request identity already belongs to another payload.", 409);
      return replay;
    }
    const reports = db.prepare("SELECT id, action_json FROM director_ledger WHERE kind = ? AND project_id = ?").all(REPORT_KIND, value.projectId) as Row[];
    let matched: { row: Row; report: DirectorQualityReview } | null = null;
    for (const row of reports) {
      try {
        const report = JSON.parse(row.action_json) as DirectorQualityReview;
        if (report.schema === "director-quality-review-v1" && report.projectId === value.projectId && report.sourceSha === value.sourceSha
          && report.requestId === value.reportRequestId && (report.scope === "movie" || report.scope === "coverage") && row.id === directorQualityReportId(report)) matched = { row, report };
      } catch { /* Unreadable historical rows cannot authorize feedback on invented evidence. */ }
    }
    if (!matched) return refuse("No exact immutable quality report matches this project, source and report request.", 404);
    const { row, report } = matched;
    const finding = value.findingId === null ? null : report.findings.find(item => item.id === value.findingId);
    if (value.findingId !== null && !finding) return refuse("The finding does not belong to this exact report.", 404);
    if (value.frameIds.some(frameId => !report.frames.some(frame => frame.id === frameId)) || value.sourceIds.some(sourceId => !report.sources.some(source => source.id === sourceId))) return refuse("Feedback evidence must be a subset of the exact report's frames and sources.", 409);
    const requirementIds = finding ? [...finding.requirementIds] : [];
    const frameIds = [...new Set([...(finding?.evidenceFrameIds ?? []), ...value.frameIds])].sort();
    const sourceIds = [...new Set([...report.requirements.filter(requirement => requirementIds.includes(requirement.id)).map(requirement => requirement.sourceId), ...value.sourceIds])].sort();
    const reportSha256 = sha(row.action_json);
    const previousRows = db.prepare("SELECT id, action_json FROM director_ledger WHERE kind = ? AND project_id = ? ORDER BY created_at, rowid").all(FEEDBACK_KIND, value.projectId) as Row[];
    const previous = previousRows.flatMap(item => { const event = parseEvent(item); return event && assesses(event, report, row.id, reportSha256) ? [event] : []; });
    const target = eventTarget({ findingId: value.findingId, note: value.note, frameIds, sourceIds });
    const current = active(previous).filter(event => eventTarget(event) === target);
    if (current.length && (!value.supersedesId || current.length !== 1 || current[0].id !== value.supersedesId)) return refuse("Feedback already exists for this exact finding. Explicitly supersede its current feedback identity; no earlier decision was erased.", 409);
    if (value.supersedesId && !current.some(event => event.id === value.supersedesId)) return refuse("The superseded feedback is not the active assessment of this exact report target.", 409);
    if (value.actor === "agent" && current.some(event => event.actor === "human")) return refuse("An agent cannot supersede a human's quality assessment. The original assessment remains intact.", 409);
    const createdAt = new Date().toISOString();
    const event: DirectorQualityFeedbackEvent = { schema: "director-quality-feedback-v1", id, requestId: value.requestId, requestSha256,
      projectId: value.projectId, sourceSha: value.sourceSha, scope: report.scope, reportRequestId: report.requestId, reportId: row.id, reportSha256,
      findingId: value.findingId, meaning: value.meaning, note: value.note, actor: value.actor, supersedesId: value.supersedesId ?? null, createdAt,
      requirementIds, frameIds, sourceIds,
      frames: report.frames.filter(frame => frameIds.includes(frame.id)).map(frame => ({ id: frame.id, shotId: frame.shotId, runId: frame.runId, artifactSha256: frame.artifactSha256, sha256: frame.sha256, sourceFrame: frame.sourceFrame })),
      sources: report.sources.filter(source => sourceIds.includes(source.id)).map(source => ({ id: source.id, kind: source.kind, sourcePath: source.sourcePath, sha256: source.sha256 })) };
    db.prepare(`INSERT INTO director_ledger
      (id, kind, project_id, shot_id, title, thought, evidence_json, action_json, status, where_stage, reward_note, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'Quality feedback on immutable evidence', ?, ?, ?, 'recorded', 'gate', ?, ?, ?)`)
      .run(id, FEEDBACK_KIND, event.projectId, finding?.shotIds.length === 1 ? finding.shotIds[0] : null,
        event.note, JSON.stringify([DIRECTOR_EVIDENCE_MARKER, `Report ${event.reportId}; source ${event.sourceSha}; report SHA-256 ${event.reportSha256}`]), JSON.stringify(event), event.note, createdAt, createdAt);
    return event;
  });
}

function assess(findingId: string | null, events: readonly DirectorQualityFeedbackEvent[], applicable: boolean): DirectorQualityFeedbackAssessment {
  const current = active(events), feedbackIds = current.map(event => event.id);
  if (!applicable) return { findingId, disposition: "historical", detection: "unassessed", recommendation: "needs-evidence", reason: `${current.map(event => `${event.actor === "human" ? "Human" : "Agent"} historical ${event.meaning} feedback: ${event.note}`).join(" ")}${current.length ? " " : ""}The feedback belongs to earlier sources; it cannot suppress a current observation or qualify changed media, intent or workflow.`, feedbackIds };
  if (!current.length) return { findingId, disposition: "unassessed", detection: "unassessed", recommendation: "original-proposal", reason: "No explicit assessment of this observation or recommendation is recorded. Generic thumbs do not establish detection accuracy.", feedbackIds };
  if (current.length > 1) return { findingId, disposition: "conflict", detection: "conflict", recommendation: "conflict", reason: "Conflicting unsuperseded feedback remains visible; clarify the exact assessment before acting.", feedbackIds };
  const event = current[0], reason = `${event.actor === "human" ? "Human" : "Agent"} feedback: ${event.note}`;
  switch (event.meaning) {
    case "incorrect-observation": return { findingId, disposition: "disputed", detection: "disputed", recommendation: "withheld", reason: `${reason} The original observation is preserved as disputed. Its repair must not be repeated without new cited evidence and explicit reassessment.`, feedbackIds };
    case "correct-action": return { findingId, disposition: "actionable", detection: "confirmed", recommendation: "proposal-only", reason: `${reason} The correction remains a proposal; no editing, rendering or acceptance is authorized.`, feedbackIds };
    case "expected": return { findingId, disposition: "expected", detection: "confirmed", recommendation: "no-action", reason: `${reason} The observation is acknowledged as expected or not applicable to this exact intent. Preserve it without recommending its repair.`, feedbackIds };
    case "calibration-specimen": return { findingId, disposition: "specimen", detection: "confirmed", recommendation: "preserve-specimen", reason: `${reason} Preserve this exact calibration specimen. Detection remains recorded; do not retake or suppress the defect class elsewhere.`, feedbackIds };
    case "missing-observation": return { findingId, disposition: "missing", detection: event.actor === "human" ? "user-reported-unverified" : "agent-reported-unverified", recommendation: "needs-evidence", reason: `${reason} This is a reported omission, not a model-observed or verified visual defect. Inspect its exact cited evidence before recommending a repair.`, feedbackIds };
  }
}

/** Read-only overlay: immutable observations, receipts, source hashes and cached reports stay unchanged. */
export function projectDirectorQualityFeedback(reading: DirectorQualityReviewReading): DirectorQualityReviewReading {
  const report = reading.report;
  if (!report || report.projectId !== reading.projectId || report.sourceSha !== reading.sourceSha || report.scope !== reading.scope) return { ...reading, feedback: { events: [], assessments: [], applicable: false } };
  const reportSha256 = sha(JSON.stringify(report)), expectedReportId = directorQualityReportId(report);
  const stored = readExistingDirectorLedger(db => ({
    report: db.prepare("SELECT id, action_json, reward, reward_note FROM director_ledger WHERE id = ? AND kind = ? AND project_id = ?").get(expectedReportId, REPORT_KIND, reading.projectId) as (Row & { readonly reward: number | null; readonly reward_note: string | null }) | undefined,
    feedback: db.prepare("SELECT id, action_json FROM director_ledger WHERE kind = ? AND project_id = ? ORDER BY created_at, rowid").all(FEEDBACK_KIND, reading.projectId) as Row[],
  }));
  const rows = stored?.feedback ?? [];
  const usefulness = stored?.report && sha(stored.report.action_json) === reportSha256
    ? { ledgerId: expectedReportId, reward: stored.report.reward === 1 || stored.report.reward === -1 ? stored.report.reward as 1 | -1 : null,
      note: typeof stored.report.reward_note === "string" ? stored.report.reward_note : null }
    : undefined;
  const events = rows.flatMap(row => { const event = parseEvent(row); return event && event.projectId === report.projectId && event.sourceSha === report.sourceSha
    && event.scope === report.scope && assesses(event, report, expectedReportId, reportSha256) ? [event] : []; });
  const applicable = !reading.stale;
  const assessments = report.findings.map(finding => assess(finding.id, events.filter(event => event.findingId === finding.id), applicable));
  for (const event of active(events.filter(item => item.findingId === null))) assessments.push(assess(null, [event], applicable));
  return { ...reading, feedback: { events, assessments, applicable, ...(usefulness ? { usefulness } : {}) } };
}
