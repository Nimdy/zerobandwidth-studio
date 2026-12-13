import "server-only";

import { FILM_OUTFIT_PREVIEW_WORKFLOW_PACKAGE_RESOURCE_ADAPTER } from "@/lib/projects/film-outfit-preview-settlement-server";

import type {
  WorkflowPackageEngine,
  WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  adoptItemRender,
  claimItemRender,
  failItemRender,
} from "@/lib/projects/item-store";
import { assertItemWorkflowPackagePayload } from "@/lib/projects/item-workflow-package-contract";
import { storyboardSketchEngineHardwareRefusal } from "@/lib/projects/storyboard-board-types";
import { stillEngineHardwareRefusal } from "@/lib/projects/still-engine";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { labRunMinFreeBytesOverride } from "@/lib/lab/lab-admission-floors";
import { clipEffect, clipEffectHardwareRefusal } from "@/lib/projects/clip-effects";
import {
  SHOT_EXTEND_TAKE_CANDIDATE_KIND,
  assertShotExtendTakePayload,
  isShotExtendTakePayload,
  shotExtendTakeSourceSnapshot,
} from "@/lib/projects/shot-extend-take-contract";
import { shotExtendHostRefusal } from "@/lib/projects/shot-extend-take";
import {
  SHOT_RETAKE_TAKE_CANDIDATE_KIND,
  assertShotRetakeTakePayload,
  isShotRetakeTakePayload,
  shotRetakeTakeSourceSnapshot,
} from "@/lib/projects/shot-retake-take-contract";
import { shotRetakeHostRefusal } from "@/lib/projects/shot-retake-take";
import {
  FILM_MULTISHOT_TAKE_CANDIDATE_KIND,
  assertFilmMultishotTakePayload,
  filmMultishotTakeSourceSnapshot,
  isFilmMultishotTakePayload,
} from "@/lib/projects/film-multishot-take-contract";
import { LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST } from "@/lib/comfy/ltx25-lab-multishot-packages";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import {
  SHOT_CLIP_EFFECT_CANDIDATE_KIND,
  SHOT_CLIP_EFFECT_RESOURCE_TYPE,
  assertShotClipEffectPayload,
  shotClipEffectPayloadRunId,
  shotClipEffectSourceSnapshot,
} from "@/lib/projects/shot-clip-effect-workflow-package-contract";
import {
  STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
  assertStoryboardPanelSketchPayload,
  STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID,
  STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID,
  STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID,
  storyboardPanelFilmSketchHostRefusal,
} from "@/lib/projects/storyboard-panel-workflow-package-contract";
import { parseFilmPanelSketchFacts } from "@/lib/projects/film-board-sketch";
import {
  STORYBOARD_CONCEPT_RESOURCE_TYPE,
  assertStoryboardConceptPreviewPayload,
} from "@/lib/projects/storyboard-concept-workflow-package-contract";
import {
  adoptStoryboardPanelRender,
  claimStoryboardPanelRender,
  type StoryboardPanelClaimOptions,
  failStoryboardPanelRender,
  adoptStoryboardConceptRender,
  claimStoryboardConceptRender,
  failStoryboardConceptRender,
} from "@/lib/projects/store";
import {
  adoptLocationEstablishingRender,
  claimLocationEstablishingRender,
  failLocationEstablishingRender,
} from "@/lib/projects/location-store";
import {
  assertCurrentCharacterManagedReferenceRunAuthority,
  settleCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate-server";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  type CharacterManagedReferenceRecipe,
  characterManagedReferenceRecipeForIdentity,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  assertCharacterManagedReferenceWorkflowPackagePayload,
  assertCharacterManagedReferenceWorkflowPackageRunIdentity,
  characterManagedReferenceWorkflowPackageSource,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import { assertLocationEstablishingWorkflowPackagePayload } from "@/lib/projects/location-workflow-package-contract";
import {
  STYLE_PREVIEW_RESOURCE_TYPE,
  assertStylePreviewPayload,
} from "@/lib/projects/style-preview-workflow-package-contract";
import {
  adoptStylePreview,
  claimStylePreview,
  failStylePreview,
} from "@/lib/projects/style-store";
import {
  resolveStyleSubject,
  type StylePreviewSubject,
} from "@/lib/projects/style-input";
import { WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID } from "@/lib/projects/gpu-job-store";
import {
  assertProjectKeyframeWorkflowPackagePayload,
  assertProjectKeyframeWorkflowPackageRunIdentity as assertClosedProjectKeyframeRunIdentity,
  projectKeyframeWorkflowPackageSourceIdentity,
} from "@/lib/projects/project-keyframe-workflow-package-union";
import {
  adoptProjectKeyframeConditionedOutput,
} from "@/lib/projects/project-keyframe-conditioned-output-settlement-server";
import { adoptProjectKeyframeArtistOutput } from "@/lib/projects/project-keyframe-artist-output-settlement-server";
import { sketchRefWithoutPaper } from "@/lib/projects/storyboard-sketch-paper";
import {
  adoptProjectKeyframeRenderForSource,
  claimProjectKeyframeRenderForSource,
  failProjectKeyframeRender,
} from "@/lib/projects/store";
import type {
  ComfyRef,
  ItemRenderSourceSnapshot,
  LocationEstablishingSourceSnapshot,
} from "@/lib/projects/types";
import {
  CHARACTER_LOOK_RESOURCE_TYPE,
  assertCharacterLookWorkflowPackagePayload,
  assertCharacterLookWorkflowPackageRunIdentity,
  characterLookWorkflowPackageSource,
} from "@/lib/projects/character-look-workflow-package-contract";
import {
  assertCurrentCharacterLookRunAuthority,
  settleCharacterLookOutputCandidate,
} from "@/lib/projects/character-look-output-candidate-server";
import {
  SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
  assertSceneBuilderStyleProofPayload,
  assertSceneBuilderStyleProofRunIdentity,
  sceneBuilderStyleProofSource,
} from "@/lib/projects/scene-builder-style-proof-contract";
import {
  assertCurrentSceneBuilderStyleProofRunAuthority,
  settleSceneBuilderStyleProofOutputCandidate,
} from "@/lib/projects/scene-builder-style-proof-output-candidate-server";
import {
  claimLtxClipCandidateRender,
  claimLtxClipCandidateWindow,
  failLtxClipCandidateRender,
  failLtxClipCandidateWindow,
  getRenderById,
  settleLtxClipCandidateRender,
  settleLtxClipCandidateWindow,
} from "@/lib/projects/ingredients-store";
import {
  CHARACTER_REFERENCE_RESOURCE_TYPE,
  assertCharacterReferencePayload,
} from "@/lib/projects/character-reference-workflow-package-contract";
import {
  isCharacterReferenceRecipeView,
  type CharacterReferenceRecipeView,
} from "@/lib/projects/character-reference-recipe";
import {
  adoptCharacterReferenceRender,
  claimCharacterReferenceRender,
  failCharacterReferenceRender,
} from "@/lib/projects/character-store";
import {
  LAB_RUN_RESOURCE_TYPE,
  assertLabRunIdentity,
  assertLabRunPayload,
  labRunSourceOf,
} from "@/lib/lab/lab-run-contract";
import { readLabRunForWorker, settleLabRun } from "@/lib/lab/lab-store";
import { recordLabSettleEvidence } from "@/lib/lab/lab-settle-evidence-server";

export type WorkflowPackageResourceClaimOutcome =
  | "claimed"
  | "already-owned"
  | "busy"
  | "diverged"
  | "missing";

export type WorkflowPackageResourceAdoptionOutcome =
  | "adopted"
  | "already-adopted"
  | "stale"
  | "diverged"
  | "missing";

export type WorkflowPackageResourceFailureOutcome =
  | "failed"
  | "already-failed"
  | "stale"
  | "missing";

/**
 * Resource-specific proof that terminalizing the Run cannot strand its exact
 * ownership token. `stale` alone is ambiguous: it can mean another Run owns
 * the resource (safe) or this Run still owns it in an unexpected lifecycle
 * state (unsafe). Adapters must inspect their authoritative store and
 * normalize that distinction here.
 */
export interface WorkflowPackageResourceFailureResult {
  readonly outcome: WorkflowPackageResourceFailureOutcome;
  readonly exactRunOwnerReleased: boolean;
}

export interface WorkflowPackageResourceTelemetry {
  readonly kind: string;
  readonly projectId?: string | null;
  readonly subEntityName?: string | null;
}

export interface WorkflowPackageEnginePreparation {
  readonly engine: WorkflowPackageEngine;
  readonly skipFree: boolean;
  /** Unload resident models before loading this one even where models stay resident (the clip effects). */
  readonly forceUnload?: boolean;
  /** The unified-memory floor this Run needs before it loads, when it needs more than its engine's default. */
  readonly minFreeBytes?: number;
}

/** Immutable indexed columns from the durable Run row; never reconstructed from payload. */
export interface WorkflowPackageIndexedRunIdentity {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string | null;
  readonly stage: "keyframe" | "clip" | null;
  readonly resourceType: string;
  readonly resourceId: string;
}

/**
 * The durable Run worker's complete resource-specific boundary. A resource
 * adapter must validate its own immutable Recipe contract before any claim.
 */
export interface WorkflowPackageResourceAdapter {
  readonly resourceType: string;
  parsePayload(value: unknown): WorkflowPackageJobPayload;
  assertRunIdentity(
    payload: WorkflowPackageJobPayload,
    run: WorkflowPackageIndexedRunIdentity,
  ): void;
  sourceName(payload: WorkflowPackageJobPayload): string;
  claim(input: {
    readonly payload: WorkflowPackageJobPayload;
    readonly run: WorkflowPackageIndexedRunIdentity;
  }): Promise<{ readonly outcome: WorkflowPackageResourceClaimOutcome }>;
  adopt(input: {
    readonly payload: WorkflowPackageJobPayload;
    readonly run: WorkflowPackageIndexedRunIdentity;
    readonly output: ComfyRef;
    readonly assertLive?: () => void;
  }): Promise<{ readonly outcome: WorkflowPackageResourceAdoptionOutcome }>;
  fail(input: {
    readonly payload: WorkflowPackageJobPayload | null;
    readonly run: WorkflowPackageIndexedRunIdentity;
    readonly reason: string;
    readonly assertLive?: () => void;
  }): Promise<WorkflowPackageResourceFailureResult>;
  telemetry(payload: WorkflowPackageJobPayload): WorkflowPackageResourceTelemetry;
  enginePreparation(
    payload: WorkflowPackageJobPayload,
  ): WorkflowPackageEnginePreparation;
}

export interface WorkflowPackageResourceAdapterRegistry {
  resolve(resourceType: string): WorkflowPackageResourceAdapter;
}

const RESOURCE_TYPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Build one closed, immutable dispatch table; unknown resources never fall back. */
export function defineWorkflowPackageResourceAdapters(
  adapters: readonly WorkflowPackageResourceAdapter[],
): WorkflowPackageResourceAdapterRegistry {
  const byType = new Map<string, WorkflowPackageResourceAdapter>();
  for (const adapter of adapters) {
    if (!RESOURCE_TYPE.test(adapter.resourceType)) {
      throw new Error(
        "Workflow Package resource adapter types must be lowercase hyphenated machine ids.",
      );
    }
    if (byType.has(adapter.resourceType)) {
      throw new Error(
        `Workflow Package resource adapter duplicated type ${adapter.resourceType}.`,
      );
    }
    byType.set(adapter.resourceType, adapter);
  }

  return Object.freeze({
    resolve(resourceType: string): WorkflowPackageResourceAdapter {
      const adapter = byType.get(resourceType);
      if (!adapter) {
        throw new Error(
          `Workflow Package has no registered resource adapter for ${resourceType}.`,
        );
      }
      return adapter;
    },
  });
}

function itemSourceName(payload: WorkflowPackageJobPayload): string {
  return (payload.resource.sourceSnapshot as unknown as ItemRenderSourceSnapshot).name;
}

function locationSourceName(payload: WorkflowPackageJobPayload): string {
  return (
    payload.resource.sourceSnapshot as unknown as LocationEstablishingSourceSnapshot
  ).name;
}

function assertIndexedResourceIdentity(
  payload: WorkflowPackageJobPayload,
  run: WorkflowPackageIndexedRunIdentity,
  resourceType: string,
): void {
  if (
    typeof run.id !== "string"
    || run.id.trim().length === 0
    || run.resourceType !== resourceType
    || run.resourceType !== payload.resource.type
    || run.resourceId !== payload.resource.id
  ) {
    throw new Error(
      `Workflow Package ${resourceType} indexed Run resource identity disagrees with its payload.`,
    );
  }
}

function assertLibraryRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: WorkflowPackageIndexedRunIdentity,
  resourceType:
 LibraryScopedResourceType,
): void {
  assertIndexedResourceIdentity(payload, run, resourceType);
  assertLibraryIndexedRunIdentity(run, resourceType);
}

