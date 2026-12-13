import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createProjectKeyframeWorkflowPackageSourceSnapshot,
  parseProjectKeyframeWorkflowPackageSourceSnapshot,
  projectKeyframeWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { mkProject, mkShot, ref } from "./helpers.mjs";

function source(overrides = {}) {
  const shot = mkShot({
    id: "shot-source-1",
    prompt: "  exact prompt bytes\r\nremain exact\t ",
    includeCharacter: false,
    ...overrides.shot,
  });
  Object.assign(shot, {
    label: "Window turn",
    section: "Chorus · first lift",
    sceneNumber: 3,
    seed: 43,
    refineSeed: 44,
    width: 1536,
    height: 1024,
    durationSeconds: 7.5,
    fps: 30,
    mode: "i2v",
    method: "motion",
    motionEngine: "ltx",
    renderQuality: "balanced",
    ltxAudio: "generate",
    ltxProse: "legacy rewritten text that remains inert",
    ltxProseSource: "legacy rewrite source",
    audioStart: 12.25,
    audioEnd: 19.75,
    energy: "high",
    direction: {
      version: 1,
      source: "manual",
      beats: [
        {
          id: "turn",
          order: 1,
          timing: { basis: "shot-fraction", start: 0, end: 0.4 },
          actionText: "She turns toward the window.",
          cameraText: "Hold a steady medium portrait.",
          moodText: "Restrained anticipation.",
        },
        {
          id: "look",
          order: 2,
          timing: { basis: "shot-fraction", start: 0.4, end: 1 },
          actionText: "Her eyes settle on the light.",
          cameraText: "A subtle push-in begins.",
          moodText: "Quiet release.",
        },
      ],
    },
    promptAuthorship: null,
    keyframe: ref("prior-keyframe.png", "keyframes"),
    keyframeRunId: "prior-keyframe-run",
    clip: ref("prior-clip.mp4", "clips"),
    clipRunId: "prior-clip-run",
    output: ref("prior-output.mp4", "clips"),
    ...overrides.shotFields,
  });
  const project = mkProject([shot], {
    id: "project-source-1",
    slug: "mutable-slug",
    keyframeEngine: "z-image",
    promptEnhance: false,
    mood: "nocturnal",
    colorWorld: "cyan and amber",
    visualRule: "natural skin, no captions",
    negativePreset: "custom",
    customNegative: "letters",
    renderQuality: "high",
    ltxAudioDefault: "off",
    continuity: "journey",
    character: null,
    location: null,
    ...overrides.project,
  });
  return { project, shot };
}

