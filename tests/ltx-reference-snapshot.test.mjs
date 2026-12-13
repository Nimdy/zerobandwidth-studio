import { test } from "node:test";
import assert from "node:assert/strict";

import { resolveNegative } from "@/lib/projects/presets";
import {
  ltxAdmissionState,
  ltxReferenceSnapshotV3,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { sha256Hex } from "@/lib/comfy/template-parity";
import {
  parsePromptAuthorshipEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";
import {
  LTX_DEFAULT_RENDER_BUDGET_ID,
  LTX_RENDER_BUDGETS,
} from "@/lib/projects/ltx-render-budget";

const {
  createLtxReferenceJobSnapshot,
  ltxReferenceAdmissionDivergence,
  ltxReferenceSourceIdentityMatches,
  ltxReferenceSnapshotDivergence,
  parseLtxReferenceJobSnapshot,
} = await import("@/lib/projects/ltx-reference-snapshot");

const SOURCE_IDENTITY = {
  sha256: "a".repeat(64),
  byteLength: 12_345,
};
const FROZEN_REF = { ...ref("ltx_reference_run.png"), type: "input" };
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_RUN_ID = "22222222-2222-4222-8222-222222222222";
const RECORDED_AT = "2026-07-13T12:00:00.000Z";

function fixture() {
  const shot = {
    ...mkShot({
      id: "shot-1",
      keyframe: ref("keyframe.png", "keyframes"),
      durationSeconds: 5.04,
    }),
    label: "Hero Closeup",
    prompt: "Raw user prompt",
    seed: 4242,
    method: "motion",
  };
  const project = mkProject([shot], { slug: "music-video" });
  return { project, shot };
}

function runEvidenceFor(project, shot, options = {}) {
  const frozenKeyframe = options.frozenKeyframe ?? FROZEN_REF;
  const sourceKeyframeIdentity = options.sourceKeyframeIdentity ?? SOURCE_IDENTITY;
  return ltxReferenceSnapshotV3({
    runId: options.runId ?? RUN_ID,
    recordedAt: options.recordedAt ?? RECORDED_AT,
    projectId: options.projectId ?? project.id,
    shotId: options.shotId ?? shot.id,
    prompt: options.prompt ?? shot.prompt,
    seed: options.seed ?? shot.seed,
    sourceKeyframe: options.sourceKeyframe ?? shot.keyframe,
    frozenKeyframe,
    sourceKeyframeIdentity,
    outputPrefix: options.outputPrefix ?? ltxReferenceOutputPrefix(project, shot),
    promptAuthorship: options.promptAuthorship,
  }).intent.runEvidence;
}

function createFixtureSnapshot(project, shot, options = {}) {
  const sourceKeyframeIdentity = options.sourceKeyframeIdentity ?? SOURCE_IDENTITY;
  const frozenKeyframe = options.frozenKeyframe ?? FROZEN_REF;
  const runEvidence = options.runEvidence
    ?? runEvidenceFor(project, shot, {
      ...options,
      sourceKeyframeIdentity,
      frozenKeyframe,
    });
  return createLtxReferenceJobSnapshot(
    project,
    shot,
    sourceKeyframeIdentity,
    frozenKeyframe,
    runEvidence,
  );
}

function guidedPromptAuthorship(project, shot) {
  const candidate = createLtxI2vPromptCandidate({
    projectId: project.id,
    shotId: shot.id,
    shotRevision: "2026-07-13T11:55:00.000Z",
    sourcePrompt: "The producer's prompt before Guided adoption.",
    sourceFields: {
      initialFraming: { mode: "source-owned" },
      action: { mode: "text", text: "She crosses the room and stops at the doorway." },
      interaction: { mode: "not-applicable" },
      performance: { mode: "not-applicable" },
      camera: { mode: "static" },
      audio: { mode: "silence" },
      atmosphere: { mode: "source-owned" },
    },
    keyframe: shot.keyframe,
    keyframeIdentity: SOURCE_IDENTITY,
    id: "guided-candidate-a",
    issuedAt: "2026-07-13T11:56:00.000Z",
  });
  const acceptance = {
    version: 1,
    authorship: "guided",
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptedPromptSha256: candidate.exactPromptSha256,
    acceptedAt: "2026-07-13T11:57:00.000Z",
  };
  const evidence = parsePromptAuthorshipEvidence({
    version: 1,
    projectId: project.id,
    shotId: shot.id,
    kind: "guided",
    state: "modified-after-guidance",
    currentPromptSha256: sha256Hex(shot.prompt),
    acceptance,
    candidate,
  });
  assert.ok(evidence);
  return evidence;
}

test("the durable reference snapshot contains every declared input and intent field", () => {
  const { project, shot } = fixture();
  const runEvidence = runEvidenceFor(project, shot);
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidence,
  );
  assert.deepEqual(snapshot, {
    version: 3,
    rawPrompt: "Raw user prompt",
    seed: 4242,
    sourceKeyframe: ref("keyframe.png", "keyframes"),
    frozenKeyframe: FROZEN_REF,
    sourceKeyframeIdentity: SOURCE_IDENTITY,
    sourceAuthority: { kind: "shot-keyframe" },
    admissionState: ltxAdmissionState({ status: "draft", stage: "idle" }),
    // The resolved negative is FROZEN into the snapshot, because the lane now
    // binds node 1008. It used to be declared-but-unbound: the panel showed the
    // producer's negative as reaching the render while the graph got "".
    negativePrompt: resolveNegative(project.negativePreset, project.customNegative),
    outputPrefix: "video/music-video/hero-closeup_ltx_reference",
    method: "motion",
    motionEngine: null,
    timeline: {
      // The shared mkShot canvas. Keyframes render at canvas size; the render
      // budget scales this to 960x512 for the graph, which is why the two
      // numbers legitimately differ.
      width: 1536,
      height: 864,
      fps: 24,
      requestedDurationSeconds: 5.04,
      // The render budget is FROZEN into the snapshot at admission. The receipt
      // reconstructs the expected output geometry independently and must reach
      // the same size the render used; reading live project state instead would
      // mean a producer changing the project's resolution mid-flight makes a
      // correct Run fail its own receipt.
      // Named through the default id, not a literal: this asserts "a shot with
      // no pin is admitted at the DEFAULT budget", which is the invariant. The
      // literal 960*544 that stood here silently became an assertion about
      // `native` when the default moved to `upscaled-2x` on 2026-08-25.
      targetPixels: LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID].targetPixels,
    },
    intent: { runEvidence },
  });
  assert.equal(snapshot.intent.runEvidence.currentInputs.run.projectId, project.id);
  assert.equal(snapshot.intent.runEvidence.currentInputs.run.shotId, shot.id);
  assert.deepEqual(snapshot.intent.runEvidence.currentInputs.bindings, {
    prompt: snapshot.rawPrompt,
    referenceImage: `${FROZEN_REF.subfolder}/${FROZEN_REF.filename}`,
    seed: snapshot.seed,
    outputPrefix: snapshot.outputPrefix,
  });
  assert.deepEqual(snapshot.intent.runEvidence.currentInputs.frozenReferenceImage, {
    role: "frozen-reference-image",
    locator: `${FROZEN_REF.subfolder}/${FROZEN_REF.filename}`,
    ...SOURCE_IDENTITY,
  });
  assert.deepEqual(
    parseLtxReferenceJobSnapshot(snapshot, { expectedRunId: RUN_ID }),
    snapshot,
  );
});

