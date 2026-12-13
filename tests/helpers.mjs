/** Plain-object factories for tests (shape-compatible with the domain types). */
import { createHash, randomUUID } from "node:crypto";

/**
 * The LTX 2.5 pinned raw-source hash. Every shared fixture builds a 2.5 Run,
 * because 2.5 is the only lane that renders.
 *
 * This was the 2.3 hash, and the shape below was the 2.3 four-binding Recipe. As
 * a result every test that inherited this helper exercised a package production
 * no longer uses — which is how the settlement path shipped rejecting real 2.5
 * receipts with "source-mismatch" while the suite stayed green.
 */
const LTX_REFERENCE_SOURCE_SHA256 =
  "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37";

export const ref = (filename = "o.png", subfolder = "x") => ({ filename, subfolder, type: "output" });

export function exactPromptAuthorshipEvidence({ projectId, shotId, prompt }) {
  return {
    version: 1,
    projectId,
    shotId,
    kind: "exact",
    state: "exact",
    currentPromptSha256: createHash("sha256").update(prompt).digest("hex"),
  };
}

export function ltxReferenceSnapshotV3(options = {}) {
  const runId = options.runId ?? randomUUID();
  const projectId = options.projectId ?? "project-fixture";
  const shotId = options.shotId ?? "shot-fixture";
  const prompt = options.prompt ?? "The subject moves naturally through the frame.";
  const seed = options.seed ?? 43;
  const sourceKeyframe = options.sourceKeyframe ?? {
    filename: "source.png",
    subfolder: "keyframes",
    type: "output",
  };
  const frozenKeyframe = options.frozenKeyframe ?? {
    filename: `ltx_reference_${runId}.png`,
    subfolder: "",
    type: "input",
  };
  const sourceKeyframeIdentity = options.sourceKeyframeIdentity ?? {
    sha256: "a".repeat(64),
    byteLength: 12_345,
  };
  const outputPrefix = options.outputPrefix
    ?? `video/${projectId}/${shotId}_ltx_reference`;
  const referenceImage = frozenKeyframe.subfolder
    ? `${frozenKeyframe.subfolder}/${frozenKeyframe.filename}`
    : frozenKeyframe.filename;
  const promptAuthorship = options.promptAuthorship
    ?? exactPromptAuthorshipEvidence({ projectId, shotId, prompt });
  const revisionId = `ltx25-i2v@sha256:${LTX_REFERENCE_SOURCE_SHA256}`;
  const runEvidence = options.runEvidence ?? {
    contract: "ltx-reference-queue-intent",
    contractVersion: 1,
    recipeIdentity: {
      id: "ltx25-i2v-reference",
      version: "1",
      workflowPackageRevisionId: revisionId,
    },
    recipeQualification: {
      kind: "candidate",
      scope: "ltx-2.5-i2v-candidate",
    },
    promptAuthorship,
    currentInputs: {
      workflowPackage: { artifactId: "ltx25-i2v", revisionId },
      bindings: { prompt, referenceImage, seed, outputPrefix },
      frozenReferenceImage: {
        role: "frozen-reference-image",
        locator: referenceImage,
        sha256: sourceKeyframeIdentity.sha256,
        byteLength: sourceKeyframeIdentity.byteLength,
      },
      run: {
        runId,
        recordedAt: options.recordedAt ?? "2026-07-13T12:00:00.000Z",
        projectId,
        shotId,
      },
    },
    runDiscipline: {
      kind: "chaos",
      uncontrolledFactors: ["recipe", "prompt", "reference-image", "seed"],
      causalClaim: false,
      promotionClaim: false,
    },
  };
  return {
    version: 3,
    rawPrompt: prompt,
    seed,
    sourceKeyframe,
    frozenKeyframe,
    sourceKeyframeIdentity,
    admissionState: options.admissionState ?? ltxAdmissionState(),
    // The lane binds the negative slot, so the snapshot freezes it. Absent would
    // mean "" — stated explicitly here so fixtures exercise the real shape.
    negativePrompt: options.negativePrompt ?? "",
    outputPrefix,
    method: options.method ?? "motion",
    motionEngine: Object.hasOwn(options, "motionEngine") ? options.motionEngine : null,
    timeline: options.timeline ?? {
      width: 1536,
      height: 864,
      fps: 24,
      requestedDurationSeconds: 6,
    },
    intent: { runEvidence },
  };
}

export function initializeLtxReferenceReceipt(receipts, snapshot) {
  return (job) => receipts.startLtxReferenceGenerationReceipt({
    job: {
      ...job,
      kind: job.kind ?? "render-stage",
      stage: job.stage ?? "clip",
      payload: job.payload ?? {
        stage: "clip",
        sourceSeed: snapshot.seed,
        skipFree: false,
        lane: "ltx-template-reference",
        referenceSnapshot: snapshot,
      },
    },
  });
}

export function ltxAdmissionState(overrides = {}) {
  return {
    status: "completed",
    stage: "keyframe_ready",
    promptId: null,
    error: null,
    clip: null,
    clipRunId: null,
    output: null,
    takes: [],
    originalClip: null,
    originalClipRunId: null,
    enhancedClip: null,
    keyframePromptId: null,
    ...overrides,
  };
}

