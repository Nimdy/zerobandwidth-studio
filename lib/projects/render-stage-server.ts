import "server-only";
import {
  ComfyError,
  queuePrompt,
  queuePromptWithId,
  queueTemplatePrompt,
} from "@/lib/comfy/client";
import {
  prepareEngine,
  type EngineFamily,
  type PrepareEngineOptions,
  type PreparedEngine,
} from "@/lib/projects/model-residency";
import { getTemplate } from "@/lib/comfy/templates";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import {
  buildLtxReference,
  ltxReferenceSheetInputName,
} from "@/lib/comfy/ltx-reference-lane";
import {
  assertWorkflowModelDependenciesCurrent,
  assertWorkflowModelDependencyVerificationMatchesManifest,
  type WorkflowModelDependencyVerification,
} from "@/lib/comfy/workflow-model-dependencies";
import type { TemplateParityReceipt } from "@/lib/comfy/template-parity";
import { buildKeyframe, buildQwenKeyframe } from "@/lib/comfy/pipeline-builder";
import { buildSheetPanels, sheetCastDescriptor } from "@/lib/projects/ingredients-plan";
import {
  composeReferenceSheet,
  type ComposedReferenceSheet,
} from "@/lib/projects/reference-sheet";
import { getLocation } from "@/lib/projects/location-store";
import { ltxClipDims, promoteToInput } from "@/lib/comfy/comfy-io";
import { ltxTwoStageGeometryRefusal } from "@/lib/comfy/clip-dims";
import { ltxSingleStageBudgetRefusal } from "@/lib/projects/ltx-render-budget";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import {
  LTX_TWO_STAGE_PACKAGE_ID,
  ltxPackageIsTwoStage,
  ltxPackageUsesMsrReferences,
  ltxPackageUsesReferenceSheet,
  ltxPackageUsesReferenceOnly,
  ltxPackageHardwareRefusal,
  ltxPackageUsesSparkBf16Weights,
  ltxPackageBindsAdapter,
} from "@/lib/comfy/ltx-package-selection";
import { resolveRunLtxPackageId } from "@/lib/projects/ltx-run-package";
import { composeShotAdapterModelManifest } from "@/lib/projects/ltx-shot-adapter-manifest-server";
import { currentRuntimePolicy, SPARK_LTX_BF16_MIN_FREE_BYTES } from "@/lib/system/hardware/profiles";
import { ltx25Frames, ltx25TakeSeconds } from "@/lib/comfy/ltx-timing";
import { commitOwnedRenderPatch, getProject } from "@/lib/projects/store";
import {
  composeShotPrompt,
  shotCastCharacterIds,
  shotCharacterId,
  shotCharacterSnapshot,
} from "@/lib/projects/prompt";
import { verifiedCharacterSourceArtifact } from "@/lib/projects/character-source-server";
import { beginStage } from "@/lib/projects/render-result";
import { applyContract } from "@/lib/comfy/prompt-contracts";
import { logActivity } from "@/lib/projects/activity";
import { slugify } from "@/lib/utils";
import { emitTrace } from "@/lib/trace/runtime";
import { recordRenderWorkflow, telemetryDeadLetter, markAttemptColdStart, latestAttemptId } from "@/lib/qa/intelligence";
import { recordLtxReferencePreparation } from "@/lib/receipts/ltx-reference";
import type { RenderLane } from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import { assertRecoveryRenderLane } from "@/lib/projects/ltx-recovery-lane";
import { validatePromptText } from "@/lib/projects/prompt-text";
import {
  ltxReferenceSnapshotDivergence,
  resolvedLtxMotionPrompt,
  type LtxReferenceJobSnapshot,
} from "@/lib/projects/ltx-reference-snapshot";
import { assertLtxReferenceArtifactIdentity, prepareLtxMsrReferenceNames } from "@/lib/projects/ltx-reference-source-server";
import { UNPACKAGED_GENERATION_ENABLED, UNPACKAGED_GENERATION_PAUSED_MESSAGE } from "@/lib/recovery/authority";

export type RenderStageName = "keyframe" | "clip";

export class RenderStageError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "RenderStageError";
    this.status = status;
  }
}

/** Losing a worker fence leaves recovery to the durable Run, not a failed Shot. */
export class RenderWorkerDetachedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderWorkerDetachedError";
  }
}

export function renderStageErrorStatus(error: unknown): number {
  if (error instanceof RenderStageError) return error.status;
  if (error instanceof ComfyError) return error.status;
  return 500;
}

export function renderStageErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Failed to queue render.";
}

/**
 * WHAT THE SHOT CLIP LANE ASKS THE GUARDIAN FOR, in one place. The call site
 * in `queueRenderStage` sits behind `assertWorkflowModelDependenciesCurrent`,
 * which hashes the real multi-gigabyte weights, so no test can reach it; these
 * exact options are driven through the real `prepareEngine` instead
 * (tests/comfy-memory-policy-switch-guardian.test.mjs).
 *
 *   - A clip: the guardian releases the planner brain before the 22B loads (D6).
 *   - THE OPT-IN TO A MEMORY-MODE SWITCH (DGX Spark), with the Run's job id.
 *     Only the GPU worker calls this lane, holding the heavy slot with nothing
 *     submitted, so the guardian may restart ComfyUI: INTO d0 for a pinned
 *     BF16 clip (--gpu-only OOM-killed ComfyUI at load three times; d0
 *     completed every time), and back to studio for an INT8 clip after a d0
 *     the Cockpit set. Until 2026-09-26 this lane opted in for the return
 *     only, because it could not settle a prompt a ComfyUI killed mid-clip had
 *     accepted, so a clip lost under d0's thin margin would have held its row,
 *     the heavy slot, d0 and the planner for good. It settles such a prompt as
 *     lost now (`lib/projects/accepted-prompt-absence.ts`), and a render batch
 *     halts on it, so it is switched into d0 like a Lab Run.
 *   - Spark BF16 unloads whatever is resident and uses its own free floor.
 *   - The verified manifest: a pinned BF16 package is admitted only under d0
 *     or d1, after the switch or already live, and refused by name under
 *     anything else before anything is freed or loaded. Never a fallback to
 *     INT8. One guardian for the shot lane and the Lab alike.
 */