test("durable reference snapshots can declare previous-final-frame authority", () => {
  const { project, shot } = fixture();
  const runEvidence = runEvidenceFor(project, shot);
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidence,
    {
      kind: "previous-final-frame",
      prevShotId: "shot-0",
      handoffSource: "handoff",
      // The clip the handoff frame was extracted from. The frame itself is
      // re-extracted on every attempt, so it cannot be the drift anchor; a
      // re-render of the shot in front is what this Run has to notice.
      prevClip: { filename: "prev.mp4", subfolder: "video", type: "output" },
    },
  );

  assert.deepEqual(snapshot.sourceAuthority, {
    kind: "previous-final-frame",
    prevShotId: "shot-0",
    handoffSource: "handoff",
    prevClip: { filename: "prev.mp4", subfolder: "video", type: "output" },
  });
  assert.deepEqual(
    parseLtxReferenceJobSnapshot(snapshot, { expectedRunId: RUN_ID }),
    snapshot,
  );
});

test("separated Shots freeze and compare the exact motion prompt while legacy Shots keep fallback behavior", () => {
  const { project, shot } = fixture();
  const separated = {
    ...shot,
    motionPrompt: "The signal expands. The camera remains static. The shot resolves with a stable ring. The shot remains silent.",
  };
  const separatedProject = { ...project, shots: [separated] };
  const runEvidence = runEvidenceFor(separatedProject, separated, {
    prompt: separated.motionPrompt,
  });
  const snapshot = createLtxReferenceJobSnapshot(
    separatedProject,
    separated,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidence,
  );
  assert.equal(snapshot.rawPrompt, separated.motionPrompt);
  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, separatedProject, {
      ...separated,
      prompt: "A changed keyframe-only visual prompt.",
    }),
    [],
  );
  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, separatedProject, {
      ...separated,
      motionPrompt: `${separated.motionPrompt} Changed.`,
    }),
    ["raw prompt"],
  );

  const legacySnapshot = createFixtureSnapshot(project, shot);
  assert.equal(legacySnapshot.rawPrompt, shot.prompt);
});

