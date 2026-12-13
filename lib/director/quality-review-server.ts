import "server-only";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { readExistingDirectorLedger } from "@/lib/director/read-store";
import { appendDirectorMessage } from "@/lib/projects/director";
import { PlanningError, planningTransaction } from "@/lib/projects/planning/artifact-store";
import { isTypedRefusal, refusalText } from "@/lib/server/refusal-text";
import { getProjectReadOnly } from "@/lib/projects/store";
import { listActiveGpuJobs } from "@/lib/projects/gpu-job-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { DIRECTOR_EVIDENCE_MARKER } from "@/lib/director/authority";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";
import {
  prepareDirectorQualityReview,
  executeDirectorQualityReview,
  directorQualityEditorMaster,
} from "@/lib/qa/director-quality-review-server";
import type { DirectorQualityCheckpoint, DirectorQualityEarlierRecord, DirectorQualityPass, DirectorQualityReview, DirectorQualityReviewPacket, DirectorQualityScope } from "@/lib/qa/director-quality-review-types";
import type { ComfyRef } from "@/lib/projects/types";
import type { DirectorQualityReviewReading } from "./quality-review-types";
import { directorQualityReportId, projectDirectorQualityFeedback } from "./quality-feedback-server";
import { DIRECTOR_QUALITY_CANNOT_FINISH, DIRECTOR_QUALITY_FINISH_NEXT, DIRECTOR_QUALITY_STOPPING, directorQualityFinishable, directorQualityIncompleteHeadline, directorQualityInspectedFrames, directorQualityStopHeadline, directorQualityStopNext } from "./quality-review-stop";

const REQUEST_KIND = "project-quality-request";
const REPORT_KIND = "project-quality-review";
const STOP_KIND = "project-quality-stop";
interface QualityCursor {
  readonly schema: "director-quality-request-v1";
  readonly packet: DirectorQualityReviewPacket;
  readonly reading: DirectorQualityReviewReading;
  readonly userMessageId: string | null;
  readonly announced: boolean;
  readonly checkpoints: readonly DirectorQualityCheckpoint[];
  /** The incomplete records this request was asked to finish, oldest first; absent when it is answered by the newest record. */
  readonly continues?: readonly DirectorQualityEarlierRecord[];
}
interface Row { id: string; action_json: string; }

export interface DirectorQualityDependencies {
  readonly prepare: typeof prepareDirectorQualityReview;
  readonly execute: typeof executeDirectorQualityReview;
  readonly wake: () => Promise<void>;
  /** Other work of the same QA worker, which goes between a review's passes; null when there is none. */
  readonly otherWork: () => string | null;
}
const DEPENDENCIES: DirectorQualityDependencies = {
  prepare: prepareDirectorQualityReview,
  execute: executeDirectorQualityReview,
  // The existing QA worker owns startup, serialization, waiting and recovery.
  // A conversation request does not create a parallel model worker.
  wake: async () => (await import("@/lib/receipts/ltx-reference-measurement-server")).ensureLtxReferenceSemanticMeasurementWorker(),
  otherWork: () => null,
};

