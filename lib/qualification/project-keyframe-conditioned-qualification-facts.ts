import "server-only";

import {
  PROJECT_KEYFRAME_DIMENSION_MULTIPLE,
  PROJECT_KEYFRAME_MAX_DIMENSION,
  PROJECT_KEYFRAME_MAX_PIXELS,
  PROJECT_KEYFRAME_MAX_SEED,
  PROJECT_KEYFRAME_MIN_DIMENSION,
  PROJECT_KEYFRAME_OUTPUT_ROLE,
} from "@/lib/projects/project-keyframe-workflow-package-contract";

export interface ProjectKeyframeConditionedQualificationFacts {
  readonly exactPromptSha256: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly sourceArtifactSha256: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

function exactFacts(
  value: ProjectKeyframeConditionedQualificationFacts,
): ProjectKeyframeConditionedQualificationFacts {
  if (
    !value
    || !SHA256.test(value.exactPromptSha256)
    || !SHA256.test(value.sourceArtifactSha256)
    || !Number.isSafeInteger(value.seed)
    || value.seed < 0
    || value.seed > PROJECT_KEYFRAME_MAX_SEED
    || !Number.isSafeInteger(value.width)
    || !Number.isSafeInteger(value.height)
    || value.width < PROJECT_KEYFRAME_MIN_DIMENSION
    || value.height < PROJECT_KEYFRAME_MIN_DIMENSION
    || value.width > PROJECT_KEYFRAME_MAX_DIMENSION
    || value.height > PROJECT_KEYFRAME_MAX_DIMENSION
    || value.width % PROJECT_KEYFRAME_DIMENSION_MULTIPLE !== 0
    || value.height % PROJECT_KEYFRAME_DIMENSION_MULTIPLE !== 0
    || value.width * value.height > PROJECT_KEYFRAME_MAX_PIXELS
  ) {
    throw new Error(
      "Conditioned project-keyframe qualification requires exact prompt, source, seed, and supported raster facts.",
    );
  }
  return value;
}

export function projectKeyframeConditionedQualificationDeclaredSettings(
  value: ProjectKeyframeConditionedQualificationFacts,
): Readonly<{
  exactPromptSha256: string;
  height: number;
  outputRole: typeof PROJECT_KEYFRAME_OUTPUT_ROLE;
  seed: number;
  width: number;
}> {
  const facts = exactFacts(value);
  return Object.freeze({
    exactPromptSha256: facts.exactPromptSha256,
    height: facts.height,
    outputRole: PROJECT_KEYFRAME_OUTPUT_ROLE,
    seed: facts.seed,
    width: facts.width,
  });
}

export function projectKeyframeConditionedQualificationScopeConstraints(
  value: ProjectKeyframeConditionedQualificationFacts,
): Readonly<{
  exactPromptSha256: string;
  height: number;
  seed: number;
  sourceArtifactSha256: string;
  width: number;
}> {
  const facts = exactFacts(value);
  return Object.freeze({
    exactPromptSha256: facts.exactPromptSha256,
    height: facts.height,
    seed: facts.seed,
    sourceArtifactSha256: facts.sourceArtifactSha256,
    width: facts.width,
  });
}