test("new snapshot creation requires complete Run evidence owned by the project and Shot", () => {
  const { project, shot } = fixture();
  for (const runEvidence of [undefined, null, {}, { currentInputs: {} }]) {
    assert.throws(() => createLtxReferenceJobSnapshot(
      project,
      shot,
      SOURCE_IDENTITY,
      FROZEN_REF,
      runEvidence,
    ));
  }

  assert.throws(
    () => createFixtureSnapshot(project, shot, {
      runEvidence: runEvidenceFor(project, shot, { projectId: "other-project" }),
    }),
    /does not own this project and Shot/i,
  );
  assert.throws(
    () => createFixtureSnapshot(project, shot, {
      runEvidence: runEvidenceFor(project, shot, { shotId: "other-shot" }),
    }),
    /does not own this project and Shot/i,
  );
});

test("snapshot creation rejects unsupported media types and unsafe derived prefixes", () => {
  const { project, shot } = fixture();
  const runEvidence = runEvidenceFor(project, shot);
  assert.throws(
    () => createLtxReferenceJobSnapshot(project, {
      ...shot,
      keyframe: { ...shot.keyframe, type: "temp" },
    }, SOURCE_IDENTITY, FROZEN_REF, runEvidence),
    /must be input or output media/i,
  );
  assert.throws(
    () => createLtxReferenceJobSnapshot(
      { ...project, slug: "../escape" },
      shot,
      SOURCE_IDENTITY,
      FROZEN_REF,
      runEvidence,
    ),
    /unsafe or unsupported durable inputs/i,
  );
});

test("durable snapshots preserve safe executable prompt bytes and reject unsafe text", () => {
  const { project, shot } = fixture();
  const exact = "  Subject moves left.\r\nCamera holds.\t ";
  const exactShot = { ...shot, prompt: exact };
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    exactShot,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidenceFor(project, exactShot),
  );
  assert.equal(snapshot.rawPrompt, exact);
  assert.equal(parseLtxReferenceJobSnapshot(snapshot).rawPrompt, exact);

  for (const prompt of ["", " \t\r\n ", "bad\0prompt", "x".repeat(2_001), 42]) {
    assert.throws(
      () => createLtxReferenceJobSnapshot(
        project,
        { ...shot, prompt },
        SOURCE_IDENTITY,
        FROZEN_REF,
        runEvidenceFor(project, shot),
      ),
      /unsafe or unsupported durable inputs/i,
      `created snapshot for ${JSON.stringify(prompt)}`,
    );
    assert.equal(
      parseLtxReferenceJobSnapshot({ ...snapshot, rawPrompt: prompt }),
      null,
      `parsed snapshot for ${JSON.stringify(prompt)}`,
    );
  }
});

test("an edit made while the Run is queued is detected before new submission", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  const edited = {
    ...shot,
    prompt: "A different prompt",
    seed: 9,
    keyframe: ref("replacement.png", "keyframes"),
    label: "Different Output Prefix",
    width: 1024,
    durationSeconds: 7,
  };

  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, project, edited),
    [
      "raw prompt",
      "seed",
      "source keyframe",
      "output prefix",
      "timeline width",
      "timeline duration",
    ],
  );
});

