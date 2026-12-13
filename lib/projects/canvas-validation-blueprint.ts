import { characterBaselineReadiness } from "./character-source";
import { decideRecoveryRenderLane } from "./ltx-recovery-lane";
import { projectKeyframeConditionedEligibility } from "./project-keyframe-conditioned-policy";
import { projectKeyframePlainEligibility } from "./project-keyframe-plain-policy";
import type {
  Character,
  CharacterLook,
  ComfyRef,
  DesignAsset,
  Location,
  Project,
  Shot,
} from "./types";
import { badRef } from "./validate";

export type CanvasValidationReadiness = "ready" | "planning-only" | "blocked";
export type CanvasValidationAnimationReadiness =
  | "after-keyframe"
  | "planning-only"
  | "blocked";

export interface CanvasValidationIssue {
  code: string;
  message: string;
}

export interface CanvasValidationAssetSelection {
  character: Character | null;
  look: CharacterLook | null;
  items: DesignAsset[];
  locations: Location[];
  issues: CanvasValidationIssue[];
}

export interface CanvasValidationAssetFacts {
  character: {
    id: string;
    name: string;
    description: string;
    image: ComfyRef;
    sourceArtifact: NonNullable<Character["sourceArtifact"]>;
    updatedAt: string;
  } | null;
  look: {
    id: string;
    characterId: string;
    name: string;
    description: string;
    image: ComfyRef;
    provenance: NonNullable<CharacterLook["imageProvenance"]>;
  } | null;
  items: Array<{
    id: string;
    name: string;
    type: string;
    description: string;
    image: ComfyRef;
    imageRunId: string;
    updatedAt: string;
  }>;
  locations: Array<{
    id: string;
    name: string;
    description: string;
    image: ComfyRef;
    imageRunId: string;
    updatedAt: string;
  }>;
}

export interface CanvasValidationShotBlueprint {
  testId: string;
  label: string;
  objective: string;
  prompt: string;
  seed: number;
  durationSeconds: number;
  /** Eligibility for the selected keyframe Workflow Package. */
  readiness: CanvasValidationReadiness;
  /** Sovereign LTX eligibility once a current keyframe exists. */
  animationReadiness: CanvasValidationAnimationReadiness;
  lane: "project-keyframe-plain" | "project-keyframe-character-qwen";
  blockers: CanvasValidationIssue[];
  animationBlockers: CanvasValidationIssue[];
  bindings: {
    characterId: string | null;
    lookId: string | null;
  };
}

export interface CanvasValidationSceneBlueprint {
  sceneNumber: number;
  title: string;
  bindings: CanvasValidationShotBlueprint["bindings"];
  shots: CanvasValidationShotBlueprint[];
}

export interface CanvasValidationBatchBlueprint {
  batchId: "plain-control" | "character";
  name: string;
  purpose: string;
  keyframeEngine: "z-image" | "qwen-edit";
  projectConfig: {
    kind: Project["kind"];
    targetDurationSeconds: number;
    aspect: Project["aspect"];
    width: number;
    height: number;
    fps: number;
    defaultDurationSeconds: number;
    defaultMode: "i2v";
    motionEngine: "ltx";
    fixedSeed: number;
    negativePreset: Project["negativePreset"];
    renderQuality: Project["renderQuality"];
    promptEnhance: false;
    continuity: "off";
  };
  scenes: CanvasValidationSceneBlueprint[];
}

export interface CanvasValidationBlueprint {
  version: 1;
  templateId: "canvas-core-8";
  applyAllowed: boolean;
  sourceProject: {
    id: string;
    name: string;
    updatedAt: string;
    disposition: "unchanged";
  };
  assets: CanvasValidationAssetFacts;
  issues: CanvasValidationIssue[];
  batches: CanvasValidationBatchBlueprint[];
  summary: {
    projects: number;
    scenes: number;
    shots: number;
    ready: number;
    planningOnly: number;
    blocked: number;
  };
}

export type CanvasValidationPreflight = CanvasValidationBlueprint & {
  blueprintSha256: string;
};