/**
 * EVERY RESOURCE TYPE THAT LIVES IN THE LIBRARY rather than in a project.
 *
 * Named once because it was written out twice, in two adjacent helpers that
 * must agree -- and adding a tenth lane meant editing both, which is precisely
 * how the second copy drifts from the first. A library Run asserts
 * `projectId === WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID`, `shotId: null` and
 * `stage: null`; a project one does not.
 */
type LibraryScopedResourceType =
  | "item"
  | "location"
  | typeof CHARACTER_LOOK_RESOURCE_TYPE
  | CharacterManagedReferenceRecipe["resourceType"]
  | typeof CHARACTER_REFERENCE_RESOURCE_TYPE
  | typeof STYLE_PREVIEW_RESOURCE_TYPE
  | typeof LAB_RUN_RESOURCE_TYPE;

function assertLibraryIndexedRunIdentity(
  run: WorkflowPackageIndexedRunIdentity,
  resourceType:
 LibraryScopedResourceType,
): void {
  if (
    run.resourceType !== resourceType
    || typeof run.id !== "string"
    || run.id.trim().length === 0
    || typeof run.resourceId !== "string"
    || run.resourceId.trim().length === 0
    || run.projectId !== WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    || run.shotId !== null
    || run.stage !== null
  ) {
    throw new Error(
      `Workflow Package ${resourceType} indexed Run must use exact library scope without a Shot or stage.`,
    );
  }
}

function projectKeyframeSource(payload: WorkflowPackageJobPayload) {
  return projectKeyframeWorkflowPackageSourceIdentity(payload);
}

function assertProjectKeyframeRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: WorkflowPackageIndexedRunIdentity,
): void {
  assertIndexedResourceIdentity(payload, run, "project-keyframe");
  assertClosedProjectKeyframeRunIdentity(payload, run);
}

function assertProjectKeyframeIndexedRunIdentity(
  run: WorkflowPackageIndexedRunIdentity,
): asserts run is WorkflowPackageIndexedRunIdentity & {
  readonly shotId: string;
  readonly stage: "keyframe";
} {
  if (
    typeof run.id !== "string"
    || run.id.trim().length === 0
    || run.resourceType !== "project-keyframe"
    || typeof run.projectId !== "string"
    || run.projectId.trim().length === 0
    || typeof run.shotId !== "string"
    || run.shotId.trim().length === 0
    || run.resourceId !== run.shotId
    || run.stage !== "keyframe"
  ) {
    throw new Error(
      "Workflow Package project-keyframe cleanup requires exact indexed project, Shot, resource, and keyframe stage identity.",
    );
  }
}

