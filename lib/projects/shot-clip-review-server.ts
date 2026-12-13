import "server-only";

import { commitShotApproval, getProject, saveShotReview } from "./store";
import { isShotApprovalTake, matchesShotApprovalTake, type ShotApprovalTake } from "./shot-approval";
import type { Project, Shot, ShotReview } from "./types";
import { PROMPT_TEXT_MAX_LENGTH } from "./prompt-text";
import { recordLtxReferenceHumanVerdict } from "@/lib/receipts/ltx-reference";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptEvent } from "@/lib/receipts/types";
import { appendPreference } from "@/lib/qa/preferences";

export class ShotClipReviewError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

interface ClipReviewSource {
  projectId: string;
  shotId: string;
  expectedTake?: ShotApprovalTake;
  expectedArtifactSha256?: string;
  eventKey?: string;
  actor?: "human" | "agent";
}

function validateSource(input: ClipReviewSource): void {
  if (input.actor !== undefined && input.actor !== "human" && input.actor !== "agent") {
    throw new ShotClipReviewError("A review actor must be human or agent.", 400);
  }
  if (input.expectedTake !== undefined && !isShotApprovalTake(input.expectedTake)) {
    throw new ShotClipReviewError("expectedTake must contain an exact clip reference and clipRunId.", 400);
  }
  if (input.expectedArtifactSha256 !== undefined && (typeof input.expectedArtifactSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedArtifactSha256))) {
    throw new ShotClipReviewError("expectedArtifactSha256 must be the reviewed clip's exact SHA-256.", 400);
  }
  if (input.eventKey !== undefined && (typeof input.eventKey !== "string" || !input.eventKey.trim() || input.eventKey.length > 300)) {
    throw new ShotClipReviewError("The clip decision requires a stable artist request identity.", 400);
  }
}

async function currentSource(input: ClipReviewSource, strict: boolean): Promise<{ project: Project; shot: Shot }> {
  validateSource(input);
  const project = await getProject(input.projectId);
  const shot = project?.shots.find(value => value.id === input.shotId);
  if (!project || !shot) throw new ShotClipReviewError("Shot not found.", 404);
  if (!shot.clip) throw new ShotClipReviewError("Nothing to review yet. Render the clip first.", 400);
  if (strict && ((shot.promptId !== null && shot.promptId !== undefined) || shot.status === "queued" || shot.status === "rendering")) {
    throw new ShotClipReviewError("Wait for the current render to finish before approving or reviewing a take.", 409);
  }
  if (input.expectedTake && !matchesShotApprovalTake(shot, input.expectedTake)) {
    throw new ShotClipReviewError("The active clip changed. Review the current take and approve again.", 409);
  }
  return { project, shot };
}

/** Validate bytes and resource through the existing immutable receipt owner. */
async function recordVerdict(input: ClipReviewSource, shot: Shot, verdict: "approved" | "rejected", note: string | null): Promise<{
  replayed: boolean; event: GenerationReceiptEvent | null; latest: boolean;
}> {
  if (!shot.clipRunId) {
    if (input.expectedArtifactSha256 !== undefined || input.eventKey !== undefined) {
      throw new ShotClipReviewError("The current clip has no exact Run receipt for this visual decision.", 409);
    }
    return { replayed: false, event: null, latest: true }; // Historical Advanced clips without Runs remain reviewable.
  }
  const receipt = input.eventKey ? readGenerationReceipt(shot.clipRunId) : null;
  const replayed = !!receipt?.history.some(event => event.eventKey === input.eventKey);
  try {
    await recordLtxReferenceHumanVerdict({
      runId: shot.clipRunId,
      output: shot.clip!,
      verdict,
      note,
      ...(input.actor !== undefined ? { actor: input.actor } : {}),
      ...(input.expectedArtifactSha256 !== undefined ? { expectedArtifactSha256: input.expectedArtifactSha256 } : {}),
      ...(input.eventKey !== undefined ? { eventKey: input.eventKey } : {}),
      ...(input.expectedArtifactSha256 !== undefined ? { expectedResource: { projectId: input.projectId, shotId: input.shotId } } : {}),
    });
  } catch (error) {
    throw new ShotClipReviewError(`Approval blocked because the clip could not be matched to its Generation Receipt: ${error instanceof Error ? error.message : "Unknown receipt error."}`, 409);
  }
  const after = input.eventKey ? readGenerationReceipt(shot.clipRunId) : null;
  const event = after?.history.find(value => value.eventKey === input.eventKey) ?? null;
  const latest = after?.history.filter(value => value.link === "human-verdict" && value.state === "present").at(-1);
  return { replayed, event, latest: !event || latest?.eventId === event.eventId };
}