test("malformed durable snapshots fail closed", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, version: 1 }), null);
  assert.equal(
    parseLtxReferenceJobSnapshot({
      ...snapshot,
      sourceAuthority: {
        kind: "previous-final-frame",
        prevShotId: "",
        handoffSource: "handoff",
      },
    }),
    null,
  );
  assert.equal(
    parseLtxReferenceJobSnapshot({
      ...snapshot,
      sourceKeyframe: { ...snapshot.sourceKeyframe, filename: "../escape.png" },
    }),
    null,
  );
  for (const unsafePrefix of [
    "../escape",
    "/absolute/prefix",
    "C:/drive/prefix",
    "video\\windows\\prefix",
    "video/../escape",
    "video//empty-segment",
    "video/trailing/",
    " video/leading-space",
  ]) {
    assert.equal(
      parseLtxReferenceJobSnapshot({ ...snapshot, outputPrefix: unsafePrefix }),
      null,
      `accepted unsafe outputPrefix ${JSON.stringify(unsafePrefix)}`,
    );
  }
  for (const sourceType of ["temp", "preview", "", 1, null]) {
    assert.equal(
      parseLtxReferenceJobSnapshot({
        ...snapshot,
        sourceKeyframe: { ...snapshot.sourceKeyframe, type: sourceType },
      }),
      null,
      `accepted unsupported sourceKeyframe type ${JSON.stringify(sourceType)}`,
    );
  }
  for (const sourceType of ["input", "output"]) {
    const candidate = {
      ...snapshot,
      sourceKeyframe: { ...snapshot.sourceKeyframe, type: sourceType },
    };
    assert.deepEqual(parseLtxReferenceJobSnapshot(candidate), candidate);
  }
  for (const frozenKeyframe of [
    null,
    { ...FROZEN_REF, type: "output" },
    { ...FROZEN_REF, filename: "../escape.png" },
  ]) {
    assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, frozenKeyframe }), null);
  }
  for (const sourceKeyframeIdentity of [
    null,
    {},
    { sha256: "short", byteLength: 12_345 },
    { sha256: "A".repeat(64), byteLength: 12_345 },
    { sha256: "a".repeat(64), byteLength: 0 },
    { sha256: "a".repeat(64), byteLength: 1.5 },
  ]) {
    assert.equal(
      parseLtxReferenceJobSnapshot({ ...snapshot, sourceKeyframeIdentity }),
      null,
    );
  }
  for (const admissionState of [
    null,
    { ...snapshot.admissionState, takes: null },
    { ...snapshot.admissionState, status: "unknown" },
    {
      ...snapshot.admissionState,
      takes: [{ clip: FROZEN_REF, clipRunId: null, createdAt: "" }],
    },
  ]) {
    assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, admissionState }), null);
  }
  for (const motionEngine of [undefined, "unknown", "", 42]) {
    assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, motionEngine }), null);
  }
});

test("v3 parsing strictly rejects unknown snapshot, intent, and Run-evidence keys", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  const mutations = [
    (candidate) => { candidate.hidden = true; },
    (candidate) => { candidate.intent.hidden = true; },
    (candidate) => { candidate.intent.runEvidence.hidden = true; },
    (candidate) => { candidate.intent.runEvidence.currentInputs.bindings.hidden = true; },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(snapshot);
    mutate(candidate);
    assert.equal(parseLtxReferenceJobSnapshot(candidate), null);
  }
});

test("v3 parsing refuses a snapshot missing any required key, and keeps every optional key optional", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  for (const key of [
    "version", "rawPrompt", "seed", "sourceKeyframe", "frozenKeyframe", "sourceKeyframeIdentity",
    "admissionState", "outputPrefix", "method", "motionEngine", "timeline", "intent",
  ]) {
    const candidate = structuredClone(snapshot);
    delete candidate[key];
    assert.equal(parseLtxReferenceJobSnapshot(candidate), null, `accepted a snapshot without ${key}`);
  }
  /* The fixture's own optional keys may each go; what is left still decodes. */
  for (const key of ["sourceAuthority", "negativePrompt"]) {
    const candidate = structuredClone(snapshot);
    delete candidate[key];
    assert.ok(parseLtxReferenceJobSnapshot(candidate), `refused a snapshot without optional ${key}`);
  }
});

test("legacy v2 snapshots remain parseable for already-admitted recovery", () => {
  const { project, shot } = fixture();
  const legacy = structuredClone(createFixtureSnapshot(project, shot));
  legacy.version = 2;
  delete legacy.intent;

  assert.deepEqual(parseLtxReferenceJobSnapshot(legacy), legacy);
});