/** The shipped item lane expressed through the generic resource boundary. */
export const ITEM_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: "item",
  parsePayload: assertItemWorkflowPackagePayload,
  assertRunIdentity: (payload, run) =>
    assertLibraryRunIdentity(payload, run, "item"),
  sourceName: itemSourceName,
  claim: ({ payload, run }) =>
    claimItemRender(
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
    ),
  adopt: ({ payload, run, output, assertLive }) =>
    adoptItemRender(
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
      output,
      assertLive,
    ),
  fail: async ({ run, reason, assertLive }) => {
    assertLibraryIndexedRunIdentity(run, "item");
    const result = await failItemRender(
      run.resourceId,
      run.id,
      reason,
      assertLive,
    );
    return {
      outcome: result.outcome,
      exactRunOwnerReleased: result.item?.promptId !== run.id,
    };
  },
  telemetry: () => ({ kind: "workflow-package" }),
  enginePreparation: (payload) => ({
    engine: payload.engine,
    skipFree: false,
  }),
} satisfies WorkflowPackageResourceAdapter);

/** The sovereign establishing-reference lane for one library location. */
/**
 * The sovereign text-to-image reference lane for one library character.
 *
 * The last library kind to get one. Note the Run scope assertion is the LIBRARY
 * shape — `projectId === WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID`, `shotId: null`,
 * `stage: null` — because a character belongs to the library, not to a project.
 *
 * `fail` returns `exactRunOwnerReleased` rather than trusting the outcome word:
 * `stale` from the store means somebody ELSE holds the view, which is a different
 * fact from "this Run released it", and conflating them loses a claim. The check
 * is that this Run no longer appears in `pending` for its own view.
 */
export const CHARACTER_REFERENCE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: CHARACTER_REFERENCE_RESOURCE_TYPE,
  parsePayload: assertCharacterReferencePayload,
  assertRunIdentity: (payload, run) =>
    assertLibraryRunIdentity(payload, run, CHARACTER_REFERENCE_RESOURCE_TYPE),
  sourceName: (payload) =>
    (payload.resource.sourceSnapshot as unknown as { name: string }).name,
  claim: ({ payload, run }) =>
    claimCharacterReferenceRender(
      payload.resource.id,
      characterReferenceViewOf(payload),
      run.id,
      payload.resource.sourceSha256,
    ),
  adopt: ({ payload, run, output, assertLive }) =>
    adoptCharacterReferenceRender(
      payload.resource.id,
      characterReferenceViewOf(payload),
      run.id,
      payload.resource.sourceSha256,
      output,
      assertLive,
    ),
  fail: async ({ run, reason, assertLive }) => {
    assertLibraryIndexedRunIdentity(run, CHARACTER_REFERENCE_RESOURCE_TYPE);
    // No payload here on purpose: a Run can fail before its payload ever parsed,
    // and the store finds the held view by Run id.
    const result = await failCharacterReferenceRender(
      run.resourceId,
      run.id,
      reason,
      assertLive,
    );
    const stillHeld = (result.character?.pending ?? []).some(
      (entry) => entry.promptId === run.id,
    );
    return { outcome: result.outcome, exactRunOwnerReleased: !stillHeld };
  },
  telemetry: () => ({ kind: "workflow-package" }),
  enginePreparation: (payload) => ({ engine: payload.engine, skipFree: false }),
} satisfies WorkflowPackageResourceAdapter);

/** The view a character reference Run renders, read from its frozen source. */
function characterReferenceViewOf(
  payload: WorkflowPackageJobPayload,
): CharacterReferenceRecipeView {
  const view = (payload.resource.sourceSnapshot as unknown as { view: unknown }).view;
  if (!isCharacterReferenceRecipeView(view)) {
    throw new Error("A character reference Run payload carries no valid view.");
  }
  return view;
}

/** The sovereign establishing-reference lane for one library location. */
export const LOCATION_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: "location",
  parsePayload: assertLocationEstablishingWorkflowPackagePayload,
  assertRunIdentity: (payload, run) =>
    assertLibraryRunIdentity(payload, run, "location"),
  sourceName: locationSourceName,
  claim: ({ payload, run }) =>
    claimLocationEstablishingRender(
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
    ),
  adopt: ({ payload, run, output, assertLive }) =>
    adoptLocationEstablishingRender(
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
      output,
      assertLive,
    ),
  fail: async ({ run, reason, assertLive }) => {
    assertLibraryIndexedRunIdentity(run, "location");
    const result = await failLocationEstablishingRender(
      run.resourceId,
      run.id,
      reason,
      assertLive,
    );
    return {
      outcome: result.outcome,
      exactRunOwnerReleased: result.location?.promptId !== run.id,
    };
  },
  telemetry: () => ({ kind: "workflow-package-location" }),
  enginePreparation: (payload) => ({
    engine: payload.engine,
    skipFree: false,
  }),
} satisfies WorkflowPackageResourceAdapter);

/**
 * Receipt-bound Look preview. Successful worker settlement proves a Candidate
 * only; the current Look image changes exclusively through explicit Use New.
 */
export const CHARACTER_LOOK_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: CHARACTER_LOOK_RESOURCE_TYPE,
  parsePayload: assertCharacterLookWorkflowPackagePayload,
  assertRunIdentity: assertCharacterLookWorkflowPackageRunIdentity,
  sourceName: (payload: WorkflowPackageJobPayload) =>
    characterLookWorkflowPackageSource(payload).characterId,
  claim: async ({ payload, run }) => {
    assertCharacterLookWorkflowPackageRunIdentity(payload, run);
    await assertCurrentCharacterLookRunAuthority(payload);
    return { outcome: "already-owned" as const };
  },
  adopt: ({ payload, run, output, assertLive }) =>
    settleCharacterLookOutputCandidate({
      payload,
      runId: run.id,
      output,
      assertLive,
    }),
  fail: async ({ run }) => {
    assertLibraryIndexedRunIdentity(run, CHARACTER_LOOK_RESOURCE_TYPE);
    return {
      outcome: "failed" as const,
      exactRunOwnerReleased: true,
    };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({
    kind: "workflow-package-character-look",
    subEntityName: characterLookWorkflowPackageSource(payload).lookId,
  }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => ({
    engine: payload.engine,
    skipFree: false,
  }),
} satisfies WorkflowPackageResourceAdapter);

/** Project Style Proof comparison Candidate; settlement never adopts the style automatically. */
export const SCENE_BUILDER_STYLE_PROOF_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
  parsePayload: assertSceneBuilderStyleProofPayload,
  assertRunIdentity: assertSceneBuilderStyleProofRunIdentity,
  sourceName: (payload: WorkflowPackageJobPayload) =>
    sceneBuilderStyleProofSource(payload).concept.title,
  claim: async ({ payload, run }) => {
    assertSceneBuilderStyleProofRunIdentity(payload, run);
    await assertCurrentSceneBuilderStyleProofRunAuthority(payload);
    return { outcome: "already-owned" as const };
  },
  adopt: ({ payload, run, output, assertLive }) =>
    settleSceneBuilderStyleProofOutputCandidate({
      payload,
      runId: run.id,
      output,
      assertLive,
    }),
  fail: async ({ run }) => {
    if (
      run.resourceType !== SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE
      || !run.projectId
      || run.shotId !== null
      || run.stage !== null
    ) throw new Error("Style Proof cleanup requires exact project-scoped Run identity.");
    return { outcome: "failed" as const, exactRunOwnerReleased: true };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({
    kind: "workflow-package-project-style-proof",
    projectId: sceneBuilderStyleProofSource(payload).projectId,
  }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => ({
    engine: payload.engine,
    skipFree: false,
  }),
} satisfies WorkflowPackageResourceAdapter);