function newerManualReview(shot: Shot, event: GenerationReceiptEvent | null): boolean {
  return !!event && !!shot.review && shot.review.clipFilename === shot.clip?.filename && shot.review.at > event.recordedAt;
}

function recordedReviewMatches(shot: Shot, event: GenerationReceiptEvent, verdict: ShotReview["verdict"], notes: string): boolean {
  return shot.review?.at === event.recordedAt && shot.review.verdict === verdict
    && shot.review.notes === notes && shot.review.clipFilename === shot.clip?.filename;
}

/** Advanced and conversational KEEP share this receipt owner and store CAS. */
export async function approveShotClip(input: ClipReviewSource & { note?: string | null }): Promise<{ shot: Shot; outcome: "approved" | "replayed" }> {
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") throw new ShotClipReviewError("note must be a string.", 400);
  const note = input.note?.trim() || null;
  const { shot } = await currentSource(input, true);
  const recorded = await recordVerdict(input, shot, "approved", note);
  // Reconcile a receipt-before-store interruption only while this exact event
  // still owns the decision. An old request never reinstates an earlier verdict.
  if (!recorded.latest || recorded.replayed && newerManualReview(shot, recorded.event)) return { shot, outcome: "replayed" };
  const approval = await commitShotApproval(input.projectId, input.shotId, shot.clip!, shot.clipRunId ?? null);
  if (approval.outcome === "busy") throw new ShotClipReviewError("Wait for the current render to finish before approving a take.", 409);
  if (approval.outcome === "stale" || approval.outcome === "missing" || !approval.shot) {
    throw new ShotClipReviewError("Approval was not applied because the active clip changed while its evidence was being verified. Review the current take and approve again.", 409);
  }
  let updated = approval.shot;
  if (recorded.event && !recordedReviewMatches(updated, recorded.event, "keep", note ?? "")) {
    updated = (await saveShotClipReview({ ...input, verdict: "keep", notes: note ?? "", reviewedAt: recorded.event.recordedAt })).shot;
  }
  return { shot: updated, outcome: recorded.replayed ? "replayed" : "approved" };
}

/** Existing optional manual notes, with opt-in exact displayed-take protection. */
export async function saveShotClipReview(input: ClipReviewSource & { verdict: ShotReview["verdict"]; notes?: string; reviewedAt?: string }): Promise<{ shot: Shot }> {
  if (!["keep", "reshoot", "undecided"].includes(input.verdict)) throw new ShotClipReviewError("verdict must be one of keep/reshoot/undecided.", 400);
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > PROMPT_TEXT_MAX_LENGTH) throw new ShotClipReviewError(`Notes must be ${PROMPT_TEXT_MAX_LENGTH} characters or fewer.`, 400);
  const { project, shot } = await currentSource(input, !!input.expectedTake);
  const review: ShotReview = { verdict: input.verdict, notes, at: input.reviewedAt ?? new Date().toISOString(), clipFilename: shot.clip!.filename };
  let updated: Shot | null;
  try { updated = await saveShotReview(input.projectId, input.shotId, review, { expectedTake: input.expectedTake }); }
  catch (error) { throw new ShotClipReviewError(error instanceof Error ? error.message : "The displayed take changed.", 409); }
  if (!updated) throw new ShotClipReviewError("Shot not found.", 404);
  await appendPreference({ kind: "shot-review", projectId: input.projectId, projectSlug: project.slug,
    shotId: input.shotId, shotLabel: shot.label, verdict: review.verdict, notes: review.notes,
    clipFilename: review.clipFilename, clipRunId: shot.clipRunId ?? null,
    ...(input.actor !== undefined ? { actor: input.actor } : {}) });
  return { shot: updated };
}