function cursorId(projectId: string, requestId: string): string {
  return `director-quality-request:${sha256Hex(JSON.stringify([projectId, requestId]))}`;
}
function parseCursor(row: Row): QualityCursor | null {
  try {
    const value = JSON.parse(row.action_json) as QualityCursor;
    return value.schema === "director-quality-request-v1"
      && value.reading.schema === "director-quality-reading-v1"
      && value.packet.projectId === value.reading.projectId
      && value.packet.sourceSha === value.reading.sourceSha
      && /^[a-f0-9]{64}$/.test(value.packet.sourceSha)
      ? value : null;
  } catch { return null; }
}
function requestRow(id: string): Row | null {
  return readExistingDirectorLedger(db => db.prepare(
    "SELECT id, action_json FROM director_ledger WHERE id = ? AND kind = ?",
  ).get(id, REQUEST_KIND) as Row | undefined) ?? null;
}
function cursors(projectId?: string): { row: Row; cursor: QualityCursor }[] {
  const rows = readExistingDirectorLedger(db => db.prepare(
    `SELECT id, action_json FROM director_ledger WHERE kind = ?${projectId ? " AND project_id = ?" : ""} ORDER BY created_at, rowid`,
  ).all(...(projectId ? [REQUEST_KIND, projectId] : [REQUEST_KIND])) as Row[]) ?? [];
  return rows.flatMap(row => { const cursor = parseCursor(row); return cursor ? [{ row, cursor }] : []; });
}
function sameSourceCursors(projectId: string, packet: DirectorQualityReviewPacket): { row: Row; cursor: QualityCursor }[] {
  return cursors(projectId).filter(({ cursor }) => cursor.packet.scope === packet.scope && cursor.packet.sourceSha === packet.sourceSha);
}
/**
 * A render-hook request queued beside an earlier request for the same sources, before this hook asked once per source
 * (Four Seasons take 3, 2026-11-20: 32 rows for one finished movie). Once that earlier request has put its outcome in
 * the conversation, this one has nothing to add, whether the outcome is a review or a stop: it takes that outcome
 * without a second chat turn. (The cut changed take 3's sources while the first review ran, so every one of the 32
 * would otherwise have stopped on "sources changed" and posted that, one by one.) An artist's own request is always
 * answered.
 */
function renderDuplicateOfDelivered(row: Row, cursor: QualityCursor): DirectorQualityReviewReading | null {
  if (cursor.userMessageId !== null || !cursor.reading.requestId.startsWith("render-")) return null;
  const delivered = sameSourceCursors(cursor.packet.projectId, cursor.packet).findLast(other => other.row.id !== row.id && other.cursor.announced
    && other.cursor.reading.status !== "queued" && other.cursor.reading.status !== "running");
  return delivered?.cursor.reading ?? null;
}
/** The newest record of this exact movie. Finishing a review adds a record; the one it finished stays as it was written. */
function newestReport(packet: DirectorQualityReviewPacket): { readonly report: DirectorQualityReview; readonly record: DirectorQualityEarlierRecord } | null {
  const rows = readExistingDirectorLedger(db => db.prepare(
    "SELECT id, action_json FROM director_ledger WHERE project_id = ? AND kind = ? AND instr(action_json, ?) > 0 ORDER BY created_at DESC, rowid DESC",
  ).all(packet.projectId, REPORT_KIND, packet.sourceSha) as Row[]) ?? [];
  for (const row of rows) try {
    const report = JSON.parse(row.action_json) as DirectorQualityReview;
    if (report.schema === "director-quality-review-v1" && report.projectId === packet.projectId && report.scope === packet.scope && report.sourceSha === packet.sourceSha) {
      return { report, record: { reportId: row.id, reportSha256: sha256Hex(row.action_json), requestId: report.requestId, completedAt: report.completedAt } };
    }
  } catch { /* An unreadable row answers nothing. */ }
  return null;
}
/** Every pass another request asked about this exact movie. The engine keeps the ones that answered the same question. */
function earlierPasses(row: Row, packet: DirectorQualityReviewPacket): DirectorQualityPass[] {
  return [...sameSourceCursors(packet.projectId, packet).flatMap(other => other.row.id === row.id ? [] : (other.cursor.checkpoints ?? []).flatMap(checkpoint => checkpoint.pass ? [checkpoint.pass] : [])),
    ...newestReport(packet)?.report.passes ?? []];
}

const stopId = (id: string) => `${id}:stop`;
function stopRequested(id: string): boolean {
  return !!readExistingDirectorLedger(db => db.prepare("SELECT 1 FROM director_ledger WHERE id = ? AND kind = ?").get(stopId(id), STOP_KIND));
}
/**
 * STOP A REVIEW (#392). A 40-Shot movie is about a hundred passes of a CPU reader, so the artist can stop one: the queue's
 * own stop (`killQueueItem`) ends here. It is a row of its own because the worker owns the request's row while it reads.
 * The pass being read now finishes; nothing after it is asked, and what was answered is kept for the next press.
 */
