import "server-only";

import {
  assertProjectKeyframeArtistWorkflowPackagePayload,
  assertProjectKeyframeArtistWorkflowPackageRunIdentity,
  parseProjectKeyframeArtistSourceSnapshot,
  PROJECT_KEYFRAME_ARTIST_RECIPE_ID,
  PROJECT_KEYFRAME_ARTIST_RECIPE_VERSIONS,
} from "@/lib/projects/project-keyframe-artist-workflow-package-contract";

import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  assertProjectKeyframeConditionedWorkflowPackageRunIdentity,
  isProjectKeyframeConditionedRecipe,
  projectKeyframeConditionedWorkflowPackageSource,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  assertProjectKeyframePlainWorkflowPackagePayload,
  projectProjectKeyframePlainWorkflowPackagePayload,
  PROJECT_KEYFRAME_RECIPE_ID,
  PROJECT_KEYFRAME_RECIPE_VERSION,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  parseProjectKeyframeWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import {
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  assertProjectKeyframeSketchWorkflowPackagePayload,
  assertProjectKeyframeSketchWorkflowPackageRunIdentity,
  PROJECT_KEYFRAME_SKETCH_RECIPE_ID,
  PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS,
  projectKeyframeSketchWorkflowPackageSource,
} from "@/lib/projects/project-keyframe-sketch-workflow-package-contract";

/** plain: z-image from words; conditioned-qwen: Qwen with the people's references; from-sketch: Qwen with the panel's sketch (2026-09-03). */
export type ProjectKeyframeWorkflowPackageSourceKind =
  | "plain"
  | "conditioned-qwen"
  | "from-sketch"
  | "artist-intent";

export interface ProjectKeyframeWorkflowPackageSourceIdentity {
  readonly kind: ProjectKeyframeWorkflowPackageSourceKind;
  readonly projectId: string;
  readonly shotId: string;
}

export interface ProjectKeyframeWorkflowPackageIndexedRunIdentity {
  readonly id: string;
  readonly projectId: string;
  readonly shotId: string | null;
  readonly stage: string | null;
  readonly resourceType: string;
  readonly resourceId: string;
}

function recipeKind(payload: WorkflowPackageJobPayload): ProjectKeyframeWorkflowPackageSourceKind {
  if (payload.recipe.id === PROJECT_KEYFRAME_ARTIST_RECIPE_ID
    && (PROJECT_KEYFRAME_ARTIST_RECIPE_VERSIONS as readonly string[]).includes(payload.recipe.version)) return "artist-intent";
  if (
    payload.recipe.id === PROJECT_KEYFRAME_RECIPE_ID
    && payload.recipe.version === PROJECT_KEYFRAME_RECIPE_VERSION
  ) return "plain";
  if (isProjectKeyframeConditionedRecipe(payload.recipe)) return "conditioned-qwen";
  if (
    payload.recipe.id === PROJECT_KEYFRAME_SKETCH_RECIPE_ID
    && (PROJECT_KEYFRAME_SKETCH_RECIPE_VERSIONS as readonly string[]).includes(payload.recipe.version)
  ) return "from-sketch";
  throw new Error(
    `Unsupported project-keyframe Recipe ${payload.recipe.id}@${payload.recipe.version}.`,
  );
}

/** Closed Recipe union for the one project-keyframe resource type. */
export function assertProjectKeyframeWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  const payload = parseWorkflowPackageJobPayload(value);
  const kind = recipeKind(payload);
  if (kind === "artist-intent") return assertProjectKeyframeArtistWorkflowPackagePayload(payload);
  if (kind === "plain") return assertProjectKeyframePlainWorkflowPackagePayload(payload);
  if (kind === "from-sketch") return assertProjectKeyframeSketchWorkflowPackagePayload(payload);
  return assertProjectKeyframeConditionedWorkflowPackagePayload(payload);
}