/** A conversational verdict signs the exact displayed clip, never its still. */
export async function reviewShotClip(input: {
  projectId: string; shotId: string; expectedTake: ShotApprovalTake;
  expectedArtifactSha256: string; eventKey: string;
  verdict: "approved" | "rejected"; note?: string | null; actor?: "human" | "agent";
}): Promise<{ shot: Shot; outcome: "approved" | "rejected" | "replayed" }> {
  if (input.verdict !== "approved" && input.verdict !== "rejected") throw new ShotClipReviewError("A clip decision must explicitly KEEP or REJECT the displayed take.", 400);
  if (!input.expectedTake || !input.expectedArtifactSha256 || !input.eventKey || !input.expectedTake.clipRunId) {
    throw new ShotClipReviewError("Review the current clip with its exact Run, clip bytes and stable request identity before deciding.", 409);
  }
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") throw new ShotClipReviewError("note must be a string.", 400);
  const note = input.note?.trim() || null;
  if ((note?.length ?? 0) > PROMPT_TEXT_MAX_LENGTH) throw new ShotClipReviewError(`Notes must be ${PROMPT_TEXT_MAX_LENGTH} characters or fewer.`, 400);
  if (input.verdict === "approved") return approveShotClip(input);
  const { shot } = await currentSource(input, true);
  const recorded = await recordVerdict(input, shot, "rejected", note);
  if (!recorded.latest || recorded.replayed && (newerManualReview(shot, recorded.event)
    || recorded.event && recordedReviewMatches(shot, recorded.event, "reshoot", note ?? ""))) return { shot, outcome: "replayed" };
  const result = await saveShotClipReview({ ...input, verdict: "reshoot", notes: note ?? "", reviewedAt: recorded.event?.recordedAt });
  return { ...result, outcome: recorded.replayed ? "replayed" : "rejected" };
}

/** Append a provenance correction; never save a Shot or repeat its decision. */
export async function correctShotClipReviewAttribution(input: {
  projectId: string; shotId: string; expectedTake: ShotApprovalTake;
  expectedArtifactSha256: string; expectedVerdictEventId: string;
  eventKey: string; reason: string; sourceMessageId: string;
}): Promise<{ shot: Shot; eventId: string; outcome: "corrected" | "replayed" }> {
  if (!input.expectedTake?.clipRunId || !input.expectedArtifactSha256 || !input.eventKey
    || typeof input.expectedVerdictEventId !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedVerdictEventId)) {
    throw new ShotClipReviewError("Read the exact current clip, Run, hash and prior review event before correcting attribution.", 409);
  }
  const { shot } = await currentSource(input, true);
  const runId = input.expectedTake.clipRunId;
  const receipt = readGenerationReceipt(runId);
  const prior = receipt.history.find(event => event.eventId === input.expectedVerdictEventId);
  const payload = prior?.payload;
  if (!prior || !payload || typeof payload !== "object" || Array.isArray(payload)
    || prior.link !== "human-verdict" || prior.state !== "present" || payload.actor !== "human"
    || payload.artifactSha256 !== input.expectedArtifactSha256
    || (payload.verdict !== "approved" && payload.verdict !== "rejected")
    || payload.note !== undefined && payload.note !== null && typeof payload.note !== "string") {
    throw new ShotClipReviewError("The exact prior human review event is unavailable for this current clip.", 409);
  }
  const replayed = receipt.history.some(event => event.eventKey === input.eventKey);
  try {
    await recordLtxReferenceHumanVerdict({ runId, output: input.expectedTake.clip,
      expectedArtifactSha256: input.expectedArtifactSha256,
      expectedResource: { projectId: input.projectId, shotId: input.shotId }, eventKey: input.eventKey,
      verdict: payload.verdict, note: typeof payload.note === "string" ? payload.note : null, actor: "agent",
      attributionCorrection: { eventId: prior.eventId, reason: input.reason, sourceMessageId: input.sourceMessageId } });
  } catch (error) {
    throw new ShotClipReviewError(error instanceof Error ? error.message : "The review attribution could not be corrected.", 409);
  }
  const corrected = readGenerationReceipt(runId).history.find(event => event.eventKey === input.eventKey);
  if (!corrected) throw new ShotClipReviewError("The attribution correction receipt could not be read.", 409);
  return { shot, eventId: corrected.eventId, outcome: replayed ? "replayed" : "corrected" };
}