export function stopDirectorQualityReview(workId: string): boolean {
  const named = /^quality-review:([^:]+):(.+)$/.exec(workId), id = named ? cursorId(named[1], named[2]) : null;
  const row = id ? requestRow(id) : null, reading = row ? parseCursor(row)?.reading : null;
  if (!id || !reading || reading.status !== "queued" && reading.status !== "running") return false;
  const now = new Date().toISOString();
  planningTransaction(() => {
    cockpitDb().prepare(`INSERT OR IGNORE INTO director_ledger (id, kind, project_id, title, evidence_json, status, created_at, updated_at)
      VALUES (?, ?, ?, 'The artist stopped this quality review', '[]', 'recorded', ?, ?)`).run(stopId(id), STOP_KIND, reading.projectId, now, now);
    // The conversation's poll reads again when a request's row moves.
    cockpitDb().prepare("UPDATE director_ledger SET updated_at = ? WHERE id = ? AND kind = ?").run(now, id, REQUEST_KIND);
  });
  return true;
}
/** Cursor updates never rewrite a completed report or an artist verdict. */
function updateCursor(row: Row, previous: QualityCursor, reading: DirectorQualityReviewReading, announced = previous.announced, checkpoints = previous.checkpoints): QualityCursor {
  const next: QualityCursor = { ...previous, reading, announced, checkpoints };
  const changed = cockpitDb().prepare(
    "UPDATE director_ledger SET action_json = ?, status = ?, updated_at = ? WHERE id = ? AND kind = ? AND action_json = ?",
  ).run(JSON.stringify(next), reading.status, new Date().toISOString(), row.id, REQUEST_KIND, row.action_json);
  if (Number(changed.changes) !== 1) throw new PlanningError("The quality review cursor changed; reconnect to its existing request.", 409);
  row.action_json = JSON.stringify(next);
  return next;
}

/**
 * The coverage review a take proposal carries, said AFTER the proposal (owner's Film, 2026-12-01: "Make another take of
 * Shot 11" answered with four paragraphs of an empty, inconclusive review before the take). A completed review with no
 * findings is one plain line; anything else (findings, a stop, a part left unreviewed, a queued or failed review) is the
 * review's whole text.
 */
