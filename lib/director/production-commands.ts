import "server-only";

import { directorTraceNote } from "./turn-trace-hook";
import type { ComfyRef, Project } from "@/lib/projects/types";
import type { DirectorClipReviewBinding, DirectorConversationCommand, DirectorConversationSnapshot } from "./conversation-types";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { refusalText } from "@/lib/server/refusal-text";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { readDirectorMotionTestProposal, parseDirectorMotionTestBinding, directorMotionSeedChoiceOf, type DirectorMotionTestBinding } from "./motion-render-proposal";
import { getProjectReadOnly } from "@/lib/projects/store";
import { sameComfyRef } from "@/lib/projects/character-source";
import { badRef } from "@/lib/projects/validate";
import { createProjectKeyframeArtistSourceSnapshot } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { recordLtxReferenceHumanVerdict } from "@/lib/receipts/ltx-reference";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { directorClipVerdictCurrentWords, directorClipVerdictSupersededWords, directorRecordedWhen, type DirectorClipVerdictEventWords, type DirectorClipVerdictReplay } from "./turn-outcome-commands";
import { reviewShotClip, correctShotClipReviewAttribution, ShotClipReviewError } from "@/lib/projects/shot-clip-review-server";
import { directorConversationEntry } from "./production-intent";
import { directorIdentitiesAsked } from "./plain-names";
import { directorSemanticBasisHolds } from "./semantic-basis";
import {
  appendDirectorExecutionBudgetIncrement, createDirectorProductionStillAuthorization,
  readDirectorProductionStillAuthorizations, productionStillAuthorizationSourceSha,
  type DirectorExecutionBudgetKind, type ProductionStillTarget,
  type DirectorProductionClipAuthorization,
  createDirectorProductionClipAuthorization, readDirectorProductionClipAuthorizations, readProductionClipReservation,
} from "./execution-budget";

export type DirectorProductionCommand =
  | { readonly kind: "authorize-production-clip"; readonly proposalMessageId: string; readonly proposalSha: string; readonly shotId: string; readonly maxNewRuns: 1 }
  | { readonly kind: "authorize-production-stills"; readonly targets: readonly ProductionStillTarget[]; readonly maxNewRuns: number }
  | { readonly kind: "extend-generation-budget"; readonly budgetKind: DirectorExecutionBudgetKind; readonly authorizationId: string; readonly authorizationSha: string; readonly additionalNewRuns: number }
  | { readonly kind: "render-authorized-still"; readonly authorizationId: string; readonly authorizationSha: string; readonly shotId: string; readonly sourceSha: string; readonly directionRevision: string }
  | { readonly kind: "record-image-verdict"; readonly shotId: string; readonly runId: string; readonly output: ComfyRef; readonly artifactSha256: string; readonly verdict: "approved" | "rejected"; readonly note?: string }
  | { readonly kind: "record-clip-verdict"; readonly shotId: string; readonly runId: string; readonly output: ComfyRef; readonly artifactSha256: string; readonly verdict: "approved" | "rejected"; readonly note?: string }
  | { readonly kind: "correct-clip-review-attribution"; readonly shotId: string; readonly runId: string; readonly output: ComfyRef; readonly artifactSha256: string; readonly verdictEventId: string };

/** Displayed source/grant context only; consent remains the recorded natural request. */
export type DirectorProductionStillRenderBinding = Omit<Extract<DirectorProductionCommand, { kind: "render-authorized-still" }>, "kind">;

const KINDS = new Set(["authorize-production-clip", "authorize-production-stills", "extend-generation-budget", "render-authorized-still", "record-image-verdict", "record-clip-verdict", "correct-clip-review-attribution"]);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200 && value.trim() === value;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 24;
const target = (value: unknown): value is ProductionStillTarget => object(value) && Object.keys(value).sort().join() === "directionRevision,shotId,sourceSha"
  && id(value.shotId) && hash(value.sourceSha) && hash(value.directionRevision);
export function parseDirectorProductionStillRenderBinding(value: unknown): DirectorProductionStillRenderBinding | null {
  return object(value) && Object.keys(value).sort().join() === "authorizationId,authorizationSha,directionRevision,shotId,sourceSha"
    && id(value.authorizationId) && hash(value.authorizationSha) && id(value.shotId) && hash(value.sourceSha) && hash(value.directionRevision)
    ? value as unknown as DirectorProductionStillRenderBinding : null;
}
function image(value: unknown): value is ComfyRef {
  return object(value) && Object.keys(value).sort().join() === "filename,subfolder,type"
    && typeof value.filename === "string" && typeof value.subfolder === "string" && (value.type === "output" || value.type === "input") && !badRef(value);
}