test("v3 parsing rejects a mismatched owning Run and every duplicated cross-link drift", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  assert.equal(
    parseLtxReferenceJobSnapshot(snapshot, { expectedRunId: OTHER_RUN_ID }),
    null,
  );

  const drifts = [
    ["prompt", (candidate) => { candidate.rawPrompt = "Different prompt bytes."; }],
    ["seed", (candidate) => { candidate.seed += 1; }],
    ["frozen locator", (candidate) => {
      candidate.frozenKeyframe.filename = "different-frozen-keyframe.png";
    }],
    ["artifact digest", (candidate) => {
      candidate.sourceKeyframeIdentity.sha256 = "b".repeat(64);
    }],
    ["artifact byte length", (candidate) => {
      candidate.sourceKeyframeIdentity.byteLength += 1;
    }],
    ["output prefix", (candidate) => {
      candidate.outputPrefix = "video/music-video/different_ltx_reference";
    }],
    ["project", (candidate) => {
      candidate.intent.runEvidence.currentInputs.run.projectId = "other-project";
    }],
    ["Shot", (candidate) => {
      candidate.intent.runEvidence.currentInputs.run.shotId = "other-shot";
    }],
  ];
  for (const [label, mutate] of drifts) {
    const candidate = structuredClone(snapshot);
    mutate(candidate);
    assert.equal(
      parseLtxReferenceJobSnapshot(candidate, { expectedRunId: RUN_ID }),
      null,
      `accepted ${label} drift`,
    );
  }
});

test("same-text Guided acceptance pointer or hash drift is prompt-authorship divergence", () => {
  const { project, shot } = fixture();
  const authorship = guidedPromptAuthorship(project, shot);
  const guidedShot = { ...shot, promptAuthorship: authorship.acceptance };
  const snapshot = createFixtureSnapshot(project, guidedShot, {
    promptAuthorship: authorship,
  });

  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, project, guidedShot),
    [],
  );
  const acceptance = guidedShot.promptAuthorship;
  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, project, {
      ...guidedShot,
      promptAuthorship: {
        acceptedAt: acceptance.acceptedAt,
        acceptedPromptSha256: acceptance.acceptedPromptSha256,
        candidateSha256: acceptance.candidateSha256,
        candidateId: acceptance.candidateId,
        authorship: acceptance.authorship,
        version: acceptance.version,
      },
    }),
    [],
    "JSON property order is not a semantic authorship change",
  );
  for (const promptAuthorship of [
    { ...guidedShot.promptAuthorship, candidateId: "guided-candidate-b" },
    { ...guidedShot.promptAuthorship, candidateSha256: "f".repeat(64) },
    { ...guidedShot.promptAuthorship, acceptedPromptSha256: "e".repeat(64) },
  ]) {
    assert.deepEqual(
      ltxReferenceSnapshotDivergence(snapshot, project, {
        ...guidedShot,
        promptAuthorship,
      }),
      ["prompt authorship"],
    );
  }
});

test("admission comparison protects prior take state without treating Direction as execution", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  assert.deepEqual(
    ltxReferenceAdmissionDivergence(snapshot, project, {
      ...shot,
      direction: {
        version: 1,
        framing: "close-up",
        camera: "locked",
        blocking: "subject centered",
        lighting: "soft key",
      },
    }),
    [],
  );
  const replacement = ref("new-take.mp4", "video/takes");
  assert.deepEqual(
    ltxReferenceAdmissionDivergence(snapshot, project, {
      ...shot,
      clip: replacement,
      clipRunId: "replacement-run",
      output: replacement,
    }),
    ["preserved take state"],
  );
});

test("source identity comparison detects same-locator byte replacement", () => {
  const { project, shot } = fixture();
  const snapshot = createFixtureSnapshot(project, shot);
  assert.equal(ltxReferenceSourceIdentityMatches(snapshot, SOURCE_IDENTITY), true);
  assert.equal(
    ltxReferenceSourceIdentityMatches(snapshot, {
      ...SOURCE_IDENTITY,
      sha256: "b".repeat(64),
    }),
    false,
  );
  assert.equal(
    ltxReferenceSourceIdentityMatches(snapshot, {
      ...SOURCE_IDENTITY,
      byteLength: SOURCE_IDENTITY.byteLength + 1,
    }),
    false,
  );
});