export function mkShot(o = {}) {
  return {
    id: o.id ?? "s1",
    index: o.index ?? 0,
    label: o.label ?? "Shot",
    section: o.section ?? "verse",
    energy: o.energy ?? "medium",
    prompt: o.prompt ?? "a shot",
    useProjectNegative: true,
    negativeOverride: "",
    seed: 1,
    refineSeed: 1,
    // Overridable, and defaulting to the SAME canvas the shared reference
    // snapshot declares. These were hardcoded 960x544 (the 2.3 graph's fixed
    // raster) while the snapshot fixture said something else, so any test
    // driving real settlement got "diverged" from the drift detector rather
    // than adopting.
    durationSeconds: o.durationSeconds ?? 6,
    fps: o.fps ?? 24,
    width: o.width ?? 1536,
    height: o.height ?? 864,
    mode: "i2v",
    method: o.method ?? "motion",
    promptEnhance: false,
    cameraMove: o.cameraMove ?? "",
    sceneNumber: o.sceneNumber ?? 1,
    referenceImage: null,
    status: o.status ?? "draft",
    promptId: null,
    output: null,
    error: null,
    stage: o.stage ?? "idle",
    keyframe: o.keyframe ?? null,
    clip: o.clip ?? null,
    clipRunId: o.clipRunId ?? null,
    audio: null,
    audioStart: o.audioStart ?? null,
    audioEnd: o.audioEnd ?? null,
    keyframePromptId: null,
    designAssetIds: o.designAssetIds,
    /* The one owner of cast (#58). Carried through when a fixture names it. */
    ...(o.castMemberIds !== undefined ? { castMemberIds: o.castMemberIds } : {}),
    /* The DELETED toggle, kept on the fixture only so mkProject can compile it
     * into castMemberIds (see compileLegacyCast). The product ignores it. */
    ...(o.includeCharacter !== undefined ? { includeCharacter: o.includeCharacter } : {}),
    createdAt: "",
    updatedAt: "",
  };
}

export function mkAsset(o = {}) {
  return {
    id: o.id ?? "a1",
    type: o.type ?? "prop",
    name: o.name ?? "Asset",
    description: o.description ?? "a thing",
    image: o.image ?? null,
    promptId: o.promptId ?? null,
    createdAt: "",
    updatedAt: "",
  };
}

/*
 * CAST HAS ONE OWNER since #58 (2026-09-01): `shot.castMemberIds`. Older fixtures
 * described who is cast the old way -- a project `character` (the lead), a
 * `sceneCharacters` map, and a per-shot `includeCharacter` toggle. Those fields
 * are gone from the product, so this helper COMPILES that description into the
 * one owner: the lead or the scene character becomes the shot's cast, its
 * snapshot is frozen into `castDescriptors`, and `includeCharacter: false`
 * means an explicitly empty cast. A shot that already names its cast is left
 * alone. The old keys are not written to the project.
 */
function compileLegacyCast(shots, o) {
  const descriptors = { ...(o.castDescriptors ?? {}) };
  const freeze = (snap) => {
    if (!snap?.characterId) return null;
    descriptors[snap.characterId] ??= {
      name: snap.name ?? null,
      description: snap.description ?? "",
      image: snap.image ?? null,
      ...(snap.sourceArtifact ? { sourceArtifact: snap.sourceArtifact } : {}),
    };
    return snap.characterId;
  };
  const leadId = freeze(o.character);
  const sceneIds = Object.fromEntries(
    Object.entries(o.sceneCharacters ?? {}).map(([scene, snap]) => [String(scene), freeze(snap)]),
  );
  /*
   * IN PLACE, not copies: fixtures keep their own reference to the shot they
   * built and hand it to the code under test beside the project, so a copy
   * would leave the product looking at a shot with no cast.
   */
  for (const shot of shots) {
    const toggle = shot.includeCharacter;
    delete shot.includeCharacter;
    if (shot.castMemberIds !== undefined) continue;
    if (toggle === false) { shot.castMemberIds = []; continue; }
    const inherited = (shot.sceneNumber != null ? sceneIds[String(shot.sceneNumber)] : null) ?? leadId;
    if (inherited) shot.castMemberIds = [inherited];
  }
  return { shots, castDescriptors: descriptors };
}

export function mkProject(shots = [], o = {}) {
  const { character: _lead, sceneCharacters: _scenes, includeCharacter: _toggle, ...rest } = o;
  const compiled = compileLegacyCast(shots, o);
  return {
    id: "p",
    slug: "p",
    name: "P",
    songTitle: "",
    genre: "",
    mood: "moody",
    colorWorld: "teal",
    visualRule: "",
    negativePreset: "abstract",
    customNegative: "",
    aspect: "16:9",
    width: 1920,
    height: 1080,
    fps: 24,
    defaultDurationSeconds: 6,
    defaultMode: "i2v",
    promptEnhance: false,
    renderQuality: "draft",
    audio: o.audio ?? null,
    location: o.location ?? null,
    sceneLocations: o.sceneLocations,
    sceneLooks: o.sceneLooks,
    sceneLocationLooks: o.sceneLocationLooks,
    brief: o.brief,
    designAssets: o.designAssets,
    createdAt: "",
    updatedAt: "",
    ...rest,
    castDescriptors: compiled.castDescriptors,
    shots: compiled.shots,
  };
}