export function projectKeyframeWorkflowPackageSourceIdentity(
  value: unknown,
): ProjectKeyframeWorkflowPackageSourceIdentity {
  const payload = assertProjectKeyframeWorkflowPackagePayload(value);
  const kind = recipeKind(payload);
  if (kind === "artist-intent") {
    const source = parseProjectKeyframeArtistSourceSnapshot(payload.resource.sourceSnapshot);
    return Object.freeze({ kind, projectId: source.projectId, shotId: source.shotId });
  }
  if (kind === "plain") {
    const source = parseProjectKeyframeWorkflowPackageSourceSnapshot(
      payload.resource.sourceSnapshot,
    );
    return Object.freeze({
      kind,
      projectId: source.projectId,
      shotId: source.shotId,
    });
  }
  if (kind === "from-sketch") {
    const sketchSource = projectKeyframeSketchWorkflowPackageSource(payload);
    return Object.freeze({ kind, projectId: sketchSource.projectId, shotId: sketchSource.shotId });
  }
  const source = projectKeyframeConditionedWorkflowPackageSource(payload);
  return Object.freeze({
    kind,
    projectId: source.projectId,
    shotId: source.shotId,
  });
}

export function assertProjectKeyframeWorkflowPackageRunIdentity(
  value: unknown,
  run: ProjectKeyframeWorkflowPackageIndexedRunIdentity,
): WorkflowPackageJobPayload {
  const payload = assertProjectKeyframeWorkflowPackagePayload(value);
  const source = projectKeyframeWorkflowPackageSourceIdentity(payload);
  if (source.kind === "artist-intent") {
    assertProjectKeyframeArtistWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  if (source.kind === "conditioned-qwen") {
    assertProjectKeyframeConditionedWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  if (source.kind === "from-sketch") {
    assertProjectKeyframeSketchWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  if (
    run.projectId !== source.projectId
    || run.shotId !== source.shotId
    || run.resourceType !== "project-keyframe"
    || run.resourceId !== source.shotId
    || run.stage !== "keyframe"
  ) {
    throw new Error(
      "Plain project-keyframe indexed Run identity disagrees with its immutable source.",
    );
  }
  return payload;
}

/**
 * Read-only historical projection. Plain Z-Image v1 evidence stays visible,
 * while conditioned Qwen and every execution path retain their strict parser.
 */
export function projectProjectKeyframeWorkflowPackageRunIdentity(
  value: unknown,
  run: ProjectKeyframeWorkflowPackageIndexedRunIdentity,
): WorkflowPackageJobPayload {
  const parsed = parseWorkflowPackageJobPayload(value);
  const kind = recipeKind(parsed);
  if (kind === "artist-intent") {
    const payload = assertProjectKeyframeArtistWorkflowPackagePayload(parsed);
    assertProjectKeyframeArtistWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  const payload = kind === "plain"
    ? projectProjectKeyframePlainWorkflowPackagePayload(parsed)
    : kind === "from-sketch"
      ? assertProjectKeyframeSketchWorkflowPackagePayload(parsed)
      : assertProjectKeyframeConditionedWorkflowPackagePayload(parsed);
  if (kind === "conditioned-qwen") {
    assertProjectKeyframeConditionedWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  if (kind === "from-sketch") {
    assertProjectKeyframeSketchWorkflowPackageRunIdentity(payload, run);
    return payload;
  }
  const source = parseProjectKeyframeWorkflowPackageSourceSnapshot(
    payload.resource.sourceSnapshot,
  );
  if (
    run.projectId !== source.projectId
    || run.shotId !== source.shotId
    || run.resourceType !== "project-keyframe"
    || run.resourceId !== source.shotId
    || run.stage !== "keyframe"
  ) {
    throw new Error(
      "Plain project-keyframe indexed Run identity disagrees with its immutable source.",
    );
  }
  return payload;
}

/** Read-only source-kind projection paired with the historical Run parser. */
export function projectProjectKeyframeWorkflowPackageSourceIdentity(
  value: unknown,
): ProjectKeyframeWorkflowPackageSourceIdentity {
  const parsed = parseWorkflowPackageJobPayload(value);
  const kind = recipeKind(parsed);
  if (kind === "plain") {
    const payload = projectProjectKeyframePlainWorkflowPackagePayload(parsed);
    const source = parseProjectKeyframeWorkflowPackageSourceSnapshot(
      payload.resource.sourceSnapshot,
    );
    return Object.freeze({
      kind,
      projectId: source.projectId,
      shotId: source.shotId,
    });
  }
  return projectKeyframeWorkflowPackageSourceIdentity(parsed);
}