test("a Run keeps the render budget it was admitted with, not the project's current one", async () => {
  const { project, shot } = fixture();

  /*
   * This ran the comparison across `wide` and `draft`. The budget ladder
   * collapsed to `native` on 2026-08-18 — only `native` was ever offered or
   * measured — so the demonstration now uses a RETIRED id against the live one,
   * which exercises the same code path and additionally proves the tolerance a
   * collapse requires: a snapshot taken from a project still holding an old id
   * must record a real geometry rather than refusing.
   *
   * The retired id resolves to whatever the DEFAULT is, so this names the
   * default rather than `native` -- the default moved to `upscaled-2x` on
   * 2026-08-25 and a hard-named rung would have turned this into an assertion
   * about which rung is default, which is not what it is testing.
   */
  const retired = createLtxReferenceJobSnapshot(
    { ...project, ltxRenderBudgetId: "wide" },
    shot,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidenceFor(project, shot),
  );
  assert.equal(
    retired.timeline.targetPixels,
    LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID].targetPixels,
  );

  // A per-shot pin still beats the project setting, matching the package seam.
  const pinned = createLtxReferenceJobSnapshot(
    { ...project, ltxRenderBudgetId: "wide" },
    { ...shot, ltxRenderBudgetId: "native" },
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidenceFor(project, shot),
  );
  assert.equal(pinned.timeline.targetPixels, LTX_RENDER_BUDGETS.native.targetPixels);

  // Rows written before the setting existed must stay parseable and resolve to
  // the default — which is the budget they were actually rendered at.
  const legacy = structuredClone(retired);
  delete legacy.timeline.targetPixels;
  const parsed = parseLtxReferenceJobSnapshot(legacy, { expectedRunId: RUN_ID });
  assert.equal(parsed.timeline.targetPixels, undefined);
});

// ── continuation shots ───────────────────────────────────────────────────────
// "Extend the scene" — a shot conditioned on the PREVIOUS shot's final frame
// rather than a keyframe of its own. The feature was fully built and wired and
// could never run: admission demanded a keyframe, and this snapshot builder
// demanded one again, for the exact case `sourceAuthority` exists to describe.

test("a continuation shot snapshots the frame it was actually conditioned on", () => {
  const { project, shot } = fixture();
  // No keyframe of its own — that IS the feature.
  const continuation = { ...shot, keyframe: null };
  const handoffFrame = { filename: "journey_ab12_handoff.png", subfolder: "", type: "input" };
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    continuation,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidenceFor(project, continuation),
    {
      kind: "previous-final-frame",
      prevShotId: "shot-0",
      handoffSource: "handoff",
      prevClip: { filename: "prev.mp4", subfolder: "video", type: "output" },
    },
    handoffFrame,
  );

  assert.deepEqual(
    snapshot.sourceKeyframe,
    handoffFrame,
    "the snapshot must record the handoff frame, not the keyframe the shot does not have",
  );
});

test("a continuation shot with no reference at all is still refused", () => {
  // The guard is relaxed, not removed. Something must have conditioned the Run.
  const { project, shot } = fixture();
  assert.throws(
    () =>
      createLtxReferenceJobSnapshot(
        project,
        { ...shot, keyframe: null },
        SOURCE_IDENTITY,
        FROZEN_REF,
        runEvidenceFor(project, { ...shot, keyframe: null }),
        { kind: "shot-keyframe" },
        null,
      ),
    /requires a valid source keyframe/,
  );
});

test("a continuation shot drifts when the shot in front is re-rendered", () => {
  const { project, shot } = fixture();
  const continuation = { ...shot, keyframe: null };
  const handoffFrame = { filename: "journey_ab12_handoff.png", subfolder: "", type: "input" };
  const prevClip = { filename: "prev.mp4", subfolder: "video", type: "output" };
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    continuation,
    SOURCE_IDENTITY,
    FROZEN_REF,
    runEvidenceFor(project, continuation),
    { kind: "previous-final-frame", prevShotId: "shot-0", handoffSource: "handoff", prevClip },
    handoffFrame,
  );

  const withShots = (clip) => ({
    ...project,
    shots: [{ ...mkShot({ id: "shot-0", label: "Predecessor" }), clip }],
  });

  // Unchanged predecessor → no drift, even though the shot has no keyframe and
  // the handoff frame would be re-extracted under a different temp name.
  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, withShots(prevClip), continuation),
    [],
    "a stable predecessor must not read as drift",
  );

  // The shot in front was re-rendered → this Run is conditioned on a frame that
  // is no longer in the cut, which is exactly what drift means here.
  const drifted = ltxReferenceSnapshotDivergence(
    snapshot,
    withShots({ filename: "prev-take-2.mp4", subfolder: "video", type: "output" }),
    continuation,
  );
  assert.ok(
    drifted.includes("previous shot clip"),
    `re-rendering the predecessor must be detected; got ${JSON.stringify(drifted)}`,
  );

  // A caller that cannot supply the shots must not report drift it did not
  // check. This exact confusion — "I was not given the means to look" reported
  // as "the source changed" — made every continuation Run fail admission.
  assert.deepEqual(
    ltxReferenceSnapshotDivergence(snapshot, { id: project.id, slug: project.slug }, continuation),
    [],
    "an unverifiable continuation must not be reported as drifted",
  );

  // But a predecessor that is GONE is real drift, not an unverifiable one: the
  // caller could look, and what it was conditioned on is no longer there.
  assert.ok(
    ltxReferenceSnapshotDivergence(snapshot, { ...project, shots: [] }, continuation)
      .includes("previous shot clip"),
    "a deleted predecessor must be caught",
  );
});