export function shotClipEngineOptions(input: {
  trackingPromptId: string | null;
  projectId: string;
  shotId: string;
  referencePackageId: string;
  modelManifest: PrepareEngineOptions["modelManifest"];
}): PrepareEngineOptions {
  const bf16 = ltxPackageUsesSparkBf16Weights(input.referencePackageId);
  return {
    render: { workload: "clip", runId: input.trackingPromptId, projectId: input.projectId, shotId: input.shotId },
    ...(input.trackingPromptId ? { memoryPolicySwitch: { jobId: input.trackingPromptId } } : {}),
    forceUnload: bf16,
    minFreeBytes: bf16 ? SPARK_LTX_BF16_MIN_FREE_BYTES : undefined,
    modelManifest: input.modelManifest,
  };
}

/**
 * Queue one shot render stage and persist the begin-stage transition. This is
 * the server-side render-stage interface used by both the public route and
 * server-owned batch runners.
 */
/*
 * `stripSceneHops` and its `SCENE_HOP` regex were DELETED here on 2026-09-01.
 *
 * They were a 2.3-era sentence lint (54ce161, 2026-07-05) that dropped
 * transition language ("fades to", "becomes", "later") from BRAIN-WRITTEN clip
 * prose, after one take cut mid-shot. That commit's own root cause was a
 * poisoned prompt -- the still lane's palette tail leaking into LTX prose --
 * and it was fixed separately in the same commit. The lint's only caller went
 * with the unreachable second clip compiler in 50afa82, and the prose writer it
 * guarded is gone too (`Shot.ltxProse` is a legacy record field). It sat here
 * with zero callers for two weeks.
 *
 * It was NOT wired instead of deleted, on purpose: the clip prompt is now the
 * producer's exact text, and silently deleting a producer's sentence at queue
 * time is what CONTEXT.md invariant 4 forbids. What remains UNMEASURED is
 * whether narrated transitions still produce a mid-take cut on 2.5; if someone
 * measures that, the answer belongs in an advisory the producer can read, never
 * in a rewrite.
 */

