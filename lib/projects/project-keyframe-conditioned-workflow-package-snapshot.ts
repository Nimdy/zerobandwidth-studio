import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { isValidCharacterSourceArtifact } from "@/lib/projects/character-source";
import { projectKeyframeConditionedEligibility } from "@/lib/projects/project-keyframe-conditioned-policy";
import { resolveProjectKeyframeConditionedReference, type ProjectKeyframeConditionedBodyArtifact } from "@/lib/projects/project-keyframe-conditioned-source";
import {
  shotCharacterSnapshotResolutions,
  type ShotCharacterSnapshot,
} from "@/lib/projects/prompt";
import {
  parseProjectKeyframeWorkflowPackageSourceSnapshot,
  type ProjectKeyframeClaimState,
  type ProjectKeyframePriorMedia,
  type ProjectKeyframeWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import type {
  AcceptedPromptCandidatePointer,
  CharacterSourceArtifact,
  ComfyRef,
  Project,
  Shot,
} from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";

export const PROJECT_KEYFRAME_CONDITIONED_WORKFLOW_PACKAGE_SOURCE_VERSION = 1 as const;

/**
 * The TWO-CHARACTER shape (#69), and why it is a second version rather than a
 * widened first one.
 *
 * The parser is `exactKeys`, so any new field would make every stored snapshot
 * fail to parse -- and 17 receipts on this rig carry the version-1 object with
 * its exact fourteen keys. Worse, adding a key to the one-character shape would
 * move its canonical source SHA, and moving a digest is how the GPU worker got
 * parked and re-claimed every 30 seconds once already.
 *
 * So version 1 is left ALONE, byte for byte. A Shot with one cast character
 * still writes exactly the object it wrote yesterday, hashes to the same value,
 * and re-reads through the same branch. Version 2 exists only when a SECOND
 * character is actually attached, and carries one extra key.
 *
 * This is the same rule that kept `projectItemIds` and `effectiveLocation` as
 * constants through #57: readers outlive writers, and a receipt that goes on
 * asserting what was true when it was written is the point of having one.
 */
export const PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION = 2 as const;
export const PROJECT_KEYFRAME_CONDITIONED_BODY_SOURCE_VERSION = 3 as const;
export const PROJECT_KEYFRAME_CONDITIONED_LANE =
  "project-keyframe-character-qwen" as const;

const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

type ProjectKeyframePlanningFacts =
  ProjectKeyframeWorkflowPackageSourceSnapshot["planningFacts"];

export interface ProjectKeyframeConditionedCharacterSnapshot {
  readonly characterId: string;
  readonly name: string | null;
  readonly description: string;
  readonly image: ComfyRef | null;
  readonly sourceArtifact: CharacterSourceArtifact;
}

export interface ProjectKeyframeConditionedCharacterAuthority {
  readonly kind: "qwen-image-edit-source-artifact";
  readonly origin: "shot" | "scene" | "project";
  readonly characterId: string;
  readonly snapshot: ProjectKeyframeConditionedCharacterSnapshot;
}

export interface ProjectKeyframeConditionedBodyCharacterAuthority {
  readonly kind: "qwen-image-edit-adopted-body";
  readonly origin: "shot";
  readonly characterId: string;
  readonly snapshot: Omit<ProjectKeyframeConditionedCharacterSnapshot, "sourceArtifact"> & {
    readonly sourceArtifact: ProjectKeyframeConditionedBodyArtifact;
  };
}

export type ProjectKeyframeConditionedImageAuthority =
  | ProjectKeyframeConditionedCharacterAuthority | ProjectKeyframeConditionedBodyCharacterAuthority;

export interface ProjectKeyframeConditionedUnsupportedControls {
  readonly pose: null;
  readonly ingredientsGuide: false;
  readonly loraBinding: null;
  readonly promptEnhance: false;
  readonly cameraMove: null;
  readonly shotDesignAssetIds: readonly [];
  /**
   * WIDENED 2026-08-18 alongside the plain snapshot and the policies. See the
   * note there: an empty-tuple type is an assertion about every receipted
   * render, and relaxing a policy without moving it makes the receipt lie.
   */
  readonly projectItemIds: readonly string[];
  readonly legacyProjectDesignAssetIds: readonly [];
  readonly effectiveLocation: null;
  readonly separateReferenceImage: null;
}

interface ProjectKeyframeConditionedSourceSnapshotFields {
  readonly lane: typeof PROJECT_KEYFRAME_CONDITIONED_LANE;
  /** Kept top-level because Workflow Package resource ownership is project/Shot scoped. */
  readonly projectId: string;
  readonly shotId: string;
  /** Exact persisted bytes. No trim, prose rewrite, or composition is legal. */
  readonly rawPrompt: string;
  readonly promptAuthorshipPointer: AcceptedPromptCandidatePointer | null;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** One frozen project-owned authority. This never consults live library state. */
  readonly characterAuthority: ProjectKeyframeConditionedImageAuthority;
  /** Visible proof that controls outside this narrow Recipe were absent at admission. */
  readonly unsupportedControls: ProjectKeyframeConditionedUnsupportedControls;
  readonly planningFacts: ProjectKeyframePlanningFacts;
  /** Preserved so a failed replacement cannot erase what existed at admission. */
  readonly priorMedia: ProjectKeyframePriorMedia;
  /** Admission ownership mutates these fields; the canonical source SHA excludes them. */
  readonly claimState: ProjectKeyframeClaimState;
}

/** One cast character. Unchanged since it was written; do not add a key here. */
export interface ProjectKeyframeConditionedOneCharacterSourceSnapshot
  extends ProjectKeyframeConditionedSourceSnapshotFields {
  readonly version:
    typeof PROJECT_KEYFRAME_CONDITIONED_WORKFLOW_PACKAGE_SOURCE_VERSION;
  readonly characterAuthority: ProjectKeyframeConditionedCharacterAuthority;
}

/** Two cast characters, each with its own frozen hash-bound Source Artifact. */
export interface ProjectKeyframeConditionedTwoCharacterSourceSnapshot
  extends ProjectKeyframeConditionedSourceSnapshotFields {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION;
  readonly characterAuthority: ProjectKeyframeConditionedCharacterAuthority;
  readonly secondCharacterAuthority: ProjectKeyframeConditionedCharacterAuthority;
}

/** Explicit per-Shot body choice. Legacy keys and authority stay in versions 1/2. */
export interface ProjectKeyframeConditionedBodySourceSnapshot
  extends ProjectKeyframeConditionedSourceSnapshotFields {
  readonly version: typeof PROJECT_KEYFRAME_CONDITIONED_BODY_SOURCE_VERSION;
  readonly referenceView: "body";
  readonly characterAuthority: ProjectKeyframeConditionedBodyCharacterAuthority;
}

export type ProjectKeyframeConditionedWorkflowPackageSourceSnapshot =
  | ProjectKeyframeConditionedOneCharacterSourceSnapshot
  | ProjectKeyframeConditionedTwoCharacterSourceSnapshot
  | ProjectKeyframeConditionedBodySourceSnapshot;

/**
 * The second authority, or null, without every reader having to branch on the
 * version. A reader that only needs the FIRST character keeps reading
 * `characterAuthority` and never learns this exists.
 */
export function conditionedSecondCharacterAuthority(
  snapshot: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
): ProjectKeyframeConditionedCharacterAuthority | null {
  return snapshot.version === PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION
    ? snapshot.secondCharacterAuthority
    : null;
}

export class ProjectKeyframeConditionedWorkflowPackageSourceError extends Error {
  readonly code = "PROJECT_KEYFRAME_CONDITIONED_SOURCE_INVALID";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedWorkflowPackageSourceError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function plainText(value: unknown, maxLength: number): value is string {
  return typeof value === "string"
    && value.length <= maxLength
    && !value.includes("\0");
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function parsedRef(value: unknown): ComfyRef | null | undefined {
  if (value === null) return null;
  const ref = record(value);
  if (
    !ref
    || !exactKeys(ref, ["filename", "subfolder", "type"])
    || typeof ref.filename !== "string"
    || typeof ref.subfolder !== "string"
    || typeof ref.type !== "string"
    || !["input", "output", "temp"].includes(ref.type)
    || badRef(ref)
  ) return undefined;
  return {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  };
}

function parsedSourceArtifact(value: unknown): CharacterSourceArtifact | null {
  const artifact = record(value);
  const selectedFrom = record(artifact?.selectedFrom);
  const ref = parsedRef(artifact?.ref);
  if (
    !artifact
    || !exactKeys(artifact, [
      "ref",
      "artifactId",
      "artifactSha256",
      "byteLength",
      "provenance",
      "selectedFrom",
      "selectedAt",
    ])
    || ref === null
    || ref === undefined
    || !SHA256.test(artifact.artifactSha256 as string)
    || artifact.artifactId !== `sha256:${artifact.artifactSha256 as string}`
    || !Number.isSafeInteger(artifact.byteLength)
    || (artifact.byteLength as number) <= 0
    || ![
      "source-upload",
      "generated-derivative",
      "legacy-preserved",
    ].includes(artifact.provenance as string)
    || !selectedFrom
    || !exactKeys(selectedFrom, ["kind", "view"])
    || selectedFrom.kind !== "managed-view"
    || !["front", "headshot"].includes(selectedFrom.view as string)
    || !canonicalTimestamp(artifact.selectedAt)
  ) return null;
  return {
    ref,
    artifactId: artifact.artifactId as `sha256:${string}`,
    artifactSha256: artifact.artifactSha256 as string,
    byteLength: artifact.byteLength as number,
    provenance: artifact.provenance as CharacterSourceArtifact["provenance"],
    selectedFrom: {
      kind: "managed-view",
      view: selectedFrom.view as CharacterSourceArtifact["selectedFrom"]["view"],
    },
    selectedAt: artifact.selectedAt as string,
  };
}

function parsedCharacterAuthority(
  value: unknown,
): ProjectKeyframeConditionedCharacterAuthority | null {
  const authority = record(value);
  const snapshot = record(authority?.snapshot);
  const image = parsedRef(snapshot?.image);
  const sourceArtifact = parsedSourceArtifact(snapshot?.sourceArtifact);
  if (
    !authority
    || !exactKeys(authority, ["kind", "origin", "characterId", "snapshot"])
    || authority.kind !== "qwen-image-edit-source-artifact"
    || !["shot", "scene", "project"].includes(authority.origin as string)
    || typeof authority.characterId !== "string"
    || !SAFE_ID.test(authority.characterId)
    || !snapshot
    || !exactKeys(snapshot, [
      "characterId",
      "name",
      "description",
      "image",
      "sourceArtifact",
    ])
    || snapshot.characterId !== authority.characterId
    || (snapshot.name !== null && !plainText(snapshot.name, 400))
    || !plainText(snapshot.description, 8_000)
    || image === undefined
    || !sourceArtifact
  ) return null;
  return {
    kind: "qwen-image-edit-source-artifact",
    origin: authority.origin as ProjectKeyframeConditionedCharacterAuthority["origin"],
    characterId: authority.characterId as string,
    snapshot: {
      characterId: authority.characterId as string,
      name: snapshot.name as string | null,
      description: snapshot.description as string,
      image,
      sourceArtifact,
    },
  };
}

function parsedBodyAuthority(value: unknown): ProjectKeyframeConditionedBodyCharacterAuthority | null {
  const authority = record(value);
  const snapshot = record(authority?.snapshot);
  const artifact = record(snapshot?.sourceArtifact);
  const selectedFrom = record(artifact?.selectedFrom);
  const ref = parsedRef(artifact?.ref);
  const image = parsedRef(snapshot?.image);
  if (!authority || !exactKeys(authority, ["kind", "origin", "characterId", "snapshot"])
    || authority.kind !== "qwen-image-edit-adopted-body" || authority.origin !== "shot"
    || typeof authority.characterId !== "string" || !SAFE_ID.test(authority.characterId)
    || !snapshot || !exactKeys(snapshot, ["characterId", "name", "description", "image", "sourceArtifact"])
    || snapshot.characterId !== authority.characterId
    || (snapshot.name !== null && !plainText(snapshot.name, 400))
    || !plainText(snapshot.description, 8_000) || image === undefined
    || !artifact || !exactKeys(artifact, ["ref", "artifactId", "artifactSha256", "byteLength", "selectedFrom"])
    || !ref || !SHA256.test(artifact.artifactSha256 as string)
    || artifact.artifactId !== `sha256:${artifact.artifactSha256 as string}`
    || !Number.isSafeInteger(artifact.byteLength) || (artifact.byteLength as number) <= 0
    || !selectedFrom || !exactKeys(selectedFrom, ["kind", "view"])
    || selectedFrom.kind !== "frozen-adopted-view" || selectedFrom.view !== "body") return null;
  return { kind: "qwen-image-edit-adopted-body", origin: "shot", characterId: authority.characterId,
    snapshot: { characterId: authority.characterId, name: snapshot.name as string | null,
      description: snapshot.description as string, image,
      sourceArtifact: { ref, artifactId: artifact.artifactId as `sha256:${string}`,
        artifactSha256: artifact.artifactSha256 as string, byteLength: artifact.byteLength as number,
        selectedFrom: { kind: "frozen-adopted-view", view: "body" } } } };
}

function parsedUnsupportedControls(
  value: unknown,
): ProjectKeyframeConditionedUnsupportedControls | null {
  const controls = record(value);
  if (
    !controls
    || !exactKeys(controls, [
      "pose",
      "ingredientsGuide",
      "loraBinding",
      "promptEnhance",
      "cameraMove",
      "shotDesignAssetIds",
      "projectItemIds",
      "legacyProjectDesignAssetIds",
      "effectiveLocation",
      "separateReferenceImage",
    ])
    || controls.pose !== null
    || controls.ingredientsGuide !== false
    || controls.loraBinding !== null
    || controls.promptEnhance !== false
    || controls.cameraMove !== null
    || !Array.isArray(controls.shotDesignAssetIds)
    || controls.shotDesignAssetIds.length !== 0
    || !Array.isArray(controls.projectItemIds)
    || !controls.projectItemIds.every(
      (id: unknown) => typeof id === "string" && id.trim().length > 0,
    )
    || !Array.isArray(controls.legacyProjectDesignAssetIds)
    || controls.legacyProjectDesignAssetIds.length !== 0
    || controls.effectiveLocation !== null
    || controls.separateReferenceImage !== null
  ) return null;
  return {
    pose: null,
    ingredientsGuide: false,
    loraBinding: null,
    promptEnhance: false,
    cameraMove: null,
    shotDesignAssetIds: [],
    projectItemIds: [...(controls.projectItemIds as readonly string[])],
    legacyProjectDesignAssetIds: [],
    effectiveLocation: null,
    separateReferenceImage: null,
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

const PLAIN_VALIDATION_ELIGIBILITY = Object.freeze({
  keyframeEngine: "z-image",
  effectiveCastCharacterIds: [],
  effectiveCharacterAuthority: null,
  pose: null,
  qwenReference: false,
  ingredientsGuide: false,
  loraBinding: null,
  promptEnhance: false,
  cameraMove: null,
  designAssetIds: [],
  projectItemIds: [],
  legacyProjectDesignAssetIds: [],
  effectiveLocation: null,
  referenceImage: null,
});

/** Validate the source fields shared with the established project-keyframe CAS. */
function parseSharedProjectKeyframeFacts(
  source: Record<string, unknown>,
): ProjectKeyframeWorkflowPackageSourceSnapshot {
  try {
    return parseProjectKeyframeWorkflowPackageSourceSnapshot({
      version: 1,
      projectId: source.projectId,
      shotId: source.shotId,
      rawPrompt: source.rawPrompt,
      promptAuthorshipPointer: source.promptAuthorshipPointer,
      seed: source.seed,
      width: source.width,
      height: source.height,
      eligibility: PLAIN_VALIDATION_ELIGIBILITY,
      planningFacts: source.planningFacts,
      priorMedia: source.priorMedia,
      claimState: source.claimState,
    });
  } catch (error) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned project keyframe shared prompt, planning, media, or claim facts are invalid.",
      { cause: error },
    );
  }
}

/** Reconstruct one canonical, detached conditioned source snapshot or fail closed. */
export function parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
  value: unknown,
): ProjectKeyframeConditionedWorkflowPackageSourceSnapshot {
  let detached: unknown;
  try {
    detached = structuredClone(value);
    stableJsonSha256(detached);
  } catch (error) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned project keyframe source snapshot must be detached plain JSON.",
      { cause: error },
    );
  }
  const source = record(detached);
  /*
   * The version DECIDES the key set, and the two are checked together.
   *
   * Accepting version 1 with a `secondCharacterAuthority`, or version 2 without
   * one, would let a snapshot claim a shape it does not have -- and the shape is
   * what the receipt asserts. Each version therefore has exactly one legal key
   * list, and an object matching neither is refused rather than coerced.
   */
  const ONE_CHARACTER_KEYS = [
    "version",
    "lane",
    "projectId",
    "shotId",
    "rawPrompt",
    "promptAuthorshipPointer",
    "seed",
    "width",
    "height",
    "characterAuthority",
    "unsupportedControls",
    "planningFacts",
    "priorMedia",
    "claimState",
  ];
  const twoCharacters =
    !!source
    && source.version === PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION;
  const body = source?.version === PROJECT_KEYFRAME_CONDITIONED_BODY_SOURCE_VERSION;
  if (
    !source
    || !exactKeys(
      source,
      twoCharacters
        ? [...ONE_CHARACTER_KEYS, "secondCharacterAuthority"]
        : body ? [...ONE_CHARACTER_KEYS, "referenceView"] : ONE_CHARACTER_KEYS,
    )
    || (!twoCharacters && !body
      && source.version !== PROJECT_KEYFRAME_CONDITIONED_WORKFLOW_PACKAGE_SOURCE_VERSION)
    || (body && source.referenceView !== "body")
    || source.lane !== PROJECT_KEYFRAME_CONDITIONED_LANE
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned project keyframe source version, lane, or fields are invalid.",
    );
  }
  const characterAuthority = body ? parsedBodyAuthority(source.characterAuthority)
    : parsedCharacterAuthority(source.characterAuthority);
  const unsupportedControls = parsedUnsupportedControls(source.unsupportedControls);
  if (!characterAuthority || !unsupportedControls) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned character authority or unsupported-control proof is invalid.",
    );
  }
  const shared = parseSharedProjectKeyframeFacts(source);
  const common = {
    lane: PROJECT_KEYFRAME_CONDITIONED_LANE,
    projectId: shared.projectId,
    shotId: shared.shotId,
    rawPrompt: shared.rawPrompt,
    promptAuthorshipPointer: shared.promptAuthorshipPointer,
    seed: shared.seed,
    width: shared.width,
    height: shared.height,
    characterAuthority,
    unsupportedControls,
    planningFacts: shared.planningFacts,
    priorMedia: shared.priorMedia,
    claimState: shared.claimState,
  } as const;

  if (body && characterAuthority.kind === "qwen-image-edit-adopted-body") {
    return deepFreeze({ version: PROJECT_KEYFRAME_CONDITIONED_BODY_SOURCE_VERSION,
      ...common, referenceView: "body", characterAuthority });
  }
  if (characterAuthority.kind !== "qwen-image-edit-source-artifact") {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError("The conditioned source version and image authority disagree.");
  }
  if (!twoCharacters) {
    // Key order is preserved from the original literal: the canonical source SHA
    // is taken over this object, and a version-1 snapshot must hash today
    // exactly as it hashed when the 17 stored receipts were written.
    return deepFreeze({
      version: PROJECT_KEYFRAME_CONDITIONED_WORKFLOW_PACKAGE_SOURCE_VERSION,
      ...common,
      characterAuthority,
    });
  }

  const secondCharacterAuthority = parsedCharacterAuthority(
    source.secondCharacterAuthority,
  );
  if (!secondCharacterAuthority) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The second conditioned character authority is invalid.",
    );
  }
  if (secondCharacterAuthority.characterId === characterAuthority.characterId) {
    /*
     * Two SLOTS, two PEOPLE. Binding one character into both image inputs would
     * pass every structural check and ask the model to place the same person
     * twice, which is not what a two-shot means and would read as a defect in
     * the output rather than in the snapshot.
     */
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned two-character keyframe requires two distinct cast characters.",
    );
  }
  return deepFreeze({
    version: PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION,
    ...common,
    characterAuthority,
    secondCharacterAuthority,
  });
}

