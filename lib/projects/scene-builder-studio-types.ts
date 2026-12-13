import type { ComfyRef, Energy } from "./types";
import type { SceneBuilderSourceArtifactV1 } from "./scene-builder-types";

export type SceneBuilderReferenceRole =
  | "series-style-bible"
  | "project-storyboard"
  | "scene-board"
  | "visual-style-reference"
  | "other-planning-evidence";

export interface SceneBuilderReferenceArtifactV1 extends SceneBuilderSourceArtifactV1 {
  declaredRole: SceneBuilderReferenceRole;
  suggestedRole: SceneBuilderReferenceRole;
  summary: string;
  confidence: number;
}

export interface SceneBuilderStyleEvidenceV1 {
  sourceArtifactId: string;
  region: string;
  observation: string;
  confidence: number;
}

export interface SceneBuilderArtDirectionV1 {
  renderingMedium: string;
  palette: string[];
  lighting: string;
  composition: string;
  scale: string;
  materials: string[];
  characterLanguage: string;
  environmentLanguage: string;
  motionLanguage: string;
  motifs: string[];
  temporalEvolution: string;
  exclusions: string[];
  evidence: SceneBuilderStyleEvidenceV1[];
}

export interface SceneBuilderStyleConceptV1 {
  id: string;
  title: string;
  description: string;
  palette: string[];
  lighting: string;
  composition: string;
  materials: string[];
  motifs: string[];
  characterTreatment: string;
  environmentTreatment: string;
  variationFromFaithful: string;
  styleContract: string;
  sha256: string;
}

export interface SceneBuilderStudioSceneV1 {
  id: string;
  sceneNumber: number;
  start: number;
  end: number;
  title: string;
  description: string;
  camera: string;
  mood: string;
  color: string;
  confidence: number;
}

export interface SceneBuilderStyleSelectionV1 {
  conceptId: string;
  conceptSha256: string;
  selectedAt: string;
}

export type SceneBuilderShotTransitionIntentV1 =
  | "scene-start"
  | "direct-continuation"
  | "match-cut"
  | "hard-cut";

/** Producer-reviewed source whose exact bytes own Style Proof visual authority. */
export interface SceneBuilderStyleAnchorV1 {
  sourceArtifactId: string;
  sourceSha256: string;
  selectedAt: string;
}

export interface SceneBuilderAdoptedStyleProofV1 {
  runId: string;
  ref: ComfyRef;
  artifactSha256: string;
  byteLength: number;
  outputReceiptEventId: string;
  humanVerdictEventId: string;
  adoptedAt: string;
}

export interface SceneBuilderShotPlanItemV1 {
  id: string;
  sceneId: string;
  sceneNumber: number;
  order: number;
  start: number;
  end: number;
  label: string;
  purpose: string;
  /**
   * Editorial boundary contract. Direct continuation must inherit the previous
   * visible result; match/hard cuts keep story continuity without forcing the
   * next keyframe to copy the prior frame.
   */
  transitionIntent?: SceneBuilderShotTransitionIntentV1;
  /** Producer continuity contract: what this Shot inherits from the prior Shot/Scene. */
  continuityIn?: string;
  /** Exact visible state that must be present in the opening keyframe. */
  openingState?: string;
  /** Opening-frame visual description; appearance belongs to the keyframe. */
  visual?: string;
  action: string;
  /** One to three ordered changes inside one continuous camera setup. */
  motionBeats?: string[];
  framing: string;
  camera: string;
  mood: string;
  endState?: string;
  /** Producer continuity contract: what the next Shot/Scene must inherit. */
  continuityOut?: string;
  audio?: string;
  atmosphere?: string;
  energy: Energy;
  featuresCharacter: boolean;
  /** Legacy alias and exact keyframe prompt for stored V1 plans. */
  prompt: string;
  keyframePrompt?: string;
  motionPrompt?: string;
}

export interface SceneBuilderShotPlanV1 {
  version: 1;
  id: string;
  sourceSetSha256: string;
  styleConceptSha256: string;
  styleProofRunId: string;
  styleProofArtifactSha256: string;
  planner: {
    kind: "local-cpu-vlm";
    model: string;
    /**
     * Which take budget divided this plan. Historic plans keep the legacy policy
     * because that is what actually cut them — a new value rather than a rewrite,
     * so a stored plan keeps saying how it was made.
     *
     * The 2.5 value deliberately carries no number. Its first draft was
     * `semantic-ltx25-10s-v1`, which was wrong within a day when the budget moved
     * to the model's 20s horizon; a provenance label that encodes a tunable
     * becomes a lie the moment the tunable changes. It names the LANE, and the
     * budget that cut the plan is recoverable from the slot durations themselves.
     * Safe to rename because no plan was ever persisted with the numbered form.
     */
    timingPolicy: "semantic-ltx-5.04-v1" | "semantic-ltx25-v1";
  };
  items: SceneBuilderShotPlanItemV1[];
  warnings: string[];
  createdAt: string;
  appliedAt?: string;
}