/** One unconditioned project Shot rendered by the exact sovereign Z-Image package. */
export const PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: "project-keyframe",
  parsePayload: assertProjectKeyframeWorkflowPackagePayload,
  assertRunIdentity: assertProjectKeyframeRunIdentity,
  sourceName: (payload: WorkflowPackageJobPayload) =>
    projectKeyframeSource(payload).shotId,
  claim: ({ payload, run }) => {
    const source = projectKeyframeSource(payload);
    return claimProjectKeyframeRenderForSource(
      source.projectId,
      source.shotId,
      run.id,
      payload.resource.sourceSha256,
      source.kind,
    );
  },
  adopt: ({ payload, run, output, assertLive }) => {
    const source = projectKeyframeSource(payload);
    /*
     * BOTH ARMS ADOPT since 2026-08-25. The fork is no longer "gate vs no gate"
     * -- review stopped being a gate -- it is a VERIFICATION difference: the
     * conditioned arm re-checks the output against its receipt checkpoint and
     * re-hashes the bytes before adopting, which the plain CAS does not do.
     */
    return source.kind === "artist-intent"
      ? adoptProjectKeyframeArtistOutput({ payload, runId: run.id, output, assertLive })
      : source.kind === "conditioned-qwen"
      ? adoptProjectKeyframeConditionedOutput({
          payload,
          runId: run.id,
          output,
          assertLive,
        })
      : adoptProjectKeyframeRenderForSource(
          source.projectId,
          source.shotId,
          run.id,
          payload.resource.sourceSha256,
          output,
          source.kind,
          assertLive,
        );
  },
  fail: async ({ run, reason, assertLive }) => {
    assertProjectKeyframeIndexedRunIdentity(run);
    const result = await failProjectKeyframeRender(
      run.projectId,
      run.shotId,
      run.id,
      reason,
      assertLive,
    );
    return {
      outcome: result.outcome,
      exactRunOwnerReleased: result.shot?.promptId !== run.id,
    };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({
    kind: "workflow-package-project-keyframe",
    projectId: projectKeyframeSource(payload).projectId,
  }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => {
    /* THE LAST DOOR BEFORE THE GPU (#165): a klein still that reaches a machine without klein's weights fails here by name. */
    const engine = (payload.resource.sourceSnapshot as { engine?: unknown }).engine;
    const refusal = stillEngineHardwareRefusal(engine, currentRuntimePolicy().id);
    if (refusal) throw new Error(refusal);
    return { engine: payload.engine, skipFree: false };
  },
} satisfies WorkflowPackageResourceAdapter);

/**
 * Accepted Character Side inputs run through Qwen, but successful settlement
 * records an immutable output candidate only. Human review/adoption is a later
 * explicit transition and this adapter never imports the Character store.
 */
/**
 * Receipt-bound Side Qwen experiment; settlement never mutates inventory.
 * Since 2026-09-05 the Side and Headshot adapters are the generic one, which
 * settles a Run under the version its payload names (a registry bump while a
 * Run was queued or rendering used to strand it at settle: the hand-built
 * adapters bound the live definition through the compatibility wrappers).
 */
export const CHARACTER_SIDE_PROFILE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  );

/**
 * Accepted Headshot inputs use the same guarded Qwen Interface as Side. A
 * successful Run appends output-candidate evidence only; review/adoption stay
 * closed until their later explicit promotion.
 */
export const CHARACTER_HEADSHOT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  );

function createCharacterManagedReferenceResourceAdapter(
  definition: CharacterManagedReferenceRecipe,
): WorkflowPackageResourceAdapter {
  /*
   * THE RUN'S OWN VERSION (2026-09-05). The adapter is built per live
   * definition, but a Run admitted under a version that was live then and is
   * retired now (a registry bump while it was queued or rendering) still
   * carries that version in its payload. It is parsed, claimed and settled
   * under that version from the closed catalog, never under the live one,
   * whose epoch, prompt and package differ. A payload naming a version the
   * catalog does not hold, or another target, falls to the live definition,
   * which refuses it in its own words.
   */
  const own = (value: unknown): CharacterManagedReferenceRecipe => {
    const recipe = (value as { recipe?: { id?: unknown; version?: unknown } } | null)?.recipe;
    const catalogued =
      recipe && typeof recipe === "object"
        ? characterManagedReferenceRecipeForIdentity({ id: recipe.id, version: recipe.version })
        : null;
    return catalogued && catalogued.targetView === definition.targetView ? catalogued : definition;
  };
  return Object.freeze({
    resourceType: definition.resourceType,
    parsePayload: (value: unknown) =>
      assertCharacterManagedReferenceWorkflowPackagePayload(
        own(value),
        value,
      ),
    assertRunIdentity: (payload, run) =>
      assertCharacterManagedReferenceWorkflowPackageRunIdentity(
        own(payload),
        payload,
        run,
      ),
    sourceName: (payload: WorkflowPackageJobPayload) =>
      characterManagedReferenceWorkflowPackageSource(
        own(payload),
        payload,
      ).candidate.characterId,
    claim: async ({ payload, run }) => {
      assertCharacterManagedReferenceWorkflowPackageRunIdentity(
        own(payload),
        payload,
        run,
      );
      await assertCurrentCharacterManagedReferenceRunAuthority(
        own(payload),
        payload,
      );
      return { outcome: "already-owned" as const };
    },
    adopt: ({ payload, run, output, assertLive }) =>
      settleCharacterManagedReferenceOutputCandidate(own(payload), {
        payload,
        runId: run.id,
        output,
        assertLive,
    }),
    fail: async ({ run }) => {
      assertLibraryIndexedRunIdentity(run, definition.resourceType);
      return {
        outcome: "failed" as const,
        exactRunOwnerReleased: true,
      };
    },
    // Telemetry too reads the payload under its own version: bound to the live
    // definition it threw for a retired-version Run and the attempt row, with
    // its VRAM peak, was never written (found in review, 2026-09-05 evening).
    telemetry: (payload: WorkflowPackageJobPayload) => ({
      kind: `workflow-package-${definition.resourceType}`,
      subEntityName: characterManagedReferenceWorkflowPackageSource(
        own(payload),
        payload,
      ).candidate.characterId,
    }),
    enginePreparation: (payload: WorkflowPackageJobPayload) => ({
      engine: payload.engine,
      skipFree: false,
    }),
  } satisfies WorkflowPackageResourceAdapter);
}

/** Receipt-bound ¾ Left Qwen experiment; settlement never mutates inventory. */
export const CHARACTER_THREE_QUARTER_LEFT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  );

/** Receipt-bound ¾ Right Qwen experiment; settlement never mutates inventory. */
export const CHARACTER_THREE_QUARTER_RIGHT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  );

/** Receipt-bound Full Body Qwen experiment; settlement never mutates inventory. */
export const CHARACTER_FULL_BODY_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  );

/** Receipt-bound Back Qwen experiment; settlement never mutates inventory. */
export const CHARACTER_BACK_WORKFLOW_PACKAGE_RESOURCE_ADAPTER =
  createCharacterManagedReferenceResourceAdapter(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  );