/*
 * EVERY OPTIONAL SNAPSHOT KEY MUST BE IN THE EXACT-KEY WHITELIST.
 *
 * `OPTIONAL_V3_KEYS` is what exact-key matching accepts. A snapshot carrying a
 * key absent from it is rejected WHOLE, and the only message a producer or a
 * developer gets is "The LTX reference snapshot contains unsafe or unsupported
 * durable inputs" — which names nothing.
 *
 * That has now happened twice. The comment above the list records the first; the
 * second was `frozenEndKeyframe` (#172), added to the type, the builder and the
 * parse and not to the list, which failed a live render on the Spark with no job
 * in the ledger and no error on the shot.
 *
 * So this asserts the BEHAVIOUR rather than the list: build a snapshot carrying
 * the optional key and require it to survive a round trip. A future key added
 * the same way fails here in milliseconds instead of on the card.
 */
test("an optional end frame survives the snapshot round trip", () => {
  const { project, shot } = fixture();
  const runEvidence = runEvidenceFor(project, shot);
  const END_REF = { filename: "ltx_reference_end_run.png", subfolder: "", type: "input" };

  const withEnd = createLtxReferenceJobSnapshot(
    project, shot, SOURCE_IDENTITY, FROZEN_REF, runEvidence,
    { kind: "shot-keyframe" }, shot.keyframe, null, null, END_REF,
  );
  assert.deepEqual(withEnd.frozenEndKeyframe, END_REF,
    "the end frame must survive the parse the builder round-trips through");

  /* Absence stays the ordinary case: every lane but the bridge, and every Run
   * recorded before #172. */
  const withoutEnd = createLtxReferenceJobSnapshot(
    project, shot, SOURCE_IDENTITY, FROZEN_REF, runEvidence,
  );
  assert.equal(withoutEnd.frozenEndKeyframe, undefined);
});

/*
 * A BRIDGE CLIP GOES STALE WHEN ITS LANDING STILL CHANGES.
 *
 * The end frame is a frozen input copy, so the take keeps rendering what it
 * was told to land on. What it cannot say on its own is whether that picture
 * still opens the next shot: a landing still retaken while the bridge waits
 * would leave the take ending on a picture the cut no longer holds. So the
 * Run records which shot the end frame came from and that shot's LIVE keyframe
 * locator, and divergence compares them with the project as it is now.
 */
function bridgeFixture() {
  const { project, shot } = fixture();
  const landing = {
    ...mkShot({ id: "shot-2", keyframe: ref("landing.png", "keyframes") }),
    label: "Landing",
  };
  const withLanding = { ...project, shots: [shot, landing] };
  const END_REF = { filename: "ltx_reference_end_run.png", subfolder: "", type: "input" };
  const source = { shotId: landing.id, keyframe: { ...landing.keyframe } };
  const snapshot = createLtxReferenceJobSnapshot(
    withLanding, shot, SOURCE_IDENTITY, FROZEN_REF, runEvidenceFor(withLanding, shot),
    { kind: "shot-keyframe" }, shot.keyframe, null, null, END_REF, null, source,
  );
  return { project: withLanding, shot, landing, snapshot, END_REF, source };
}

test("a bridge's landing source survives the round trip, and a snapshot without one still parses", () => {
  const { snapshot, END_REF, source } = bridgeFixture();
  assert.deepEqual(snapshot.bridgeEndSource, source, "the landing source must survive the parse the builder round-trips through");
  assert.deepEqual(snapshot.frozenEndKeyframe, END_REF);
  assert.deepEqual(parseLtxReferenceJobSnapshot(structuredClone(snapshot)), snapshot);

  /* Every bridge Run admitted before the key existed has an end frame and no source. */
  const older = structuredClone(snapshot);
  delete older.bridgeEndSource;
  const parsed = parseLtxReferenceJobSnapshot(older);
  assert.ok(parsed, "a v3 bridge snapshot without the key must still decode");
  assert.equal(parsed.bridgeEndSource, undefined);
  assert.deepEqual(parsed.frozenEndKeyframe, END_REF);
});