export type SceneBuilderShotPlanningPhaseV1 =
  | "queued"
  | "preparing-model"
  | "planning-scene"
  | "assembling-plan"
  | "completed"
  | "failed";

export interface SceneBuilderShotPlanningSceneV1 {
  sceneId: string;
  sceneNumber: number;
  title: string;
  status: "pending" | "planning" | "completed";
  shotSlots: number;
  updatedAt?: string;
}

export interface SceneBuilderShotPlanningScopeV1 {
  kind: "all" | "batch" | "scene";
  sceneIds: string[];
  label: string;
}

/** Durable orchestrated planning progress; no media or render output is represented here. */
export interface SceneBuilderShotPlanningV1 {
  version: 1;
  id: string;
  status: "planning" | "completed" | "failed";
  phase: SceneBuilderShotPlanningPhaseV1;
  totalScenes: number;
  completedScenes: number;
  plannedShots: number;
  currentSceneNumber?: number;
  currentSceneTitle?: string;
  sceneCheckpoints?: SceneBuilderShotPlanningSceneV1[];
  scope?: SceneBuilderShotPlanningScopeV1;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  completedPlanId?: string;
  error?: string;
}

export type SceneBuilderAnalysisPhaseNameV1 =
  | "source-art"
  | "timing"
  | "style-synthesis"
  | "commit";

/** Public, read-only projection of the durable Reference Pack analysis phase ledger. */
export interface SceneBuilderAnalysisProgressV1 {
  version: 1;
  batchId: string;
  status: "running" | "completed" | "failed" | "stopped";
  currentPhase: string;
  sessionId?: string;
  sources: Array<{
    sourceIndex: number;
    originalName: string;
    declaredRole: string;
  }>;
  phases: Array<{
    name: SceneBuilderAnalysisPhaseNameV1;
    sourceIndex?: number;
    status: "running" | "completed" | "failed" | "stopped";
    startedAt: string;
    completedAt?: string;
    responseSha256?: string;
    error?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface SceneBuilderStudioSessionV1 {
  version: 1;
  id: string;
  scope:
    | { kind: "project" }
    | { kind: "scene"; sceneNumber: number };
  sources: SceneBuilderReferenceArtifactV1[];
  sourceSetSha256: string;
  analyzer: {
    kind: "local-cpu-vlm" | "orchestrated-vlm";
    model: string;
    batchId?: string;
    phases?: Array<{
      name: "source-art" | "timing" | "style-synthesis";
      sourceArtifactIds: string[];
      responseSha256: string;
      completedAt: string;
    }>;
  };
  concept: string;
  artDirection: SceneBuilderArtDirectionV1;
  artDirectionSha256: string;
  styleConcepts: SceneBuilderStyleConceptV1[];
  conceptSetSha256: string;
  scenes: SceneBuilderStudioSceneV1[];
  warnings: string[];
  styleAnchor?: SceneBuilderStyleAnchorV1;
  selectedStyle?: SceneBuilderStyleSelectionV1;
  adoptedStyleProof?: SceneBuilderAdoptedStyleProofV1;
  shotPlanning?: SceneBuilderShotPlanningV1;
  shotPlan?: SceneBuilderShotPlanV1;
  createdAt: string;
  updatedAt: string;
}

export interface SceneBuilderStudioStateV1 {
  version: 1;
  sessions: SceneBuilderStudioSessionV1[];
  activeSessionId?: string;
}

export interface SceneBuilderShotProvenanceV1 {
  version: 1;
  sessionId: string;
  sourceSetSha256: string;
  shotPlanId: string;
  shotPlanItemId: string;
  styleConceptId: string;
  styleConceptSha256: string;
  styleProofRunId: string;
  styleProofArtifactSha256: string;
  continuity?: {
    version: 1;
    continuityIn: string;
    openingState: string;
    endState: string;
    continuityOut: string;
  };
  transition?: {
    version: 1;
    intent: SceneBuilderShotTransitionIntentV1;
    priorShotId?: string;
    priorKeyframeRunId?: string | null;
    priorClipRunId?: string | null;
    visualAuthority: "plan" | "prior-keyframe" | "prior-clip";
    promptBase?: string;
    syncedAt?: string;
  };
  adoptedAt: string;
}