function frozenCharacterSnapshot(
  characterId: string,
  snapshot: ShotCharacterSnapshot,
): ProjectKeyframeConditionedCharacterSnapshot {
  if (!isValidCharacterSourceArtifact(snapshot.sourceArtifact)) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned cast snapshot has no valid Source Artifact.",
    );
  }
  return {
    characterId,
    name: snapshot.name ?? null,
    description: snapshot.description,
    image: snapshot.image ? { ...snapshot.image } : null,
    sourceArtifact: {
      ...snapshot.sourceArtifact,
      ref: { ...snapshot.sourceArtifact.ref },
      selectedFrom: { ...snapshot.sourceArtifact.selectedFrom },
    },
  };
}


/**
 * Every field the conditioned snapshot carries EXCEPT the version and the second
 * character. One definition, so the one- and two-character objects cannot drift
 * apart in a way that would make their receipts describe different things.
 *
 * Field ORDER matters here and is preserved from the original literal: the
 * canonical source SHA is taken over this object, and a version-1 snapshot has
 * to hash today exactly as it hashed when the stored receipts were written.
 */
function conditionedSourceFields(
  project: Project,
  shot: Shot,
  characterAuthority: ProjectKeyframeConditionedImageAuthority,
) {
  return {
    lane: PROJECT_KEYFRAME_CONDITIONED_LANE,
    projectId: project.id,
    shotId: shot.id,
    rawPrompt: shot.prompt,
    promptAuthorshipPointer: shot.promptAuthorship ?? null,
    seed: shot.seed,
    width: shot.width,
    height: shot.height,
    characterAuthority,
    unsupportedControls: {
      pose: null,
      ingredientsGuide: false,
      loraBinding: null,
      promptEnhance: false,
      cameraMove: null,
      shotDesignAssetIds: [],
      // CONSTANT since #57 removed project.itemIds. The key stays so the
      // eligibility shape -- and therefore every stored snapshot's SHA -- is
      // unchanged, and so the receipt keeps ASSERTING no items were attached
      // rather than falling silent about them.
      projectItemIds: [],
      legacyProjectDesignAssetIds: [],
      effectiveLocation: null,
      separateReferenceImage: null,
    },
    planningFacts: {
      submission: "not-submitted",
      shotIdentity: {
        label: shot.label,
        section: shot.section,
        sceneNumber: shot.sceneNumber ?? null,
      },
      mood: project.mood,
      colorWorld: project.colorWorld,
      visualRule: project.visualRule,
      energy: shot.energy,
      direction: shot.direction ?? null,
      timeline: {
        durationSeconds: shot.durationSeconds,
        fps: shot.fps,
        audioStartSeconds: shot.audioStart,
        audioEndSeconds: shot.audioEnd,
      },
      runtime: {
        mode: shot.mode,
        method: shot.method,
        motionEngine: shot.motionEngine ?? null,
        refineSeed: shot.refineSeed,
        shotRenderQuality: shot.renderQuality ?? null,
        projectRenderQuality: project.renderQuality,
        shotLtxAudio: shot.ltxAudio ?? null,
        projectLtxAudioDefault: project.ltxAudioDefault ?? null,
        projectContinuity: project.continuity ?? null,
        legacyLtxProse: shot.ltxProse ?? null,
        legacyLtxProseSource: shot.ltxProseSource ?? null,
      },
      negativePolicy: {
        useProjectNegative: shot.useProjectNegative,
        projectPreset: project.negativePreset,
        projectCustomNegative: project.customNegative,
        shotOverride: shot.negativeOverride,
      },
    },
    priorMedia: {
      keyframe: {
        ref: shot.keyframe ? { ...shot.keyframe } : null,
        runId: shot.keyframeRunId ?? null,
      },
      clip: {
        ref: shot.clip ? { ...shot.clip } : null,
        runId: shot.clipRunId ?? null,
      },
      output: shot.output ? { ...shot.output } : null,
      keyframeSource: shot.keyframeSource ?? null,
      originalClip: {
        ref: shot.originalClip ? { ...shot.originalClip } : null,
        runId: shot.originalClipRunId ?? null,
      },
      takes: (shot.takes ?? []).map((take) => ({
        clip: { ...take.clip },
        clipRunId: take.clipRunId ?? null,
        createdAt: take.createdAt,
      })),
      qa: shot.qa ? structuredClone(shot.qa) : null,
      enhancedClip: shot.enhancedClip
        ? {
            ref: { ...shot.enhancedClip.ref },
            fps: shot.enhancedClip.fps,
            createdAt: shot.enhancedClip.createdAt,
          }
        : null,
      joinQa: shot.joinQa ? { ...shot.joinQa } : null,
    },
    claimState: {
      status: shot.status,
      stage: shot.stage,
      promptId: shot.promptId,
      keyframePromptId: shot.keyframePromptId,
      error: shot.error,
    },
  };
}