export async function queueRenderStage(input: {
  projectId: string;
  shotId: string;
  stage: RenderStageName;
  skipFree?: boolean;
  /** Explicit, guarded execution lane. Absence preserves managed behavior. */
  lane?: RenderLane;
  /**
   * Durable job id used by browser pollers and stale-poll guards. When absent,
   * the raw ComfyUI prompt id remains the tracking token for legacy callers.
   */
  trackingPromptId?: string;
  /** Durable ordinary-graph candidate id, persisted before crossing `/prompt`. */
  requestedPromptId?: string;
  /**
   * Fires the moment ComfyUI accepts the prompt, before any store writes — lets
   * the job ledger persist the prompt id early so a crash between /prompt and
   * the shot write re-attaches instead of double-rendering.
   */
  onQueued?: (comfyPromptId: string) => void;
  /** Called at the final ordinary-graph submission boundary, before POST. */
  onSubmitting?: (requestedPromptId: string) => void;
  /**
   * Required by the guarded reference lane. Persists the exact compilation
   * receipt before model load and `/prompt`; failures abort rather than queue an
   * evidence-less render.
   */
  onTemplatePrepared?: (candidate: {
    receipt: TemplateParityReceipt;
    workflow: Record<string, unknown>;
  }) => void;
  /** Marks the guarded job as crossing from safe-to-retry preparation into submission. */
  onTemplateSubmitting?: (
    modelVerification: WorkflowModelDependencyVerification,
  ) => void;
  /** Records the exact durable candidate only after ComfyUI accepts `/prompt`. */
  onTemplateAccepted?: (comfyPromptId: string) => void | Promise<void>;
  /** Advisory capture begins only after the reference guardian returns, using the compilation already verified above. */
  onReferenceEnginePrepared?: (candidate: {
    timeline: LtxReferenceJobSnapshot["timeline"];
    receipt: TemplateParityReceipt;
    packageId: string;
    revisionId: string;
    modelManifestSha256: string | null;
  }) => void | Promise<void>;
  /** Strict lease/generation assertion at the final HTTP boundary. */
  assertCanSubmit?: () => void | Promise<void>;
  /**
   * SYNCHRONOUS liveness, checked DURING model preparation rather than after it.
   *
   * `assertCanSubmit` runs once `prepareEngine` has returned, and that is too
   * late: preparation issues ComfyUI `/free {unload_models:true}` and then waits
   * for VRAM to come back, up to roughly 100s of coded timeouts. A worker whose
   * lease lapsed at second five keeps unloading models for the rest of that
   * window while its successor legitimately loads one — the residency interleave
   * `lib/comfy/ltx-lock.ts` exists to prevent, on a 46 GiB host where
   * AGENTS.md section 0 records what it costs.
   *
   * `prepareEngine` already guards 25 points against exactly this, through an
   * `assertLive` parameter that DEFAULTS TO A NO-OP -- so omitting it here was
   * silent, and `tsc` had nothing to say. The Workflow Package worker passes its
   * own; these two lanes did not, which made this the unguarded copy of a rule
   * that exists twice.
   *
   * Separate from `assertCanSubmit` because it must be SYNC: `assertLive` is
   * called without `await` inside preparation, so an async callback there would
   * return an ignored promise and throw into nothing -- a guard that cannot
   * fire, which is worse than the absent one it replaced.
   */
  assertLive?: () => void;
  /** Frozen enqueue-time inputs; required only by the guarded reference lane. */
  referenceSnapshot?: LtxReferenceJobSnapshot;
  /**
   * Handed what the guardian prepared (the memory policy it read, a switch it
   * made), before anything is submitted, so the worker can write it into the
   * Run's evidence as the Workflow Package lane does.
   */
  onEnginePrepared?: (prepared: PreparedEngine) => void;
}): Promise<{ ok: true; stage: RenderStageName; promptId: string }> {
  if (input.stage === "keyframe" && !UNPACKAGED_GENERATION_ENABLED) {
    throw new RenderStageError(UNPACKAGED_GENERATION_PAUSED_MESSAGE, 409);
  }
  const { projectId, shotId, stage } = input;
  const skipFree = input.skipFree === true;
  const trackingPromptId = input.trackingPromptId ?? null;

  const project = await getProject(projectId);
  if (!project) throw new RenderStageError("Project not found.", 404);

  const shot = project.shots.find((s) => s.id === shotId);
  if (!shot) throw new RenderStageError("Shot not found.", 404);

  if (
    shot.promptId &&
    shot.promptId !== trackingPromptId &&
    (shot.status === "queued" || shot.status === "rendering")
  ) {
    throw new RenderStageError("This shot is already rendering.", 409);
  }
  if (stage === "clip" && shot.boundaryMode === "extend-previous-clip") {
    throw new RenderStageError(
      "Extend previous clip requires a declared extension-capable Workflow Package. No clip was queued.",
      409,
    );
  }

  const promptError = validatePromptText(
    stage === "clip" && input.lane === "ltx-template-reference" ? resolvedLtxMotionPrompt(shot) : shot.prompt,
    "executable",
  );
  if (promptError) {
    throw new RenderStageError(promptError, 400);
  }
  let recoveryDecision: ReturnType<typeof assertRecoveryRenderLane>;
  try {
    // Final compilation boundary: even an internal caller cannot reach the
    // legacy LTX builder by omitting the guarded lane.
    recoveryDecision = assertRecoveryRenderLane({
      project,
      shot,
      stage,
      requestedLane: input.lane,
    });
  } catch (error) {
    throw new RenderStageError(renderStageErrorMessage(error), 400);
  }
  if (input.lane === "ltx-template-reference" && stage !== "clip") {
    throw new RenderStageError("The LTX template reference lane only renders clips.", 400);
  }

  const slug = slugify(shot.label);
  const composedPrompt = composeShotPrompt(project, shot);
  if (recoveryDecision.lane !== "ltx-template-reference") {
    const composedPromptError = validatePromptText(composedPrompt, "executable");
    if (composedPromptError) {
      throw new RenderStageError(`Resolved prompt: ${composedPromptError}`, 400);
    }
  }
  let telemetryPrompt = composedPrompt;
  let telemetryNegative: string | null = null;
  let telemetryWidth: number | null = null;
  let telemetryHeight: number | null = null;
  let telemetryFps: number | null = null;
  let telemetryFrames: number | null = null;
  let telemetryDuration: number | null = null;

  try {
    input.assertLive?.();
    if (stage === "keyframe") {
      // Posed shots drive the structure-only ControlNet: the wireframe locks
      // the blocking, the prompt keeps owning identity. Falls back to the
      // plain keyframe when the ControlNet model isn't installed.
      let graph: ReturnType<typeof buildKeyframe> | null = null;
      let templateId = "z-image-turbo";
      // The engine family this keyframe actually loads — z-image for the base/qwen/pose
      // paths, but "ltx" for the Ingredients keyframe engine (a full LTX render). Drives
      // the residency free + the trace, so the guardian frees correctly on the switch.
      let keyframeFamily: EngineFamily = "z-image";
      // Resolve the shot's declared character-conditioning route: an active
      // legacy LoRA splice, else a Qwen reference input, else the text path.
      // Routing is not an identity verdict; every artifact requires review.
      const castCharId = shotCharacterId(shot);
      const castSnapshot = shotCharacterSnapshot(project, shot);
      if (castCharId && !castSnapshot) {
        throw new RenderStageError(
          "This shot has no frozen character snapshot. Explicitly re-link or re-cast the character before rendering.",
          409,
        );
      }
      const castSource = castCharId
        ? await verifiedCharacterSourceArtifact(castSnapshot?.sourceArtifact)
        : null;
      // Grounding is allowed for POSED shots too (no `!shot.pose?.imageName` gate): when the
      // cast char has a reference but NO LoRA we ground on Qwen (identity) and inject the pose
      // as TEXT below, because the z-image ControlNet pose path carries the pose but not the
      // reference face → a stranger for upload-only chars. A posed shot WITH a LoRA still takes
      // the ControlNet path (wantQwen is false there), where the LoRA carries the face.
      const groundRef =
        castSource ? castSource.ref : null;
      // Qwen reference conditioning is selected whenever the cast character
      // carries a reference and no legacy LoRA splice is active. This declares
      // an input route only; it does not certify likeness.
      // No `keyframeEngine !== "ingredients"` clause: if Ingredients was chosen but
      // couldn't build (missing IC-LoRA / no cast ref), `graph` is still null and Qwen
      // grounding must be the fallback — NOT a silent drop to a text stranger. The happy
      // Ingredients path already set `graph`, so `!graph` skips Qwen there.
      const wantQwen = !graph && !!groundRef;
      if (wantQwen && groundRef) {
        const qt = await getTemplate("qwen-image-edit");
        if (qt) {
          const refName = await promoteToInput(groundRef);
          templateId = "qwen-image-edit";
          graph = buildQwenKeyframe(qt.workflow, {
            // The visible composed shot prompt, and nothing else. This appended
            // `poseToText(shot.pose.joints)` when a Shot carried a pose; the Shot
            // pose control was deleted on 2026-08-18, so no Shot can acquire one,
            // and a stored pose refuses at admission before reaching here.
            prompt: composedPrompt,
            seed: shot.seed,
            width: shot.width,
            height: shot.height,
            outputPrefix: `keyframe/${project.slug}/${slug}`,
            referenceImageName: refName,
          });
          await logActivity(
            project.id,
            "render",
            `Conditioned keyframe · Qwen reference input · ${shot.label}`,
            "info",
            shot.id,
          );
        } else {
          // Fail LOUD, like the three library routes — a cast character that carries a
          // reference photo must never silently degrade to a text look-alike (a stranger
          // in the delivered video). The user installs Qwen or trains a LoRA instead.
          throw new RenderStageError(
            `"${castSnapshot?.name ?? "This shot's character"}" has a reference photo, but the declared Qwen-Image-Edit grounding workflow is unavailable. Rendering was stopped instead of silently switching to a text-only character path. Identity training is paused during baseline recovery.`,
            400,
          );
        }
      }
      /*
       * No identity LoRA any more. This spliced a trained z-image weight into the
       * keyframe graph and prefixed the prompt with IDENTITY_TRIGGER, because a
       * weight whose trigger token is never spoken barely fires. The whole
       * training stack was deleted on 2026-08-18: it existed to fix motion
       * identity across a WAN chain, and on 2.5 identity is the start frame or
       * the reference sheet, with no chain to drift across.
       */
      if (!graph) {
        const template = await getTemplate("z-image-turbo");
        if (!template) {
          throw new RenderStageError("The 'z-image-turbo' template is missing.", 400);
        }
        graph = buildKeyframe(template.workflow, {
          prompt: applyContract(composedPrompt, "z-image"),
          seed: shot.seed,
          width: shot.width,
          height: shot.height,
          outputPrefix: `keyframe/${project.slug}/${slug}`,
        });
      }
      emitTrace({
        source: "render-stage",
        kind: "render.prompt_compiled",
        message: `Compiled keyframe graph · ${templateId}`,
        projectId,
        shotId,
        path: ["brain", "prompt-contract", "template", "model-residency"],
        meta: { stage, templateId, engine: keyframeFamily, skipFree },
      });
      if (trackingPromptId) {
        try {
          recordRenderWorkflow({
            jobId: trackingPromptId,
            templateId,
            workflow: graph,
            prompt: telemetryPrompt,
            width: shot.width,
            height: shot.height,
            // The identity-LoRA stack was deleted 2026-08-18; no weight can ride.
            activeWeightRef: null,
            activeWeightId: null,
          });
        } catch (error) {
          /* advisory — dead-letter, don't vanish */
          telemetryDeadLetter("render-stage-server.recordRenderWorkflow.keyframe", error);
        }
      }
      // A still: on the Spark the guardian releases the planner brain first (D6).
      const prepared = await prepareEngine(keyframeFamily, skipFree, input.assertLive, {
        render: { workload: "still", runId: trackingPromptId, projectId, shotId },
        /* Only the GPU worker calls this lane: it holds the heavy slot and has submitted nothing. */
        ...(trackingPromptId ? { memoryPolicySwitch: { jobId: trackingPromptId } } : {}),
      });
      input.onEnginePrepared?.(prepared);
      const { coldStart } = prepared;
      if (coldStart && trackingPromptId) markAttemptColdStart(trackingPromptId);
      await input.assertCanSubmit?.();
      if (input.requestedPromptId) input.onSubmitting?.(input.requestedPromptId);
      await input.assertCanSubmit?.();
      const { promptId } = input.requestedPromptId
        ? await queuePromptWithId(graph, input.requestedPromptId)
        : await queuePrompt(graph);
      input.onQueued?.(promptId);
      const reset = beginStage(shot, "keyframe");
      const ownerId = trackingPromptId ?? promptId;
      const commit = await commitOwnedRenderPatch(
        project.id,
        shot.id,
        ownerId,
        {
          stage: reset.stage,
          status: reset.status,
          keyframe: reset.keyframe,
          clip: reset.clip,
          clipRunId: reset.clipRunId,
          output: reset.output,
          error: reset.error,
          keyframePromptId: promptId,
          promptId: ownerId,
        },
        ["keyframe"],
      );
      if (commit.outcome !== "applied") {
        // ComfyUI already accepted the prompt. Preserve the newer shot owner;
        // the durable job still polls this accepted prompt to terminal instead
        // of letting a late post-queue write clobber successor state.
        return { ok: true, stage, promptId };
      }
      await logActivity(project.id, "render", `Rendering keyframe · ${shot.label}`);
      return { ok: true, stage, promptId };
    }

    if (input.lane !== "ltx-template-reference" && !shot.keyframe) {
      throw new RenderStageError("Generate the keyframe first, then animate it.", 400);
    }

    if (input.lane === "ltx-template-reference") {
      if (shot.method === "lipsync") {
        throw new RenderStageError(
          "The LTX template reference lane does not support lip-sync shots.",
          400,
        );
      }
      if (
        !trackingPromptId
        || !input.onTemplatePrepared
        || !input.onTemplateSubmitting
        || !input.onTemplateAccepted
        || !input.assertCanSubmit
        || !input.referenceSnapshot
      ) {
        throw new RenderStageError(
          "The LTX template reference lane requires a durable guarded render job.",
          500,
        );
      }
      const assertCanSubmit = input.assertCanSubmit;
      const onTemplateSubmitting = input.onTemplateSubmitting;

      const snapshot = input.referenceSnapshot;
      const divergence = ltxReferenceSnapshotDivergence(snapshot, project, shot);
      if (divergence.length > 0) {
        throw new RenderStageError(
          `The queued LTX reference inputs changed before compilation: ${divergence.join(", ")}. Queue a fresh Run.`,
          409,
        );
      }
      if (snapshot.method === "lipsync") {
        throw new RenderStageError(
          "The LTX template reference lane does not support lip-sync shots.",
          400,
        );
      }
      await assertLtxReferenceArtifactIdentity(
        snapshot,
        snapshot.frozenKeyframe,
        snapshot.sourceAuthority?.kind === "shot-reference-sheet" ? "The frozen LTX reference sheet" : "The frozen LTX input keyframe",
      );

      // The guarded lane renders whichever LTX package the producer selected.
      // It was pinned to "ltx-i2v" at three levels at once, which made the shot's
      // Render lane picker cosmetic: selecting 2.5 still produced a 2.3 take with
      // no error. Each package still compiles against its OWN pinned bytes and
      // slot paths, so widening WHICH package runs does not weaken WHAT it proves.
      // The producer's pin, at last. `Shot.ltxPackageId` has been stored,
      // editable and allowlisted for PATCH since the seam was collapsed, with
      // nothing reading it — so selecting a lane changed nothing.
      const hardwareProfileId = currentRuntimePolicy().id;
      /* The same resolver admission froze the Run with, so the DGX Spark's
       * CRF-12 master-encode revision is compiled exactly when it was admitted,
       * and a Run admitted on the other revision of the same lane keeps it. */
      const referencePackageId = resolveRunLtxPackageId({
        shotPackageId: shot.ltxPackageId,
        projectPackageId: project.ltxPackageId,
        projectWeights: project.ltxModelWeights,
        admittedPackageId: "intent" in snapshot
          ? snapshot.intent?.runEvidence?.currentInputs?.workflowPackage?.artifactId
          : undefined,
      });
      // Fail closed before the catalog read and before prepareEngine: a
      // Spark-only package forces an unload and a 32 GiB floor, which on any
      // other machine ends in a VRAM hold that can never clear.
      const hardwareRefusal = ltxPackageHardwareRefusal(referencePackageId, hardwareProfileId);
      if (hardwareRefusal) {
        throw new RenderStageError(hardwareRefusal, 409);
      }
      const referenceOnly = ltxPackageUsesReferenceOnly(referencePackageId);
      if (referenceOnly !== (snapshot.sourceAuthority?.kind === "shot-reference-sheet")) {
        throw new RenderStageError("The selected LTX package conflicts with the admitted reference-sheet authority. Queue a fresh Run.", 409);
      }
      /*
       * THE TRAINED ADAPTER this Run was admitted with (#181 Phase 9), from its frozen evidence and never the live
       * registry: present exactly on the lane that loads one. The drift check above has already refused a Run whose
       * adapter was retired, revoked or replaced since admission.
       */
      const admittedAdapter = "intent" in snapshot ? snapshot.intent?.runEvidence?.currentInputs?.adapter : undefined;
      if (ltxPackageBindsAdapter(referencePackageId) !== !!admittedAdapter) {
        throw new RenderStageError("The selected LTX package conflicts with the admitted trained adapter. Queue a fresh Run.", 409);
      }
      let source: Awaited<ReturnType<typeof readWorkflowCatalogSource>>;
      try {
        source = await readWorkflowCatalogSource(referencePackageId);
      } catch (error) {
        throw new RenderStageError(
          `The pinned '${referencePackageId}' catalog source is unavailable: ${renderStageErrorMessage(error)}`,
          500,
        );
      }
      const sourceWorkflow = source.parsed as Record<string, unknown>;
      const sourceRevisionId = `${source.manifest.id}@sha256:${source.rawSha256}`;

      // These are the ONLY four substitutions the manual ComfyUI baseline
      // made. Boundary handoff is resolved before admission by freezing the
      // selected reference image; compilation still performs only the declared
      // prompt/reference/seed/output substitutions. In particular: raw shot
      // prompt, no prompt contract/prose brain, no dimension/length/model/audio
      // or color mutations.
      const referenceInputRef = snapshot.frozenKeyframe;
      const referenceImageName = referenceInputRef.subfolder
        ? `${referenceInputRef.subfolder}/${referenceInputRef.filename}`
        : referenceInputRef.filename;
      await assertLtxReferenceArtifactIdentity(
        snapshot,
        referenceInputRef,
        referenceOnly ? "The frozen LTX reference sheet" : "The promoted LTX input keyframe",
      );
      /**
       * Reference-sheet identity, for packages that declare it.
       *
       * The sheet is a SECOND input alongside the start frame: the sheet carries
       * identity, the frame carries composition. It is composed from the shot's
       * own cast and location through the same planner the (fenced) Ingredients
       * keyframe used, so the panels are the producer's actual assets rather
       * than a fixture.
       *
       * Composed only when the selected package declares the slot — the sovereign
       * i2v lane must not gain an input it does not bind.
       */
      /*
       * ONE geometry, computed once, used by BOTH the reference sheet and the
       * output latent.
       *
       * These must be the same numbers. `LTXAddVideoICLoRAGuide` resizes the
       * sheet to `latent_w*32 x latent_h*32` with `crop: "disabled"` — a STRETCH,
       * not a crop — so a sheet composed at any other aspect is distorted on the
       * way in, and any resolution above the latent's is discarded. The composer
       * used to carry its own 1536x896 constant, which was neither: it stretched
       * every sheet ~2.94% horizontally and threw away 62% of the pixels it had
       * just spent time compositing. Deriving both from this one call is what
       * makes that unrepresentable rather than merely fixed.
       */
      const referenceGeometry = ltxClipDims(
        snapshot.timeline.width,
        snapshot.timeline.height,
        referenceOnly && snapshot.timeline.targetPixels !== undefined ? snapshot.timeline.targetPixels : resolveLtxTargetPixels({
          pinnedBudgetId: shot.ltxRenderBudgetId,
          projectBudgetId: project.ltxRenderBudgetId,
        }),
      );
      /*
       * The two-stage lane's /64 rule, enforced against the geometry computed
       * ONCE above. Its own declared slots state the rule; nothing checked it,
       * and a 16:9 shot would have rendered 960x512 while the bindings, the
       * receipt and the telemetry row all said 960x544.
       *
       * Deliberately reuses `referenceGeometry` rather than recomputing:
       * `tests/reference-sheet-geometry.test.mjs` requires exactly one
       * `ltxClipDims` call here, because a second one is how the sheet and the
       * latent diverged before - the sheet was scaled ~2.94% differently and
       * threw away 62% of the pixels it had just composited.
       */
      if (ltxPackageIsTwoStage(referencePackageId)) {
        const refusal = ltxTwoStageGeometryRefusal(
          referenceGeometry.width,
          referenceGeometry.height,
          { width: snapshot.timeline.width, height: snapshot.timeline.height },
        );
        if (refusal) throw new RenderStageError(refusal, 409);
      }
      /*
       * THE MIRROR OF THE ABOVE, and it exists because the mirror was missing.
       *
       * `upscaled-2x` is a FINAL size the two-stage lane reaches by sampling half
       * of it and upsampling. On any single-stage lane it is what the sampler is
       * handed directly: 2.09 MP against the 0.52 MP that already peaks this card
       * at 100%.
       *
       * Measured 2026-08-25: a Shot carrying `ltxRenderBudgetId: "upscaled-2x"`
       * with NO package pin auto-resolved to `ltx25-ingredients` (it had cast) and
       * was admitted at 1920x1088 on the sheet lane. The refusal that should have
       * stopped it existed as a function and was called by nothing -- written,
       * unit-tested, documented as protection, never wired. The run had to be
       * interrupted by hand.
       *
       * There is no in-render VRAM abort in this codebase and under WSL2 an
       * overrun takes the machine, so this fails closed BEFORE the model loads.
       */
      const budgetRefusal = ltxSingleStageBudgetRefusal(
        snapshot.timeline.targetPixels ?? referenceGeometry.width * referenceGeometry.height,
        referencePackageId,
      );
      if (budgetRefusal) throw new RenderStageError(budgetRefusal, 409);
      // The reference-only sheet is already frozen before admission. It must
      // not be recomposed from mutable cast or substituted for an opening still.
      let referenceSheetName: string | undefined = referenceOnly ? referenceImageName : undefined;
      let composedReferenceSheet: ComposedReferenceSheet | undefined;
      if (!referenceOnly && ltxPackageUsesReferenceSheet(referencePackageId)) {
        const sheetCharacter = sheetCastDescriptor(project, shot);
        const sheetRef = sheetCharacter?.sourceArtifact?.ref ?? sheetCharacter?.image ?? null;
        // FROZEN, not looked up. `castDescriptors` is snapshotted at explicit
        // casting and refreshed on re-cast, and the render path is forbidden from
        // reading the character store (project-character-source-snapshot.test.mjs)
        // so a library edit mid-flight cannot change what a Run renders.
        const sheetTurnarounds = (sheetCharacter?.turnarounds ?? [])
          .filter((ref) => !badRef(ref));
        // PANELS ONLY. The prompt this lane submits was composed and frozen at
        // admission (`snapshot.composedPrompt`), because the receipt reconstructs
        // expected bindings from the snapshot and may not read a mutable
        // descriptor. Calling the combined planner here and using half its answer
        // is exactly the defect this split repaired: the clip lane took `.panels`,
        // dropped `.prompt`, and submitted the raw shot prompt for seven Runs
        // while the docs claimed the two-part prompt was live.
        const sheetPanels = buildSheetPanels({
          characterSource: sheetRef
            ? {
              ref: sheetRef,
              description: sheetCharacter?.description ?? "",
              turnarounds: sheetTurnarounds,
            }
            : null,
          items: [],
          // No location panel: a place is prompt words (#57).
          location: null,
        });
        if (!sheetPanels.length) {
          throw new RenderStageError(
            "This lane conditions on a reference sheet and the Shot has no cast to build one from. Cast a character with a confirmed Source Artifact, or select the sovereign lane.",
            400,
          );
        }
        // Deterministic from admitted intent, so the receipt can reconstruct the
        // NAME. The BYTES are kept too and receipted below: the name is reused by
        // every Run of this Shot, so the file on disk is only ever the latest one.
        composedReferenceSheet = await composeReferenceSheet(
          sheetPanels,
          ltxReferenceSheetInputName(snapshot.outputPrefix),
          referenceGeometry,
        );
        referenceSheetName = composedReferenceSheet.filename;
      }
      /*
       * THE MSR SUBJECT REFERENCES.
       *
       * Staged into the ComfyUI input directory beside the start frame, and
       * bound to their own learned slots. Unlike the sheet lane these are NOT
       * composed together: the adapter's whole mechanism is one slot embedding
       * per subject, so a composed page would defeat it.
       *
       * Frozen descriptors only, like every other conditioning input on this
       * lane -- the render path may not read the character library.
       */
      const msrReferenceNames = ltxPackageUsesMsrReferences(referencePackageId)
        ? await prepareLtxMsrReferenceNames(snapshot, project, shot)
        : undefined;
      const referenceParams = {
        prompt: snapshot.composedPrompt ?? snapshot.rawPrompt,
        ...(referenceSheetName ? { referenceSheetName } : {}),
        ...(msrReferenceNames ? { msrReferenceNames } : {}),
        // From the SNAPSHOT, not live project state — the receipt reconstructs
        // this independently and both sides must reach the same value.
        negativePrompt: snapshot.negativePrompt ?? "",
        ...(!referenceOnly ? { referenceImageName } : {}),
        /*
         * THE CLOSING FRAME, from the SNAPSHOT for the reason the comment above
         * gives about the negative prompt: the receipt reconstructs this
         * independently and both sides must reach the same value. Reading live
         * project state here would let the next shot's keyframe change between
         * admission and render, and the parity check would then fail AFTER the
         * GPU had run.
         */
        ...(snapshot.frozenEndKeyframe
          ? {
            endImageName: snapshot.frozenEndKeyframe.subfolder
              ? `${snapshot.frozenEndKeyframe.subfolder}/${snapshot.frozenEndKeyframe.filename}`
              : snapshot.frozenEndKeyframe.filename,
          }
          : {}),
        /*
         * THE SONG AND WHERE IT STARTS, from the SNAPSHOT for the same reason
         * as the closing frame: `Project.song` is server-set at any time, and
         * reading it live here would let the artist swap tracks between
         * admission and render and fail the parity check AFTER the GPU had run.
         * The receipt reconstructs both from this same frozen slice.
         */
        ...(snapshot.audioSlice
          ? {
            audioReferenceName: snapshot.audioSlice.frozenSong.subfolder
              ? `${snapshot.audioSlice.frozenSong.subfolder}/${snapshot.audioSlice.frozenSong.filename}`
              : snapshot.audioSlice.frozenSong.filename,
            audioStartSeconds: snapshot.audioSlice.startSeconds,
          }
          : {}),
        /* The adapter's file and strength, from the SAME frozen evidence the receipt reconstructs them from. */
        ...(admittedAdapter
          ? { adapterLoraName: admittedAdapter.loraName, adapterStrength: admittedAdapter.strength }
          : {}),
        seed: snapshot.seed,
        outputPrefix: snapshot.outputPrefix,
      };
      const referenceCraft = snapshot.craft ?? {};
      /**
       * On 2.5 the producer's geometry and take length are REAL declared slots, so
       * they are submitted with the Run. Passing undefined here (as 2.3 does) would
       * silently discard them: the shot would render the template's 5s at 960x544
       * while the UI reported the requested values, which is exactly the class of
       * quiet mismatch this lane exists to prevent.
       *
       * `ltx25TakeSeconds` bounds the request — frames cost VRAM linearly, and the
       * WAN routing threshold that used to cap length is gone.
       */
      // Both packages declare geometry and take length as real slots.
      const referenceTiming = {
          // Scale the PROJECT CANVAS to a VRAM-calibrated render budget — do not
          // submit it raw. The canvas is an output/timeline raster (16:9 is
          // 1536x864 = 1.33 Mpx); the render budget is ~0.52 Mpx, and passing the
          // canvas straight through asks the sampler for 2.5x the pixels at
          // 121+ frames on a 32 GiB card. `ltxClipDims` preserves the aspect the
          // producer chose and floors each side to /32, which LTX requires.
          ...referenceGeometry,
          fps: snapshot.timeline.fps,
          durationSeconds: ltx25TakeSeconds(snapshot.timeline.requestedDurationSeconds),
      };
      const compilation = buildLtxReference(
        sourceWorkflow,
        source.rawSha256,
        referenceParams,
        referenceTiming,
        referenceCraft,
        referencePackageId,
      );

      /**
       * Telemetry reports what was BOUND, not what a node happened to hold.
       *
       * This used to scrape the source graph at node ids 2612 / 3059 / 4979 /
       * 4978 — the 2.3 template's negative, latent and frame-count nodes. None of
       * them exist in the 2.5 graph, so every field below resolved to null and the
       * workflow telemetry recorded a render with no geometry, no fps and no
       * duration. Reading the compiled bindings is also simply more correct:
       * scraping the SOURCE reports the template's defaults, while the bindings
       * are what the producer asked for and the graph received.
       */
      const boundSlot = (name: string): unknown =>
        compilation.receipt.slots.find((slot) => slot.name === name)?.expected;
      const referenceNegativeValue = boundSlot("negativePrompt");
      const referenceNegative =
        typeof referenceNegativeValue === "string" ? referenceNegativeValue : null;
      const numericWidth = referenceTiming?.width ?? null;
      const numericHeight = referenceTiming?.height ?? null;
      const numericFps = referenceTiming?.fps ?? null;
      // Frames are derived in-graph from duration x fps, so the app reports the
      // count the graph's own expression will produce rather than reading a slot
      // that does not exist.
      const numericFrames =
        referenceTiming ? ltx25Frames(referenceTiming.durationSeconds, referenceTiming.fps) : null;

      emitTrace({
        source: "render-stage",
        kind: "render.prompt_compiled",
        message: `Compiled clip graph · ${referencePackageId}`,
        projectId,
        shotId,
        path: ["template", "template-parity", "model-residency"],
        meta: {
          stage,
          lane: input.lane,
          templateId: referencePackageId,
          engine: "ltx",
          sourceRevisionId,
          sourceSha256: compilation.receipt.sourceSha256,
          sourceGraphSha256: compilation.receipt.sourceGraphSha256,
          submittedGraphSha256: compilation.receipt.submittedGraphSha256,
          slots: compilation.receipt.slots.map(({ name, path }) => ({ name, path })),
          skipFree: false,
        },
      });

      try {
        recordRenderWorkflow({
          jobId: trackingPromptId,
          templateId: referencePackageId,
          workflow: compilation.workflow,
          // Telemetry reports what was SUBMITTED, matching the bound slot.
          prompt: snapshot.composedPrompt ?? snapshot.rawPrompt,
          negativePrompt: referenceNegative,
          width: numericWidth,
          height: numericHeight,
          fps: numericFps,
          frames: numericFrames,
          // The take the graph actually produces: its derived 8n+1 count over fps.
          actualDuration:
            numericFrames != null && numericFps != null && numericFps > 0
              ? Math.round((numericFrames / numericFps) * 100) / 100
              : null,
          parentJobId: referenceOnly ? null : latestAttemptId(project.id, shot.id, "keyframe"),
        });
      } catch (error) {
        telemetryDeadLetter("render-stage-server.recordRenderWorkflow.reference", error);
      }
      /*
       * THE RUN'S MODEL MANIFEST. The package's pinned one, except on the trained-adapter lane, where it is that plus the
       * row for the admitted adapter's bytes, checked against both graphs (`composeShotAdapterModelManifest`). The
       * receipt records this manifest and the worker verifies every file it names, the adapter included.
       */
      let runModelManifest = source.modelManifest;
      if (admittedAdapter && runModelManifest) {
        try {
          runModelManifest = composeShotAdapterModelManifest({
            baseManifest: runModelManifest,
            adapterSlots: source.manifest.adapterSlots ?? [],
            sourceWorkflow,
            workflow: compilation.workflow,
            adapter: admittedAdapter,
          });
        } catch (error) {
          throw new RenderStageError(`The trained adapter cannot be loaded for this Run: ${renderStageErrorMessage(error)}`, 409);
        }
      }
      input.onTemplatePrepared({
        receipt: compilation.receipt,
        workflow: compilation.workflow,
      });
      await input.assertCanSubmit();
      await recordLtxReferencePreparation({
        runId: trackingPromptId,
        snapshot,
        source,
        compilation,
        ...(admittedAdapter && runModelManifest ? { runModelManifest } : {}),
        inputImage: referenceInputRef,
        // The sheet's BYTES, not just its name. Absent for packages that bind no
        // sheet, which is what makes absence mean "not recorded" rather than "none".
        ...(composedReferenceSheet
          ? {
            referenceSheet: {
              sha256: composedReferenceSheet.sha256,
              byteLength: composedReferenceSheet.byteLength,
              locator: composedReferenceSheet.filename,
              panels: composedReferenceSheet.panels,
            },
          }
          : {}),
      });
      const modelManifest = runModelManifest;
      if (!modelManifest) {
        throw new RenderStageError(
          "The sovereign LTX reference package has no exact model dependency manifest.",
          500,
        );
      }
      try {
        await assertWorkflowModelDependenciesCurrent(modelManifest);
      } catch (error) {
        throw new RenderStageError(
          `LTX model bytes failed verification before engine preparation: ${renderStageErrorMessage(error)}`,
          503,
        );
      }

      // Reference renders still obey the durable GPU worker + residency guard.
      // LTX is never warm-batched, so the canonical lane always requests a
      // clean handoff before loading the 22B model.
      const prepared = await prepareEngine("ltx", false, input.assertLive, shotClipEngineOptions({ trackingPromptId, projectId, shotId, referencePackageId, modelManifest }));
      /* What the guardian read and any switch it made, into the Run's evidence before submission. */
      input.onEnginePrepared?.(prepared);
      await input.onReferenceEnginePrepared?.({ timeline: snapshot.timeline, receipt: compilation.receipt,
        packageId: source.manifest.id, revisionId: sourceRevisionId, modelManifestSha256: modelManifest.manifestSha256 });
      const { coldStart } = prepared;
      if (coldStart && trackingPromptId) markAttemptColdStart(trackingPromptId);
      const { promptId } = await queueTemplatePrompt(
        sourceWorkflow,
        compilation,
        {
          promptId: trackingPromptId,
          beforeSubmit: async () => {
            await assertCanSubmit();
            let submissionModelVerification: WorkflowModelDependencyVerification;
            try {
              submissionModelVerification =
                assertWorkflowModelDependencyVerificationMatchesManifest(
                  await assertWorkflowModelDependenciesCurrent(modelManifest),
                  modelManifest,
                );
            } catch (error) {
              throw new RenderStageError(
                `LTX model bytes failed final pre-submission verification: ${renderStageErrorMessage(error)}`,
                503,
              );
            }
            await assertCanSubmit();
            onTemplateSubmitting(submissionModelVerification);
          },
        },
      );
      // Persist the deterministic accepted id first. If receipt persistence
      // fails immediately afterward, recovery can reattach by this id and
      // idempotently promote the durable candidate to submitted evidence.
      input.onQueued?.(promptId);
      await input.onTemplateAccepted(promptId);

      // enqueueRenderStageJob already claimed this shot under the project-store
      // lock. Do not run the generic clip reset again after ComfyUI accepts the
      // graph: the guarded lane intentionally retains the prior verified take
      // until receipt-verified adoption archives it atomically.
      await logActivity(
        project.id,
        "render",
        `${referenceOnly ? "Generating reference-only LTX video" : "Animating untouched LTX template reference"} · ${shot.label}. ${recoveryDecision.notice}`,
        "info",
        shot.id,
      );
      return { ok: true, stage, promptId };
    }

    /*
     * UNREACHABLE, and now says so instead of pretending.
     *
     * Every clip resolves to the `ltx-template-reference` lane — verified by
     * running `decideRecoveryRenderLane` for a plain Shot and a cast Shot, both
     * of which answer `ltx-template-reference` with no blockers — and that lane
     * returns at the `return { ok: true, stage, promptId }` above. So ~280 lines
     * of clip compilation sat below it that nothing could reach.
     *
     * What was in there is worth recording, because it is exactly the residue
     * this rebuild keeps finding: a `templateId` initialised to `"wan22-ti2v-5b"`
     * (a template file deleted in ab87ed5), an `engineFamily` of `"wan-ti2v"`, an
     * `isLtx25` ternary whose false arm ran LTX the 2.3 engine's fixed-length `ltxFrames` math,
     * and a `logActivity` that told the producer "LTX 2.3 take caps at Ns of this
     * Ms slot". None of it could fire, and all of it read as live.
     *
     * The journey/continuity handoff went with it. That machinery seeded a take
     * from the previous shot's final frame because the 2.3 engine's fixed-length take
     * forced long scenes into chained segments; 2.5 reaches the RoPE horizon in
     * one take, so there is no handoff to make.
     *
     * Failing here is the honest shape. A clip that somehow reaches this point
     * has not been admitted by the reference lane, and rendering it through a
     * second, unreceipted compiler is how a Run without a receipt gets made.
     */
    throw new RenderStageError(
      "This clip was not admitted through the LTX reference lane. No render was queued.",
      409,
    );
  } catch (error) {
    const message = renderStageErrorMessage(error);
    const detached = error instanceof RenderWorkerDetachedError;
    await logActivity(project.id, "render", detached
      ? `Render worker detached · ${shot.label}. The Run remains with the queue: ${message}`
      : `Render error · ${shot.label}: ${message}`, detached ? "warn" : "error", shot.id);
    throw error;
  }
}
