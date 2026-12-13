import "server-only";
import { readDirectorMessages, readDirectorConversationExecution } from "@/lib/projects/director";
import { readPlanningStageTable, readPlanningStage, acceptPlanningStageArtifact, queuePlanningRun, savePlanningArtistEdit } from "@/lib/projects/planning/planning-route-server";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { refusalText } from "@/lib/server/refusal-text";
import { parseFilmLookV1, type FilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { planningConfirmation, planningStageName } from "@/lib/projects/planning/planning-card-model";
import { planningFindingStops } from "@/lib/projects/planning/finding-stops";
import { planningPass } from "@/lib/projects/planning/registry";
import { parseFilmDesignStyleV1, parseFilmPlaceV1 } from "@/lib/projects/planning/film-design";
import { readFilmLocationSelection } from "@/lib/projects/planning/film-design-server";
import { createLocation, listLocations, locationLibraryMarker } from "@/lib/projects/location-store";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readDirectorStory, parseDirectorStoryCommand } from "./story-development-server";
import { directorAssetBindingCurrent } from "./story-adoption-server";
import { readDirectorAssets, parseDirectorAssetCommand } from "./asset-development-server";
import { parseDirectorFilmIntakeCommand } from "./film-intake-server";
import { parseDirectorCharacterReferenceCommand, readDirectorCharacterReferences } from "./character-reference-commands";
import { parseDirectorBoardProductionCommand } from "./board-production-commands";
import { parseDirectorStillDirectionCommand } from "./still-direction-commands";
import { parseDirectorCutCommand, directorCutReviewFromMessages } from "./cut-commands";
import { parseDirectorEditSequenceCommand } from "./edit-sequence-conversation";
import { parseDirectorQualityReviewCommand } from "./quality-review-intent";
import type { DirectorQualityReviewReading } from "./quality-review-types";
import { projectDirectorQualityFeedback } from "./quality-feedback-server";
import { directorQualityIncompleteHeadline, directorQualityInspectedFrames, directorQualityStopHeadline, directorQualityStopNext } from "./quality-review-stop";
import type { DirectorAssetReading } from "./asset-development-types";
import type { DirectorCharacterReferenceReading } from "./character-reference-types";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { identityReadPass } from "@/lib/projects/identity-read-pass";
import { directorProductionNextStep, omitSavedQualityReport } from "./media-evidence-carry";
import { sameComfyRef } from "@/lib/projects/character-source";
import { projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
import { planEditedTimeline } from "@/lib/projects/timeline-edit";
import { projectExportSource } from "@/lib/projects/export-source";
import { currentEditSequence, editSequenceExportVerdict, editSequenceFilmCompletionSummary } from "@/lib/projects/edit-sequence-state";
import { filmCompletionReadingWords } from "@/lib/projects/project-cut-state";
import { parseEditSequence, planEditSequence } from "@/lib/projects/edit-sequence";
import { editSequenceDigest } from "@/lib/projects/edit-sequence-authority";
import { resolveRunLtxPackageId } from "@/lib/projects/ltx-run-package";
import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { createProjectKeyframeArtistSourceSnapshot, projectKeyframeArtistPackageFor } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { productionStillAuthorizationSourceSha } from "./execution-budget";
import { readGenerationReceipt, readGenerationReceiptWatermark } from "@/lib/receipts/read";
import { readDirectorManualClipReview } from "./clip-review-reading";
import { readActiveRenderJobsForProjectReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import { getPlanningJob, readActivePlanningJobsForProjectReadOnly } from "@/lib/projects/planning/job-store";
import { currentRuntimePolicy, currentRuntimePolicySource } from "@/lib/system/hardware/profiles";
import { collectHardwareSnapshot } from "@/lib/system/hardware/snapshot";
import { interpretHardwareSnapshot } from "@/lib/system/hardware/facts";
import { readLabEngines } from "@/lib/lab/lab-engines-server";
import type { FilmLookContinuationDependencies, FilmLookTurn } from "./look-continuation-server";
import { parseDirectorMotionCommand } from "./motion-commands";
import { parseDirectorProductionCommand } from "./production-commands";
import { directorConversationEntry } from "./production-intent";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { filmPitchProofConcept } from "@/lib/projects/planning/film-look-proofs";
import { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } from "@/lib/projects/storyboard-concept-contract";
import { storyboardSketchSettingsWords } from "@/lib/projects/storyboard-board-types";
import { directorRequestOwnedElsewhere } from "./film-limits";
import { DIRECTOR_FILM_PLANNING_STAGES, DIRECTOR_PROPOSAL_NOUNS, directorStageNouns, directorStatedVersions, directorStatedVersionWords, resolveDirectorStatedVersions } from "./stated-version";
import { directorRequestConflictWords, directorRequestHead, directorRequestScopedVersions } from "./request-head";
import { directorChangeTargetClarification, directorCorrectionAsked, directorCorrectionResolve, directorPlanningCorrectionConsequence, type DirectorCorrectionResolution } from "./correction-target";
import { directorMessageIntent } from "./message-intent";
import { directorOperationalRequest } from "./operation-catalogue";
import { directorMotionDraftRequested } from "./motion-proposal";
import { directorProductionClipAuthorizationRequested, directorProductionStillRenderRequested } from "./production-commands";
import { directorQualityReviewRequested } from "./quality-review-intent";
import { FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD } from "@/lib/projects/planning/film-fix-note";
import { directorFixLoopJobWords, directorFixLoopStartWords, type DirectorFixLoopReading } from "./fix-loop";
import type { PlanningStageRow } from "@/lib/api-client";
import { planningCanonicalJson, planningGuidanceInput, planningJsonValue, planningSha, type PlanningArtifact } from "@/lib/projects/planning/staleness";
import { capRevisionScope, planningRevisionScope, revisionNamesFromVersions, revisionPairOf, revisionPassOf, revisionScopeSentence, type RevisionNames } from "@/lib/projects/planning/revision-scope";
import { locationViewsToFreeze } from "@/lib/projects/location-view-freeze";
import { withPlanningReadScope } from "@/lib/projects/planning/read-scope";
import type { ComfyRef, Location, Project } from "@/lib/projects/types";
import type {
  DirectorConversationCommand, DirectorPlanningCommand, DirectorConversationMessage, DirectorConversationSnapshot,
  DirectorDecisionBinding, DirectorDecisionQuestion, DirectorLocationCandidate, DirectorLookContinuationReading, DirectorPitchLetter, DirectorProofAuthorizationReading, DirectorProofReading, DirectorProductionReading, DirectorQuestionRevision,
  DirectorStateRetrieval, DirectorRetrievedMedia, DirectorRetrievedBudget, DirectorRetrievedCut,
} from "./conversation-types";
import { filmLookPlaceNames } from "./conversation-plain";

type Version = PlanningArtifact & { readonly stale: boolean };
/** Only these existing text stages can be accepted by this conversation command. */
const TEXT_REVIEW_STAGES = ["film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-design-angles", "film-scenes", "film-blocking", "film-shots"] as const;
function textReviewStage(stage: string): boolean { return (TEXT_REVIEW_STAGES as readonly string[]).includes(stage); }
const NEXT_REVIEW_STEP: Readonly<Record<string,string>> = {
  "film-design-style": "Next: the Planner proposes the Film cast for your review. No images or video are generated by style acceptance.",
  "film-design-presence": "Next: the Planner develops the chosen direction's places for your review.",
  "film-design-place": "Next: review the remaining places, then the Planner proposes recurring props.",
  "film-design-props": "Next: the Planner plans each location's angles for your review.",
  "film-design-angles": "Next: draw each location's angles in Pictures, then the Planner proposes scene timing and physical events for your review.",
  "film-scenes": "Next: resolved scene frame budgets allow the Planner to block each scene: where everyone stands and moves, and the views it is covered from.",
  "film-blocking": "Next: the Planner proposes each scene's shots from its blocking, keeping where everyone stands from shot to shot.",
  "film-shots": "Next: review the remaining scene shots, then approve and build the storyboard through the existing production gates. No image or video generation is authorized here.",
};
export interface DirectorConversationReadDependencies {
  readonly messages: typeof readDirectorMessages;
  readonly table: typeof readPlanningStageTable;
  readonly stage: typeof readPlanningStage;
  readonly proofAuthorizations: (projectId: string) => Promise<readonly DirectorProofAuthorizationReading[]>;
  readonly lookContinuations: (projectId: string) => Promise<readonly DirectorLookContinuationReading[]>;
  /** The Fix presses carrying on by themselves (`fix-loop-server.ts`), oldest first. */
  readonly fixLoops?: (projectId: string) => Promise<readonly DirectorFixLoopReading[]>;
  readonly locations: typeof listLocations;
  readonly locationSelection: typeof readFilmLocationSelection;
  readonly identify: typeof identifyLocalArtifact;
  readonly receipt: typeof readGenerationReceipt;
  readonly manualClipReview: typeof readDirectorManualClipReview;
  readonly jobs: typeof readActiveRenderJobsForProjectReadOnly;
  readonly planningJobs: typeof readActivePlanningJobsForProjectReadOnly;
  readonly hardware: () => Promise<DirectorStateRetrieval["hardware"]>;
  readonly productionAuthorizations: (projectId: string) => Promise<readonly DirectorRetrievedBudget[]>;
  readonly characterReferences: typeof readDirectorCharacterReferences;
  /** `identify` is the reading's own pass, so a file the retrieval also reads is hashed once per reading. */
  readonly qualityReview: (projectId: string, identify?: typeof identifyLocalArtifact) => Promise<DirectorQualityReviewReading | null>;
  /** Change marks only; neither reads a byte nor asserts currency. See directorMediaEvidenceKey. */
  readonly qualityWatermark: (projectId: string) => Promise<string>;
  readonly receiptWatermark: typeof readGenerationReceiptWatermark;
  /** The library characters, read for the names a revision says people by (optional: a stub without it names nobody). */
  readonly characters?: () => Promise<readonly { readonly id: string; readonly name: string }[]>;
  /**
   * The character and location libraries' change marker, or null when there is none: the names a revision is said through
   * are read again only when it moves. Kept only for the libraries it marks: a caller that stubs `characters` or
   * `locations` without stubbing this reads them every time.
   */
  readonly revisionLibraryMarker?: () => Promise<string | null>;
}
/**
 * mediaEvidence false is the POLLED reading (2026-11-19): it hashes no still, clip or master, binds no receipt to them,
 * reads no manual clip review and does not re-prepare the quality review's sources — the work that made each poll of
 * a built Film take 25-31 s. It still reads the conversation, planning, jobs and budgets, and reports evidenceKey so
 * the client can tell whether its last exact reading still applies. Default true: every other caller reads exactly.
 */
export interface DirectorConversationReadOptions {
  readonly mediaEvidence?: boolean;
}
// An observation cache, not an authority store: System/Engines probes have their
// own network latency. Keep the actual observation time and never claim admission.
let hardwareObservation: {until:number;reading:Promise<DirectorStateRetrieval["hardware"]>} | null = null;
function readDirectorHardware(): Promise<DirectorStateRetrieval["hardware"]> {
  if (hardwareObservation && hardwareObservation.until > Date.now()) return hardwareObservation.reading;
  const policy=currentRuntimePolicy(), profileSource=currentRuntimePolicySource();
  const reading=(async ():Promise<DirectorStateRetrieval["hardware"]> => {
    const facts=interpretHardwareSnapshot(collectHardwareSnapshot());
    try {
      const engines=await readLabEngines();
      return {profileId:policy.id,profileSource,arch:facts.arch,memoryModel:facts.memoryModel,physicalCapacityBytes:facts.physicalCapacityBytes,
        observedAt:engines.observedAt,modelListingReadable:engines.modelListingReadable,memoryPolicy:engines.memoryPolicy.id,
        memorySwitch:{available:engines.switch.available,setBy:engines.switch.setBy,hold:engines.switch.hold},
        packages:engines.packages.map(row=>({id:row.id,hostEligible:row.offeredHere,operationalStatus:row.operationalStatus,
          hostRefusal:row.offeredHere ? null : row.offHostReason ?? row.hostPolicyReason ?? "This package is not eligible on the current host.",
          runtimeRefusal:row.memoryPolicyRequirement ? engines.requirements.find(requirement=>requirement.id===row.memoryPolicyRequirement)?.reason ?? null : null,
          memoryPolicyRequirement:row.memoryPolicyRequirement,
          missingWeights:row.weights.filter(weight=>weight.installed===false).map(weight=>weight.locator),
          installed:row.weights.some(weight=>weight.installed===false) ? false : row.weights.length && row.weights.every(weight=>weight.installed===true) ? true : null})),
        admission:"not-requested",error:null};
    } catch (error) {
      return {profileId:policy.id,profileSource,arch:facts.arch,memoryModel:facts.memoryModel,physicalCapacityBytes:facts.physicalCapacityBytes,
        observedAt:null,modelListingReadable:false,memoryPolicy:null,memorySwitch:{available:null,setBy:null,hold:null},packages:[],admission:"not-requested",error:error instanceof Error ? error.message : "System/Engines facts could not be read."};
    }
  })();
  hardwareObservation={until:Date.now()+10_000,reading};
  return reading;
}
const READS: DirectorConversationReadDependencies = {
  qualityReview: async (projectId, identify) => {
    const owner = await import("./quality-review-server");
    if (!identify) return owner.readDirectorQualityReview(projectId);
    const engine = (await import("@/lib/qa/director-quality-review-server")).createDirectorQualityReviewEngine({ identify });
    return owner.readDirectorQualityReview(projectId, { prepare: engine.prepare });
  },
  qualityWatermark: async projectId => (await import("./quality-review-server")).readDirectorQualityReviewWatermark(projectId),
  receiptWatermark: readGenerationReceiptWatermark,
  messages: readDirectorMessages, table: readPlanningStageTable, stage: readPlanningStage,
  characterReferences: readDirectorCharacterReferences,
  proofAuthorizations: async (projectId) => (await import("./proof-authorization-server")).readDirectorProofAuthorizations(projectId),
  lookContinuations: async (projectId) => (await import("./look-continuation-server")).readFilmLookContinuations(projectId),
  fixLoops: async (projectId) => (await import("./fix-loop-server")).readDirectorFixLoops(projectId),
  locations: listLocations, locationSelection: readFilmLocationSelection,
  characters: async () => (await import("@/lib/projects/character-store")).listCharacters(),
  revisionLibraryMarker: async () => {
    const [characters, places] = await Promise.all([(await import("@/lib/projects/character-store")).characterLibraryMarker(), locationLibraryMarker()]);
    return characters && places ? `${characters}|${places}` : null;
  },
  identify:identifyLocalArtifact,receipt:readGenerationReceipt,manualClipReview:readDirectorManualClipReview,jobs:readActiveRenderJobsForProjectReadOnly,planningJobs:readActivePlanningJobsForProjectReadOnly,hardware:readDirectorHardware,
  productionAuthorizations:async projectId=>{
    const owner=await import("./execution-budget");
    return [...owner.readDirectorProductionStillAuthorizations(projectId).map(grant=>({
      authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,scope:"production-stills" as const,status:grant.status,maxNewRuns:grant.maxNewRuns,
      effectiveMaxNewRuns:grant.effectiveMaxNewRuns,usedRuns:grant.usedRuns,remainingNewRuns:grant.remainingNewRuns,
      targets:grant.targets.map(target=>`${target.shotId}:${target.sourceSha}:${target.directionRevision}`),
      runIds:grant.reservations.map(row=>row.runId),error:null,
    })),...owner.readDirectorProductionClipAuthorizations(projectId).map(grant=>({
      authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha,scope:"production-clips" as const,status:grant.status,maxNewRuns:grant.maxNewRuns,
      effectiveMaxNewRuns:grant.effectiveMaxNewRuns,usedRuns:grant.usedRuns,remainingNewRuns:grant.remainingNewRuns,
      targets:[`${grant.shotId}:${grant.sourceSha}:${grant.proposalSha}`],
      runIds:grant.reservations.map(row=>row.runId),error:null,
    }))];
  },
};
function object(value: unknown): value is Record<string,unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
/** Project only saved owners. A legacy master without an exact export review stays unknown. */
function savedCutReading(project: Project, messages: readonly DirectorConversationMessage[]): DirectorRetrievedCut {
  let seconds: number | null = null, error: string | null = null;
  if (project.timelineEditMode) try {
    seconds = (planEditedTimeline([...project.shots].sort((a,b)=>a.index-b.index),project.timelineEditMode).at(-1)?.endFrame ?? 0) / project.timelineEditMode.fps;
  } catch (cause) { error = cause instanceof Error ? cause.message : "The saved frame cut cannot be planned."; }
  const edit = {enabled:!!project.timelineEditMode,fps:project.timelineEditMode?.fps ?? null,
    sourceSha:projectTimelineEditExpected(project),seconds,error};
  let sequence: DirectorRetrievedCut["sequence"] = null;
  if (project.editor) {
    const current = parseEditSequence(currentEditSequence(project.editor));
    const plan = current ? planEditSequence(current) : null;
    const sourceSha256 = current ? editSequenceDigest(current) : null;
    /* The artist's verdict on the latest export of this exact edit (P0 #7): read, never written, by the Director. */
    const latest = sourceSha256 ? [...project.editor.exports].reverse().find(record=>record.entryId===project.editor!.cursor && record.sequenceSha256===sourceSha256) : undefined;
    const releaseApproval = (latest ? editSequenceExportVerdict(project.editor,latest)?.verdict : null) ?? "not-recorded";
    /* The artist's "Mark film complete" (owner decision D): read, never made, by the Director. Absent when there is none,
       so a cut without one reads exactly as before. */
    const filmComplete = editSequenceFilmCompletionSummary(project.editor);
    sequence = {id:current?.id ?? null,historyEntryId:project.editor.cursor,revision:project.editor.revision,name:current?.name ?? null,
      fps:current?.fps ?? null,frames:plan?.durationFrames ?? null,seconds:plan && current ? plan.durationFrames/current.fps : null,sourceSha256,
      sources:current?.sources.map(source=>({id:source.id,ref:source.ref,runId:source.clipRunId,sha256:source.sha256})) ?? [],
      exports:project.editor.exports.map(record=>{
        const entry=project.editor!.history.find(row=>row.id===record.entryId);
        const recorded=entry ? parseEditSequence(entry.sequence) : null;
        const matches=recorded && editSequenceDigest(recorded)===record.sequenceSha256;
        return {id:record.id,ref:record.ref,entryId:record.entryId,sequenceSha256:record.sequenceSha256,sha256:record.sha256,
          byteLength:record.byteLength,createdAt:record.createdAt,
          seconds:Number.isSafeInteger(record.plan.durationFrames) && record.plan.fps>0 ? record.plan.durationFrames/record.plan.fps : null,
          sourceMatch:matches ? record.entryId===project.editor!.cursor && record.sequenceSha256===sourceSha256 ? "current" as const : "older-entry" as const : "unknown" as const};
      }),releaseApproval,...(filmComplete ? {filmComplete} : {}),error:current ? null : "The current sequence history entry could not be validated. Existing history remains preserved."};
  }
  const cut = project.finalCut;
  if (!cut) return {edit,master:null,sequence};
  const ends = cut.timeline?.map(row=>row.start+row.seconds).filter(value=>Number.isFinite(value) && value>=0) ?? [];
  let sourceMatch: "current" | "stale" | "unknown" = "unknown";
  let sourceMatchReason = "This master has no exact recorded export-input comparison in the read conversation. Its saved existence and approval are separate facts.";
  const exported = [...messages].reverse().find(row=>row.role==="assistant" && row.conversation?.cutExport?.projectId===project.id
    && sameComfyRef(row.conversation.cutExport.ref,cut.ref))?.conversation?.cutExport;
  if (exported) {
    const recorded = messages.find(row=>row.role==="assistant" && row.conversation?.cutReview?.sourceSha256===exported.sourceSha256);
    const review = recorded ? directorCutReviewFromMessages(messages,{messageId:recorded.id,sourceSha256:exported.sourceSha256}) : null;
    if (review?.projectId===project.id && review.enabled && review.exportSource.plan.editMode) try {
      sourceMatch = JSON.stringify(projectExportSource(project,review.exportSource.options).plan)===JSON.stringify(review.exportSource.plan) ? "current" : "stale";
      sourceMatchReason = sourceMatch==="current" ? "The current export inputs match this master's exact recorded cut review; source-byte observations are checked separately."
        : "The current export inputs differ from this master's exact recorded cut review. The saved master is preserved.";
      if(sourceMatch==="current" && (review.exportSource.plan.audio || review.exportSource.plan.voiceover)) {
        sourceMatch="unknown";sourceMatchReason="The recorded export fields match, but attached song/narration sources were recorded by locator without a byte hash. Their exact source bytes cannot be compared.";
      }
    } catch (cause) { sourceMatchReason = cause instanceof Error ? cause.message : "The current export inputs could not be compared."; }
  }
  return {edit,sequence,master:{ref:cut.ref,createdAt:cut.createdAt,sha256:null,byteLength:null,clipCount:cut.clipCount,
    seconds:ends.length ? Math.max(...ends) : null,approved:project.finalCutApproved===true,sourceMatch,sourceMatchReason,error:null}};
}
function cutNextStep(cut: DirectorRetrievedCut, clipCount: number, shotCount: number): string {
  /* The artist's film decision leads when there is one: it is the project's state, and only the artist makes it. */
  const film = cut.sequence?.filmComplete ? `${filmCompletionReadingWords(cut.sequence.filmComplete,
    cut.sequence.exports.findLast(row=>row.sourceMatch==="current")?.id)} ` : "";
  if (cut.sequence) return cut.sequence.error ? `${film}The Editor sequence needs attention: ${cut.sequence.error}`
    : `${film}The current Editor sequence “${cut.sequence.name}” is saved${cut.sequence.seconds===null ? "" : ` at ${cut.sequence.seconds.toFixed(3)} seconds`}; revision ${cut.sequence.revision}. ${cut.sequence.exports.some(row=>row.sourceMatch==="current") ? cut.sequence.releaseApproval==="not-recorded" ? "A provisional export of this exact edit is ready to play. Artist approval is pending. Review the current cut or continue editing."
      : `The artist ${cut.sequence.releaseApproval} the export of this exact edit. Review the current cut or continue editing.` : "This exact edit has no provisional export yet. Review its Program preview, then export this sequence version when ready. Artist approval is pending; earlier exports remain in History."}`;
  if (cut.master) return `A saved ${cut.master.approved ? "release-approved" : "provisional"} master is recorded. ${cut.master.approved ? "Its recorded release approval belongs to that exact master." : "The owner's release review is still pending."} Open it for playback and review the current cut before further edits or a new export; inspecting the saved movie starts no generation.`;
  if (cut.edit.enabled) return cut.edit.error ? `The saved frame cut needs verification: ${cut.edit.error} Existing takes remain available to review.`
    : "A frame-edited cut is saved. Review its selected takes and timing, then request a provisional export when ready. Saving an edit does not approve its images.";
  if (clipCount) return `${clipCount} of ${shotCount} Shots have current motion clips available to review and edit.${clipCount<shotCount ? " Some Shots still need footage before the whole cut can be verified." : " Review the selected takes and current cut before a provisional export."} Available footage is separate from the artist's visual decisions.`;
  return "";
}
function blocks(artifact: PlanningArtifact, pitch?: number): string[] {
  return artifact.findings.flatMap((entry) => {
    if (!object(entry) || entry.severity !== "block") return [];
    const path = typeof entry.path === "string" ? entry.path : "", match = /^pitches\[(\d+)\]/.exec(path);
    if (pitch !== undefined && match && Number(match[1]) !== pitch) return [];
    return [typeof entry.message === "string" ? entry.message : String(entry.code ?? "Unresolved validation block")];
  });
}
export function directorArtifactBinding(projectId: string, stage: string, artifact: PlanningArtifact): DirectorDecisionBinding {
  return { messageId: `director-question:${artifact.id}:${artifact.contentSha}`, projectId, stage, key: artifact.key,
    artifactId: artifact.id, artifactVersion: artifact.version, contentSha: artifact.contentSha, inputsSha: artifact.inputsSha };
}
function recordedReview(stage: string, artifact: Version): { label: string; value: string }[] {
  if (stage === "film-design-style") {
    const parsed = parseFilmDesignStyleV1(artifact.content);
    if (!parsed.ok) return [{label:"Validation",value:parsed.error}];
    const style = parsed.value;
    return [
      {label:"World",value:style.world}, {label:"Light",value:style.lightLaw}, {label:"Grade",value:style.grade},
      {label:"Treatment",value:style.treatment}, {label:"Format",value:style.formatTags},
      ...style.paletteGroups.map(group => ({label:`Palette · ${group.id}`,value:[group.names.join(", "),group.groupPhrase,group.finishSentence].filter(Boolean).join("\n")})),
      {label:"Framing rule to review",value:style.pieceRules?.castSizeFloor && style.pieceRules.castSizeFloor !== "any" ? `Minimum cast framing: ${style.pieceRules.castSizeFloor}. This is a Planner proposal, not an accepted restriction.` : "No minimum cast framing is proposed."},
      {label:"Piece rules",value:JSON.stringify(style.pieceRules,null,2)}, {label:"Sketch settings",value:JSON.stringify(style.sketch ?? null,null,2)},
    ];
  }
  if (!object(artifact.content)) return [{label:"Recorded proposal",value:JSON.stringify(artifact.content,null,2)}];
  return Object.entries(artifact.content).map(([label,value]) => ({label,value:typeof value === "string" ? value : JSON.stringify(value,null,2)}));
}
function locationWorldSha(location: Location): string {
  return planningSha({ id: location.id, name: location.name, description: location.description, parentId: location.parentId ?? null, worldLook: location.worldLook ?? null });
}
/**
 * The library records the film's OTHER places already show, each with that place's name (Four Seasons take 6,
 * 2026-11-21: Blossom Meadow's top offer was Stone Farmhouse, the picture of the film's own farmhouse, because the
 * meadow's words name the farmhouse it leads from). Read from each other place's latest version and any accepted one.
 */
function locationsShownByOtherPlaces(artifacts: readonly Version[], kind: string, placeKey: string): ReadonlyMap<string, string> {
  const latest = new Map<string, number>();
  for (const row of artifacts) if (row.kind === kind && row.key !== placeKey) latest.set(row.key, Math.max(latest.get(row.key) ?? 0, row.version));
  const shown = new Map<string, string>();
  for (const row of artifacts) {
    if (row.kind !== kind || row.key === placeKey || (row.version !== latest.get(row.key) && row.status !== "accepted")) continue;
    const parsed = parseFilmPlaceV1(row.content);
    if (parsed.ok && parsed.value.locationId && !shown.has(parsed.value.locationId)) shown.set(parsed.value.locationId, parsed.value.name);
  }
  return shown;
}
/**
 * THE WORLD AN INSIDE BELONGS IN, FIRST (owner decision C, 2026-11-23: "Farmhouse: exterior courtyard, front entrance,
 * interior living room, kitchen, hallway. These should belong to the same reusable world"). A new location for a place
 * this design has a passage with (either side records it) belongs in the world of that place's library location: its
 * world, or the top-level location itself, which becomes a world when a place is made inside it (its own record is not
 * touched: `createLocation` writes only the new place). Those worlds come first, marked `connected`; every other world
 * keeps the library's order, and a design with no passage is offered exactly what it was. `look` says whether a world
 * carries a look at all.
 */
function passageWorldsFirst(locations: readonly Location[], artifacts: readonly Version[], kind: string, placeKey: string, place: { readonly passages?: readonly { readonly placeId: string }[] }) {
  const latest = new Map<string, Version>();
  for (const row of artifacts) if (row.kind === kind && row.key !== placeKey && (row.status === "draft" || row.status === "accepted") && (!latest.has(row.key) || latest.get(row.key)!.version < row.version)) latest.set(row.key, row);
  const connected = new Set<string>();
  for (const [key, row] of latest) {
    const other = parseFilmPlaceV1(row.content);
    if (!other.ok || !other.value.locationId) continue;
    const joined = (place.passages ?? []).some((passage) => passage.placeId === key) || (other.value.passages ?? []).some((passage) => passage.placeId === placeKey);
    const location = joined ? locations.find((entry) => entry.id === other.value.locationId) : undefined;
    if (location) connected.add(location.parentId ?? location.id);
  }
  const worlds = locations.filter((row) => !row.parentId).map((row) => ({ id: row.id, name: row.name, sourceSha: locationWorldSha(row), look: !!row.worldLook?.trim(),
    ...(connected.has(row.id) ? { connected: true } : {}) }));
  return [...worlds.filter((row) => row.connected), ...worlds.filter((row) => !row.connected)];
}
/** A shared name word is worth up to 24 shared paragraph words, scaled by its rarity: nothing when every library name has it. */
const NAME_WEIGHT = 24;
/** Ranking is a disclosed metadata match, never a visual/continuity verdict. A picture another place of this film
 * already shows is still offered (a deliberate reuse stays possible) but after every other one.
 *
 * THE PLACE'S OWN NAME FIRST (wave 2, the critic's F12 gap, 2026-11-24): ranked by shared words alone, "Lake Jetty" was
 * offered Stone Farmhouse first, whose words and world share more with the jetty's paragraph and the film's brief than
 * "wheat-and-lake" does. A library location whose name is the place's name (normalised) now comes first. Below that,
 * a name word shared with the place counts by how rare it is among the library's names (fix round part 2, finding 11): a
 * word every name has ("Room", "House", "Night") counts for nothing, one only that name has counts most, and it adds to
 * the paragraph and world evidence rather than overriding it, so a common word cannot outrank better evidence. */
export function locationMatches(project: Pick<Project, "name" | "brief">, place: { readonly name: string; readonly paragraph: string }, locations: readonly Location[], shown: ReadonlyMap<string, string> = new Map()): readonly Location[] {
  const words = (text: string) => new Set((text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(word => !["with", "from", "that", "this", "into", "through", "their", "where", "inside", "space", "dark", "light"].includes(word)));
  const wanted = words(`${place.name} ${place.paragraph}`), projectWords = words(`${project.name} ${project.brief ?? ""}`);
  const byId = new Map(locations.map(location => [location.id, location]));
  const nameWords = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => word.length >= 3 && !["the", "and", "of"].includes(word)));
  const plain = (text: string) => [...nameWords(text)].join(" ");
  const own = nameWords(place.name);
  const exact = (location: Location) => own.size && plain(location.name) === plain(place.name) ? 1 : 0;
  /* How rare a word is among the library's names: 1 when one name has it, 0 when every name does. */
  const counts = new Map<string, number>();
  for (const location of locations) for (const word of nameWords(location.name)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const rarity = (word: string) => Math.log((locations.length + 1) / ((counts.get(word) ?? 0) + 1)) / Math.log(locations.length + 1);
  const evidence = (location: Location) => {
    const name = nameWords(location.name), description = words(location.description), parent = location.parentId ? byId.get(location.parentId) : null;
    const sameWorld = words(parent?.name ?? location.name);
    const shared = [...name].filter(word => own.has(word) || wanted.has(word));
    return shared.reduce((sum, word) => sum + NAME_WEIGHT * rarity(word), 0)
      + [...wanted].filter(word => !name.has(word) && description.has(word)).length
      + [...projectWords].filter(word => sameWorld.has(word)).length * 4;
  };
  return [...locations].sort((a,b) => Number(shown.has(a.id)) - Number(shown.has(b.id)) || exact(b)-exact(a) || evidence(b)-evidence(a) || a.name.localeCompare(b.name));
}
/**
 * WHAT ACCEPTING ALSO WRITES, SAID BEFORE THE PRESS (wave 2 PT4, 2026-11-24; disclose, do not remove). Each Film stage's
 * acceptance runs its projection after the accept commits, and the previews said none of it: accepting the style created
 * the board, a place froze its library picture's bytes with every view kept for it in earlier films, the cast went to
 * References. One sentence per write, from the recorded version and the project as they stand; the views count is the
 * one rule the write applies (`locationViewsToFreeze`). A stage with no projection writes nothing beside its own record.
 */
export function filmAcceptWrites(stage: string, content: unknown, project: Pick<Project, "storyboardBoard">,
  context: { readonly selected?: DirectorLocationCandidate | null; readonly sceneNumber?: number } = {}): string[] {
  const noBoard = !project.storyboardBoard, creates = "The film has no board yet; accepting creates it.";
  const record: Record<string, unknown> = object(content) ? content : {};
  if (stage === "film-design-style") {
    const style = parseFilmDesignStyleV1(content), sketch = style.ok ? style.value.sketch : null;
    /* Its sketch settings by their menu labels, never their ids (fix round part 2, finding 4). */
    return [`Accepting writes this style onto the film's board: its rules${sketch ? `, and sketches ${storyboardSketchSettingsWords(sketch)}` : ""}.`, ...(noBoard ? [creates] : [])];
  }
  if (stage === "film-design-place") {
    const place = parseFilmPlaceV1(content);
    if (!place.ok || !place.value.locationId) return [];
    const selected = context.selected?.id === place.value.locationId ? context.selected : null, name = selected?.name ?? "its library location";
    const kept = selected?.keptViews ? selected.keptViews.slots.length + selected.keptViews.coverageIds.length : 0;
    /* The picture's exact bytes only when the selected location has a picture that resolves (finding 9); else what is written. */
    if (!selected?.image || !selected.imageSha256) return [`Accepting keeps ${name} in this film's References. ${selected ? `${name} has no picture yet, so no picture or view is kept with it` : "Its library location could not be read now, so what is kept with it is said once it is"}.`,
      `Its card shows the description from Canvas, not these words.`];
    return [`This saves ${name} and its picture to your film${kept ? `, and the ${kept} view${kept === 1 ? "" : "s"} kept for it in earlier films; this film's stills can start from them` : ""}.`,
      `Its card shows the description from Canvas, not these words.`];
  }
  if (stage === "film-design-presence") {
    const people = Array.isArray(record.people) ? record.people.length : 0;
    return people ? [`Accepting adds ${people === 1 ? "its one person" : `its ${people} people`} to this film's References as its cast.`, ...(noBoard ? [creates] : [])] : [];
  }
  if (stage === "film-shots") {
    const plan = object(record.plan) ? record.plan : null, shots = plan && Array.isArray(plan.shots) ? plan.shots.length : 0;
    return shots ? [`Accepting writes these ${shots} shot${shots === 1 ? "" : "s"} onto the board${context.sceneNumber !== undefined ? ` as scene ${context.sceneNumber}'s panels` : " as their scene's panels"}${noBoard ? ", creating the board" : ""}.`] : [];
  }
  if (stage === "film-scenes") {
    const scenes = Array.isArray(record.scenes) ? record.scenes.length : 0, panels = project.storyboardBoard?.panels ?? [];
    const gone = record.status === "ready" ? panels.filter(panel => panel.sceneNumber > scenes).length : 0;
    return gone ? [`Accepting removes the board's panels for scenes the new timing no longer has (${gone}).`] : [];
  }
  return [];
}
function withLocationChoice(question: DirectorDecisionQuestion, artifact: Version, candidates: readonly DirectorLocationCandidate[], worlds: NonNullable<DirectorDecisionQuestion["locationChoice"]>["worlds"]): DirectorDecisionQuestion {
  if (question.binding.stage !== "film-design-place") return question;
  const parsed = parseFilmPlaceV1(artifact.content);
  if (!parsed.ok) return question;
  const place = parsed.value, selected = candidates.find(row => row.id === place.locationId) ?? null;
  return { ...question, locationChoice: {placeId:place.id,name:place.name,paragraph:place.paragraph,selected,candidates,worlds},
    allowedCommands:[...question.allowedCommands.filter(kind => kind !== "accept-planning" || selected !== null),
      ...(candidates.length ? ["select-location" as const] : []),...(!question.blocked && (!selected || selected.image) ? ["create-location" as const] : [])] };
}
function questionFor(projectId: string, stage: string, artifact: Version, project?: Project, sceneNumber?: number): DirectorDecisionQuestion {
  if (textReviewStage(stage)) {
    const blockers = artifact.findings.flatMap(entry => object(entry) && planningFindingStops(entry)
      ? [typeof entry.message === "string" ? entry.message : String(entry.code ?? "Unresolved review finding")] : []);
    const confirmation = project ? planningConfirmation(stage,artifact.key,artifact.content,project,sceneNumber) : null;
    if (confirmation) blockers.push(`${confirmation.sentence} Review the existing explicit confirmation before acceptance.`);
    if (stage === "film-design-style") { const parsed = parseFilmDesignStyleV1(artifact.content); if (!parsed.ok) blockers.push(parsed.error); }
    if (stage === "film-shots" && sceneNumber === undefined) blockers.push("The current source scene number is unavailable; review the recorded shot projection before acceptance.");
    const blocked = artifact.stale || blockers.length > 0;
    return {binding:directorArtifactBinding(projectId,stage,artifact),options:[{value:"accept",label:`Accept ${planningStageName(stage)}`,detail:"Accept this exact recorded proposal through the existing artist gate.",blockers}],blocked,
      status:artifact.status === "accepted" ? "accepted" : "draft",allowedCommands:artifact.stale ? [] : [...(blocked ? [] : ["accept-planning" as const]),"request-correction"],
      title:`${planningStageName(stage)} · version ${artifact.version} · your review`,reviewSummary:recordedReview(stage,artifact),nextStep:NEXT_REVIEW_STEP[stage]};
  }
  const look = stage === "film-look" ? parseFilmLookV1(artifact.content) : null;
  if (look && !look.ok) return {binding:directorArtifactBinding(projectId,stage,artifact),options:[],blocked:true,status:"draft",allowedCommands:artifact.stale ? [] : ["request-correction"]};
  const options = look?.ok ? look.value.pitches.map((pitch,index) => ({ value: pitch.letter, label: pitch.title,
    detail: [pitch.logline, pitch.idea, `Visual rule: ${pitch.visualLaw}`, `Medium: ${pitch.medium.phrase}`].join("\n\n"), blockers: blocks(artifact,index) }))
    : [{ value: artifact.status === "accepted" ? "visual-development" : "accept", label: artifact.status === "accepted" ? "Develop three Film directions" : "Accept Film Notes", detail: artifact.status === "accepted" ? "Ask the Planner for three unaccepted text proposals from these exact accepted Notes. No image generation is included; concept proofs need a separate bounded authorization." : "Keep this exact recorded reading as the source for the next planning stage.", blockers: blocks(artifact) }];
  const blocked = options.every(option => option.blockers.length > 0) || artifact.stale;
  return { binding: directorArtifactBinding(projectId,stage,artifact), options, blocked,
    status: artifact.status === "accepted" ? "accepted" : "draft",
    allowedCommands: artifact.stale ? [] : stage === "film-notes"
      ? artifact.status === "accepted" ? ["continue-text-planning", "authorize-proofs", "request-correction"] : ["accept-notes", "request-correction"]
      : ["choose-pitch", "request-correction", ...(blocked ? [] : ["authorize-proofs" as const])] };
}
/**
 * WHAT A VERSION CHANGED FROM THE ONE IT REVISED, READ ONE WAY (wave 2 corr-3, 2026-11-24). Before acceptance the artist
 * saw new full text and never a difference (the evaluation's P2: 6 of 11 sentences rewritten; P5: three pieces of
 * furniture became lamps; P7 and P8: 34 unasked blocking changes, all 10 shots changed for shot 5). The question's
 * `revision` (the card and the panel) and the Planner's result line read this one reader, so they cannot disagree.
 * The note is the pass's own (the Fix's, or the artist's words); the target is what it named, never proof of intent.
 */
function revisionReader(projectId: string, artifacts: readonly Version[], stages: readonly PlanningStageRow[], jobs: readonly PlanningStageRow["keys"][number]["jobs"][number][],
  extraNames: RevisionNames = {}) {
  const own = artifacts.filter(row => row.projectId === projectId), seen = new Map<string, DirectorQuestionRevision | null>();
  /* Each place, facet, palette, prop and line by its own name, and the people and library locations the reader passed. */
  let names: RevisionNames | null = null, namesKey = "";
  const namesNow = () => {
    if (!names) { names = { ...revisionNamesFromVersions(own), ...extraNames }; namesKey = planningSha(JSON.parse(JSON.stringify(names))); }
    return names;
  };
  return (artifact: Version): DirectorQuestionRevision | null => {
    if (seen.has(artifact.id)) return seen.get(artifact.id)!;
    const pair = revisionPairOf(artifact, own), stage = stages.find(row => row.kind === artifact.kind)?.stage;
    let revision: DirectorQuestionRevision | null = null;
    if (pair && stage) {
      const job = jobs.find(row => row.artifactId === artifact.id), reading = namesNow();
      /* One reading per (job, base, version, names): a conversation read does not recompute every finished job (finding 13). */
      const key = [job?.id ?? "-", pair.how, pair.base.id, pair.base.contentSha, artifact.id, artifact.contentSha, planningSha(job?.note ?? ""),
        planningSha(JSON.parse(JSON.stringify(pair.base.findings ?? []))), namesKey].join("|"), cached = REVISION_MEMO.get(key);
      if (cached) revision = cached;
      else {
        const scope = capRevisionScope(planningRevisionScope(stage, pair.base.content, artifact.content,
          { note: job?.note ?? null, findings: pair.base.findings, pass: revisionPassOf(pair.how), names: reading }));
        revision = { baseId: pair.base.id, baseVersion: pair.base.version, readBase: pair.readBase, how: pair.how, scope, sentence: revisionScopeSentence(scope, pair.base.version) };
        if (REVISION_MEMO.size >= REVISION_MEMO_MAX) REVISION_MEMO.delete(REVISION_MEMO.keys().next().value!);
        REVISION_MEMO.set(key, revision);
      }
    }
    seen.set(artifact.id, revision);
    return revision;
  };
}
/**
 * THE ACCEPTED-VERSION MILESTONE, SAID BY WHO DECIDED IT (S1, failure class 4). Every decided version was labelled the
 * artist's ("X version N was accepted.", source "artist"), while the planning record keeps `decidedBy` and the awareness
 * separates the artist's decisions from an agent's, an import's or the retired autopilot's. The artist's own decision
 * reads as before; any other decider is named, and the milestone's source is no longer "artist".
 */
export function directorAcceptedMilestone(stage: string, version: number, decidedBy: string | null | undefined): { text: string; source: "artist" | "agent" | "system" } {
  const name = `${planningStageName(stage)} version ${version}`;
  if (decidedBy === "artist") return { text: `${name} was accepted.`, source: "artist" };
  if (decidedBy === "agent") return { text: `${name} was accepted by a simulated filmmaker, not by you.`, source: "agent" };
  return { text: `${name} was accepted by ${decidedBy === "autopilot" ? "the Director's retired autopilot" : decidedBy === "import" ? "an import"
    : decidedBy ? `“${decidedBy}”` : "an actor the record does not name"}, not by you.`, source: "system" };
}
/** Recorded versions never change, so a reading of one pair is reused across conversation reads; the oldest leaves first. */
const REVISION_MEMO = new Map<string, DirectorQuestionRevision>(), REVISION_MEMO_MAX = 512;
function message(id: string, ts: string, text: string, conversation: NonNullable<DirectorConversationMessage["conversation"]>, roomPassId?: string | null): DirectorConversationMessage {
  return { id, ts, role: "assistant", shotId: null, shotLabel: null, text, action: "reply", conversation, ...(roomPassId ? {roomPassId} : {}) };
}
/** A narrow draft-edit reading: exact provenance and only frame words changed. */
function draftWordChanges(artifact: Version, artifacts: readonly Version[]) {
  if (artifact.origin !== "artist-edit" || artifact.metrics.editMode !== "draft") return null;
  const base = artifacts.find(row => row.id === artifact.metrics.editedFrom && row.projectId === artifact.projectId
    && row.kind === artifact.kind && row.key === artifact.key);
  if (!base || base.contentSha !== artifact.metrics.editedFromContentSha || base.version !== artifact.metrics.editedFromVersion
    || planningSha(base.content) !== base.contentSha || planningSha(artifact.content) !== artifact.contentSha) return null;
  const previous = parseFilmLookV1(base.content), current = parseFilmLookV1(artifact.content);
  if (!previous.ok || !current.ok || current.value.chosen !== null) return null;
  // The schema validates; the raw JSON retains the artist's exact whitespace.
  const before = base.content as unknown as FilmLookV1, after = artifact.content as unknown as FilmLookV1;
  const reverted = structuredClone(artifact.content) as unknown as { pitches: { keyFrames: { words: string }[] }[] };
  const changes: { letter: DirectorPitchLetter; frameIndex: number; title: string; words: string }[] = [];
  for (const [pitchIndex, pitch] of after.pitches.entries()) for (const [frameIndex, frame] of pitch.keyFrames.entries()) {
    const prior = before.pitches[pitchIndex]?.keyFrames[frameIndex];
    if (!prior) return null;
    if (frame.words !== prior.words) changes.push({ letter: pitch.letter, frameIndex, title: frame.title, words: frame.words });
    reverted.pitches[pitchIndex].keyFrames[frameIndex].words = prior.words;
  }
  if (!changes.length || planningCanonicalJson(reverted as unknown as PlanningArtifact["content"]) !== planningCanonicalJson(base.content)) return null;
  return { base, changes };
}
/** Explains only the existing, provenance-checked identity-link edit. */
function draftCastChanges(artifact: Version, artifacts: readonly Version[]) {
  if (artifact.origin !== "artist-edit" || artifact.metrics.editMode !== "draft" || !artifact.metrics.assetPhaseId || !Array.isArray(artifact.metrics.castLinks)) return null;
  const base = artifacts.find(row => row.id === artifact.metrics.editedFrom && row.projectId === artifact.projectId && row.kind === "film.look" && row.key === artifact.key);
  if (!base || base.contentSha !== artifact.metrics.editedFromContentSha || base.version !== artifact.metrics.editedFromVersion
    || planningSha(base.content) !== base.contentSha || planningSha(artifact.content) !== artifact.contentSha) return null;
  const previous = parseFilmLookV1(base.content), current = parseFilmLookV1(artifact.content);
  if (!previous.ok || !current.ok || !previous.value.chosen || current.value.chosen !== null) return null;
  const before = base.content as unknown as FilmLookV1, after = artifact.content as unknown as FilmLookV1;
  const pitchIndex = before.pitches.findIndex(row => row.letter === previous.value.chosen), prior = before.pitches[pitchIndex], pitch = after.pitches[pitchIndex];
  if (!prior || !pitch || prior.cast.length !== pitch.cast.length) return null;
  const changes: { needs: string; characterId: string; form: string }[] = [];
  for (const [index, member] of pitch.cast.entries()) {
    const old = prior.cast[index];
    if (planningCanonicalJson(member as unknown as PlanningArtifact["content"]) === planningCanonicalJson(old as unknown as PlanningArtifact["content"])) continue;
    if (!("needs" in old) || !("characterId" in member) || member.why !== old.why
      || !artifact.metrics.castLinks.some(link => object(link) && link.needIndex === index && link.officialId === member.characterId)) return null;
    changes.push({needs:old.needs,characterId:member.characterId,form:member.form});
  }
  if (!changes.length || changes.length !== artifact.metrics.castLinks.length) return null;
  const reverted = structuredClone(after) as unknown as { chosen: string | null; pitches: { cast: unknown }[] };
  reverted.chosen = before.chosen; reverted.pitches[pitchIndex].cast = prior.cast;
  if (planningCanonicalJson(reverted as unknown as PlanningArtifact["content"]) !== planningCanonicalJson(base.content)) return null;
  return {base,changes};
}
function assetHandoff(project: Project, assets: DirectorAssetReading | undefined, artifacts: readonly Version[]): DirectorAssetReading | undefined {
  if (!assets?.phaseId || assets.binding?.projectId !== project.id) return assets;
  const draft = artifacts.find(row => row.id === assets.carryForwardArtifactId && row.projectId === project.id && row.metrics.assetPhaseId === assets.phaseId);
  const edit = draft ? draftCastChanges(draft,artifacts) : null;
  const accepted = artifacts.filter(row => row.projectId === project.id && row.kind === "film.look" && row.key === "" && row.status === "accepted").sort((a,b) => b.version-a.version)[0];
  // A later accepted source/coverage edit need not copy the cast-link metrics.
  // Retain the actual historical acceptance; never rebind the old phase or
  // manufacture current review flags merely because newer planning exists.
  const choices = artifacts.filter(row => row.projectId === project.id && row.kind === "film.look" && row.key === ""
    && (row.status === "accepted" || row.status === "superseded") && row.metrics.assetPhaseId === assets.phaseId && row.metrics.chosenFrom === draft?.id)
    .sort((a,b) => b.version-a.version);
  if (edit && edit.base.id === assets.binding.lookArtifactId && edit.base.contentSha === assets.binding.lookContentSha && edit.base.inputsSha === assets.binding.lookInputsSha
    && accepted && !accepted.stale && directorAssetBindingCurrent(project, assets.binding, edit.base)
    && planningSha(accepted.content) === accepted.contentSha) for (const choice of choices) {
    if (choice.inputsSha !== draft!.inputsSha || planningCanonicalJson({...choice.inputs}) !== planningCanonicalJson({...draft!.inputs})
      || planningSha(choice.content) !== choice.contentSha) continue;
    const chosen = parseFilmLookV1(choice.content), original = parseFilmLookV1(edit.base.content);
    const expected = {...draft!.content as unknown as FilmLookV1,chosen:original.ok ? original.value.chosen : null};
    if (chosen.ok && original.ok && chosen.value.chosen === original.value.chosen && planningCanonicalJson(expected as unknown as PlanningArtifact["content"]) === planningCanonicalJson(choice.content)) {
      if (choice.id !== accepted.id) {
        const current = parseFilmLookV1(accepted.content);
        const priorCast = chosen.value.pitches.find(row => row.letter === chosen.value.chosen)?.cast;
        const currentCast = current.ok ? current.value.pitches.find(row => row.letter === current.value.chosen)?.cast : null;
        if (choice.status !== "superseded" || !choice.decidedAt || choice.decidedBy !== "artist" || accepted.version <= choice.version
          || !current.ok || current.value.chosen !== chosen.value.chosen || !currentCast || !priorCast
          || planningCanonicalJson(currentCast as unknown as PlanningArtifact["content"]) !== planningCanonicalJson(priorCast as unknown as PlanningArtifact["content"])
          || assets.error && assets.error !== "Review and accept this exact Film direction and style before developing its assets.") continue;
        // The reader identifies current candidate bytes even when the original
        // phase binding is superseded. Check those bytes and the frozen source
        // when one exists, not the phase's now-historical boolean review flags.
        const links = draft!.metrics.castLinks;
        if (!assets.cards.length || !assets.cards.every(card => card.officialId && card.selectedConceptId
          && card.candidates.some(candidate => candidate.conceptId === card.selectedConceptId && candidate.status === "completed" && candidate.artSha256
            && (card.kind === "character" ? candidate.artSha256 === card.sourceArtifactSha256 : /^[a-f0-9]{64}$/.test(candidate.artSha256))))
          || !Array.isArray(links) || !links.every(link => {
            if (!object(link) || typeof link.officialId !== "string" || typeof link.sourceArtifactSha256 !== "string") return false;
            const card = assets.cards.find(row => row.cardId === link.cardId && row.kind === "character");
            const frozen = project.castDescriptors?.[link.officialId]?.sourceArtifact;
            return card?.officialId === link.officialId && card.selectedConceptId === link.conceptId && card.sourceArtifactSha256 === link.sourceArtifactSha256
              && (!frozen || frozen.artifactSha256 === link.sourceArtifactSha256);
          })) continue;
      }
      return {...assets,completedHandoff:{artifactId:choice.id,version:choice.version},
        nextStep:artifacts.some(row => row.projectId === project.id && row.kind === "film.design.style" && row.status === "accepted" && !row.stale) ? undefined
          : "Your selected images and reviewed cast links are saved, and the linked direction is accepted. Film style is a separate proposal and artist review; follow the current planning progress or question."};
    }
  }
  if (assets.error) return {...assets,nextStep:`Recorded image choices remain saved. The asset handoff is blocked: ${assets.error}`};
  if (!assets.cards.length || !assets.cards.every(card => card.officialId && card.selectedConceptId && card.reviewed)) return assets;
  const pending = assets.cards.filter(card => card.kind === "character" && !card.castLinked);
  const stale = artifacts.some(row => (row.id === assets.binding?.lookArtifactId || row.id === assets.binding?.styleArtifactId) && row.status === "accepted" && row.stale);
  const saved = "Your selected images and accepted visual direction are saved.";
  const casting = stale ? " Look and Style show stale because their casting inputs changed." : "";
  if (pending.length) return {...assets,nextStep:`${saved}${casting} Confirm the form and story role for ${pending.map(card => card.name).join(" and ")}, then prepare the unaccepted cast draft in the asset review.`};
  if (!assets.carryForwardArtifactId) return {...assets,nextStep:`${saved}${casting} The form and role links are reviewed. Prepare the unaccepted cast draft in the asset review.`};
  if (draft?.status === "draft" && !draft.stale && edit) return {...assets,nextStep:`${saved} Review the unaccepted cast draft's exact identity links. All A/B/C creative words remain unchanged; choosing this new draft is a separate review.`};
  return assets;
}
function explicitPreference(note: string, letter: string, title: string): boolean {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const target = `(?:${escape(title)}|(?:pitch\\s+)?(${escape(letter)})\\b)`;
  const positive = new RegExp(`\\b(?:preference\\s+is|prefers?|preferred\\s+(?:pitch|direction)\\s+is|like|favou?rs?|lean(?:ing)?\\s+towards?)\\s+${target}`,"i");
  return note.split(/\r?\n|[.!?]\s+/).some(clause => {
    const match = positive.exec(clause);
    if (!match) return false;
    if (letter === "A" && match[1] === "a" && !/pitch\s+a$/i.test(match[0])) return false; // "like a painting" is not pitch A.
    const preceding = clause.slice(0,match.index);
    return !/\b(?:not|never|don['’]?t|doesn['’]?t|do\s+not|does\s+not)\s*(?:really\s*)?$/i.test(preceding);
  });
}
function rejectedPreference(note: string, letter: string, title: string): boolean {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const target = `(?:${escape(title)}|(?:pitch\\s+|direction\\s+)?(${escape(letter)})\\b)`;
  const rejected = `\\b(?:no\\s+longer|not\\s+to|don['’]?t|do\\s+not|never)\\s+(?:really\\s+)?(?:prefer|like|favou?r|want)\\s+${target}(?!\\s+(?:concept\\s+)?(?:proofs?|images?|renders?|frames?|videos?|generation)\\b)`;
  const negative = new RegExp(`${rejected}|\\b(?:preference\\s+is|preferred\\s+(?:pitch|direction)\\s+is)\\s+not\\s+${target}`,"i");
  return note.split(/\r?\n|[.!?]\s+/).some(clause => {
    const match = negative.exec(clause);
    if (!match) return false;
    return letter !== "A" || (match[1] ?? match[2]) !== "a" || /(?:pitch|direction)\s+a\b/i.test(match[0]);
  });
}
/**
 * A PASS THE LOOK STEP STARTED, IN THE ARTIST'S WORDS (2026-12-04): the three looks they asked for, the style of the one they
 * chose, and the cast after it. Null for every other pass, which keeps its own words.
 */
function lookPassWords(job: { readonly id: string; readonly stage: string; readonly status: string; readonly error: string | null }, carried: readonly DirectorLookContinuationReading[],
  authorizations: readonly DirectorProofAuthorizationReading[]): string | null {
  const said = (writing: string, done: string, what: string) => job.status === "queued" || job.status === "running" ? writing : job.status === "done" ? done
    : job.status === "cancelled" ? `${what} was stopped before it was finished.` : `${what} could not be written: ${job.error ?? "the pass ended without an answer."}`;
  if (authorizations.some(row => row.framesPerLook !== undefined && row.plannerJobId === job.id)) return said("I'm writing three looks for your film.","Your three looks are ready.","The three looks");
  const style = carried.find(row => row.stylePlanningJobId === job.id);
  if (style) return said(`I'm writing the visual style for ${style.title}.`,`I wrote the visual style for ${style.title}.`,"The visual style");
  return carried.some(row => row.nextPlanningJobId === job.id) && job.stage === "film-design-presence" ? said("I'm working out your cast.","Your cast is ready for you to look at.","Your cast") : null;
}
/** The pictures drawn with the looks, as they go (`authorizeFilmLookPreviews`); null for every other proof authorization. */
function lookPictureWords(row: DirectorProofAuthorizationReading): string | null {
  if (row.framesPerLook === undefined) return null;
  const done = row.completedImages ?? 0, so = row.plannedImages ? `${done} of ${row.plannedImages}` : `${done}`;
  return row.status === "waiting-planner" ? "I'll draw their pictures when the looks are ready."
    : row.status === "completed" ? "The pictures are ready. Choose the look you want."
    : row.status === "cancelled" ? `The looks' pictures were stopped${done ? `; ${so} are drawn` : ""}.`
    : ["authorized","ready","admitting","running"].includes(row.status) ? `Drawing the pictures: ${so} done.`
    : `I couldn't finish the looks' pictures (${so} are drawn). You can still choose a look, or draw them again.`;
}
/** Pure projection of immutable planning versions and the existing board's real proof outputs. */
export function projectDirectorConversation(input: {
  readonly project: Project; readonly messages: readonly DirectorConversationMessage[];
  readonly stages: readonly PlanningStageRow[]; readonly artifacts: readonly Version[];
  readonly authorizations?: readonly DirectorProofAuthorizationReading[]; readonly error?: string | null;
  /** The looks the artist chose, carrying on by themselves, oldest first (`look-continuation-server.ts`). */
  readonly lookContinuations?: readonly DirectorLookContinuationReading[];
  /** The Fix presses carrying on by themselves, oldest first (`fix-loop-server.ts`). */
  readonly fixLoops?: readonly DirectorFixLoopReading[];
  readonly assets?: DirectorAssetReading;
  readonly locationCandidates?: readonly DirectorLocationCandidate[];
  readonly locationWorlds?: NonNullable<DirectorDecisionQuestion["locationChoice"]>["worlds"];
  /** The people and library locations a revision is said through (`revisionNames`); the rest come from the record. */
  readonly revisionNames?: RevisionNames;
}): DirectorConversationSnapshot {
  const {project,artifacts} = input, stages = input.stages.filter(row => row.stage.startsWith("film-") && row.applicable !== false);
  if (!filmPlanningApplies(project)) return {messages:input.messages,question:null,summary:"",state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null}};
  const jobs = [...new Map(stages.flatMap(row => row.keys.flatMap(key => key.jobs)).map(job => [job.id,job])).values()];
  const latest = (kind: string,key: string) => artifacts.filter(row => row.projectId === project.id && row.kind === kind && row.key === key && (row.status === "draft" || row.status === "accepted"))
    .sort((a,b) => b.version-a.version)[0];
  const carried = input.lookContinuations ?? [], chosenLook = artifacts.find(row => row.projectId === project.id && row.kind === "film.look" && row.status === "accepted");
  const carrying = carried.findLast(row => row.status !== "ended" && row.lookContentSha === chosenLook?.contentSha) ?? null;
  /* The Fix press still fixing, for the live block's "Fixing round 2 of up to 4". */
  const fixLoop = (input.fixLoops ?? []).findLast(row => row.status === "fixing") ?? null;
  /*
   * A VISUAL STYLE IS SETTLED WITH THE LOOK (owner, 2026-12-04, on a style review while looks were written: "am I suppose to
   * click it or not"). Choosing a look approves the style written from it, so a style draft asks the artist nothing. The one
   * exception is a change they asked for to a style that is already accepted and current, and not while a look is being
   * written or its style is being settled.
   */
  const styleStands = artifacts.some(row => row.projectId === project.id && row.kind === "film.design.style" && row.status === "accepted" && !row.stale)
    && carrying?.status !== "writing" && carrying?.status !== "accepting" && !jobs.some(job => job.stage === "film-look" && (job.status === "running" || job.status === "queued"));
  const styleChangeAsked = (draft: Version) => styleStands && !carried.some(row => !!row.stylePlanningJobId && row.stylePlanningJobId === draft.planningJobId);
  let question: DirectorDecisionQuestion | null = null;
  for (const stage of [...stages].filter(row => row.stage === "film-notes" || row.stage === "film-look" || textReviewStage(row.stage))
    .sort((a,b) => (a.order ?? 0)-(b.order ?? 0))) {
    for (const key of stage.keys.filter(row => !row.orphaned)) {
      const candidate = latest(stage.kind,key.key);
      if (candidate?.status === "draft" && !candidate.stale && (stage.stage !== "film-design-style" || styleChangeAsked(candidate)) && !jobs.some(job => job.stage === stage.stage && job.key === key.key && (job.status === "running" || job.status === "queued"))) {
        question = questionFor(project.id,stage.stage,candidate,project,key.sceneNumber); break;
      }
    }
    if (question) break;
  }
  const acceptedNotes = artifacts.find(row => row.kind === "film.notes" && row.status === "accepted" && !row.stale);
  if (!question && acceptedNotes && !latest("film.look","") && !jobs.some(job => job.stage === "film-look" && (job.status === "queued" || job.status === "running"))) question = questionFor(project.id,"film-notes",acceptedNotes);
  const revisionOf = revisionReader(project.id,artifacts,stages,jobs,input.revisionNames);
  if (question) {
    const artifact = artifacts.find(row => row.id === question!.binding.artifactId)!;
    question = withLocationChoice(question,artifact,input.locationCandidates ?? [],input.locationWorlds ?? []);
    const revision = revisionOf(artifact);
    if (revision) question = {...question,revision};
    /*
     * A PRESS WAITING FOR ITS PICTURE IS SAID ON THE QUESTION (fix round part 2, finding 3), with what accepting does to it:
     * accept stays the artist's own choice, and accepting drops it (the planning owner does, `droppedKept`). It is named
     * as what it is, a fix, a new take or a refresh (fix round 3, part 2 A).
     */
    const kept = stages.find(row => row.stage === question!.binding.stage)?.keys.find(key => key.key === question!.binding.key)?.waitingRun;
    if (kept) {
      const places = kept.placeNames.length <= 1 ? kept.placeNames.join("") : `${kept.placeNames.slice(0,-1).join(", ")} and ${kept.placeNames.at(-1)}`;
      const what = kept.what ?? "fix";
      const waits = `A ${what} you asked for is waiting for ${places ? `${places}'s ${kept.for === "listing" ? "picture to be listed" : kept.placeNames.length > 1 ? "pictures to be read" : "picture to be read"}` : "its pictures to be read"}; it starts by itself once ${kept.for === "listing" ? "the listing lands" : "the readings land"}.`;
      const consequence = `Accepting this version now drops that ${what}${what === "fix" ? ", which would otherwise correct a version you have accepted" : ""}.`;
      question = {...question,nextStep:`${waits} ${consequence}${question.nextStep ? ` ${question.nextStep}` : ""}`,
        options:question.options.map(option => option.value === "accept" ? {...option,detail:`${option.detail} ${consequence}`} : option)};
    }
    /* What accepting also writes, said before the press (wave 2 PT4). */
    const sceneNumber = stages.find(row => row.stage === question!.binding.stage)?.keys.find(key => key.key === artifact.key)?.sceneNumber;
    const acceptWrites = textReviewStage(question.binding.stage) ? filmAcceptWrites(question.binding.stage,artifact.content,project,{selected:question.locationChoice?.selected ?? null,
      ...(sceneNumber !== undefined ? {sceneNumber} : {})}) : [];
    if (acceptWrites.length) question = {...question,acceptWrites};
    const castEdit = question.binding.stage === "film-look" ? draftCastChanges(artifact,artifacts) : null;
    if (castEdit) question = {...question,title:`Film cast identity links · version ${artifact.version} · your review`,
      reviewSummary:castEdit.changes.map(row => ({label:row.needs,value:`${row.needs} → ${input.assets?.cards.find(card => card.officialId === row.characterId)?.name ?? "selected identity"}; reviewed form: ${row.form}`})),
      nextStep:"All A/B/C creative words are unchanged. Review these exact identity links before choosing this new draft; the existing text planning path then proposes the next required stage. No images are authorized."};
  }
  const derived: DirectorConversationMessage[] = [];
  for (const job of jobs.filter(job => ["queued","running","done","failed","cancelled"].includes(job.status))) {
    const artifact = artifacts.find(row => row.id === job.artifactId);
    const historical = artifact ? latest(artifact.kind,artifact.key)?.id !== artifact.id : jobs.some(other => other.stage === job.stage && other.key === job.key && other.createdAt > job.createdAt);
    /* A Fix press's rounds say what they fixed, in the Director's own words, never "N validation blocks need review"; a later
       round under way says nothing, the round before it having said "fixing the last 3…" (owner, 2026-12-06). */
    const fixing = directorFixLoopJobWords(job.id,job.status === "queued" || job.status === "running",input.fixLoops ?? []);
    if (fixing === null) continue;
    const text = fixing ?? lookPassWords(job,carried,input.authorizations ?? []) ?? (job.status === "queued" || job.status === "running"
      ? job.stage === "film-look" ? job.status === "queued" ? "Your request for three Film directions is queued. The earlier proposals remain available." : "The creative Planner is developing three Film directions from your accepted Notes and recorded guidance. The proposals will appear here for your review."
        : job.status === "queued" ? `${planningStageName(job.stage)} is queued. Its result will appear in this conversation.` : `The creative Planner is working on ${planningStageName(job.stage)}. Its result will appear here for review.`
      : job.status === "done" && artifact
      ? `${job.linkedExisting ? `This pass reused recorded ${planningStageName(job.stage)} version ${artifact.version}; no new planning work ran.` : `The creative Planner finished ${planningStageName(job.stage)}: version ${artifact.version}.${(revision => revision ? ` ${revision.sentence}` : "")(revisionOf(artifact))}`} ${artifact.status === "accepted" ? "This version is accepted." : "The result is a proposal; it has not been accepted."}${blocks(artifact).length ? ` ${blocks(artifact).length} validation blocks need review.` : ""}`
      : job.status === "cancelled" ? `${planningStageName(job.stage)} was cancelled. Its earlier work remains available.`
      : `${planningStageName(job.stage)} failed: ${job.error ?? "No readable result was recorded."} You can request a corrected pass; nothing was accepted.`);
    derived.push(message(`director-planning:${job.id}`,job.updatedAt,text,{kind:"milestone",source:"planner",historical,jobId:job.id,artifactId:artifact?.id ?? null},artifact?.roomPassId));
  }
  for (const artifact of artifacts.filter(row => row.decidedAt && (row.status === "accepted" || row.status === "superseded"))) {
    const stage = stages.find(row => row.kind === artifact.kind);
    if (!stage) continue;
    const milestone = directorAcceptedMilestone(stage.stage,artifact.version,artifact.decidedBy);
    /* The look the artist chose, and the style accepted with it, in their words. */
    const chosen = carried.find(row => row.lookArtifactId === artifact.id), withLook = carried.find(row => row.styleAccepted && row.styleArtifactId === artifact.id);
    derived.push(message(`director-accepted:${artifact.id}`,artifact.decidedAt!,chosen ? `You chose ${chosen.title}.` : withLook ? withLook.status === "next" || withLook.status === "done" ? withLook.text : "Your visual style is ready." : milestone.text,
      {kind:"milestone",source:milestone.source,historical:artifact.status !== "accepted",artifactId:artifact.id},artifact.roomPassId));
  }
  /* A choice that could not carry on, and why; a pass that failed or was stopped has already said it. */
  for (const row of carried.filter(row => row.status === "stopped" && row.reason?.code !== "failed" && row.reason?.code !== "cancelled"))
    derived.push(message(`director-look:${row.continuationId}`,row.updatedAt,row.text,{kind:"milestone",source:"system",historical:row !== carrying,artifactId:row.styleArtifactId}));
  // Keep historical questions recognizable and inert; only the exact current version has callable choices.
  for (const artifact of artifacts.filter(row => row.projectId === project.id && stages.some(stage => stage.kind === row.kind && (stage.stage === "film-look" || stage.stage === "film-notes" || textReviewStage(stage.stage))))) {
    const stageRow = stages.find(stage => stage.kind === artifact.kind)!,stage = stageRow.stage,binding = directorArtifactBinding(project.id,stage,artifact);
    const current = question?.binding.messageId === binding.messageId, look = stage === "film-look" ? parseFilmLookV1(artifact.content) : null;
    if (!current && artifact.status !== "draft") continue;
    const decision = current ? question! : questionFor(project.id,stage,artifact,project,stageRow.keys.find(key => key.key === artifact.key)?.sceneNumber);
    const text = textReviewStage(stage) ? current
      ? `${planningStageName(stage)} version ${artifact.version} is ready for your review. ${decision.blocked ? `Acceptance is waiting: ${decision.options.flatMap(option => option.blockers).join(" ")} What should the Planner change?` : `Would you like to accept this exact proposal or request changes? ${decision.nextStep}`}`
      : `An earlier ${planningStageName(stage)} proposal is history. Review the current version before deciding.` : look?.ok ? [
      `Three Film Pitches, version ${artifact.version}:`, ...look.value.pitches.map((pitch,index) => `${pitch.letter} — ${pitch.title}: ${pitch.logline}${blocks(artifact,index).length ? `\nNeeds correction: ${blocks(artifact,index).join(" ")}` : ""}`),
      current ? decision.blocked ? "These proposals need correction before a choice or automatic proof request can proceed. What should the Planner correct?" : "Which direction would you like to keep, or what should the Planner change?" : "This earlier question is history. Review the current question before deciding.",
    ].join("\n\n") : current ? artifact.status === "accepted" ? `Film Notes version ${artifact.version} is accepted. Ask me to develop three Film directions from these accepted Notes. This queues text proposals for review; no images are generated. Concept proofs remain an optional separate bounded authorization.` : `Film Notes version ${artifact.version} is ready to review. ${blocks(artifact).join(" ")} Would you like to accept this exact reading or request a correction?` : "An earlier Film Notes review is history.";
    const assetQuestion = current && decision.locationChoice ? [
      "This is a location design, not a created or selected Canvas image.",
      decision.locationChoice.selected ? `The selected Canvas location is ${decision.locationChoice.selected.name}${decision.locationChoice.selected.image ? ". Its picture remains subject to your visual review." : "; it has no image yet."}`
        : decision.locationChoice.candidates.length ? `Existing library candidates include ${decision.locationChoice.candidates.slice(0,3).map(row => row.name).join(", ")}. These are text matches; their pictures and geography still need your review. Would you like to reuse one or create a new location from this design?`
          : "Would you like to create a new Canvas location from this design? No image generation is included.",
      decision.blocked ? "The current design findings still need correction before acceptance or new-location creation."
        : !decision.locationChoice.selected ? "Choose an existing location or create the new record before continuing. This does not authorize an image."
          : "Your selection is recorded as a new unaccepted proposal version; acceptance remains a separate decision.",
    ].join(" ") : "";
    derived.push(message(binding.messageId,artifact.createdAt,[text,assetQuestion].filter(Boolean).join("\n\n"),{kind:"decision",source:"planner",historical:!current,artifactId:artifact.id,decision:{...decision,allowedCommands:current ? decision.allowedCommands : []}},artifact.roomPassId));
  }
  const concepts = project.storyboardBoard?.concepts ?? [];
  const currentLook = latest("film.look","");
  const look = currentLook ? parseFilmLookV1(currentLook.content) : null;
  const proofs: DirectorProofReading[] = concepts.filter(row => row.role === "film-pitch" && row.pitchLetter && row.pitchFrameIndex != null).map(row => ({
    conceptId: row.id, letter: row.pitchLetter!, frameIndex: row.pitchFrameIndex!, art: row.art, runId: row.artRunId ?? row.art?.runId ?? row.lastRunId,
    status: row.renderError ? "failed" : row.artRunId && row.artRunId !== row.art?.runId ? "pending" : row.art ? "completed" : "idle", error: row.renderError,
    sourceSha256:row.art?.sourceSha256 ?? null,current:!!(row.art && row.art.sourceSha256 === storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(project.id,row)) && look?.ok && look.value.pitches.some(pitch => pitch.letter === row.pitchLetter && !!pitch.keyFrames[row.pitchFrameIndex!] && filmPitchProofConcept([row],pitch,row.pitchFrameIndex!) !== null)),
  }));
  for (const artifact of artifacts.filter(row => row.kind === "film.look" && row.projectId === project.id)) {
    const edit = draftWordChanges(artifact, artifacts); if (!edit) continue;
    const historical = currentLook?.id !== artifact.id || artifact.status !== "draft";
    const letters = [...new Set(edit.changes.map(frame => frame.letter))];
    const reusable = historical ? [] : proofs.filter(proof => proof.current === true && proof.status === "completed" && letters.includes(proof.letter))
      .filter((proof,index,rows) => rows.findIndex(row => row.letter === proof.letter && row.frameIndex === proof.frameIndex) === index);
    const recordedAuthorization = (input.authorizations ?? []).some(row => row.artifactId === artifact.id && letters.every(letter => row.letters?.includes(letter)));
    const canAuthorize = !historical && !recordedAuthorization && question?.binding.artifactId === artifact.id && question.allowedCommands.includes("authorize-proofs");
    const text = [
      `Film Pitches version ${artifact.version} was saved as an unaccepted draft edit of version ${edit.base.version}. Only these frame instructions changed:`,
      ...edit.changes.map(frame => `${frame.letter}${frame.frameIndex + 1} · ${frame.title}\n${frame.words}`),
      historical ? "This earlier draft is history. Review the current question before deciding."
        : `${reusable.length} existing concept proofs match this draft${reusable.length ? `: ${reusable.map(proof => `${proof.letter}${proof.frameIndex + 1}`).join(", ")}` : ""}. Matching concepts can be reused; this does not accept their images.`,
      "Concept proofs do not qualify character identity, wardrobe, geography or the exact door anchors.",
      "This draft edit queued zero images. Replacement proof generation is not authorized by this edit.",
      ...(recordedAuthorization ? ["A separate proof authorization is already recorded for this draft. Its current progress and results are shown in this conversation."] : []),
      ...(canAuthorize ? [`Proposed limit: up to ${edit.changes.length} new ${letters.join("/")} concept proof images for ${edit.changes.map(frame => `${frame.letter}${frame.frameIndex + 1}`).join(", ")}. Would you authorize that bounded proof budget?`] : []),
    ].join("\n\n");
    derived.push(message(`director-draft-edit:${artifact.id}:${artifact.contentSha}`,artifact.createdAt,text,
      {kind:"milestone",source:"system",historical,artifactId:artifact.id,proofs:reusable}));
  }
  for (const letter of ["A","B","C"] as const) {
    const group = proofs.filter(row => row.letter === letter && (row.status === "completed" || row.status === "failed"));
    if (!group.length) continue;
    const completed = group.filter(row => row.status === "completed" && row.current === true).length;
    const earlier = group.filter(row => row.status === "completed" && row.current !== true).length, failures = group.filter(row => row.status === "failed");
    const stamp = group.map(proof => proof.art?.settledAt ?? concepts.find(row => row.id === proof.conceptId)!.updatedAt).sort().at(-1)!;
    /* Pictures drawn with the looks are that look's own; the words beside a fuller set are unchanged. */
    const withLooks = !failures.length && group.every(row => (input.authorizations ?? []).some(entry => entry.framesPerLook !== undefined && entry.conceptIds?.includes(row.conceptId)));
    derived.push(message(`director-proofs:${letter}:${proofs.filter(row => row.letter === letter).map(row => row.conceptId).sort().join(":")}`,stamp,
      withLooks ? `Look ${letter}'s picture${group.length === 1 ? " is" : "s are"} ready.` : [`${completed} current Pitch ${letter} concept proofs are ready to inspect.${earlier ? ` ${earlier} earlier concept proofs remain preserved in history.` : ""} These images are review material; they do not accept a pitch or a production still.`,...failures.map(proof => `Proof ${proof.frameIndex+1} failed: ${proof.error}`)].join(" "),
      {kind:"proofs",source:"system",proofs:group}));
  }
  for (const authorization of input.authorizations ?? []) {
    const count = `${authorization.usedRuns} of ${authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns} new-image budget committed`,completed = authorization.completedImages ?? 0,reused = authorization.reusedImages ?? 0;
    const progress = authorization.status === "waiting-planner" ? "Your visual development request is waiting for the Planner's three proposals. Images will be admitted only after their current validation succeeds."
      : authorization.status === "authorized" ? "Your bounded proof request is recorded. The Studio is preparing the exact current inputs."
      : authorization.status === "ready" ? "Your authorized proof set is ready for its next guarded image."
      : authorization.status === "admitting" ? "The Studio is admitting the next authorized concept proof."
      : authorization.status === "running" ? "Your authorized concept proof work is underway. Images execute one at a time through the Studio's guarded worker."
      : authorization.status === "completed" || authorization.status === "complete" ? "Your authorized concept proof set is complete and ready to inspect."
      : authorization.status === "cancelled" || authorization.status === "stopped" ? "Your proof authorization is cancelled. No further images will be admitted under it."
      : `The authorized proof work stopped${authorization.error ? `: ${authorization.error}` : ` (${authorization.status})`}. It requires a new explicit decision before any further work.`;
    const stamp = authorization.updatedAt ?? authorization.createdAt;
    if (stamp) derived.push(message(`director-proof-authorization:${authorization.authorizationId}`,stamp,
      lookPictureWords(authorization) ?? `${progress} ${count}; ${completed} completed, ${reused} existing images reused. Pitch and image acceptance remain your decisions.`,
      {kind:"milestone",source:"system",jobId:authorization.activeRunIds?.[0] ?? authorization.plannerJobId ?? null,artifactId:authorization.artifactId ?? null}));
  }
  // A neutral correction does not revoke an earlier preference. An explicit
  // change or rejection does; proof authorization is never a preference.
  let namedGuidance: DirectorConversationSnapshot["state"]["preference"] = null;
  const rejected = new Set<string>();
  if (look?.ok) for (const job of [...jobs].filter(job => job.stage === "film-look" && job.note).sort((a,b) => b.createdAt.localeCompare(a.createdAt))) {
    const preferred = look.value.pitches.filter(pitch => explicitPreference(job.note!,pitch.letter,pitch.title));
    for (const pitch of look.value.pitches) if (rejectedPreference(job.note!,pitch.letter,pitch.title)) rejected.add(pitch.letter);
    if (!preferred.length) continue;
    if (preferred.length === 1 && !rejected.has(preferred[0].letter)) namedGuidance = {
      letter: preferred[0].letter, title: preferred[0].title, jobId: job.id, note: job.note!,
    };
    break;
  }
  const preference = look?.ok && look.value.chosen ? null : namedGuidance;
  const notes = artifacts.find(row => row.kind === "film.notes" && row.status === "accepted");
  const completed = proofs.filter(row => row.status === "completed").length;
  const latestDesignAccepted = [...stages].filter(row => textReviewStage(row.stage)).sort((a,b) => (b.order ?? 0)-(a.order ?? 0))
    .find(row => row.keys.some(key => latest(row.kind,key.key)?.status === "accepted" && !latest(row.kind,key.key)?.stale));
  const assets = assetHandoff(project,input.assets,artifacts);
  const productionShots = [...project.shots].sort((a,b) => a.index-b.index).map(shot => ({
    id:shot.id,index:shot.index,label:shot.label,still:shot.keyframe ?? null,stillRunId:shot.keyframeRunId ?? null,
    clip:shot.clip ?? null,clipRunId:shot.clipRunId ?? null,
  }));
  const stillCount = productionShots.filter(shot => shot.still).length, clipCount = productionShots.filter(shot => shot.clip).length;
  const cut = savedCutReading(project,input.messages);
  const editingAvailable = clipCount>0 || cut.edit.enabled || cut.master!==null || !!cut.sequence;
  const existingFootageOrCut = clipCount>0 || cut.edit.enabled || cut.master!==null || (cut.sequence?.frames ?? 0)>0;
  const production: DirectorProductionReading | undefined = productionShots.length || cut.sequence ? {shots:productionShots,stillCount,clipCount,
    cut,nextStep:editingAvailable ? cutNextStep(cut,clipCount,productionShots.length)
      : stillCount === productionShots.length ? "The opening images are ready to inspect. Which openings need changes before animation? Rendering a saved still instruction does not approve its image. Animation needs a separate bounded authorization."
        : "Some opening images are still missing. Review the current outputs and recorded jobs before authorizing further generation."} : undefined;
  const productionNext = editingAvailable || !question && latestDesignAccepted?.stage === "film-shots" ? production?.nextStep : undefined;
  /* History only when the phase's story identity is not current (`directorAssetBindingCurrent`): a later name or length change is not. */
  const historicalAssetSource = existingFootageOrCut && assets?.error && assets.binding?.projectId===project.id
    && !directorAssetBindingCurrent(project,assets.binding,artifacts.find(row => row.id===assets.binding!.lookArtifactId));
  const assetStep = assets && historicalAssetSource
    ? `Earlier asset-phase history: ${assets.error} Existing footage and the saved cut remain available for review; this earlier source mismatch is not a current editing blocker.`
    : assets?.nextStep ?? "";
  // This is display projection only. Keep the original error, cards and active
  // authorizations intact; a current asset failure must retain its own next step.
  const projectedAssets = assets && historicalAssetSource ? {...assets,historicalSource:true,nextStep:assetStep} : assets;
  if (assets?.nextStep && assets.phaseId) derived.push(message(`director-assets:${assets.phaseId}:next-step`,
    artifacts.find(row => row.id === assets.binding?.styleArtifactId)?.decidedAt ?? project.updatedAt,assetStep,{kind:"milestone",source:"system"}));
  const summary = [production ? `${production.shots.length} production Shots; ${production.stillCount} current opening images; ${production.clipCount} current clips. Image availability does not record artistic approval.` : "",
    cut.sequence ? `Current Editor sequence: ${cut.sequence.name ?? "unavailable"}${cut.sequence.seconds===null ? "" : `, ${cut.sequence.seconds.toFixed(3)} seconds`}; revision ${cut.sequence.revision}; ${cut.sequence.exports.length} provisional sequence exports; ${cut.sequence.releaseApproval==="not-recorded" ? "no release approval recorded for this exact edit" : `the artist ${cut.sequence.releaseApproval} this exact edit's export`}.${cut.sequence.filmComplete ? ` ${filmCompletionReadingWords(cut.sequence.filmComplete,cut.sequence.exports.findLast(row=>row.sourceMatch==="current")?.id)}` : ""}` : "",
    cut.edit.enabled ? `${cut.sequence ? "Legacy Shot cut" : "Saved frame cut"}${cut.edit.seconds===null ? " needs verification" : `: ${cut.edit.seconds.toFixed(3)} seconds at ${cut.edit.fps} fps`}.` : "",
    cut.master ? `${cut.sequence ? "Earlier saved master" : "Saved master"}: ${cut.master.clipCount} clips${cut.master.seconds===null ? "" : `, ${cut.master.seconds.toFixed(3)} seconds`}; ${cut.master.approved ? "release approval recorded" : "release approval pending"}.` : "",
    assetStep,notes ? `Film Notes version ${notes.version} is accepted${notes.stale ? " but its source has changed" : ""}.` : "Film Notes have not been accepted.",
    currentLook ? `Film Pitches version ${currentLook.version} ${currentLook.status === "accepted" ? "is accepted" : "is a proposal"}${blocks(currentLook).length ? ` with ${blocks(currentLook).length} validation blocks` : ""}.` : "No Film Pitches have been recorded.",
    preference ? `${preference.title} (${preference.letter}) is named in your recorded guidance; it is not an accepted choice.` : "",
    completed ? `${completed} existing concept proofs are available to inspect. The proof owner reuses images matching the requested source.` : "No proof images have completed.",
    productionNext ?? (question?.blocked ? `The next step is to correct and review ${planningStageName(question.binding.stage)}.` : question ? `${planningStageName(question.binding.stage)} version ${question.binding.artifactVersion} is waiting for your creative decision in this conversation.`
      : latestDesignAccepted ? `${planningStageName(latestDesignAccepted.stage)} is accepted. ${NEXT_REVIEW_STEP[latestDesignAccepted.stage]}` : ""),
    input.error ?? "",
  ].filter(Boolean).join(" ");
  const merged = new Map<string,DirectorConversationMessage>();
  for (const row of input.messages) merged.set(row.id,{...row,conversation:row.conversation ?? {kind:"reply",source:row.role === "user" ? "artist" : "advisor",historical:row.role === "assistant"}});
  for (const row of derived) merged.set(row.id,row);
  return {messages:[...merged.values()].sort((a,b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id)),question,summary,
    state:{planningStages:stages,artifacts,proofs,proofAuthorizations:input.authorizations ?? [],...(carrying ? {lookContinuation:carrying} : {}),...(fixLoop ? {fixLoop} : {}),
      ...(currentLook && !currentLook.stale ? {lookBinding:directorArtifactBinding(project.id,"film-look",currentLook)} : {}),preference,error:input.error ?? null,...(projectedAssets ? {assets:projectedAssets} : {}),...(production ? {production} : {})}};
}
/** Reuse the canonical asset classification only for the exact inherited source error. */
export function projectDirectorCharacterReferenceHistory(assets: DirectorAssetReading | undefined, reading: DirectorCharacterReferenceReading): DirectorCharacterReferenceReading {
  return assets?.historicalSource && reading.error === assets.error ? {...reading,historicalSource:true} : reading;
}
/**
 * What the media evidence of a reading depends on, with no byte read: the project write (shots, takes, reviews, cut),
 * each current still/clip locator and its Run, those Runs' receipt events (verdicts, outputs) and the quality-review
 * cursors. Computed before an exact reading identifies anything, so a change during that reading moves the next key.
 * A mark that cannot be read is unique, so it never matches and the client reads exactly. Not a cache key: nothing
 * on the server is reused under it.
 */
export async function directorMediaEvidenceKey(project: Project, overrides: Partial<DirectorConversationReadDependencies> = {}): Promise<string> {
  const deps = { ...READS, ...overrides };
  const unreadable = (error: unknown) => `unreadable:${Date.now()}:${Math.random()}:${error instanceof Error ? error.message : String(error)}`;
  const media = [...project.shots].sort((a,b) => a.index-b.index).flatMap(shot => ([["keyframe",shot.keyframe,shot.keyframeRunId],["clip",shot.clip,shot.clipRunId]] as const)
    .flatMap(([stage,ref,runId]) => ref ? [{shotId:shot.id,stage,ref:[ref.type,ref.subfolder ?? "",ref.filename],runId:runId ?? null}] : []));
  let receipts: string, quality: string;
  try { receipts = deps.receiptWatermark([...new Set(media.flatMap(row => row.runId ? [row.runId] : []))].sort()); } catch (error) { receipts = unreadable(error); }
  try { quality = await deps.qualityWatermark(project.id); } catch (error) { quality = unreadable(error); }
  return planningSha(planningJsonValue({schema:"director-media-evidence-key-v1",projectId:project.id,projectUpdatedAt:project.updatedAt,media,
    master:project.finalCut ? {ref:[project.finalCut.ref.type,project.finalCut.ref.subfolder ?? "",project.finalCut.ref.filename],createdAt:project.finalCut.createdAt} : null,
    receipts,quality}));
}
/**
 * A Director-owned specialist pass (a motion draft), not an artist planning stage: registered `internal`, and named
 * `director-*` where the registry has not loaded it. It writes no project record, so it is not a project change.
 */
export function directorInternalPlanningStage(stage: string | null | undefined): boolean {
  return !!stage && (planningPass(stage)?.internal === true || stage.startsWith("director-"));
}
/* A reading's material without the words of a read that failed: a transient error is not a change to the project. */
function withoutReadErrors<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutReadErrors) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "error" && key !== "sourceError").map(([key, entry]) => [key, withoutReadErrors(entry)])) as T;
}
/** GET never admits a job, calls a model, records a milestone or changes a decision. */
export async function readDirectorStateRetrieval(project:Project,snapshot:DirectorConversationSnapshot,
  overrides:Partial<DirectorConversationReadDependencies>={},options:DirectorConversationReadOptions & {readonly evidenceKey?:string}={}):Promise<DirectorStateRetrieval> {
  const deps={...READS,...overrides}, errors:string[]=[], exact=options.mediaEvidence!==false;
  const media=async (shotId:string,stage:"keyframe"|"clip",ref:ComfyRef|null|undefined,runId:string|null|undefined):Promise<DirectorRetrievedMedia|null>=>{
    if (!ref) return null;
    if (!exact) return {ref,runId:runId ?? null,sha256:null,receiptBound:false,verdict:null,error:null,evidence:"omitted"};
    let sha256:string|null=null;
    try {
      const identity=await deps.identify(ref);sha256=identity.sha256;
      if (!runId) return {ref,runId:null,sha256,receiptBound:false,verdict:null,error:"The current media has no recorded Run identity."};
      const receipt=deps.receipt(runId),run=receipt.run;
      const output=receipt.artifacts.outputs.find(row=>row.state==="present" && row.identity?.sha256===sha256
        && row.identity.byteLength===identity.byteLength && row.identity.locator.filename===ref.filename
        && (row.identity.locator.subfolder ?? "")===(ref.subfolder ?? "") && row.identity.locator.type===ref.type);
      const bound=receipt.status==="available" && run?.id===runId && run.projectId===project.id && run.shotId===shotId && run.stage===stage && !!output;
      if (!bound) return {ref,runId,sha256,receiptBound:false,verdict:null,error:"The current bytes do not have an exact project/Shot/Run/output receipt binding."};
      const event=receipt.links["human-verdict"].latestEvent,payload=event && object(event.payload) ? event.payload : null;
      const verdict=event?.state==="present" && event.runId===runId && payload?.artifactSha256===sha256
        && typeof payload.verdict==="string" && typeof payload.actor==="string" && payload.actor.trim()
        ? {eventId:event.eventId,artifactSha256:sha256,verdict:payload.verdict,actor:payload.actor,recordedAt:event.recordedAt,
          note:typeof payload.note==="string" ? payload.note : null} : null;
      return {ref,runId,sha256,receiptBound:true,verdict,error:null};
    } catch(error) {return {ref,runId:runId ?? null,sha256,receiptBound:false,verdict:null,error:error instanceof Error ? error.message : "Current media evidence could not be read."};}
  };
  const shots=await Promise.all([...project.shots].sort((a,b)=>a.index-b.index).map(async shot=>{
    let sourceSha:string|null=null,directionRevision:string|null=null,sourceError:string|null=null,stillPackageId:string|null=null;
    try {const source=createProjectKeyframeArtistSourceSnapshot(project,shot);sourceSha=productionStillAuthorizationSourceSha(source);directionRevision=source.direction.revision;stillPackageId=projectKeyframeArtistPackageFor(source).artifactId;}
    catch(error){sourceError=error instanceof Error ? error.message : "The accepted still source could not be read.";}
    const [still,clip]=await Promise.all([media(shot.id,"keyframe",shot.keyframe,shot.keyframeRunId),media(shot.id,"clip",shot.clip,shot.clipRunId)]);
    // A manual review binds to the clip's bytes; with those unread it is not reported at all.
    const manualReview=exact ? deps.manualClipReview({projectId:project.id,shot,media:clip}) : null;
    const motionPackageId=shot.method==="motion" && resolveMotionEngine(shot.motionEngine,shot.durationSeconds)==="ltx"
      ? resolveRunLtxPackageId({shotPackageId:shot.ltxPackageId,projectPackageId:project.ltxPackageId,projectWeights:project.ltxModelWeights}) : null;
    return {shotId:shot.id,index:shot.index,label:shot.label,sourceSha,directionRevision,sourceError,stillPackageId,motionPackageId,still,clip,
      ...(manualReview ? {manualReview} : {})};
  }));
  const selected=new Set<string>();
  for (const stage of snapshot.state.planningStages) for (const key of stage.keys.filter(row=>!row.orphaned)) {
    if (key.acceptedId) selected.add(key.acceptedId);
    const latest=snapshot.state.artifacts.filter(row=>row.kind===stage.kind && row.key===key.key && ["draft","accepted"].includes(row.status)).sort((a,b)=>b.version-a.version)[0];
    if (latest) selected.add(latest.id);
  }
  const artifacts=snapshot.state.artifacts.filter(row=>selected.has(row.id)).map(row=>({id:row.id,kind:row.kind,key:row.key,version:row.version,
    status:row.status,stale:row.stale,acceptedCurrent:snapshot.state.planningStages.some(stage=>stage.kind===row.kind && stage.keys.some(key=>
      key.key===row.key && key.acceptedId===row.id && !key.orphaned && !key.stale && !key.inputsError)) && row.status==="accepted" && !row.stale && planningSha(row.content)===row.contentSha,
    contentSha:row.contentSha,inputsSha:row.inputsSha})).sort((a,b)=>a.kind.localeCompare(b.kind)||a.key.localeCompare(b.key)||a.version-b.version);
  let jobs:DirectorStateRetrieval["jobs"]=[],jobsRead=false;
  try {const read=deps.jobs(project.id);if(read.error) errors.push(read.error);else {jobsRead=true;jobs=read.jobs.filter(row=>row.projectId===project.id).map(row=>({runId:row.id,shotId:row.shotId,
    kind:row.kind,stage:row.stage,status:row.status,stopRequested:row.stopRequested,startedAt:row.startedAt,updatedAt:row.updatedAt,error:row.lastError}));}}
  catch(error){errors.push(error instanceof Error ? error.message : "Project GPU jobs could not be read.");}
  const projectedPlanningJobs=snapshot.state.planningStages.flatMap(stage=>stage.keys.flatMap(key=>key.jobs));
  let activePlanningJobs: Awaited<ReturnType<typeof readActivePlanningJobsForProjectReadOnly>>["jobs"]=[];
  try {const read=deps.planningJobs(project.id);if(read.error){jobsRead=false;errors.push(read.error);}else activePlanningJobs=read.jobs;}
  catch(error){jobsRead=false;errors.push(error instanceof Error ? error.message : "Project planning jobs could not be read.");}
  // The durable table includes internal jobs hidden from Film acceptance UI;
  // its current row takes precedence over a duplicate stage projection.
  const planningJobs=[...new Map([...projectedPlanningJobs,...activePlanningJobs].map(job=>[job.id,job])).values()];
  jobs=[...jobs,...planningJobs.filter(job=>job.projectId===project.id && ["queued","running"].includes(job.status)).map(job=>({runId:job.id,shotId:null,
    kind:"planning",stage:job.stage,status:job.status,stopRequested:false,startedAt:null,updatedAt:job.updatedAt,error:job.error}))];
  const budgets:DirectorRetrievedBudget[]=[...snapshot.state.proofAuthorizations.map(grant=>({authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha ?? null,scope:"proofs" as const,status:grant.status,
    maxNewRuns:grant.maxNewRuns,effectiveMaxNewRuns:grant.effectiveMaxNewRuns ?? grant.maxNewRuns,usedRuns:grant.usedRuns,
    remainingNewRuns:grant.remainingNewRuns ?? Math.max(0,(grant.effectiveMaxNewRuns ?? grant.maxNewRuns)-grant.usedRuns),
    targets:[grant.artifactId ?? "",...grant.conceptIds ?? []],runIds:[...grant.activeRunIds ?? []],error:grant.error ?? null})),
    ...snapshot.state.assets?.authorizations.map(grant=>({authorizationId:grant.authorizationId,authorizationSha:grant.authorizationSha ?? null,scope:"assets" as const,status:grant.status,
      maxNewRuns:grant.maxNewRuns,effectiveMaxNewRuns:grant.effectiveMaxNewRuns ?? grant.maxNewRuns,usedRuns:grant.usedRuns,
      remainingNewRuns:grant.remainingNewRuns ?? Math.max(0,(grant.effectiveMaxNewRuns ?? grant.maxNewRuns)-grant.usedRuns),
      targets:grant.cards.map(card=>card.cardId),runIds:[...grant.activeRunIds],error:grant.error ?? null})) ?? []];
  let budgetsRead=!snapshot.state.error;
  try {budgets.push(...await deps.productionAuthorizations(project.id));}catch(error){budgetsRead=false;errors.push(error instanceof Error ? error.message : "Production authorizations could not be read.");}
  const hardware=await deps.hardware().catch(error=>({profileId:currentRuntimePolicy().id,profileSource:currentRuntimePolicySource(),arch:null,memoryModel:null,physicalCapacityBytes:null,
    observedAt:null,modelListingReadable:false,memoryPolicy:null,memorySwitch:{available:null,setBy:null,hold:null},packages:[],admission:"not-requested" as const,error:error instanceof Error ? error.message : "Hardware facts could not be read."}));
  let cut=savedCutReading(project,snapshot.messages);
  if (cut.master && !exact) cut={...cut,master:{...cut.master,evidence:"omitted",
    ...(cut.master.sourceMatch==="current" ? {sourceMatch:"unknown" as const,sourceMatchReason:"The exact recorded export plan matches; the current source bytes were not read in this polled reading."} : {})}};
  else if (cut.master) {
    let master={...cut.master};
    try {const identity=await deps.identify(master.ref);master={...master,sha256:identity.sha256,byteLength:identity.byteLength};}
    catch(error){master={...master,error:error instanceof Error ? error.message : "The saved master bytes could not be read."};}
    if(master.sourceMatch==="current") for(const shot of project.shots){
      const observed=shots.find(row=>row.shotId===shot.id)?.clip;
      if(!shot.clipEdit || !observed?.sha256){master={...master,sourceMatch:"unknown",sourceMatchReason:"The exact recorded export plan matches, but current source bytes could not all be verified."};break;}
      if(observed.sha256!==shot.clipEdit.source.sha256){master={...master,sourceMatch:"stale",sourceMatchReason:"A current selected clip's bytes differ from the exact source bound to this master's recorded cut."};break;}
    }
    cut={...cut,master};
  }
  const projectSourceSha=directorStorySourceSha(project);
  const {observedAt:_hardwareObservedAt,...hardwareMaterial}=hardware;
  const material={projectId:project.id,projectSourceSha,artifacts,shots,jobs:jobs.map(({updatedAt:_updatedAt,startedAt:_startedAt,...row})=>row),budgets,jobsRead,budgetsRead,
    hardware:hardwareMaterial,cut,errors,
    savedInputs:project.shots.map(shot=>({id:shot.id,stillDirection:shot.stillDirection ?? null,motionPrompt:shot.motionPrompt ?? null})),
    question:snapshot.question?.binding ?? null,
    // An exact reading's material, and so its sourceSha, is unchanged; a polled one can never digest equal to it.
    ...(exact ? {} : {mediaEvidence:"omitted"})};
  /* THE PROJECT'S OWN RECORDS (wave 2 step 3, review 2026-11-24): the same material less this machine's facts (`hardware`:
     ComfyUI's model listing, the memory policy, the switch hold), every read error's words, the read flags, and the
     Director's own internal specialist passes (a motion draft writes no project record; critic conflict 15). Settling an
     answer compares it (`settleDirectorAnswer`), so an answer is never withheld as "the project records changed" when only
     those moved. `sourceSha` keeps the whole material for the retrieval's other readers and U6. */
  const recordsMaterial={schema:"director-project-records-v1",projectId:project.id,projectSourceSha,artifacts,shots:withoutReadErrors(shots),
    jobs:material.jobs.filter(row=>!directorInternalPlanningStage(row.stage)),budgets:withoutReadErrors(budgets),cut:withoutReadErrors(cut),
    savedInputs:material.savedInputs,question:material.question,...(exact ? {} : {mediaEvidence:"omitted"})};
  return {projectId:project.id,observedAt:new Date().toISOString(),sourceSha:planningSha(planningJsonValue(material)),recordsSha:planningSha(planningJsonValue(recordsMaterial)),
    ...(exact ? {} : {mediaEvidence:"omitted" as const}),...(options.evidenceKey ? {evidenceKey:options.evidenceKey} : {}),projectSourceSha,artifacts,shots,jobs,jobsRead,
    jobScope:"This project's active Film planning and render-stage/render-chain/workflow-package GPU ledger rows; no global idle or guardian admission claim.",budgets,budgetsRead,hardware,cut,errors};
}
export async function readDirectorConversation(project: Project, overrides: Partial<DirectorConversationReadDependencies> = {},
  options: DirectorConversationReadOptions = {}): Promise<DirectorConversationSnapshot> {
  // The planning table and every Film stage key share one project read and one set of input shas (Director defect 6).
  return withPlanningReadScope(() => readConversation(project, overrides, options));
}
async function readConversation(project: Project, overrides: Partial<DirectorConversationReadDependencies>,
  options: DirectorConversationReadOptions): Promise<DirectorConversationSnapshot> {
  const deps = {...READS,...overrides}, messages = await deps.messages(project.id), exact = options.mediaEvidence !== false;
  const story = await readDirectorStory(project, messages);
  const assets = await readDirectorAssets(project.id);
  // The reference reader reads the same asset phase; it gets this reading's copy instead of reading it again.
  const characterReferences = await deps.characterReferences(project.id, {assets: async () => assets}).catch(failure => ({
    projectId: project.id, characters: [], error: failure instanceof Error ? failure.message : "Character-reference evidence could not be read.",
  }));
  const decorate = async (snapshot: DirectorConversationSnapshot): Promise<DirectorConversationSnapshot> => {
    // Before any byte is identified, so a change while this reading runs moves the next reading's key.
    const evidenceKey = await directorMediaEvidenceKey(project, deps);
    // One pass: a still, clip or reference the quality review and the retrieval both read is hashed once.
    const identify = identityReadPass(deps.identify);
    let qualityReview: DirectorQualityReviewReading | null = null, qualityReviewError: string | null = null;
    if (exact) try { qualityReview = await deps.qualityReview(project.id, identify); }
    catch (error) { qualityReviewError = error instanceof Error ? error.message : "The recorded quality review could not be read."; }
    const production = snapshot.state.production;
    const incompleteReview = directorQualityIncompleteHeadline(qualityReview?.report);
    const qualityAdvice = !exact ? null : qualityReviewError ? "The source-grounded quality review is unavailable; no visual qualification can be inferred."
      : qualityReview?.stale ? "The quality review belongs to earlier sources. Ask for a current review before relying on its visual findings."
      : qualityReview && (qualityReview.status === "queued" || qualityReview.status === "running") ? `Quality review ${qualityReview.status}: ${qualityReview.phase}. Review its evidence before visual acceptance or further generation.`
      : qualityReview?.report?.stopped ? `${directorQualityStopHeadline(qualityReview.report)} ${directorQualityStopNext(qualityReview.report)}`
      : qualityReview ? `${incompleteReview ? `${incompleteReview} ` : ""}Quality review ${qualityReview.status}: ${qualityReview.report?.findings.length ?? 0} recorded model findings. ${qualityReview.report && directorQualityInspectedFrames(qualityReview.report).length ? "Review the sampled evidence and current feedback assessments." : "Story coverage only: no visual inspection was performed (0 sampled frames)."} Completion is not artistic acceptance or quality qualification.`
      : production?.clipCount ? "No source-grounded movie quality review is recorded. Ask the Director to review the movie before relying on a technical completion badge." : null;
    // A saved review's currency is judged against the verified current one, which only an exact reading has. The polled
    // reading names each saved review instead of sending it: take 2's 34 saved reviews were 49 of a 50 MB poll, each a
    // copy of one 1.44 MB report (2026-11-19). The client shows the exact reading's projection of the same message.
    const feedbackMessages = !exact ? snapshot.messages.map(omitSavedQualityReport) : snapshot.messages.map(message => {
      const saved = message.conversation?.qualityReview;
      if (!saved?.report || saved.projectId !== project.id) return message;
      const reading = projectDirectorQualityFeedback({ ...saved,
        stale: saved.stale || !qualityReview || saved.sourceSha !== qualityReview.sourceSha || qualityReview.stale });
      return { ...message, conversation: { ...message.conversation!, qualityReview: reading } };
    });
    const projectedReferences = projectDirectorCharacterReferenceHistory(snapshot.state.assets,characterReferences);
    const enriched={...snapshot,messages:feedbackMessages,state:{...snapshot.state,story,assets:snapshot.state.assets ?? assets,characterReferences:projectedReferences,
      ...(exact ? {qualityReview,qualityReviewError} : {}),
      ...(production && exact ? {production:{...production,qualityAdvice,nextStep:directorProductionNextStep(production.nextStep,qualityAdvice,production.cut)}} : {}),
      execution:readDirectorConversationExecution(project.id)}};
    const retrieval=await readDirectorStateRetrieval(project,enriched,{...deps,identify},{mediaEvidence:exact,evidenceKey});
    return {...enriched,state:{...enriched.state,retrieval,
      ...(enriched.state.production && retrieval.cut ? {production:{...enriched.state.production,cut:retrieval.cut}} : {})}};
  };
  if (!filmPlanningApplies(project)) return decorate(projectDirectorConversation({project,messages,stages:[],artifacts:[],assets}));
  let stages: PlanningStageRow[] = [], artifacts: Version[] = [], error: string | null = null;
  try {
    stages = (await deps.table(project.id)).body.stages as PlanningStageRow[];
    const reads = await Promise.all(stages.filter(row => row.stage.startsWith("film-") && row.applicable !== false)
      .flatMap(row => row.keys.map(key => deps.stage(project.id,row.stage,key.key))));
    artifacts = reads.flatMap(read => read.body.versions);
  } catch (failure) { error = failure instanceof Error ? failure.message : "The planning record could not be read."; }
  let authorizations: readonly DirectorProofAuthorizationReading[] = [];
  let lookContinuations: readonly DirectorLookContinuationReading[] = [];
  try { authorizations = await deps.proofAuthorizations(project.id); lookContinuations = await deps.lookContinuations(project.id); }
  catch (failure) { error ??= failure instanceof Error ? failure.message : "Proof authorization records could not be read."; }
  /* A Fix press's rounds; unreadable, its passes keep their own words. */
  let fixLoops: readonly DirectorFixLoopReading[] = [];
  try { fixLoops = await deps.fixLoops?.(project.id) ?? []; } catch { fixLoops = []; }
  /*
   * THE LIBRARIES ARE READ ONLY FOR A QUESTION THAT CARRIES A REVISION (fix round 3, part 2, cost): the conversation is
   * read without them, and again with the names only when its question shows what a version changed. The names are kept
   * while the libraries' change marker stands (`revisionLibraryMarker`).
   */
  const unnamed = projectDirectorConversation({project,messages,stages,artifacts,authorizations,lookContinuations,fixLoops,assets,error});
  const revisionNames = unnamed.question?.revision ? await readRevisionNames(artifacts,deps,overrides) : {};
  const snapshot = Object.keys(revisionNames).length ? projectDirectorConversation({project,messages,stages,artifacts,authorizations,lookContinuations,fixLoops,assets,error,revisionNames}) : unnamed;
  if (snapshot.question?.binding.stage !== "film-design-place") return decorate(snapshot);
  const current = artifacts.find(row => row.id === snapshot.question!.binding.artifactId), place = parseFilmPlaceV1(current?.content);
  if (!current || !place.ok) return decorate(snapshot);
  try {
    const shown = locationsShownByOtherPlaces(artifacts, current.kind, current.key);
    const locations = await deps.locations(), ordered = locationMatches(project,place.value,locations,shown);
    const candidates = await Promise.all(ordered.map(async (location): Promise<DirectorLocationCandidate | null> => {
      try {
        const source = await deps.locationSelection(project,location.id);
        /* What accepting a place bound to it would freeze beside its picture, by the write's own rule (wave 2 PT4). */
        const frozen = project.locationDescriptors?.[location.id];
        const keptViews = source.image ? locationViewsToFreeze(location,frozen?.image ? frozen : {artifactSha256:source.image.sha256,views:frozen?.views,coverage:frozen?.coverage}) : null;
        return {id:location.id,name:location.name,parentId:location.parentId ?? null,description:location.description,image:source.image?.ref ?? null,sourceSha:source.sourceSha256,
          imageSha256:source.image?.sha256 ?? null,byteLength:source.image?.byteLength ?? null,...(keptViews ? {keptViews} : {}),
          reason:shown.has(location.id) ? `Already the picture for ${shown.get(location.id)} in this film, so it is offered after the others. Reusing it shows the same place twice.`
            : source.image ? "Existing library location. Ordered by its name against this place's, then by shared words with the place design and project world; visual fit and connected geography are unconfirmed."
            : "Existing location record with no image. Image generation and visual review are still required."};
      } catch { return null; } // An unreadable source is never offered as a usable picture.
    }));
    return decorate(projectDirectorConversation({project,messages,stages,artifacts,authorizations,lookContinuations,fixLoops,assets,error,revisionNames,locationCandidates:candidates.filter((row): row is DirectorLocationCandidate => row !== null),
      locationWorlds:passageWorldsFirst(locations,artifacts,current.kind,current.key,place.value)}));
  } catch (failure) {
    return decorate(projectDirectorConversation({project,messages,stages,artifacts,authorizations,lookContinuations,fixLoops,assets,revisionNames,error:failure instanceof Error ? failure.message : "The location library could not be read."}));
  }
}