/**
 * Freeze only the persisted Project + Shot authority for the conditioned Qwen
 * keyframe Recipes. Live character inventory and filesystem bytes are not
 * consulted here; admission verifies the recorded artifact before staging it.
 *
 * Emits the version-1 object for one cast character -- byte for byte what it
 * emitted before #69, so its canonical SHA is unchanged and every stored receipt
 * still re-reads -- and the version-2 object only when a second character is
 * genuinely attached.
 */
export function createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
  project: Project,
  shot: Shot,
): ProjectKeyframeConditionedWorkflowPackageSourceSnapshot {
  const eligibility = projectKeyframeConditionedEligibility(project, shot);
  if (!eligibility.eligible) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      eligibility.blockers[0].message,
    );
  }
  const resolutions = shotCharacterSnapshotResolutions(project, shot);
  const authority = resolutions.length >= 1 ? resolutions[0] : null;
  if (!authority?.snapshot || authority.characterId !== eligibility.characterId) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned cast authority changed while its source snapshot was created.",
    );
  }
  if (shot.conditionedReferenceView === "body") {
    const reference = resolveProjectKeyframeConditionedReference(project, shot);
    const artifact = reference.artifact;
    if (!reference.eligible || !artifact || artifact.selectedFrom.kind !== "frozen-adopted-view"
      || artifact.artifactId !== eligibility.sourceArtifactId) {
      throw new ProjectKeyframeConditionedWorkflowPackageSourceError("The adopted Full Body authority changed while its source snapshot was created.");
    }
    const bodyAuthority: ProjectKeyframeConditionedBodyCharacterAuthority = {
      kind: "qwen-image-edit-adopted-body", origin: "shot", characterId: authority.characterId,
      snapshot: { characterId: authority.characterId, name: authority.snapshot.name ?? null,
        description: authority.snapshot.description, image: authority.snapshot.image ? { ...authority.snapshot.image } : null,
        sourceArtifact: artifact as ProjectKeyframeConditionedBodyArtifact },
    };
    return parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
      version: PROJECT_KEYFRAME_CONDITIONED_BODY_SOURCE_VERSION,
      ...conditionedSourceFields(project, shot, bodyAuthority), referenceView: "body",
    });
  }
  const firstCharacterAuthority: ProjectKeyframeConditionedCharacterAuthority = {
    kind: "qwen-image-edit-source-artifact",
    origin: authority.origin,
    characterId: authority.characterId,
    snapshot: frozenCharacterSnapshot(authority.characterId, authority.snapshot),
  };
  /*
   * Re-resolved here rather than trusted from the eligibility result, and
   * cross-checked against it. The policy runs against the Project as it was read;
   * this asserts the same two characters are still the ones being frozen, which
   * is the whole job of a source snapshot.
   */
  const second = resolutions.length === 2 ? resolutions[1] : null;
  if (
    (second?.characterId ?? null) !== eligibility.secondCharacterId
    || (second !== null && !second.snapshot)
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageSourceError(
      "The conditioned cast authority changed while its source snapshot was created.",
    );
  }
  const secondCharacterAuthority = second?.snapshot
    ? {
      kind: "qwen-image-edit-source-artifact" as const,
      origin: second.origin,
      characterId: second.characterId,
      snapshot: frozenCharacterSnapshot(second.characterId, second.snapshot),
    }
    : null;

  if (secondCharacterAuthority) {
    return parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
      version: PROJECT_KEYFRAME_CONDITIONED_TWO_CHARACTER_SOURCE_VERSION,
      ...conditionedSourceFields(project, shot, firstCharacterAuthority),
      secondCharacterAuthority,
    });
  }

  return parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
    version: PROJECT_KEYFRAME_CONDITIONED_WORKFLOW_PACKAGE_SOURCE_VERSION,
    ...conditionedSourceFields(project, shot, firstCharacterAuthority),
  });
}

/** Canonical source identity. Claim fields are intentionally not source facts. */
export function projectKeyframeConditionedWorkflowPackageSourceSha256(
  value: unknown,
): string {
  const snapshot = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(value);
  const { claimState: _claimState, ...sourceFacts } = snapshot;
  return stableJsonSha256(sourceFacts);
}