/** Default production registry; every accepted resource has an exact adapter. */
/**
 * One storyboard panel sketch on the exact sovereign Z-Image package.
 *
 * PROJECT-SCOPED WITHOUT A SHOT, which is the Style Proof shape rather than the
 * item one. Three reasons, and the first is a hard compile error rather than a
 * preference:
 *
 *  - `assertLibraryRunIdentity` takes a CLOSED LITERAL UNION of resource types.
 *    "storyboard-panel" is not in it and cannot be passed through.
 *  - The store triple is keyed by (projectId, panelId), and `fail` can arrive
 *    with a null payload -- so the project id must be readable off the durable
 *    Run row, not off the payload.
 *  - A panel is not a Shot. It has no legal `stage`, and the ledger trigger
 *    ABORTs a storyboard-panel row that carries one.
 */
function assertStoryboardPanelRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: WorkflowPackageIndexedRunIdentity,
): void {
  assertStoryboardPanelIndexedRunIdentity(run);
  if (
    payload.resource.type !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || payload.resource.id !== run.resourceId
  ) {
    throw new Error(
      "Workflow Package storyboard-panel Run identity does not match its payload resource.",
    );
  }
}

function assertStoryboardPanelIndexedRunIdentity(
  run: WorkflowPackageIndexedRunIdentity,
): void {
  if (
    run.resourceType !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || typeof run.id !== "string" || run.id.trim().length === 0
    || typeof run.resourceId !== "string" || run.resourceId.trim().length === 0
    || typeof run.projectId !== "string" || run.projectId.trim().length === 0
    || run.projectId === WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    || run.shotId !== null
    || run.stage !== null
  ) {
    throw new Error(
      "Workflow Package storyboard-panel cleanup requires exact project scope without a Shot or stage.",
    );
  }
}

/**
 * THE REFERENCE ENGINE'S CHARACTER (2026-09-04) rides in the payload's
 * snapshot; the store cannot look it up itself and verifies the rest. A quick
 * payload carries none and the store derives the quick sha as it always did.
 */
function storyboardPanelClaimOptionsOf(payload: WorkflowPackageJobPayload): StoryboardPanelClaimOptions {
  /* A Film sketch's facts ride in its snapshot (issue #255), like the reference engine's character. */
  if (payload.recipe.id === STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID) {
    return { film: parseFilmPanelSketchFacts((payload.resource.sourceSnapshot as { facts?: unknown }).facts) };
  }
  if (payload.recipe.id !== STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID) return {};
  const snapshot = payload.resource.sourceSnapshot as { castReference?: StoryboardPanelClaimOptions["referenceCast"] };
  return { referenceCast: snapshot.castReference ?? null };
}

export const STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
  parsePayload: assertStoryboardPanelSketchPayload,
  assertRunIdentity: assertStoryboardPanelRunIdentity,
  sourceName: (payload: WorkflowPackageJobPayload) =>
    `Storyboard panel ${payload.resource.id.slice(0, 8)}`,
  claim: async ({ payload, run }) => {
    const result = await claimStoryboardPanelRender(
      run.projectId!,
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
      storyboardPanelClaimOptionsOf(payload),
    );
    return { outcome: result.outcome };
  },
  adopt: async ({ payload, run, output, assertLive }) => {
    const source = payload.resource.sourceSnapshot as { width: number; height: number };
    const result = await adoptStoryboardPanelRender(
      run.projectId!,
      payload.resource.id,
      run.id,
      payload.resource.sourceSha256,
      /* The drawing without the paper the model draws round it; see storyboard-sketch-paper. */
      { ref: await sketchRefWithoutPaper(output), width: source.width, height: source.height },
      assertLive,
      storyboardPanelClaimOptionsOf(payload),
    );
    return { outcome: result.outcome };
  },
  fail: async ({ run, reason, assertLive }) => {
    assertStoryboardPanelIndexedRunIdentity(run);
    const result = await failStoryboardPanelRender(
      run.projectId!,
      run.resourceId,
      run.id,
      reason,
      assertLive,
    );
    /*
     * Reported rather than inferred from the outcome word, exactly as the
     * character-reference adapter explains: `stale` means somebody ELSE holds
     * the slot, which is a different fact from "this Run released it", and
     * conflating them loses a claim.
     */
    return {
      outcome: result.outcome,
      exactRunOwnerReleased: result.panel?.artRunId !== run.id,
    };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({
    kind: "workflow-package-storyboard-panel",
    projectId: (payload.resource.sourceSnapshot as { projectId: string }).projectId,
  }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => {
    /*
     * THE LAST DOOR BEFORE THE GPU (#165): a comparison engine's Run that
     * reaches a machine without its weights -- a database carried off the
     * Spark, a queue that outlived a profile change -- fails here by name
     * instead of preparing an engine for files that are not there.
     */
    if (payload.recipe.id === STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID) {
      const engine = (payload.resource.sourceSnapshot as { engine?: unknown }).engine;
      const refusal = storyboardSketchEngineHardwareRefusal(engine, currentRuntimePolicy().id);
      if (refusal) throw new Error(refusal);
    }
    /* A Film sketch (issue #255): its place form draws on the klein edit graph, its words form on its board's engine. */
    if (payload.recipe.id === STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID) {
      const source = payload.resource.sourceSnapshot as { form: "place" | "words"; packageRevision: string };
      const refusal = storyboardPanelFilmSketchHostRefusal(source, currentRuntimePolicy().id);
      if (refusal) throw new Error(refusal);
    }
    return { engine: payload.engine, skipFree: false };
  },
} satisfies WorkflowPackageResourceAdapter);

/**
 * The style playground's preview lane.
 *
 * TWO THINGS DIFFER FROM EVERY OTHER LIBRARY ADAPTER, and both are the point of
 * the lane rather than shortcuts:
 *
 * `adopt` APPENDS. Every other resource here has one current image and adopting
 * replaces it. A style remembers every render it has ever produced, chosen or
 * not, because the producer asked for exactly that -- the GPU time is the
 * expensive part and a variant passed over at 9pm is one they may want at 10.
 * Choosing which render represents the style is a separate, later act.
 *
 * `fail` reports release by the preview slot rather than by an image pointer,
 * for the reason the character lanes record: "stale" from the store means
 * somebody ELSE holds the slot, which is a different fact from "this Run
 * released it", and conflating them loses a claim.
 */
function assertStoryboardConceptIndexedRunIdentity(run: WorkflowPackageIndexedRunIdentity): void {
  if (
    run.resourceType !== STORYBOARD_CONCEPT_RESOURCE_TYPE
    || typeof run.id !== "string" || run.id.trim().length === 0
    || typeof run.resourceId !== "string" || run.resourceId.trim().length === 0
    || typeof run.projectId !== "string" || run.projectId.trim().length === 0
    || run.projectId === WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    || run.shotId !== null
    || run.stage !== null
  ) {
    throw new Error("Workflow Package storyboard-concept cleanup requires exact project scope without a Shot or stage.");
  }
}

/**
 * THE CONCEPT LANE'S ADAPTER (#118): a world concept on the board, drawn
 * once from its own four blocks. Claim, adopt and fail land on the board's
 * concept exactly as the panel adapter's land on a panel.
 */
