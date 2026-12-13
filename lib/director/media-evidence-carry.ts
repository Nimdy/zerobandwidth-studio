import type { ComfyRef } from "@/lib/projects/types";
import type { DirectorConversationMessage, DirectorConversationSnapshot, DirectorRetrievedCut, DirectorRetrievedMedia } from "./conversation-types";
import type { DirectorQualityReviewOmission, DirectorQualityReviewReading } from "./quality-review-types";

/**
 * The production next step an exact reading shows: its quality-review sentence first, unless an Editor sequence
 * owns the cut. One rule, so the server's exact reading and the client's carried reading cannot disagree.
 */
export function directorProductionNextStep(nextStep: string, qualityAdvice: string | null | undefined, cut: DirectorRetrievedCut | undefined): string {
  return qualityAdvice && !cut?.sequence ? `${qualityAdvice} ${nextStep}` : nextStep;
}

/** A saved review's identity: its own request and source, and the immutable report it holds. Reads no report field beyond these. */
export function directorQualityReviewOmission(reading: DirectorQualityReviewReading): DirectorQualityReviewOmission {
  const report = reading.report;
  return { requestId: reading.requestId, projectId: reading.projectId, sourceSha: reading.sourceSha, scope: reading.scope, status: reading.status,
    report: report ? { requestId: report.requestId, sourceSha: report.sourceSha, scope: report.scope, status: report.status, completedAt: report.completedAt } : null };
}
/** The polled message: the same turn, its saved review named instead of sent (see DirectorQualityReviewOmission). */
export function omitSavedQualityReport(message: DirectorConversationMessage): DirectorConversationMessage {
  const saved = message.conversation?.qualityReview;
  if (!saved || !message.conversation) return message;
  const { qualityReview: _report, ...conversation } = message.conversation;
  return { ...message, conversation: { ...conversation, qualityReviewOmitted: directorQualityReviewOmission(saved) } };
}
function sameQualityReview(omitted: DirectorQualityReviewOmission, exact: DirectorQualityReviewReading): boolean {
  const expected = directorQualityReviewOmission(exact), a = omitted.report, b = expected.report;
  return omitted.requestId === expected.requestId && omitted.projectId === expected.projectId && omitted.sourceSha === expected.sourceSha
    && omitted.scope === expected.scope && omitted.status === expected.status
    && (!a || !b ? !a && !b : a.requestId === b.requestId && a.sourceSha === b.sourceSha && a.scope === b.scope && a.status === b.status && a.completedAt === b.completedAt);
}
/** A reading that left media evidence or a saved report out, which only a carry from an exact reading may complete. */
export function directorReadingOmitsEvidence(snapshot: DirectorConversationSnapshot): boolean {
  return snapshot.state.retrieval?.mediaEvidence === "omitted" || snapshot.messages.some(message => !!message.conversation?.qualityReviewOmitted);
}

function sameRef(a: ComfyRef, b: ComfyRef): boolean {
  return a.type === b.type && (a.subfolder ?? "") === (b.subfolder ?? "") && a.filename === b.filename;
}
function sameMedia(polled: DirectorRetrievedMedia | null, exact: DirectorRetrievedMedia | null): boolean {
  if (!polled || !exact) return !polled && !exact;
  return !exact.evidence && sameRef(polled.ref, exact.ref) && (polled.runId ?? null) === (exact.runId ?? null);
}

/**
 * THE POLL DOES NOT HASH MEDIA; IT CARRIES WHAT AN EXACT READING HASHED (2026-11-19). The Director conversation is
 * polled every five seconds while a Film is open, and each exact reading hashed every still and clip and re-decoded
 * every clip for the quality review: 25-31 s and about 4 GB of reads per poll on take 2. The polled reading
 * (`?mediaEvidence=omit`) reads none of that and reports `evidenceKey`, a change mark over what the evidence depends
 * on. When it equals the key of the last exact reading, that reading's rows, master and quality review are shown,
 * labelled `carried` with the time they were read. Any difference — a project write, a new still or clip, a receipt
 * event, a quality-review cursor — returns `complete: false`, and the caller reads exactly again.
 *
 * The saved quality-review messages travel the same way: the poll names each one (`qualityReviewOmitted`) instead
 * of sending its report, and the carry shows the exact reading's projection of that same message when the names
 * match. A message the exact reading lacks, or names differently, returns `complete: false` too.
 *
 * Display only. A carried row binds nothing on the server: every command that admits, accepts or binds media reads
 * the bytes again itself.
 */
export function carryDirectorMediaEvidence(polled: DirectorConversationSnapshot, exact: DirectorConversationSnapshot | null): { snapshot: DirectorConversationSnapshot; complete: boolean } {
  if (!directorReadingOmitsEvidence(polled)) return { snapshot: polled, complete: true };
  const light = polled.state.retrieval, read = exact?.state.retrieval;
  if (!exact || !read || read.mediaEvidence || !light || light.mediaEvidence !== "omitted" || !light.evidenceKey || read.evidenceKey !== light.evidenceKey
    || read.projectId !== light.projectId || read.shots.length !== light.shots.length) return { snapshot: polled, complete: false };
  const shots: typeof light.shots[number][] = [];
  for (const row of light.shots) {
    const prior = read.shots.find(item => item.shotId === row.shotId);
    if (!prior || !sameMedia(row.still, prior.still) || !sameMedia(row.clip, prior.clip)) return { snapshot: polled, complete: false };
    const { manualReview: _unread, ...rest } = row;
    shots.push({ ...rest, still: prior.still, clip: prior.clip, ...(prior.manualReview !== undefined ? { manualReview: prior.manualReview } : {}) });
  }
  let cut = light.cut;
  if (light.cut?.master) {
    const master = read.cut?.master;
    if (!master || master.evidence || !sameRef(master.ref, light.cut.master.ref) || master.createdAt !== light.cut.master.createdAt) return { snapshot: polled, complete: false };
    cut = { ...light.cut, master };
  }
  // A saved review's card is judged against the verified current review, which only the exact reading has.
  const reviewed = new Map(exact.messages.map(message => [message.id, message]));
  const messages: DirectorConversationSnapshot["messages"][number][] = [];
  for (const message of polled.messages) {
    const conversation = message.conversation, omitted = conversation?.qualityReviewOmitted, saved = conversation?.qualityReview;
    if (!conversation || !omitted && !saved) { messages.push(message); continue; }
    const projected = reviewed.get(message.id)?.conversation?.qualityReview;
    // A poll from a server that still sends the saved reading whole is matched by its request, as before.
    if (!projected || (omitted ? !sameQualityReview(omitted, projected) : projected.requestId !== saved!.requestId)) return { snapshot: polled, complete: false };
    const { qualityReviewOmitted: _named, ...rest } = conversation;
    messages.push({ ...message, conversation: { ...rest, qualityReview: projected } });
  }
  const retrieval = { ...light, shots, ...(cut ? { cut } : {}), mediaEvidence: "carried" as const, carriedFrom: read.observedAt };
  const production = polled.state.production;
  const qualityAdvice = exact.state.production?.qualityAdvice ?? null;
  return { complete: true, snapshot: { ...polled, messages, state: { ...polled.state, retrieval,
    qualityReview: exact.state.qualityReview ?? null, qualityReviewError: exact.state.qualityReviewError ?? null,
    ...(production ? { production: { ...production, qualityAdvice, nextStep: directorProductionNextStep(production.nextStep, qualityAdvice, production.cut),
      ...(cut ? { cut } : {}) } } : {}) } } };
}