test("a malformed landing source, or one with no end frame, is refused rather than read as absent", () => {
  const { project, shot, snapshot, source } = bridgeFixture();
  for (const bad of [
    null,
    "shot-2",
    { shotId: "", keyframe: source.keyframe },
    { shotId: "shot-2" },
    { shotId: "shot-2", keyframe: null },
    { shotId: "shot-2", keyframe: { ...source.keyframe, filename: "../escape.png" } },
    { shotId: "shot-2", keyframe: source.keyframe, extra: true },
  ]) {
    assert.equal(parseLtxReferenceJobSnapshot({ ...snapshot, bridgeEndSource: bad }), null, `accepted ${JSON.stringify(bad)}`);
  }
  const orphan = structuredClone(snapshot);
  delete orphan.frozenEndKeyframe;
  assert.equal(parseLtxReferenceJobSnapshot(orphan), null, "a landing source names where an end frame came from");
  assert.throws(
    () => createLtxReferenceJobSnapshot(
      project, shot, SOURCE_IDENTITY, FROZEN_REF, runEvidenceFor(project, shot),
      { kind: "shot-keyframe" }, shot.keyframe, null, null, null, null, source,
    ),
    /froze no end frame/,
  );
});

test("retaking, clearing or deleting the landing still makes the queued bridge diverge", () => {
  const { project, shot, landing, snapshot } = bridgeFixture();
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, project, shot), [], "an untouched landing is not drift");

  const retaken = { ...project, shots: [shot, { ...landing, keyframe: ref("landing-retake.png", "keyframes") }] };
  assert.ok(ltxReferenceSnapshotDivergence(snapshot, retaken, shot).includes("bridge end keyframe"));
  const cleared = { ...project, shots: [shot, { ...landing, keyframe: null }] };
  assert.ok(ltxReferenceSnapshotDivergence(snapshot, cleared, shot).includes("bridge end keyframe"));
  const deleted = { ...project, shots: [shot] };
  assert.ok(ltxReferenceSnapshotDivergence(snapshot, deleted, shot).includes("bridge end keyframe"));

  /* A caller that cannot supply the shots did not look; that is not drift. */
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, { id: project.id, slug: project.slug }, shot), []);
  /* The admission CAS reads the same comparison, so a retake between freeze and claim refuses the claim. */
  assert.ok(ltxReferenceAdmissionDivergence(snapshot, retaken, shot).includes("bridge end keyframe"));
  /* A snapshot with no landing source (every lane but the bridge, every older bridge Run) never reports it. */
  const plain = createFixtureSnapshot(project, shot);
  assert.deepEqual(ltxReferenceSnapshotDivergence(plain, retaken, shot), []);
});

/* Owner, 2026-11-20: a Film clip is asked for its slot plus a handle the cut covers (film-clip-handle). */
test("a Film shot's Run asks the graph for its slot plus the handle; an unchanged shot is not drift, a changed slot is", async () => {
  const { shotClipRequestSeconds } = await import("@/lib/projects/film-clip-handle");
  const { ltx25Frames } = await import("@/lib/comfy/ltx-timing");
  const { project, shot: base } = fixture();
  const shot = { ...base, durationSeconds: 5.5, fps: 24, film: { version: 1, timing: "frames" } };
  const filmProject = { ...project, shots: [shot] };
  const snapshot = createFixtureSnapshot(filmProject, shot);
  assert.equal(snapshot.timeline.requestedDurationSeconds, shotClipRequestSeconds(shot));
  /* Owner, 2026-12-06: and its 0.6 s lead before the slot (161 = ceil(24 × (0.6 + 5.5 + 0.5)) on the 8n+1 grid). */
  assert.equal(ltx25Frames(snapshot.timeline.requestedDurationSeconds, 24), 161, "the lead, the slot and the handle, not the 129 frames 5.5 s rounds down to");
  assert.ok(!ltxReferenceSnapshotDivergence(snapshot, filmProject, shot).includes("timeline duration"));
  assert.ok(ltxReferenceSnapshotDivergence(snapshot, filmProject, { ...shot, durationSeconds: 6 }).includes("timeline duration"));
  const plain = createFixtureSnapshot(project, base);
  assert.equal(plain.timeline.requestedDurationSeconds, 5.04, "a shot that is not a Film's asks for its own duration");
});
