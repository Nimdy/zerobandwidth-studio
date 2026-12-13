import "server-only";
import { shotClipRequestSeconds } from "@/lib/projects/film-clip-handle";

import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { LTX_A2V_PACKAGE_ID, LTX_BRIDGE_PACKAGE_ID, LTX_INGREDIENTS_PACKAGE_ID, LTX_MSR_PACKAGE_ID, LTX_MSR_TWO_STAGE_PACKAGE_ID, LTX_PACKAGE_LABELS, LTX_TWO_STAGE_ADAPTER_PACKAGE_ID, LTX_TWO_STAGE_PACKAGE_ID,
  ltxPackageLane, ltxPackageHardwareRefusal, type LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { filmShotAdapterLine, filmShotRecordedAdapter } from "@/lib/projects/film-adapter-lane";
import { filmRecordedAdapterRefusal } from "@/lib/projects/film-adapter-lane-server";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { adapterLoraName, promptCarriesTrigger } from "@/lib/adapters/adapter-registry";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { ltx25Frames, ltx25TakeSeconds, resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { resolveRunLtxPackageId } from "@/lib/projects/ltx-run-package";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { resolvePromptAuthorshipEvidence } from "@/lib/projects/prompt-authorship-evidence-server";
import { resolvedLtxMotionPrompt, type LtxReferenceJobSnapshotV3 } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { resolveNegative } from "@/lib/projects/presets";
import { shouldUseJourneyHandoff } from "@/lib/continuity/plan";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { motionPromptRefusal } from "@/lib/projects/motion-prompt-policy";
import type { Project } from "@/lib/projects/types";
import { directorConversationEntry } from "./production-intent";
import { motionSeedOf } from "@/lib/projects/shot-seeds";

export interface DirectorMotionTestBinding {
  readonly messageId: string;
  readonly proposalSha: string;
  readonly shotId: string;
}
type Execution = Pick<LtxReferenceJobSnapshotV3, "rawPrompt" | "seed" | "sourceKeyframe" | "sourceKeyframeIdentity" | "negativePrompt" | "craft" | "outputPrefix" | "method" | "motionEngine" | "timeline">;
/**
 * WHICH SEED A PROPOSED TAKE USES (r11, owner directive: "another take" must actually mean another take). Absent, the Shot's
 * own seed, exactly as before. "reproduce": the seed of the take being reproduced. "variation": a newly drawn seed, shown in
 * the proposal and committed to its shas, so the authorized Run is exactly the one reviewed. The Shot's own seed is never
 * changed by either: the Run carries the proposal's seed and its receipt records it.
 */
/**
 * WHICH MOTION LANES A CONVERSATION CAN PREPARE A TAKE ON (owner, 2026-12-01: "the Director needs to reach the same
 * supported generation capabilities that the artist can access through Advanced"). A proposal binds every input the
 * authorized Run executes by its sha, so a lane is offered here only when the proposal binds all of them: the plain
 * two-stage lane, and the trained-adapter lane (the same inputs plus the Shot's recorded adapter, bound below and
 * checked again at admission). A lane whose Run freezes inputs the proposal does not bind (an end frame, reference
 * images, a reference sheet, audio) is refused with that reason, never rendered on another lane. Re-animate in Motion
 * renders every lane through the same owner.
 */
export const DIRECTOR_MOTION_PROPOSAL_LANES: readonly LtxPackageId[] = Object.freeze([LTX_TWO_STAGE_PACKAGE_ID, LTX_TWO_STAGE_ADAPTER_PACKAGE_ID]);
export function directorMotionProposalLaneRefusal(packageId: LtxPackageId): string | null {
  const lane = ltxPackageLane(packageId);
  if ((DIRECTOR_MOTION_PROPOSAL_LANES as readonly string[]).includes(lane)) return null;
  const label = LTX_PACKAGE_LABELS[packageId as keyof typeof LTX_PACKAGE_LABELS] ?? "another motion lane";
  const needs = lane === LTX_BRIDGE_PACKAGE_ID ? "its end frame"
    : lane === LTX_MSR_PACKAGE_ID || lane === LTX_MSR_TWO_STAGE_PACKAGE_ID ? "its reference images"
    : lane === LTX_INGREDIENTS_PACKAGE_ID ? "its reference sheet"
    : lane === LTX_A2V_PACKAGE_ID ? "its audio" : null;
  return needs ? `it animates with ${label}, whose take also depends on ${needs}, which a proposal from this conversation does not bind yet`
    : `it animates with ${label}, which this conversation does not prepare takes for yet`;
}
/** The trained adapter a proposal binds, exactly as admission freezes it into the Run's evidence (`render-job-server.ts`). */
export interface DirectorMotionProposalAdapter { readonly sha256: string; readonly byteLength: number; readonly loraName: string; readonly strength: number; readonly subject: string; readonly trigger: string }
export interface DirectorMotionSeedChoice { readonly choice: "reproduce" | "variation"; readonly seed: number; readonly previousSeed: number | null }
/** The existing owner's authorization sentence (`directorProductionClipAuthorizationRequested`), sent by the proposal's own button
 *  together with its exact binding (r11): the artist presses, the owner re-checks the proposal, its shas and the Shot. */
export const DIRECTOR_MOTION_TEST_AUTHORIZE_TEXT = "Authorize one run for this proposed motion test.";
export function directorMotionSeedChoiceOf(proposal: Pick<DirectorMotionTestProposal, "seedChoice"> | null | undefined): DirectorMotionSeedChoice | null {
  const row = proposal?.seedChoice;
  return row && (row.choice === "reproduce" || row.choice === "variation") && Number.isSafeInteger(row.seed) ? row : null;
}
export interface DirectorMotionTestProposal {
  readonly schema: "director-motion-test-proposal-v1";
  readonly projectId: string;
  readonly shotId: string;
  readonly shotIndex: number;
  readonly label: string;
  readonly sourceSha: string;
  readonly proposalSha: string;
  readonly maxNewRuns: 1;
  /** r11: the seed choice this proposal was made with; absent on a proposal that uses the Shot's own seed. */
  readonly seedChoice?: DirectorMotionSeedChoice;
  readonly source: {
    readonly openingRunId: string | null;
    readonly stillDirectionSha256: string;
    readonly castMemberIds: readonly string[];
    readonly promptAuthorship: Awaited<ReturnType<typeof resolvePromptAuthorshipEvidence>>;
    readonly motionPromptSha256: string;
    readonly execution: Execution;
    /** 2026-12-01: the trained adapter a take on the adapter lane renders with; absent on every other lane (their shas are unchanged). */
    readonly adapter?: DirectorMotionProposalAdapter;
    readonly workflow: {
      readonly packageId: string;
      readonly rawSha256: string;
      readonly graphSha256: string;
      readonly hardwareProfileId: string;
      readonly width: number;
      readonly height: number;
      readonly fps: number;
      readonly requestedSeconds: number;
      readonly encodedFrames: number;
      readonly stage2Seed: number;
    };
  };
}
export function parseDirectorMotionTestBinding(value: unknown): DirectorMotionTestBinding | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return Object.keys(row).sort().join() === "messageId,proposalSha,shotId" && typeof row.messageId === "string" && row.messageId.length > 0
    && typeof row.shotId === "string" && row.shotId.length > 0 && typeof row.proposalSha === "string" && /^[a-f0-9]{64}$/.test(row.proposalSha)
    ? { messageId: row.messageId, proposalSha: row.proposalSha, shotId: row.shotId } : null;
}
export function directorMotionTestProposalRequested(text: string): boolean {
  text=directorConversationEntry(text).text;
  return !/\b(?:don't|do not|never)\s+(?:prepare|show|propose)\b/i.test(text.replace(/[‘’]/g,"'"))
    && /^(?:please\s+)?(?:prepare|show|propose)\b/i.test(text.trim()) && /\b(?:bounded|one[- ]run|single[- ]run)\b/i.test(text)
    && /\b(?:motion|animation|clip)\s+(?:test|pilot|proposal)\b/i.test(text);
}
/** Read the exact saved source; no candidate issuance, grant, Run, staging or GPU work. */
export async function readDirectorMotionTestProposal(project: Project, shotId: string, seedChoice: DirectorMotionSeedChoice | null = null): Promise<DirectorMotionTestProposal> {
  const shot = project.shots.find(row => row.id === shotId);
  if (!shot) throw new PlanningError("Select the exact Shot in this project before preparing its motion test.",404);
  if (!shot.keyframe || !shot.motionPrompt?.trim()) throw new PlanningError("A current opening image and saved motion instruction are required before a motion test can be proposed.",409);
  const profileId = currentRuntimePolicy().id;
  if (profileId !== "dgx-spark") throw new PlanningError("Conversational motion tests are currently qualified only on DGX Spark. No work was dispatched to another host.",409);
  const packageId = resolveRunLtxPackageId({shotPackageId:shot.ltxPackageId,projectPackageId:project.ltxPackageId,projectWeights:project.ltxModelWeights});
  const refusal = ltxPackageHardwareRefusal(packageId,profileId);
  if (refusal) throw new PlanningError(refusal,409);
  /* Said plainly, with the one condition that holds; the conditions are the admission owner's, and nothing is substituted. */
  const why = directorMotionProposalLaneRefusal(packageId)
    ?? (shot.method !== "motion" || resolveMotionEngine(shot.motionEngine,shot.durationSeconds) !== "ltx" ? "it is not animated by LTX from its opening still"
    : shot.ingredientsReferenceSheet ? "it uses a reference sheet" : shot.voiceLine ? "it speaks a line" : shouldUseJourneyHandoff(project,shot) ? "it continues the previous Shot's clip" : null);
  if (why) {
    throw new PlanningError(`I can't prepare a take for Shot ${shot.index} from this conversation: ${why}. Nothing was prepared. New variation in Motion renders it, or ask me to revise its opening still or its motion words.`,409);
  }
  const motion = resolvedLtxMotionPrompt(shot), invalid = validatePromptText(motion,"executable") ?? motionPromptRefusal(motion);
  if (invalid) throw new PlanningError(invalid,409);
  /* THE TRAINED ADAPTER, checked as admission checks it and bound as admission freezes it: the Shot's recorded adapter
     (never one looked up afresh), still available, its trigger in the words. Nothing is added to the words. */
  let adapter: DirectorMotionProposalAdapter | null = null;
  if (ltxPackageLane(packageId) === LTX_TWO_STAGE_ADAPTER_PACKAGE_ID) {
    const recorded = filmShotRecordedAdapter(shot);
    if (!recorded) throw new PlanningError(`Shot ${shot.index} is on the trained-adapter lane, but its motion words were not composed for a trained adapter, so no take is prepared. Propose the shot again so the Director composes them.`,409);
    const refusal = filmRecordedAdapterRefusal(recorded);
    if (refusal) throw new PlanningError(`${refusal} Shot ${shot.index}'s motion words name ${recorded.subject} by “${recorded.trigger}”, so no take is prepared without that adapter.`,409);
    if (!promptCarriesTrigger(motion, recorded.trigger)) throw new PlanningError(`Shot ${shot.index}'s motion words no longer carry “${recorded.trigger}”, the trigger ${recorded.subject}'s adapter answers to, so no take is prepared; nothing adds it.`,409);
    const live = readAdapter(recorded.sha256)!;
    adapter = { sha256: live.sha256, byteLength: live.byteLength, loraName: adapterLoraName(live.sha256), strength: recorded.strength, subject: live.subject, trigger: live.trigger };
  }
  const [opening, authorship, graph] = await Promise.all([
    identifyLocalArtifact(shot.keyframe),
    resolvePromptAuthorshipEvidence(project.id,{id:shot.id,prompt:motion,promptAuthorship:shot.promptAuthorship}),
    readWorkflowCatalogSource(packageId),
  ]);
  const targetPixels = resolveLtxTargetPixels({pinnedBudgetId:shot.ltxRenderBudgetId,projectBudgetId:project.ltxRenderBudgetId});
  const seconds = ltx25TakeSeconds(shotClipRequestSeconds(shot)), dims = ltxClipDims(shot.width,shot.height,targetPixels);
  const parsed = graph.parsed as Record<string,{class_type?:string;inputs?:Record<string,unknown>}>;
  const stage2Seed = parsed["1109"]?.inputs?.noise_seed;
  if (!Number.isSafeInteger(stage2Seed)) throw new PlanningError("The selected two-stage package does not expose its pinned stage-2 seed.",409);
  const source: DirectorMotionTestProposal["source"] = {
    openingRunId:shot.keyframeRunId ?? null, stillDirectionSha256:stableJsonSha256(shot.stillDirection ?? null),castMemberIds:[...(shot.castMemberIds ?? [])],
    promptAuthorship:authorship,motionPromptSha256:sha256Hex(motion),
    execution:{rawPrompt:motion,seed:seedChoice?.seed ?? motionSeedOf(shot),sourceKeyframe:{...shot.keyframe},sourceKeyframeIdentity:opening,
      negativePrompt:shot.useProjectNegative ? resolveNegative(project.negativePreset,project.customNegative) : shot.negativeOverride,
      ...(shot.ltxKeyframeStrength != null || shot.ltxInputCompression != null || shot.ltxSpeed != null ? {craft:{
        ...(shot.ltxKeyframeStrength != null ? {keyframeStrength:shot.ltxKeyframeStrength} : {}),
        ...(shot.ltxInputCompression != null ? {inputCompression:shot.ltxInputCompression} : {}),
        ...(shot.ltxSpeed != null ? {speed:shot.ltxSpeed} : {}),
      }} : {}),outputPrefix:ltxReferenceOutputPrefix(project,shot),method:shot.method,motionEngine:shot.motionEngine ?? null,
      timeline:{width:shot.width,height:shot.height,fps:shot.fps,requestedDurationSeconds:shotClipRequestSeconds(shot),targetPixels}},
    workflow:{packageId,rawSha256:graph.rawSha256,graphSha256:graph.structuralSha256,hardwareProfileId:profileId,...dims,fps:shot.fps,
      requestedSeconds:seconds,encodedFrames:ltx25Frames(seconds,shot.fps),stage2Seed:stage2Seed as number},
    ...(adapter ? { adapter } : {}),
  };
  const identity = {schema:"director-motion-test-proposal-v1" as const,projectId:project.id,shotId:shot.id,shotIndex:shot.index,label:shot.label,
    sourceSha:stableJsonSha256(source),source,maxNewRuns:1 as const,...(seedChoice ? {seedChoice} : {})};
  return {...identity,proposalSha:stableJsonSha256(identity)};
}
/** Compare the executable snapshot independently before the store commits a new Run. */
export function assertDirectorMotionTestSnapshot(proposal:DirectorMotionTestProposal,snapshot:LtxReferenceJobSnapshotV3):void {
  const execution:Execution = {rawPrompt:snapshot.rawPrompt,seed:snapshot.seed,sourceKeyframe:snapshot.sourceKeyframe,sourceKeyframeIdentity:snapshot.sourceKeyframeIdentity,
    negativePrompt:snapshot.negativePrompt,...(snapshot.craft ? {craft:snapshot.craft} : {}),outputPrefix:snapshot.outputPrefix,method:snapshot.method,motionEngine:snapshot.motionEngine,timeline:snapshot.timeline};
  const workflow=snapshot.intent.runEvidence.currentInputs.workflowPackage;
  if (stableJsonSha256(execution)!==stableJsonSha256(proposal.source.execution) || workflow.artifactId!==proposal.source.workflow.packageId
    || workflow.revisionId!==`${proposal.source.workflow.packageId}@sha256:${proposal.source.workflow.rawSha256}`
    || stableJsonSha256(snapshot.intent.runEvidence.promptAuthorship)!==stableJsonSha256(proposal.source.promptAuthorship)
    || !sameAdapter(proposal.source.adapter ?? null, snapshot.intent.runEvidence.currentInputs.adapter ?? null)) {
    throw new PlanningError("The exact proposed motion inputs changed during admission. No replacement Run was authorized.",409);
  }
}
/** The adapter the proposal bound, against the one admission froze: both absent, or the same bytes, LoRA, strength and trigger. */
function sameAdapter(bound: DirectorMotionProposalAdapter | null, frozen: { readonly sha256: string; readonly byteLength: number; readonly loraName: string; readonly strength: number; readonly subject: string; readonly trigger: string } | null): boolean {
  if (!bound || !frozen) return !bound && !frozen;
  return bound.sha256 === frozen.sha256 && bound.byteLength === frozen.byteLength && bound.loraName === frozen.loraName && bound.strength === frozen.strength
    && bound.subject === frozen.subject && bound.trigger === frozen.trigger;
}
export function motionTestProposalText(proposal:DirectorMotionTestProposal):string {
  return `${motionTestProposalBaseText(proposal)}${seedChoiceText(proposal)}`;
}
function seedChoiceText(proposal:DirectorMotionTestProposal):string {
  const choice=directorMotionSeedChoiceOf(proposal);
  if(!choice)return "";
  return choice.choice==="variation"
    ? `\n\nThis is a new variation: seed ${choice.seed} was drawn for it${choice.previousSeed!==null ? ` (the current take used seed ${choice.previousSeed})` : ""}. The opening image and the saved motion instruction stay as they are, and the current take is kept.`
    : `\n\nThis reproduces the current take: the same seed ${choice.seed} and the same inputs. The current take is kept.`;
}
function motionTestProposalBaseText(proposal:DirectorMotionTestProposal):string {
  const w=proposal.source.workflow,e=proposal.source.execution;
  const a=proposal.source.adapter;
  return `Proposed Shot ${proposal.shotIndex} — ${proposal.label}: one new LTX motion Run on DGX Spark, ${w.packageId}${a ? `, with the trained adapter ${filmShotAdapterLine({ sha256: a.sha256, subject: a.subject, trigger: a.trigger, strength: a.strength })}` : ""}, ${w.width}×${w.height}, ${w.fps} fps, ${w.requestedSeconds} seconds requested (${w.encodedFrames} encoded frames). Seed ${e.seed}; stage 2 ${w.stage2Seed}. Opening Run ${proposal.source.openingRunId ?? "unrecorded"}, image SHA ${e.sourceKeyframeIdentity.sha256}. Exact saved motion: ${e.rawPrompt}\n\nThis proposal supplies no GPU allowance or artistic acceptance. Authorize one Run for this proposed test when you want it executed; no variants or automatic replacement retries are included.`;
}