export function qualityReviewCoverageNote(reading: DirectorQualityReviewReading): string {
  const report = reading.report;
  if (!reading.stale && report && reading.status !== "queued" && reading.status !== "running" && report.findings.length === 0 && !directorQualityStopHeadline(report) && !directorQualityIncompleteHeadline(report)) {
    return report.frames.length
      ? `A coverage review of the film alongside this proposal found nothing to flag in ${report.frames.length} sampled frames; sampling does not qualify the whole movie.`
      : "A coverage review of the film's plan alongside this proposal found nothing to flag; it read the plan, not the pictures.";
  }
  return qualityReviewText(reading);
}
/** Pure presentation: completed inference never means artist acceptance or quality qualification. */
export function qualityReviewText(reading: DirectorQualityReviewReading): string {
  if (reading.stale) return "This quality review belongs to earlier project sources. Its evidence is preserved; request a review of the current movie before relying on it.";
  if (reading.status === "queued" || reading.status === "running") return `Quality review ${reading.status}: ${reading.phase}. I am comparing the approved requirements and ${reading.scope === "movie" ? "actual retained footage" : "planned story coverage"}. No creative record or generation Run is changed.`;
  if (!reading.report) return `Quality review could not qualify this movie: ${reading.error ?? "the evidence is unavailable"}. No render or creative correction was performed.`;
  const report = reading.report;
  const stopped = directorQualityStopHeadline(report);
  if (stopped) return [stopped, directorQualityStopNext(report), report.omissions[0] ?? "", "No render or creative correction was performed."].filter(Boolean).join("\n\n");
  const usefulness = reading.feedback?.usefulness;
  const usefulnessText = usefulness?.reward || usefulness?.note
    ? `Overall review usefulness: ${usefulness.reward === -1 ? "rated unhelpful" : usefulness.reward === 1 ? "rated helpful" : "not rated"}${usefulness.note ? ` — ${usefulness.note}` : ""}. This does not establish whether any observation is accurate.` : null;
  const incomplete = directorQualityIncompleteHeadline(report), inspected = directorQualityInspectedFrames(report).length;
  const inspection = inspected
    ? `${inspected} sampled frames were visually inspected. Sampling does not qualify the whole movie.`
    : "Story coverage only: no visual inspection was performed (0 sampled frames). This review cannot qualify the movie's images or footage.";
  const rows = report.findings.slice(0, 3).map(finding => {
    const shots = finding.shotIds.map(id => report.shots.find(shot => shot.shotId === id)?.number).filter(number => number != null);
    const frame = report.frames.find(item => finding.evidenceFrameIds.includes(item.id));
    const time = frame ? ` at ${frame.movieSeconds.toFixed(2)}s` : "";
    const assessment = reading.feedback?.assessments.find(item => item.findingId === finding.id);
    // A finding read from the plan's words evaluated no Run: it never reads as something seen in the Shot.
    const label = `${shots.length ? `${finding.runIds?.length === 0 ? "Plan of " : ""}Shot ${shots.join(", ")}` : "Story coverage"}${time}`;
    if (assessment && !["original-proposal", "proposal-only"].includes(assessment.recommendation)) {
      return `${label} · ${assessment.disposition}: ${assessment.reason} The original model observation remains in the evidence record.`;
    }
    return `${label} · ${finding.classification}: ${finding.observed}${assessment?.disposition === "actionable" ? `\n${assessment.reason}` : ""}`;
  });
  const missing = reading.feedback?.assessments.filter(item => item.findingId === null).map(item => item.reason) ?? [];
  return [...(incomplete ? [`${incomplete} ${directorQualityFinishable(report) ? DIRECTOR_QUALITY_FINISH_NEXT : DIRECTOR_QUALITY_CANNOT_FINISH}`] : []), `Quality review ${reading.status}. ${report.findings.length} recorded model finding(s).`, inspection, ...(usefulnessText ? [usefulnessText] : []), ...rows, ...missing,
    ...(report.findings.length > rows.length ? [`${report.findings.length - rows.length} additional findings, with exact requirements, frames and proposed corrections, are in the same review below.`] : []),
    ...(report.omissions.length ? [`${report.omissions.length} evidence omission(s) remain; inspect the stated limits before relying on this review.`] : []),
    "These are proposals for review, not edits, artistic acceptance or permission to rerender. No movie is quality-qualified merely because the review completed."].join("\n\n");
}

async function currentReading(cursor: QualityCursor, prepare: DirectorQualityDependencies["prepare"]): Promise<DirectorQualityReviewReading> {
  const projectId = cursor.packet.projectId, project = await getProjectReadOnly(projectId);
  const pending = cursor.reading.status === "queued" || cursor.reading.status === "running";
  const reading = pending && stopRequested(cursorId(projectId, cursor.reading.requestId)) ? { ...cursor.reading, phase: DIRECTOR_QUALITY_STOPPING } : cursor.reading;
  if (!project || project.updatedAt !== cursor.packet.projectUpdatedAt) return projectDirectorQualityFeedback({ ...reading, stale: true });
  try {
    // Timestamp equality cannot establish image identity: accepted bytes at a
    // locator can drift without any project JSON writer running.
    const current = await prepare(projectId, cursor.packet.scope);
    return projectDirectorQualityFeedback({ ...reading, stale: current.sourceSha !== cursor.packet.sourceSha });
  } catch (error) {
    /* The reading is saved in the conversation: a typed refusal keeps its words, anything else is logged (P0 #18). */
    const reason = refusalText(error, "they could not be read", "Verifying a Director quality review's current sources failed");
    return projectDirectorQualityFeedback({ ...reading, stale: true, error: `Current quality sources could not be verified: ${reason}` });
  }
}

/**
 * A change mark for this project's quality-review cursors, read without parsing them or re-preparing a source: it
 * moves when a review is requested and whenever its cursor is updated. The Director's polled reading compares it
 * with the one its last exact reading saw, and reads exactly again on any difference. It asserts no currency.
 */
