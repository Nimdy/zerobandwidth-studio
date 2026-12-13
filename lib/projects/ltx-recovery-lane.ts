import { shotClipRequestSeconds } from "@/lib/projects/film-clip-handle";
import { ltx25TakeSeconds, resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { keyframeFitNotice, keyframeFitPlan } from "@/lib/comfy/keyframe-fit";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import { resolveLtxPackageId, type LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { ltxShotPackageMetadata } from "@/lib/projects/ltx-shot-configuration";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";
import type { Project, RenderLane, Shot } from "@/lib/projects/types";

/**
 * The LTX 2.5 lane's contract. Structurally different from 2.3, not merely
 * renumbered: geometry, take length and frame rate are DECLARED SLOTS here, so
 * the producer's values really are submitted to the graph. The 2.3 notice —
 * "they were not submitted as graph changes" — is false on this lane, and telling
 * a producer their duration was ignored when it was honoured is worse than saying
 * nothing.
 *
 * `frames` AND `durationSeconds` are both intentionally absent: the graph derives
 * its own 8n+1 count from duration x fps (ComfyMathExpression#1013), and the
 * duration itself is a producer-set slot. Stating either here would assert a
 * fixed take on the one lane whose entire premise is that the take is not fixed.
 */
export const LTX25_GRAPH_CONTRACT = Object.freeze({
  templateId: "ltx25-i2v",
  width: 960,
  height: 544,
  fps: 24,
  audio: "template-owned joint audio",
  negativePrompt: "producer-set",
  promptMaxCharacters: PROMPT_TEXT_MAX_LENGTH,
  mutableSlots: [
    "prompt",
    "negativePrompt",
    "referenceImage",
    "seed",
    "width",
    "height",
    "durationSeconds",
    "fps",
    "keyframeStrength",
    "inputCompression",
    "referenceLongestSide",
    "outputPrefix",
  ] as const,
});

export type LtxReferenceGraphContract = Omit<typeof LTX25_GRAPH_CONTRACT, "templateId" | "width" | "height" | "fps" | "mutableSlots"> & {
  templateId: LtxPackageId;
  width: number;
  height: number;
  fps: number;
  mutableSlots: readonly string[];
  /** Optional for callers retaining the historical single-stage defaults. */
  samplingStages?: number;
  outputFrameRateMultiplier?: number;
  outputFps?: number;
  negativePromptEffect?: ReturnType<typeof ltxShotPackageMetadata>["negativePromptEffect"];
};

export interface LtxRecoveryBlocker {
  field: string;
  message: string;
}

export interface RecoveryRenderLaneDecision {
  lane?: RenderLane;
  blockers: LtxRecoveryBlocker[];
  contract?: LtxReferenceGraphContract;
  notice: string | null;
}

function isResolvedLtxClip(stage: "keyframe" | "clip", shot: Shot): boolean {
  return (
    stage === "clip" &&
    shot.method !== "lipsync" &&
    resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx"
  );
}

/**
 * What the producer is told about this Run, per package.
 *
 * The 2.3 text was written when the graph owned everything, and it kept being
 * logged verbatim for 2.5 Runs — claiming a fixed-size, fixed-length take and that the
 * producer's duration "was not submitted as a graph change", on a Run that
 * rendered 6.04s at 960x512 from exactly that duration. Every clause was false.
 */
function referenceNotice(shot: Shot, contract: LtxReferenceGraphContract): string {
  const take = ltx25TakeSeconds(shotClipRequestSeconds(shot));
  // What the latent keeps of a start frame at the shot's own proportions. A
  // package-rendered keyframe is shot.width x shot.height by construction, so
  // this is the floor of the loss for EVERY take on this lane — invisible until
  // now, because the crop happens inside LTXVImgToVideoInplace.
  const canvasFit = keyframeFitPlan({
    sourceWidth: shot.width,
    sourceHeight: shot.height,
    latentWidth: contract.width,
    latentHeight: contract.height,
  });
  const fitSentence = keyframeFitNotice(canvasFit);
  const rate = contract.outputFps !== undefined && contract.outputFps !== contract.fps
    ? `${contract.fps}fps generation, ${contract.outputFps}fps output`
    : `${contract.fps}fps`;
  return (
    `LTX 2.5 renders this take from your settings: ${contract.width}×${contract.height} ` +
    `(scaled from the ${shot.width}×${shot.height} canvas to the render budget), ` +
    `${take}s at ${rate}, joint audio. The graph derives its own frame count ` +
    `from that length. The sampler ladder is package-owned. ${contract.negativePromptEffect?.explanation ?? ""}` +
    (fitSentence ? ` ${fitSentence}` : "")
  );
}

/** Controls from the managed pipeline that cannot enter the four-slot baseline. */
/**
 * Settings the guarded lane genuinely cannot honour.
 *
 * This list had EIGHT entries. Six of them refused a producer control purely
 * because the 2.3 graph had four mutable slots and no slot to put the value in —
 * and every one of those is now a declared 2.5 slot the lane binds:
 *
 *   dimensions      refused every 9:16 and 1:1 project outright, telling the
 *                   producer to "use WAN" — a paused engine that 409s, so the
 *                   remedy was a dead end. width/height are slots (node 1016).
 *   negativeOverride  "the reference template's negative prompt is not a declared
 *                   slot" — it is, at node 1008, and is now bound.
 *   renderQuality   "selects a different managed graph" — there is no other graph.
 *                   Picking anything but draft in the wizard bricked the project.
 *   continuity      refused Continuous Journey, which this lane already executes
 *                   (render-job-server calls prepareJourneyReference on it).
 *   cameraMove / promptEnhance / ltxProse / ltxAudio
 *                   all only ever fed composeShotPrompt, which the guarded lane
 *                   never calls, and their editors are hidden behind the paused
 *                   legacy-motion flag — so a producer could be blocked by a value
 *                   they could not see or reach.
 *
 * What remains are the two structural facts: this lane renders clips, and it does
 * not do lip-sync. Those are checked by the caller, not here.
 */
function referenceBlockers(_project: Project, _shot: Shot): LtxRecoveryBlocker[] {
  return [];
}

/**
 * Server-owned recovery routing. An absent lane is never permission to enter
 * the legacy LTX builder: every resolved LTX clip becomes the guarded lane.
 */
export function decideRecoveryRenderLane(input: {
  project: Project;
  shot: Shot;
  stage: "keyframe" | "clip";
  requestedLane?: RenderLane;
}): RecoveryRenderLaneDecision {
  const explicitReference = input.requestedLane === "ltx-template-reference";
  const reference = explicitReference || isResolvedLtxClip(input.stage, input.shot);
  if (!reference) return { lane: undefined, blockers: [], notice: null };

  const blockers: LtxRecoveryBlocker[] = [];
  if (input.stage !== "clip") {
    blockers.push({
      field: "stage",
      message: "The LTX template reference lane only renders clips.",
    });
  }
  if (input.shot.method === "lipsync") {
    blockers.push({
      field: "method",
      message: "The LTX template reference lane does not support lip-sync shots.",
    });
  }
  blockers.push(...referenceBlockers(input.project, input.shot));

  const packageId = resolveLtxPackageId({
    shotPackageId: input.shot.ltxPackageId,
    projectPackageId: input.project.ltxPackageId,
    projectWeights: input.project.ltxModelWeights,
  });
  const render = ltxClipDims(input.shot.width, input.shot.height, resolveLtxTargetPixels({
    pinnedBudgetId: input.shot.ltxRenderBudgetId,
    projectBudgetId: input.project.ltxRenderBudgetId,
  }));
  // Display metadata only. Execution evidence remains the frozen Run and its
  // receipt; this response neither changes nor reconstructs their hashed bytes.
  const packageMetadata = ltxShotPackageMetadata(packageId);
  const contract: LtxReferenceGraphContract = {
    ...LTX25_GRAPH_CONTRACT,
    ...packageMetadata,
    templateId: packageId,
    width: render.width,
    height: render.height,
    fps: input.shot.fps,
    outputFps: input.shot.fps * packageMetadata.outputFrameRateMultiplier,
  };

  return {
    lane: "ltx-template-reference",
    blockers,
    // Describe this admission. The exported constant retains the historic
    // single-stage template defaults; it is not the selected Run's package.
    contract,
    notice: referenceNotice(input.shot, contract),
  };
}

/** Final-boundary assertion used after the durable job has chosen its lane. */
export function assertRecoveryRenderLane(input: {
  project: Project;
  shot: Shot;
  stage: "keyframe" | "clip";
  requestedLane?: RenderLane;
}): RecoveryRenderLaneDecision {
  const decision = decideRecoveryRenderLane(input);
  if (
    decision.lane === "ltx-template-reference" &&
    input.requestedLane !== "ltx-template-reference"
  ) {
    throw new Error(
      "Recovery policy refused the legacy LTX builder: this clip must use the guarded untouched-template lane.",
    );
  }
  if (decision.blockers.length > 0) {
    throw new Error(
      `Untouched LTX reference lane refused unsupported settings: ${decision.blockers
        .map((blocker) => `${blocker.field}: ${blocker.message}`)
        .join(" ")}`,
    );
  }
  return decision;
}
