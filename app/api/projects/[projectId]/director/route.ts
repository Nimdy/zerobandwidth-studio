import { NextResponse, type NextRequest } from "next/server.js";
import { directorTraceNote } from "@/lib/director/turn-trace-hook";
import { type DirectorSemanticTurn, directorCurrentTakeSeed, directorPendingTakeProposals, directorShotFocusAnchor, directorShotPlannedSetting, directorSemanticHeldKeeps, directorSemanticShotTurn, directorShotCompareText, directorShotTakesText, directorVariationSeed } from "@/lib/director/semantic-shot-server";
import { directorStoryAgreementAnswer, directorStudioBuild, directorStudioCapabilities, directorStudioCard, directorStudioHasCard, directorStudioMode, directorStudioNamedTarget, directorStudioRebuild, directorStudioTargetMismatch, directorStudioPlanningReading, directorStillProposalSaveCard,
  directorPlanningGoAhead, directorCorrectionTargetInQuestion, directorPlanningCardWaiting, directorCardAgainText, directorPlanningNotPossible, directorPlanningWhichPitch, type DirectorStudioContext,
  directorTypedProposal, directorStillWantedReading, directorStillWantedDroppedLead, directorPlaceRequestAnswer, directorPlanningHeldLead, directorEarlierArtistTurns, directorPitchLettersNamed, directorEarlierNotCarried } from "@/lib/director/semantic-studio";
import type { DirectorOperationKind } from "@/lib/director/operation-catalogue";
import { listLocations } from "@/lib/projects/location-store";
import { DIRECTOR_TYPED_BOUND_KINDS, DIRECTOR_TYPED_POINTED } from "@/lib/director/typed-authority";
import { planningReadingApplies } from "@/lib/director/semantic-planning";
import { directorEarlierQuotes, directorIntentGate, directorWithheldDecisionAnswer, directorWithheldDecisionLead } from "@/lib/director/semantic-intent";
import { directorCommandSha } from "@/lib/director/semantic-basis";
import { DIRECTOR_SEMANTIC_DESCRIPTION_REASON, DIRECTOR_STUDIO_NO_ARGS, directorSemanticPendingWords, directorSemanticRequests, isDirectorPlanningBoardKind, isDirectorPlanningStudioKind, type DirectorSemanticDecision } from "@/lib/director/semantic-shot-intent";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import type { DirectorConversationMessage } from "@/lib/director/conversation-types";
import { type DirectorMotionSeedChoice, directorMotionSeedChoiceOf } from "@/lib/director/motion-render-proposal";
import { readDirectorProductionClipAuthorizations } from "@/lib/director/execution-budget";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readProjectRenderState } from "@/lib/projects/project-render-state";
import {
  appendDirectorMessage,
  readDirectorMessages,
  beginDirectorRequest,
  finishDirectorRequest,
  recordDirectorConversationExecution,
  readDirectorConversationExecution,
  bindDirectorSemanticAdmission,
} from "@/lib/projects/director";
import { DIRECTOR_HELD_READING_HEADER, DIRECTOR_READ_VIEW_HEADER, type DirectorExecutionReading } from "@/lib/director/conversation-delta";
import { directorReadingDelta } from "@/lib/director/conversation-delta-server";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
/* A typed refusal keeps its words in the answer and the saved conversation; anything else is logged (P0 #18). */
import { refusalText } from "@/lib/server/refusal-text";
import { readDirectorConversation, parseDirectorConversationCommand, typedDirectorPlanningCommand, validateDirectorCommand, executeDirectorPlanningCommand } from "@/lib/director/project-conversation-server";
import type { DirectorConversationPostInput, DirectorConversationCommand, DirectorConversationExecution } from "@/lib/director/conversation-types";
import {
  interpretFeedback,
  isExplicitMutationCommand,
  isQuestion,
  isRundown,
  isUndo,
  parseShotRef,
  resolveTargets,
} from "@/lib/projects/director-intent";
import { buildRecommendationReport, buildRundownReport } from "@/lib/projects/director-report";
import { logActivity } from "@/lib/projects/activity";
import { mapComplaint, renderActions } from "@/lib/director/capabilities";
import { advisorOnlyPlan, DIRECTOR_ADVISOR_ONLY_MESSAGE } from "@/lib/director/authority";
import { answerDirectorConversation, directorCheckedEditorReply, readDirectorRecordedClaims, settleDirectorAnswer, type DirectorConversationAnswer, type DirectorSettledAnswer } from "@/lib/director/conversation-server";
import { DIRECTOR_OPERATIONAL_EVIDENCE, DIRECTOR_OPERATIONAL_NO_MODEL, answerDirectorOperationalRequest, directorLeadWithCheck, directorMixedOperationalAnswer, directorOperationalLead, directorOperationalParagraph, settleDirectorOperationalParagraph } from "@/lib/director/operational-reply-server";
import { directorAnswerProvenance, directorProvenanceRecords } from "@/lib/director/answer-provenance";
import { executeDirectorMotionDraft } from "@/lib/director/motion-planning-server";
import { directorMotionDraftRequested, directorMotionCandidateRevisionRequested, directorMotionProposalRequested } from "@/lib/director/motion-proposal";
import {
  answerDirectorRunSettingsQuestion,
  isRunSettingsQuestion,
} from "@/lib/director/run-settings-evidence";
import type { DirectorRunSettingsEvidence } from "@/lib/projects/types";
import type { DirectorConversationSnapshot } from "@/lib/director/conversation-types";
import { emitTrace } from "@/lib/trace/runtime";
import { beginDirectorTurnTrace, directorTraceOrigin, DIRECTOR_TRACE_ORIGIN_HEADER, type DirectorTurnTraceHandle } from "@/lib/director/turn-trace-server";
import { directorTraceTextKey } from "@/lib/director/turn-trace";
import { directorStoryFailure, executeDirectorStoryCommand, isDirectorStoryCommand, typedDirectorStoryCommand } from "@/lib/director/story-development-server";
import { executeDirectorAssetCommand, isDirectorAssetCommand, typedDirectorAssetCommand } from "@/lib/director/asset-development-server";
import { executeDirectorMotionCommand, typedDirectorMotionCommand, directorMotionSaveRequested, directorLiteralMotionPreviewRequested, readDirectorSavedMotionNextStep } from "@/lib/director/motion-commands";
import { executeDirectorProductionCommand, isDirectorProductionCommand, typedDirectorProductionCommand, directorProductionClipAuthorizationRequested, directorClipReviewRequested,
  directorProductionStillRenderRequested, parseDirectorProductionStillRenderBinding } from "@/lib/director/production-commands";
import { directorMotionTestProposalRequested, readDirectorMotionTestProposal, motionTestProposalText, parseDirectorMotionTestBinding } from "@/lib/director/motion-render-proposal";
import { directorConversationEntry } from "@/lib/director/production-intent";
import { executeDirectorFilmIntakeCommand, isDirectorFilmIntakeCommand, typedDirectorFilmIntakeCommand } from "@/lib/director/film-intake-server";
import { executeDirectorCharacterReferenceCommand, readDirectorCharacterReferences, typedDirectorCharacterReferenceCommand } from "@/lib/director/character-reference-commands";
import { executeDirectorBoardProductionCommand, isDirectorBoardProductionCommand, typedDirectorBoardProductionCommand,
  parseDirectorBoardProductionBinding, directorBoardProductionReviewFromMessages,
  parseDirectorBoardPictureEditBinding, directorBoardPictureEditReviewFromMessages } from "@/lib/director/board-production-commands";
import { executeDirectorStillDirectionCommand, typedDirectorStillDirectionCommand, parseDirectorStillDirectionBinding,
  directorStillDirectionReviewFromMessages } from "@/lib/director/still-direction-commands";

import { executeDirectorMultishotCommand, isDirectorMultishotCommand, typedDirectorMultishotCommand } from "@/lib/director/multishot-commands";
import { directorCutCommandRequested, executeDirectorCutCommand, isDirectorCutCommand, typedDirectorCutCommand,
  parseDirectorCutReviewBinding, directorCutReviewFromMessages } from "@/lib/director/cut-commands";
import { directorQualityReviewRequested, parseDirectorQualityReviewCommand, typedDirectorQualityReviewCommand } from "@/lib/director/quality-review-intent";
import { requestDirectorQualityReview, qualityReviewCoverageNote, qualityReviewText } from "@/lib/director/quality-review-server";
import { directorCommandFamily, directorCommandOutcomeAfter, directorCommandWrites, directorOwnedRefusalOutcome, directorQualityReviewOutcomeAfter } from "@/lib/director/command-outcome-server";
import { currentEditSequence, type ProjectEditor } from "@/lib/projects/edit-sequence-state";
import { directorEditSequenceRequested, parseDirectorEditSequenceBinding, parseDirectorEditSequenceCommand,
  typedDirectorEditSequenceCommand, proposeDirectorEditSequence, executeDirectorEditSequenceReview, directorEditSequenceNamesEarlier, rePresentDirectorEditSequenceReview,
  directorEditOperationalRequest, directorEditOperationalReply, directorEditorOperationalWords } from "@/lib/director/edit-sequence-conversation";
import { directorFactRequest } from "@/lib/director/project-facts";
import { directorEditorEntry, directorEditorMixedReply, directorEditorSelectedShotId } from "@/lib/director/message-intent";
import { directorCreativeQualifierRoute, directorGuidanceRoute, directorQuestionRoute, directorRouteAnswer, directorRouteProvenance, directorRouteReadPath, directorRouteRecords } from "@/lib/director/question-route";
import { getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { directorCurrentEditReview, directorCurrentEditReviewText, directorEditSequenceEvidence } from "@/lib/director/edit-sequence-conversation";
import { directorStartingIdea, directorStartingIdeaRequestId } from "@/lib/director/first-conversation";
import { directorUnsupportedOperationAsked, directorUnsupportedOperationReply } from "@/lib/director/operation-catalogue";
import { directorOperationalRemainder, directorOperationalRequest } from "@/lib/director/operation-catalogue";
import { directorFilmCameraAnswer, directorFilmInsideAnswer } from "@/lib/director/film-limits";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { getPlanningJob } from "@/lib/projects/planning/job-store";
import { planningDeferredRunsWrittenSince } from "@/lib/projects/planning/planning-deferred-run-server";
import { directorRefusalDigest } from "@/lib/director/refusal-digest";
import { directorCommandEvidence } from "@/lib/director/command-evidence";
import { directorOperationEvidence, directorPlanningJobEvidence, directorStoryProposalEvidence } from "@/lib/director/evidence-view";
import { DIRECTOR_OUTCOME_PLANNING_COMMANDS, DIRECTOR_OUTCOME_STORY_COMMANDS, directorEditApplyOutcome, directorMotionDraftOutcome, directorPlanningCommandOutcome,
  directorStoryCommandOutcome, directorUnchangedOutcome, directorUnconfirmedOutcome, type DirectorOutcomePlanningCommand, type DirectorTurnOutcome } from "@/lib/director/turn-outcome";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET — the Director Chat transcript. `?mediaEvidence=omit` is the client's five-second poll: it identifies no still,
 * clip or master and does not re-prepare the quality review (tens of seconds and gigabytes of reads on a built Film),
 * and it reports `state.retrieval.evidenceKey` so the client reads exactly whenever that evidence could have changed.
 * Without the parameter (or with `exact`) the reading is exact, as before.
 *
 * Two request headers make the poll cheap (`lib/director/conversation-delta.ts`): `x-director-held`
 * names the reading the client holds and gets `{delta}`, only what changed since; `x-director-read: execution` reads
 * the request progress alone, which is all a poll shows while a command is pending. Without them the reading is whole.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const mediaEvidence = new URL(request.url).searchParams.get("mediaEvidence");
  if (mediaEvidence !== null && mediaEvidence !== "omit" && mediaEvidence !== "exact") {
    return NextResponse.json({error:"mediaEvidence must be omit or exact."},{status:400});
  }
  const view = request.headers.get(DIRECTOR_READ_VIEW_HEADER), held = request.headers.get(DIRECTOR_HELD_READING_HEADER);
  if (view !== null && view !== "execution") return NextResponse.json({error:`${DIRECTOR_READ_VIEW_HEADER} must be execution.`},{status:400});
  // The answer depends on these headers, so no cache may hand one shape to a request for the other.
  const vary = {Vary:`${DIRECTOR_HELD_READING_HEADER}, ${DIRECTOR_READ_VIEW_HEADER}`};
  const project = await getProjectReadOnly(projectId);
  if (!project) return NextResponse.json({error:"Project not found."},{status:404});
  if (view === "execution") {
    // The same reader, and so the same scrub, as the whole reading's `state.execution`.
    const reading: DirectorExecutionReading = {schema:"director-execution-reading-v1",execution:readDirectorConversationExecution(projectId)};
    return NextResponse.json(reading,{headers:vary});
  }
  const conversation = await readDirectorConversation(project, {}, { mediaEvidence: mediaEvidence !== "omit" });
  /*
   * THE PAGE'S COPY CARRIES THE LIVE RENDER STATE (owner, 2026-11-19: a still flickered between "Rendering keyframe"
   * and "Keyframe queued" for its whole run). The panel hands this project to the page, and a raw read says "queued"
   * for a Run the ledger has running (the store never rewrites that status; `GET /api/projects` overlays it). Every
   * change event re-read this route, so the page swung back to "queued" between its own ledger polls. Same overlay
   * here; the conversation above still reads the raw project.
   */
  let shown = project;
  try { shown = readProjectRenderState(project); } catch { /* the page's own project read carries the live state */ }
  const reading = { ...conversation, project: shown };
  return NextResponse.json(held === null ? reading : {delta:directorReadingDelta(reading,held)},{headers:vary});
}

/**
 * POST — send feedback to the Director. Questions and rundowns are answered;
 * Explicit changes use closed, source-bound commands shared with Advanced.
 * Film decisions use a closed,
 * version-bound command contract and the existing artist/planning owners.
 * The conversational model never edits a Shot or returns an executable plan.
 * An explicit request, a capability question or a wish for an operation no command
 * performs (lip-sync, inpainting, pose transfer, adapter training, music generation,
 * a 4K export, a Lab retake or extend) is answered from the operation catalogue
 * without a model, once every closed parser has declined it; so is a camera move
 * or an inside scene asked for on a Film, from the Film's own planning rules.
 * requestId fences retries; replyToMessageId binds a typed decision to its question.
 *
 * With `ZB_DIRECTOR_SEMANTIC=on` a Film message that no
 * typed command, bound card or exact typed owner phrase claims is first read by the local 35B, which proposes one bounded
 * operation (inspect, compare, revise a still or the motion, reproduce or vary a take, or a Studio operation offered as a card). The application validates it against
 * the records and asks the existing owner; an unresolved target is asked about, never guessed. The reply's
 * `conversation.semantic` (version 2) records the reading, the decision, how the target was established and, for a take,
 * the seed choice. When the 35B is unavailable the reply says so and is retryable; a `retry` is read by the 35B again.
 */
export async function POST(request: NextRequest, context: Ctx) {
  /*
   * THE DIRECTOR BRAIN'S RECORD OF THIS TURN (`director-turn-trace-v1`, `turn-trace-server.ts`): opened before anything is
   * read and closed when the route answers, the turn running inside it so the owners' notes land on it. Observation only:
   * nothing below reads it, and a trace that cannot be written never changes the answer.
   */
  const { projectId } = await context.params;
  const traced = beginDirectorTurnTrace({ surface: "project-conversation", projectId, origin: directorTraceOrigin(request.headers.get(DIRECTOR_TRACE_ORIGIN_HEADER)) });
  return traced.run(async () => {
    let answer: Response;
    try { answer = await directorTurn(request, context, traced.handle); }
    /* An unexpected error's text can name host paths: the trace gets a fixed sentence; Next logs the error itself. */
    catch (error) { traced.handle.finish({ httpStatus: 500, error: "The turn threw an unexpected error (the error is in the server log)." }); throw error; }
    /* A refusal returned before the turn's own answer helper (a malformed body, a retry without its requestId) closes here. */
    /* A replay of a recorded request did no work: it binds no message (the original turn keeps them) and its body is not parsed. */
    if (!traced.handle.finished()) traced.handle.finish({ httpStatus: answer.status, value: traced.handle.replayed() ? null : await answer.clone().json().catch(() => null) });
    return answer;
  });
}