export const STORYBOARD_CONCEPT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: STORYBOARD_CONCEPT_RESOURCE_TYPE,
  parsePayload: assertStoryboardConceptPreviewPayload,
  assertRunIdentity: (payload: WorkflowPackageJobPayload, run: WorkflowPackageIndexedRunIdentity) => {
    assertStoryboardConceptIndexedRunIdentity(run);
    if (payload.resource.type !== STORYBOARD_CONCEPT_RESOURCE_TYPE || payload.resource.id !== run.resourceId) {
      throw new Error("Workflow Package storyboard-concept Run identity does not match its payload resource.");
    }
  },
  sourceName: (payload: WorkflowPackageJobPayload) => `Storyboard concept ${payload.resource.id.slice(0, 8)}`,
  claim: async ({ payload, run }) => {
    const result = await claimStoryboardConceptRender(run.projectId!, payload.resource.id, run.id, payload.resource.sourceSha256);
    return { outcome: result.outcome };
  },
  adopt: async ({ payload, run, output, assertLive }) => {
    const source = payload.resource.sourceSnapshot as { width: number; height: number };
    const result = await adoptStoryboardConceptRender(
      run.projectId!, payload.resource.id, run.id, payload.resource.sourceSha256,
      { ref: output, width: source.width, height: source.height },
      assertLive,
    );
    return { outcome: result.outcome };
  },
  fail: async ({ run, reason, assertLive }) => {
    assertStoryboardConceptIndexedRunIdentity(run);
    const result = await failStoryboardConceptRender(run.projectId!, run.resourceId, run.id, reason, assertLive);
    return { outcome: result.outcome, exactRunOwnerReleased: result.concept?.artRunId !== run.id };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({
    kind: "workflow-package-storyboard-concept",
    projectId: (payload.resource.sourceSnapshot as { projectId: string }).projectId,
  }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => ({ engine: payload.engine, skipFree: false }),
} satisfies WorkflowPackageResourceAdapter);

export const STYLE_PREVIEW_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: STYLE_PREVIEW_RESOURCE_TYPE,
  parsePayload: assertStylePreviewPayload,
  assertRunIdentity: (payload, run) =>
    assertLibraryRunIdentity(payload, run, STYLE_PREVIEW_RESOURCE_TYPE),
  sourceName: (payload) =>
    (payload.resource.sourceSnapshot as unknown as { id: string }).id,
  claim: ({ payload, run }) =>
    claimStylePreview(payload.resource.id, run.id, payload.resource.sourceSha256),
  adopt: ({ payload, run, output }) =>
    adoptStylePreview(payload.resource.id, run.id, payload.resource.sourceSha256, {
      ref: output,
      /*
       * THE PROMPT COMES FROM THE SNAPSHOT, which the payload assertion has
       * already proved is byte-identical to the bound prompt. Reading it back
       * off the bindings would be a second source for one fact.
       */
      /*
       * THE BOUND PROMPT, which the payload assertion has already proved is
       * what this style and this subject compose to. Recomposing it here would
       * be a second source for one fact.
       */
      prompt: String(
        payload.bindings.find((binding) => binding.slotId === "prompt")?.value ?? "",
      ),
      seed: Number(
        payload.bindings.find((binding) => binding.slotId === "seed")?.value ?? 0,
      ),
      /* The scene, so a remembered render knows what it can be compared with. */
      subject: resolveStyleSubject(
        (payload.intent as { subject?: unknown } | null)?.subject as
          Partial<StylePreviewSubject> | null,
      ),
    }),
  fail: async ({ run, reason }) => {
    assertLibraryIndexedRunIdentity(run, STYLE_PREVIEW_RESOURCE_TYPE);
    const result = await failStylePreview(run.resourceId, run.id, reason);
    return {
      outcome: result.outcome,
      exactRunOwnerReleased: result.style?.previewRunId !== run.id,
    };
  },
  telemetry: () => ({ kind: "workflow-package" }),
  enginePreparation: (payload) => ({ engine: payload.engine, skipFree: false }),
} satisfies WorkflowPackageResourceAdapter);

function assertShotClipEffectIndexedRunIdentity(run: WorkflowPackageIndexedRunIdentity): void {
  if (
    run.resourceType !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
    || typeof run.id !== "string" || run.id.trim().length === 0
    || typeof run.resourceId !== "string" || run.resourceId.trim().length === 0
    || typeof run.projectId !== "string" || run.projectId.trim().length === 0
    || run.projectId === WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    || typeof run.shotId !== "string" || run.shotId.trim().length === 0
    || run.stage !== "clip"
  ) {
    throw new Error("Workflow Package clip effect Runs require exact project and Shot scope at the clip stage.");
  }
}

function shotClipEffectCandidateOf(payload: WorkflowPackageJobPayload) {
  const source = shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot);
  return {
    source,
    candidate: {
      id: source.candidateId,
      shotId: source.shotId,
      candidateKind: SHOT_CLIP_EFFECT_CANDIDATE_KIND,
      sourceClip: { filename: source.sourceClip.filename, subfolder: source.sourceClip.subfolder, type: source.sourceClip.type },
    } as const,
  };
}

const WINDOW_ADOPTION = { applied: "adopted", already: "already-adopted", stale: "stale", missing: "missing" } as const;
const WINDOW_FAILURE = { applied: "failed", already: "already-failed", stale: "stale", missing: "missing" } as const;

/**
 * A settled or failed window wakes its candidate's orchestrator, so a long clip
 * carries on even when the process that admitted the first window has since
 * restarted. Imported when needed: the orchestrator admits through the worker
 * this adapter belongs to.
 */
function kickClipEffectWindows(candidateId: string): void {
  void import("@/lib/projects/shot-clip-effect-windows-server")
    .then((windows) => windows.ensureClipEffectWindowsWorker(candidateId))
    .catch(() => { /* the artist's Resume starts it again */ });
}

/**
 * THE CLIP EFFECT LANE'S ADAPTER (2026-09-14): a Creative Lab IC-LoRA on one
 * Shot's clip. Claim, adopt and fail land on the candidate record the Run owns
 * (the same id as the Run); adopting settles the candidate and never touches
 * the Shot, which changes only when the artist uses the result.
 */
/*
 * A SHOT'S LONGER TAKE (2026-12-06, lib/projects/shot-extend-take-contract.ts) shares the clip candidate's ledger
 * shape, and the registry holds one adapter per resource type, so this adapter reads both Recipes: a payload whose
 * Recipe is `shot-extend-take` is parsed, claimed, settled and prepared by the longer take's contract; every other
 * payload is a clip effect's, exactly as before.
 */
function shotExtendTakeCandidateOf(payload: WorkflowPackageJobPayload) {
  const source = shotExtendTakeSourceSnapshot(payload.resource.sourceSnapshot);
  return {
    source,
    candidate: {
      id: source.candidateId,
      shotId: source.shotId,
      candidateKind: SHOT_EXTEND_TAKE_CANDIDATE_KIND,
      sourceClip: { filename: source.sourceClip.filename, subfolder: source.sourceClip.subfolder, type: source.sourceClip.type },
    } as const,
  };
}

/*
 * A SHOT'S RETAKEN STRETCH (2026-12-08, lib/projects/shot-retake-take-contract.ts) shares the same ledger shape and is
 * read the same way: a payload whose Recipe is `shot-retake-take` is parsed, claimed, settled and prepared by the
 * retake's contract.
 */
function shotRetakeTakeCandidateOf(payload: WorkflowPackageJobPayload) {
  const source = shotRetakeTakeSourceSnapshot(payload.resource.sourceSnapshot);
  return {
    source,
    candidate: {
      id: source.candidateId,
      shotId: source.shotId,
      candidateKind: SHOT_RETAKE_TAKE_CANDIDATE_KIND,
      sourceClip: { filename: source.sourceClip.filename, subfolder: source.sourceClip.subfolder, type: source.sourceClip.type },
    } as const,
  };
}

/*
 * SEVERAL SHOTS AS ONE TAKE (2026-12-10, lib/projects/film-multishot-take-contract.ts) shares the same ledger shape: a
 * payload whose Recipe is `film-multishot-take` is parsed, claimed, settled and prepared by its own contract. Its record
 * is the whole take's (scoped to the first shot); settling it wakes the CPU split, which cuts each shot's piece.
 */