export interface CanvasValidationBuildResponse {
  outcome: "created" | "replayed";
  projects: Project[];
  message: string;
  audit: {
    blueprintSha256: string;
    sourceProjectId: string;
    projectIds: string[];
    projectsCreated: number;
    jobsCreated: 0;
    readbackVerified: true;
  };
}

interface SelectionInput {
  characters: Character[];
  items: DesignAsset[];
  locations: Location[];
}

interface CaseDraft {
  testId: string;
  label: string;
  objective: string;
  prompt: string;
  batchId: CanvasValidationBatchBlueprint["batchId"];
  character: boolean;
  look: boolean;
}

const FIXED_SEED = 424_242;
const SHA256 = /^[0-9a-f]{64}$/;

/*
 * RE-SPECIFIED 2026-08-19 with #57. This was the "Core 8" matrix:
 * character x look x itemCount x locationIndex, nine cases across three batches.
 *
 * Items and location are no longer facts a project or a Shot can carry — a place
 * and a prop are prompt WORDS — so six of the nine cases (CORE-03 through
 * CORE-08) tested combinations that cannot be constructed. The whole "composite"
 * batch went with them: a composite WAS an id-bound item plus an id-bound
 * location on top of a character, and two of those three no longer exist.
 *
 * The surviving matrix is character x look, which is three cases and is the real
 * coverage this fixture ever had over the shipping lanes:
 *
 *   CONTROL-00  no character, no look   the unconditioned z-image lane
 *   CORE-01     character, no look      identity from the Source Artifact
 *   CORE-02     character + look        identity plus reviewed wardrobe
 *
 * This is a REDUCTION and is named as one rather than left looking complete.
 * Prompt words are not covered here and cannot be: they land in Shot.prompt and
 * Shot.motionPrompt, which the plain lane already binds verbatim and which
 * CONTROL-00 exercises. A fixture that asserted "the words reached the graph"
 * would be re-testing the prompt-integrity parity check that already runs on
 * every Run.
 *
 * Developer fixture only — `developerFixturesEnabled`. No producer sees it, and
 * `data/db.json` carries zero `validationSuite`, so no stored evidence moves
 * with the blueprint sha.
 */
const CASES: readonly CaseDraft[] = Object.freeze([
  {
    testId: "CONTROL-00",
    label: "Plain engine control",
    objective: "Prove the unconditioned Z-Image keyframe lane before adding Canvas assets.",
    prompt: "A centered matte ceramic vessel in a seamless neutral studio under soft daylight. The vessel remains motionless while a soft daylight reflection travels slowly from left to right across its surface and stops. The camera remains locked in a medium frame. Quiet room tone.",
    batchId: "plain-control",
    character: false,
    look: false,
  },
  {
    testId: "CORE-01",
    label: "Character baseline",
    objective: "Establish the confirmed character Source Artifact without Look, item, or location variables.",
    prompt: "Front-facing medium portrait of the performer with a neutral expression and relaxed posture against a clean neutral background under soft even daylight. The performer breathes naturally, blinks once, and settles into the same forward-facing pose. The camera remains locked. Quiet room tone.",
    batchId: "character",
    character: true,
    look: false,
  },
  {
    testId: "CORE-02",
    label: "Add adopted Look",
    objective: "Hold the character and framing fixed while adding only the reviewed wardrobe Look.",
    prompt: "Front-facing medium portrait of the performer with a neutral expression and relaxed posture against a clean neutral background under soft even daylight. The performer breathes naturally, blinks once, and settles into the same forward-facing pose. The camera remains locked. Quiet room tone.",
    batchId: "character",
    character: true,
    look: true,
  },
]);


function validReviewedLook(look: CharacterLook): boolean {
  return !!(
    look.image
    && !badRef(look.image)
    && !look.promptId
    && look.imageProvenance?.kind === "reviewed-character-look-adoption"
    && SHA256.test(look.imageProvenance.artifactSha256)
    && look.imageProvenance.byteLength > 0
  );
}