async function directorTurn(request: NextRequest, { params }: Ctx, trace: DirectorTurnTraceHandle) {
  const requestStarted=performance.now();
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as DirectorConversationPostInput | null;

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) {
    return NextResponse.json({ error: "Say something to the Director." }, { status: 400 });
  }
  /* r14: a card press adds `semanticPress` to the artist's turn once the route has verified it (below). */
  let userConversation: NonNullable<DirectorConversationMessage["conversation"]> = {kind:"reply" as const,source:directorConversationEntry(text).source};
  trace.note({node:"intake",kind:"intake.request",status:"ok",owner:"app/api/projects/[projectId]/director/route.ts",label:"The artist's turn arrived at the project Director.",
    data:{chars:text.length,textKey:directorTraceTextKey(text),requestId:typeof body?.requestId === "string",retry:body?.retry === true,command:body?.command?.kind ?? null,startingIdea:body?.startingIdea === true,
      shotId:typeof body?.shotId === "string" ? body.shotId : null,editorContext:body?.editorContext !== undefined,
      boundCards:(["motionCandidate","motionTest","clipReview","stillDirection","stillRender","cutReview","boardProduction","boardPictureEdit","characterReference","replyToMessageId","editSequenceReview","motionDraft","semanticPress"] as const)
        .filter(key => (body as unknown as Record<string,unknown> | null)?.[key] !== undefined),entry:userConversation.source}});
  if (body?.retry !== undefined && typeof body.retry !== "boolean") return NextResponse.json({error:"retry must be a boolean."},{status:400});
  if (body?.retry && !body.requestId) return NextResponse.json({error:"A retry needs the exact original requestId."},{status:400});
  if (body?.retry && directorLiteralMotionPreviewRequested(text)) return NextResponse.json({error:"Reconnect to this exact literal motion preview; a retry cannot create another candidate or invoke a specialist."},{status:409});

  if (body?.retry && directorCutCommandRequested(text)) return NextResponse.json({error:"Reconnect to this exact cut request; retry cannot save another edit or start another export."},{status:409});
  if (body?.retry && directorQualityReviewRequested(text)) return NextResponse.json({error:"Reconnect to this exact quality review. Retry does not start another evidence review."},{status:409});

  let phase=performance.now();
  const project = await getProjectReadOnly(projectId);
  const recordTimings: Record<string,number> = {projectReadMs:performance.now()-phase};
  let conversationRead: DirectorConversationSnapshot | undefined;
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  // The stored answer remains immutable historical evidence. Reconnect/replay
  // returns today's project DTO rather than its potentially old cached DTO.
  const withCurrentState = async (value: unknown, replayed = false) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const current = await getProjectReadOnly(projectId);
    if (!current) return { ...value, project: null, conversation: null, currentStateError: "Project unavailable.", replayed };
    const conversation = await readDirectorConversation(current);
    // Creating a separate film deliberately returns its navigation target.
    // Re-read that target on replay while keeping this route's conversation scoped here.
    const payload = value as { operation?: { createdProjectId?: unknown }; project?: { id?: unknown } };
    const createdId = payload.operation?.createdProjectId;
    const target = typeof createdId === "string" && payload.project?.id === createdId
      ? await getProjectReadOnly(createdId) : current;
    return { ...value, project: target, conversation, replayed,
      currentState: { sourceSha: conversation.state.retrieval?.sourceSha ?? null, observedAt: conversation.state.retrieval?.observedAt ?? null } };
  };

  let recorded: ReturnType<typeof beginDirectorRequest> | null = null;
  let recoveringMotionAdmission = false;
  let recoveringStillAdmission = false;
  let recoveringCut = false;
  let recoveringQualityReview = false;
  let recoveringEditSequence = false;
  if (body?.requestId !== undefined) {
    if (typeof body.requestId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.requestId)) return NextResponse.json({error:"requestId must be a bounded stable identifier."},{status:400});
    try {
      recorded = beginDirectorRequest(projectId,body.requestId,body,body.retry === true);
      trace.bindRequest({requestId:body.requestId,ledgerId:recorded.id,attempt:recorded.record.attempt ?? 1});
      trace.note({node:"ledger",kind:recorded.claimed ? "ledger.claimed" : recorded.record.state === "complete" ? "ledger.replay" : "ledger.reattach",status:recorded.claimed ? "ok" : "info",owner:"lib/projects/director.ts",
        label:recorded.claimed ? `Request claimed on the ledger (attempt ${recorded.record.attempt ?? 1}).`
          : recorded.record.state === "complete" ? "This requestId was already answered: the stored answer is replayed, nothing runs again."
          : "This requestId is still pending: the reconnect observes its existing work and starts nothing new.",
        refs:[{kind:"director-request",id:recorded.id}],data:{state:recorded.record.state,retry:body.retry === true,attempt:recorded.record.attempt ?? 1}});
      if (!recorded.claimed) {
        if (recorded.record.state === "complete") return NextResponse.json(await withCurrentState(recorded.record.response,true),{status:recorded.record.httpStatus ?? 200});
        // A bound specialist replay observes its existing planning job. The
        // backend never creates another inference or candidate for this request.
        const recoveringMotionSave = directorMotionSaveRequested(text) && !!(body.motionCandidate || body.command?.kind === "save-motion-candidate");
        const recoveringLiteralMotion = directorLiteralMotionPreviewRequested(text);
        recoveringMotionAdmission = directorProductionClipAuthorizationRequested(text) && !!(body.motionTest || body.command?.kind === "authorize-production-clip");
        recoveringStillAdmission = directorProductionStillRenderRequested(text) && !!(body.stillRender || body.command?.kind === "render-authorized-still");
        const recoveringStillSave = !!body.stillDirection || body.command?.kind === "save-still-direction";
        const recoveringClipReview = directorClipReviewRequested(text) && !!(body.clipReview || body.command?.kind === "record-clip-verdict" || body.command?.kind === "correct-clip-review-attribution");
        const managedCommand = body.command ?? typedDirectorCharacterReferenceCommand(text, await readDirectorCharacterReferences(projectId), body.characterReference);
        const recoveringManagedReference = managedCommand?.kind === "reuse-character-source-full-body" || managedCommand?.kind === "authorize-character-reference" || managedCommand?.kind === "review-character-reference" || managedCommand?.kind === "adopt-character-reference";
        // The frozen displayed binding can reconcile its already-owned Board
        // operation; the executor still checks the actual recorded user turn.
        const recoveringBoardProduction = !!(body.boardProduction || body.boardPictureEdit
          || body.command && isDirectorBoardProductionCommand(body.command));
        recoveringCut = directorCutCommandRequested(text) || !!(body.command && isDirectorCutCommand(body.command));
        recoveringQualityReview = directorQualityReviewRequested(text) || body.command?.kind === "review-project-quality";
        recoveringEditSequence = body.command?.kind === "apply-edit-sequence-review" || !body.command && (!!typedDirectorEditSequenceCommand(text,parseDirectorEditSequenceBinding(body.editSequenceReview))
          || !!parseDirectorEditSequenceBinding(body.editSequenceReview) && directorEditSequenceNamesEarlier(text));
        // A lost acknowledgement after Save may reconcile only this frozen
        // candidate through the same idempotent owner, never infer a new action.
        if (!recorded.record.motionDraft && !recoveringMotionSave && !recoveringLiteralMotion && !recoveringMotionAdmission && !recoveringStillAdmission && !recoveringStillSave && !recoveringClipReview && !recoveringManagedReference && !recoveringBoardProduction && !recoveringCut && !recoveringQualityReview && !recoveringEditSequence) return NextResponse.json({error:"This exact request is already recorded and still being resolved. Reload the conversation; it will not be executed twice."},{status:409});
      }
    } catch (error) {
      trace.note({node:"ledger",kind:"ledger.refused",status:"rejected",owner:"lib/projects/director.ts",label:"The request ledger refused this request."});
      return NextResponse.json({error:refusalText(error,"The request could not be recorded.","Recording a Director conversation request failed")},{status:409});
    }
  }
  const response = async (value: unknown,status=200) => {
    const refreshedAt = performance.now();
    const current = await withCurrentState(value);
    recordTimings.currentStateMs = performance.now() - refreshedAt;
    const finishedAt = performance.now();
    if (recorded) finishDirectorRequest(recorded.id,projectId,recorded.record,current,status);
    recordTimings.requestFinishMs = performance.now() - finishedAt;
    recordTimings.requestTotalMs = performance.now() - requestStarted;
    trace.finish({httpStatus:status,value:current});
    return NextResponse.json(current,{status,headers:{"Server-Timing":Object.entries(recordTimings).map(([key,ms])=>`${key};dur=${ms.toFixed(3)}`).join(", ")}});
  };
  const turnIdentity = (role: "user"|"assistant") => recorded ? {id:`${recorded.id}:${role}`} : undefined;
  const chatIdentity = (role: "user"|"assistant") => {
    if (!recorded) return undefined;
    const prior=recorded.record.response as {userMessage?:{id?:string}}|undefined;
    return {id:role === "user" ? prior?.userMessage?.id ?? `${recorded.id}:user` : `${recorded.id}:assistant:${recorded.record.attempt ?? 1}`};
  };
  /*
   * WHAT THE TURN DID, SAID BY THE SERVER (S1, `turn-outcome.ts`). A turn with no write authority (a model, records,
   * fixed or refused turn) says it saved nothing, resting on its own request record, or on its artist turn when it has
   * none; a command turn's statements come from its owner's result, checked against the post-command reread. A failure
   * to build one is logged and the message carries none, like every message written before it.
   */
  const outcomeOf = (build: () => DirectorTurnOutcome): { outcome?: DirectorTurnOutcome } => {
    try { return { outcome: build() }; } catch (error) { console.error("The Director turn outcome could not be built", error); return {}; }
  };
  /* The other command families' outcome reads after the owner (`command-outcome-server.ts`); a failure is logged, as above. */
  const outcomeAfter = async (build: () => Promise<DirectorTurnOutcome>): Promise<{ outcome?: DirectorTurnOutcome }> => {
    try { return { outcome: await build() }; } catch (error) { console.error("The Director turn outcome could not be built", error); return {}; }
  };
  const turnRecord = (userMessageId: string) => recorded
    ? { owner: "director_ledger:request" as const, ref: recorded.id } : { owner: "director_ledger:artist-turn" as const, ref: userMessageId };
  const unchanged = (userMessageId: string) => outcomeOf(() => directorUnchangedOutcome({ projectId, turn: turnRecord(userMessageId) }));
  /* A command's post-command reread, which never throws: a failed read is logged and read as unread (S1 review H1). */
  const rereadAfterCommand = async (): Promise<{ current: Awaited<ReturnType<typeof getProjectReadOnly>>; reread: DirectorConversationSnapshot | null }> => {
    let current: Awaited<ReturnType<typeof getProjectReadOnly>> = null, reread: DirectorConversationSnapshot | null = null;
    try { current = await getProjectReadOnly(projectId); } catch (error) { console.error("The Director's post-command project read failed", error); }
    if (current) try { reread = await readDirectorConversation(current); } catch (error) { console.error("The Director's post-command conversation read failed", error); }
    return { current, reread };
  };
  let lastProgressAt=0, lastProgressPhase:DirectorConversationExecution["phase"]|null=null;
  let latestProgress:Partial<DirectorConversationExecution>={};
  let tracedPhase:DirectorConversationExecution["phase"]|null=null;
  const observe = (patch:Partial<DirectorConversationExecution>,force=false) => {
    if (!recorded) return;
    latestProgress={...latestProgress,...patch};
    const now=Date.now();
    if (!force && patch.phase===lastProgressPhase && now-lastProgressAt<750) return;
    const execution=recordDirectorConversationExecution(recorded.id,projectId,recorded.record.attempt ?? 1,latestProgress);
    if (!execution) return;
    if (execution.phase !== tracedPhase) { tracedPhase = execution.phase; trace.note(directorExecutionTraceNote(execution)); }
    lastProgressAt=now;lastProgressPhase=execution.phase;
    emitTrace({source:"director",kind:"conversation.execution",projectId,jobId:recorded.id,parentId:execution.userMessageId ?? undefined,
      message:`Director conversation: ${execution.phase}`,meta:{schema:"director-conversation-execution-v1",...execution}});
  };
  /*
   * r14: THE STUDIO COMMAND A VALIDATED READING OR A CARD PRESS HANDS TO THE EXISTING FAMILY DISPATCH below (never a copy
   * of an owner call). `semanticLead` is the server's sentence put before the owner's reply (a read run first, a revision
   * that needs the artist's exact words); `semanticRun` is the reading's record on that reply.
   */
  /* r17: a typed correction of the planning question waiting is read first, so earlier requests still wanted travel with it,
     and what the planning reading heard and did not prepare is said by the server ahead of the conversation's answer. Declared
     here, before any path that answers the turn (the Editor-cut read answers early). */
  let typedCorrection: Extract<DirectorConversationCommand, { kind: "request-correction" }> | null = null;
  let planningLead: string | null = null;
  let semanticCommand: DirectorConversationCommand | null = null;
  let semanticLead: string | null = null;
  /* r15: what a mixed request also asked that this turn does not do, said after the reply (one operation per turn stays). */
  let semanticPending = "";
  let semanticRun: NonNullable<NonNullable<DirectorConversationMessage["conversation"]>["semantic"]> | null = null;
  const semanticSaid = (said: string) => `${semanticLead ? `${semanticLead}\n\n${said}` : said}${semanticPending ? `\n\n${semanticPending}` : ""}`;
  const semanticTag = () => semanticRun ? { semantic: semanticRun } : {};
  /*
   * r14: A PRESS OF A SEMANTIC PROPOSAL CARD. The card is the server-written assistant message that names this exact command
   * (by its sha); only the latest card of its kind may be pressed, once, and only while the command still rebuilds to the
   * same sha from the records as they are now. The press is recorded on the artist's turn (`semanticPress`) and admitted on
   * this request in mode "card"; the command then runs through the same family dispatch a typed command uses, whose owner
   * checks the shared semantic basis and everything else it always checks.
   */
  if (body?.semanticPress !== undefined) {
    /* The semantic switch covers presses too (review r14, finding 11): a card issued while it was on is not pressable after. */
    if (process.env.ZB_DIRECTOR_SEMANTIC !== "on") return NextResponse.json({error:"The Director's proposal cards are turned off here, so nothing was done."},{status:409});
    const press = body.semanticPress as unknown as Record<string, unknown> | null;
    if (!press || typeof press !== "object" || Array.isArray(press) || Object.keys(press).sort().join() !== "commandSha,proposalMessageId"
      || typeof press.proposalMessageId !== "string" || !press.proposalMessageId || typeof press.commandSha !== "string" || !/^[a-f0-9]{64}$/.test(press.commandSha) || !body.command) {
      return NextResponse.json({error:"A card press names its proposal and carries its exact command."},{status:400});
    }
    if (!recorded || !body.requestId) return NextResponse.json({error:"A card press needs a stable requestId."},{status:400});
    const pressed = { proposalMessageId: press.proposalMessageId, commandSha: press.commandSha };
    if (recorded.claimed) {
      const history = await readDirectorMessages(projectId, 1000);
      const proposalRow = history.find(row => row.id === pressed.proposalMessageId);
      const card = proposalRow?.role === "assistant" && proposalRow.conversation?.source === "system" ? proposalRow.conversation.semanticProposal : undefined;
      let pressedCommand: DirectorConversationCommand | null = null;
      try { pressedCommand = JSON.parse(JSON.stringify(parseDirectorConversationCommand(body.command))) as DirectorConversationCommand; } catch { pressedCommand = null; }
      const pressedSha = pressedCommand ? directorCommandSha(pressedCommand) : null;
      const refuse = async (why: string, status = 409) => {
        directorTraceNote(() => ({ node: "consent", kind: "semantic.press", status: "rejected", owner: "app/api/projects/[projectId]/director/route.ts",
          label: `A card press was refused: ${why}`, data: { proposalMessageId: pressed.proposalMessageId, commandSha12: pressed.commandSha.slice(0, 12) } }));
        const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:why,action:"reply",conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},
          ["r14: a semantic proposal card press refused before any owner ran; nothing was changed."],turnIdentity("assistant"));
        return response({error:why,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(why)},status);
      };
      if (!card || !pressedCommand || card.kind !== pressedCommand.kind || card.commandSha !== pressedSha || pressed.commandSha !== pressedSha) return refuse("This card does not match the proposal it names, so nothing was done.");
      const latest = [...history].reverse().find(row => row.role === "assistant" && row.conversation?.semanticProposal?.kind === card.kind);
      if (latest?.id !== proposalRow!.id) return refuse("A newer proposal replaced this one, so nothing was done. Use the newest card.");
      if (history.some(row => row.role === "user" && row.conversation?.semanticPress?.proposalMessageId === proposalRow!.id)) return refuse("This card was already pressed, so nothing was done again.");
      let rebuilt: ReturnType<typeof directorStudioRebuild>;
      try {
        const studio: DirectorStudioContext = { project, snapshot: await readDirectorConversation(project), history, text: "",
          selectedShot: typeof body.shotId === "string" ? project.shots.find(shot => shot.id === body.shotId) ?? null : null };
        rebuilt = directorStudioRebuild(pressedCommand, studio);
        /* r15: a planning card is stale once its question's status or message changed (e.g. the Notes were accepted). */
        const now = studio.snapshot.question;
        if (card.question && (!now || now.binding.messageId !== card.question.messageId || now.status !== card.question.status)) rebuilt = { refused: "The question changed." };
      } catch { rebuilt = { refused: "This changed; ask again." }; }
      if ("refused" in rebuilt || rebuilt.commandSha !== pressedSha) return refuse("This changed since the card was shown, so nothing was done. Ask again and I'll prepare a fresh card.");
      try {
        bindDirectorSemanticAdmission(projectId, body.requestId, { version: 1, kind: pressedCommand.kind, commandSha: pressedSha!, userMessageId: turnIdentity("user")!.id, mode: "card",
          roomPassId: card.roomPassId, model: null, targets: {}, proposalMessageId: proposalRow!.id, admittedAt: new Date().toISOString() });
      } catch (error) { return refuse(refusalText(error,"This card press could not be recorded.","Recording a semantic card press failed")); }
      directorTraceNote(() => ({ node: "consent", kind: "semantic.press", status: "ok", owner: "app/api/projects/[projectId]/director/route.ts",
        label: `The artist pressed the card for ${pressedCommand!.kind}; it still matches the records, and the existing owner is asked.`,
        data: { proposalMessageId: pressed.proposalMessageId, commandSha12: pressedSha!.slice(0, 12), kind: pressedCommand.kind } }));
      semanticCommand = pressedCommand;
    }
    /* A reconnect of a pending press keeps its recorded turn and admission; the owner observes its existing work. */
    userConversation = { ...userConversation, semanticPress: pressed };
  }
  // THE START-PAGE IDEA OPENS AN EMPTY FILM'S CONVERSATION ONCE (owner live test, 2026-11-16: no typing twice).
  // Its one stable request makes a reload a replay; the brief becomes the first artist turn and the Director's
  // first reply follows on the plain first-conversation path. No typed command is parsed from the brief.
  if (body?.startingIdea !== undefined) {
    if (body.startingIdea !== true || body.command || body.shotId) return NextResponse.json({error:"The Start-page idea is only the brief, sent once without a command."},{status:400});
    if (!recorded || body.requestId !== directorStartingIdeaRequestId(projectId)) return NextResponse.json({error:"The Start-page idea opens a conversation only through its one stable request."},{status:400});
    trace.bindSurface("first-reply");
    phase=performance.now();
    const opening = await readDirectorConversation(project);
    recordTimings.conversationReadMs=performance.now()-phase;
    const idea = directorStartingIdea(project, [], opening.state), ownTurn = `${recorded.id}:`;
    // Only this request's own turns may already exist (a retried offline attempt); anything else means it already started.
    if (!idea || idea.source !== "brief" || idea.text !== text || opening.messages.some(row => !row.id.startsWith(ownTurn))) {
      return response({error:"This Film’s conversation has already started or its brief changed; the Start-page idea was not sent again."},409);
    }
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:{kind:"reply",source:"artist",startingIdea:"brief"}},undefined,chatIdentity("user"));
    observe({phase:"reading-context",userMessageId:userMessage.id},true);
    const answer = await answerDirectorConversation({ project, text, focusShot:null, turns:[], fieldSummary:opening.summary, productionSummary:opening.summary,
      production:opening, recordTimings, onExecution:patch=>observe(patch), opening:true });
    const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:answer.text,action:"reply",roomPassId:answer.roomPassId,
      conversation:{kind:"reply",source:answer.source==="facts" ? "system" : "advisor",...(answer.starter ? {starter:answer.starter} : {}),...(answer.reading ? {reading:answer.reading} : {}),
        ...unchanged(userMessage.id)}},
      answer.evidence,chatIdentity("assistant"));
    observe({phase:answer.source==="failed" || answer.source==="offline" ? "failed" : "complete",assistantMessageId:assistantMessage.id,roomPassId:answer.roomPassId,
      retryable:answer.source==="offline" || answer.source==="failed" && answer.roomPassId!==null,error:answer.reading?.error ?? null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(answer.text)});
  }
  const candidateFeedback=directorMotionCandidateRevisionRequested(text);
  const bound = recorded?.record.motionDraft;
  const candidateMessage=candidateFeedback?(await readDirectorMessages(projectId,1000))
    .filter(row=>row.role==="assistant"&&row.conversation?.motionCandidate
      &&(bound?.revisionOf?row.id===bound.revisionOf.messageId:!!body?.shotId&&row.shotId===body.shotId)).at(-1):null;
  const focusedCandidateFeedback=candidateFeedback&&(!!candidateMessage||!!bound?.revisionOf);
  const editBinding = parseDirectorEditSequenceBinding(body?.editSequenceReview);
  const editConfirmation = !body?.command ? typedDirectorEditSequenceCommand(text,editBinding) : null;
  /* Typed words naming an earlier card never confirm; they show the bound card again and ask (E4 review MEDIUM). */
  const editNamed = !body?.command && !editConfirmation && !!editBinding && directorEditSequenceNamesEarlier(text);
  const existingProductionRequest = directorMotionDraftRequested(text) || directorMotionTestProposalRequested(text)
    || directorLiteralMotionPreviewRequested(text) || directorMotionSaveRequested(text)
    || directorProductionStillRenderRequested(text) || directorProductionClipAuthorizationRequested(text)
    || directorQualityReviewRequested(text);
  /* P2: in the Editor's context (inside the Editor, or with an edit card the latest card shown, and no other card bound), a
     performing verb on an edit, a proposal or the sequence ("Approve the changes") is the Editor's operational request,
     though it names none of the Editor's edit words. */
  const otherCardBound = (["motionCandidate","motionTest","clipReview","stillDirection","stillRender","cutReview","boardProduction","boardPictureEdit","characterReference","replyToMessageId"] as const)
    .some(key => (body as unknown as Record<string,unknown> | null)?.[key] !== undefined);
  const editorOperationalWords = !body?.command && !existingProductionRequest && !otherCardBound && (body?.editorContext !== undefined || !!editBinding)
    && !!currentEditSequence(project.editor) && directorEditorOperationalWords(text);
  /* V1 closeout (C3, Builder INTENT): WHAT THE MESSAGE ASKS FOR decides whether the Editor's words enter its proposal path
     (`message-intent.ts`). A question, a correction of the Director's guidance, a request in a mood (negated, deferred,
     hedged, conditional, attributed) or a change another owner makes takes the path any other message takes; an edit and a
     change elsewhere together starts neither and says which goes where. The Editor's own checks are unchanged. */
  /* An edit asked outright ("Turn the horn down.") enters though the Editor's routing words did not match (`explicit`). */
  const editorOpen = !body?.command && !existingProductionRequest && !!currentEditSequence(project.editor), editorWords = editorOpen && directorEditSequenceRequested(text, !!editBinding);
  /* The cut's own tracks are read as its words only when the turn is typed in the Editor (round 5, I7). */
  const editorEntry = editorOpen ? directorEditorEntry(text,{film:filmPlanningApplies(project),projectName:project.name,records:directorRouteRecords(project)},
    body?.editorContext !== undefined ? currentEditSequence(project.editor) : null) : null;
  /* The outright entry never takes a closed command's words (the cut's own commands are tried first) nor a turn bound to another card. */
  const editorEnters = !!editorEntry && (editorWords ? editorEntry.decision !== "decline"
    : editorEntry.decision === "enter" && editorEntry.explicit && !otherCardBound && !directorCutCommandRequested(text));
  if (editorEntry) trace.note({node:"intent",kind:"intent.editor",status:editorEntry.decision === "mixed" ? "ambiguous" : editorEnters ? "ok" : "skipped",owner:"lib/director/message-intent.ts",
    label:editorEnters ? `The Editor's proposal path takes this turn (${editorEntry.intent.kind}).` : editorEntry.decision === "mixed" ? "An edit and a change elsewhere together: neither starts; the reply says which goes where."
      : `The Editor is open, and this turn (${editorEntry.intent.kind}) does not enter its proposal path.`,
    rule:editorEntry.why,data:{decision:editorEntry.decision,explicit:editorEntry.explicit,intent:editorEntry.intent.kind,editorWords,enters:editorEnters,typedInEditor:body?.editorContext !== undefined}});
  /* The Editor's path, as one call: the entry below, and (r14) a reading that named an Editor edit, whose ORIGINAL words go
     to the same proposal owner (`semanticExtra` is that reading's record on the reply). */
  const editorTurn = async (semanticExtra: Record<string, unknown> = {}, pendingWords = "") => {
    const identity = editConfirmation || editNamed || body?.command?.kind === "apply-edit-sequence-review" ? turnIdentity : chatIdentity;
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,identity("user"));
    observe({phase:"reading-context",userMessageId:userMessage.id,assistantMessageId:identity("assistant")?.id ?? null},true);
    try {
      if (!recorded || !body?.requestId) throw new PlanningError("An edit conversation needs a stable requestId to preserve its exact proposal and confirmation.",400);
      if (body?.editSequenceReview !== undefined && !editBinding) throw new PlanningError("Review the exact displayed edit proposal before confirming it.",400);
      if (editNamed && editBinding) {
        const shown = await rePresentDirectorEditSequenceReview({projectId,binding:editBinding});
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:shown.text,action:"reply",
          conversation:{kind:"reply",source:"system",editSequenceReview:shown.rePresented,...unchanged(userMessage.id)}},
          ["Typed words named an earlier edit proposal; the bound proposal was shown again with its exact hash; no edit applied."],identity("assistant"));
        observe({phase:"complete",assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(shown.text)});
      }
      /* An edit and a change another owner makes, in one message (V1 closeout, C3): neither starts; the server says which goes where. */
      if (editorEntry?.decision === "mixed" && !body.command && !editConfirmation && !editorOperationalWords) {
        const reply = directorEditorMixedReply(editorEntry.intent);
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:reply,action:"reply",
          conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},
          [`Message intent: ${editorEntry.why}; no edit proposal, no other owner and no model ran; nothing was started.`],identity("assistant"));
        observe({phase:"complete",assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(reply)});
      }
      const command = body.command ? parseDirectorEditSequenceCommand(body.command) : editConfirmation;
      if (command) {
        const result = await executeDirectorEditSequenceReview({projectId,requestId:body.requestId,userMessageId:userMessage.id,command});
        /* E4 (1): a bare "yes" after a later reply re-presents the older card (its exact review and hash) and asks; no write. */
        if ("rePresented" in result) {
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:result.text,action:"reply",
            conversation:{kind:"reply",source:"system",editSequenceReview:result.rePresented,...unchanged(userMessage.id)}},
            ["A bare affirmation followed a later reply; the earlier unapplied edit proposal was shown again with its exact hash; no edit applied."],identity("assistant"));
          observe({phase:"complete",assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text)});
        }
        /* The Editor as it now stands, read once after the apply: this path had no reread of its own (S1). Only the entry the
           apply names and the cursor are read from it. */
        let editorRead: { read: boolean; value: ProjectEditor | null };
        try { const after = await getProjectReadOnly(projectId); editorRead = { read: !!after, value: after?.editor ?? null }; }
        catch { editorRead = { read: false, value: null }; }
        const outcome = outcomeOf(() => directorEditApplyOutcome({projectId,applied:result.editSequenceApplied,
          evidence:directorOperationEvidence({projectId,editor:{...editorRead,entryId:result.editSequenceApplied.entryId ?? null}})}));
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:result.text,action:"reply",
          conversation:{kind:"reply",source:"system",editSequenceApplied:result.editSequenceApplied,...outcome}},
          ["Exact displayed edit proposal through the same sequence CAS, immutable history and atomic command owner as the Editor."],identity("assistant"));
        observe({phase:"complete",assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result});
      }
      /*
       * AN OPERATIONAL REQUEST ON THE EDITOR'S PATH (P2, the S1 boundary): "Apply the trim to shot 3", "Approve this edit".
       * No card press and no typed confirmation right after its card admitted it, so it performed nothing, and the reply's
       * operational part is the server's, from the Editor's records (`directorEditOperationalReply`): the model never
       * writes it. Nothing else asked: that paragraph alone, no model. An edit asked beside it: the paragraph leads, and
       * the proposal model is given only those other words, through every existing check and the artist's review.
       */
      const editOperational = directorEditOperationalRequest(text,{film:filmPlanningApplies(project),projectName:project.name,records:directorRouteRecords(project)});
      const editLead = editOperational ? await directorEditOperationalReply({projectId,request:editOperational,binding:editBinding}) : null;
      if (editOperational && editLead && !editOperational.rest) {
        const reply = `${editLead.text}\n\n${DIRECTOR_OPERATIONAL_NO_MODEL}`;
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:reply,action:"reply",
          conversation:{kind:"reply",source:"system",reading:{mode:"records",answeredFrom:"fixed",sources:[...editLead.sources],timings:recordTimings,modelInvoked:false,status:"completed",validation:[],
            ...(editLead.stateSourceSha ? {stateSourceSha:editLead.stateSourceSha} : {}),
            provenance:directorAnswerProvenance({path:"fixed",why:`an operational request (${editOperational.verbs.join(", ")}) on the Editor's path that no card press or confirmation admitted: built by the server from the Editor's records; a model is never the author of an operational reply`,
              model:null,stateSourceSha:editLead.stateSourceSha,records:editLead.sources.map(row=>({kind:row.kind,id:row.id})),timings:recordTimings,delivered:true})},
            operationalLead:{version:1 as const,text:reply},...unchanged(userMessage.id)}},
          [DIRECTOR_OPERATIONAL_EVIDENCE,`Editor operational request (${editOperational.verbs.join(", ")}); proposal card ${editLead.card ? `${editLead.card.sourceSha256} ${editLead.card.standing}` : "none open"}; no model; no edit applied.`],identity("assistant"));
        observe({phase:"complete",assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(reply)});
      }
      /* V1 closeout (claims): the editor model's clarification is checked at this delivery seam (`directorCheckedEditorReply`). */
      const result = await directorCheckedEditorReply(await proposeDirectorEditSequence({projectId,requestId:body.requestId,userMessageId:userMessage.id,
        messageId:identity("assistant")!.id,text:editOperational?.rest ?? text,editorContext:body.editorContext,onExecution:observe}), () => readDirectorRecordedClaims(project));
      const shownText = `${editLead ? `${editLead.text}\n\n${result.text}` : result.text}${pendingWords ? `\n\n${pendingWords}` : ""}`;
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:shownText,action:"reply",roomPassId:result.roomPassId,
        conversation:{kind:"reply",source:"advisor",reading:result.reading,...(result.editSequenceReview ? {editSequenceReview:result.editSequenceReview} : {}),...semanticExtra,
          ...directorLeadWithCheck(editLead ? {version:1 as const,text:editLead.text} : null, result.checkedLead),...unchanged(userMessage.id)}},
        /* What ran and what it did, from the turn's own result (C2E): no model, the 35B or the 4B; commands or only a reply. */
        [...(editLead ? [DIRECTOR_OPERATIONAL_EVIDENCE] : []),directorEditSequenceEvidence(result)],identity("assistant"));
      observe({phase:"complete",assistantMessageId:assistantMessage.id,roomPassId:result.roomPassId,retryable:false,error:null},true);
      return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(shownText)});
    } catch (error) {
      const detail = refusalText(error,"The edit conversation could not finish.","The Director's edit conversation failed");
      observe({phase:"failed",error:detail,retryable:!editConfirmation},true);
      if (recoveringEditSequence) return NextResponse.json(await withCurrentState({error:detail,pending:true,replayed:true,requestId:body?.requestId}),{status:409});
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:detail,action:"reply",conversation:{kind:"reply",source:"system"}},
        ["Edit proposal or confirmation refused; original Shots, sequence history and saved master preserved."],identity("assistant"));
      return response({error:detail,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(detail)},error instanceof PlanningError ? error.status : 409);
    }
  };
  if (body?.command?.kind === "apply-edit-sequence-review" || editConfirmation || editNamed || editorOperationalWords || editorEnters) return editorTurn();
  /*
   * THE TURN'S QUESTION ROUTE (unit A, `question-route.ts`), read once from the typed words before the read paths below.
   * It can only take a question away from the Editor-cut read or the rundown, and a question it takes is answered at
   * once by the conversation answer (a records answer for the aspect asked, or the model), exactly where deploy 204
   * answered it: no closed parser, and no fixed reply after the rundown, sees a message it did not see before. Nothing the
   * route returns starts, accepts or parses an operation. An abstention keeps deploy 204's path. Only Films are routed,
   * and a command object never is. The route resolves the words against this film's own record names, read from the
   * project already in hand (repair R): no store read before it.
   */
  /*
   * r10 EXPERIMENT: THE MODEL READS THE REQUEST FIRST (owner directive 2026-11-29; on only with ZB_DIRECTOR_SEMANTIC=on, never in
   * a serving build until an integration decision). On deploy 228 every gate before the model was lexical, and "Oh, reanimate
   * shot 11 because it was bad." reached only an advisory reply. Here the local 35B reads the words, the recent conversation
   * and the Film's Shot table and proposes ONE bounded operation (`semantic-shot-intent.ts`); the application validates it
   * against the records and asks the EXISTING owner: the take records (inspect, compare), the motion specialist (revise), or
   * the motion-test proposal (another take), whose render still needs the artist's explicit card-bound authorization through
   * its own owner. A typed command, a bound card, a retry, the Editor, an existing draft binding and the exact typed owner
   * commands keep their place before it. A reading that is not a Shot operation, or no reading at all, falls through to the
   * existing path unchanged.
   */
  /* Review (r10): only a request this attempt newly claimed (a reconnect is its original owner's), with no bound card of any kind
     and no typed production phrase, reaches it. */
  /* Review r11 (finding 4): an exact typed owner command keeps its owner; the 35B never reads it first. The closed parsers below
     only read the words and the records. One that recognises its own form and refuses (throws) is that owner's to answer. The
     Film-plan correction ("Fix …") and its unresolved-target refusal are ordinary requests the reading is meant for. Only where
     the closed parser block below runs at all (a visual piece without a song). */
  /* r14: the snapshot the owner check read, kept for the Studio adapters (their availability and targets). */
  const ownerRead: { snapshot: DirectorConversationSnapshot | null } = { snapshot: null };
  const typedOwnerCommand = async (): Promise<boolean> => {
    if (!(project.kind === "visual" && !project.song)) return false;
    let snap: DirectorConversationSnapshot;
    try { snap = await readDirectorConversation(project); ownerRead.snapshot = snap; } catch { return false; }
    try {
      const owned = typedDirectorCutCommand(text,null) ?? typedDirectorStillDirectionCommand(text,null) ?? typedDirectorBoardProductionCommand(text,null,null)
        ?? typedDirectorFilmIntakeCommand(text,project)
        ?? typedDirectorMultishotCommand(text,project,body?.shotId ?? directorEditorSelectedShotId(currentEditSequence(project.editor),body?.editorContext))
        ?? (snap.state.characterReferences ? typedDirectorCharacterReferenceCommand(text,snap.state.characterReferences,body?.characterReference) : null)
        ?? typedDirectorMotionCommand(text,snap,body?.shotId,body?.motionCandidate,body?.replyToMessageId)
        ?? typedDirectorProductionCommand(text,snap,body?.shotId,body?.motionTest,body?.clipReview,false)
        ?? (snap.state.assets ? typedDirectorAssetCommand(text,snap.state.assets) : null)
        ?? (snap.state.story ? typedDirectorStoryCommand(text,snap.state.story,body?.replyToMessageId,{project,messages:snap.messages,state:snap.state}) : null);
      if (owned) return true;
    } catch { return true; }
    try {
      const planning = typedDirectorPlanningCommand(text,snap,body?.replyToMessageId,{project,shotId:body?.shotId ?? null});
      /* A correction replied to the waiting question keeps its owner (review r14, finding 4); an unbound one is read. */
      return !!planning && (planning.kind !== "request-correction" || !!body?.replyToMessageId && body.replyToMessageId === snap.question?.binding.messageId);
    } catch { return false; }
  };
  /* The Shot a conversation turn is about, established by the reading against the records (r12): the answer is grounded in it. */
  let semanticFocusShotId: string | null = null;
  /* A retry (review r11, finding 2) is read again by the 35B: it never falls to the 4B or to word-matched advice. Its turns use
     the attempt-scoped identities, so the earlier "unavailable" reply is not replayed as the answer. */
  /*
   * r14: the reviews the conversation UI attaches to every typed turn while one is displayed (a cut, a Board, a still
   * preview) are CONTEXT, not a press: a typed owner phrase still claims its words first (`typedOwnerCommand`), and only
   * words no owner claims are read. A reply bound to a question or draft counts the same way only when it names the
   * question or story draft actually waiting. Motion, take, clip, reference, render and edit bindings keep their place.
   */
  /*
   * MEDIA ON SCREEN IS CONTEXT TOO (owner's production turns, 2026-12-01). The chat attaches `clipReview` to every typed
   * turn while the selected Shot shows a receipt-bound clip, and `stillRender` while a still grant covers it: they say what
   * is on screen, not what was pressed. Treated as a press, they kept every turn about an animated Shot from being read
   * ("Shot 11's opening still is bad … regenerate it" fell to a general model reply offering a negative prompt and a
   * render it could not queue). Their typed owners keep their words first: a clip verdict, an attribution correction and a
   * still render request are claimed by `typedOwnerCommand` and the guards below, before any reading.
   */
  const contextOnly = new Set(["cutReview", "boardProduction", "boardPictureEdit", "stillDirection", "replyToMessageId", "clipReview", "stillRender"]);
  const semanticBlockingCard = (["motionCandidate","motionTest","clipReview","stillDirection","stillRender","cutReview","boardProduction","boardPictureEdit","characterReference","replyToMessageId"] as const)
    .some(key => (body as unknown as Record<string,unknown> | null)?.[key] !== undefined && !contextOnly.has(key));
  const semanticFilm = project.kind === "visual" && !project.song;
  /*
   * WHAT A SEMANTIC READING'S TURN WRITES ITSELF (r10–r14; shared with the r15 planning-phase branch below): its record of the
   * reading, a server-written reply carrying it, and a proposal card naming one exact command by its sha. Nothing here runs
   * an owner: a card runs only on the artist's verified press.
   */
  const semanticWriter = (semantic: DirectorSemanticTurn) => {
    const decision = semantic.decision;
    /* Director Brain (2026-11-30): the earlier messages the records verified as carried into this turn's card, and those
       that did not fit; set by the branch that computed them, before its reply is written. Record only: nothing reads it to decide. */
    let carried: { readonly kept: readonly string[]; readonly dropped: readonly string[] } | null = null;
    const recordCarried = (wanted: { readonly kept: readonly string[]; readonly dropped: readonly string[] }) => {
      carried = wanted.kept.length || wanted.dropped.length ? wanted : null;
      /* Counts only (the words stay on the reply's semantic record, behind the chat's disclosure). */
      directorTraceNote(() => ({ node: "intent", kind: "semantic.carried", status: wanted.dropped.length ? "changed" : "ok", owner: "lib/director/semantic-studio.ts",
        label: `${wanted.kept.length} earlier request${wanted.kept.length === 1 ? "" : "s"} verified and carried${wanted.dropped.length ? `; ${wanted.dropped.length} did not fit the Planner's limit and ${wanted.dropped.length === 1 ? "is" : "are"} named on the card` : ""}.`,
        data: { kept: wanted.kept.length, dropped: wanted.dropped.length, quoted: semantic.reading?.stillWanted?.length ?? 0 } }));
    };
    const semanticRecord = (owner: string | null, seed: DirectorMotionSeedChoice | null = null, userMessageId: string | null = null) => ({ version: 5 as const, interpretedBy: semantic.interpretedBy, operation: semantic.reading?.operation ?? null,
      /* Director Brain: what the reading pointed at (its target words and candidate Shots), the earlier requests it quoted as
         still wanted, the decision's own recorded checks, and what the records verified as carried. Record only. */
      targetWords: semantic.reading?.targetWords ?? null, candidates: semantic.reading?.candidates ?? [], stillWanted: semantic.reading?.stillWanted ?? [],
      checks: decision ? [...decision.checks] : [], ...(carried ? { carried } : {}),
      studioKind: semantic.reading?.studioKind ?? null,
      shot: semantic.reading?.shot ?? null, changes: semantic.reading?.changes ?? [], keep: semantic.reading?.keep ?? [], mode: semantic.reading?.mode ?? null,
      camera: semantic.reading?.camera ?? null, pace: semantic.reading?.pace ?? null, agreesToPending: semantic.reading?.agreesToPending ?? null,
      /* r15 review (finding 8): what THIS message itself asked, as the reading quoted it (only quotes that occur in it). */
      requests: directorSemanticRequests(semantic.reading, text),
      /* r16: the message's acts as the reading gave them (the gate's input), and the deciding kind it withheld, if any. */
      intent: semantic.reading?.intent ?? [], withheld: decision?.kind === "studio" ? decision.withheld ?? null : null,
      /* The Shot the record is about, by id (review r12, M4): a confirmation or a noted keep never follows a renumbered Shot. */
      shotId: decision?.kind === "noted" || decision?.kind === "confirm" ? decision.shot?.id ?? null
        : decision?.kind === "owner" ? decision.shot.id : semantic.reading?.shot != null ? project.shots.find(row => row.index === semantic.reading!.shot)?.id ?? null : null,
      established: decision?.kind === "owner" ? decision.established : null, seed, waited: semantic.waited, decision: decision?.kind ?? null, owner,
      /* r15 recheck: a still revision's mark (a later "make it bluer too" resolves to its Shot), and on the Studio's own Shot
         question the asking message and its verified exact words (a yes re-verifies them against that message). */
      revision: decision?.kind === "studio" ? decision.revision ?? null : null,
      ...(decision?.kind === "clarify" && decision.reason === DIRECTOR_SEMANTIC_DESCRIPTION_REASON && userMessageId ? { question: { userMessageId, exactWords: semantic.exactWords ?? null } } : {}),
      reason: decision && "reason" in decision ? decision.reason : decision ? decision.checks[0] ?? null : semantic.unavailable, model: semantic.model, roomPassId: semantic.roomPassId, ms: Math.round(semantic.ms) });
    /* r15: what the message also asked that this turn does not do (the reading's `requests` after the first), said as pending. */
    const pending = semantic.reading ? directorSemanticPendingWords(semantic.reading, text) : "";
    const serverReply = async (selected: { id: string; label: string } | null, said: string, owner: string, retryable = false, cards: Record<string, unknown> = {}) => {
      /* r16 (SET16 t05): a correction card carries the whole message to the Planner, so nothing in it is left pending. */
      const carriesWhole = (cards as { semanticProposal?: { kind?: string } }).semanticProposal?.kind === "request-correction";
      const reply = retryable || owner === "unavailable" || owner === "retry" || !pending || carriesWhole ? said : `${said}\n\n${pending}`;
      const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:selected?.id ?? null,shotLabel:selected?.label ?? null,text,conversation:userConversation},undefined,chatIdentity("user"));
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:selected?.id ?? null,shotLabel:selected?.label ?? null,text:reply,action:"reply",
        conversation:{kind:"reply",source:"system",semantic:semanticRecord(owner,null,userMessage.id),...cards,...unchanged(userMessage.id)}},["r10: the 35B's reading of the request, validated against the records; this reply is server-written from them."],chatIdentity("assistant"));
      observe({phase:retryable ? "failed" : "complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable,error:retryable ? reply : null},true);
      return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(reply),semantic:semanticRecord(owner,null,userMessage.id)});
    };
    /* A card kind's proposal: the server-written card naming the exact command by its sha; nothing runs until the press. */
    const offerCard = (built: { readonly command: DirectorConversationCommand; readonly kind: string; readonly lead?: string }, studio: DirectorStudioContext) => {
      const card = directorStudioCard(built.command, studio), commandSha = directorCommandSha(built.command);
      if (!card) return serverReply(null, "I can't offer that as a card here, so nothing was prepared.", "unsupported");
      /* Noted before the reply that carries the card is written, because that reply finishes the turn's trace; a failed
         write ends the turn as failed (review r14, finding 12, as amended after the live trace showed the note lost). */
      directorTraceNote(() => ({ node: "proposal", kind: "proposal.semantic-card", status: "ok", owner: "lib/director/semantic-studio.ts",
        label: `A proposal card for ${built.kind} is written with this reply; nothing runs until the artist presses it.`, data: { kind: built.kind, commandSha12: commandSha.slice(0, 12) } }));
      return serverReply(null, `${built.lead ? `${built.lead}\n\n` : ""}I can do this for you: ${card.title}. Nothing happens until you press “${card.button}” on the card.`, "semantic card", false,
        { semanticProposal: { version: 1 as const, kind: built.kind, command: built.command, commandSha, title: card.title, lines: [...card.lines], button: card.button, roomPassId: semantic.roomPassId,
          /* A planning card is also bound to the question's status (r15: accepting Notes keeps the same artifact row, so a
             correction card offered on the draft would still rebuild to the same sha after the acceptance). */
          ...(isDirectorPlanningStudioKind(built.kind) && studio.snapshot.question ? { question: { messageId: studio.snapshot.question.binding.messageId, status: studio.snapshot.question.status } } : {}) } });
    };
    const withPending = (reply: string) => pending ? `${reply}\n\n${pending}` : reply;
    return { semanticRecord, serverReply, offerCard, withPending, pending, recordCarried };
  };
  if (process.env.ZB_DIRECTOR_SEMANTIC === "on" && recorded?.claimed && body?.requestId && !body?.command && !semanticBlockingCard && !existingProductionRequest
    && !editBinding && !bound && !focusedCandidateFeedback && !editorEnters && editorEntry?.decision !== "mixed" && (project.shots.length > 0 || semanticFilm)
    /* With the Editor open, a correction of the Director's guidance or a request to explain it keeps its own answer (review r14, finding 4). */
    && !(editorEntry && (editorEntry.intent.kind === "guidance-correction" || editorEntry.intent.kind === "explain"))
    && !directorProductionClipAuthorizationRequested(text) && !directorMotionSaveRequested(text) && !directorLiteralMotionPreviewRequested(text) && !directorCutCommandRequested(text) && !directorClipReviewRequested(text)
    && !(await typedOwnerCommand())
    /*
     * A FILM WITHOUT SHOTS IS READ ONLY WHILE IT IS BEING SET UP (live-233, rolled back): no adopted story and no planning
     * record yet. Once a story is adopted or planning has begun, its turns keep the paths rounds S1–P3 established
     * (records and recall answers, Film Notes corrections, the operational server reply with no model, creative answers);
     * reading them semantically broke 24 of the live check's required cells, and a story request wrote a draft.
     */
    && (project.shots.length > 0 || !project.directorStoryAdoption && !!ownerRead.snapshot && ownerRead.snapshot.state.artifacts.length === 0)
    /* A reply bound to something other than the question or story draft waiting now keeps its place (r11). */
    && (body?.replyToMessageId === undefined || !!ownerRead.snapshot && (body.replyToMessageId === ownerRead.snapshot.question?.binding.messageId
      || body.replyToMessageId === ownerRead.snapshot.state.story?.proposal?.binding.messageId))) {
    const history = await readDirectorMessages(projectId, 1000);
    /* r14: THE STUDIO'S CAPABILITIES IN THIS STATE, from the records (each adapter's `available`), told to the reading. */
    const studio: DirectorStudioContext | null = ownerRead.snapshot ? { project, snapshot: ownerRead.snapshot, history, text,
      selectedShot: typeof body?.shotId === "string" ? project.shots.find(shot => shot.id === body.shotId) ?? null : null } : null;
    const capabilities = studio ? directorStudioCapabilities(studio) : [];
    const semantic = await directorSemanticShotTurn({ project, text, history, focusedShotId: typeof body?.shotId === "string" ? body.shotId : null, capabilities,
      onWaiting: () => observe({phase:"waiting-capacity"},true), signal: request.signal });
    const decision = semantic.decision;
    const { semanticRecord, serverReply, offerCard, withPending, pending, recordCarried } = semanticWriter(semantic);
    /* THE INTERPRETER IS UNAVAILABLE (r11, owner decision): said plainly, the artist's message kept, nothing answered without a
       reading. The 4B is not a fallback until it is measured; the old word-matched advice never stands in for a reading. */
    /* An empty Film keeps its first conversation (with its own model fallback) when no reading could be made (review r14,
       finding 3): before r14 such a turn never reached the reader. */
    if (semantic.interpretedBy === "unavailable" && project.shots.length === 0) {
      directorTraceNote(() => ({ node: "intent", kind: "semantic.unavailable", status: "skipped", owner: "app/api/projects/[projectId]/director/route.ts",
        label: "No reading could be made; this Film has no Shots yet, so its first conversation answers the turn.", data: { shots: 0 } }));
    } else if (semantic.interpretedBy === "unavailable") {
      return serverReply(null, `I can't read your message properly right now: ${semantic.unavailable}. Your message is saved here; send it again${semantic.waited ? "" : " in a minute or two"} and I'll answer it. Nothing was changed, prepared or rendered.`, "unavailable", true);
    }
    if (decision?.kind === "clarify") return serverReply(null, decision.question, "clarify");
    /* r14 (SET14 f13): a decision only the filmmaker records is never prepared or offered; where they record it is said. */
    if (decision?.kind === "human-only") return serverReply(null, DIRECTOR_SEMANTIC_HUMAN_ONLY, "human-only");
    /* r12: A PRESERVATION REQUIREMENT IS NOTED, NEVER DRAFTED ("Keep the opening image."). It stands on this conversation's
       record for its Shot and is handed to the next motion revision of that Shot (`directorSemanticHeldKeeps`). */
    if (decision?.kind === "noted") {
      const kept = decision.keep.length ? decision.keep.join("; ") : null;
      if (!decision.shot) return serverReply(null, `Noted${kept ? `: ${kept}` : ""}. Which Shot is it for? Nothing was changed, drafted or rendered.`, "noted");
      return serverReply(decision.shot, `Noted for Shot ${decision.shot.index} (“${decision.shot.label}”)${kept ? `, to stay as it is: ${kept}` : ""}. Nothing was changed, drafted or rendered. I'll hand it to the next motion revision you ask for on that Shot; a new take keeps the opening image and the saved instruction as they are.`, "noted");
    }
    /* r12: A GO-AHEAD IS MATCHED AGAINST WHAT THE STUDIO LAST OFFERED, from its records: a take proposal nobody has authorized
       and whose inputs still hold is re-presented bound to its ORIGINAL message (one authorization identity); a draft waiting
       for Save is re-presented. A typed yes never authorizes or saves anything itself. */
    const owner = decision?.kind === "owner" ? decision : null;
    const ask = { changes: semantic.reading?.changes ?? [], keep: semantic.reading?.keep ?? [], camera: semantic.reading?.camera ?? "unspecified", pace: semantic.reading?.pace ?? "unspecified" };
    const confirmWaiting = async (asked: { readonly shot: typeof project.shots[number] | null; readonly shotNamed: boolean; readonly only?: "take" | "draft"; readonly studioKind?: string }) => {
      /* r13: WHAT IS WAITING, from the records: the latest take proposal per Shot that no grant covers, and the latest unsaved
         draft per Shot whose source still holds. The Studio's latest reply, if it is one of them, is the referent; otherwise
         one waiting offer is; several are asked about. Agreement never creates a seed, a proposal or a draft. */
      const takes = directorPendingTakeProposals(history, projectId);
      /* Only what the recent conversation offered (review r13, M4): an old card elsewhere in the history is not "it". */
      const recentIds = new Set(history.slice(-12).map(row => row.id));
      const drafts = new Map<string, { messageId: string; draft: NonNullable<NonNullable<typeof history[number]["conversation"]>["motionCandidate"]> }>();
      for (const row of history) if (row.role === "assistant" && row.shotId && !row.conversation?.historical && row.conversation?.motionCandidate) drafts.set(row.shotId, { messageId: row.id, draft: row.conversation.motionCandidate });
      const candidates = [
        ...[...takes].map(([shotId, row]) => ({ kind: "take" as const, shotId, messageId: row.messageId })),
        ...[...drafts].filter(([shotId, row]) => { const shot = project.shots.find(item => item.id === shotId); return !!shot && shot.promptAuthorship?.candidateId !== row.draft.id && row.draft.shotRevision === shot.updatedAt; })
          .map(([shotId, row]) => ({ kind: "draft" as const, shotId, messageId: row.messageId })),
      ].filter(offer => !asked.studioKind && recentIds.has(offer.messageId) && project.shots.some(item => item.id === offer.shotId) && (!asked.only || offer.kind === asked.only));
      /* A take counts as waiting only while a fresh read of its source reproduces its sha (review r13, M3, M6). */
      const offers: typeof candidates = [];
      for (const offer of candidates) {
        if (offer.kind === "draft") { offers.push(offer); continue; }
        const stored = history.find(row => row.id === offer.messageId)?.conversation?.motionTestProposal;
        try { if (stored && (await readDirectorMotionTestProposal(project, offer.shotId, directorMotionSeedChoiceOf(stored))).proposalSha === stored.proposalSha) offers.push(offer); } catch { /* stale */ }
      }
      const latestReplyId = [...history].reverse().find(row => row.role === "assistant" && row.conversation?.semantic?.interpretedBy !== "unavailable")?.id;
      const named = (offer: { kind: "take" | "draft"; shotId: string }) => { const shot = project.shots.find(item => item.id === offer.shotId);
        return `${offer.kind === "take" ? "the take proposal" : "the revised motion instruction"} for Shot ${shot?.index ?? "?"} (“${shot?.label ?? ""}”)`; };
      /* The card just shown wins unless the artist's words named another Shot (review r13, M5). */
      const forShot = asked.shot && asked.shotNamed ? offers.filter(offer => offer.shotId === asked.shot!.id) : offers;
      /* r14: THE STUDIO'S OWN CARDS WAITING, from the records: the latest semantic proposal card per kind that was not pressed
         and still rebuilds to its sha, and the latest Editor edit proposal not applied. Re-presented, never executed. */
      const studioWaiting: { kind: "semantic" | "edit"; messageId: string; named: string }[] = [];
      /* r15: a go-ahead that names the kind it agrees to sees that kind's cards even when it also names a Shot ("yes, the
         trim for shot 4"); the card's own target is then compared with the one named (below). */
      if ((!(asked.shot && asked.shotNamed) || asked.studioKind) && !asked.only) {
        const cards = new Map<string, DirectorConversationMessage>();
        for (const row of history) if (row.role === "assistant" && row.conversation?.semanticProposal && (!asked.studioKind || row.conversation.semanticProposal.kind === asked.studioKind)) cards.set(row.conversation.semanticProposal.kind, row);
        for (const row of cards.values()) {
          const card = row.conversation!.semanticProposal!;
          if (!recentIds.has(row.id) || !studio || history.some(item => item.role === "user" && item.conversation?.semanticPress?.proposalMessageId === row.id)) continue;
          const fresh = directorStudioRebuild(card.command as DirectorConversationCommand, studio);
          if ("commandSha" in fresh && fresh.commandSha === card.commandSha) studioWaiting.push({ kind: "semantic", messageId: row.id, named: `the “${card.title}” card` });
        }
        const edit = [...history].reverse().find(row => row.role === "assistant" && !row.conversation?.historical && !!row.conversation?.editSequenceReview);
        const review = edit?.conversation?.editSequenceReview;
        if (edit && review && recentIds.has(edit.id) && !history.some(row => row.conversation?.editSequenceApplied?.messageId === review.messageId && row.conversation.editSequenceApplied.sourceSha256 === review.sourceSha256))
          studioWaiting.push({ kind: "edit", messageId: edit.id, named: "the edit proposal" });
      }
      let chosen = forShot.find(offer => offer.messageId === latestReplyId) ?? null;
      let studioChosen = studioWaiting.find(row => row.messageId === latestReplyId) ?? null;
      if (!chosen && !studioChosen) {
        if (forShot.length + studioWaiting.length > 1) {
          return serverReply(null, `Do you mean ${[...forShot.map(named), ...studioWaiting.map(row => row.named)].join(" or ")}? A typed yes does not start or save anything; I'll show the one you mean.`, "clarify");
        }
        chosen = forShot[0] ?? null; studioChosen = chosen ? null : studioWaiting[0] ?? null;
      }
      if (studioChosen) {
        const row = history.find(item => item.id === studioChosen!.messageId)!;
        if (studioChosen.kind === "edit") {
          const review = row.conversation!.editSequenceReview!;
          try {
            const shown = await rePresentDirectorEditSequenceReview({ projectId, binding: { messageId: review.messageId, sourceSha256: review.sourceSha256 } });
            return serverReply(null, shown.text, "edit proposal (re-presented)", false, { editSequenceReview: shown.rePresented });
          } catch (error) { return serverReply(null, refusalText(error, "The edit proposal no longer matches the cut, so nothing is waiting for a go-ahead.", "Re-presenting an edit proposal failed"), "confirm"); }
        }
        const card = row.conversation!.semanticProposal!;
        /* r15: A NAMED TARGET MUST BE THE CARD'S. A go-ahead naming another Shot, panel, place or pitch than the waiting card's
           is one question, never that card. */
        const mismatch = studio ? directorStudioTargetMismatch(card.command as DirectorConversationCommand, namedTarget, studio) : null;
        if (mismatch) return serverReply(null, mismatch, "clarify");
        directorTraceNote(() => ({ node: "proposal", kind: "proposal.semantic-card", status: "ok", owner: "app/api/projects/[projectId]/director/route.ts",
          label: `A go-ahead re-presented the waiting card for ${card.kind}; nothing runs until the artist presses it.`, data: { kind: card.kind, commandSha12: card.commandSha.slice(0, 12), rePresented: true } }));
        return serverReply(null, `Here is the card again: ${card.title}. A typed yes does not do it: press “${card.button}” when you want it (this card replaces the earlier one).`,
          "semantic card (re-presented)", false, { semanticProposal: card });
      }
      if (!chosen) {
        const which = asked.shot && asked.shotNamed ? asked.shot : null;
        /* r15: a story-stage go-ahead (a Film with no Shots yet) with no draft to use says so and offers to write one (no
           card, no writer). */
        const storyAnswer = !which && !asked.only && studio && project.shots.length === 0 ? directorStoryAgreementAnswer(studio) : null;
        if (storyAnswer) return serverReply(null, storyAnswer, "confirm");
        return serverReply(which, `Nothing${which ? ` for Shot ${which.index}` : " in this conversation"} is waiting for your go-ahead, and a yes typed here never starts a render. What would you like: see a Shot's motion and takes, a revised motion instruction, or another take that you then authorize on its card?`, "confirm");
      }
      const offeredShot = project.shots.find(item => item.id === chosen.shotId)!;
      const offeredRow = history.find(row => row.id === chosen.messageId)!;
      if (chosen.kind === "take") {
        const stored = offeredRow.conversation!.motionTestProposal!;
        let current: Awaited<ReturnType<typeof readDirectorMotionTestProposal>> | null = null;
        try { current = await readDirectorMotionTestProposal(project, offeredShot.id, directorMotionSeedChoiceOf(stored)); } catch { current = null; }
        if (current?.proposalSha !== stored.proposalSha) {
          return serverReply(offeredShot, `The take I proposed for Shot ${offeredShot.index} (“${offeredShot.label}”) no longer matches the Shot's current inputs, so nothing is waiting for a go-ahead. Ask me for another take and I'll prepare a fresh proposal.`, "confirm");
        }
        return serverReply(offeredShot, `Here is the take I proposed for Shot ${offeredShot.index} (“${offeredShot.label}”)${stored.seedChoice ? `, seed ${stored.seedChoice.seed}` : ""}. A typed yes does not start a render: press Authorize on this card when you want it run (it replaces the earlier card).`,
          "motion-test proposal (re-presented)", false, { motionTestProposal: stored, motionTestProposalOf: offeredRow.conversation?.motionTestProposalOf ?? offeredRow.id });
      }
      return serverReply(offeredShot, `The revised motion instruction for Shot ${offeredShot.index} (“${offeredShot.label}”) is waiting: press Save on its card to make it the Shot's instruction. A typed yes does not save it.`,
        "motion draft (re-presented)", false, { motionCandidate: offeredRow.conversation!.motionCandidate });
    };
    /*
     * r14 (live matrix A3: "Yes, let's go with that story." re-presented a waiting length card): a go-ahead whose words say
     * WHAT it agrees to (the reading's `studioKind`) is matched to a waiting card of that kind only; with none waiting, that
     * operation is prepared as its own card (still nothing runs before the press). A bare go-ahead resolves as before.
     */
    const namedKind = decision?.kind === "confirm" ? semantic.reading?.studioKind ?? null : null;
    /* r15: the Shot, panel, place or pitch this go-ahead's own words name, for the card it resolves to. */
    const namedTarget = directorStudioNamedTarget(semantic.reading?.args ?? DIRECTOR_STUDIO_NO_ARGS, text, semantic.reading?.shot ?? null);
    let studioDecision: (DirectorSemanticDecision & { kind: "studio" }) | null = decision?.kind === "studio" ? decision : null;
    if (decision?.kind === "confirm") {
      const reshown = new Set<string>(["save-motion-candidate", "authorize-production-clip", "apply-edit-sequence-review"]);
      if (!namedKind || reshown.has(namedKind) || !studio) return confirmWaiting(decision);
      const recent = new Set(history.slice(-12).map(row => row.id));
      const waiting = [...history].reverse().find(row => row.role === "assistant" && row.conversation?.semanticProposal?.kind === namedKind);
      const card = waiting?.conversation?.semanticProposal;
      const stillWaiting = !!waiting && !!card && recent.has(waiting.id) && !history.some(row => row.role === "user" && row.conversation?.semanticPress?.proposalMessageId === waiting.id)
        && (() => { const fresh = directorStudioRebuild(card.command as DirectorConversationCommand, studio); return "commandSha" in fresh && fresh.commandSha === card.commandSha; })();
      if (stillWaiting) return confirmWaiting({ ...decision, studioKind: namedKind });
      /* r15: AGREEMENT NEVER WRITES A STORY. With no card of that kind waiting, a go-ahead naming a story operation and no
         draft to use (none drafted, or the last attempt drafted nothing) is answered plainly and offered a draft; and a yes
         is never a new draft. The writer is not run and no card is made. */
      if (namedKind === "propose-story" || namedKind === "adopt-story" || namedKind === "revise-story") {
        /* Review r15, finding 7: the draft that IS waiting is offered on its own adopt card (a card; never adopted by a typed
           yes): to an explicit "adopt it" even after a later attempt drafted nothing, and to a yes read as a new draft. */
        const adoptCard = () => { const built = directorStudioBuild("adopt-story", DIRECTOR_STUDIO_NO_ARGS, studio); return "command" in built && built.kind === "adopt-story" ? built : null; };
        const explicitAdopt = namedKind === "adopt-story" && /\badopt(?:s|ed|ing)?\b/i.test(directorConversationEntry(text).text)
          && directorIntentGate("adopt-story", semantic.reading?.intent ?? []).outcome === "allow" ? adoptCard() : null;
        if (explicitAdopt) return offerCard(explicitAdopt, studio);
        const storyAnswer = directorStoryAgreementAnswer(studio);
        if (storyAnswer) return serverReply(null, storyAnswer, "confirm");
        if (namedKind === "propose-story") {
          const waitingAdopt = adoptCard();
          if (waitingAdopt) return offerCard({ ...waitingAdopt, lead: `A yes does not write a new story draft. Story draft ${waitingAdopt.targets.draft} is the one waiting for your decision; if it is the one you mean, here is its card. If you want a new draft instead, ask me to write it.` }, studio);
          return serverReply(null, "A yes does not write a new story draft. If you want one, ask me to write it and I'll draft it for you to read first. Nothing was changed.", "confirm");
        }
      }
      /* Review r16, finding 1: a go-ahead naming a kind with none waiting is held to the whole intent like any Studio card. */
      const gate = directorIntentGate(namedKind, semantic.reading?.intent ?? []);
      if (gate.outcome !== "allow") return serverReply(null, gate.outcome === "correct" ? directorWithheldDecisionAnswer(namedKind, semantic.reading?.intent ?? [], text)
        : `Nothing was prepared: ${gate.reason}.`, "intent withheld");
      studioDecision = { kind: "studio", studioKind: namedKind, args: semantic.reading?.args ?? DIRECTOR_STUDIO_NO_ARGS, checks: [`a go-ahead naming ${namedKind}; none waiting, so it is prepared`] };
    }
    /*
     * r14: ONE STUDIO OPERATION, read from natural words. Its adapter (`semantic-studio.ts`) resolves every target from the
     * records and validates the command through its family's own parser, or asks one question, or says plainly what the
     * Studio cannot do here. A read, preview or unadopted draft ("direct") is admitted on this request and runs through the
     * same family dispatch below as a typed command; anything that saves, creates, adopts, applies or records a decision is
     * offered as a card and runs only on the artist's press. An Editor edit goes, in the artist's ORIGINAL words, to the
     * Editor's own proposal path; a waiting motion draft, take or edit card is shown again, never executed.
     */
    /* r17 (item 4): a change to the story with no story draft that can be revised here (setup talk before any draft) is the
       conversation's, as before; the revision card is offered only where its owner can take it. */
    if (studioDecision?.storyChange && !(studio && directorStudioCapabilities(studio).some(row => row.kind === "revise-story" && !row.notNow))) studioDecision = null;
    if (studioDecision) {
      const decision = studioDecision;
      const OWNER_PATH = "lib/director/semantic-studio.ts";
      directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.selected", status: "ok", owner: OWNER_PATH,
        label: `The reading named the Studio operation ${decision.studioKind}.`, data: { kind: decision.studioKind, available: capabilities.some(row => row.kind === decision.studioKind && !row.notNow) } }));
      /* A change the reading recorded but put in no argument still counts as one asked for (SET14 f07: "make shot 1's still
         more moody" showed the instruction without saying the change needs the artist's words). Never used as words. */
      const askedChange = semantic.reading?.changes?.length ? semantic.reading.changes.join("; ") : null;
      /* r15: the adapter is told what THIS message itself asks (the reading's quotes that occur in it) and the guidance.
         r15 recheck (finding 2): only a yes to the Studio's own "Do you mean Shot N?" (`still-confirmed`: its message quotes
         no request of its own) is exempt from the see-only rule (review r15, finding 10); every other still revision keeps
         it. That yes also checks exact words against, and drafts from, the message the question asked about (`askedText`). */
      const confirmedStill = decision.revision === "still-confirmed";
      /* r17: earlier requests that did not fit in a correction are named before its card, never dropped silently. */
      const wanted = studio ? directorStillWantedReading(studio, directorEarlierQuotes(semantic.reading, text)) : { kept: [], dropped: [] };
      recordCarried(wanted);
      const built = studio ? directorStudioBuild(decision.studioKind, { ...decision.args, note: decision.args.note ?? askedChange },
        { ...studio, guidance: { changes: semantic.reading?.changes ?? [], keep: semantic.reading?.keep ?? [] },
          requests: confirmedStill ? undefined : directorSemanticRequests(semantic.reading, text),
          stillWanted: wanted.kept,
          ...(confirmedStill && semantic.answers ? { askedText: semantic.answers.text } : {}) }) : { unsupported: "The film's records could not be read just now, so nothing was prepared. Ask again in a moment." };
      /* r16: a choice or acceptance asked with a change was turned into that change (`directorIntentGate`); where nothing takes
         the change as a card, the artist hears what was withheld and why, and nothing is offered. */
      const withheld = decision.withheld ?? null;
      /* Review r16, finding 6: why the change itself could not be prepared is said too. */
      if (withheld && !("command" in built)) return serverReply(null, `${directorWithheldDecisionAnswer(withheld, semantic.reading?.intent ?? [], text)} ${"unsupported" in built ? built.unsupported : "clarify" in built ? built.clarify : ""}`.trim(), "intent withheld");
      if ("unsupported" in built) {
        directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.unsupported", status: "skipped", owner: OWNER_PATH, label: `Not available here: ${built.unsupported}`, data: { kind: decision.studioKind } }));
        return serverReply(null, built.unsupported, "unsupported");
      }
      if ("clarify" in built) {
        directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.clarify", status: "ambiguous", owner: OWNER_PATH, label: `The Studio asks: ${built.clarify}`, data: { kind: decision.studioKind } }));
        return serverReply(null, built.clarify, "clarify");
      }
      if ("represent" in built) return confirmWaiting({ shot: null, shotNamed: false, only: built.represent });
      if ("editor" in built) {
        directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.editor", status: "ok", owner: OWNER_PATH,
          label: "An Editor edit: the artist's original words go to the Editor's own proposal path, which drafts and checks the edit.", data: { kind: decision.studioKind, mode: "editor" } }));
        return editorTurn({ semantic: semanticRecord("editor proposal") }, pending);
      }
      const mode = built.asCard ? "card" as const : directorStudioMode(built.kind), commandSha = directorCommandSha(built.command);
      const targets = Object.fromEntries(Object.entries(built.targets).filter(([, value]) => typeof value === "string" || typeof value === "number" || value === null).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 120) : value]));
      directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.validated", status: "ok", owner: OWNER_PATH,
        label: `Validated against the records through its family's parser: ${built.kind} (${mode}).`, data: { kind: built.kind, mode, commandSha12: commandSha.slice(0, 12), ...targets } }));
      const droppedLead = built.kind === "request-correction" ? directorStillWantedDroppedLead(wanted.dropped) : null;
      const cardLead = [withheld ? directorWithheldDecisionLead(withheld, semantic.reading?.intent ?? [], text) : built.lead ?? null, droppedLead].filter(Boolean).join("\n\n");
      if (mode === "card") return offerCard(cardLead ? { ...built, lead: cardLead } : built, studio!);
      /* A retry's turn never reaches the family dispatch (it runs only on a first attempt), so nothing is admitted for it
         (review r14, finding 5): said plainly, with what was read. */
      if (body.retry) return serverReply(null, `I've read it now: ${directorStudioCapabilities(studio!).find(row => row.kind === built.kind)?.says ?? built.kind} Send it once more and I'll do it. Nothing was changed.`, "retry");
      try {
        bindDirectorSemanticAdmission(projectId, body.requestId, { version: 1, kind: built.kind, commandSha, userMessageId: turnIdentity("user")!.id, mode: "direct",
          roomPassId: semantic.roomPassId, model: semantic.model, targets, admittedAt: new Date().toISOString() });
      } catch (error) { return serverReply(null, refusalText(error, "This request could not be admitted, so nothing was done.", "Admitting a semantic Studio operation failed"), "refused"); }
      semanticCommand = built.command; semanticLead = built.lead ?? null; semanticPending = pending; semanticRun = semanticRecord(`studio ${built.kind}`);
    }
    if (decision?.kind === "pass" && decision.focus) semanticFocusShotId = decision.focus.id;
    if (owner) {
      const decision = owner;
      const selected = decision.shot;
      /* Review (r10): the Shot selected in the interface is the request's recorded target; words naming another Shot are asked about. */
      const pinned = typeof body?.shotId === "string" ? project.shots.find(shot => shot.id === body.shotId) ?? null : null;
      if (pinned && pinned.id !== selected.id && (decision.operation === "reproduce-take" || decision.operation === "variation-take" || decision.operation === "revise-motion")) {
        return serverReply(null, `You have Shot ${pinned.index} (“${pinned.label}”) selected, but your words point to Shot ${selected.index} (“${selected.label}”). Which one should I work on?`, "clarify");
      }
      if (decision.operation === "inspect-shot" || decision.operation === "compare-takes") {
        let facts: string;
        try { facts = decision.operation === "inspect-shot" ? directorShotTakesText(projectId, selected) : directorShotCompareText(projectId, selected); }
        catch (error) { console.error("Reading the take records failed", error); facts = `The take records for Shot ${selected.index} could not be read just now; nothing was changed.`; }
        return serverReply(selected, facts, "take records");
      }
      if (decision.operation === "reproduce-take" || decision.operation === "variation-take") {
        /* r11: "another take" is a new variation with a newly drawn seed; a reproduction repeats the current take's seed. Either
           is shown on the proposal and committed to its shas; the Shot's own seed is not changed. */
        const previousSeed = directorCurrentTakeSeed(projectId, selected);
        const seedChoice: DirectorMotionSeedChoice = decision.operation === "variation-take"
          ? { choice: "variation", seed: directorVariationSeed(previousSeed), previousSeed } : { choice: "reproduce", seed: previousSeed ?? selected.seed, previousSeed };
        const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:selected.id,shotLabel:selected.label,text,conversation:userConversation},undefined,chatIdentity("user"));
        let coverageRequested = false;
        try {
          coverageRequested = true;
          const qualityReview = await requestDirectorQualityReview(projectId,{requestId:`motion-coverage:${body.requestId}`,scope:"coverage",userMessageId:userMessage.id});
          const proposal = await readDirectorMotionTestProposal(project,selected.id,seedChoice);
          directorTraceNote(() => ({ node: "proposal", kind: "proposal.take", status: "ok", owner: "lib/director/motion-render-proposal.ts",
            label: `A proposal for one ${seedChoice.choice === "variation" ? "new variation" : "reproduction"} of Shot ${selected.index}, seed ${seedChoice.seed}${seedChoice.previousSeed !== null ? ` (current take seed ${seedChoice.previousSeed})` : ""}; nothing renders until the artist authorizes it on its card.`,
            data: { shotIndex: selected.index, choice: seedChoice.choice, seed: seedChoice.seed, previousSeed: seedChoice.previousSeed, proposalSha: proposal.proposalSha.slice(0, 12), sourceSha: proposal.sourceSha.slice(0, 12),
              packageId: proposal.source.workflow.packageId, seconds: proposal.source.workflow.requestedSeconds } }));
          /* Only what the artist asked to CHANGE is not applied by a take; what they asked to keep is kept (r11, the round-10 notice bug). */
          const changes = ask.changes;
          const unapplied = changes.length ? `\n\nThis take uses Shot ${selected.index}'s saved motion exactly as it is. As I read your request it also asked to change: ${changes.map(row => `“${row}”`).join(", ")}. A take does not change the motion; ask me to revise the motion first if you want that.` : "";
          /* The proposal first; the coverage review it carries after it, one line when it found nothing (2026-12-01). */
          const message = withPending(`${motionTestProposalText(proposal)}${unapplied}\n\n${qualityReviewCoverageNote(qualityReview)}`);
          const outcome = await outcomeAfter(() => directorQualityReviewOutcomeAfter({projectId,requestId:qualityReview.requestId}));
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:selected.id,shotLabel:selected.label,text:message,action:"reply",
            conversation:{kind:"reply",source:"system",motionTestProposal:proposal,qualityReview,semantic:semanticRecord("motion-test proposal",seedChoice),...outcome}},
            ["r10: the 35B's reading chose another take; read-only exact source-bound motion-test proposal (existing owner). No GPU authorization."],chatIdentity("assistant"));
          observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(message),semantic:semanticRecord("motion-test proposal",seedChoice)});
        } catch (error) {
          const message = refusalText(error,"The exact motion-test source could not be read.","Reading the Director's motion-test proposal failed");
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:selected.id,shotLabel:selected.label,text:message,action:"reply",conversation:{kind:"reply",source:"system",
            semantic:semanticRecord("motion-test proposal"),...(coverageRequested ? outcomeOf(() => directorUnconfirmedOutcome({projectId,turn:turnRecord(userMessage.id)})) : unchanged(userMessage.id))}},undefined,chatIdentity("assistant"));
          return response({error:message,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(message)},error instanceof PlanningError ? error.status : 409);
        }
      }
      if (decision.operation === "revise-motion") {
        const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:selected.id,shotLabel:selected.label,text,conversation:userConversation},undefined,chatIdentity("user"));
        observe({phase:"reading-context",userMessageId:userMessage.id,retryable:false},true);
        let answer:DirectorConversationAnswer;
        let planningJobId:string|undefined;
        try {
          const result = await executeDirectorMotionDraft({projectId,shotId:selected.id,requestId:body.requestId,userMessageId:userMessage.id,text,
            semantic:{roomPassId:semantic.roomPassId,model:semantic.model,changes:ask.changes,
              /* What was noted to stay for this Shot earlier in the conversation is held too (r12, "Keep the opening image."). */
              keep:[...new Set([...ask.keep,...directorSemanticHeldKeeps(history,selected.id)])],
              camera:ask.camera,pace:ask.pace},onExecution:patch=>observe(patch)});
          answer=result;planningJobId=result.planningJobId;
        } catch (error) {
          const detail=refusalText(error,"The specialist motion draft could not be prepared.","The Director's specialist motion draft failed");
          answer={text:`${detail} No fallback model was called, no motion instruction was saved, and no render was authorized.`,
            source:"failed",roomPassId:null,evidence:["r10: the 35B's reading chose a motion revision; the existing specialist owner refused."],motionProposalError:detail};
        }
        const draftJobId = planningJobId;
        const motionOutcome = draftJobId ? outcomeOf(() => {
          let read: Parameters<typeof directorPlanningJobEvidence>[2];
          try { read = {ok:true,job:getPlanningJob(draftJobId)}; }
          catch (error) { console.error("Reading the motion specialist's planning job failed", error); read = {ok:false,error:"The planning job could not be read."}; }
          return directorMotionDraftOutcome({projectId,planningJobId:draftJobId,evidence:directorPlanningJobEvidence(projectId,draftJobId,read)});
        }) : {};
        answer = { ...answer, text: withPending(answer.text) };
        const assistantMessage=await appendDirectorMessage(projectId,{role:"assistant",shotId:selected.id,shotLabel:selected.label,text:answer.text,action:"reply",roomPassId:answer.roomPassId,
          conversation:{kind:"reply",source:answer.source==="director" ? "planner" : "system",...(planningJobId ? {jobId:planningJobId} : {}),
            ...(answer.motionCandidate ? {motionCandidate:answer.motionCandidate} : {}),...(answer.motionProposalError ? {motionProposalError:answer.motionProposalError} : {}),
            ...(answer.reading ? {reading:answer.reading} : {}),semantic:semanticRecord("motion specialist"),...motionOutcome}},answer.evidence,chatIdentity("assistant"));
        /* A draft withheld by its check (r12) is a completed turn that said what went wrong, not a failure. */
        observe({phase:answer.source==="director"||answer.source==="withheld" ? "complete" : "failed",assistantMessageId:assistantMessage.id,roomPassId:answer.roomPassId,...(planningJobId ? {planningJobId} : {}),
          retryable:false,error:answer.motionProposalError ?? answer.reading?.error ?? null},true);
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(answer.text),planningJobId,semantic:semanticRecord("motion specialist")});
      }
    }
  }
  phase=performance.now();
  const routeFilm = filmPlanningApplies(project);
  const routeContext = { film: routeFilm, projectName: project.name, records: directorRouteRecords(project) };
  /* With the Editor open, the Director's own guidance asked about or corrected is its reasoning, never the cut's status (round 2). */
  const guidanceAsked = !!editorEntry && (editorEntry.intent.kind === "guidance-correction" || editorEntry.intent.kind === "explain");
  const questionRoute = body?.command || semanticCommand ? null : guidanceAsked ? directorGuidanceRoute(text, routeContext) : directorQuestionRoute(text, routeContext);
  if (questionRoute) recordTimings.routeMs = performance.now()-phase;
  const routeReadPath = questionRoute ? directorRouteReadPath(questionRoute, { film: routeFilm }) : { rundown: true, editorCut: true, runSettings: true };
  const routeProvenance = questionRoute ? directorRouteProvenance(questionRoute, directorRouteAnswer(questionRoute, { film: routeFilm }), recordTimings.routeMs ?? null) : undefined;
  if (routeProvenance) trace.note({node:"route",kind:"route.evaluated",status:routeProvenance.abstain ? "ambiguous" : "ok",owner:"lib/director/question-route.ts",
    label:`The question route read ${routeProvenance.labels.length ? routeProvenance.labels.join(", ") : "no label"}${guidanceAsked ? " (the Director's own guidance, with the Editor open)" : ""} and would choose ${routeProvenance.answer}.`,
    rule:routeProvenance.why,durationMs:routeProvenance.ms,data:{decision:routeProvenance.decision,answer:routeProvenance.answer,labels:routeProvenance.labels,act:routeProvenance.act,
      confidence:routeProvenance.confidence,margin:routeProvenance.margin,abstain:routeProvenance.abstain,anchored:routeProvenance.anchored,disposition:routeProvenance.disposition ?? null,film:routeFilm}});
  else if (body?.command) trace.note({node:"route",kind:"route.bypassed",status:"skipped",owner:"app/api/projects/[projectId]/director/route.ts",label:`A typed command (${body.command.kind}) is never routed as a question.`});
  // ── The turn's targets: multi-shot group/range/list, else the tagged shot. ──────
  const turnTargets = () => {
    const multiIds = resolveTargets(
      text,
      project.shots.map((s) => ({ id: s.id, index: s.index, method: s.method, energy: s.energy })),
    );
    let single = body?.shotId
      ? project.shots.find((s) => s.id === body.shotId) ?? null
      : semanticFocusShotId ? project.shots.find((s) => s.id === semanticFocusShotId) ?? null : null;
    if (!single && multiIds.length === 0) {
      const ref = parseShotRef(text);
      if (ref != null) single = project.shots.find((s) => s.index === ref) ?? null;
    }
    const targets =
      multiIds.length > 0
        ? project.shots.filter((s) => multiIds.includes(s.id))
        : single
          ? [single]
          : [];
    const rep = targets[0] ?? single ?? null;
    return { targets, rep, multi: targets.length > 1 };
  };
  /*
   * THE CONVERSATION ANSWER: a question or a conversational turn, answered by `answerDirectorConversation` (a records
   * answer or the model). The route's own question route rides on it (null for a command object: never routed).
   */
  /* r14 (G1): where the Film's plan puts a Shot's moment, read from the planning records in hand; none when unread. */
  const plannedSettingOf = (shot: typeof project.shots[number], reading: DirectorConversationSnapshot) => {
    try {
      const content = (reading.state.story?.adoptedProposal ?? reading.state.story?.proposal)?.content;
      return directorShotPlannedSetting(shot, filmPlanPreview({ artifacts: reading.state.artifacts, placeNames: content?.locations.map(place => place.name) ?? [] }));
    } catch { return null; }
  };
  const conversationAnswer = async ({ targets, rep, multi }: ReturnType<typeof turnTargets>) => {
    observe({phase:"reading-context"},true);
    const mapped = mapComplaint(text);
    const exactShot = rep
      ? [
          `Shot: ${rep.label} (#${rep.index})`,
          `Method: ${rep.method}`,
          `Motion engine: ${rep.motionEngine ?? "inherited"}`,
          `Seed: ${rep.seed}`,
          `Duration: ${rep.durationSeconds}s`,
          `Status: ${rep.status}`,
          `Prompt: ${rep.prompt}`,
        ].join("\n")
      : "No shot is selected or named.";
    /* Only with a Shot selected or named (F12): with none, a word like "face" attached an identity Receipt block to free text. */
    const inspections = mapped.actions.length && rep
      ? `\n\nIssue classification: ${mapped.issue ?? "unclassified"}${mapped.region ? ` · ${mapped.region}` : ""}\n${renderActions(mapped.actions)}`
      : "";
    /* The transcript BEFORE this turn, so the pack never carries the message twice. */
    phase=performance.now();
    const conversation = conversationRead ?? await readDirectorConversation(project);
    if (!conversationRead) recordTimings.conversationReadMs=performance.now()-phase;
    const turns = conversation.messages;
    phase=performance.now();
    const userMessage = await appendDirectorMessage(projectId, {
      role: "user",
      shotId: rep?.id ?? null,
      shotLabel: multi ? `${targets.length} shots` : rep?.label ?? null,
      text,
      conversation:userConversation,
    },undefined,chatIdentity("user"));
    recordTimings.userWriteMs=performance.now()-phase;
    observe({phase:"reading-context",userMessageId:userMessage.id},true);
    const answerInput = {
      project,
      text,
      focusShot: multi ? null : rep,
      /* r13: a discussion the reading grounded on a Shot carries a one-line anchor right before the question. */
      ...(semanticFocusShotId && rep?.id === semanticFocusShotId && !multi ? { focusAnchor: directorShotFocusAnchor(rep, plannedSettingOf(rep, conversation)) } : {}),
      turns: turns.filter(turn=>turn.id!==userMessage.id).map((turn) => ({ role: turn.role, text: turn.text, ...(turn.role === "assistant" && turn.conversation?.starter ? { starter: turn.conversation.starter } : {}) })),
      history: turns.filter(turn=>turn.id!==userMessage.id),
      fieldSummary: `${conversation.summary}\n\n${exactShot}${inspections}`,
      productionSummary: conversation.summary,
      production: conversation,
      recordTimings,
      onExecution:(patch: Partial<DirectorConversationExecution>)=>observe(patch),
      route: questionRoute,
    };
    /*
     * AN OPERATIONAL REQUEST NO CLOSED COMMAND ADMITTED (S1 boundary, 2026-11-27): "Accept the Film Notes for me", "approve
     * the board", "render shot 3 now", "…in the story, save it". Every closed parser above declined it (or, on the Editor-cut
     * and rundown diversions, none reads such words), so it performed nothing, and its reply is built by the server, never
     * by a model whose prose could say "Done, accepted" over a Recorded line saying nothing was saved. Read by the operation
     * catalogue with the question route's own noun resolution. Nothing else asked: the server's reply alone, no model.
     * Something else asked beside it (a creative or records question, read by the route, or a qualifier naming something new
     * of the record, "in watercolor"): the server's paragraph leads, and the model answers only that other part, given only
     * those words, through every existing check and the settling. A qualifier is creative work by construction: the route
     * records it as the Director's (`directorCreativeQualifierRoute`), never a records answer.
     */
    /*
     * r17 (owner directive, item 4): WHAT THE PLANNING READING HEARD AND DID NOT PREPARE IS SAID BY THE SERVER, FIRST
     * (`planningLead`), and the model is told so: its answer is the creative discussion only, never an operation, a step, a
     * phrase to type or a claim that something was requested or done. Its action-claim checks run as on an operational turn.
     */
    const led = planningLead;
    const leadInput = led ? { ...answerInput, operationalTurn: true as const,
      focusAnchor: `${answerInput.focusAnchor ? `${answerInput.focusAnchor}\n` : ""}THE STUDIO HAS ALREADY TOLD THE ARTIST, in its own words just before yours: ${JSON.stringify(led)} Do not repeat or contradict it. Answer only the creative substance of their message, as discussion: never give steps, commands, buttons or phrases for them to type, and never say that anything was requested, prepared, queued, changed or done.` } : answerInput;
    const operational = directorOperationalRequest(text, routeContext);
    const remainder = operational ? directorOperationalRemainder(operational, routeContext) : null;
    const remainderRoute = remainder ? operational!.qualifiers.length ? directorCreativeQualifierRoute(remainder, routeContext) : directorQuestionRoute(remainder, routeContext) : null;
    /* The model's part of an operational turn keeps the full claim checks, the action check included, whatever the route
       called its words (P2 recheck HIGH): a creative or story label never relaxes them. */
    const asked = remainder ? { ...answerInput, text: remainder, route: remainderRoute, operationalTurn: true } : leadInput;
    const operationalInput = operational ? { project, production: conversation, text, history: answerInput.history } : null;
    const operationalBuilt = operational && remainder ? directorOperationalParagraph(operationalInput!, operational) : null;
    const answer = operational && !remainder ? null : await answerDirectorConversation(asked);
    /*
     * THE REREAD AFTER THE ANSWER, which never throws (P2 freshness): a failed read is logged and read as unread, so nothing
     * after it states a current record state, an empty ledger or "no change" it did not read.
     */
    let currentProject: Awaited<ReturnType<typeof getProjectReadOnly>> = null, currentReading: DirectorConversationSnapshot | null = null;
    try { currentProject = await getProjectReadOnly(projectId); if (currentProject) currentReading = await readDirectorConversation(currentProject); }
    catch (error) { console.error("The Director's reread after its answer failed", error); currentProject = null; currentReading = null; }
    const answeredSourceSha = conversation.state.retrieval?.sourceSha ?? null;
    const currentSourceSha = currentReading?.state.retrieval?.sourceSha ?? null;
    const sourceChanged = answeredSourceSha !== null && currentSourceSha !== answeredSourceSha;
    const current = { project: currentProject, reading: currentReading };
    /*
     * EVERY DELIVERED CURRENT-STATE CLAIM IS SETTLED AGAINST THE REREAD (P2 freshness). The pure operational reply is built
     * and settled here, after the reread; a mixed reply's server paragraph is settled against the same reread as its model
     * part (`settleDirectorOperationalParagraph`: kept, rebuilt from the current records, or without its current state when
     * the reread failed), and the model part keeps its own settling. A records answer is read again, a failed or withheld
     * reply keeps its own words, and a model answer written from the earlier records is withheld and retryable (wave 2
     * step 3, PT1). Another actor's change is said as the records' and never as this turn's: its outcome stays `unchanged`.
     */
    const operationalSettled = operational ? settleDirectorOperationalParagraph({ input: operationalInput!, request: operational,
      built: operationalBuilt ?? directorOperationalParagraph(operationalInput!, operational), current }) : null;
    const settled: DirectorSettledAnswer = !answer
      ? { answer: answerDirectorOperationalRequest({ ...operationalInput!, recordTimings, route: routeProvenance, delivered: operationalSettled! }, operational!),
        settled: operationalSettled!.settled === "re-read" || operationalSettled!.settled === "records-unchanged" ? operationalSettled!.settled : "kept", failed: false, retryable: false }
      : await settleDirectorAnswer({ answer, input: asked, current });
    const operationalParagraph = operationalBuilt ? operationalSettled : null;
    const mixed = operationalParagraph ? directorMixedOperationalAnswer(operationalParagraph, settled) : settled.answer;
    const shown = led && !operational ? { ...mixed, text: `${led}\n\n${mixed.text}` } : mixed;
    phase=performance.now();
    const assistantMessage = await appendDirectorMessage(
      projectId,
      {
        role: "assistant",
        shotId: rep?.id ?? null,
        shotLabel: multi ? `${targets.length} shots` : rep?.label ?? null,
        text: shown.text,
        action: "reply",
        roomPassId: shown.roomPassId,
        conversation:{kind:"reply",source:shown.source==="facts" ? "system" : "advisor",
          ...(shown.source === "director" && shown.motionCandidate ? {motionCandidate:shown.motionCandidate} : {}),
          ...(shown.source === "director" && shown.motionProposalError ? {motionProposalError:shown.motionProposalError} : {}),
          // An empty Film's structured first reply (or its empty offline/withheld form): its options are only tap-to-answer turns.
          ...(shown.starter ? {starter:shown.starter} : {}),
          ...(shown.reading ? {reading:shown.reading} : {}),
          /* The server-built operational lead, by its exact words, so a later model window leaves the records' status out;
             a mixed reply's lead also records what the server's part read and how it was settled (P2). */
          /* V1 closeout (claims) BEGIN: the server's statement of sentences it removed from the model's reply leads that reply
             and is recorded as server-written with the operational lead (`directorLeadWithCheck`). */
          ...directorLeadWithCheck(operational ? operationalParagraph ? directorOperationalLead(operationalParagraph) : {version:1 as const,text:shown.text} : led ? {version:1 as const,text:led,writer:"server" as const} : null, shown.checkedLead),
          /* V1 closeout (claims) END */
          /* Built after settling: a model or records answer writes nothing, whatever its words say (S1). */
          ...unchanged(userMessage.id)},
      },
      shown.evidence,
      chatIdentity("assistant"),
    );
    observe({phase:settled.failed ? "failed" : "complete",assistantMessageId:assistantMessage.id,
      roomPassId:shown.roomPassId,retryable:settled.retryable,...(settled.withheld ? {withheld:settled.withheld} : {}),error:shown.reading?.error ?? null},true);
    const assistantWriteMs=performance.now()-phase;
    phase=performance.now();
    /* The reread itself, or none when it failed: the response's current state is read again by `response` in any case. */
    const refreshed=currentReading;
    const answerTiming={...shown.reading?.timings,assistantWriteMs,responseReadMs:performance.now()-phase,requestMs:performance.now()-requestStarted};
    emitTrace({source:"director",kind:"conversation-answer",projectId,parentId:assistantMessage.id,message:`Director reply from ${shown.source}`,meta:{roomPassId:shown.roomPassId,modelInvoked:shown.reading?.modelInvoked ?? false,timings:answerTiming,settled:settled.settled,
      ...(shown.reading?.provenance ? {provenance:shown.reading.provenance} : {})}});
    return response({ userMessage, assistantMessage, shot: null, shots: [], plan: replyPlan(shown.text),conversation:refreshed,answerTiming,
      answerState:{sourceSha:answeredSourceSha,currentSourceSha,sourceChanged,settled:settled.settled,
        ...(operationalSettled ? {operationalSettled:operationalSettled.settled} : {})} });
  };
  // Once an Editor sequence exists, an ordinary current-cut read addresses it.
  // Explicit legacy review commands retain their existing source-bound owner.
  const sequenceFactRequest = !body?.command && currentEditSequence(project.editor) ? directorFactRequest(text) : null;
  const editorCutApplies = !!sequenceFactRequest?.topics.includes("cut") && !directorEditSequenceRequested(text, !!editBinding) && !existingProductionRequest && !semanticCommand;
  /* Taken from the Editor-cut read by the route: answered where deploy 204 answered it, before any parser sees it. */
  if (editorCutApplies && !routeReadPath.editorCut) return conversationAnswer(turnTargets());
  if (editorCutApplies) {
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,chatIdentity("user"));
    try {
    const currentEditReview = directorCurrentEditReview(projectId,await getEditSequenceReading(projectId),body?.editorContext);
    const reply = directorCurrentEditReviewText(currentEditReview);
    const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:reply,action:"reply",
      conversation:{kind:"reply",source:"system",currentEditReview,reading:{mode:"records",answeredFrom:"records",sources:[{kind:"edit-sequence",id:currentEditReview.entryId,label:"Current Editor cut"}],timings:recordTimings,
        modelInvoked:false,status:"completed",stateSourceSha:currentEditReview.sequenceSha256,
        provenance:directorAnswerProvenance({path:"records",why:"a records question about the cut, once an Editor sequence exists: read from the Editor's current entry",model:null,
          stateSourceSha:currentEditReview.sequenceSha256,records:[{kind:"edit-sequence",id:currentEditReview.entryId}],timings:recordTimings,delivered:true,route:routeProvenance})},
        ...unchanged(userMessage.id)}},
      ["Current Editor entry and provisional exports read from existing owners; earlier Shot cut/master stay separately identified; no model or edit operation."],chatIdentity("assistant"));
    observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(reply)});
    } catch (error) {
      const detail = refusalText(error,"The current edit could not be read.","The Director's current-edit read failed");
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:detail,action:"reply",
        conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},["The selected Editor read could not be validated; no edit or export was performed."],chatIdentity("assistant"));
      observe({phase:"failed",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:detail},true);
      return response({error:detail,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(detail)},error instanceof PlanningError ? error.status : 409);
    }
  }
  const qualityCommand = semanticCommand?.kind === "review-project-quality" ? semanticCommand : semanticCommand ? null : typedDirectorQualityReviewCommand(text);
  if (qualityCommand || body?.command?.kind === "review-project-quality") {
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
    /* Set immediately before the review owner is called: a refusal after it may follow a recorded request (S1). */
    let reviewRequested = false;
    try {
      const supplied = body?.command === undefined ? null : parseDirectorQualityReviewCommand(body.command);
      if (!qualityCommand || body?.command !== undefined && (!supplied || supplied.scope !== qualityCommand.scope)) throw new PlanningError("The quality review must match the actual filmmaker request. No creative action was inferred.",409);
      if (!recorded || !body?.requestId) throw new PlanningError("An evidence review needs a stable requestId so refresh and reconnect cannot repeat it.",400);
      reviewRequested = true;
      const qualityReview = await requestDirectorQualityReview(projectId,{requestId:body.requestId,scope:qualityCommand.scope,userMessageId:userMessage.id,finish:true});
      const message = qualityReviewText(qualityReview);
      /* What the request became, read again from its own ledger row (S1 boundary): queued, running, finished or failed. */
      const outcome = await outcomeAfter(() => directorQualityReviewOutcomeAfter({projectId,requestId:qualityReview.requestId}));
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:message,action:"reply",
        conversation:{kind:"reply",source:"system",qualityReview,...semanticTag(),...outcome}},["Source-grounded quality evidence only; no creative changes, rendering or artist acceptance."],turnIdentity("assistant"));
      return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(message),operation:{qualityReview}});
    } catch (error) {
      const detail = refusalText(error,"The quality review could not be requested.","Requesting the Director's quality review failed");
      if (recoveringQualityReview) return NextResponse.json(await withCurrentState({error:detail,pending:true,replayed:true,requestId:body?.requestId}),{status:409});
      /* Refused before the owner: nothing; after it, a recorded request cannot be ruled out. */
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:detail,action:"reply",conversation:{kind:"reply",source:"system",
        ...(reviewRequested ? outcomeOf(() => directorUnconfirmedOutcome({projectId,turn:turnRecord(userMessage.id)})) : unchanged(userMessage.id))}},undefined,turnIdentity("assistant"));
      return response({error:detail,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(detail)},error instanceof PlanningError ? error.status : 409);
    }
  }
  if (!body?.retry && !body?.command && directorMotionTestProposalRequested(text)) {
    const explicit = parseShotRef(text);
    const selected = explicit === null ? project.shots.find(shot => shot.id === body?.shotId) : project.shots.find(shot => shot.index === explicit);
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:selected?.id ?? null,shotLabel:selected?.label ?? null,text,conversation:userConversation},undefined,turnIdentity("user"));
    let coverageRequested = false;
    try {
      if (!selected) throw new PlanningError("Name the exact Shot for this bounded motion proposal. No GPU work was authorized.",409);
      coverageRequested = !!body?.requestId;
      const qualityReview = body?.requestId ? await requestDirectorQualityReview(projectId,{requestId:`motion-coverage:${body.requestId}`,scope:"coverage",userMessageId:userMessage.id}) : null;
      const proposal = await readDirectorMotionTestProposal(project,selected.id);
      const message = `${motionTestProposalText(proposal)}\n\n${qualityReview ? qualityReviewCoverageNote(qualityReview) : "Coverage review was not requested because this proposal read has no stable request identity. No visual qualification is inferred."}`;
      /* The proposal is a read; the coverage review it requests (with a stable request) is the turn's one write (S1 boundary). */
      const outcome = qualityReview ? await outcomeAfter(() => directorQualityReviewOutcomeAfter({projectId,requestId:qualityReview.requestId})) : unchanged(userMessage.id);
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:selected.id,shotLabel:selected.label,text:message,action:"reply",
        conversation:{kind:"reply",source:"system",motionTestProposal:proposal,...(qualityReview ? {qualityReview} : {}),...outcome}},["Read-only exact source-bound motion-test proposal; existing saved instruction, resolver and worker. No GPU authorization."],turnIdentity("assistant"));
      return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(message)});
    } catch (error) {
      const message = refusalText(error,"The exact motion-test source could not be read.","Reading the Director's motion-test proposal failed");
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:selected?.id ?? null,shotLabel:selected?.label ?? null,text:message,action:"reply",conversation:{kind:"reply",source:"system",
        ...(coverageRequested ? outcomeOf(() => directorUnconfirmedOutcome({projectId,turn:turnRecord(userMessage.id)})) : unchanged(userMessage.id))}},undefined,turnIdentity("assistant"));
      return response({error:message,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(message)},error instanceof PlanningError ? error.status : 409);
    }
  }
  /*
   * r17 (owner authority decision, 2026-11-30: "B but brighter" must not queue a Planner correction without its card;
   * "Ordinary conversational text must have consistent execution authority regardless of whether a legacy typed parser
   * recognizes it"): A WRITE A CLOSED PARSER READS FROM THE ARTIST'S TYPED WORDS IS OFFERED AS THAT WRITE'S CARD, the card a
   * reading would offer for the same operation (`directorTypedProposal`: rebuilt from the records by the family's adapter;
   * the press rebuilds it again and compares shas). Pressed cards and the UI's own controls send their command and are
   * unchanged. So are confirmations BOUND TO AN EXACT DISPLAYED PROPOSAL (`TYPED_BOUND_KINDS`: the cut, still and
   * reference reviews, the take proposal, the Editor's edit; since 2026-12-01 not the Board's decisions, which are cards), whose parsers refuse without the displayed review's sha and
   * whose cards ask for those words, and the artist's own recorded verdicts, whose authority is the artist's recorded words.
   * Reads, previews and drafts stay direct, as they are for the reading.
   */
  /* The kinds a typed confirmation still runs directly, shared with the Director Brain (`lib/director/typed-authority.ts`). */
  const TYPED_BOUND_KINDS = DIRECTOR_TYPED_BOUND_KINDS;
  const typedServerReply = async (said: string, why: string) => {
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
    const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:said,action:"reply",
      conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},[why],turnIdentity("assistant"));
    observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(said)});
  };
  const typedCardReply = async (proposal: { readonly command: DirectorConversationCommand; readonly kind: string; readonly card: { readonly title: string; readonly lines: readonly string[]; readonly button: string } },
    lead: string | null, studio: DirectorStudioContext, why: string, roomPassId: string | null = null) => {
    const commandSha = directorCommandSha(proposal.command);
    directorTraceNote(() => ({ node: "proposal", kind: "proposal.typed-card", status: "ok", owner: "lib/director/semantic-studio.ts",
      label: `The artist's typed words name ${proposal.kind}; it is offered as its card, and nothing runs until the artist presses it.`, data: { kind: proposal.kind, commandSha12: commandSha.slice(0, 12) } }));
    const said = `${lead ? `${lead}\n\n` : ""}I can do this for you: ${proposal.card.title}. Nothing happens until you press “${proposal.card.button}” on the card.`;
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
    const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:said,action:"reply",
      conversation:{kind:"reply",source:"system",semanticProposal:{version:1 as const,kind:proposal.kind,command:proposal.command,commandSha,title:proposal.card.title,lines:[...proposal.card.lines],button:proposal.card.button,roomPassId,origin:"typed" as const,
        ...(isDirectorPlanningStudioKind(proposal.kind) && studio.snapshot.question ? {question:{messageId:studio.snapshot.question.binding.messageId,status:studio.snapshot.question.status}} : {})},
        ...unchanged(userMessage.id)}},[why],turnIdentity("assistant"));
    observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(said)});
  };
  // True once every closed parser below has read this exact text and declined it, and true from the start when the
  // block below is skipped (a music video, or a visual piece with a song): then no closed command can run for this text
  // in this request, and an unsupported ask is still answered from the catalogue (wave 2, 2026-11-23).
  let closedParsersDeclined = !body?.command && !body?.retry;
  // This closed parser routes only the artist's explicit, version-bound decisions.
  // Focused candidate feedback precedes generic "fix this" Film corrections;
  // explicit typed command objects keep their existing authority and priority.
  if (!body?.retry && (body?.command || semanticCommand || directorCutCommandRequested(text) || directorMotionSaveRequested(text) || directorLiteralMotionPreviewRequested(text) || directorProductionClipAuthorizationRequested(text) || directorClipReviewRequested(text)
    || !focusedCandidateFeedback && (body?.motionCandidate || body?.motionTest || project.kind === "visual" && !project.song))) {
    phase=performance.now();
    const snapshot = await readDirectorConversation(project);
    recordTimings.conversationReadMs=performance.now()-phase;
    conversationRead=snapshot;
    let command: DirectorConversationCommand | null = null;
    /* Set immediately before a command's owner is called (S1 review H1): a throw after it may follow a saved change, so
       the refusal below may say "saved nothing" only while this is false. */
    let ownerCalled = false, ownerCalledAt: string | null = null;
    /* The command family's writes outside the records sha, read before its owner runs (`command-outcome-server.ts`). */
    let beforeWrites: Awaited<ReturnType<typeof directorCommandWrites>> = null;
    /* Called immediately before a family owner: from here a throw may follow a saved change. */
    const callOwner = () => { ownerCalled = true; ownerCalledAt = new Date().toISOString(); };
    /* A family command's outcome after its owner returned: its statements, from the result, checked against the reread. */
    const familyOutcome = (userMessageId: string, result: unknown, reread?: { project: Awaited<ReturnType<typeof getProjectReadOnly>>; snapshot: DirectorConversationSnapshot | null }) =>
      outcomeAfter(() => directorCommandOutcomeAfter({ projectId, turn: turnRecord(userMessageId), command: command as unknown as { kind: string } & Record<string, unknown>,
        result, before: { project, snapshot }, ...(reread ? { reread } : {}) }));
    try {
      // A committed Run with a lost acknowledgement belongs to the frozen
      // request. A newer read-only proposal cannot rebind or duplicate it.
      // The same executor still verifies the recorded artist turn and receipt.
      const replayBinding = recoveringMotionAdmission ? parseDirectorMotionTestBinding(body?.motionTest) : null;
      const stillBinding = parseDirectorStillDirectionBinding(body?.stillDirection);
      const stillRenderBinding = parseDirectorProductionStillRenderBinding(body?.stillRender);
      if (body?.stillDirection !== undefined && !stillBinding || body?.stillRender !== undefined && !stillRenderBinding) {
        throw new PlanningError("The displayed still preview or generation scope is invalid. Review its exact current source before deciding.", 400);
      }
      const stillReview = stillBinding ? directorStillDirectionReviewFromMessages(snapshot.messages, stillBinding) : null;
      const cutBinding = parseDirectorCutReviewBinding(body?.cutReview);
      if (body?.cutReview !== undefined && !cutBinding) throw new PlanningError("Review the exact selected takes before changing or exporting the cut.",400);
      const cutReview = cutBinding ? directorCutReviewFromMessages(snapshot.messages,cutBinding) : null;
      const boardBinding = parseDirectorBoardProductionBinding(body?.boardProduction);
      const pictureBinding = parseDirectorBoardPictureEditBinding(body?.boardPictureEdit);
      if (body?.boardProduction !== undefined && !boardBinding || body?.boardPictureEdit !== undefined && !pictureBinding) {
        throw new PlanningError("The displayed Board or picture-edit context is invalid. Review it again before deciding.", 400);
      }
      const boardReview = boardBinding ? directorBoardProductionReviewFromMessages(snapshot.messages, boardBinding) : null;
      const pictureReview = pictureBinding ? directorBoardPictureEditReviewFromMessages(snapshot.messages, pictureBinding) : null;
      /* r16 (SET15 s12): THE TYPED GRAMMAR'S BARE "yes" TO THE WAITING PLANNING QUESTION accepts that question's version. When
         the Director has since offered a card for that question (a correction), the yes means that card: it is shown again,
         bound to the question as it stands, and nothing is accepted or queued. With no such card the grammar reads it as before. */
      if (process.env.ZB_DIRECTOR_SEMANTIC === "on" && !semanticCommand && !body?.command && /^\s*yes[.!]?\s*$/i.test(text) && snapshot.question
        && (body?.replyToMessageId === undefined || body.replyToMessageId === snapshot.question.binding.messageId)) {
        const waiting = directorPlanningCardWaiting({ project, snapshot, history: await readDirectorMessages(projectId, 1000), text, selectedShot: null });
        if (waiting) {
          const said = directorCardAgainText(waiting.card);
          const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:said,action:"reply",
            conversation:{kind:"reply",source:"system",semanticProposal:waiting.card,...unchanged(userMessage.id)}},
            ["r16: a typed yes after a planning card re-presents that card (the newest offer for the waiting question); nothing was accepted, queued or started."],turnIdentity("assistant"));
          observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(said)});
        }
        /* SET15 s12 (r16): with no card waiting, a bare yes to a question whose own decisions do not include accepting it as
           shown (a shot list waits for corrections or its Board) was refused with "The question or its source changed" (409).
           It is answered instead with what the question takes; nothing is accepted. */
        if (!snapshot.question.allowedCommands.includes("accept-planning") && !snapshot.question.allowedCommands.includes("accept-notes")) {
          const said = directorPlanningGoAhead({ project, snapshot, history: [], text, selectedShot: null });
          const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:said,action:"reply",
            conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},
            ["r16: a typed yes to a planning question that takes no acceptance in words names the question's own decisions; nothing was accepted, queued or started."],turnIdentity("assistant"));
          observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(said)});
        }
      }
      command = semanticCommand ? semanticCommand : body?.command ? parseDirectorConversationCommand(body.command)
        : replayBinding ? {kind:"authorize-production-clip",proposalMessageId:replayBinding.messageId,proposalSha:replayBinding.proposalSha,shotId:replayBinding.shotId,maxNewRuns:1}
        : recoveringStillAdmission && stillRenderBinding ? {kind:"render-authorized-still",...stillRenderBinding}
        : typedDirectorCutCommand(text,cutReview)
          ?? typedDirectorStillDirectionCommand(text, stillReview)
          ?? typedDirectorBoardProductionCommand(text, boardReview, pictureReview)
          ?? typedDirectorFilmIntakeCommand(text,project)
          ?? typedDirectorMultishotCommand(text,project,body?.shotId ?? directorEditorSelectedShotId(currentEditSequence(project.editor),body?.editorContext))
          ?? (snapshot.state.characterReferences ? typedDirectorCharacterReferenceCommand(text,snapshot.state.characterReferences,body?.characterReference) : null)
          ?? typedDirectorMotionCommand(text,snapshot,body?.shotId,body?.motionCandidate,body?.replyToMessageId)
          ?? typedDirectorProductionCommand(text,snapshot,body?.shotId,body?.motionTest,body?.clipReview,!!recorded && !recorded.claimed)
          ?? (snapshot.state.assets ? typedDirectorAssetCommand(text, snapshot.state.assets) : null)
          ?? (snapshot.state.story ? typedDirectorStoryCommand(text, snapshot.state.story, body?.replyToMessageId, { project, messages: snapshot.messages, state: snapshot.state }) : null)
          ?? typedDirectorPlanningCommand(text,snapshot,body?.replyToMessageId,{project,shotId:body?.shotId ?? directorEditorSelectedShotId(currentEditSequence(project.editor),body?.editorContext)});
      /* r17: a write read from typed words, bound to no displayed proposal, is offered as its card (see `TYPED_BOUND_KINDS`). */
      if (command && process.env.ZB_DIRECTOR_SEMANTIC === "on" && !semanticCommand && !body?.command && !replayBinding && !(recoveringStillAdmission && stillRenderBinding)) {
        const kind = command.kind;
        const pointed = DIRECTOR_TYPED_POINTED.find(row => row.kind === kind);
        /* Owner decision 2026-12-01: a typed save never runs, bound or not; the candidate's own Save button is the confirmation. */
        if (pointed)
          return typedServerReply(pointed.reply, "A typed motion save is pointed at the candidate's own Save button (owner decision 2026-12-01); nothing was saved.");
        if (!TYPED_BOUND_KINDS.has(kind) && directorStudioMode(kind as DirectorOperationKind) === "card" && directorStudioHasCard(kind)) {
          if (command.kind === "request-correction" && process.env.ZB_DIRECTOR_SEMANTIC_PLANNING !== "off" && project.kind === "visual" && !project.song && project.shots.length === 0 && !!snapshot.question) {
            typedCorrection = command; command = null;
          } else {
            const studio: DirectorStudioContext = { project, snapshot, history: await readDirectorMessages(projectId, 1000), text, selectedShot: null };
            const proposal = directorTypedProposal(command, studio);
            if (proposal && "clarify" in proposal) return typedServerReply(proposal.clarify, `r17: typed words named ${kind}, which the records no longer offer; nothing was prepared or changed.`);
            if (proposal) return typedCardReply(proposal, null, studio, `r17: typed words named ${kind}; offered as its card through its family's adapter. Nothing runs until the press.`);
            return typedServerReply("I can't offer that as a card here, so nothing was done.", `r17: typed words named ${kind}, which has no card here; nothing was done.`);
          }
        }
      }
      if (command) {
        if (command.kind === "apply-edit-sequence-review") throw new PlanningError("Sequence edits use their displayed edit proposal and shared command owner.",409);
        if (command.kind === "review-project-quality") throw new PlanningError("Quality review uses its read-only evidence request, not a creative-action handler.",409);
        if (!recorded || !body?.requestId) throw new PlanningError("An explicit production action needs a stable requestId so reconnects cannot repeat it.",400);
        const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
        const family = directorCommandFamily(command.kind);
        if (family) beforeWrites = await directorCommandWrites(family, { projectId, project, snapshot });
        if (isDirectorCutCommand(command)) {
          callOwner();
          const result = await executeDirectorCutCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,
            assistantMessageId:turnIdentity("assistant")!.id,command,recovering:recoveringCut});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:semanticSaid(result.text),action:"reply",
            conversation:{kind:"reply",source:"system",...(result.cutReview ? {cutReview:result.cutReview} : {}),...(result.export ? {cutExport:result.export} : {}),...semanticTag(),...outcome}},
            ["Exact displayed takes through the shared timeline and export owners; no GPU generation or visual/release approval."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result,...(result.project ? {project:result.project} : {})});
        }
        /* SHOOT SHOTS N–M AS ONE TAKE (2026-12-10): a read. The reply carries the Editor's own card for those shots; only the
           card's press queues the take, through the multi-shot route. A plan that cannot be made is the planner's refusal. */
        if (isDirectorMultishotCommand(command)) {
          callOwner();
          const result = await executeDirectorMultishotCommand({projectId,command});
          const outcome = await familyOutcome(userMessage.id,result);
          const first = project.shots.find(row => row.id === result.multishotTake.shotIds[0]) ?? null;
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:first?.id ?? null,shotLabel:first?.label ?? null,text:semanticSaid(result.text),action:"reply",
            conversation:{kind:"reply",source:"system",multishotTake:result.multishotTake,...semanticTag(),...outcome}},
            ["The shots were planned as one take by the Editor's own planner and offered as its card; only the card's press queues the take. Nothing was queued or chosen."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result});
        }
        if (command.kind === "preview-still-direction" || command.kind === "save-still-direction") {
          callOwner();
          const result = await executeDirectorStillDirectionCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,
            assistantMessageId:turnIdentity("assistant")!.id,command,recovering:!!recorded && !recorded.claimed});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:result.shot.id,shotLabel:result.shot.label,text:semanticSaid(result.text),action:"reply",
            conversation:{kind:"reply",source:"system",...("stillDirectionReview" in result ? {stillDirectionReview:result.stillDirectionReview} : {}),
              /* r15: a Director proposal's Save is its own server-written card; a Save records who wrote and who accepted the words. */
              /* r15 journey: so does the artist's exact words previewed against the Shot's current direction read from the records. */
              ...("stillDirectionReview" in result && (result.stillDirectionReview?.proposal || result.stillDirectionReview?.replaces) ? (card => card ? {semanticProposal:card} : {})(directorStillProposalSaveCard(result.stillDirectionReview, project)) : {}),
              ...("stillDirectionProvenance" in result ? {stillDirectionProvenance:result.stillDirectionProvenance} : {}),...semanticTag(),...outcome}},
            ["Exact still preview and explicit Save through the shared Advanced authority; source context grants no GPU or visual approval."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:result.shot,shots:[],plan:replyPlan(result.text),operation:result});
        }
        if (isDirectorBoardProductionCommand(command)) {
          callOwner();
          const result = await executeDirectorBoardProductionCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,
            assistantMessageId:turnIdentity("assistant")!.id,command,recovering:!!recorded && !recorded.claimed});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:semanticSaid(result.text),action:"reply",
            conversation:{kind:"reply",source:"system",
              ...("boardProductionReview" in result ? {boardProductionReview:result.boardProductionReview} : {}),
              ...("boardPictureEditReview" in result ? {boardPictureEditReview:result.boardPictureEditReview} : {}),...semanticTag(),...outcome}},
            ["Exact displayed Board through shared Film edit, Board approval/build and governed panel admission owners; read-only context grants no consent."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result});
        }
        if (isDirectorFilmIntakeCommand(command)) {
          callOwner();
          const result = await executeDirectorFilmIntakeCommand({ projectId, requestId: body.requestId, userMessageId: userMessage.id, command });
          const outcome = await familyOutcome(userMessage.id, result);
          const assistantMessage = await appendDirectorMessage(projectId, { role: "assistant", shotId: null, shotLabel: null, text: semanticSaid(result.text), action: "reply", conversation: { kind: "reply", source: "system", ...semanticTag(), ...outcome } },
            ["Explicit runtime and new-cast intake through the same source-bound project PATCH authority; no model or generation."], turnIdentity("assistant"));
          return response({ userMessage, assistantMessage, shot: null, shots: [], plan: replyPlan(result.text), project: result.project, operation: result });
        }
        if (command.kind === "reuse-character-source-full-body" || command.kind === "inspect-character-references" || command.kind === "prepare-character-reference" || command.kind === "authorize-character-reference" || command.kind === "review-character-reference" || command.kind === "adopt-character-reference") {
          callOwner();
          const result = await executeDirectorCharacterReferenceCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,assistantMessageId:turnIdentity("assistant")!.id,command});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:semanticSaid(result.text),action:"reply",
            conversation:{kind:"reply",source:"system",...("characterReference" in result ? {characterReference:result.characterReference} : {}),...semanticTag(),...outcome}},
            ["Exact-source managed reference through the existing candidate, admission, review and adoption owners; preparation grants no GPU authorization."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result});
        }
        if (command.kind === "save-motion-candidate" || command.kind === "preview-literal-motion") {
          callOwner();
          const result = await executeDirectorMotionCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,command});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:result.shot.id,shotLabel:result.shot.label,text:result.text,action:"reply",
            conversation:{kind:"reply",source:"motionCandidate" in result ? directorConversationEntry(text).source : "system",
              ...("motionCandidate" in result ? {motionCandidate:result.motionCandidate,motionCandidateOrigin:result.motionCandidateOrigin} : {}),...outcome}},
            ["Exact artist motion preview or explicit Save through the same Guided candidate authorities as Advanced; no model completion, generation or visual verdict."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:result.shot,shots:[result.shot],plan:replyPlan(result.text),operation:result});
        }
        if (isDirectorProductionCommand(command)) {
          callOwner();
          const result = await executeDirectorProductionCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,command});
          /* A confirmation's Run id and bytes are its sources, shown under "Sources and timing" (plain names, 2026-11-24). */
          const confirmed = "sources" in result && Array.isArray(result.sources) ? result.sources : [];
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:result.text,action:"reply",conversation:{kind:"reply",source:"system",
            ...(confirmed.length ? {reading:{mode:"records" as const,answeredFrom:"command" as const,sources:[...confirmed],timings:{},modelInvoked:false,status:"completed" as const,validation:[]}} : {}),...outcome}},
            ["Exact artist-bound production action through existing authorization, receipt and admission owners."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),operation:result});
        }
        if (isDirectorStoryCommand(command)) {
          ownerCalled = true; ownerCalledAt = new Date().toISOString();
          const result = await executeDirectorStoryCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,assistantMessageId:turnIdentity("assistant")!.id,command});
          /* The post-command reread this path always made, now taken before the reply is written so the turn's outcome
             rests on it (S1). It cannot throw: a failed read is an unread reread, said as such, and the owner's reply is
             still written (deploy 207 wrote it before any read). The response reads the conversation again with it. */
          const { current, reread } = await rereadAfterCommand();
          const storyCommand = command;
          const outcome = DIRECTOR_OUTCOME_STORY_COMMANDS.has(storyCommand.kind) ? outcomeOf(() => directorStoryCommandOutcome({projectId,command:storyCommand,result,
            evidence:[...directorOperationEvidence({projectId,reread,adoption:current?.directorStoryAdoption ?? null}),...directorStoryProposalEvidence(projectId,result.story)]}))
            /* create-film: the film it created, read again by its id (S1 boundary). */
            : await familyOutcome(userMessage.id,result,{project:current,snapshot:reread});
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:semanticSaid(result.text),action:"reply",
            ...(result.roomPassId ? {roomPassId:result.roomPassId} : {}),conversation:{kind:"reply",source:result.story?.origin === "artist-formatting" ? result.story.formatting!.actor === "agent" ? "agent" : "artist" : result.story ? "advisor" : "system",
              ...(result.story ? {story:result.story} : {}),...(result.storyDecision ? {storyDecision:result.storyDecision} : {}),
              /* A model-written draft carries its reading and provenance, as every other model answer does (2026-11-24). */
              ...(result.reading ? {reading:result.reading} : {}),...semanticTag(),...outcome}},
            ["Explicit story command through the existing project, conversation and planning owners."],turnIdentity("assistant"));
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),project:result.project ?? current,operation:result});
        }
        if (isDirectorAssetCommand(command)) {
          callOwner();
          const result = await executeDirectorAssetCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,command});
          const outcome = await familyOutcome(userMessage.id,result);
          const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:result.text,action:"reply",conversation:{kind:"reply",source:"system",...outcome}},
            ["Explicit version-bound asset command through existing casting, concept, artifact and GPU owners."],turnIdentity("assistant"));
          const current = await getProjectReadOnly(projectId);
          return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),...(current ? {project:current,conversation:await readDirectorConversation(current)} : {}),operation:result});
        }
        validateDirectorCommand(projectId,snapshot,command);
        ownerCalled = true; ownerCalledAt = new Date().toISOString();
        const result = command.kind === "authorize-proofs" || command.kind === "cancel-proofs"
          ? await (await import("@/lib/director/proof-authorization-server")).executeDirectorProofCommand({projectId,requestId:body.requestId,userMessageId:userMessage.id,binding:command.kind === "authorize-proofs" ? command.binding : undefined,command})
          : await executeDirectorPlanningCommand(projectId,snapshot,command,{},{requestId:body.requestId,userMessageId:userMessage.id});
        /* The post-command reread this path always made, taken before the reply is written so its outcome rests on it (S1);
           it cannot throw (see the story path). The planning owner's own commands are stated by `turn-outcome.ts`; proofs
           and locations by their family (`command-outcome-server.ts`), from the same reread. */
        const { current, reread } = await rereadAfterCommand();
        const planningCommand = command as DirectorOutcomePlanningCommand;
        const outcome = DIRECTOR_OUTCOME_PLANNING_COMMANDS.has(command.kind) ? outcomeOf(() => directorPlanningCommandOutcome({projectId,
          command:planningCommand,result:result as Parameters<typeof directorPlanningCommandOutcome>[0]["result"],before:snapshot.state.artifacts,
          keyLabel:(stage,key)=>snapshot.state.planningStages.find(row=>row.stage===stage)?.keys.find(row=>row.key===key)?.label ?? null,
          evidence:[...directorOperationEvidence({projectId,reread}),...directorCommandEvidence({projectId,project:current,reread}).filter(row => row.entity.kind === "allowance")]})) : await familyOutcome(userMessage.id,result,{project:current,snapshot:reread});
        const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:semanticSaid(result.text),action:"reply",conversation:{kind:"reply",source:"system",...semanticTag(),...outcome}},["Explicit artist command through existing production handlers."],turnIdentity("assistant"));
        return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(result.text),...(current ? {project:current} : {}),operation:result});
      }
    } catch (error) {
      const detail = refusalText(error,"The requested action could not be completed.","A Director conversation action failed");
      // Recovery only observes the original operation. A transient refusal
      // must not occupy its immutable assistant identity or complete its ledger.
      if (recoveringCut) return NextResponse.json(await withCurrentState({error:detail,pending:true,replayed:true,requestId:body?.requestId}),{status:409});
      const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:null,shotLabel:null,text,conversation:userConversation},undefined,turnIdentity("user"));
      /* A story the writer was asked for and did not deliver keeps the provenance of the calls it made and the Room Pass
         they were written to, so its reply offers "What the Director read" like a delivered draft (2026-11-24). */
      const storyFailure = directorStoryFailure(error);
      /* An owner that ran and then threw: its records read again, to compare with the pre-command reading this block
         already holds (S1 review H1, refined; every command family since the S1 boundary pass). Only on this path; it
         also serves the response. */
      const ownedRefusal = ownerCalled && !!command;
      const afterRefusal = ownedRefusal ? await rereadAfterCommand() : null;
      const refusedFamily = command ? directorCommandFamily(command.kind) : null;
      const afterWrites = ownedRefusal && refusedFamily && afterRefusal
        ? await directorCommandWrites(refusedFamily, { projectId, project: afterRefusal.current, snapshot: afterRefusal.reread }) : null;
      /* What the in-scope owners can write outside the records sha (refusal-digest.ts): kept presses are the one added read. */
      let pressesWritten: Parameters<typeof directorRefusalDigest>[0]["pressesWritten"] = null;
      if (ownedRefusal && ownerCalledAt) try { pressesWritten = planningDeferredRunsWrittenSince(projectId, ownerCalledAt); }
      catch (failure) { console.error("Reading the kept presses after a refused command failed", failure); }
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:null,shotLabel:null,text:detail,action:"reply",
        ...(storyFailure ? {roomPassId:storyFailure.roomPassId} : {}),conversation:{kind:"reply",source:"system",
        ...(storyFailure ? {reading:storyFailure.reading} : {}),
        /* "Saved nothing" only when the throw came before any owner was called (no command read, or a command refused by
           the route's own checks). Once an owner was called, a later throw (its own, after a write; the reply's write)
           may follow a saved change: "nothing" then needs the records sha, the refusal digest and the family's writes
           outside them all equal before and after; otherwise the change could not be confirmed (S1 review H1; S1
           boundary: a location created before its draft link failed, a reference reviewed before its adoption failed). */
        ...(!ownerCalled ? unchanged(userMessage.id)
          : ownedRefusal && command ? outcomeOf(() => directorOwnedRefusalOutcome({ projectId, turn: turnRecord(userMessage.id), kind: command!.kind,
            before: { project, snapshot, writes: beforeWrites },
            after: afterRefusal ? { project: afterRefusal.current, snapshot: afterRefusal.reread, writes: afterWrites } : null, pressesWritten })) : {})}},
        ["Conversation decision refused; no approval was forged."],turnIdentity("assistant"));
      return response({error:detail,userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(detail),conversation:afterRefusal?.reread ?? await readDirectorConversation(project)},error instanceof PlanningError ? error.status : 409);
    }
    // Every accepted command returned above; a supplied command object is not typed words.
    closedParsersDeclined = !body?.command;
  }

  // Next-step advice is grounded in the exact saved candidate, without another
  // creative completion or an inferred render/visual approval.
  if (!body?.command && /^(?:okay[, ]*|and\s+)?(?:what(?:['’]s|\s+is|\s+happens)?\s+next|what\s+(?:should|do)\s+(?:I|we)\s+do\s+next)[?!.]*$/i.test(text)) {
    const next = await readDirectorSavedMotionNextStep(project, body?.shotId, body?.motionCandidate);
    if (next) {
      const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:next.shot.id,shotLabel:next.shot.label,text,conversation:userConversation},undefined,turnIdentity("user"));
      const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:next.shot.id,shotLabel:next.shot.label,text:next.text,action:"reply",conversation:{kind:"reply",source:"system",...unchanged(userMessage.id)}},
        ["Read the current Shot and its exact saved candidate; no model or GPU action."],turnIdentity("assistant"));
      return response({userMessage,assistantMessage,shot:next.shot,shots:[],plan:replyPlan(next.text),operation:next});
    }
  }

  // ── Undo — Director advisor mode creates no state that it can undo. ─────────
  /* Review r17, finding 5: a typed correction waiting for its card ("Fix the notes: revert the last change") is not an undo. */
  if (!typedCorrection && isUndo(text)) {
    const userMessage = await appendDirectorMessage(projectId, {
      role: "user",
      shotId: null,
      shotLabel: null,
      text,
      conversation:userConversation,
    });
    const assistantMessage = await appendDirectorMessage(projectId, {
      role: "assistant",
      shotId: null,
      shotLabel: null,
      text: `${DIRECTOR_ADVISOR_ONLY_MESSAGE} It has not changed a shot in this mode, so there is nothing for it to undo.`,
      action: "reply",
      conversation: { kind: "reply", source: "advisor", ...unchanged(userMessage.id) },
    });
    return response({ userMessage, assistantMessage, shot: null, shots: [], plan: replyPlan() });
  }

  // ── Rundown — a read-only "director's read". No mutation. Scopes to a shot
  //    subset when the query names one ("rundown of shots 3-7", "how's scene 3").
  //    A Film still being planned has no stored Shots for it to read: its "what's the plan" is the records' and the
  //    model's, never "No stored shots in this scope." (wave 2, FR5). A built Film and other projects keep it.
  if (isRundown(text) && !(filmPlanningApplies(project) && project.shots.length === 0)) {
    /* Taken from the rundown by the route: answered where deploy 204 answered it, before any later fixed reply sees it. */
    if (!routeReadPath.rundown) return conversationAnswer(turnTargets());
    const scopeIds = resolveTargets(
      text,
      project.shots.map((s) => ({ id: s.id, index: s.index, method: s.method, energy: s.energy })),
    );
    let subset = scopeIds.length
      ? project.shots.filter((s) => scopeIds.includes(s.id))
      : undefined;
    if (!subset) {
      const ref = parseShotRef(text);
      if (ref != null) {
        const one = project.shots.find((s) => s.index === ref);
        if (one) subset = [one];
      }
    }
    const userMessage = await appendDirectorMessage(projectId, {
      role: "user",
      shotId: null,
      shotLabel: null,
      text,
      conversation:userConversation,
    });
    const report = buildRundownReport(project, subset);
    const assistantMessage = await appendDirectorMessage(projectId, {
      role: "assistant",
      shotId: null,
      shotLabel: null,
      text: report.headline,
      action: "reply",
      report,
      conversation: { kind: "reply", source: "advisor", ...unchanged(userMessage.id) },
    });
    await logActivity(projectId, "director", "Director · rundown");
    emitTrace({source:"director",kind:"conversation-answer",projectId,parentId:assistantMessage.id,message:"Director reply from the rundown",meta:{modelInvoked:false,
      provenance:directorAnswerProvenance({path:"records",why:"a rundown: a factual snapshot of the stored Shots",model:null,records:(subset ?? project.shots).map(shot=>({kind:"shot",id:shot.id})),delivered:true,route:routeProvenance})}});
    return response({ userMessage, assistantMessage, shot: null, shots: [], plan: replyPlan() });
  }

  // ── Resolve targets: multi-shot group/range/list, else the tagged shot. ──────
  const { targets, rep, multi } = turnTargets();

  let plan = interpretFeedback(text, rep);
  // This explicit draft delegates one source-bound request to the existing
  // planning runner. It cannot fall through to conversational 4B inference.
  const semanticDraft = bound?.admittedBy?.kind === "semantic" ? bound.admittedBy : null;
  if (!typedCorrection && (directorMotionDraftRequested(text)||focusedCandidateFeedback||semanticDraft)) {
    if (!recorded || !body?.requestId) return response({error:"A specialist motion draft needs a stable requestId before admission."},400);
    // Drafting is a single-resource preview. "Keep all earlier drafts" does
    // not turn it into a multi-Shot request through the legacy render parser.
    // The existing motion eligibility check still refuses multiple edit targets.
    const draftTarget = directorMotionDraftRequested(text)
      ? /\b(?:prepare|draft|write)\b[^.!?;\n]*?\bshot\s*#?\s*(\d+)\b/i.exec(text) : null;
    const explicitMotionShot = draftTarget ? Number(draftTarget[1]) : null;
    const selected = bound ? project.shots.find(shot => shot.id === bound.shotId) ?? null
      : candidateFeedback ? project.shots.find(shot=>shot.id===candidateMessage?.shotId)??null
      : explicitMotionShot !== null ? project.shots.find(shot=>shot.index===explicitMotionShot)??null
      : project.shots.find(shot=>shot.id===body?.shotId)??null;
    const userMessage = await appendDirectorMessage(projectId, {role:"user",shotId:selected?.id ?? null,
      shotLabel:selected?.label ?? null,text,conversation:userConversation},undefined,bound ? {id:bound.userMessageId} : chatIdentity("user"));
    observe({phase:"reading-context",userMessageId:userMessage.id,retryable:false},true);
    let answer:DirectorConversationAnswer;
    let planningJobId:string|undefined;
    try {
      if (/\b(?:prepare|draft|write)\b[^.!?;\n]*?\b(?:for|across)\s+(?:all|every|each|both)\s+(?:(?:of|the|remaining|motion|opening|these|those|our|my|\d+)\s+)*(?:shots?|scenes?|them)\b/i.test(text)) {
        throw new PlanningError("A motion draft belongs to one exact Shot. Name that Shot before requesting its draft; a grouped request was not narrowed to the focused Shot.",409);
      }
      if (!selected || !semanticDraft && !directorMotionProposalRequested(project,selected,text,candidateFeedback&&!!candidateMessage)) throw new PlanningError("Select the exact Shot with its current opening image and motion candidate before preparing a revision. A request for another Shot was not rebound.",409);
      const result = await executeDirectorMotionDraft({projectId,shotId:selected.id,requestId:body.requestId,
        userMessageId:userMessage.id,text,...(candidateMessage?{revisionOfMessageId:candidateMessage.id}:{}),...(semanticDraft?{semantic:{roomPassId:semanticDraft.roomPassId,model:semanticDraft.model}}:{}),onExecution:patch=>observe(patch)});
      answer=result;planningJobId=result.planningJobId;
    } catch (error) {
      const detail=refusalText(error,"The specialist motion draft could not be prepared.","The Director's specialist motion draft failed");
      answer={text:`${detail} No fallback model was called, no motion instruction was saved, and no render was authorized.`,
        source:"failed",roomPassId:null,evidence:["Explicit motion drafting uses the existing source-bound planning owner only."],motionProposalError:detail};
    }
    /* The specialist's pass as its job record holds it now, read once (S1): this path has no other reread. */
    const draftJobId = planningJobId;
    const motionOutcome = draftJobId ? outcomeOf(() => {
      let read: Parameters<typeof directorPlanningJobEvidence>[2];
      try { read = {ok:true,job:getPlanningJob(draftJobId)}; }
      catch (error) { console.error("Reading the motion specialist's planning job failed", error); read = {ok:false,error:"The planning job could not be read."}; }
      return directorMotionDraftOutcome({projectId,planningJobId:draftJobId,evidence:directorPlanningJobEvidence(projectId,draftJobId,read)});
    }) : {};
    // The backend compares frozen production inputs and actual image bytes.
    // Its own job/result legitimately changes the broader retrieval digest.
    const assistantMessage=await appendDirectorMessage(projectId,{role:"assistant",shotId:selected?.id ?? null,
      shotLabel:selected?.label ?? null,text:answer.text,action:"reply",roomPassId:answer.roomPassId,
      conversation:{kind:"reply",source:answer.source==="director" ? "planner" : "system",...(planningJobId ? {jobId:planningJobId} : {}),
        ...(answer.motionCandidate ? {motionCandidate:answer.motionCandidate} : {}),
        ...(answer.motionProposalError ? {motionProposalError:answer.motionProposalError} : {}),
        ...(answer.reading ? {reading:answer.reading} : {}),...motionOutcome}},answer.evidence,chatIdentity("assistant"));
    observe({phase:answer.source==="director" ? "complete" : "failed",assistantMessageId:assistantMessage.id,
      roomPassId:answer.roomPassId,...(planningJobId ? {planningJobId} : {}),retryable:false,
      error:answer.motionProposalError ?? answer.reading?.error ?? null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(answer.text),planningJobId});
  }
  // AN UNSUPPORTED OPERATION IS ANSWERED FROM THE CATALOGUE, NEVER BY THE MODEL (director-architecture U5).
  // Only after every closed parser declined this exact text, so it can never answer a command they accept, and only
  // for an explicit request, a capability question or a wish naming one of the catalogue's unsupported operations
  // inside its asked span (wave 2: the evaluation's K1, K1b, K4, K5 and K5b).
  /* A FIXED REPLY, NO MODEL: both turns recorded, the reply's sources named, nothing started. The one helper every
     catalogue and Film-limit answer below goes through. */
  const fixedReply = async (reply: string, sources: readonly { kind: string; id: string; label: string }[], evidence: string, operation: Record<string, unknown>) => {
    const userMessage = await appendDirectorMessage(projectId,{role:"user",shotId:rep?.id ?? null,shotLabel:multi ? `${targets.length} shots` : rep?.label ?? null,text,conversation:userConversation},undefined,turnIdentity("user"));
    const assistantMessage = await appendDirectorMessage(projectId,{role:"assistant",shotId:rep?.id ?? null,shotLabel:multi ? `${targets.length} shots` : rep?.label ?? null,text:reply,action:"reply",
      conversation:{kind:"reply",source:"system",reading:{mode:"records",answeredFrom:"fixed",sources:[...sources],timings:recordTimings,modelInvoked:false,status:"completed",validation:[],
        provenance:directorAnswerProvenance({path:"fixed",why:evidence,model:null,records:directorProvenanceRecords(sources),timings:recordTimings,delivered:true,route:routeProvenance})},
        ...unchanged(userMessage.id)}},
      [evidence],turnIdentity("assistant"));
    observe({phase:"complete",userMessageId:userMessage.id,assistantMessageId:assistantMessage.id,retryable:false,error:null},true);
    return response({userMessage,assistantMessage,shot:null,shots:[],plan:replyPlan(reply),operation});
  };
  const unsupportedOperation = closedParsersDeclined && !typedCorrection ? directorUnsupportedOperationAsked(text) : null;
  if (unsupportedOperation) {
    return fixedReply(directorUnsupportedOperationReply(unsupportedOperation), [{kind:"operation-catalogue",id:unsupportedOperation,label:"Director operation catalogue"}],
      "Unsupported operation answered from the closed Director operation catalogue after every command parser declined it; no model was called and nothing was started.",
      {unsupportedOperation});
  }
  // A CAMERA MOVE OR HOLD ASKED FOR ON A FILM is answered from the Film composer, the measured camera facts and this
  // machine's Bridge, behind the same gate (wave 2, cap-film-camera: K3 and K3b).
  const filmCamera = closedParsersDeclined && !typedCorrection ? directorFilmCameraAnswer(text, project, currentRuntimePolicy().id) : null;
  if (filmCamera) {
    return fixedReply(filmCamera.text, filmCamera.sources,
      "Camera request on a Film answered from the Film composer, the R&D register's measured camera facts and this machine's motion capabilities; no model was called and nothing was started.",
      {filmLimit:"camera"});
  }
  // A SCENE INSIDE A BUILDING ASKED FOR ON A FILM is answered from the indoor planning rules (wave 2, cap-film-inside: K2, K2b).
  const filmInside = closedParsersDeclined && !typedCorrection ? directorFilmInsideAnswer(text, project) : null;
  if (filmInside) {
    return fixedReply(filmInside.text, filmInside.sources,
      "Inside-scene request on a Film answered from the Film's indoor planning rules and the card's own press; no model was called and nothing was started.",
      {filmLimit:"inside"});
  }
  /*
   * r15: THE PLANNING-PHASE READING (PLANNING-CONTRACTS section 5, behind `ZB_DIRECTOR_SEMANTIC=on` and
   * `ZB_DIRECTOR_SEMANTIC_PLANNING` not `off`). Asked only here, where every deterministic owner has had the turn by position
   * (the press verifier, the Editor, every closed parser and its refusals, the fixed replies), and only when
   * `planningReadingApplies` holds: a Film with no Shots past its setup, a planning question waiting that the turn replies to,
   * and no operational, records or question-form words. The reading may only displace this model turn, and produces one of:
   * a card bound to the question whose command is the one the question card's own press sends, a correction card carrying the
   * artist's exact words, the question's own presses named for a go-ahead (one question when several pitches wait), or a
   * plain sentence. A discussion, a preserve, a pass, a clarify, or no reading at all returns null: the conversation answer
   * below runs exactly as before. No direct kind, no story kind and no Shot reply here; a card runs only on the verified press.
   */
  const semanticPlanningTurn = async (typed: Extract<DirectorConversationCommand, { kind: "request-correction" }> | null = null): Promise<Response | null> => {
    const snapshot = conversationRead ?? null;
    if (!planningReadingApplies({ semanticSwitch: process.env.ZB_DIRECTOR_SEMANTIC, planningSwitch: process.env.ZB_DIRECTOR_SEMANTIC_PLANNING,
      claimed: !!recorded?.claimed, requestId: !!body?.requestId, closedParsersDeclined,
      /* An Editor sequence on the Film is not itself a reason to skip the reading (r15 journey: the planning Film carried one, so
         no planning turn was ever read): only a turn that enters the Editor's path, a mixed one, or a correction or explanation
         of the Director's guidance keeps its own answer, as at the early gate. */
      excluded: semanticBlockingCard || !!editBinding || !!bound || !!focusedCandidateFeedback || existingProductionRequest || editorEnters
        || editorEntry?.decision === "mixed" || !!editorEntry && (editorEntry.intent.kind === "guidance-correction" || editorEntry.intent.kind === "explain"),
      project, snapshot, replyToMessageId: body?.replyToMessageId, text, routeContext, questionRoute, typed: !!typed,
      cardWaiting: !!snapshot && project.shots.length === 0 && !!directorPlanningCardWaiting({ project, snapshot, history: await readDirectorMessages(projectId, 1000), text, selectedShot: null }) }) || !snapshot) return null;
    const OWNER_PATH = "lib/director/semantic-studio.ts";
    const history = await readDirectorMessages(projectId, 1000);
    const studio: DirectorStudioContext = { project, snapshot, history, text, selectedShot: null };
    const told = directorStudioPlanningReading(studio);
    if (!told) return null;
    /*
     * r17: A TYPED CORRECTION OF THE QUESTION WAITING ("B but brighter", "Fix the notes: …") keeps its operation (the closed
     * parser resolved it against the records) and is offered as its card; the reading is asked only what EARLIER requests of
     * this question still apply, so a typed correction carries them exactly as a correction in other words does. With no
     * earlier artist turn since the question began, no model is asked.
     */
    if (typed) {
      const earlier = directorEarlierArtistTurns(studio);
      const reading = earlier ? await directorSemanticShotTurn({ project, text, history, focusedShotId: null, capabilities: told.capabilities, planning: told.planning,
        deps: { waitMs: 0 }, signal: request.signal }) : null;
      const unread = earlier && (!reading || reading.interpretedBy === "unavailable");
      const wanted = reading && !unread ? directorStillWantedReading(studio, directorEarlierQuotes(reading.reading, text)) : { kept: [], dropped: [] };
      if (reading && !unread) directorTraceNote(() => ({ node: "intent", kind: "semantic.carried", status: wanted.dropped.length ? "changed" : "ok", owner: "lib/director/semantic-studio.ts",
        label: `A typed correction: ${wanted.kept.length} earlier request${wanted.kept.length === 1 ? "" : "s"} verified and carried${wanted.dropped.length ? `; ${wanted.dropped.length} did not fit` : ""}.`,
        data: { kept: wanted.kept.length, dropped: wanted.dropped.length, quoted: reading.reading?.stillWanted?.length ?? 0, typed: true } }));
      let built = directorStudioBuild("request-correction", DIRECTOR_STUDIO_NO_ARGS, { ...studio, stillWanted: wanted.kept });
      /* Review r17, finding 8: an earlier request the correction cannot take (it names a Shot, another record) never sinks the
         artist's own valid typed correction: that is offered alone, and the earlier requests are named as not carried. */
      let notCarried: string[] = [];
      if (!("command" in built) && wanted.kept.length) {
        const alone = directorStudioBuild("request-correction", DIRECTOR_STUDIO_NO_ARGS, studio);
        if ("command" in alone) { built = alone; notCarried = wanted.kept; }
      }
      if (!("command" in built)) return typedServerReply("unsupported" in built ? built.unsupported : "clarify" in built ? built.clarify : "Nothing was prepared.", "r17: a typed correction the records no longer take; nothing was prepared.");
      const proposal = directorTypedProposal(built.command, studio);
      if (!proposal || "clarify" in proposal) return typedServerReply(proposal && "clarify" in proposal ? proposal.clarify : "I can't offer that as a card here, so nothing was done.", "r17: a typed correction with no card; nothing was done.");
      const lead = [directorStillWantedDroppedLead(wanted.dropped),
        notCarried.length ? `Your earlier ${notCarried.length === 1 ? "request" : "requests"} (“${notCarried.join("”, “")}”) could not go in this correction of the question waiting, so ${notCarried.length === 1 ? "it is" : "they are"} not on this card; ask for ${notCarried.length === 1 ? "it" : "them"} again on ${notCarried.length === 1 ? "its" : "their"} own.` : null,
        unread ? "I couldn't read the earlier conversation just now, so this card carries only this message's words; if an earlier request still applies, say it again and I'll add it." : null,
        unread ? null : directorEarlierNotCarried(studio, [...(notCarried.length ? [] : wanted.kept), ...wanted.dropped, ...notCarried])].filter(Boolean).join(" ") || null;
      return typedCardReply(proposal, lead, studio, "r17: a typed correction of the question waiting, offered as its card with the earlier requests still wanted (verified against the artist's own turns). Nothing runs until the press.",
        reading?.roomPassId ?? null);
    }
    /* No wait for a busy or returning 35B here: this turn already has its answer below, and a reading only displaces it. */
    const semantic = await directorSemanticShotTurn({ project, text, history, focusedShotId: null, capabilities: told.capabilities, planning: told.planning,
      deps: { waitMs: 0 }, signal: request.signal });
    const decision = semantic.decision;
    if (semantic.interpretedBy === "unavailable" || !decision) {
      directorTraceNote(() => ({ node: "intent", kind: "semantic.planning.unavailable", status: "skipped", owner: OWNER_PATH,
        label: `No planning reading could be made${semantic.roomPassId ? ` (its attempt is Room Pass ${semantic.roomPassId})` : ""}; the conversation answers the turn.`,
        data: { why: semantic.unavailable, roomPassId: semantic.roomPassId ?? null } }));
      return null;
    }
    const { serverReply, offerCard, recordCarried } = semanticWriter(semantic);
    const intent = semantic.reading?.intent ?? [];
    /* r17 (item 2): A REQUEST TO USE A PLACE while the question waiting chooses none is answered from the place records (which
       places the plan and the library have, where a place is chosen, and whether the question should change), never forced
       into that question's correction or choice. */
    const placeParts = intent.filter(part => part.about === "place" && part.act !== "asks");
    if (placeParts.length && !snapshot.question?.locationChoice && !intent.some(part => part.act === "corrects" && part.about === "waiting-question")) {
      let library: string[] = [];
      try { library = (await listLocations()).map(row => row.name); } catch (error) { console.error("Reading the library places failed", error); }
      /* Review r17, finding 9: what else the message asked is said not to have been acted on, never silently dropped. */
      const rest = intent.filter(part => part.about !== "place" && (part.act === "prefers" || part.act === "accepts" || part.act === "corrects" || part.act === "asks-to-run") && part.words && text.toLowerCase().includes(part.words.toLowerCase()));
      const restLine = rest.length ? ` I haven't acted on the rest of your message either (“${rest.map(part => part.words).join("”, “")}”); say it on its own and I'll take it from there.` : "";
      return serverReply(null, `${directorPlaceRequestAnswer(studio, placeParts[0].words || text, library)}${restLine}`, "place request");
    }
    if (decision.kind === "human-only") return serverReply(null, DIRECTOR_SEMANTIC_HUMAN_ONLY, "human-only");
    /* A go-ahead: the waiting question is the referent; its own presses are named (or which pitch is asked). Nothing is prepared. */
    if (decision.kind === "confirm") {
      /* r16 (SET15 s12): the newest card offered for this question is what a go-ahead means; it is shown again, never run.
         r17 (owner directive, item 2): a bare agreement means that card; an agreement NAMING another of the question's
         decisions ("yes, go with A" while a correction card waits) means what it names, and is never redirected to the card. */
      const named = semantic.reading?.studioKind ?? null;
      const waiting = directorPlanningCardWaiting(studio);
      /* Review r17, finding 4: the WORDS must name the other decision (a pitch letter or position), never the reading's label
         alone; "ok do it" read with some other kind is still a bare go-ahead and means the card waiting. */
      const namesOther = named === "choose-pitch" && !!waiting && directorPitchLettersNamed(text).length > 0 && (() => { const built = directorStudioBuild("choose-pitch", semantic.reading?.args ?? DIRECTOR_STUDIO_NO_ARGS, studio);
        return "command" in built && directorCommandSha(built.command) !== waiting.card.commandSha; })();
      if (waiting && !namesOther) return serverReply(null, directorCardAgainText(waiting.card), "semantic card (re-presented)", false, { semanticProposal: waiting.card });
      /* r16 (SET16 t02 on 1811615: "I like A" read as agreement naming choose-pitch): with no card waiting, a go-ahead that
         names one of the question's own decisions is that decision, held to the whole intent and offered as its card, as the
         main path does (a typed yes still runs nothing). */
      if (named && told.planning.kinds.includes(named) && isDirectorPlanningStudioKind(named) && directorIntentGate(named, intent).outcome === "allow") {
        const built = directorStudioBuild(named, semantic.reading?.args ?? DIRECTOR_STUDIO_NO_ARGS, studio);
        if ("command" in built && built.kind === named && directorStudioHasCard(named) && directorStudioMode(named) === "card") return offerCard(built, studio);
        if ("clarify" in built) return serverReply(null, built.clarify, "clarify");
      }
      if (waiting && namesOther) return serverReply(null, `${directorPlanningGoAhead(studio)} The card waiting (${waiting.card.title}) is not what your words name, so I haven't shown it again.`, "planning question (go-ahead, other referent)");
      return serverReply(null, directorPlanningGoAhead(studio), "planning question (go-ahead)");
    }
    /* r15 journey: a pitch described by words that fit several pitches ("the quieter one" with two quiet pitches) is read as
       clarify with choose-pitch: one question naming every pitch waiting; nothing is prepared. */
    if (decision.kind === "clarify" && semantic.reading?.studioKind === "choose-pitch" && told.planning.kinds.includes("choose-pitch")) {
      const which = directorPlanningWhichPitch(studio);
      if (which) return serverReply(null, which, "clarify");
    }
    if (decision.kind !== "studio") {
      directorTraceNote(() => ({ node: "intent", kind: "semantic.planning.pass", status: "skipped", owner: OWNER_PATH,
        label: `A planning reading ran${semantic.roomPassId ? ` (Room Pass ${semantic.roomPassId})` : ""} and chose ${semantic.reading?.operation ?? "nothing"}, which prepares nothing here; the conversation answers the turn.`,
        data: { decision: decision.kind, roomPassId: semantic.roomPassId ?? null } }));
      /* r17 (item 4): a change the reading heard and nothing here takes is said by the server first (`planningLead`). */
      if (decision.kind === "pass") planningLead = directorPlanningHeldLead(studio, intent, text, "elsewhere");
      return null;
    }
    const kind = decision.studioKind;
    /* r17 (item 4): the story's revision, for a change to the story itself; where no draft can be revised, that is said first and the conversation answers. */
    if (kind === "revise-story") {
      const built = directorStudioBuild("revise-story", DIRECTOR_STUDIO_NO_ARGS, studio);
      if ("command" in built && built.kind === "revise-story" && directorStudioHasCard("revise-story")) return offerCard(built, studio);
      planningLead = directorPlanningHeldLead(studio, intent, text, "story-unavailable");
      return null;
    }
    /* Only the waiting question's own decisions; any other Studio kind is said not possible, plainly, with nothing prepared. */
    /* r16: the Board's card operations told to the reading as available now are reachable too (their own owners check the press). */
    if (!isDirectorPlanningStudioKind(kind) && !(isDirectorPlanningBoardKind(kind) && told.planning.kinds.includes(kind))) return serverReply(null, directorPlanningNotPossible(kind, studio), "unsupported");
    /* r16 (live p3-warmer): a correction whose words point at something the question's own records do not hold is not that
       question's correction; the conversation answers it (under-reading, as round 15 decided for forced fits). r17: the
       server says so first. */
    if (kind === "request-correction" && !directorCorrectionTargetInQuestion(studio, semantic.reading?.targetWords ?? "")) {
      directorTraceNote(() => ({ node: "intent", kind: "semantic.planning.pass", status: "skipped", owner: OWNER_PATH,
        label: `A correction of ${semantic.reading?.targetWords ?? ""} names nothing the question waiting holds; the conversation answers the turn.`, data: { targetWords: semantic.reading?.targetWords ?? null } }));
      planningLead = directorPlanningHeldLead(studio, intent, text, "not-held", semantic.reading?.targetWords ?? "");
      return null;
    }
    /* r16: earlier requests that still apply, verified against the artist's messages since the question was asked (SET15 s10).
       r17: any that do not fit in the correction are named before the card, never dropped silently. */
    const wanted = directorStillWantedReading(studio, directorEarlierQuotes(semantic.reading, text));
    recordCarried(wanted);
    const built = directorStudioBuild(kind, decision.args, { ...studio, stillWanted: wanted.kept });
    /* r16: a choice or acceptance asked with a change ("B is close but make it less dark") became the question's correction;
       when the question takes none, the artist hears what was withheld, and nothing is offered. */
    if (decision.withheld && !("command" in built)) return serverReply(null, `${directorWithheldDecisionAnswer(decision.withheld, intent, text)} ${"unsupported" in built ? built.unsupported : "clarify" in built ? built.clarify : ""}`.trim(), "intent withheld");
    if ("unsupported" in built) return serverReply(null, built.unsupported, "unsupported");
    if ("clarify" in built) return serverReply(null, built.clarify, "clarify");
    /* Every planning decision is a card bound to the question; nothing is admitted directly in this branch. r17 (item 3): a
       Board panel asked to be written resolves to the owner that prepares it (the shot list's correction), said in its lead. */
    const redirected = "command" in built && built.kind !== kind && (isDirectorPlanningStudioKind(built.kind) || isDirectorPlanningBoardKind(built.kind));
    if (!("command" in built) || built.kind !== kind && !redirected || !directorStudioHasCard(built.kind) || directorStudioMode(built.kind) !== "card") return serverReply(null, directorPlanningNotPossible(kind, studio), "unsupported");
    directorTraceNote(() => ({ node: "intent", kind: "semantic.studio.validated", status: "ok", owner: OWNER_PATH,
      label: `Validated against the planning question through its family's parser: ${built.kind} (card).`, data: { kind: built.kind, mode: "card", commandSha12: directorCommandSha(built.command).slice(0, 12) } }));
    const dropped = built.kind === "request-correction" ? directorStillWantedDroppedLead(wanted.dropped) : null;
    const notOn = built.kind === "request-correction" ? directorEarlierNotCarried(studio, [...wanted.kept, ...wanted.dropped]) : null;
    const lead = [decision.withheld ? directorWithheldDecisionLead(decision.withheld, intent, text) : built.lead ?? null, dropped, notOn].filter(Boolean).join("\n\n") || undefined;
    return offerCard({ ...built, ...(lead ? { lead } : {}) }, studio);
  };
  /* r17: a typed correction of the question waiting, read for what still applies and offered as its card (`typedCorrection`). */
  if (typedCorrection) {
    const offered = await semanticPlanningTurn(typedCorrection);
    if (offered) return offered;
    const studio: DirectorStudioContext = { project, snapshot: conversationRead ?? await readDirectorConversation(project), history: await readDirectorMessages(projectId, 1000), text, selectedShot: null };
    const proposal = directorTypedProposal(typedCorrection, studio);
    if (proposal && !("clarify" in proposal)) return typedCardReply(proposal, null, studio, "r17: a typed correction of the question waiting, offered as its card (no reading applied). Nothing runs until the press.");
    return typedServerReply(proposal && "clarify" in proposal ? proposal.clarify : "I can't offer that as a card here, so nothing was done.", "r17: a typed correction with no card; nothing was done.");
  }
  /* The Run-settings answer is a records answer: a turn the route gave the Director (disposition `story`) never takes it. */
  const settingsQuestion = isRunSettingsQuestion(text) && routeReadPath.runSettings;
  let runSettingsEvidence: DirectorRunSettingsEvidence | undefined;

  // Questions stay read-only. A settings question is answered from the exact
  // Run receipt. Any other question or conversation is answered by the
  // Director from its context pack (#154), recorded as a room pass, screened
  // for invented settings, and replaced by scripted guidance plus the exact
  // stored fields whenever that reading is offline, fails or is withheld.
  if (settingsQuestion) {
    const answer = answerDirectorRunSettingsQuestion({
      projectId,
      // A multi-Shot question has no single exact Run. An explicit runId may
      // still select one; otherwise the explainer must return unknown.
      shot: targets.length === 1 ? rep : null,
      text,
      selectedRunId: typeof body?.runId === "string" ? body.runId : null,
    });
    runSettingsEvidence = answer.evidence;
    plan = {
      action: "reply",
      reason: answer.text,
      needsShot: false,
      newSeed: false,
      promptNote: null,
      method: null,
      stage: null,
      chainClip: false,
    };
  } else if (
    isQuestion(text) ||
    !isExplicitMutationCommand(text) ||
    (targets.length === 0 && (plan.needsShot || plan.action === "reply"))
  ) {
    /* r15: a planning-phase turn that would go to the model may be read first (PLANNING-CONTRACTS 5.2); null keeps this answer. */
    const planningTurn = await semanticPlanningTurn();
    if (planningTurn) return planningTurn;
    return conversationAnswer({ targets, rep, multi });
  }

  const userMessage = await appendDirectorMessage(projectId, {
    role: "user",
    shotId: rep?.id ?? null,
    shotLabel: multi ? `${targets.length} shots` : rep?.label ?? null,
    text,
    conversation:userConversation,
  });

  const advisory = advisorOnlyPlan(plan, targets.length);
  const report =
    advisory.recommendation && targets.length > 0
      ? buildRecommendationReport(plan, targets, project, null)
      : undefined;

  const assistantMessage = await appendDirectorMessage(projectId, {
    role: "assistant",
    shotId: rep?.id ?? null,
    shotLabel: multi ? `${targets.length} shots` : rep?.label ?? null,
    text: advisory.message,
    action: advisory.recommendation ? "recommendation" : "reply",
    targetIds: advisory.recommendation ? targets.map((s) => s.id) : undefined,
    report,
    runSettingsEvidence,
    conversation: { kind: "reply", source: "advisor", ...unchanged(userMessage.id) },
  });
  if (runSettingsEvidence) emitTrace({source:"director",kind:"conversation-answer",projectId,parentId:assistantMessage.id,message:"Director reply from the Run-settings evidence",meta:{modelInvoked:false,
    provenance:directorAnswerProvenance({path:"records",why:"a settings question, answered from the exact Run receipt",model:null,
      records:runSettingsEvidence.runId ? [{kind:"receipt",id:runSettingsEvidence.runId}] : [],delivered:true})}});

  if (advisory.recommendation) {
    await logActivity(
      projectId,
      "director",
      `Director · recommendation · ${targets.length} shot${targets.length === 1 ? "" : "s"} · not applied`,
    );
  }

  return response({
    userMessage,
    assistantMessage,
    shot: null,
    shots: [],
    plan: advisory.clientPlan,
    runSettingsEvidence,
  });
}