function filmMultishotTakeCandidateOf(payload: WorkflowPackageJobPayload) {
  const source = filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot);
  const still = source.shots[0].still;
  return {
    source,
    candidate: {
      id: source.candidateId,
      shotId: source.shotId,
      candidateKind: FILM_MULTISHOT_TAKE_CANDIDATE_KIND,
      sourceClip: { filename: still.filename, subfolder: still.subfolder, type: still.type },
    } as const,
  };
}

/** The settled take is cut into its shots' pieces in the background; imported when needed (it admits nothing). */
function kickFilmMultishotSplit(candidateId: string): void {
  void import("@/lib/projects/film-multishot-take-server")
    .then((server) => server.kickFilmMultishotSplit(candidateId))
    .catch(() => { /* the artist's "Cut the pieces" starts it again */ });
}

/** The four Recipes this adapter reads, by `recipe.id`: a multi-shot take, a longer take, a retaken stretch, or (every other payload) a clip effect. */
function parseClipCandidatePayload(value: unknown): WorkflowPackageJobPayload {
  if (isFilmMultishotTakePayload(value)) return assertFilmMultishotTakePayload(value);
  if (isShotExtendTakePayload(value)) return assertShotExtendTakePayload(value);
  if (isShotRetakeTakePayload(value)) return assertShotRetakeTakePayload(value);
  return assertShotClipEffectPayload(value);
}

export const SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: SHOT_CLIP_EFFECT_RESOURCE_TYPE,
  parsePayload: parseClipCandidatePayload,
  assertRunIdentity: (payload: WorkflowPackageJobPayload, run: WorkflowPackageIndexedRunIdentity) => {
    assertShotClipEffectIndexedRunIdentity(run);
    if (isFilmMultishotTakePayload(payload)) {
      const take = filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot);
      if (
        payload.resource.type !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
        || payload.resource.id !== run.resourceId
        || take.candidateId !== run.resourceId
        || take.candidateId !== run.id
        || take.projectId !== run.projectId
        || take.shotId !== run.shotId
      ) {
        throw new Error("Workflow Package multi-shot take Run identity does not match its payload resource.");
      }
      return;
    }
    if (isShotRetakeTakePayload(payload)) {
      const retake = shotRetakeTakeSourceSnapshot(payload.resource.sourceSnapshot);
      if (
        payload.resource.type !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
        || payload.resource.id !== run.resourceId
        || retake.candidateId !== run.resourceId
        || retake.candidateId !== run.id
        || retake.projectId !== run.projectId
        || retake.shotId !== run.shotId
      ) {
        throw new Error("Workflow Package retake Run identity does not match its payload resource.");
      }
      return;
    }
    if (isShotExtendTakePayload(payload)) {
      const extend = shotExtendTakeSourceSnapshot(payload.resource.sourceSnapshot);
      if (
        payload.resource.type !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
        || payload.resource.id !== run.resourceId
        || extend.candidateId !== run.resourceId
        || extend.candidateId !== run.id
        || extend.projectId !== run.projectId
        || extend.shotId !== run.shotId
      ) {
        throw new Error("Workflow Package longer take Run identity does not match its payload resource.");
      }
      return;
    }
    const source = shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot);
    if (
      payload.resource.type !== SHOT_CLIP_EFFECT_RESOURCE_TYPE
      || payload.resource.id !== run.resourceId
      || source.candidateId !== run.resourceId
      /* A one-pass Run is its candidate; a window Run is one of several Runs that share the candidate as their resource. */
      || (source.window ? shotClipEffectPayloadRunId(payload) !== run.id : source.candidateId !== run.id)
      || source.projectId !== run.projectId
      || source.shotId !== run.shotId
    ) {
      throw new Error("Workflow Package clip effect Run identity does not match its payload resource.");
    }
  },
  sourceName: (payload: WorkflowPackageJobPayload) => {
    if (isFilmMultishotTakePayload(payload)) {
      const take = filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot);
      return `${take.shots.length} shots as one take from shot ${take.shotId.slice(0, 8)}`;
    }
    if (isShotRetakeTakePayload(payload)) {
      const retake = shotRetakeTakeSourceSnapshot(payload.resource.sourceSnapshot);
      return `Retake ${Number(retake.startSeconds.toFixed(2))}-${Number(retake.endSeconds.toFixed(2))} s on shot ${retake.shotId.slice(0, 8)}`;
    }
    if (isShotExtendTakePayload(payload)) {
      const extend = shotExtendTakeSourceSnapshot(payload.resource.sourceSnapshot);
      return `Longer take (+${Number(extend.extendSeconds.toFixed(2))} s) on shot ${extend.shotId.slice(0, 8)}`;
    }
    const source = shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot);
    return `${clipEffect(source.effectId)?.label ?? source.effectId} on shot ${source.shotId.slice(0, 8)}`;
  },
  claim: async ({ payload, run }) => {
    if (isFilmMultishotTakePayload(payload)) {
      const result = await claimLtxClipCandidateRender({ ...filmMultishotTakeCandidateOf(payload).candidate, runId: run.id });
      return { outcome: result.outcome };
    }
    if (isShotRetakeTakePayload(payload)) {
      const result = await claimLtxClipCandidateRender({ ...shotRetakeTakeCandidateOf(payload).candidate, runId: run.id });
      return { outcome: result.outcome };
    }
    if (isShotExtendTakePayload(payload)) {
      const result = await claimLtxClipCandidateRender({ ...shotExtendTakeCandidateOf(payload).candidate, runId: run.id });
      return { outcome: result.outcome };
    }
    const { source, candidate } = shotClipEffectCandidateOf(payload);
    if (source.window) return claimLtxClipCandidateWindow({ id: source.candidateId, index: source.window.index, runId: run.id });
    const result = await claimLtxClipCandidateRender({ ...candidate, runId: run.id });
    return { outcome: result.outcome };
  },
  adopt: async ({ payload, run, output }) => {
    if (isFilmMultishotTakePayload(payload)) {
      const { source, candidate } = filmMultishotTakeCandidateOf(payload);
      const result = await settleLtxClipCandidateRender({ ...candidate, runId: run.id, video: output });
      if (result.outcome === "adopted" || result.outcome === "already-adopted") kickFilmMultishotSplit(source.candidateId);
      return { outcome: result.outcome };
    }
    if (isShotRetakeTakePayload(payload)) {
      const result = await settleLtxClipCandidateRender({ ...shotRetakeTakeCandidateOf(payload).candidate, runId: run.id, video: output });
      return { outcome: result.outcome };
    }
    if (isShotExtendTakePayload(payload)) {
      const result = await settleLtxClipCandidateRender({ ...shotExtendTakeCandidateOf(payload).candidate, runId: run.id, video: output });
      return { outcome: result.outcome };
    }
    const { source, candidate } = shotClipEffectCandidateOf(payload);
    if (source.window) {
      const settled = await settleLtxClipCandidateWindow({ id: source.candidateId, index: source.window.index, runId: run.id, video: output });
      kickClipEffectWindows(source.candidateId);
      return { outcome: WINDOW_ADOPTION[settled.outcome] };
    }
    const result = await settleLtxClipCandidateRender({ ...candidate, runId: run.id, video: output });
    return { outcome: result.outcome };
  },
  fail: async ({ run, reason }) => {
    assertShotClipEffectIndexedRunIdentity(run);
    /* A candidate holds no Shot: the ledger row is the only owner, so a failed or stale candidate never strands one. */
    const record = await getRenderById(run.resourceId);
    const window = record?.windows?.entries.find((entry) => entry.runId === run.id) ?? null;
    if (window) {
      const failed = await failLtxClipCandidateWindow({ id: run.resourceId, index: window.index, runId: run.id, reason });
      kickClipEffectWindows(run.resourceId);
      return { outcome: WINDOW_FAILURE[failed.outcome], exactRunOwnerReleased: true };
    }
    const result = await failLtxClipCandidateRender({ id: run.resourceId, runId: run.id, reason });
    return { outcome: result.outcome, exactRunOwnerReleased: result.exactRunOwnerReleased };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => isFilmMultishotTakePayload(payload)
    ? { kind: "workflow-package-multishot-take", projectId: filmMultishotTakeSourceSnapshot(payload.resource.sourceSnapshot).projectId }
    : isShotRetakeTakePayload(payload)
    ? { kind: "workflow-package-retake-take", projectId: shotRetakeTakeSourceSnapshot(payload.resource.sourceSnapshot).projectId }
    : isShotExtendTakePayload(payload)
      ? { kind: "workflow-package-extend-take", projectId: shotExtendTakeSourceSnapshot(payload.resource.sourceSnapshot).projectId }
      : { kind: "workflow-package-clip-effect", projectId: shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot).projectId },
  enginePreparation: (payload: WorkflowPackageJobPayload) => {
    if (isFilmMultishotTakePayload(payload)) {
      /* THE LAST DOOR BEFORE THE GPU for a multi-shot take: off the DGX Spark it fails here by name. */
      const refusal = workflowPackagesHostRefusal("Shoot as one take", LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST, currentRuntimePolicy().id);
      if (refusal) throw new Error(refusal);
      return { engine: payload.engine, skipFree: false, forceUnload: true };
    }
    if (isShotRetakeTakePayload(payload)) {
      /* THE LAST DOOR BEFORE THE GPU for a retake: off the DGX Spark it fails here by name. */
      const refusal = shotRetakeHostRefusal(currentRuntimePolicy().id);
      if (refusal) throw new Error(refusal);
      return { engine: payload.engine, skipFree: false, forceUnload: true };
    }
    if (isShotExtendTakePayload(payload)) {
      /* THE LAST DOOR BEFORE THE GPU for a longer take: off the DGX Spark it fails here by name. */
      const refusal = shotExtendHostRefusal(currentRuntimePolicy().id);
      if (refusal) throw new Error(refusal);
      return { engine: payload.engine, skipFree: false, forceUnload: true };
    }
    /* THE LAST DOOR BEFORE THE GPU: a clip effect Run that reaches a machine without the BF16 weights fails here by name. */
    const source = shotClipEffectSourceSnapshot(payload.resource.sourceSnapshot);
    const refusal = clipEffectHardwareRefusal(source.effectId, currentRuntimePolicy().id);
    if (refusal) throw new Error(refusal);
    /* The INT8 LTX load (21.5 GB transformer, 15.4 GB Gemma) starts from a clean handoff: resident sketch and still models are unloaded first. */
    return { engine: payload.engine, skipFree: false, forceUnload: true };
  },
} satisfies WorkflowPackageResourceAdapter);