/**
 * THE PEOPLE AND LIBRARY LOCATIONS A REVISION IS SAID THROUGH (fix round, finding 10): the cast by their names, not
 * "Someone in the cast" twice, and a place's library location by its name, never its id. Read only when a recorded
 * version can hold one; an unreadable library names nobody, and the revision then says what kind of thing changed.
 */
async function readRevisionNames(artifacts: readonly Version[], deps: Partial<DirectorConversationReadDependencies>,
  overrides: Partial<DirectorConversationReadDependencies> = {}): Promise<RevisionNames> {
  const kinds = new Set(artifacts.map(row => row.kind)), out: { cast?: Record<string,string>; locations?: Record<string,string> } = {};
  /* The marker speaks for the libraries it marks: a stubbed library without its own marker is read every time. */
  const marked = !!deps.revisionLibraryMarker && (!!overrides.revisionLibraryMarker || !overrides.characters && !overrides.locations);
  const marker = marked ? await deps.revisionLibraryMarker!().catch(() => null) : null;
  const kept = (slot: "cast" | "locations", read: () => Promise<Record<string,string>>): Promise<Record<string,string>> => {
    const held = marker ? REVISION_LIBRARY_MEMO.get(slot) : undefined;
    if (held && held.marker === marker) return Promise.resolve(held.value);
    return read().then(value => { if (marker) REVISION_LIBRARY_MEMO.set(slot,{marker,value}); return value; });
  };
  if (deps.characters && ["film.design.presence","film.blocking","film.shots","film.look","film.notes"].some(kind => kinds.has(kind))) {
    try { out.cast = await kept("cast",async () => Object.fromEntries((await deps.characters!()).map(row => [row.id,row.name]))); } catch { /* said as "a different person" */ }
  }
  if (deps.locations && artifacts.some(row => object(row.content) && typeof row.content.locationId === "string")) {
    try { out.locations = await kept("locations",async () => Object.fromEntries((await deps.locations!()).map(row => [row.id,row.name]))); } catch { /* said as "a different library location" */ }
  }
  return out;
}
/** The names last read from each library, with the change marker they were read under. */
const REVISION_LIBRARY_MEMO = new Map<"cast" | "locations", { readonly marker: string; readonly value: Record<string,string> }>();
export function sameDirectorBinding(a: DirectorDecisionBinding,b: DirectorDecisionBinding): boolean {
  return a.messageId === b.messageId && a.projectId === b.projectId && a.stage === b.stage && a.key === b.key
    && a.artifactId === b.artifactId && a.artifactVersion === b.artifactVersion && a.contentSha === b.contentSha && a.inputsSha === b.inputsSha;
}
function validBinding(raw: unknown): raw is DirectorDecisionBinding {
  if (!object(raw)) return false;
  return ["messageId","projectId","stage","key","artifactId","contentSha","inputsSha"].every(key => typeof raw[key] === "string")
    && Number.isSafeInteger(raw.artifactVersion) && Number(raw.artifactVersion)>0 && /^[a-f0-9]{64}$/.test(String(raw.contentSha)) && /^[a-f0-9]{64}$/.test(String(raw.inputsSha));
}
/** Closed commands only. The conversational model has no execution path. */
export function parseDirectorConversationCommand(raw: unknown): DirectorConversationCommand {
  return parseDirectorEditSequenceCommand(raw) ?? parseDirectorQualityReviewCommand(raw) ?? parseDirectorCutCommand(raw) ?? parseDirectorStillDirectionCommand(raw) ?? parseDirectorBoardProductionCommand(raw) ?? parseDirectorFilmIntakeCommand(raw) ?? parseDirectorCharacterReferenceCommand(raw) ?? parseDirectorMotionCommand(raw) ?? parseDirectorProductionCommand(raw) ?? parseDirectorStoryCommand(raw) ?? parseDirectorAssetCommand(raw) ?? parseDirectorPlanningCommand(raw);
}
function parseDirectorPlanningCommand(raw: unknown): DirectorPlanningCommand {
  if (!object(raw) || typeof raw.kind !== "string") throw new PlanningError("Choose an explicit conversation action.",400);
  const allowed: Record<string,readonly string[]> = {"continue-text-planning":["kind","binding"],"accept-notes":["kind","binding","continueTextPlanning"],"accept-planning":["kind","binding","continueTextPlanning","drawAngles"],"choose-pitch":["kind","binding","choice","continueTextPlanning"],"request-correction":["kind","binding","note","baseArtifactId"],"select-location":["kind","binding","locationId","sourceSha","continueTextPlanning"],"create-location":["kind","binding","parentId","parentSourceSha","continueTextPlanning","drawPlaces"],"authorize-proofs":["kind","binding","letters","maxNewRuns","engine"],"cancel-proofs":["kind","authorizationId"],"continue-from-look":["kind"],"new-looks":["kind"]};
  const fields = allowed[raw.kind];
  if (!fields || Object.keys(raw).some(key => !fields.includes(key))) throw new PlanningError("This conversation action has unsupported or ambiguous fields.",400);
  if (raw.kind === "continue-from-look" || raw.kind === "new-looks") return {kind:raw.kind};
  if (raw.kind === "cancel-proofs") {
    if (typeof raw.authorizationId !== "string" || !raw.authorizationId.trim()) throw new PlanningError("The exact proof authorization is required.",400);
    return {kind:raw.kind,authorizationId:raw.authorizationId};
  }
  if (!validBinding(raw.binding)) throw new PlanningError("The exact question and planning version are required.",400);
  const binding = raw.binding;
  if (raw.kind === "continue-text-planning" && binding.stage === "film-notes") return {kind:raw.kind,binding};
  if (raw.continueTextPlanning !== undefined && typeof raw.continueTextPlanning !== "boolean") throw new PlanningError("continueTextPlanning must be true or false.",400);
  if (raw.kind === "accept-notes") return {kind:raw.kind,binding,...(raw.continueTextPlanning !== undefined ? {continueTextPlanning:raw.continueTextPlanning} : {})};
  if (raw.kind === "accept-planning" && textReviewStage(binding.stage) && (raw.drawAngles === undefined || raw.drawAngles === true && raw.continueTextPlanning === true && binding.stage === "film-design-angles"))
    return {kind:raw.kind,binding,...(raw.continueTextPlanning !== undefined ? {continueTextPlanning:raw.continueTextPlanning} : {}),...(raw.drawAngles === true ? {drawAngles:true as const} : {})};
  if (raw.kind === "choose-pitch" && (raw.choice === "A" || raw.choice === "B" || raw.choice === "C")) return {kind:raw.kind,binding,choice:raw.choice,...(raw.continueTextPlanning !== undefined ? {continueTextPlanning:raw.continueTextPlanning} : {})};
  if (raw.kind === "request-correction" && typeof raw.note === "string" && raw.note.trim() && raw.note.length <= 2000 && (raw.baseArtifactId === undefined || raw.baseArtifactId === null || typeof raw.baseArtifactId === "string" && raw.baseArtifactId.length > 0))
    return {kind:raw.kind,binding,note:raw.note,...(raw.baseArtifactId !== undefined ? {baseArtifactId:raw.baseArtifactId as string | null} : {})};
  if (raw.kind === "select-location" && binding.stage === "film-design-place" && typeof raw.locationId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(raw.locationId)
    && typeof raw.sourceSha === "string" && /^[a-f0-9]{64}$/.test(raw.sourceSha)) return {kind:raw.kind,binding,locationId:raw.locationId,sourceSha:raw.sourceSha,...(raw.continueTextPlanning !== undefined ? {continueTextPlanning:raw.continueTextPlanning} : {})};
  if (raw.kind === "create-location" && binding.stage === "film-design-place" && (raw.drawPlaces === undefined || raw.drawPlaces === true && raw.continueTextPlanning === true) && (raw.parentId === undefined && raw.parentSourceSha === undefined
    || typeof raw.parentId === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(raw.parentId) && typeof raw.parentSourceSha === "string" && /^[a-f0-9]{64}$/.test(raw.parentSourceSha)))
    return {kind:raw.kind,binding,...(raw.parentId === undefined ? {} : {parentId:raw.parentId,parentSourceSha:raw.parentSourceSha as string}),...(raw.continueTextPlanning !== undefined ? {continueTextPlanning:raw.continueTextPlanning} : {}),...(raw.drawPlaces === true ? {drawPlaces:true as const} : {})};
  if (raw.kind === "authorize-proofs" && Array.isArray(raw.letters) && raw.letters.length && raw.letters.length <= 3
    && raw.letters.every(letter => letter === "A" || letter === "B" || letter === "C") && new Set(raw.letters).size === raw.letters.length
    && Number.isSafeInteger(raw.maxNewRuns) && Number(raw.maxNewRuns)>0 && Number(raw.maxNewRuns)<=24
    && (raw.engine === undefined || raw.engine === "flux2-klein" || raw.engine === "flux2-klein-card" || raw.engine === "z-image-turbo")) {
    return {kind:raw.kind,binding,letters:raw.letters as ("A"|"B"|"C")[],maxNewRuns:Number(raw.maxNewRuns),...(raw.engine ? {engine:raw.engine} : {})};
  }
  throw new PlanningError("That conversation action is incomplete or unsupported.",400);
}
export function typedDirectorPlanningCommand(text: string, snapshot: DirectorConversationSnapshot, replyToMessageId?: string,
  context: { readonly project?: Project | null; readonly shotId?: string | null } = {}): DirectorPlanningCommand | null {
  text = directorConversationEntry(text).text;
  /* Two records or two versions in the turn's scope (round 5, I3): one question naming them; nothing is bound or queued. */
  const scopeConflict = directorRequestConflictWords(text);
  if (scopeConflict) throw new PlanningError(scopeConflict, 409);
  const question = snapshot.question;
  const reuseLocation = /^(?:please\s+)?(?:reuse|use)\s+(?:the\s+)?(?:existing\s+)?(?:location\s+)?(.+?)[.!]?$/i.exec(text.trim());
  const createPlace = /^(?:please\s+)?create\s+(?:a\s+)?new\s+location(?:\s+in\s+(.+?))?[.!]?$/i.exec(text.trim());
  if (question?.locationChoice && (reuseLocation || createPlace)) {
    if (!replyToMessageId || replyToMessageId !== question.binding.messageId) throw new PlanningError("Review the current location question before choosing a source.",409);
    if (createPlace) {
      const namedWorld = createPlace[1]?.toLowerCase(), worlds = question.locationChoice.worlds.filter(row => row.name.toLowerCase() === namedWorld);
      if (namedWorld && worlds.length !== 1) throw new PlanningError("Choose one exact existing world from the location question.",409);
      return {kind:"create-location",binding:question.binding,...(worlds.length ? {parentId:worlds[0].id,parentSourceSha:worlds[0].sourceSha} : {})};
    }
    const normalized = reuseLocation![1].toLowerCase().replace(/^the\s+/,""), matching = question.locationChoice.candidates.filter(row => row.id === reuseLocation![1]
      || row.name.toLowerCase().replace(/^the\s+/,"") === normalized);
    if (matching.length === 1) return {kind:"select-location",binding:question.binding,locationId:matching[0].id,sourceSha:matching[0].sourceSha};
    // "Use C" and ordinary creative discussion retain their existing path.
    if (/\blocation\b/i.test(text)) throw new PlanningError("Choose one exact library location shown in the current question.",409);
  }
  const proofAuthorization = /^(?:please\s+)?(?:authorize|generate|draw)\s+([abc](?:\s*,\s*[abc])?(?:\s*(?:,?\s+and\s+|,\s*)[abc])?)\s+(?:concept\s+)?proofs\s*,?\s*(?:with\s+)?(?:at\s+most|up\s+to|a\s+maximum\s+of)\s+(\d{1,2})\s+new\s+images[.!]?$/i.exec(text.trim());
  const choice = /^(?:(?:let['’]?s\s+)?(?:use|choose|pick|accept)\s+(?:pitch\s+)?)?([abc])[.!]?$/i.exec(text.trim());
  const correction = /^(?:(?:(?:i\s+)?(?:like|prefer|use|choose|pick)|let['’]?s\s+use)\s+)?(?:pitch\s+)?([abc])\s*,?\s+but\s+([\s\S]+)$/i.exec(text.trim());
  /* Read in the turn's request clause (`request-head.ts`), as `directorCorrectionAsked` reads it: "On Film shots version 2, fix …"
     and "Could you fix …" are the same "Fix …", so one turn never reaches a different correction path by its scope or courtesy. */
  const revise = /^(?:please\s+)?(?:correct|revise|fix)\b[\s\S]+/i.test(directorRequestHead(text.trim()).request);
  const acceptNotes = /^(?:please\s+)?accept\s+(?:the\s+)?film\s+notes[.!]?$/i.test(text.trim());
  const acceptProposal = /^(?:please\s+)?(?:accept\s+(?:this\s+proposal|(?:the\s+)?film\s+(?:style(?:\s+lock)?|cast|presence|place|props|scene\s+timing|scenes|shots))|yes)[.!]?$/i.test(text.trim());
  const developDirections = /^(?:please\s+)?(?:develop|prepare|propose)\s+(?:the\s+)?(?:three|3|A\/B\/C)\s+Film\s+directions\s+from\s+(?:these|the)\s+accepted\s+(?:Film\s+)?Notes(?:\s+so\s+we\s+can\s+choose\s+the\s+look(?:\s+and\s+(?:generate|draw)\s+[^.!?;\n]+?\s+first)?)?(?:\.\s*Do\s+not\s+generate\s+(?:concept[-\s]+)?proof\s+images)?[.!]?$/i.test(text.trim());
  /* A correction asked in words deploy 211's closed parser did not read ("Change the notes so …", "the pitch B title is wrong"). */
  /* ANY CHANGE REQUEST WHOSE TARGET THE RECORDS DO NOT RESOLVE ASKS ONE BOUND QUESTION BEFORE THE MODEL (round 2, diagnosis
     (e)): a version the stage does not have, a superseded version beside the waiting one, a label several Shots share, an
     unknown Shot, or a Shot with no part said. A question, a considered request or a correction of the Director's guidance
     is not one; a resolved target keeps its path. Only on a Film; nothing is started. */
  const read = directorMessageIntent(text), intentKind = read.kind;
  /* Writing or ideas asked of the Director ("Suggest how the first shot should open") is its reasoning, never a change to resolve. */
  /* …nor is a request another owner reads first: the cut's or a playback change (the Editor, the unsupported reply), or a read
     of a record ("Pull up the exact opening still words for Shot 7": its preview). */
  /* …nor a request whose head is one of the Editor's own verbs (an edit of the cut, the Editor's to resolve or refuse, E4B-05). */
  const creative = read.parts.some(part => part.target === "creative" || part.target === "cut" || part.target === "unsupported" || !!part.editVerb && part.target === "open")
    || /^(?:please\s+)?(?:show|pull\s+up|bring\s+up|open|display|preview|let\s+me\s+see)\b/i.test(text.trim());
  const changeProject = context.project ?? snapshot.project ?? null;
  /* A statement counts only when it says something should change ("isn't right", "should be wider"), never a remark ("shot 3 looks lovely"). */
  /* An acceptance or a choice ("Accept Film Notes version 2") is no change request: its own owners read it. */
  const decisionLed = /^(?:please\s+)?(?:accept|approve|adopt|choose|pick|use|reject|keep|select)\b/i.test(text.trim())
    /* …nor a request to perform an operation, which the operational boundary answers ("Could you render shot 3?"), nor a
       production request with its own owner (a motion draft, a still render, a clip, a quality review). */
    || !!directorOperationalRequest(text, changeProject ? { film: filmPlanningApplies(changeProject), projectName: changeProject.name } : {})
    || directorMotionDraftRequested(text) || directorProductionStillRenderRequested(text) || directorProductionClipAuthorizationRequested(text) || directorQualityReviewRequested(text);
  /*
   * ONE CHANGE VOCABULARY (round 5, I6): a correction led by a change verb the correction did not read before ("Move the
   * harbour scene first in the Film Notes", "Swap shots 3 and 4 in the shot list") is read as a correction where the
   * change-target question reads it: with words beyond its target, and never when the Editor, a creative ask, a production
   * request or a decision owns the turn. Without those words it keeps that question's path below, as before.
   */
  const ask = directorCorrectionAsked(text), extendedAdmitted = !!ask?.extended && ask.content && !creative && !decisionLed;
  const changeAsk = ask && !revise && (!ask.extended || extendedAdmitted) ? ask : null;
  if (!choice && !correction && !revise && !changeAsk && !acceptNotes && !acceptProposal && !proofAuthorization && !developDirections) {
    const project = changeProject;
    const changeSaid = !decisionLed && !creative && (intentKind !== "statement" || /\b(?:should|needs?|isn't|is\s+not|wrong|off|not\s+right|doesn't\s+work|broken|too\s+\w+)\b/i.test(text));
    if (project && filmPlanningApplies(project) && changeSaid && ["request", "edit", "change-elsewhere", "statement", "mixed"].includes(intentKind) && !directorRequestOwnedElsewhere(text.trim())) {
      const clarify = directorChangeTargetClarification({ text, question, questionWords: snapshot.state ? directorCurrentQuestionWords(snapshot) : null, artifacts: snapshot.state?.artifacts ?? [],
        stages: (snapshot.state?.planningStages ?? []).map(row => ({ stage: row.stage, kind: row.kind })), project, focusShotId: context.shotId ?? null });
      if (clarify) throw new PlanningError(clarify, 409);
    }
    return null;
  }
  /*
   * WHICH RECORD A CORRECTION IS ABOUT, READ FROM THE RECORDS BEFORE IT IS BOUND TO THE WAITING QUESTION (#290 P3,
   * `correction-target.ts`). On deploy 211 "Fix shot 3's still: she should face the lake", sent with the Notes question's
   * binding, queued a Planner pass revising the Notes. A correction whose words name a Shot's still or clip, another
   * planning stage, or several records, now gets the server's reply (the record and version it names, or a question naming
   * the candidates; its path and what it changes downstream) and nothing is queued; one naming the waiting question's own
   * stage, or no record at all, keeps the existing path below. Only on a Film, and never for words another fixed answer owns.
   */
  /* A new form that says nothing beyond its target ("Redo shot 2.", "Update the notes when you can") keeps deploy 211's path:
     it never took a binding there, and the advisor's or the model's reply starts nothing (recheck L1). */
  const correcting = (revise || !!changeAsk?.content) && !choice && !correction && !acceptNotes && !acceptProposal && !proofAuthorization && !developDirections;
  const project = context.project ?? snapshot.project ?? null;
  /*
   * #290 P3 recheck HIGH: every correction the waiting question could take is read, whatever its shape (a "Fix …" whose first
   * line asks a question included), so words naming a Shot or another record never take that question's binding. Without
   * the project in hand (a caller reading the snapshot alone) a Shot is still never bound: it is asked about.
   */
  const asked = ask ?? (revise ? { form: "revise" as const, head: "", content: true } : null);
  const resolution: DirectorCorrectionResolution = correcting && asked && (!project || filmPlanningApplies(project)) && !directorRequestOwnedElsewhere(text.trim())
    ? directorCorrectionResolve({ text, ask: asked, question, questionWords: snapshot.state ? directorCurrentQuestionWords(snapshot) : null, artifacts: snapshot.state?.artifacts ?? [],
      stages: (snapshot.state?.planningStages ?? []).map(row => ({ stage: row.stage, kind: row.kind })), project, focusShotId: context.shotId ?? null })
    : { outcome: "none" };
  /* A correction of the Director's own guidance ("Revise your advice: …") corrects no record, the waiting question's included (V1 closeout, C3). */
  if (resolution.outcome === "guidance") return null;
  if (resolution.outcome === "reply") {
    /* S2's clarification keeps its words wherever it reads a version of the waiting question's artifact (its lead decisions stand). */
    if (resolution.about === "stage" && question && replyToMessageId === question.binding.messageId) {
      const refusal = directorStatedPlanningVersionRefusal(snapshot, question.binding, text);
      if (refusal) throw new PlanningError(refusal,409);
    }
    throw new PlanningError(resolution.text,409);
  }
  /* A new correction form naming no record keeps its deploy 211 path; one naming the waiting stage enters like "Revise …". */
  if (changeAsk && (resolution.outcome !== "question" || !changeAsk.content)) return null;
  const revising = revise || !!changeAsk;
  const namedLetter = resolution.outcome === "question" ? resolution.letter : null;
  /*
   * "Fix …", "Correct …" or "Revise …" is a planning correction only as a reply to the current planning question, and
   * only when no other fixed answer owns it (an unsupported operation, a closed ask, a camera move, an inside scene).
   * Otherwise it falls through to its own reply, never this parser's refusal (fix round part 2, finding 5).
   */
  const reviseOnly = revising && !choice && !correction && !acceptNotes && !acceptProposal && !proofAuthorization && !developDirections;
  if (reviseOnly && (!question || !replyToMessageId || directorRequestOwnedElsewhere(text.trim()))) return null;
  /*
   * AN ANSWER TO A PLANNING QUESTION THAT HAS CHANGED GETS ITS OWN FIXED REPLY, NO MODEL (fix round 3, part 2 C): which
   * version it answered, that nothing was queued, and the current question with its presses. A reply to anything that is
   * not a planning question (a story draft waiting: its "Story draft N is unchanged." lead and Revise press) is not one.
   */
  if (question && replyToMessageId && question.binding.messageId !== replyToMessageId) {
    const stale = directorStaleQuestionWords(snapshot, replyToMessageId);
    if (stale) throw new PlanningError(stale,409);
    if (reviseOnly) return null;
  }
  if (!question || !replyToMessageId || question.binding.messageId !== replyToMessageId) throw new PlanningError("That reply does not name the current question. Review the current proposal and answer it again.",409);
  if (developDirections) {
    if (question.binding.stage !== "film-notes" || question.status !== "accepted") throw new PlanningError("Review the exact current accepted Film Notes before developing directions. No image authorization is included.",409);
    return {kind:"continue-text-planning",binding:question.binding};
  }
  if (proofAuthorization) {
    const letters = proofAuthorization[1].split(/\s*(?:,|\band\b)\s*/i).map(letter => letter.trim().toUpperCase()).filter(Boolean);
    return parseDirectorPlanningCommand({kind:"authorize-proofs",binding:question.binding,letters,maxNewRuns:Number(proofAuthorization[2])});
  }
  /* The version a correction's words state is resolved against the records before it is admitted (S2); see
     `directorStatedPlanningVersionRefusal`. A conflict or an unresolved version asks, and nothing is queued. */
  if (correction || revising) {
    const refusal = directorStatedPlanningVersionRefusal(snapshot, question.binding, text);
    if (refusal) throw new PlanningError(refusal,409);
  }
  const pitch = correction?.[1].toUpperCase() ?? namedLetter;
  if (pitch && (question.binding.stage !== "film-look" || !question.options.some(option => option.value === pitch))) throw new PlanningError("That correction names a pitch outside the current question.",409);
  if (correction || revising) return {kind:"request-correction",binding:question.binding,note:text};
  if (acceptNotes && question.binding.stage === "film-notes") return {kind:"accept-notes",binding:question.binding,continueTextPlanning:true};
  if (acceptProposal && textReviewStage(question.binding.stage)) {
    const namedStage = /\bfilm\s+(style(?:\s+lock)?|cast|presence|place|props|scene\s+timing|scenes|blocking|shots)\b/i.exec(text)?.[1].toLowerCase();
    const stages: Record<string,string> = {style:"film-design-style","style lock":"film-design-style",cast:"film-design-presence",presence:"film-design-presence",place:"film-design-place",props:"film-design-props","scene timing":"film-scenes",scenes:"film-scenes",blocking:"film-blocking",shots:"film-shots"};
    if (namedStage && stages[namedStage] !== question.binding.stage) throw new PlanningError("That answer names a different planning stage. Review the current proposal before accepting it.",409);
    return {kind:"accept-planning",binding:question.binding,continueTextPlanning:true};
  }
  if (choice && question.binding.stage === "film-look") return {kind:"choose-pitch",binding:question.binding,choice:choice[1].toUpperCase() as "A"|"B"|"C",continueTextPlanning:true};
  throw new PlanningError("That answer does not match the decision currently waiting.",409);
}
/**
 * The fixed reply to a planning answer whose reply names a planning question other than the current one (a superseded
 * version, or another stage's): the version it answered, that nothing was queued, and the current question by number and
 * in the artist's words, with its own presses. Null when the reply names no planning question (`director-question:`).
 */
export function directorStaleQuestionWords(snapshot: Pick<DirectorConversationSnapshot, "question" | "state">, replyToMessageId: string): string | null {
  const question = snapshot.question, answeredId = /^director-question:([^:]+):/.exec(replyToMessageId)?.[1];
  if (!question || !answeredId || replyToMessageId === question.binding.messageId) return null;
  const stageOf = (kind: string) => snapshot.state.planningStages.find(row => row.kind === kind)?.stage ?? null;
  const said = (stage: string, row: { readonly content?: unknown } | undefined, version: number) => `${planningArtifactName(stage, row)} version ${version}`;
  const answered = snapshot.state.artifacts.find(row => row.id === answeredId), answeredStage = answered ? stageOf(answered.kind) : null;
  const was = answered && answeredStage ? said(answeredStage, answered, answered.version) : "an earlier question";
  const current = said(question.binding.stage, snapshot.state.artifacts.find(row => row.id === question.binding.artifactId), question.binding.artifactVersion);
  const how = questionAnswerWords(question);
  return `That reply answered ${was}, which has changed since: nothing was queued. The current question is ${current}${how ? `: ${how}` : ""}.`;
}
/**
 * The planning question waiting now, as the stale-answer reply above names it: its artifact by number and how it is
 * answered, with its own presses ("The current question is Film notes version 2: press “Accept”, or reply to it with
 * what to change."). Null when no planning question waits. Read by the server-built reply to an operational request no
 * closed command admitted (S1 boundary, `conversation-server.ts`).
 */
export function directorCurrentQuestionWords(snapshot: Pick<DirectorConversationSnapshot, "question" | "state">): string | null {
  const question = snapshot.question;
  if (!question) return null;
  const row = snapshot.state.artifacts.find(artifact => artifact.id === question.binding.artifactId);
  const how = questionAnswerWords(question);
  return `The current question is ${planningArtifactName(question.binding.stage, row)} version ${question.binding.artifactVersion}${how ? `: ${how}` : ""}.`;
}
/** A planning artifact as the card names it, with a place's name ("Film places · The Hall"). */
function planningArtifactName(stage: string, row: { readonly content?: unknown } | undefined): string {
  const place = stage === "film-design-place" && object(row?.content) && typeof row.content.name === "string" && row.content.name.trim() ? ` · ${row.content.name.trim()}` : "";
  return `${planningStageName(stage)}${place}`;
}
/** What the artist can do with the waiting question: its open presses, and a reply when it takes a correction. */
function questionAnswerWords(question: DirectorDecisionQuestion): string {
  const labels = question.blocked ? [] : question.options.filter(option => !option.blockers.length).map(option => `“${option.label}”`);
  const press = labels.length ? `press ${labels.length === 1 ? labels[0] : `${labels.slice(0,-1).join(", ")} or ${labels.at(-1)}`}` : "";
  const reply = question.allowedCommands.includes("request-correction") ? "reply to it with what to change" : "";
  return [press, reply].filter(Boolean).join(", or ");
}
/**
 * THE VERSION THE WORDS STATE, RESOLVED BEFORE A PLANNING COMMAND IS ADMITTED (shared repair S2, 2026-11-26). C2's cell
 * c2-24: Film Notes version 3 waiting, version 2 accepted, the artist typed "Revise the notes version I accepted, not the
 * new draft - …", the composer sent version 3's binding with it, and a correction of version 3 was queued. The words are
 * resolved against the bound artifact's own recorded versions (`stated-version.ts`): a version other than the bound one,
 * another planning artifact by its Film name, any version set aside ("not the new draft", "don't touch version 3"), or a
 * version that matches no record or more than one, is refused here with a clarification naming the versions, and nothing
 * is queued or written. A match, or words that state no version of this artifact, admit the correction exactly as before.
 * Only a correction is read: an accept is the artist's press, and its typed words are what they were on deploy 205.
 * Null admits; a string is the refusal.
 */
export function directorStatedPlanningVersionRefusal(snapshot: Pick<DirectorConversationSnapshot, "question" | "state">, binding: DirectorDecisionBinding,
  words: string): string | null {
  if (!directorStatedVersions(words).length) return null; // no version stated: the command is unchanged
  const artifacts = snapshot.state?.artifacts ?? [], shown = artifacts.find(row => row.id === binding.artifactId);
  const records = (shown ? artifacts.filter(row => row.kind === shown.kind && row.key === shown.key) : [])
    .map(row => ({ id: row.id, version: row.version, status: row.status }));
  const bound = records.find(row => row.id === binding.artifactId) ?? { id: binding.artifactId, version: binding.artifactVersion, status: snapshot.question?.status ?? "draft" };
  const scope = { records, bound, ownNouns: [...directorStageNouns(binding.stage), ...DIRECTOR_PROPOSAL_NOUNS],
    otherNouns: DIRECTOR_FILM_PLANNING_STAGES.filter(stage => stage !== binding.stage).flatMap(directorStageNouns) };
  const question = snapshot.question && sameDirectorBinding(snapshot.question.binding, binding) ? snapshot.question : null;
  const how = question ? questionAnswerWords(question) : "";
  return directorStatedVersionWords(resolveDirectorStatedVersions(words, scope, directorRequestScopedVersions(words)), scope, {
    artifact: planningArtifactName(binding.stage, shown), short: row => `version ${row.version}`, status: row => row.status, waiting: "the question waiting",
    rule: "A correction revises the version its question shows, and reads only that version.",
    next: `This question is about version ${bound.version} only${how ? `: ${how}` : ""}.`,
  });
}
/**
 * The card's Fix press: the note `filmFixNote` composed from the version's findings, sent with that version as its base.
 * LIMIT (review round 3): the press carries no structured marker of its own; the card's Change box sends the same shape
 * (`components/director/film-next-step.tsx`, kind, binding, note and the bound version as base), so the press is known by
 * its note's first line. A typed note that starts with those words skips the grammar; it can still correct only the bound
 * version, so no authority is added.
 */
function directorFixPressNote(command: Extract<DirectorPlanningCommand, {kind:"request-correction"}>): boolean {
  return command.baseArtifactId === command.binding.artifactId && [FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD].some(head => command.note === head || command.note.startsWith(`${head}\n`));
}
export function validateDirectorCommand(projectId: string, snapshot: DirectorConversationSnapshot, command: DirectorPlanningCommand): void {
  /* These name no version: their owner resolves the look and the story notes that stand now, and refuses in words. */
  if (command.kind === "cancel-proofs" || command.kind === "continue-from-look" || command.kind === "new-looks") return;
  if (command.binding.projectId !== projectId) throw new PlanningError("That question belongs to another project.",409);
  if (command.kind === "authorize-proofs") {
    const artifact = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId);
    if (!artifact || artifact.stale || !sameDirectorBinding(command.binding,directorArtifactBinding(projectId,command.binding.stage,artifact))) throw new PlanningError("The proof request's exact source version is stale or unavailable.",409);
    const kind = command.binding.stage === "film-notes" ? "film.notes" : command.binding.stage === "film-look" ? "film.look" : null;
    const current = snapshot.state.artifacts.filter(row => row.kind === kind && row.key === command.binding.key && (row.status === "draft" || row.status === "accepted")).sort((a,b) => b.version-a.version)[0];
    if (!kind || artifact.kind !== kind || current?.id !== artifact.id || kind === "film.notes" && artifact.status !== "accepted") throw new PlanningError("Only the current accepted Notes or current Film Pitches can authorize visual development.",409);
    return; // The existing proof owner validates cast, current inputs and the explicit budget again.
  }
  /* The current looks can be chosen from whatever is being asked (2026-12-04): changing one's mind is not an answer to another question. */
  const looks = command.kind === "choose-pitch" && snapshot.question?.binding.stage !== "film-look" && snapshot.state.lookBinding && sameDirectorBinding(snapshot.state.lookBinding,command.binding)
    ? snapshot.state.artifacts.find(row => row.id === command.binding.artifactId) : null;
  const question = looks ? questionFor(projectId,"film-look",looks) : snapshot.question;
  if (!question || !sameDirectorBinding(question.binding,command.binding) || !question.allowedCommands.includes(command.kind)) throw new PlanningError("The question or its source changed. Review the current version before deciding.",409);
  if (command.kind === "continue-text-planning") {
    const notes = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId);
    if (command.binding.stage !== "film-notes" || question.status !== "accepted" || question.blocked || !notes || notes.projectId !== projectId
      || notes.kind !== "film.notes" || notes.status !== "accepted" || notes.stale || planningSha(notes.content) !== notes.contentSha
      || !sameDirectorBinding(command.binding,directorArtifactBinding(projectId,"film-notes",notes))) throw new PlanningError("The exact current accepted Film Notes are unavailable or changed. No new pass was queued.",409);
  }
  if (command.kind === "choose-pitch") {
    const option = question.options.find(row => row.value === command.choice);
    if (!option) throw new PlanningError("That pitch is not one of this question's choices.",409);
    if (option.blockers.length) throw new PlanningError(`Pitch ${command.choice} needs correction: ${option.blockers.join(" ")}`,409);
  }
  if (command.kind === "accept-notes" && question.blocked) throw new PlanningError("The Film Notes need correction before acceptance.",409);
  /* A correction revises the version its question shows, and only that one; the planning owner checks it again. */
  if (command.kind === "request-correction" && typeof command.baseArtifactId === "string" && command.baseArtifactId !== command.binding.artifactId)
    throw new PlanningError("A correction revises the version its question shows. Review the current version before asking for a change.",409);
  /* And the version its words name is that one (S2): a typed note and a pressed one alike, before anything is queued.
     The card's Fix press is not read: its note is the checks' own findings (`filmFixNote`), and it names its version. */
  if (command.kind === "request-correction" && !directorFixPressNote(command)) {
    const refusal = directorStatedPlanningVersionRefusal(snapshot, command.binding, command.note);
    if (refusal) throw new PlanningError(refusal,409);
  }
  if (command.kind === "accept-planning") {
    const artifact = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId);
    if (!textReviewStage(command.binding.stage) || question.blocked || !artifact || artifact.projectId !== projectId || artifact.status !== "draft" || artifact.stale
      || !sameDirectorBinding(command.binding,directorArtifactBinding(projectId,command.binding.stage,artifact)) || planningSha(artifact.content) !== artifact.contentSha
      || artifact.findings.some(planningFindingStops)) throw new PlanningError("This exact planning proposal needs review or correction before acceptance. No review finding or replacement confirmation is acknowledged automatically.",409);
  }
  if (command.kind === "select-location" || command.kind === "create-location") {
    const artifact = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId), choice = question.locationChoice;
    if (command.binding.stage !== "film-design-place" || !choice || !artifact || artifact.status !== "draft" || artifact.stale || planningSha(artifact.content) !== artifact.contentSha)
      throw new PlanningError("Review the exact current Film location draft before choosing its asset.",409);
    if (command.kind === "select-location" && !choice.candidates.some(row => row.id === command.locationId && row.sourceSha === command.sourceSha))
      throw new PlanningError("That location source was not shown in this question or has changed. Reload its current picture before choosing.",409);
    if (command.kind === "create-location" && (question.blocked || choice.selected && !choice.selected.image || command.parentId && !choice.worlds.some(row => row.id === command.parentId && row.sourceSha === command.parentSourceSha)))
      throw new PlanningError("Correct this design or review the current world before creating a new location. No image budget is implied.",409);
  }
}
export interface DirectorConversationOperationDependencies {
  readonly accept: typeof acceptPlanningStageArtifact;
  readonly correct: typeof queuePlanningRun;
  readonly table: typeof readPlanningStageTable;
  readonly stage?: typeof readPlanningStage;
  /** The Look step's own owner, started under the artist's turn (tests name its planner and its GPU). */
  readonly look?: Partial<FilmLookContinuationDependencies>;
  readonly editLocation?: typeof savePlanningArtistEdit;
  readonly createLocation?: typeof createLocation;
  readonly drawPlaces?: typeof import("./film-place-pictures-server").drawFilmPlacePictures;
  readonly drawAngles?: typeof import("./film-place-pictures-server").drawFilmPlaceAngles;
  readonly placeHomes?: typeof import("@/lib/projects/planning/film-place-home-server").ensureFilmPlaceHomes;
  readonly locations?: typeof listLocations;
  readonly locationSelection?: typeof readFilmLocationSelection;
  readonly project?: typeof getProjectReadOnly;
}
interface TextPlanningContinuation {
  readonly status: "queued" | "waiting";
  readonly stage?: string;
  readonly key?: string;
  /** The key as the planning table names it ("Scene 2", a place's name); a raw key is never said to the artist. */
  readonly label?: string;
  readonly planningJobId?: string;
  readonly reason?: string;
  /** Why it waits, for a caller that carries on by itself: another pass is running; a look's open part; a current draft to review. */
  readonly busy?: true;
  readonly needsCharacter?: true;
  readonly waitingForReview?: true;
}
/** What the hand-off reads of the conversation: the accepted notes and look, and the notes' own jobs. */
type TextPlanningReading = { readonly state: Pick<DirectorConversationSnapshot["state"],"artifacts"|"planningStages"> };
/**
 * The hand-off after a style accepted with its look (`look-continuation-server.ts`): the same one next text pass, read from
 * the planning owner with no conversation open.
 */
export async function continueFilmPlanningAfterStyle(projectId: string, overrides: Partial<DirectorConversationOperationDependencies> = {}): Promise<TextPlanningContinuation> {
  const deps = {accept:acceptPlanningStageArtifact,correct:queuePlanningRun,table:readPlanningStageTable,stage:readPlanningStage,...overrides};
  const planningStages = (await deps.table(projectId)).body.stages as PlanningStageRow[];
  const [notes,looks,styles] = await Promise.all(["film-notes","film-look","film-design-style"].map(async stage => (await deps.stage(projectId,stage,"")).body.versions));
  const style = styles.find(row => row.status === "accepted" && !row.stale);
  if (!style) return {status:"waiting",reason:"The visual style is not accepted."};
  return continueTextPlanning(projectId,{state:{planningStages,artifacts:[...notes,...looks]}},"film-design-presence",{artifact:style},deps);
}
/** One explicit next text pass through the existing owner, never a background execution loop. */
async function continueTextPlanning(projectId: string, snapshot: TextPlanningReading, stage: string,
  acceptance: Pick<Awaited<ReturnType<typeof acceptPlanningStageArtifact>>["body"],"artifact"> & Partial<Pick<Awaited<ReturnType<typeof acceptPlanningStageArtifact>>["body"],"stale"|"projection">>, deps: DirectorConversationOperationDependencies): Promise<TextPlanningContinuation> {
  /* A refused board write is said with its refusal in the reply (`directorProjectionWords`, PT5); here only that it waits. */
  if (acceptance.stale || acceptance.projection?.status === "failed") return {status:"waiting",reason:acceptance.projection?.status === "failed" ? "the accepted proposal's board write needs to be retried first." : "The accepted proposal's inputs changed; review the current inputs before continuing."};
  const allStages = (await deps.table(projectId)).body.stages as PlanningStageRow[];
  const stages = allStages.filter(row => row.applicable !== false && (["film-notes","film-look"].includes(row.stage) || textReviewStage(row.stage))).sort((a,b) => (a.order ?? 0)-(b.order ?? 0));
  if (allStages.some(row => row.keys.some(key => key.jobs.some(job => job.status === "running" || job.status === "queued")))) return {status:"waiting",busy:true,reason:"An existing planning pass is active. Its progress and result remain in this conversation; no duplicate was queued."};
  const index = stages.findIndex(row => row.stage === stage);
  if (index < 0) return {status:"waiting",reason:"The current planning stage is unavailable in the live stage table."};
  let next: { row: PlanningStageRow; key: PlanningStageRow["keys"][number]; again: boolean } | undefined;
  for (const row of stages.slice(index)) {
    const keys = row.keys.filter(key => !key.orphaned);
    if (row.keysError || row.keyed && keys.length === 0) return {status:"waiting",stage:row.stage,
      reason:`${planningStageName(row.stage)} is waiting: ${row.keysError ?? "its upstream has not supplied current planning keys. Resolve its prerequisites before continuing."}`};
    for (const key of keys) {
      if (key.status === "accepted") continue;
      /* A DRAFT WRITTEN FROM INPUTS THAT HAVE SINCE CHANGED ANSWERS NOTHING (owner's first film, 2026-12-04): a style drafted for
         the look before held the new one ("Text planning is waiting: Film style lock is draft."). It is written again, unless
         an accepted version still stands under it. */
      const outdated = key.status === "draft" && key.draftIds.length > 0 && !(await (deps.stage ?? readPlanningStage)(projectId,row.stage,key.key)).body.versions
        .some(version => version.status === "draft" && !version.stale && version.version > (key.acceptedVersion ?? 0));
      if (outdated && key.acceptedId && !key.stale) continue;
      next = {row,key,again:outdated || key.status === "failed" || key.status === "stale" && key.stale}; break;
    }
    if (next) break;
  }
  if (!next) return {status:"waiting",reason:"The current text planning stages are complete. The next production decision remains yours."};
  const {row,key,again} = next;
  if (row.keysError || key.status !== "ready" && !again || key.locked || !again && (key.acceptedId || key.draftIds.length || key.stale) || key.inputsError || key.missingInputs?.length)
    return {status:"waiting",stage:row.stage,key:key.key,...(key.status === "draft" && !again ? {waitingForReview:true} : {}),reason:`${planningStageName(row.stage)}${key.label ? ` · ${key.label}` : ""} is ${key.status}. ${key.inputsError ?? key.missingSummary ?? "Review its current proposal or prerequisites before continuing."}`};
  if (row.stage === "film-design-presence") {
    const project = await getProjectReadOnly(projectId);
    const look = snapshot.state.artifacts.find(artifact => artifact.kind === "film.look" && artifact.status === "accepted" && !artifact.stale);
    const parsed = look ? parseFilmLookV1(look.content) : null;
    const chosen = parsed?.ok ? parsed.value.pitches.find(pitch => pitch.letter === parsed.value.chosen) : null;
    /* AN OPEN NEED WAITS WHETHER OR NOT THE LIBRARY IS CAST (2026-11-16): the cast pass must name exactly the chosen
       pitch's cast and cannot fill a need, so a Run could only come back blocked. The run admission refuses it too. */
    if (project && chosen?.cast.some(member => "needs" in member)) return {status:"waiting",stage:row.stage,needsCharacter:true,
      reason:"Develop and review the new character and location references in this conversation before the Planner assigns the cast. No existing identity will be substituted."};
  }
  const notes = stage === "film-notes" && acceptance.artifact.kind === "film.notes" ? acceptance.artifact
    : snapshot.state.artifacts.find(artifact => artifact.projectId === projectId && artifact.kind === "film.notes" && artifact.status === "accepted" && !artifact.stale);
  const currentNotes = allStages.find(row => row.stage === "film-notes")?.keys.find(key => key.key === notes?.key);
  if (!notes || currentNotes?.acceptedId !== notes.id || currentNotes.stale) return {status:"waiting",reason:"The exact accepted Film Notes are unavailable or changed; no new pass was queued."};
  const guidanceRefs = Object.keys(notes.inputs).filter(ref => ref.startsWith("source.planning-guidance:"));
  let note: string | null = null;
  if (guidanceRefs.length) {
    const source = snapshot.state.planningStages.filter(row => row.stage === "film-notes").flatMap(row => row.keys.flatMap(key => key.jobs))
      .find(job => job.id === notes.planningJobId && job.artifactId === notes.id && job.key === notes.key && job.status === "done");
    const guidance = source ? planningGuidanceInput("film-notes",notes.key,source.note) : null;
    if (guidanceRefs.length !== 1 || !guidance || guidance.ref !== guidanceRefs[0] || notes.inputs[guidance.ref] !== guidance.sha)
      return {status:"waiting",reason:"The accepted Notes' original creative guidance could not be verified. Later correction notes were not reused."};
    note = guidance.text;
  }
  /* A place is written from the picture its look was chosen by (`film-place-home-server.ts`); without one it is written from words, as before. */
  if (row.stage === "film-design-place") try { await (deps.placeHomes ?? (await import("@/lib/projects/planning/film-place-home-server")).ensureFilmPlaceHomes)(projectId); }
    catch (error) { console.error("The film's places were not given their look's pictures",error); }
  const queued = await deps.correct(projectId,row.stage,{key:key.key,note,...(again ? {fresh:true} : {})});
  /* Kept until its picture is listed or its places are read (wave 2 corr-9): it starts by itself, and the reply says so. */
  if (queued.body.planningJobId === null) return {status:"waiting",stage:row.stage,key:key.key,...(key.label ? {label:key.label} : {}),
    reason:`${planningStageName(row.stage)}${key.label ? ` · ${key.label}` : ""} is saved and starts by itself: ${directorPictureWaitWords(queued.body.waiting)}`};
  return {status:"queued",stage:row.stage,key:key.key,...(key.label ? {label:key.label} : {}),planningJobId:queued.body.planningJobId};
}
/**
 * A RUN KEPT UNTIL ITS PICTURES ARE READ, IN PLAIN WORDS (wave 2 corr-9): what it waits for, that the reader waits while
 * the GPU is busy, and that it starts by itself. Said instead of a refusal, so a kept press never reads as one.
 */
export function directorPictureWaitWords(waiting: { readonly for: "listing" | "readings"; readonly placeName: string | null; readonly placeNames: readonly string[] } | undefined): string {
  const names = waiting?.placeNames.length ? waiting.placeNames : waiting?.placeName ? [waiting.placeName] : [];
  const listed = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  if (waiting?.for === "readings") return `${names.length === 1 ? `${listed}'s picture is` : names.length ? `the pictures of ${listed} are` : "its places' pictures are"} being read first; the picture reader waits while the GPU is busy. It starts by itself once ${names.length === 1 ? "the reading lands" : "the readings land"}.`;
  return `${listed ? `${listed}'s picture` : "its picture"} is being listed first; the picture reader waits while the GPU is busy. It starts by itself once the listing lands.`;
}
/** A planning command's result: the reply, the owner's body, the next pass, and pictures it authorized. */
export interface DirectorPlanningCommandResult { text: string; operation: unknown; continuation?: TextPlanningContinuation; previewsAuthorizationId?: string | null; acceptedStyle?: PlanningArtifact | null }
/** A pass this turn queued, for its outcome; one that was already there (a second press) is not claimed again. */
function queuedByThisTurn(began: string, stage: string, planningJobId: string | null, waiting: string): TextPlanningContinuation {
  const job = planningJobId ? getPlanningJob(planningJobId) : null;
  return job && job.createdAt >= began ? {status:"queued",stage,key:job.key,planningJobId:job.id} : {status:"waiting",reason:waiting};
}
/** The chosen look carried on under the artist's turn: what it became, with the pass it queued and the style it accepted. */
async function carryOnFromLook(turn: FilmLookTurn, deps: Partial<FilmLookContinuationDependencies> | undefined) {
  const began = new Date().toISOString(), { carryOnFromFilmLook, filmLookAcceptedStyle } = await import("./look-continuation-server");
  const { row, reading } = await carryOnFromFilmLook(turn,deps);
  return {reading,acceptedStyle:row.styleAcceptedAt && row.styleAcceptedAt >= began ? filmLookAcceptedStyle(row) : null,
    continuation:row.nextPlanningJobId ? queuedByThisTurn(began,row.nextStage ?? "film-design-presence",row.nextPlanningJobId,reading.text)
      : queuedByThisTurn(began,"film-design-style",row.stylePlanningJobId,reading.text)};
}
/**
 * Reuses the artist's production owners; there is no new acceptance mechanism. `turn` is the artist's own recorded turn: what
 * carries on from it later (a chosen look's style, a picture of each look asked for) is authorized by that record alone, so
 * without one nothing is accepted or drawn by itself.
 */
export async function executeDirectorPlanningCommand(projectId: string, snapshot: DirectorConversationSnapshot, command: Exclude<DirectorPlanningCommand,{kind:"authorize-proofs"|"cancel-proofs"}>,
  overrides: Partial<DirectorConversationOperationDependencies> = {}, turn?: Omit<FilmLookTurn,"projectId">): Promise<DirectorPlanningCommandResult> {
  validateDirectorCommand(projectId,snapshot,command);
  const deps = {accept:acceptPlanningStageArtifact,correct:queuePlanningRun,table:readPlanningStageTable,...overrides};
  const artistTurn = turn ? {projectId,...turn} : null;
  if (command.kind === "continue-from-look" || command.kind === "new-looks") {
    if (!artistTurn) throw new PlanningError("This needs your own recorded turn in the conversation.",409);
    if (command.kind === "new-looks") {
      const began = new Date().toISOString(), started = await (await import("./look-continuation-server")).startNewFilmLooks(artistTurn,deps.look);
      return {text:started.text,operation:started,previewsAuthorizationId:started.authorizationId,continuation:queuedByThisTurn(began,"film-look",started.planningJobId,started.text)};
    }
    const {reading,...carried} = await carryOnFromLook(artistTurn,deps.look);
    return {text:reading.text,operation:{look:reading},...carried};
  }
  if (command.kind === "continue-text-planning") {
    const notes = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId)!;
    let continuation: TextPlanningContinuation;
    try { continuation = await continueTextPlanning(projectId,snapshot,"film-notes",{artifact:notes},deps); }
    catch (error) { continuation = {status:"waiting",reason:error instanceof Error ? error.message : "The Film directions could not be queued."}; }
    return {text:continuation.status === "queued"
      ? `I queued three Film directions from accepted Notes version ${notes.version} and their verified original guidance for your review. No image or video job was submitted; the directions will remain unaccepted.`
      : `Text planning is waiting: ${continuation.reason}`,operation:continuation,continuation};
  }
  if (command.kind === "select-location" || command.kind === "create-location") {
    const source = snapshot.state.artifacts.find(row => row.id === command.binding.artifactId)!, content = parseFilmPlaceV1(source.content);
    if (!content.ok) throw new PlanningError(content.error,422);
    const project = await (deps.project ?? getProjectReadOnly)(projectId);
    if (!project) throw new PlanningError("The project no longer exists.",404);
    const readSelection = deps.locationSelection ?? readFilmLocationSelection;
    let locationId: string, created: Location | null = null;
    if (command.kind === "select-location") {
      const current = await readSelection(project,command.locationId);
      if (current.sourceSha256 !== command.sourceSha) throw new PlanningError("The location or its exact image changed after you saw it. Reload and choose again.",409);
      locationId = command.locationId;
    } else {
      if (command.parentId) {
        const world = (await (deps.locations ?? listLocations)()).find(row => row.id === command.parentId && !row.parentId);
        if (!world || locationWorldSha(world) !== command.parentSourceSha) throw new PlanningError("The selected world changed. Review it again before creating this place.",409);
      }
      // The artist explicitly requested this text-only record. No image, pick,
      // adoption, pitch/cast replacement or render authority is inferred.
      created = await (deps.createLocation ?? createLocation)({name:content.value.name,description:content.value.paragraph,...(command.parentId ? {parentId:command.parentId} : {})});
      locationId = created.id;
    }
    const locationSelection = await readSelection(project,locationId);
    try {
      const saved = await (deps.editLocation ?? savePlanningArtistEdit)(projectId,"film-design-place",{mode:"draft",key:command.binding.key,baseArtifactId:source.id,
        content:{...(source.content as Record<string,unknown>),locationId},locationSelection});
      const selected = snapshot.question!.locationChoice!.candidates.find(row => row.id === locationId);
      /*
       * "LOOKS RIGHT · CONTINUE" ON A PLACE IS ONE PRESS (2026-12-04): where the place is kept and the accept are the same
       * decision to a new artist. The linked version is checked first, against its own picture; one that does not pass, or
       * that the accept refuses, stays a draft and is asked about as before.
       */
      const linked = command.continueTextPlanning === true ? saved.body.artifact : null;
      if (linked && linked.status === "draft" && !linked.findings.some(planningFindingStops)) {
        const kept = `${content.value.name} is kept as ${created ? "a new location" : selected!.name} in your library.`;
        let accepted: Awaited<ReturnType<typeof deps.accept>>;
        try { accepted = await deps.accept(projectId,"film-design-place",{artifactId:linked.id}); }
        catch (error) { return {text:`${kept} It is not accepted yet: ${refusalText(error,"read it on the page","Accepting a linked place failed")}`,operation:{...saved.body,createdLocationId:created?.id ?? null}}; }
        let continuation: TextPlanningContinuation;
        try { continuation = await continueTextPlanning(projectId,snapshot,"film-design-place",accepted.body,deps); }
        catch (error) { continuation = {status:"waiting",reason:error instanceof Error ? error.message : "The next text pass could not be queued."}; }
        /* The last place's press says it draws them all (`film-place-pictures-server.ts`); pictures that did not start are offered on the page. */
        let drawn = "";
        if (command.kind === "create-location" && command.drawPlaces === true) {
          const homes = snapshot.state.artifacts.flatMap(row => row.kind === "film.design.place" && row.status === "accepted" && object(row.content) && typeof row.content.locationId === "string" ? [row.content.locationId] : []);
          const pictures = await (deps.drawPlaces ?? (await import("./film-place-pictures-server")).drawFilmPlacePictures)((await deps.table(projectId)).body.stages as PlanningStageRow[],[...homes,locationId]);
          drawn = `${pictures.started ? ` I'm drawing ${pictures.started === 1 ? "its picture" : `your ${pictures.started} places`}.` : ""}${pictures.failed ? ` Some pictures did not start: ${pictures.failed.replace(/[.!]$/,"")}. You can draw them on the page.` : ""}`;
        }
        return {text:`${kept}${drawn}${directorProjectionWords(accepted.body.projection,"film-design-place",accepted.body.droppedKept)} ${continuation.status === "queued"
          ? `Next I'm writing ${continuation.stage === "film-design-place" && filmLookPlaceNames(snapshot.state.artifacts).get(continuation.key ?? "") || continuation.label || planningStageName(continuation.stage!)}.` : `Next: ${continuation.reason}`}`,
        operation:{...accepted.body,createdLocationId:created?.id ?? null},continuation};
      }
      return {text:created ? `I created ${created.name} in Canvas Locations from this exact design and saved its link in a new unaccepted Film place version. It has no image. No GPU job was submitted; generating an image needs its own bounded authorization and visual review.`
        : `I linked ${selected!.name} in a new unaccepted Film place version. The original wording and history are preserved. This selection does not clear design findings or approve geography. Review the draft before acceptance; acceptance adds the exact selected source through the existing References owner.`,operation:{...saved.body,createdLocationId:created?.id ?? null}};
    } catch (error) {
      if (created) throw new PlanningError(`Canvas location ${created.name} (${created.id}) was created, but its Film draft link could not be saved: ${refusalText(error,"source changed","Saving a created location's Film draft link failed")}. The location is preserved; no image was generated.`,409);
      throw error;
    }
  }
  if (command.kind === "request-correction") {
    /*
     * EVERY DIRECTOR CORRECTION REVISES THE VERSION IT IS BOUND TO (wave 2 corr-1, 2026-11-24). Only the card's Fix and
     * Change something named a base; the panel's "Ask the Director" and "Request this correction" and a typed correction
     * sent none, so the planner never saw the version it corrected and planned again from the upstream and the note (the
     * evaluation's P7 and P8: a blocking asked for two exits changed 34 other leaves, a shot list asked about shot 5
     * changed all 10 shots; take 3's defect, fixed then on the card only). The base now defaults to the bound version
     * here, the one owner every path reaches; `validateDirectorCommand` has already refused a stale binding and any
     * other base. `null` is the explicit "revise nothing" of the card's two scene-timing presses, which restructure the
     * timing. A stage that cannot read a version it revises (no revisionPassVersion) takes the change as guidance alone.
     */
    const requested = command.baseArtifactId === null ? undefined : command.baseArtifactId ?? command.binding.artifactId;
    const base = requested !== undefined && planningPass(command.binding.stage)?.revisionPassVersion ? requested : undefined;
    const result = await deps.correct(projectId,command.binding.stage,{key:command.binding.key,note:command.note,fresh:true,...(base !== undefined ? {baseArtifactId:base} : {})});
    /* Kept until its picture is listed or its places are read (wave 2 corr-9): never a refusal, and never said as started. */
    if (result.body.planningJobId === null) return {text:`Not started yet: ${directorPictureWaitWords(result.body.waiting).replace(/It starts by itself once/, "Your fix is saved and starts by itself once")} Nothing was accepted.`,operation:result.body};
    /* What accepting the corrected version would put out of date, read by the staleness owner from the recorded versions (#290 P3). */
    const kind = snapshot.state.planningStages.find(row => row.stage === command.binding.stage)?.kind
      ?? snapshot.state.artifacts.find(row => row.id === command.binding.artifactId)?.kind ?? null;
    const downstream = kind ? ` ${directorPlanningCorrectionConsequence(snapshot.state.artifacts, snapshot.state.planningStages.map(row => ({ stage: row.stage, kind: row.kind })),
      command.binding.stage, kind, command.binding.key)}` : "";
    /*
     * A FIX PRESS FIXES UNTIL CLEAN (owner, 2026-12-06): the checks' findings are the Director's own mistakes, so it says so and
     * carries on by itself in bounded rounds (`fix-loop-server.ts`) under this same turn. Only the card's Fix press, on a version
     * the checks found something on, with the artist's recorded turn; a correction in the artist's own words is one pass.
     */
    const pressed = base !== undefined && artistTurn && textReviewStage(command.binding.stage) && directorFixPressNote(command)
      ? snapshot.state.artifacts.find(row => row.id === base) : undefined;
    const loop = pressed ? (await import("./fix-loop-server")).startDirectorFixLoop({projectId,stage:command.binding.stage,key:command.binding.key,
      requestId:artistTurn!.requestId,userMessageId:artistTurn!.userMessageId,version:pressed,planningJobId:result.body.planningJobId}) : null;
    if (loop) return {text:`${directorFixLoopStartWords(loop.found)}${downstream}`,operation:result.body};
    return {text:(base !== undefined
      ? `I requested a corrected proposal from the Planner with your exact guidance. It revises version ${command.binding.artifactVersion}, which it reads whole. That version remains available; nothing was accepted.`
      : "I requested a corrected proposal from the Planner with your exact guidance. The current proposal remains available; nothing was accepted.") + downstream,operation:result.body};
  }
  const stage = command.kind === "accept-notes" ? "film-notes" : command.kind === "accept-planning" ? command.binding.stage : "film-look";
  const result = await deps.accept(projectId,stage,{artifactId:command.binding.artifactId,...(command.kind === "choose-pitch" ? {choice:command.choice} : {})});
  if ((command.kind === "accept-planning" || command.kind === "accept-notes" || command.kind === "choose-pitch") && command.continueTextPlanning === true) {
    const dropped = result.body.droppedKept ? ` ${result.body.droppedKept}` : "";
    /* Choosing a look also approves the style written from it, then queues the cast (owner, 2026-12-04). */
    if (command.kind === "choose-pitch" && artistTurn) {
      const {reading,...carried} = await carryOnFromLook(artistTurn,deps.look);
      return {text:`You chose ${reading.title}.${dropped} ${reading.status === "writing" ? "I'm writing its visual style, then your cast." : reading.text}`,operation:result.body,...carried};
    }
    let continuation: TextPlanningContinuation;
    try { continuation = await continueTextPlanning(projectId,snapshot,stage,result.body,deps); }
    catch (error) { continuation = {status:"waiting",reason:error instanceof Error ? error.message : "The next text pass could not be queued."}; }
    /* "Looks right, show me three looks" also draws one picture of each (owner, 2026-12-04); the reply says if it could not be arranged. */
    if (command.kind === "accept-notes" && artistTurn && continuation.status === "queued" && continuation.stage === "film-look" && continuation.planningJobId) {
      const drawn = await (await import("./look-continuation-server")).arrangeFilmLookPictures(artistTurn,continuation.planningJobId,deps.look);
      return {text:`That's how I'll read your story.${dropped} I'm writing three looks for it. ${drawn.text}`,operation:result.body,continuation,previewsAuthorizationId:drawn.authorizationId};
    }
    /* The plan's yes says it draws its pictures; what did not start is offered on the page. */
    const pictures = command.kind === "accept-planning" && command.drawAngles === true ? await (deps.drawAngles ?? (await import("./film-place-pictures-server")).drawFilmPlaceAngles)(snapshot.state.artifacts.map(row =>
      row.id === command.binding.artifactId ? {...row,status:"accepted" as const,stale:false} : row.kind === "film.design.angles" && row.status === "accepted" ? {...row,status:"superseded" as const} : row)) : null;
    const drawn = pictures ? `${pictures.started ? ` I'm drawing ${pictures.started} new picture${pictures.started === 1 ? "" : "s"} of your places.` : ""}${pictures.failed ? ` Some pictures did not start: ${pictures.failed.replace(/[.!]$/,"")}. You can draw them on the page.` : ""}` : "";
    /* The version the accept recorded (wave 2 PT5, the critic's Choose-A gap): choosing a pitch writes a new version, and the
       reply named the draft's. And what the acceptance wrote, or that its board write was refused, with the retry. */
    return {text:`${planningStageName(stage)} version ${acceptedVersion(result.body,command.binding.artifactVersion)} is accepted through the existing artist gate.${directorProjectionWords(result.body.projection,stage,result.body.droppedKept)}${drawn} ${continuation.status === "queued"
      ? `I queued ${planningStageName(continuation.stage!)}${continuation.label ? ` · ${continuation.label}` : ""} for your review using the accepted Notes and their verified original guidance. ${pictures?.started ? "The" : "No image or video job was submitted, and the"} next proposal will remain unaccepted.`
      : `Text planning is waiting: ${continuation.reason}`}`,operation:result.body,continuation};
  }
  /* The version the accept recorded, read from its result (S1, failure class 4); the binding's only when the result says none. */
  return {text:command.kind === "accept-notes" ? `Your exact Film Notes version ${acceptedVersion(result.body,command.binding.artifactVersion)} is accepted.${directorProjectionWords(result.body.projection,stage,result.body.droppedKept)} The next planning stage can now use that reading.` : command.kind === "accept-planning"
    ? `${planningStageName(stage)} version ${acceptedVersion(result.body,command.binding.artifactVersion)} is accepted through the existing artist gate.${directorProjectionWords(result.body.projection,stage,result.body.droppedKept)} ${NEXT_REVIEW_STEP[stage]}`
    : `Pitch ${command.choice} is accepted through the existing artist decision gate.${directorProjectionWords(result.body.projection,stage,result.body.droppedKept)} No proof image or production still was accepted.`,operation:result.body};
}
/** The version an accept recorded, read from its own result; the binding's when the result does not say. */
function acceptedVersion(body: { readonly artifact?: { readonly version?: unknown } | null } | null | undefined, fallback: number): number {
  const version = body?.artifact?.version;
  return typeof version === "number" && Number.isSafeInteger(version) && version > 0 ? version : fallback;
}
/**
 * WHAT THE ACCEPTANCE WROTE, OR THAT ITS BOARD WRITE WAS REFUSED (wave 2 PT5; fix round part 2, finding 7). The
 * Director's accept reply named the stage and version only and never read `projection`. Its writes, read from the
 * projection itself; a refusal in its own words (the owner keeps raw records in the log); and the retry the artist can
 * really make: the Director refuses to accept a version that is no longer a draft, so the retry is the stage card's own
 * "Write onto the board again" under Director planning. A fix that was waiting for its picture and is dropped by this
 * acceptance is said too.
 */
export function directorProjectionWords(projection: { readonly status?: string; readonly writes?: readonly string[]; readonly refusal?: string; readonly error?: string } | null | undefined,
  stage?: string, droppedKept?: string | null): string {
  const kept = droppedKept ? ` ${droppedKept}` : "";
  if (!projection) return kept;
  if (projection.status === "failed") {
    const refusal = (projection.refusal ?? "the board write could not be completed").trim().replace(/[.!]$/, "");
    return ` It was not written onto the board: ${refusal}. To try the write once more, press “Write onto the board again” on ${stage ? planningStageName(stage) : "this stage"} under Director planning.${kept}`;
  }
  return (projection.status === "done" && projection.writes?.length ? ` ${projection.writes.join(" ")}` : "") + kept;
}