/** A decision only the filmmaker records (a take verdict, release approval, Mark Film Complete): said, never prepared (r14, SET14 f13). */
const DIRECTOR_SEMANTIC_HUMAN_ONLY = "That decision is yours to record, so I haven't made it or prepared it. You judge a take on its own review card, approve an export in the Editor's export review, and mark the film complete there too, on the export you approved. Nothing was changed.";

function replyPlan(reason = "") {
  return {
    action: "reply" as const,
    reason,
    newSeed: false,
    promptNote: null,
    method: null,
    stage: null,
    chainClip: false,
    needsShot: false,
  };
}

/** A progress phase the route already records, as the trace's observed moment (the phase changes, not every piece). */
function directorExecutionTraceNote(execution: DirectorConversationExecution) {
  const owner = "lib/director/conversation-server.ts";
  const data = {phase:execution.phase,model:execution.model,answerPieces:execution.answerPieces,retryable:execution.retryable,withheld:execution.withheld ?? null,planningJobId:execution.planningJobId ?? null};
  switch (execution.phase) {
    case "reading-context": return {node:"awareness" as const,kind:"progress.reading-context",status:"ok" as const,owner,label:"Reading the project's records and building the turn's context.",data};
    case "waiting-capacity": return {node:"scheduler" as const,kind:"progress.waiting-capacity",status:"waiting" as const,owner:"lib/director/model-routing.ts",label:"Waiting for the model's capacity (its slot and tokens).",data};
    case "model-processing": return {node:"model" as const,kind:"progress.model-processing",status:"ok" as const,owner,label:`The model${execution.model ? ` (${execution.model})` : ""} is reading the prompt.`,data};
    case "generating": return {node:"model" as const,kind:"progress.generating",status:"ok" as const,owner,label:"The model is writing its answer.",data};
    case "complete": return {node:"deliver" as const,kind:"progress.complete",status:"ok" as const,owner,label:"The reply was written.",data};
    default: return {node:"model" as const,kind:"progress.failed",status:execution.withheld ? "withheld" as const : "failed" as const,owner,
      label:execution.withheld ? "The records changed while the answer was written; it was withheld." : "The turn's model step failed.",data:{...data,error:execution.error ? "recorded" : null}};
  }
}