export function readDirectorQualityReviewWatermark(projectId: string): string {
  const row = readExistingDirectorLedger(db => db.prepare(
    "SELECT COUNT(*) AS count, MAX(updated_at) AS updated FROM director_ledger WHERE kind = ? AND project_id = ?",
  ).get(REQUEST_KIND, projectId) as { count: number; updated: string | null } | undefined);
  return row ? `${row.count}:${row.updated ?? ""}` : "no-ledger";
}

/** Read exact source identities; never run a model, schedule work or save a verdict. */
export async function readDirectorQualityReview(projectId: string, overrides: Partial<Pick<DirectorQualityDependencies, "prepare">> & { readonly reportRequestId?: string; readonly sourceSha?: string } = {}): Promise<DirectorQualityReviewReading | null> {
  const matches = cursors(projectId).filter(({ cursor }) => (!overrides.reportRequestId || cursor.reading.report?.requestId === overrides.reportRequestId)
    && (!overrides.sourceSha || cursor.reading.sourceSha === overrides.sourceSha));
  const latest = matches.at(-1)?.cursor;
  return latest ? currentReading(latest, overrides.prepare ?? DEPENDENCIES.prepare) : null;
}

/**
 * One review request as its ledger row records it now, by the request id it was made under: its status as the worker
 * last wrote it. No preparation is run (its sources are not re-read), so it carries no staleness judgement; the
 * Director's turn outcome reads it to say what the request it made became (`command-outcome-server.ts`).
 */
export function readDirectorQualityReviewRequest(projectId: string, requestId: string): DirectorQualityReviewReading | null {
  const row = requestRow(cursorId(projectId, requestId)), cursor = row ? parseCursor(row) : null;
  return cursor && cursor.reading.projectId === projectId ? cursor.reading : null;
}

/** Explicit conversation or the master-export hook; no creative authority is granted here. */
export async function requestDirectorQualityReview(
  projectId: string,
  input: { readonly requestId: string; readonly scope: DirectorQualityScope; readonly userMessageId?: string; readonly oncePerSource?: boolean;
    /** The artist asked for this review: an incomplete record of the same movie is finished, not returned. One press, one attempt. */
    readonly finish?: boolean },
  overrides: Partial<DirectorQualityDependencies> = {},
): Promise<DirectorQualityReviewReading> {
  if (!/^[a-zA-Z0-9:_-]{1,256}$/.test(input.requestId)) throw new PlanningError("Quality review needs a bounded stable request identity.", 409);
  if (input.scope !== "movie" && input.scope !== "coverage") throw new PlanningError("Unknown quality review scope.", 409);
  const deps = { ...DEPENDENCIES, ...overrides };
  const id = cursorId(projectId, input.requestId), existingRow = requestRow(id);
  if (existingRow) {
    const existing = parseCursor(existingRow);
    if (!existing || existing.reading.projectId !== projectId || existing.reading.scope !== input.scope) throw new PlanningError("This review request already belongs to different sources or scope.", 409);
    if (existing.reading.status === "queued" || existing.reading.status === "running") await deps.wake();
    return currentReading(existing, deps.prepare);
  }
  const packet = await deps.prepare(projectId, input.scope);
  const reading = planningTransaction(() => {
    // Two concurrent transports can both finish preparation. The stable
    // request identity, checked again under the transaction, wins unchanged.
    const concurrent = requestRow(id);
    if (concurrent) {
      const saved = parseCursor(concurrent);
      if (!saved || saved.reading.projectId !== projectId || saved.reading.scope !== input.scope) throw new PlanningError("This quality request identity is already occupied.", 409);
      return saved.reading;
    }
    // An automatic hook asks for the movie, not for its own review: the newest request for these exact
    // sources answers it, queued, running or done.
    const sameMovie = input.oncePerSource ? sameSourceCursors(projectId, packet).at(-1) : undefined;
    if (sameMovie) return sameMovie.cursor.reading;
    const saved = newestReport(packet), finishes = !!input.finish && !!saved && directorQualityFinishable(saved.report), report = finishes ? null : saved?.report ?? null;
    const value: DirectorQualityReviewReading = {
      schema: "director-quality-reading-v1", requestId: input.requestId, projectId, sourceSha: packet.sourceSha,
      scope: packet.scope, status: report?.status ?? "queued", phase: report ? "Saved source-bound review" : finishes ? "Waiting to finish the parts that were not reviewed" : "Waiting for the shared QA reservation",
      requestedAt: new Date().toISOString(), completedAt: report?.completedAt ?? null, report, error: null, stale: false,
    };
    const cursor: QualityCursor = { schema: "director-quality-request-v1", packet, reading: value, userMessageId: input.userMessageId ?? null, announced: !!report, checkpoints: [],
      ...(finishes ? { continues: [...saved.report.continues ?? [], saved.record] } : {}) };
    cockpitDb().prepare(`INSERT INTO director_ledger
      (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
      VALUES (?, ?, ?, 'Source-grounded Director quality review', NULL, ?, ?, ?, 'gate', ?, ?)`)
      .run(id, REQUEST_KIND, projectId, JSON.stringify([DIRECTOR_EVIDENCE_MARKER]), JSON.stringify(cursor), value.status, value.requestedAt, value.requestedAt);
    return value;
  });
  if (reading.status === "queued" || reading.status === "running") await deps.wake();
  return projectDirectorQualityFeedback(reading);
}