function newestFirst<T extends { id: string; updatedAt: string }>(left: T, right: T): number {
  return right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id);
}

/** Select current, evidence-backed inventory only. No placeholder or inferred ids. */
export function selectCanvasValidationAssets(
  input: SelectionInput,
): CanvasValidationAssetSelection {
  const eligibleCharacters = input.characters
    .filter((candidate) => characterBaselineReadiness(candidate).ready)
    .sort(newestFirst);
  const character = eligibleCharacters.find((candidate) =>
    candidate.looks?.some(validReviewedLook),
  ) ?? eligibleCharacters[0] ?? null;
  const look = character?.looks?.filter(validReviewedLook)[0] ?? null;
  const items = input.items
    .filter((item) => !!item.image && !badRef(item.image) && !item.promptId && !!item.imageRunId)
    .sort(newestFirst)
    .slice(0, 2);
  const locations = input.locations
    .filter((location) =>
      !!location.image && !badRef(location.image) && !location.promptId && !!location.imageRunId,
    )
    .sort(newestFirst)
    .slice(0, 2);
  const issues: CanvasValidationIssue[] = [];
  if (!character) {
    issues.push({
      code: "character-baseline",
      message: "No character has both mandatory baselines and a confirmed headshot Source Artifact.",
    });
  }
  if (!look) {
    issues.push({
      code: "character-look",
      message: "The selected baseline-ready character has no reviewed, receipt-backed Look image.",
    });
  }
  // The item-count and location-count requirements went with #57. The matrix no
  // longer has an items or location dimension, so a suite is buildable without
  // either — requiring inventory the cases cannot bind would block Auto-build on
  // a fact nothing reads.
  return { character, look, items, locations, issues };
}

function selectedAssetFacts(selection: CanvasValidationAssetSelection): CanvasValidationAssetFacts {
  const character = selection.character;
  const source = character?.sourceArtifact;
  const look = selection.look;
  return {
    character: character && source
      ? {
          id: character.id,
          name: character.name,
          description: character.description,
          image: source.ref,
          sourceArtifact: source,
          updatedAt: character.updatedAt,
        }
      : null,
    look: character && look?.image && look.imageProvenance
      ? {
          id: look.id,
          characterId: character.id,
          name: look.name,
          description: look.description,
          image: look.image,
          provenance: look.imageProvenance,
        }
      : null,
    items: selection.items.flatMap((item) =>
      item.image && item.imageRunId
        ? [{
            id: item.id,
            name: item.name,
            type: item.type,
            description: item.description,
            image: item.image,
            imageRunId: item.imageRunId,
            updatedAt: item.updatedAt,
          }]
        : [],
    ),
    locations: selection.locations.flatMap((location) =>
      location.image && location.imageRunId
        ? [{
            id: location.id,
            name: location.name,
            description: location.description,
            image: location.image,
            imageRunId: location.imageRunId,
            updatedAt: location.updatedAt,
          }]
        : [],
    ),
  };
}

function bindingsFor(
  candidate: CaseDraft,
  assets: CanvasValidationAssetFacts,
): CanvasValidationShotBlueprint["bindings"] {
  return {
    characterId: candidate.character ? assets.character?.id ?? null : null,
    lookId: candidate.look ? assets.look?.id ?? null : null,
  };
}