/**
 * A settled or failed Lab Run wakes the Upscale or Video -> Video chain it is a
 * window of, if it is one, so a long clip carries on even after the process
 * that admitted the first window restarted. Imported when needed: the chain
 * admits through the worker this adapter belongs to.
 */
function kickLabChainForRun(runId: string): void {
  void import("@/lib/lab/lab-chain-server")
    .then((chains) => chains.kickLabChainForRun(runId))
    .catch(() => { /* the artist's Resume starts it again */ });
}

/**
 * THE R&D LAB'S ADAPTER (2026-09-26): one pure experiment, library-scoped,
 * that owns itself.
 *
 * A Lab Run's resource id IS its Run id, and its curation row is written in
 * the same transaction as the Run, so there is no shared resource to claim
 * and nothing another Run could hold: `claim` proves the row exists with the
 * source digest this payload carries, `adopt` stamps it settled (the output
 * itself is the receipt's and the ledger's), and `fail` releases nothing
 * because nothing was held. `parsePayload` rebuilds the payload from its own
 * source and requires byte equality, so the prompt slot receives the
 * artist's bytes and nothing else.
 *
 * Before it stamps the Run settled, `adopt` files what the take's receipt
 * learns at settle (lib/lab/lab-settle-evidence-server.ts): the decoded-planes
 * digest of a take, and a Prism take's re-hashed tap tensors. Best-effort by
 * contract: that step never throws, so evidence about a take never decides
 * whether the take is adopted.
 *
 * Every Lab load is a clean handoff (`forceUnload`) WHERE MODELS DO NOT STAY
 * RESIDENT: the owner asked for quality over speed, and unloading resident
 * sketch or still models before a load is how the clip effects already get
 * one. On a host whose profile keeps models resident (the DGX Spark: 128 GB
 * unified memory, `keepModelsResident`), an INT8 Lab load takes the same warm
 * path as production (owner, 2026-11-12: "the dgx doesnt need that"): the
 * residency guardian still frees when the host is short or a heavy model has
 * leaked (model-residency.ts). A heavy manifest (BF16, dev with the distilled
 * LoRA: a guardian floor of its own) stays a clean handoff on every host. The
 * 5090 profile does not keep models resident, so it is unchanged. A manifest the memory-policy
 * requirement table names (a BF16 transformer, or the dev transformer with
 * the distilled LoRA) also carries the guardian's own BF16 floor, the one the
 * only measured d0 LTX load passed, and the guardian's memory-policy
 * precondition reads the same manifest.
 */
export const LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: LAB_RUN_RESOURCE_TYPE,
  parsePayload: assertLabRunPayload,
  assertRunIdentity: (payload, run) => {
    assertLibraryRunIdentity(payload, run, LAB_RUN_RESOURCE_TYPE);
    assertLabRunIdentity(payload, run);
  },
  sourceName: (payload) => {
    const source = labRunSourceOf(payload);
    return `Lab ${source.mode} · ${source.packageId}`;
  },
  claim: async ({ payload, run }) => {
    const row = readLabRunForWorker(run.id);
    if (!row) return { outcome: "missing" as const };
    return { outcome: row.sourceSha256 === payload.resource.sourceSha256 ? "already-owned" as const : "diverged" as const };
  },
  adopt: async ({ payload, run, output }) => {
    await recordLabSettleEvidence({ runId: run.id, payload, output });
    const outcome = settleLabRun(run.id, payload.resource.sourceSha256, new Date().toISOString());
    kickLabChainForRun(run.id);
    return { outcome };
  },
  fail: async ({ run }) => {
    assertLibraryIndexedRunIdentity(run, LAB_RUN_RESOURCE_TYPE);
    kickLabChainForRun(run.id);
    return { outcome: "failed" as const, exactRunOwnerReleased: true };
  },
  telemetry: () => ({ kind: "workflow-package-lab-run" }),
  enginePreparation: (payload) => {
    /* One rule, shared with the Visualize tab's memory level (lib/lab/lab-admission-floors.ts). */
    const heavyFloor = labRunMinFreeBytesOverride(payload);
    return {
      engine: payload.engine,
      skipFree: false,
      forceUnload: heavyFloor !== undefined || !currentRuntimePolicy().keepModelsResident,
      ...(heavyFloor !== undefined ? { minFreeBytes: heavyFloor } : {}),
    };
  },
} satisfies WorkflowPackageResourceAdapter);

export const DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS =
  defineWorkflowPackageResourceAdapters([
    ITEM_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_REFERENCE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    LOCATION_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_LOOK_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    SCENE_BUILDER_STYLE_PROOF_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_SIDE_PROFILE_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_HEADSHOT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_THREE_QUARTER_LEFT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_THREE_QUARTER_RIGHT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_FULL_BODY_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    CHARACTER_BACK_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    STORYBOARD_CONCEPT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    STYLE_PREVIEW_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    FILM_OUTFIT_PREVIEW_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  ]);