/** Closed artist commands, never an executable model answer. */
export function parseDirectorProductionCommand(raw: unknown): DirectorProductionCommand | null {
  if (!object(raw) || typeof raw.kind !== "string" || !KINDS.has(raw.kind)) return null;
  const fields: Record<string, readonly string[]> = {
    "authorize-production-stills": ["kind", "targets", "maxNewRuns"],
    "authorize-production-clip": ["kind", "proposalMessageId", "proposalSha", "shotId", "maxNewRuns"],
    "extend-generation-budget": ["kind", "budgetKind", "authorizationId", "authorizationSha", "additionalNewRuns"],
    "render-authorized-still": ["kind", "authorizationId", "authorizationSha", "shotId", "sourceSha", "directionRevision"],
    "record-image-verdict": ["kind", "shotId", "runId", "output", "artifactSha256", "verdict", "note"],
    "record-clip-verdict": ["kind", "shotId", "runId", "output", "artifactSha256", "verdict", "note"],
    "correct-clip-review-attribution": ["kind", "shotId", "runId", "output", "artifactSha256", "verdictEventId"],
  };
  if (Object.keys(raw).some(key => !fields[String(raw.kind)].includes(key))) throw new PlanningError("This production action contains unsupported fields.", 400);
  if (raw.kind === "authorize-production-clip" && id(raw.proposalMessageId) && hash(raw.proposalSha) && id(raw.shotId) && raw.maxNewRuns === 1) return raw as unknown as DirectorProductionCommand;
  if (raw.kind === "authorize-production-stills" && count(raw.maxNewRuns) && Array.isArray(raw.targets) && raw.targets.length > 0 && raw.targets.length <= 24
    && raw.targets.every(target) && new Set(raw.targets.map(row => row.shotId)).size === raw.targets.length) return raw as unknown as DirectorProductionCommand;
  if (raw.kind === "extend-generation-budget" && ["proofs", "assets", "production-stills", "production-clips"].includes(String(raw.budgetKind)) && id(raw.authorizationId) && hash(raw.authorizationSha)
    && count(raw.additionalNewRuns)) return raw as unknown as DirectorProductionCommand;
  if (raw.kind === "render-authorized-still" && id(raw.authorizationId) && hash(raw.authorizationSha) && id(raw.shotId) && hash(raw.sourceSha) && hash(raw.directionRevision)) return raw as unknown as DirectorProductionCommand;
  if ((raw.kind === "record-image-verdict" || raw.kind === "record-clip-verdict") && id(raw.shotId) && id(raw.runId) && image(raw.output) && hash(raw.artifactSha256)
    && (raw.verdict === "approved" || raw.verdict === "rejected") && (raw.note === undefined || typeof raw.note === "string" && raw.note.length <= 4000)) return raw as unknown as DirectorProductionCommand;
  if (raw.kind === "correct-clip-review-attribution" && id(raw.shotId) && id(raw.runId) && image(raw.output) && hash(raw.artifactSha256) && id(raw.verdictEventId)) return raw as unknown as DirectorProductionCommand;
  throw new PlanningError("Name the exact current source or image and an explicit bounded production action.", 400);
}
export function isDirectorProductionCommand(command: DirectorConversationCommand): command is DirectorProductionCommand {
  return KINDS.has(command.kind);
}

function currentTarget(project: Project, expected: ProductionStillTarget) {
  const shot = project.shots.find(row => row.id === expected.shotId);
  if (!shot) throw new PlanningError("That Shot does not belong to this project.", 404);
  let source;
  try { source = createProjectKeyframeArtistSourceSnapshot(project, shot); }
  catch (error) { throw new PlanningError(refusalText(error, "The accepted still source is unavailable.", "Reading a Shot's accepted still source failed"), 409); }
  if (source.direction.revision !== expected.directionRevision || productionStillAuthorizationSourceSha(source) !== expected.sourceSha) {
    throw new PlanningError("The approved still inputs changed. Review the exact current source before granting or spending additional image allowance.", 409);
  }
  return source;
}

function clipReviewDecision(raw:string):{shotIndex:number;verdict:"approved"|"rejected";actor:"human"|"agent";note?:string}|null {
  const entry=directorConversationEntry(raw),text=entry.text;
  if (text.includes("?")) return null;
  const prefix="^(?:(?:yes|okay|ok)[,\\s]+)?(?:please\\s+)?(?:(?:I\\s+)?(?:want|would\\s+like)\\s+to\\s+|I\\s+)?(keep|approve|accept|reject)\\s+";
  const reason="[.!]?(?:\\s*(?::|—|\\bbecause\\b)\\s*(.{1,4000}))?[.!]?$";
  const match = new RegExp(prefix+"shot\\s*#?\\s*(\\d+)(?:['’]s)?\\s+(?:(?:current|motion|animation)\\s+)*(?:clip|take)"+reason,"i").exec(text.trim())
    ?? new RegExp(prefix+"(?:the\\s+)?(?:current\\s+)?(?:motion\\s+|animation\\s+)?(?:clip|take)\\s+(?:for|of)\\s+shot\\s*#?\\s*(\\d+)"+reason,"i").exec(text.trim());
  if (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2])<1) return null;
  return {shotIndex:Number(match[2]),verdict:match[1].toLowerCase()==="reject" ? "rejected" : "approved",actor:entry.actor,...(match[3]?.trim() ? {note:match[3].trim()} : {})};
}
function clipAttributionCorrection(text:string):{shotIndex:number}|null {
  const entry=directorConversationEntry(text);
  if (entry.actor!=="agent") return null;
  const match=/^(?:please\s+)?correct\s+shot\s*#?\s*(\d+)(?:['’]s)?\s+clip\s+review\s+attribution\s+to\s+agent;\s*preserve\s+the\s+verdict\s+and\s+history[.!]?$/i.exec(entry.text);
  return match && Number.isSafeInteger(Number(match[1])) && Number(match[1])>0 ? {shotIndex:Number(match[1])} : null;
}
export function directorClipReviewRequested(text:string):boolean { return clipReviewDecision(text)!==null || clipAttributionCorrection(text)!==null; }