test("the source snapshot freezes exact creative, eligibility, planning, and prior-media facts", () => {
  const { project, shot } = source();
  const snapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);

  assert.equal(snapshot.projectId, project.id);
  assert.equal(snapshot.shotId, shot.id);
  assert.equal(snapshot.rawPrompt, shot.prompt);
  assert.equal(snapshot.seed, 43);
  assert.equal(snapshot.width, 1536);
  assert.equal(snapshot.height, 1024);
  assert.deepEqual(snapshot.promptAuthorshipPointer, null);
  assert.deepEqual(snapshot.eligibility, {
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
  assert.deepEqual(snapshot.planningFacts, {
    submission: "not-submitted",
    shotIdentity: {
      label: "Window turn",
      section: "Chorus · first lift",
      sceneNumber: 3,
    },
    mood: "nocturnal",
    colorWorld: "cyan and amber",
    visualRule: "natural skin, no captions",
    energy: "high",
    direction: shot.direction,
    timeline: {
      durationSeconds: 7.5,
      fps: 30,
      audioStartSeconds: 12.25,
      audioEndSeconds: 19.75,
    },
    runtime: {
      mode: "i2v",
      method: "motion",
      motionEngine: "ltx",
      refineSeed: 44,
      shotRenderQuality: "balanced",
      projectRenderQuality: "high",
      shotLtxAudio: "generate",
      projectLtxAudioDefault: "off",
      projectContinuity: "journey",
      legacyLtxProse: "legacy rewritten text that remains inert",
      legacyLtxProseSource: "legacy rewrite source",
    },
    negativePolicy: {
      useProjectNegative: true,
      projectPreset: "custom",
      projectCustomNegative: "letters",
      shotOverride: "",
    },
  });
  assert.deepEqual(snapshot.priorMedia, {
    keyframe: { ref: shot.keyframe, runId: "prior-keyframe-run" },
    clip: { ref: shot.clip, runId: "prior-clip-run" },
    output: shot.output,
    keyframeSource: null,
    originalClip: { ref: null, runId: null },
    takes: [],
    qa: null,
    enhancedClip: null,
    joinQa: null,
  });
  assert.deepEqual(snapshot.claimState, {
    status: "draft",
    stage: "idle",
    promptId: null,
    keyframePromptId: null,
    error: null,
  });
  assert.deepEqual(parseProjectKeyframeWorkflowPackageSourceSnapshot(snapshot), snapshot);
  assert.equal(
    projectKeyframeWorkflowPackageSourceSha256(snapshot),
    "dc0d17295b9d2b736c328b9416e303887dd3aba27b4bc27e3b1af22b234982d1",
    "the source identity must remain canonical across recovery processes",
  );
});

/*
 * Renamed 2026-08-19 (#57): was "…the REAL cast and location". The location half
 * is gone — a place is prompt words, so `effectiveLocation` is now a constant
 * null rather than a recorded id.
 *
 * The keys STAY at fourteen deliberately, which is why this change needed no
 * snapshot version: the canonical source SHA is computed over the same shape it
 * always was, and every stored receipt keeps parsing under one parser. A receipt
 * that ASSERTS no location was attached is a true and unfalsifiable claim; one
 * that stopped mentioning location would leave a reader unable to tell a clean
 * render from an unrecorded one.
 *
 * Cast is the half that outlives it, and it is the half that mattered.
 */
test("a sheet-conditioned clip pin lets the plain source carry the REAL cast", () => {
  // The sheet holds the person (identity_anchor 0.6993 median over five runs,
  // 2026-08-17, against 0.582 for the start-frame lane over a 0.343 stranger
  // floor; 0.801 was the top of that range and is retracted), so the
  // keyframe supplies composition instead of identity. What it records must be
  // the actual library ids — a receipt naming a cast it did not have is worse
  // than no receipt.
  const pinned = source({
    shot: { includeCharacter: true },
    shotFields: {
      ltxPackageId: "ltx25-ingredients",
      castMemberIds: ["cast-a", "cast-b"],
    },
    project: {
      character: {
        characterId: "lead",
        description: "lead",
        image: null,
        promptId: null,
      },
    },
  });
  const snapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(
    pinned.project,
    pinned.shot,
  );
  assert.deepEqual(snapshot.eligibility, {
    keyframeEngine: "z-image",
    effectiveCastCharacterIds: ["cast-a", "cast-b"],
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
  assert.deepEqual(parseProjectKeyframeWorkflowPackageSourceSnapshot(snapshot), snapshot);

  // The key set is exactly the fourteen it always was. Adding one would re-hash
  // every stored snapshot and diverge every in-flight Run.
  const plain = source();
  const plainSnapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(
    plain.project,
    plain.shot,
  );
  assert.deepEqual(
    Object.keys(snapshot.eligibility).sort(),
    Object.keys(plainSnapshot.eligibility).sort(),
  );

  // Who is in the Shot is a SOURCE fact, by contract and not by accident.
  const sourceSha = projectKeyframeWorkflowPackageSourceSha256(snapshot);
  assert.notEqual(
    sourceSha,
    projectKeyframeWorkflowPackageSourceSha256(plainSnapshot),
  );
  for (const [label, mutate] of [
    ["cast membership", (value) => { value.eligibility.effectiveCastCharacterIds = ["cast-a"]; }],
    ["cast order", (value) => { value.eligibility.effectiveCastCharacterIds = ["cast-b", "cast-a"]; }],
    ["character authority", (value) => { value.eligibility.effectiveCharacterAuthority = "understudy"; }],
    ["location", (value) => { value.eligibility.effectiveLocation = "warehouse-2"; }],
  ]) {
    const candidate = structuredClone(snapshot);
    mutate(candidate);
    assert.notEqual(
      projectKeyframeWorkflowPackageSourceSha256(candidate),
      sourceSha,
      label,
    );
  }

  // Re-pinning the CLIP package back to the sovereign lane is source divergence,
  // not a silently different keyframe: the Shot simply stops being admissible.
  /*
   * The counterpart: the SAME Shot on the start-frame lane must still refuse,
   * because that Recipe binds no character. It now has to say `ltx25-i2v`
   * explicitly — an unpinned cast Shot defaults to the reference sheet, since
   * the old default was not a weaker render but no render at all.
   */
  const unpinned = source({
    shot: { includeCharacter: true },
    shotFields: {
      ltxPackageId: "ltx25-i2v",
      castMemberIds: ["cast-a", "cast-b"],
      locationId: "warehouse-1",
    },
    project: {
      character: {
        characterId: "lead",
        description: "lead",
        image: null,
        promptId: null,
      },
    },
  });
  assert.throws(
    () => createProjectKeyframeWorkflowPackageSourceSnapshot(
      unpinned.project,
      unpinned.shot,
    ),
    /cast|Qwen|LoRA/i,
  );
});

test("plain source creation rejects every conditioning or undeclared cockpit control", () => {
  const cases = [
    { project: { keyframeEngine: "qwen-edit" }, error: /qwen/i },
    { project: { keyframeEngine: "ingredients" }, error: /ingredients/i },
    {
      // Pinned to the start-frame lane explicitly: an UNPINNED cast Shot now
      // defaults to the reference sheet, which is the lane that can render it.
      // This row asserts the start-frame lane's refusal, so it must name it.
      shot: { includeCharacter: true },
      shotFields: { ltxPackageId: "ltx25-i2v" },
      project: {
        character: {
          characterId: "lead",
          description: "lead",
          image: null,
          promptId: null,
        },
      },
      error: /cast|Qwen|LoRA/i,
    },
    {
      // Start-frame lane named explicitly; unpinned now means the sheet lane.
      shot: { includeCharacter: true },
      shotFields: { ltxPackageId: "ltx25-i2v", castMemberIds: ["cast-a"] },
      error: /cast|Qwen|LoRA/i,
    },
    {
      shotFields: { pose: { joints: {}, strength: 0.8, imageName: "pose.png" } },
      error: /pose/i,
    },
    // The project-level case is gone with the control. It offered a capability
    // the lane cannot have and stranded whole projects, because the clear button
    // reaches only the shot field. A per-shot request is still refused.
    { shotFields: { promptEnhance: true }, error: /enhance/i },
    { shotFields: { cameraMove: "dolly-in" }, error: /camera/i },
    { shotFields: { referenceImage: ref("reference.png", "refs") }, error: /reference-image/i },
    // A sheet lane relaxes cast/authority/location ONLY for facts that name a
    // library id. These three stay refused with the pin applied.
    // The free-text LOCATION row went with #57. It asserted that a sheet pin
    // relaxes only facts naming a library id, so an id-less place stayed
    // refused. A place is prompt words now and no location fact reaches a Shot,
    // so nothing constructs the refusal. The character-authority row above still
    // asserts the id-grammar rule, which is the half that outlives it.
  ];
  for (const candidate of cases) {
    const { project, shot } = source(candidate);
    assert.throws(
      () => createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot),
      candidate.error,
      JSON.stringify(candidate),
    );
  }
});

test("the canonical SHA excludes claim ownership but protects prior media and creative facts", () => {
  const initial = source();
  const snapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(
    initial.project,
    initial.shot,
  );
  const initialSha = projectKeyframeWorkflowPackageSourceSha256(snapshot);

  const claimed = structuredClone(snapshot);
  claimed.claimState = {
    status: "queued",
    stage: "keyframe",
    promptId: "run-1",
    keyframePromptId: null,
    error: null,
  };
  assert.equal(projectKeyframeWorkflowPackageSourceSha256(claimed), initialSha);

  const priorChanged = structuredClone(snapshot);
  priorChanged.priorMedia.keyframe.runId = "different-prior-run";
  assert.notEqual(projectKeyframeWorkflowPackageSourceSha256(priorChanged), initialSha);

  const promptChanged = structuredClone(snapshot);
  promptChanged.rawPrompt = "different exact source prompt";
  assert.notEqual(projectKeyframeWorkflowPackageSourceSha256(promptChanged), initialSha);

  const renamedProject = source({ project: { slug: "another-display-slug" } });
  assert.equal(
    projectKeyframeWorkflowPackageSourceSha256(
      createProjectKeyframeWorkflowPackageSourceSnapshot(
        renamedProject.project,
        renamedProject.shot,
      ),
    ),
    initialSha,
  );
});

test("the canonical SHA protects every explicitly not-submitted planning family", () => {
  const { project, shot } = source();
  const snapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const sourceSha = projectKeyframeWorkflowPackageSourceSha256(snapshot);
  const mutations = [
    ["shot label", (value) => { value.planningFacts.shotIdentity.label = "Another label"; }],
    ["scene", (value) => { value.planningFacts.shotIdentity.sceneNumber = 4; }],
    ["project mood", (value) => { value.planningFacts.mood = "dawn"; }],
    ["project color", (value) => { value.planningFacts.colorWorld = "silver"; }],
    ["visual rule", (value) => { value.planningFacts.visualRule = "documentary realism"; }],
    ["energy", (value) => { value.planningFacts.energy = "peak"; }],
    ["direction action", (value) => {
      value.planningFacts.direction.beats[0].actionText = "She looks away.";
    }],
    ["direction camera", (value) => {
      value.planningFacts.direction.beats[0].cameraText = "Pan right.";
    }],
    ["direction mood", (value) => {
      value.planningFacts.direction.beats[0].moodText = "Uneasy.";
    }],
    ["direction timing", (value) => {
      value.planningFacts.direction.beats[0].timing.end = 0.35;
      value.planningFacts.direction.beats[1].timing.start = 0.35;
    }],
    ["duration", (value) => { value.planningFacts.timeline.durationSeconds = 8; }],
    ["fps", (value) => { value.planningFacts.timeline.fps = 24; }],
    ["song timing", (value) => { value.planningFacts.timeline.audioStartSeconds = 12; }],
    ["render mode", (value) => { value.planningFacts.runtime.mode = "t2v"; }],
    ["animation method", (value) => { value.planningFacts.runtime.method = "lipsync"; }],
    ["motion engine", (value) => { value.planningFacts.runtime.motionEngine = "wan"; }],
    ["refine seed", (value) => { value.planningFacts.runtime.refineSeed = 45; }],
    ["shot quality", (value) => { value.planningFacts.runtime.shotRenderQuality = "max"; }],
    ["project quality", (value) => { value.planningFacts.runtime.projectRenderQuality = "draft"; }],
    ["shot LTX audio", (value) => { value.planningFacts.runtime.shotLtxAudio = "off"; }],
    ["project LTX audio", (value) => { value.planningFacts.runtime.projectLtxAudioDefault = "generate"; }],
    ["continuity", (value) => { value.planningFacts.runtime.projectContinuity = "off"; }],
    ["legacy prose", (value) => { value.planningFacts.runtime.legacyLtxProse = null; }],
    ["negative policy", (value) => {
      value.planningFacts.negativePolicy.shotOverride = "watermark";
    }],
  ];
  for (const [label, mutate] of mutations) {
    const candidate = structuredClone(snapshot);
    mutate(candidate);
    assert.notEqual(
      projectKeyframeWorkflowPackageSourceSha256(candidate),
      sourceSha,
      label,
    );
  }
});

test("source creation fails closed on malformed direction, timing, and runtime facts", () => {
  const cases = [
    {
      shotFields: {
        direction: {
          version: 1,
          source: "manual",
          beats: [{
            id: "bad",
            order: 1,
            timing: { basis: "shot-fraction", start: 0.7, end: 0.2 },
            actionText: "turn",
            cameraText: "hold",
            moodText: "still",
          }],
        },
      },
    },
    { shotFields: { audioStart: 5, audioEnd: null } },
    { shotFields: { audioStart: 8, audioEnd: 7 } },
    { shotFields: { fps: 0 } },
    { shotFields: { durationSeconds: 21 } },
    { shotFields: { method: "invented" } },
    { shotFields: { renderQuality: "invented" } },
  ];
  for (const candidate of cases) {
    const { project, shot } = source(candidate);
    assert.throws(
      () => createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot),
      /planning|source/i,
      JSON.stringify(candidate),
    );
  }
});

test("source recovery rejects extra fields and invented eligibility facts", () => {
  const { project, shot } = source();
  const snapshot = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const candidates = [
    { ...snapshot, hiddenControl: true },
    { ...snapshot, eligibility: { ...snapshot.eligibility, qwenReference: true } },
    // Cast/authority/location are shape-checked now, so the closed set they used
    // to prove is proved by the id grammar instead: free text has no library id
    // and must never be recordable as one.
    {
      ...snapshot,
      eligibility: {
        ...snapshot.eligibility,
        effectiveCastCharacterIds: ["not a library id"],
      },
    },
    {
      ...snapshot,
      eligibility: { ...snapshot.eligibility, effectiveCastCharacterIds: [7] },
    },
    {
      ...snapshot,
      eligibility: {
        ...snapshot.eligibility,
        effectiveCastCharacterIds: Array.from({ length: 25 }, (_, i) => `cast-${i}`),
      },
    },
    {
      ...snapshot,
      eligibility: {
        ...snapshot.eligibility,
        effectiveCharacterAuthority: "a legacy free-text lead",
      },
    },
    {
      ...snapshot,
      eligibility: { ...snapshot.eligibility, effectiveLocation: "a dim warehouse" },
    },
    { ...snapshot, planningFacts: { ...snapshot.planningFacts, submission: "submitted" } },
    {
      ...snapshot,
      planningFacts: {
        ...snapshot.planningFacts,
        direction: {
          ...snapshot.planningFacts.direction,
          beats: snapshot.planningFacts.direction.beats.map((beat, index) => index === 0
            ? { ...beat, hiddenGraphControl: true }
            : beat),
        },
      },
    },
    {
      ...snapshot,
      planningFacts: {
        ...snapshot.planningFacts,
        timeline: { ...snapshot.planningFacts.timeline, fps: 0 },
      },
    },
    {
      ...snapshot,
      planningFacts: {
        ...snapshot.planningFacts,
        runtime: { ...snapshot.planningFacts.runtime, method: "invented" },
      },
    },
    {
      ...snapshot,
      planningFacts: Object.fromEntries(
        Object.entries(snapshot.planningFacts).filter(([key]) => key !== "timeline"),
      ),
    },
    { ...snapshot, priorMedia: { ...snapshot.priorMedia, hidden: true } },
    { ...snapshot, promptAuthorshipPointer: { authorship: "guided" } },
  ];
  for (const candidate of candidates) {
    assert.throws(
      () => parseProjectKeyframeWorkflowPackageSourceSnapshot(candidate),
      /source|authorship|eligibility|planning|prior-media/i,
    );
  }
});

test("an unrecognised pin on a cast Shot falls through to a lane that can render it", () => {
  /*
   * This used to live in the rejection table above, asserting that a garbage pin
   * plus cast still threw. That was right while the fallback could not carry
   * cast; it is wrong now, and it contradicted `resolveLtxPackageId`'s own
   * rationale — it deliberately does not throw on an unrecognised value because
   * "a render that refuses to start because of a stale string would be a worse
   * failure". Falling back to a lane that refuses the Shot outright IS that
   * worse failure.
   *
   * What must still hold, and is asserted here: the garbage string is not
   * honoured as a package id, and the Shot is not stranded.
   *
   * UPDATED 2026-08-25. The fallback is now `ltx25-i2v-two-stage`, where the
   * PLAIN Recipe refuses cast exactly as it does on `ltx25-i2v` -- it binds no
   * character either way. So the un-stranding is asserted through the
   * CONDITIONED lane, which is the only Recipe that declares a character and is
   * eligible on every pin.
   *
   * It cannot silently become a dead end: casting calls `verifiedCharacterSource`
   * and throws on an invalid one, so a legitimately cast Shot always carries a
   * hash-bound Source Artifact for that lane to bind.
   */
  const castSha = "c".repeat(64);
  const stale = source({
    shot: { includeCharacter: true, prompt: "the same person from image 1, a close portrait" },
    shotFields: {
      ltxPackageId: "ltx25-not-a-real-package",
      castMemberIds: ["cast-a"],
    },
    project: {
      castDescriptors: {
        "cast-a": {
          name: "Cast A",
          description: "the exact frozen descriptor",
          image: ref("upload-front.png", "character-library/cast-a"),
          sourceArtifact: {
            ref: ref("upload-front.png", "character-library/cast-a"),
            artifactId: `sha256:${castSha}`,
            artifactSha256: castSha,
            byteLength: 12_345,
            provenance: "source-upload",
            selectedFrom: { kind: "managed-view", view: "front" },
            selectedAt: "2026-07-14T12:00:00.000Z",
          },
          promptId: null,
        },
      },
    },
  });
  assert.throws(
    () => createProjectKeyframeWorkflowPackageSourceSnapshot(stale.project, stale.shot),
    /does not declare cast/,
    "the plain Recipe binds no character, so it refuses cast on the fallback lane too",
  );

  const conditioned = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    stale.project,
    stale.shot,
  );
  assert.ok(conditioned, "a stale pin must not strand a cast Shot");
  assert.equal(
    conditioned.characterAuthority.characterId,
    "cast-a",
    "and it binds the REAL cast member, not an empty authority",
  );
});