function policyShot(
  project: Project,
  candidate: CaseDraft,
  sceneNumber: number,
  bindings: CanvasValidationShotBlueprint["bindings"],
): Shot {
  const timestamp = project.updatedAt;
  return {
    id: candidate.testId,
    index: sceneNumber - 1,
    label: candidate.label,
    section: candidate.testId,
    energy: "low",
    prompt: candidate.prompt,
    useProjectNegative: true,
    negativeOverride: "",
    seed: FIXED_SEED,
    refineSeed: FIXED_SEED + 1,
    durationSeconds: project.defaultDurationSeconds,
    fps: project.fps,
    width: project.width,
    height: project.height,
    mode: "i2v",
    method: "motion",
    motionEngine: "ltx",
    promptEnhance: false,
    cameraMove: "",
    direction: null,
    sceneNumber,
    referenceImage: null,
    status: "draft",
    promptId: null,
    output: null,
    error: null,
    stage: "idle",
    keyframe: null,
    keyframeRunId: null,
    clip: null,
    clipRunId: null,
    audio: null,
    audioStart: null,
    audioEnd: null,
    keyframePromptId: null,
    castMemberIds: bindings.characterId === null ? [] : [bindings.characterId],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function projectedProject(
  source: Project,
  batchId: CanvasValidationBatchBlueprint["batchId"],
  engine: CanvasValidationBatchBlueprint["keyframeEngine"],
  candidates: CaseDraft[],
  assets: CanvasValidationAssetFacts,
): Project {
  const project: Project = {
    ...source,
    id: `preview-${batchId}`,
    slug: `preview-${batchId}`,
    name: `${source.name} · ${batchId}`,
    /*
     * The batch declares its own cast policy, and it must be honest.
     *
     * Every batch used to be `kind: "visual"` while the character batch cast a
     * character into every one of its shots — the fixture reproducing, inside the
     * validation suite, exactly the defect the suite exists to catch. A
     * silent-visual project holding people is what produced five accepted takes
     * on a lane nobody chose (2026-08-19).
     *
     * plain-control genuinely holds nobody; the character batch genuinely does.
     * Saying so also gives this suite coverage it never had: it now exercises
     * BOTH cast policies rather than mislabelling one of them.
     */
    kind: batchId === "plain-control" ? "visual" : "music-video",
    targetDurationSeconds: Math.max(10, candidates.length * source.defaultDurationSeconds),
    songTitle: "",
    keyframeEngine: engine,
    continuity: "off",
    promptEnhance: false,
    finalCut: null,
    finalCutApproved: false,
    originalShotOrder: null,
    sceneLooks: {},
    sceneLocationLooks: {},
    castDescriptors: {},
    locationDescriptors: {},
    shots: [],
  };
  for (const [index, candidate] of candidates.entries()) {
    const sceneNumber = index + 1;
    const bindings = bindingsFor(candidate, assets);
    if (bindings.characterId && assets.character) {
      project.castDescriptors![assets.character.id] = {
        name: assets.character.name,
        description: assets.character.description,
        image: assets.character.image,
        sourceArtifact: assets.character.sourceArtifact,
      };
    }
    if (bindings.lookId && assets.look) {
      project.sceneLooks![String(sceneNumber)] = {
        characterId: assets.look.characterId,
        lookId: assets.look.id,
        name: assets.look.name,
        description: assets.look.description,
        image: assets.look.image,
      };
    }
    project.shots.push(policyShot(project, candidate, sceneNumber, bindings));
  }
  return project;
}

function missingBindingBlockers(
  candidate: CaseDraft,
  bindings: CanvasValidationShotBlueprint["bindings"],
): CanvasValidationIssue[] {
  const blockers: CanvasValidationIssue[] = [];
  if (candidate.character && !bindings.characterId) {
    blockers.push({ code: "missing-character", message: "Required character binding is unresolved." });
  }
  if (candidate.look && !bindings.lookId) {
    blockers.push({ code: "missing-look", message: "Required reviewed Look binding is unresolved." });
  }
  return blockers;
}

function batchBlueprint(
  source: Project,
  batchId: CanvasValidationBatchBlueprint["batchId"],
  assets: CanvasValidationAssetFacts,
): CanvasValidationBatchBlueprint {
  const candidates = CASES.filter((candidate) => candidate.batchId === batchId);
  const engine = batchId === "plain-control" ? "z-image" : "qwen-edit";
  const project = projectedProject(source, batchId, engine, candidates, assets);
  const title = batchId === "plain-control"
    ? "Plain Engine Control"
    : batchId === "character"
      ? "Character Authority"
      : "Canvas Composite Matrix";
  const scenes = candidates.map((candidate, index): CanvasValidationSceneBlueprint => {
    const shot = project.shots[index];
    const bindings = bindingsFor(candidate, assets);
    const missing = missingBindingBlockers(candidate, bindings);
    const eligibility = engine === "z-image"
      ? projectKeyframePlainEligibility(project, shot)
      : projectKeyframeConditionedEligibility(project, shot);
    const blockers: CanvasValidationIssue[] = [
      ...missing,
      ...eligibility.blockers.map((blocker) => ({ ...blocker })),
    ];
    const readiness: CanvasValidationReadiness = missing.length > 0
      ? "blocked"
      : blockers.length > 0
        ? "planning-only"
        : "ready";
    const animationBlockers = decideRecoveryRenderLane({
      project,
      shot,
      stage: "clip",
      requestedLane: "ltx-template-reference",
    }).blockers.map((blocker) => ({
      code: `ltx-${blocker.field}`,
      message: blocker.message,
    }));
    const animationReadiness: CanvasValidationAnimationReadiness =
      readiness === "blocked"
        ? "blocked"
        : readiness === "planning-only"
          ? "planning-only"
          : animationBlockers.length > 0
            ? "blocked"
            : "after-keyframe";
    return {
      sceneNumber: index + 1,
      title: `${candidate.testId} · ${candidate.label}`,
      bindings,
      shots: [{
        testId: candidate.testId,
        label: candidate.label,
        objective: candidate.objective,
        prompt: candidate.prompt,
        seed: FIXED_SEED,
        durationSeconds: source.defaultDurationSeconds,
        readiness,
        animationReadiness,
        lane: eligibility.lane,
        blockers,
        animationBlockers,
        bindings,
      }],
    };
  });
  return {
    batchId,
    name: `${source.name} · ${title}`,
    purpose: batchId === "plain-control"
      ? "Unconditioned engine control."
      : batchId === "character"
        ? "Confirmed character authority and reviewed Look boundary."
        : "Cumulative item, location, framing, and character-removal matrix.",
    keyframeEngine: engine,
    projectConfig: {
      kind: "visual",
      targetDurationSeconds: Math.max(10, candidates.length * source.defaultDurationSeconds),
      aspect: source.aspect,
      width: source.width,
      height: source.height,
      fps: source.fps,
      defaultDurationSeconds: source.defaultDurationSeconds,
      defaultMode: "i2v",
      motionEngine: "ltx",
      fixedSeed: FIXED_SEED,
      negativePreset: source.negativePreset,
      renderQuality: source.renderQuality,
      promptEnhance: false,
      continuity: "off",
    },
    scenes,
  };
}

/** Compile the exact no-GPU project/scene/Shot plan shown before Auto-build. */
export function buildCanvasValidationBlueprint(input: {
  sourceProject: Project;
  selection: CanvasValidationAssetSelection;
}): CanvasValidationBlueprint {
  const assets = selectedAssetFacts(input.selection);
  const sourceIssues: CanvasValidationIssue[] = input.sourceProject.validationSuite
    ? [{
        code: "validation-source",
        message: "A generated validation batch cannot be used as the source of another validation suite.",
      }]
    : [];
  const issues = [...sourceIssues, ...input.selection.issues];
  const batches = (["plain-control", "character"] as const).map((batchId) =>
    batchBlueprint(input.sourceProject, batchId, assets),
  );
  const shots = batches.flatMap((batch) => batch.scenes.flatMap((scene) => scene.shots));
  return {
    version: 1,
    templateId: "canvas-core-8",
    applyAllowed: issues.length === 0,
    sourceProject: {
      id: input.sourceProject.id,
      name: input.sourceProject.name,
      updatedAt: input.sourceProject.updatedAt,
      disposition: "unchanged",
    },
    assets,
    issues,
    batches,
    summary: {
      projects: batches.length,
      scenes: batches.reduce((sum, batch) => sum + batch.scenes.length, 0),
      shots: shots.length,
      ready: shots.filter((shot) => shot.readiness === "ready").length,
      planningOnly: shots.filter((shot) => shot.readiness === "planning-only").length,
      blocked: shots.filter((shot) => shot.readiness === "blocked").length,
    },
  };
}