function imageReviewDecision(raw:string):{shotIndex:number;verdict:"approved"|"rejected";actor:"human"|"agent"}|null {
  const entry=directorConversationEntry(raw);
  const match=/^(approve|reject)\s+(?:the\s+)?(?:opening image|still|image)\s+(?:for\s+)?shot\s+(\d+)[.!]?$/i.exec(entry.text)
    ?? /^(approve|reject)\s+shot\s+(\d+)(?:['’]s)?\s+(?:opening image|still|image)[.!]?$/i.exec(entry.text);
  return match ? {shotIndex:Number(match[2]),verdict:match[1].toLowerCase()==="approve" ? "approved" : "rejected",actor:entry.actor} : null;
}

function currentDisplayedClip(snapshot:DirectorConversationSnapshot,displayed:DirectorClipReviewBinding|undefined,shotIndex:number):DirectorClipReviewBinding {
  if (!object(displayed) || !["artifactSha256,output,projectId,runId,shotId","artifactSha256,output,projectId,runId,shotId,verdictEventId"].includes(Object.keys(displayed).sort().join())
    || !id(displayed.projectId) || !id(displayed.shotId) || !id(displayed.runId) || !hash(displayed.artifactSha256) || !image(displayed.output)
    || displayed.verdictEventId!==undefined && !id(displayed.verdictEventId)) {
    throw new PlanningError("Review the current clip in this conversation before recording KEEP or REJECT. Its exact displayed Run and output hash are required.",409);
  }
  const production=snapshot.state.production?.shots.find(row=>row.index===shotIndex);
  const current=snapshot.state.retrieval?.shots.find(row=>row.shotId===displayed.shotId);
  if (snapshot.state.retrieval?.projectId!==displayed.projectId || production?.id!==displayed.shotId || !production.clip
    || production.clipRunId!==displayed.runId || !sameComfyRef(production.clip,displayed.output)
    || !current?.clip?.receiptBound || current.clip.error || current.clip.runId!==displayed.runId
    || current.clip.sha256!==displayed.artifactSha256 || !sameComfyRef(current.clip.ref,displayed.output)) {
    throw new PlanningError("The displayed clip, Run or bytes changed. Review the current take before deciding; no newer clip inherited that verdict.",409);
  }
  return displayed;
}

function typedDirectorClipVerdict(text:string,snapshot:DirectorConversationSnapshot,shown:DirectorClipReviewBinding|undefined):Extract<DirectorProductionCommand,{kind:"record-clip-verdict"}>|null {
  const decision=clipReviewDecision(text);
  if (!decision) return null;
  const displayed=currentDisplayedClip(snapshot,shown,decision.shotIndex);
  return {kind:"record-clip-verdict",shotId:displayed.shotId,runId:displayed.runId,output:{...displayed.output},artifactSha256:displayed.artifactSha256,
    verdict:decision.verdict,...(decision.note ? {note:decision.note} : {})};
}

function stillRenderShotIndex(raw: string): number | null {
  const text = directorConversationEntry(raw).text;
  const match = /^(?:please\s+)?render\s+(?:the\s+)?authorized\s+opening\s+still\s+(?:for\s+)?shot\s*#?\s*(\d+)[.!]?$/i.exec(text);
  return match && Number.isSafeInteger(Number(match[1])) && Number(match[1]) > 0 ? Number(match[1]) : null;
}
export function directorProductionStillRenderRequested(text: string): boolean { return stillRenderShotIndex(text) !== null; }
/**
 * The one Shot a turn's words name anywhere ("Render Shot 3's opening still", "shot #3"): null when they name none, -1 when
 * they name several. A GPU press keeps a words check under the semantic basis (as the reference owner does): its words must
 * name this Shot or no Shot (review r15, finding 1).
 */
function wordsShotIndex(raw: string): number | null {
  const numbers = new Set([...directorConversationEntry(raw).text.matchAll(/\bshots?\s*#?\s*(\d+)\b/gi)].map(match => Number(match[1])));
  return numbers.size === 0 ? null : numbers.size === 1 ? [...numbers][0] : -1;
}

/** Typed text can select only facts the current authoritative GET actually read. */
export function typedDirectorProductionCommand(text: string, snapshot: DirectorConversationSnapshot, focusShotId?:string|null, motionTest?:DirectorMotionTestBinding, displayedClip?:DirectorClipReviewBinding, recoveringExactReviewRequest=false): DirectorProductionCommand | null {
  const correction=clipAttributionCorrection(text);
  if (correction) {
    const displayed=currentDisplayedClip(snapshot,displayedClip,correction.shotIndex);
    const current=snapshot.state.retrieval?.shots.find(row=>row.shotId===displayed.shotId)?.clip?.verdict;
    if (!displayed.verdictEventId || !recoveringExactReviewRequest && current?.eventId!==displayed.verdictEventId) throw new PlanningError("The displayed clip verdict event changed or was not read. Review its exact current attribution before correcting it.",409);
    return {kind:"correct-clip-review-attribution",shotId:displayed.shotId,runId:displayed.runId,output:{...displayed.output},artifactSha256:displayed.artifactSha256,verdictEventId:displayed.verdictEventId};
  }
  const review = typedDirectorClipVerdict(text,snapshot,displayedClip);
  if (review) return review;
  const clip = typedDirectorClipAuthorization(text,snapshot,focusShotId,motionTest);
  if (clip) return clip;
  const normalized = directorConversationEntry(text).text;
  const authorize = /^(?:please\s+)?authorize\s+(?:(?:exactly|up to|at most)\s+)?(\d+|one)\s+(?:new\s+)?(?:opening\s+)?stills?\s+(?:for\s+)?shots?\s+([\d,\sand]+)[.!]?$/i.exec(normalized);
  if (authorize) {
    const maxNewRuns = authorize[1].toLowerCase() === "one" ? 1 : Number(authorize[1]);
    if (!count(maxNewRuns)) throw new PlanningError("Authorize a bounded 1–24 new still Runs.", 400);
    const indexes = [...new Set(authorize[2].match(/\d+/g)?.map(Number) ?? [])];
    const targets = indexes.map(index => {
      const shot = snapshot.state.retrieval?.shots.find(row => row.index === index);
      if (!shot?.sourceSha || !shot.directionRevision) throw new PlanningError(`Shot ${index} has no verified accepted still source in the current project reading.`, 409);
      return { shotId: shot.shotId, sourceSha: shot.sourceSha, directionRevision: shot.directionRevision };
    });
    if (!targets.length) throw new PlanningError("Name each exact Shot in this bounded still authorization.", 400);
    return { kind: "authorize-production-stills", targets, maxNewRuns };
  }
  const renderIndex = stillRenderShotIndex(text);
  if (renderIndex !== null) {
    const retrieval = snapshot.state.retrieval, shot = retrieval?.shots.find(row => row.index === renderIndex);
    if (!shot || shot.sourceError || !hash(shot.sourceSha) || !hash(shot.directionRevision)) throw new PlanningError(`Shot ${renderIndex} has no verified accepted still source in the current project reading.`, 409);
    if (!retrieval?.budgetsRead) throw new PlanningError("The current production-still authorizations could not be read. No image Run was inferred.", 409);
    const exact = `${shot.shotId}:${shot.sourceSha}:${shot.directionRevision}`;
    const grants = retrieval.budgets.filter(row => row.scope === "production-stills" && row.status === "authorized" && !row.error
      && id(row.authorizationId) && hash(row.authorizationSha) && row.remainingNewRuns > 0 && row.targets.includes(exact));
    if (grants.length !== 1) throw new PlanningError("This exact opening source needs one unambiguous recorded production-still grant with remaining allowance. Unrelated or exhausted grants cannot authorize it.", 409);
    return { kind: "render-authorized-still", authorizationId: grants[0].authorizationId, authorizationSha: grants[0].authorizationSha!,
      shotId: shot.shotId, sourceSha: shot.sourceSha, directionRevision: shot.directionRevision };
  }
  const extend = /^(?:add|authorize)\s+(\d+)\s+(?:(?:additional|more|new)\s+)*(?:GPU\s+)?(?:runs?|images?|stills?)\s+(?:to|for)\s+(?:budget|authorization)\s+([A-Za-z0-9_-]+)[.!]?$/i.exec(text.trim());
  if (extend) {
    const grant = snapshot.state.retrieval?.budgets.find(row => row.authorizationId === extend[2]);
    if (!grant?.authorizationSha || !count(Number(extend[1]))) throw new PlanningError("Name the exact recorded budget and a bounded 1–24 new-Run increment.", 409);
    return { kind: "extend-generation-budget", budgetKind: grant.scope, authorizationId: grant.authorizationId, authorizationSha: grant.authorizationSha, additionalNewRuns: Number(extend[1]) };
  }
  const decision=imageReviewDecision(text);
  if (!decision) return null;
  const production = snapshot.state.production?.shots.find(shot => shot.index === decision.shotIndex);
  const reading = snapshot.state.retrieval?.shots.find(shot => shot.shotId === production?.id);
  if (!production?.still || !production.stillRunId || !reading?.still?.sha256) {
    throw new PlanningError("Open the exact current image and its Run before recording a visual verdict.", 409);
  }
  return { kind: "record-image-verdict", shotId: production.id, runId: production.stillRunId, output: production.still,
    artifactSha256: reading.still.sha256, verdict:decision.verdict };
}

/*
 * A CONFIRMATION IN PLAIN WORDS (plain names, 2026-11-24). It names what was recorded and for which Shot. The Run id and
 * the exact bytes a verdict binds are the reply's sources, which the conversation's "Sources and timing" shows; they join
 * the sentence, in brackets, only when the artist's own message asked for ids, hashes or receipts (`directorIdentitiesAsked`).
 */
export interface DirectorConfirmation {
  readonly text: string;
  readonly sources: readonly { readonly kind: string; readonly id: string; readonly label: string }[];
}
const askedIds = (words: string | null | undefined, ids: readonly string[]) => words && directorIdentitiesAsked(words) ? ` (${ids.join(", ")})` : "";
const whose = (actor: string) => actor === "agent" ? "The simulated filmmaker's" : "Your";

export function directorClipVerdictConfirmation(input: { readonly shotIndex: number; readonly actor: string; readonly verdict: "approved" | "rejected";
  readonly runId: string; readonly artifactSha256: string; readonly words?: string | null }): DirectorConfirmation {
  const next = input.verdict === "approved" ? "Next, review the remaining openings and takes before authorizing any missing motion."
    : "This take is preserved for comparison. Review a corrected motion proposal before authorizing any replacement.";
  return {
    text: `${whose(input.actor)} ${input.verdict === "approved" ? "KEEP" : "REJECT"} decision on Shot ${input.shotIndex}'s clip is recorded${askedIds(input.words, [`clip SHA-256 ${input.artifactSha256}`, `Run ${input.runId}`])}. ${input.actor === "agent" ? "This is an agent review; the owner's personal visual decision remains pending. " : ""}${next} No image, replacement Run or other artist decision was submitted.`,
    sources: [{ kind: "receipt", id: input.runId, label: `Run · Shot ${input.shotIndex}'s clip` },
      { kind: "output-sha256", id: input.artifactSha256, label: `Shot ${input.shotIndex}'s clip bytes (SHA-256)` }],
  };
}

export function directorImageVerdictConfirmation(input: { readonly shotIndex: number; readonly actor: string; readonly verdict: string;
  readonly runId: string; readonly artifactSha256: string; readonly words?: string | null }): DirectorConfirmation {
  return {
    text: `${whose(input.actor)} ${input.verdict} visual verdict on Shot ${input.shotIndex}'s opening image is recorded${askedIds(input.words, [`image SHA-256 ${input.artifactSha256}`, `Run ${input.runId}`])}. ${input.actor === "agent" ? "This agent review does not establish the owner's personal visual approval. " : ""}This records image review only; no animation or other approval was submitted.`,
    sources: [{ kind: "receipt", id: input.runId, label: `Run · Shot ${input.shotIndex}'s opening image` },
      { kind: "output-sha256", id: input.artifactSha256, label: `Shot ${input.shotIndex}'s opening image bytes (SHA-256)` }],
  };
}

export function directorStillRenderConfirmation(input: { readonly shotIndex: number; readonly runId: string | null; readonly words?: string | null }): DirectorConfirmation {
  return {
    text: `The authorized still request for Shot ${input.shotIndex} is recorded as a new render${input.runId ? askedIds(input.words, [`Run ${input.runId}`]) : ""}. It uses the existing guarded worker. Its output remains for artist review; animation is not authorized.`,
    sources: input.runId ? [{ kind: "receipt", id: input.runId, label: `Run · Shot ${input.shotIndex}'s still` }] : [],
  };
}

export function directorMotionTestConfirmation(input: { readonly shotIndex: number | null; readonly runId: string; readonly usedRuns: number; readonly maximum: number;
  readonly remaining: number; readonly words?: string | null }): DirectorConfirmation {
  const shot = input.shotIndex === null ? "" : ` for Shot ${input.shotIndex}`;
  return {
    text: `The single authorized motion test${shot} is recorded as a new render${askedIds(input.words, [`Run ${input.runId}`])} through the existing DGX worker and guardian. ${input.usedRuns} of ${input.maximum} new-Run units are reserved; ${input.remaining} remain for this exact source. No variants or automatic replacement retries are authorized. The clip remains for your visual review.`,
    sources: [{ kind: "receipt", id: input.runId, label: `Run · the motion test${shot}` }],
  };
}

/*
 * A REPLAYED CLIP DECISION, SAID AS ONE (P2, 2026-11-27). The clip owner never records a replayed request's decision again
 * (`reviewShotClip` returns "replayed"), and a newer decision keeps standing. The receipt is read once more, here, for
 * what the reply can say: this request's original event (its time), and the latest decision now. A newer decision is said
 * as superseding it, with whose and when, and the current decision is named; the original is not called "recorded" as if
 * it stood. A read that fails says the current decision could not be read. Nothing is recorded or re-performed here.
 */
function clipVerdictEvent(event: { eventId: string; recordedAt: string; payload: unknown }): DirectorClipVerdictEventWords | null {
  const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, unknown> : null;
  return payload && (payload.verdict === "approved" || payload.verdict === "rejected") && typeof payload.actor === "string"
    ? { eventId: event.eventId, verdict: payload.verdict, actor: payload.actor, recordedAt: event.recordedAt } : null;
}
export function readDirectorClipVerdictReplay(runId: string, eventKey: string, read: (runId: string) => ReturnType<typeof readGenerationReceipt> = readGenerationReceipt): DirectorClipVerdictReplay {
  try {
    const events = read(runId).history.filter(event => event.link === "human-verdict" && event.state === "present");
    const mine = events.find(event => event.eventKey === eventKey), latest = events.at(-1);
    const original = mine ? clipVerdictEvent(mine) : null, current = latest ? clipVerdictEvent(latest) : null;
    return { eventKey, read: true, original, current, superseded: mine && latest ? latest.eventId !== mine.eventId : null };
  } catch (error) {
    console.error("A replayed clip decision's receipt could not be read", error);
    return { eventKey, read: false, original: null, current: null, superseded: null };
  }
}
export function directorClipVerdictReplayConfirmation(input: { readonly shotIndex: number; readonly verdict: "approved" | "rejected"; readonly replay: DirectorClipVerdictReplay;
  readonly confirmation: DirectorConfirmation }): DirectorConfirmation {
  const { replay, shotIndex } = input, decision = input.verdict === "approved" ? "KEEP" : "REJECT", tail = "No image, replacement Run or other artist decision was submitted.";
  const sources = [...input.confirmation.sources, ...(replay.original ? [{ kind: "receipt-event", id: replay.original.eventId, label: `The replayed decision's receipt event` }] : []),
    ...(replay.superseded && replay.current ? [{ kind: "receipt-event", id: replay.current.eventId, label: `The current decision's receipt event` }] : [])];
  if (!replay.read) return { sources, text: `This request replays an earlier one; nothing was recorded again. The current decision on Shot ${shotIndex}'s clip could not be read, so whether your ${decision} decision still stands is not known. ${tail}` };
  if (replay.superseded && replay.original && replay.current) return { sources,
    text: `This request replays an earlier one; nothing was recorded again. ${directorClipVerdictSupersededWords(shotIndex, replay.original)} ${directorClipVerdictCurrentWords(shotIndex, replay.current)} ${tail}` };
  if (!replay.original) return { sources, text: `This request replays an earlier one; nothing was recorded again. The receipt holds no ${decision} decision from this request.${replay.current ? ` ${directorClipVerdictCurrentWords(shotIndex, replay.current)}` : ""} ${tail}` };
  /* Still the current decision: the owner's lead stands, with when it was recorded and that nothing was recorded again. */
  return { sources, text: input.confirmation.text.replace(/( is recorded(?: \([^)]*\))?\.) /, `$1 It was recorded${directorRecordedWhen(replay.original.recordedAt)}; this request replays it, and nothing was recorded again. `) };
}

export async function executeDirectorProductionCommand(input: { projectId: string; requestId: string; userMessageId: string; command: DirectorProductionCommand },
  overrides: { enqueueMotion?: typeof import("@/lib/projects/render-job-server").enqueueRenderStageJob; readReceipt?: (runId: string) => ReturnType<typeof readGenerationReceipt>;
    /** The still admission (the existing owner); a test seam like `enqueueMotion`. */
    admitStill?: typeof admitProjectKeyframeArtistWorkflowPackage } = {}) {
  const project = await getProjectReadOnly(input.projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  const command = input.command;
  if (command.kind === "authorize-production-clip") return executeDirectorClipAuthorization(input as typeof input & { command: Extract<DirectorProductionCommand,{kind:"authorize-production-clip"}> },overrides);
  if (command.kind === "correct-clip-review-attribution") {
    const shot=project.shots.find(row=>row.id===command.shotId);
    const actor=(await readDirectorMessages(input.projectId,1000)).find(row=>row.id===input.userMessageId && row.role==="user");
    const correction=actor ? clipAttributionCorrection(actor.text) : null;
    if (!shot || !correction || correction.shotIndex!==shot.index) throw new PlanningError("An explicit recorded simulated-filmmaker attribution correction for this exact Shot is required.",409);
    try {
      const result=await correctShotClipReviewAttribution({projectId:input.projectId,shotId:command.shotId,expectedTake:{clip:command.output,clipRunId:command.runId},
        expectedArtifactSha256:command.artifactSha256,expectedVerdictEventId:command.verdictEventId,eventKey:`human-verdict:director-attribution:${input.requestId}`,
        sourceMessageId:actor!.id,reason:actor!.text});
      return {text:`Shot ${shot.index}'s exact clip review is attributed to the simulated filmmaker (agent). The earlier event, verdict, clip and history are preserved. This is not the owner's personal visual decision; owner review remains pending. No generation was started.`,
        shot:result.shot,outcome:result.outcome,eventId:result.eventId};
    } catch (error) { if (error instanceof ShotClipReviewError) throw new PlanningError(error.message,error.status); throw error; }
  }
  if (command.kind === "record-clip-verdict") {
    const shot = project.shots.find(row => row.id === command.shotId);
    if (!shot) throw new PlanningError("That Shot does not belong to this project.",404);
    const artist = (await readDirectorMessages(input.projectId,1000)).find(row=>row.id===input.userMessageId && row.role==="user");
    const decision = artist ? clipReviewDecision(artist.text) : null;
    if (!decision || decision.shotIndex!==shot.index || decision.verdict!==command.verdict) throw new PlanningError("An explicit recorded artist decision about this Shot's clip is required. Nothing was accepted or rejected.",409);
    try {
      const result = await reviewShotClip({projectId:input.projectId,shotId:command.shotId,
        expectedTake:{clip:command.output,clipRunId:command.runId},expectedArtifactSha256:command.artifactSha256,
        verdict:command.verdict,actor:decision.actor,note:decision.note ?? null,eventKey:`human-verdict:director:${input.requestId}`});
      const recorded = directorClipVerdictConfirmation({ shotIndex: shot.index, actor: decision.actor, verdict: command.verdict, runId: command.runId,
        artifactSha256: command.artifactSha256, words: artist!.text });
      /* A replay (P2): the original event, whether a newer decision superseded it, and the current one, from the receipt. */
      const replay = result.outcome === "replayed" ? readDirectorClipVerdictReplay(command.runId, `human-verdict:director:${input.requestId}`, overrides.readReceipt) : null;
      const confirmation = replay ? directorClipVerdictReplayConfirmation({ shotIndex: shot.index, verdict: command.verdict, replay, confirmation: recorded }) : recorded;
      return {...confirmation,
        shot:result.shot,verdict:{shotId:shot.id,runId:command.runId,artifactSha256:command.artifactSha256,verdict:command.verdict},outcome:result.outcome,
        ...(replay ? {replay} : {})};
    } catch (error) { if (error instanceof ShotClipReviewError) throw new PlanningError(error.message,error.status); throw error; }
  }
  if (command.kind === "record-image-verdict") {
    const shot = project.shots.find(row => row.id === command.shotId);
    if (!shot?.keyframe || shot.keyframeRunId !== command.runId || !sameComfyRef(shot.keyframe, command.output)) {
      throw new PlanningError("The current opening image or Run changed. Review the current image before recording a verdict.", 409);
    }
    const user=(await readDirectorMessages(input.projectId,1000)).find(row=>row.id===input.userMessageId && row.role==="user");
    const decision=user ? imageReviewDecision(user.text) : null;
    if (!decision || decision.shotIndex!==shot.index || decision.verdict!==command.verdict) throw new PlanningError("An explicit recorded decision about this Shot's opening image is required.",409);
    await recordLtxReferenceHumanVerdict({ runId: command.runId, output: command.output, verdict: command.verdict,
      actor:decision.actor,note:null,expectedArtifactSha256: command.artifactSha256,
      expectedResource: { projectId: input.projectId, shotId: command.shotId }, eventKey: `human-verdict:director:${input.requestId}` });
    return { ...directorImageVerdictConfirmation({ shotIndex: shot.index, actor: decision.actor, verdict: command.verdict, runId: command.runId,
      artifactSha256: command.artifactSha256, words: user!.text }),
      verdict: { shotId: shot.id, runId: command.runId, artifactSha256: command.artifactSha256, verdict: command.verdict } };
  }
  if (command.kind === "authorize-production-stills") {
    command.targets.forEach(expected => currentTarget(project, expected));
    const authorization = createDirectorProductionStillAuthorization({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId,
      targets: command.targets, maxNewRuns: command.maxNewRuns });
    return { text: `Recorded at most ${command.maxNewRuns} new still Runs for ${command.targets.length} exact Shot source${command.targets.length === 1 ? "" : "s"}. No image was generated or accepted. Read-only recovery and same-Run reconciliation do not spend this allowance.`, authorization };
  }
  if (command.kind === "extend-generation-budget") {
    const binding = { projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, kind: command.budgetKind,
      authorizationId: command.authorizationId, authorizationSha: command.authorizationSha, additionalNewRuns: command.additionalNewRuns };
    if (command.budgetKind === "proofs") {
      const increment = await (await import("./proof-authorization-server")).extendDirectorProofBudget(binding);
      return { text: `Recorded ${command.additionalNewRuns} additional new-Run units for this exact proof authorization. Failed, refused and cancelled Runs remain stopped.`, increment };
    }
    if (command.budgetKind === "assets") {
      const increment = await (await import("./asset-development-server")).extendDirectorAssetBudget(binding);
      return { text: `Recorded ${command.additionalNewRuns} additional new-Run units for this exact asset authorization. No existing image or artist decision was replaced.`, increment };
    }
    if (command.budgetKind === "production-clips") {
      const grant=readDirectorProductionClipAuthorizations(input.projectId).find(row=>row.authorizationId===command.authorizationId&&row.authorizationSha===command.authorizationSha);
      if(!grant)throw new PlanningError("This exact clip authorization is unavailable in this project.",409);
      /* The grant's own proposal, read with the seed choice it was made with (r11). */
      const shown=(await readDirectorMessages(input.projectId,1000)).find(row=>row.id===grant.proposalMessageId)?.conversation?.motionTestProposal;
      const current=await readDirectorMotionTestProposal(project,grant.shotId,directorMotionSeedChoiceOf(shown));
      if(current.sourceSha!==grant.sourceSha||current.proposalSha!==grant.proposalSha)throw new PlanningError("The motion-test source changed. Review a current proposal before adding allowance.",409);
      const increment=appendDirectorExecutionBudgetIncrement(binding);
      return {text:`Recorded ${command.additionalNewRuns} additional new-Run units for this exact motion source. No retry or variant was started; generation still requires its own explicit request.`,increment};
    }
    const grant = readDirectorProductionStillAuthorizations(input.projectId).find(row => row.authorizationId === command.authorizationId && row.authorizationSha === command.authorizationSha);
    if (!grant) throw new PlanningError("The exact production-still authorization is unavailable in this project.", 409);
    grant.targets.forEach(expected => currentTarget(project, expected));
    const increment = appendDirectorExecutionBudgetIncrement(binding);
    return { text: `Recorded ${command.additionalNewRuns} additional new still Run${command.additionalNewRuns === 1 ? "" : "s"} for the same exact source inputs. Replaying this request adds nothing twice. No generation or image acceptance was submitted.`, increment };
  }
  const user = (await readDirectorMessages(input.projectId, 1000)).find(row => row.id === input.userMessageId && row.role === "user");
  const request = readDirectorMotionDraftRequest(input.projectId, input.requestId), raw = request?.input;
  const frozen = parseDirectorProductionStillRenderBinding(raw && "stillRender" in raw ? raw.stillRender : null);
  const closed = parseDirectorProductionCommand(raw?.command);
  const binding = frozen ?? (closed?.kind === "render-authorized-still" ? closed : null);
  const shot = project.shots.find(row => row.id === command.shotId);
  /* The artist's typed render request, or the semantic basis recorded on this same request (r15 wave 3: the press of the
     server-written card naming this exact command); it replaces only the typed phrase. Every freeze and source check stays,
     and so does a words check: a GPU press whose words name another Shot is refused (review r15, finding 1); the card's own
     button ("Render Shot N's opening still") names this Shot. */
  const named = user ? wordsShotIndex(user.text) : null;
  const semantic = !!user && !!shot && stillRenderShotIndex(user.text) !== shot.index && (named === null || named === shot.index)
    && await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
  if (!user || !shot || raw?.text !== user.text || stillRenderShotIndex(user.text) !== shot.index && !semantic || !binding
    || binding.authorizationId !== command.authorizationId || binding.authorizationSha !== command.authorizationSha || binding.shotId !== command.shotId
    || binding.sourceSha !== command.sourceSha || binding.directionRevision !== command.directionRevision) {
    throw new PlanningError("The recorded natural render request must freeze this exact Shot, accepted still source and authorization before admission.", 409);
  }
  currentTarget(project, command);
  const grant = readDirectorProductionStillAuthorizations(input.projectId).find(row => row.authorizationId === command.authorizationId && row.authorizationSha === command.authorizationSha);
  if (!grant || !grant.targets.some(row => row.shotId === command.shotId && row.sourceSha === command.sourceSha && row.directionRevision === command.directionRevision)) {
    throw new PlanningError("This Shot and exact source are outside the recorded still authorization.", 409);
  }
  const result = await (overrides.admitStill ?? admitProjectKeyframeArtistWorkflowPackage)({ projectId: input.projectId, shotId: command.shotId, expectedDirectionRevision: command.directionRevision,
    directorAuthorization: { authorizationId: command.authorizationId, authorizationSha: command.authorizationSha, requestId: input.requestId } });
  return { ...directorStillRenderConfirmation({ shotIndex: shot.index, runId: result.runId, words: user.text }), runId: result.runId };
}

/** Numeric, explicit Run approval addresses a displayed proposal, never model prose. */
export function directorProductionClipAuthorizationRequested(text:string):boolean {
  return /^(?:(?:yes|okay|ok)[,\s]+)?(?:please\s+)?authorize\s+(?:(?:exactly|at most|up to)\s+)?(?:one|1)\s+(?:new\s+)?(?:LTX(?:\s+2\.5)?\s+)?(?:(?:motion|animation|clip|GPU)\s+)?(?:run|clip)(?:\s+total)?\s+(?:for\s+)?(?:this(?:\s+proposed)?(?:\s+motion)?\s+test|shot\s*#?\s*\d+(?:'s)?(?:\s+(?:proposed\s+)?motion\s+test)?)[.!]*$/i.test(directorConversationEntry(text).text);
}
function typedDirectorClipAuthorization(text:string,snapshot:Pick<DirectorConversationSnapshot,"messages">,focusShotId?:string|null,contextual?:DirectorMotionTestBinding):Extract<DirectorProductionCommand,{kind:"authorize-production-clip"}>|null {
  if(!directorProductionClipAuthorizationRequested(text)) {
    if(contextual&&/^yes[.!]?$/i.test(text.trim()))throw new PlanningError("Name the exact decision and one-Run limit. A bare yes does not authorize motion generation or accept another proposal.",409);
    return null;
  }
  const binding=parseDirectorMotionTestBinding(contextual);
  if(!binding||!focusShotId||focusShotId!==binding.shotId)throw new PlanningError("Review the focused Shot's exact current motion-test proposal before authorizing its Run.",409);
  const latest=snapshot.messages.filter(row=>row.role==="assistant"&&row.shotId===focusShotId&&row.conversation?.motionTestProposal).at(-1);
  const proposal=latest?.conversation?.motionTestProposal;
  if(!latest||!proposal||latest.id!==binding.messageId||proposal.proposalSha!==binding.proposalSha||proposal.shotId!==binding.shotId)throw new PlanningError("The displayed motion-test proposal changed. Nothing was rebound or generated.",409);
  for(const mention of text.matchAll(/\bshot\s*#?\s*(\d+)\b/gi))if(Number(mention[1])!==proposal.shotIndex)throw new PlanningError("The approval names another Shot than this motion-test proposal.",409);
  return {kind:"authorize-production-clip",proposalMessageId:latest.id,proposalSha:proposal.proposalSha,shotId:proposal.shotId,maxNewRuns:1};
}
async function executeDirectorClipAuthorization(input:{projectId:string;requestId:string;userMessageId:string;command:Extract<DirectorProductionCommand,{kind:"authorize-production-clip"}>},overrides:{enqueueMotion?:typeof import("@/lib/projects/render-job-server").enqueueRenderStageJob}) {
  const command=input.command,request=readDirectorMotionDraftRequest(input.projectId,input.requestId);
  if(!request?.input||!directorProductionClipAuthorizationRequested(request.input.text))throw new PlanningError("The recorded artist message does not explicitly authorize this one motion Run.",409);
  if(request.input.shotId&&request.input.shotId!==command.shotId)throw new PlanningError("The recorded request focuses another Shot than this motion-test proposal. Nothing was rebound.",409);
  const binding=parseDirectorMotionTestBinding(request.input.motionTest);
  const closed=parseDirectorProductionCommand(request.input.command);
  if(!(binding&&binding.messageId===command.proposalMessageId&&binding.proposalSha===command.proposalSha&&binding.shotId===command.shotId
    ||closed?.kind==="authorize-production-clip"&&closed.proposalMessageId===command.proposalMessageId&&closed.proposalSha===command.proposalSha&&closed.shotId===command.shotId))throw new PlanningError("The recorded approval does not freeze this exact displayed motion-test proposal.",409);
  const messages=await readDirectorMessages(input.projectId,1000),artist=messages.find(row=>row.id===input.userMessageId);
  if(artist?.role!=="user"||artist.text.trim()!==request.input.text.trim())throw new PlanningError("The exact recorded artist authorization turn is unavailable.",409);
  let grant:DirectorProductionClipAuthorization|undefined=readDirectorProductionClipAuthorizations(input.projectId).find(row=>row.requestId===input.requestId);
  const prior=grant?readProductionClipReservation({projectId:input.projectId,authorizationId:grant.authorizationId,requestId:input.requestId}):null;
  if(!prior){
    const project=await getProjectReadOnly(input.projectId);
    if(!project)throw new PlanningError("Project not found.",404);
    const latest=messages.filter(row=>row.role==="assistant"&&row.shotId===command.shotId&&row.conversation?.motionTestProposal).at(-1),proposal=latest?.conversation?.motionTestProposal;
    if(!proposal||latest!.id!==command.proposalMessageId||proposal.proposalSha!==command.proposalSha)throw new PlanningError("The current displayed motion-test proposal changed before approval.",409);
    const current=await readDirectorMotionTestProposal(project,command.shotId,directorMotionSeedChoiceOf(proposal));
    if(current.proposalSha!==command.proposalSha||current.sourceSha!==proposal.sourceSha)throw new PlanningError("The saved motion, opening image or execution inputs changed. Review the current source before approving a Run.",409);
    for(const mention of request.input.text.matchAll(/\bshot\s*#?\s*(\d+)\b/gi))if(Number(mention[1])!==current.shotIndex)throw new PlanningError("This approval names another Shot. Nothing was rebound.",409);
    grant=createDirectorProductionClipAuthorization({...input,...command,sourceSha:current.sourceSha,proposalMessageId:command.proposalMessageId});
  }
  if(!grant||grant.shotId!==command.shotId||grant.proposalSha!==command.proposalSha||grant.proposalMessageId!==command.proposalMessageId||grant.userMessageId!==input.userMessageId)throw new PlanningError("This request is already bound to a different motion authorization.",409);
  const enqueue=overrides.enqueueMotion ?? (await import("@/lib/projects/render-job-server")).enqueueRenderStageJob;
  const shownProposal=messages.find(row=>row.id===grant!.proposalMessageId)?.conversation?.motionTestProposal;
  const result=await enqueue({projectId:input.projectId,shotId:command.shotId,stage:"clip",lane:"ltx-template-reference",directorProposalSeed:directorMotionSeedChoiceOf(shownProposal),
    directorAuthorization:{authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,requestId:input.requestId,sourceSha:grant.sourceSha,proposalMessageId:grant.proposalMessageId,proposalSha:grant.proposalSha}});
  /* r11, the Director Brain: the exact Run the artist's authorization admitted, and what it is not (observation only). */
  const queued=shownProposal;
  directorTraceNote(()=>({node:"execute",kind:"execute.queued",status:"ok",owner:"lib/director/production-commands.ts",
    label:`Run ${result.jobId.slice(0,8)} was admitted for Shot ${queued?.shotIndex ?? "?"} with seed ${queued?.source.execution.seed ?? "?"}${queued?.seedChoice ? ` (${queued.seedChoice.choice})` : ""}, bound to the authorized proposal. A finished render is not proof that the motion was followed; that needs watching.`,
    refs:[{kind:"run",id:result.jobId,label:"the admitted Run"}],
    data:{runId:result.jobId,shotIndex:queued?.shotIndex ?? null,seed:queued?.source.execution.seed ?? null,seedChoice:queued?.seedChoice?.choice ?? null,
      proposalSha:grant.proposalSha.slice(0,12),sourceSha:grant.sourceSha.slice(0,12),authorizationSha:grant.authorizationSha.slice(0,12)}}));
  const accounting=readDirectorProductionClipAuthorizations(input.projectId).find(row=>row.authorizationId===grant!.authorizationId)!;
  const shotIndex=(await getProjectReadOnly(input.projectId))?.shots.find(row=>row.id===command.shotId)?.index ?? null;
  return {...directorMotionTestConfirmation({shotIndex,runId:result.jobId,usedRuns:accounting.usedRuns,maximum:accounting.effectiveMaxNewRuns,remaining:accounting.remainingNewRuns,words:artist.text}),
    runId:result.jobId,authorization:accounting};
}