export function hasPendingDirectorQualityReview(): boolean {
  return cursors().some(({ cursor }) => cursor.reading.status === "queued" || cursor.reading.status === "running" || !cursor.announced);
}

async function announce(row: Row, reading: DirectorQualityReviewReading): Promise<void> {
  const messageId = `${row.id}:completed`;
  // appendDirectorMessage's general recent-message reader is bounded. Check
  // this exact historical ID first so recovery can never replace an old turn.
  if (readExistingDirectorLedger(db => db.prepare("SELECT 1 FROM director_ledger WHERE id = ? AND project_id = ? AND kind = 'project-chat-director'").get(messageId, reading.projectId))) return;
  await appendDirectorMessage(reading.projectId, {
    role: "assistant", shotId: null, shotLabel: null, action: "reply", text: qualityReviewText(reading),
    conversation: { kind: "reply", source: "system", qualityReview: reading },
  }, [`Quality review source ${reading.sourceSha}; existing receipt/Director evidence only; no acceptance or rendering.`], { id: messageId });
}

/** One finite unit, called by the existing semantic QA worker after CV work. */
export async function runNextDirectorQualityReview(
  overrides: Partial<DirectorQualityDependencies> = {},
): Promise<{ worked: boolean; deferred: boolean; pending: boolean }> {
  const item = cursors().find(({ cursor }) => cursor.reading.status === "queued" || cursor.reading.status === "running" || !cursor.announced);
  if (!item) return { worked: false, deferred: false, pending: false };
  const deps = { ...DEPENDENCIES, ...overrides }, { row } = item;
  let cursor = item.cursor;
  const progress = (phase: string) => { cursor = updateCursor(row, cursor, { ...cursor.reading, status: "running", phase }); };
  const checkpoint = (value: DirectorQualityCheckpoint) => {
    if (value.sourceSha !== cursor.packet.sourceSha) throw new PlanningError("A quality checkpoint belongs to different source evidence.", 409);
    const previous = cursor.checkpoints ?? [];
    const exact = previous.find(saved => saved.passId === value.passId && saved.inputSha256 === value.inputSha256);
    if (exact?.state === "complete" && value.state === "started") throw new PlanningError("A completed quality observation cannot be admitted again.", 409);
    const saved = previous.filter(item => item.passId !== value.passId || item.inputSha256 !== value.inputSha256);
    cursor = updateCursor(row, cursor, cursor.reading, cursor.announced, [...saved, value]);
  };
  const deliver = async () => {
    // A lost acknowledgement may be delivered after source edits. Preserve
    // the old result while making that historical scope explicit in Chat.
    const reading = await currentReading(cursor, deps.prepare);
    await announce(row, reading);
    cursor = updateCursor(row, cursor, cursor.reading, true);
  };
  const duplicate = renderDuplicateOfDelivered(row, cursor);
  if (duplicate) {
    updateCursor(row, cursor, { ...cursor.reading, status: duplicate.status, phase: "Same movie as an earlier request; its outcome is already in the conversation",
      completedAt: duplicate.completedAt, report: duplicate.report, error: duplicate.error }, true);
    return { worked: true, deferred: false, pending: hasPendingDirectorQualityReview() };
  }
  if (!["queued", "running"].includes(cursor.reading.status)) {
    await deliver();
    return { worked: true, deferred: false, pending: hasPendingDirectorQualityReview() };
  }
  try {
    const current = await deps.prepare(cursor.packet.projectId, cursor.packet.scope);
    if (current.sourceSha !== cursor.packet.sourceSha) throw new PlanningError("Project sources changed before this quality review; request the current movie. The earlier request is preserved.", 409);
    progress("Reading approved sources and exact retained footage");
    // The newest record answers, unless it is one this request was asked to finish.
    const newest = newestReport(cursor.packet), continues = cursor.continues ?? [];
    const report = newest && !continues.some(earlier => earlier.reportId === newest.record.reportId) ? newest.report : await deps.execute(cursor.packet, {
      requestId: cursor.reading.requestId, onProgress: progress, checkpoints: cursor.checkpoints ?? [], onCheckpoint: checkpoint,
      earlier: earlierPasses(row, cursor.packet), continues, cancelled: () => stopRequested(row.id), giveWay: deps.otherWork,
    });
    if (report.projectId !== cursor.packet.projectId || report.sourceSha !== cursor.packet.sourceSha || report.scope !== cursor.packet.scope) throw new PlanningError("The critic returned a different source identity; its result was not projected.", 409);
    if (report.stopped) {
      /*
       * A REVIEW THAT STOPPED IS NOT THIS MOVIE'S EVIDENCE (2026-11-22). The immutable report is one per project,
       * scope and source, and a request for the same source is answered from it: stored there, take 6's dead-reader
       * review would have answered every later request for that movie, with the reader long since back. It stays on its
       * own request, where its card and conversation turn read it, and the artist asking again finishes it. The
       * export hook asks once per source, so nothing retries it on its own.
       */
      cursor = updateCursor(row, cursor, { ...cursor.reading, status: "failed",
        phase: report.stopped.reason === "cancelled" ? "Stopped by you; no creative changes" : "Stopped: the picture reader was not answering; no creative changes",
        completedAt: report.completedAt, report, error: null });
      await deliver();
      return { worked: true, deferred: false, pending: hasPendingDirectorQualityReview() };
    }
    planningTransaction(() => {
      const id = directorQualityReportId(report), db = cockpitDb(), serialized = JSON.stringify(report);
      db.prepare(`INSERT OR IGNORE INTO director_ledger
        (id, kind, project_id, title, thought, evidence_json, action_json, status, where_stage, created_at, updated_at)
        VALUES (?, ?, ?, 'Immutable source-grounded quality evidence', NULL, ?, ?, ?, 'gate', ?, ?)`)
        .run(id, REPORT_KIND, report.projectId, JSON.stringify([DIRECTOR_EVIDENCE_MARKER]), serialized, report.status, report.completedAt, report.completedAt);
      const saved = db.prepare("SELECT action_json FROM director_ledger WHERE id = ? AND kind = ?").get(id, REPORT_KIND) as { action_json: string };
      const authoritative = JSON.parse(saved.action_json) as DirectorQualityReview;
      cursor = updateCursor(row, cursor, { ...cursor.reading, status: authoritative.status,
        phase: directorQualityIncompleteHeadline(authoritative) ? "Finished with parts not reviewed; no creative changes applied" : "Every part was reviewed; ready for evidence review, no creative changes applied", completedAt: authoritative.completedAt, report: authoritative, error: null });
    });
    await deliver();
    return { worked: true, deferred: false, pending: hasPendingDirectorQualityReview() };
  } catch (error) {
    if (cursor.reading.report) {
      // The immutable result already exists. A delivery failure is recovery,
      // never another inference or a rewrite of that result as a failed review.
      telemetryDeadLetter("director-quality.conversation-delivery", error);
      return { worked: false, deferred: true, pending: true };
    }
    if (error && typeof error === "object" && "code" in error && error.code === "quality-review-busy") {
      updateCursor(row, cursor, { ...cursor.reading, status: "queued", phase: isTypedRefusal(error) ? error.message : "Waiting for the existing shared reservation" });
      return { worked: false, deferred: true, pending: true };
    }
    /* The failure is announced in the conversation: a typed refusal keeps its words, anything else is logged (P0 #18). */
    const message = refusalText(error, "Quality evidence could not be reviewed.", "The Director's quality review failed");
    const project = await getProjectReadOnly(cursor.packet.projectId);
    cursor = updateCursor(row, cursor, { ...cursor.reading, status: "failed", phase: "Review stopped without creative changes",
      completedAt: new Date().toISOString(), error: message, stale: !project || project.updatedAt !== cursor.packet.projectUpdatedAt });
    await deliver();
    return { worked: true, deferred: false, pending: hasPendingDirectorQualityReview() };
  }
}

/** What the master-export hook reads; tests replace them. */
export interface DirectorQualityAfterExportDependencies {
  readonly policyId: () => string;
  readonly project: typeof getProjectReadOnly;
  readonly activeJobs: () => readonly Pick<ReturnType<typeof listActiveGpuJobs>[number], "id" | "projectId" | "stage">[];
  readonly request: typeof requestDirectorQualityReview;
}
const AFTER_EXPORT: DirectorQualityAfterExportDependencies = {
  policyId: () => currentRuntimePolicy().id, project: getProjectReadOnly, activeJobs: listActiveGpuJobs, request: requestDirectorQualityReview,
};

/**
 * This qualification is DGX-only; it does not change the protected 5090 path.
 *
 * THE REVIEW READS THE MOVIE THE ARTIST WATCHES (Four Seasons take 6, 2026-11-22). A review's source identity covers
 * the cut (`project.timelineEditMode`, each Shot's retained frames) and the master: the Editor's latest settled export
 * (record and bytes) and the legacy `project.finalCut` (record and bytes). The cut and the export each change it. It
 * used to start when the last clip's measurement finished: take 6's started at 23:58 UTC, the artist cut at 00:03 and
 * exported the master from Edit 00:06-00:12, and the card called the review "Earlier sources" while it was still
 * running. Now each export that publishes a master (Edit's, `edit-sequence-server.ts`, and the legacy `exportProject`)
 * asks for the review of that master, once per source identity, and only while it is still the project's master and
 * no clip of the project waits or renders. A movie that is never exported gets no automatic review; asking the
 * Director reviews it whenever the artist wants.
 *
 * ONE REVIEW PER MOVIE (Four Seasons take 3, 2026-11-20) and ONE REVIEW WHEN THE CLIPS STOP COMING (take 2,
 * 2026-11-19) still hold: the request asks once per source identity, and a movie whose clips are still coming is not
 * finished changing.
 */
export async function queueDirectorQualityReviewAfterExport(projectId: string, master: ComfyRef, overrides: Partial<DirectorQualityAfterExportDependencies> = {}): Promise<void> {
  const deps = { ...AFTER_EXPORT, ...overrides };
  try {
    if (deps.policyId() !== "dgx-spark") return;
    const project = await deps.project(projectId);
    const isMaster = (ref: ComfyRef | null | undefined) => !!ref && ref.filename === master.filename && ref.subfolder === master.subfolder && ref.type === master.type;
    if (!project || !isMaster(directorQualityEditorMaster(project)?.ref) && !isMaster(project.finalCut?.ref)) return;
    if (deps.activeJobs().some(job => job.projectId === projectId && job.stage === "clip")) return;
    const requestId = `export-${sha256Hex(JSON.stringify([projectId, master.type, master.subfolder, master.filename])).slice(0, 40)}`;
    await deps.request(projectId, { requestId, scope: "movie", oncePerSource: true });
  } catch (error) { telemetryDeadLetter("director-quality.master-export", error); }
}
