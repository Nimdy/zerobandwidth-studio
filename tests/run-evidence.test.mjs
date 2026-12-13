import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { test } from "node:test";

import {
  createServerOwnedLtxReferenceChaosIntent,
  createServerOwnedLtxReferenceExperimentIntent,
  createServerOwnedLtxReferenceQualificationArmIntent,
  createServerOwnedLtxReferenceReplicationIntent,
  createServerOwnedLtxReferenceRunFacts,
  LTX25_I2V_CANDIDATE_RECIPE,
  LTX_REFERENCE_CAUSAL_FACTORS,
  ltxReferenceExperimentMatchesReceiptBaseline,
  LtxReferenceQueueIntentContractError,
  parseDurableLtxReferenceQueueIntentEvidence,
} from "@/lib/projects/run-evidence";
import {
  parsePromptAuthorshipEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";

const BASELINE_RUN = "11111111-1111-4111-8111-111111111111";
const CANDIDATE_RUN = "22222222-2222-4222-8222-222222222222";
const OTHER_RUN = "33333333-3333-4333-8333-333333333333";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_EVENT = "e".repeat(64);
const EXPERIMENT_ID = "44444444-4444-4444-8444-444444444444";
const PROJECT_ID = "project-a";
const SHOT_ID = "shot-a";
const BASE_PROMPT = "She crosses the room while the camera tracks beside her.";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function exactEvidence(prompt, projectId = PROJECT_ID, shotId = SHOT_ID) {
  const evidence = parsePromptAuthorshipEvidence({
    version: 1,
    projectId,
    shotId,
    kind: "exact",
    state: "exact",
    currentPromptSha256: sha256(prompt),
  });
  assert.ok(evidence);
  return evidence;
}

function guidedEvidence(currentPrompt) {
  const fields = {
    initialFraming: { mode: "source-owned" },
    action: { mode: "text", text: "She crosses the room and stops at the doorway." },
    interaction: { mode: "not-applicable" },
    performance: { mode: "not-applicable" },
    camera: { mode: "static" },
    audio: { mode: "silence" },
    atmosphere: { mode: "source-owned" },
  };
  const candidate = createLtxI2vPromptCandidate({
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    shotRevision: "2026-07-13T12:00:00.000Z",
    sourcePrompt: "The producer's prompt before Guided adoption.",
    sourceFields: fields,
    keyframe: {
      filename: "source.png",
      subfolder: "keyframes",
      type: "output",
    },
    keyframeIdentity: { sha256: SHA_B, byteLength: 98_765 },
    id: "guided-candidate-a",
    issuedAt: "2026-07-13T12:01:00.000Z",
  });
  const acceptedAt = "2026-07-13T12:02:00.000Z";
  const state = sha256(currentPrompt) === candidate.exactPromptSha256
    ? "accepted-unmodified"
    : "modified-after-guidance";
  const evidence = parsePromptAuthorshipEvidence({
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    kind: "guided",
    state,
    currentPromptSha256: sha256(currentPrompt),
    acceptance: {
      version: 1,
      authorship: "guided",
      candidateId: candidate.id,
      candidateSha256: candidate.candidateSha256,
      acceptedPromptSha256: candidate.exactPromptSha256,
      acceptedAt,
    },
    candidate,
  });
  assert.ok(evidence);
  return evidence;
}

function currentRun(overrides = {}) {
  const prompt = overrides.prompt ?? BASE_PROMPT;
  return {
    runId: overrides.runId ?? CANDIDATE_RUN,
    recordedAt: overrides.recordedAt ?? "2026-07-13T12:05:00.000Z",
    projectId: overrides.projectId ?? PROJECT_ID,
    shotId: overrides.shotId ?? SHOT_ID,
    prompt,
    referenceImage:
      overrides.referenceImage ?? "ltx-reference/candidate/frozen-source.png",
    seed: overrides.seed ?? 43,
    outputPrefix: overrides.outputPrefix ?? "video/project-a/shot-a_ltx_reference",
    frozenReferenceSha256: overrides.frozenReferenceSha256 ?? SHA_A,
    frozenReferenceByteLength: overrides.frozenReferenceByteLength ?? 12_345,
    promptAuthorship:
      overrides.promptAuthorship ?? exactEvidence(
        prompt,
        overrides.projectId ?? PROJECT_ID,
        overrides.shotId ?? SHOT_ID,
      ),
  };
}

function baselineIntent(overrides = {}) {
  const current = currentRun({
    runId: BASELINE_RUN,
    recordedAt: "2026-07-13T12:00:00.000Z",
    outputPrefix: "video/project-a/baseline_ltx_reference",
    ...overrides,
  });
  return createServerOwnedLtxReferenceChaosIntent({
    current,
    uncontrolledFactors: ["prompt", "seed"],
  });
}

function baselineAuthority(evidence = baselineIntent(), overrides = {}) {
  return {
    name: overrides.name ?? "manual ComfyUI baseline",
    receiptRunId: overrides.receiptRunId ?? evidence.currentInputs.run.runId,
    receiptEventId: overrides.receiptEventId ?? SHA_EVENT,
    evidence,
  };
}

function assertDeepFrozen(value) {
  if (value === null || typeof value !== "object") return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

function qualificationContext(overrides = {}) {
  return {
    contract: "ltx-reference-qualification-arm",
    version: 1,
    experimentId: EXPERIMENT_ID,
    protocolId: "ltx-2.3-prompt-guided-direction@1",
    planSha256: "1".repeat(64),
    modelDependencyManifestSha256: "3".repeat(64),
    gateId: "gate-1-sensitivity",
    fixtureSha256: SHA_A,
    armId: overrides.armId ?? "repeat-control-a",
    armSha256: overrides.armSha256 ?? "2".repeat(64),
    ...overrides,
  };
}

test("ordinary Chaos freezes all four exact slots and independent Candidate facts", () => {
  const evidence = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun(),
  });

  assert.deepEqual(evidence.recipeIdentity, LTX25_I2V_CANDIDATE_RECIPE.identity);
  assert.deepEqual(
    evidence.recipeQualification,
    LTX25_I2V_CANDIDATE_RECIPE.qualification,
  );
  assert.equal(evidence.promptAuthorship.kind, "exact");
  assert.deepEqual(Object.keys(evidence.currentInputs.bindings).sort(), [
    "outputPrefix",
    "prompt",
    "referenceImage",
    "seed",
  ]);
  assert.deepEqual(evidence.currentInputs.frozenReferenceImage, {
    role: "frozen-reference-image",
    locator: "ltx-reference/candidate/frozen-source.png",
    sha256: SHA_A,
    byteLength: 12_345,
  });
  assert.equal(evidence.currentInputs.run.runId, CANDIDATE_RUN);
  assert.deepEqual(evidence.runDiscipline.uncontrolledFactors, [
    "recipe",
    "prompt",
    "reference-image",
    "seed",
  ]);
  assert.equal(Object.hasOwn(evidence.currentInputs, "promptAuthorship"), false);
  assert.equal(Object.hasOwn(evidence.runDiscipline, "promptAuthorship"), false);
  assertDeepFrozen(evidence);
});

test("Guided modified-after-guidance remains complete and cross-linked to current bytes", () => {
  const manualPrompt = "  The producer's later exact edit remains byte-preserved.\r\n ";
  const authorship = guidedEvidence(manualPrompt);
  const evidence = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun({ prompt: manualPrompt, promptAuthorship: authorship }),
    uncontrolledFactors: ["prompt", "seed"],
  });

  assert.equal(evidence.promptAuthorship.kind, "guided");
  assert.equal(evidence.promptAuthorship.state, "modified-after-guidance");
  assert.equal(evidence.promptAuthorship.currentPromptSha256, sha256(manualPrompt));
  assert.notEqual(
    evidence.promptAuthorship.currentPromptSha256,
    evidence.promptAuthorship.acceptance.acceptedPromptSha256,
  );
  assert.equal(
    evidence.promptAuthorship.acceptance.candidateSha256,
    evidence.promptAuthorship.candidate.candidateSha256,
  );
  assert.equal(evidence.currentInputs.bindings.prompt, manualPrompt);

  const roundTrip = parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: CANDIDATE_RUN },
  );
  assert.deepEqual(roundTrip, evidence);
});

test("fake qualification and Production have no accepted contract shape", () => {
  const valid = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun(),
    uncontrolledFactors: ["prompt", "seed"],
  });
  for (const recipeQualification of [
    { kind: "proven", scope: "fake", qualificationRecordId: "fake" },
    { kind: "unqualified", scope: "fake" },
  ]) {
    assert.equal(
      parseDurableLtxReferenceQueueIntentEvidence(
        { ...structuredClone(valid), recipeQualification },
        { expectedCurrentRunId: CANDIDATE_RUN },
      ),
      null,
    );
  }
  assert.equal(
    parseDurableLtxReferenceQueueIntentEvidence(
      { ...structuredClone(valid), runDiscipline: { kind: "production" } },
      { expectedCurrentRunId: CANDIDATE_RUN },
    ),
    null,
  );
});

test("durable parsing binds the current candidate to the owning Run id", () => {
  const evidence = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun(),
    uncontrolledFactors: ["prompt", "seed"],
  });
  assert.ok(parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: CANDIDATE_RUN },
  ));
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: OTHER_RUN },
  ), null);

  const changed = structuredClone(evidence);
  changed.currentInputs.run.runId = OTHER_RUN;
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
    changed,
    { expectedCurrentRunId: CANDIDATE_RUN },
  ), null);
});

test("current facts reject values outside the executable pinned lane", () => {
  const invalid = [
    currentRun({
      prompt: `valid ${"x".repeat(8_000)}`,
      promptAuthorship: exactEvidence(`valid ${"x".repeat(8_000)}`),
    }),
    currentRun({
      prompt: "control\u0001byte",
      promptAuthorship: exactEvidence("control\u0001byte"),
    }),
    currentRun({ seed: 2_147_483_648 }),
    currentRun({ referenceImage: "../outside.png" }),
    currentRun({ referenceImage: "ltx-reference/frozen\u0000.png" }),
    currentRun({ outputPrefix: "/absolute/output" }),
    currentRun({ frozenReferenceSha256: "not-a-sha" }),
    currentRun({ frozenReferenceByteLength: 0 }),
  ];
  for (const current of invalid) {
    assert.throws(
      () => createServerOwnedLtxReferenceRunFacts(current),
      LtxReferenceQueueIntentContractError,
    );
  }
});

test("Chaos requires at least two unique canonical factors and never carries claims", () => {
  for (const uncontrolledFactors of [
    ["prompt"],
    ["prompt", "prompt"],
    ["prompt", "bindings.seed"],
  ]) {
    assert.throws(
      () => createServerOwnedLtxReferenceChaosIntent({
        current: currentRun(),
        uncontrolledFactors,
      }),
      LtxReferenceQueueIntentContractError,
    );
  }

  const valid = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun(),
    uncontrolledFactors: ["recipe", "reference-image"],
  });
  for (const key of ["causalClaim", "promotionClaim"]) {
    const changed = structuredClone(valid);
    changed.runDiscipline[key] = true;
    assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
      changed,
      { expectedCurrentRunId: CANDIDATE_RUN },
    ), null);
  }
  assert.deepEqual(LTX_REFERENCE_CAUSAL_FACTORS, [
    "recipe",
    "prompt",
    "reference-image",
    "seed",
  ]);
});

test("a trusted prompt Experiment binds its receipt baseline and ignores Run metadata/output prefix", () => {
  const baseline = baselineIntent();
  const authority = baselineAuthority(baseline);
  const prompt = "She crosses the room while the camera makes a slow orbit.";
  const evidence = createServerOwnedLtxReferenceExperimentIntent({
    current: currentRun({ prompt }),
    baseline: authority,
    hypothesis: "A slow orbit increases perceived spatial depth.",
    controlledFactor: "prompt",
    expectedObservation: "The camera arcs while the subject path remains stable.",
  });

  assert.equal(evidence.runDiscipline.kind, "experiment");
  assert.equal(evidence.runDiscipline.candidateRunId, CANDIDATE_RUN);
  assert.equal(evidence.runDiscipline.baseline.receipt.runId, BASELINE_RUN);
  assert.equal(
    evidence.runDiscipline.baseline.receipt.eventId,
    SHA_EVENT,
  );
  assert.deepEqual(evidence.runDiscipline.normalizedCausalDiff, ["prompt"]);
  assert.equal(evidence.runDiscipline.fixedSeed, 43);

  assert.ok(parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: CANDIDATE_RUN },
  ), "an already-admitted Experiment remains readable during synchronous recovery");
  assert.equal(
    ltxReferenceExperimentMatchesReceiptBaseline(evidence, authority),
    true,
  );

  const wrongEvent = baselineAuthority(baseline, {
    receiptEventId: "f".repeat(64),
  });
  assert.equal(
    ltxReferenceExperimentMatchesReceiptBaseline(evidence, wrongEvent),
    false,
  );

  const brokenLink = structuredClone(evidence);
  brokenLink.runDiscipline.baseline.receipt.runId = OTHER_RUN;
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
    brokenLink,
    { expectedCurrentRunId: CANDIDATE_RUN },
  ), null);
});

test("a trusted replication binds zero causal differences while preserving fixed input bytes", () => {
  const baseline = baselineIntent();
  const authority = baselineAuthority(baseline);
  const evidence = createServerOwnedLtxReferenceReplicationIntent({
    current: currentRun({
      referenceImage: "ltx-reference/candidate/run-scoped-copy.png",
    }),
    baseline: authority,
    hypothesis: "Identical fixed-seed inputs produce a materially repeatable take.",
    expectedObservation: "A human compares both exact artifacts for repeatability.",
  });

  assert.equal(evidence.runDiscipline.kind, "experiment");
  assert.equal(evidence.runDiscipline.controlledFactor, "none");
  assert.deepEqual(evidence.runDiscipline.normalizedCausalDiff, []);
  assert.equal(evidence.runDiscipline.fixedSeed, 43);
  assert.ok(parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: CANDIDATE_RUN },
  ));

  assert.throws(
    () => createServerOwnedLtxReferenceReplicationIntent({
      current: currentRun({ prompt: "The prompt changed, so this is not a replication." }),
      baseline: authority,
      hypothesis: "A changed prompt cannot be called identical.",
      expectedObservation: "Rejected before admission.",
    }),
    /zero causal differences|observed prompt/i,
  );
});

test("role-bound qualification evidence represents a root baseline without calling it Chaos", () => {
  const evidence = createServerOwnedLtxReferenceQualificationArmIntent({
    current: currentRun(),
    role: "baseline-control",
    qualification: qualificationContext(),
    hypothesis: "Establish the fixed qualification baseline.",
    controlledFactor: "none",
    expectedObservation: "No adherence conclusion is inferred automatically.",
  });

  assert.equal(evidence.runDiscipline.kind, "experiment");
  assert.equal(evidence.runDiscipline.roleContractVersion, 1);
  assert.equal(evidence.runDiscipline.role, "baseline-control");
  assert.equal(evidence.runDiscipline.baseline, null);
  assert.equal(evidence.runDiscipline.controlledFactor, "none");
  assert.deepEqual(evidence.runDiscipline.normalizedCausalDiff, []);
  assert.deepEqual(evidence.runDiscipline.qualification, qualificationContext());
  assert.ok(parseDurableLtxReferenceQueueIntentEvidence(
    structuredClone(evidence),
    { expectedCurrentRunId: CANDIDATE_RUN },
  ));

  const tampered = structuredClone(evidence);
  tampered.runDiscipline.qualification.armSha256 = "not-a-hash";
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
    tampered,
    { expectedCurrentRunId: CANDIDATE_RUN },
  ), null);
});

test("role-bound replicate and candidate arms enforce their exact parent/diff shapes", () => {
  const baseline = baselineIntent();
  const authority = baselineAuthority(baseline);
  const replicate = createServerOwnedLtxReferenceQualificationArmIntent({
    current: currentRun({
      referenceImage: "ltx-reference/candidate/role-bound-copy.png",
    }),
    role: "replication-control",
    qualification: qualificationContext({ armId: "repeat-control-b" }),
    baseline: authority,
    hypothesis: "Repeat the exact fixed-seed baseline.",
    controlledFactor: "none",
    expectedObservation: "A human judges material repeatability.",
  });
  assert.equal(replicate.runDiscipline.role, "replication-control");
  assert.deepEqual(replicate.runDiscipline.normalizedCausalDiff, []);

  const prompt = "She crosses the room while the camera makes a slow orbit.";
  const candidate = createServerOwnedLtxReferenceQualificationArmIntent({
    current: currentRun({ prompt }),
    role: "candidate",
    qualification: qualificationContext({ armId: "camera-orbit" }),
    baseline: authority,
    hypothesis: "Changing only camera prose changes camera behavior.",
    controlledFactor: "prompt",
    expectedObservation: "A human judges whether the requested orbit is visible.",
  });
  assert.equal(candidate.runDiscipline.role, "candidate");
  assert.deepEqual(candidate.runDiscipline.normalizedCausalDiff, ["prompt"]);

  assert.throws(
    () => createServerOwnedLtxReferenceQualificationArmIntent({
      current: currentRun({ prompt }),
      role: "replication-control",
      qualification: qualificationContext({ armId: "bad-replicate" }),
      baseline: authority,
      hypothesis: "A changed prompt is not a replication.",
      controlledFactor: "prompt",
      expectedObservation: "Rejected.",
    }),
    /replication-control|zero causal differences/i,
  );
  assert.throws(
    () => createServerOwnedLtxReferenceQualificationArmIntent({
      current: currentRun(),
      role: "candidate",
      qualification: qualificationContext({ armId: "bad-candidate" }),
      baseline: authority,
      hypothesis: "A zero-diff candidate is not causal evidence.",
      controlledFactor: "none",
      expectedObservation: "Rejected.",
    }),
    /candidate|causal/i,
  );
});

test("Experiments hold seed fixed, reject a second factor, and permit seed as the factor", () => {
  const baseline = baselineIntent();
  const authority = baselineAuthority(baseline);
  const changedPrompt = "She crosses the room while the camera pushes inward.";
  assert.throws(
    () => createServerOwnedLtxReferenceExperimentIntent({
      current: currentRun({ prompt: changedPrompt, seed: 44 }),
      baseline: authority,
      hypothesis: "Prompt and seed both changed.",
      controlledFactor: "prompt",
      expectedObservation: "This must not be called controlled.",
    }),
    /observed prompt, seed|exactly prompt/,
  );

  const seedExperiment = createServerOwnedLtxReferenceExperimentIntent({
    current: currentRun({ seed: 44 }),
    baseline: authority,
    hypothesis: "The seed changes stochastic motion.",
    controlledFactor: "seed",
    expectedObservation: "Motion differs while every other input remains fixed.",
  });
  assert.equal(seedExperiment.runDiscipline.kind, "experiment");
  assert.equal(seedExperiment.runDiscipline.fixedSeed, null);
  assert.deepEqual(seedExperiment.runDiscipline.normalizedCausalDiff, ["seed"]);

  assert.throws(
    () => createServerOwnedLtxReferenceExperimentIntent({
      current: currentRun({ runId: BASELINE_RUN, seed: 44 }),
      baseline: authority,
      hypothesis: "Same Run cannot be its own baseline.",
      controlledFactor: "seed",
      expectedObservation: "Rejected.",
    }),
    LtxReferenceQueueIntentContractError,
  );
});

test("reference bytes form the causal factor while Run-scoped locators are ignored", () => {
  const baseline = baselineIntent();
  const authority = baselineAuthority(baseline);
  const locatorOnly = createServerOwnedLtxReferenceReplicationIntent({
    current: currentRun({
      referenceImage: "ltx-reference/candidate/another-run-scoped-copy.png",
    }),
    baseline: authority,
    hypothesis: "Run-scoped copies of identical bytes are the same causal input.",
    expectedObservation: "The locator itself makes no causal claim.",
  });
  assert.deepEqual(locatorOnly.runDiscipline.normalizedCausalDiff, []);

  const evidence = createServerOwnedLtxReferenceExperimentIntent({
    current: currentRun({
      referenceImage: "ltx-reference/candidate/replacement.png",
      frozenReferenceSha256: SHA_B,
      frozenReferenceByteLength: 54_321,
    }),
    baseline: authority,
    hypothesis: "A different frozen keyframe changes composition.",
    controlledFactor: "reference-image",
    expectedObservation: "Composition follows the replacement keyframe.",
  });
  assert.deepEqual(
    evidence.runDiscipline.normalizedCausalDiff,
    ["reference-image"],
  );
});

test("a receipt-authoritative prior package revision forms one recipe factor", () => {
  const prior = structuredClone(baselineIntent());
  const priorRevision = `ltx25-i2v@sha256:${SHA_B}`;
  prior.recipeIdentity = {
    id: "ltx25-i2v-reference",
    version: "0",
    workflowPackageRevisionId: priorRevision,
  };
  prior.recipeQualification = {
    kind: "candidate",
    scope: "ltx-2.5-i2v-candidate-prior",
  };
  prior.currentInputs.workflowPackage = {
    artifactId: "ltx25-i2v",
    revisionId: priorRevision,
  };
  const authority = baselineAuthority(prior);
  const evidence = createServerOwnedLtxReferenceExperimentIntent({
    current: currentRun(),
    baseline: authority,
    hypothesis: "The pinned Workflow Package revision changes the result.",
    controlledFactor: "recipe",
    expectedObservation: "Any output difference belongs to the package revision.",
  });
  assert.deepEqual(evidence.runDiscipline.normalizedCausalDiff, ["recipe"]);
});

test("strict parsing rejects unknown keys, detaches input, and is synchronous server code", async () => {
  const evidence = createServerOwnedLtxReferenceChaosIntent({
    current: currentRun(),
    uncontrolledFactors: ["prompt", "seed"],
  });
  const unknown = { ...structuredClone(evidence), hiddenConclusion: "proven" };
  assert.equal(parseDurableLtxReferenceQueueIntentEvidence(
    unknown,
    { expectedCurrentRunId: CANDIDATE_RUN },
  ), null);

  const source = structuredClone(evidence);
  const parsed = parseDurableLtxReferenceQueueIntentEvidence(
    source,
    { expectedCurrentRunId: CANDIDATE_RUN },
  );
  assert.ok(parsed);
  assert.equal(typeof parsed.then, "undefined");
  source.currentInputs.bindings.prompt = "mutated after parsing";
  assert.equal(parsed.currentInputs.bindings.prompt, BASE_PROMPT);
  assertDeepFrozen(parsed);

  const implementation = await fs.readFile(
    new URL("../lib/projects/run-evidence.ts", import.meta.url),
    "utf8",
  );
  assert.match(implementation, /^import "server-only";/);
  assert.match(implementation, /from "node:crypto"/);
  assert.doesNotMatch(implementation, /crypto\?\.subtle|TextEncoder|export async function/);
});

/*
 * EVERY SELECTABLE PACKAGE NEEDS A CANDIDATE RECIPE, AND NOTHING WAS CHECKING.
 *
 * The speed lane shipped with this registry entry missing and passed the entire
 * gate: npm test green, five scanners clean, package hashes verified, and
 * `trace:slots` reporting 13/13 slots routing to their declared paths plus
 * "selectable via motion resolver". It was then pinned to a real shot and the
 * batch refused it at ENQUEUE — "No LTX candidate Recipe registered for
 * ltx25-i2v-speed" — after burning a GPU slot to say so.
 *
 * The gap is structural rather than careless: `CANDIDATE_RECIPES` is a plain
 * object keyed by package id, so a missing key is not a type error, and the slot
 * tracer answers "can this package be COMPILED and SELECTED", not "can a Run be
 * FROZEN from it". Freezing needs a Recipe identity, and that is this map.
 *
 * So this iterates the shipped package list rather than a hand-written one.
 * Adding a package to LTX_PACKAGE_IDS without a Recipe now fails here, in a
 * second, instead of four minutes into someone's batch.
 */
test("every selectable LTX package is in EVERY registry a render walks through", async () => {
  /*
   * THREE registries, not one, and each was found by a separate failed render.
   *
   *   1. CANDIDATE_RECIPES        freezing the Run at enqueue
   *   2. ACCEPTED_LTX_PACKAGE_IDS writing the guarded receipt
   *   3. the catalog's `sovereign` status, which the receipt guard also demands
   *
   * The speed lane was in none of them and passed the whole gate. Batch one
   * died at (1); after fixing that, batch two died at (2) with "The guarded LTX
   * receipt requires a registered sovereign LTX API package" — which is one
   * error message covering both (2) and (3), so a lane can satisfy one and
   * still be refused. Checking them together is the point: the cost of missing
   * any single one is a four-minute render that ends in a stack trace.
   */
  const { LTX_PACKAGE_IDS, ltxPackageRetirementReason } =
    await import("@/lib/comfy/ltx-package-selection");
  const { ltxCandidateRecipe } = await import("@/lib/projects/run-evidence");
  const { acceptedLtxPackage } = await import("@/lib/receipts/ltx-accepted-packages");
  const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

  // A RETIRED package is deliberately unable to admit a new Run — it stays in
  // LTX_PACKAGE_IDS so historical pins and receipts still decode, and the
  // guarded receipt is SUPPOSED to refuse it. Asserting sovereign across the
  // whole list would have demanded the retirement be undone to go green, which
  // is the "add a registry entry to make checks pass" move this repo forbids.
  const live = LTX_PACKAGE_IDS.filter((id) => ltxPackageRetirementReason(id) === null);
  assert.ok(live.length >= 8, "the live package set should not have collapsed");

  for (const packageId of live) {
    const accepted = acceptedLtxPackage(packageId);
    assert.ok(accepted, `${packageId}: no accepted-package entry; the guarded receipt will refuse it`);
    assert.equal(accepted.packageId, packageId);
    assert.match(accepted.rawSourceSha256, /^[a-f0-9]{64}$/, packageId);
    // A shared epoch would silently average two lanes' evidence together.
    assert.ok(accepted.evidenceEpoch.length > 0, packageId);

    const entry = WORKFLOW_CATALOG_MANIFEST.find((a) => a.id === packageId);
    assert.ok(entry, `${packageId}: not in the workflow catalog manifest`);
    assert.equal(entry.operationalStatus, "sovereign",
      `${packageId}: the guarded receipt refuses anything but sovereign`);
    assert.equal(entry.artifactRole, "execution", packageId);
    assert.equal(entry.format, "api", packageId);
    // The three registries must agree on the BYTES, or a receipt describes a
    // graph that is not the one that ran.
    assert.equal(accepted.rawSourceSha256, entry.expectedRawSha256,
      `${packageId}: accepted-package SHA disagrees with the catalog`);
  }

  const epochs = live.map((id) => acceptedLtxPackage(id).evidenceEpoch);
  assert.equal(new Set(epochs).size, epochs.length,
    "two lanes share an evidence epoch, which merges their measurements");

  // The Recipe registry covers RETIRED lanes too: an old Run still has to be
  // re-readable, which needs its Recipe identity to resolve.
  for (const packageId of LTX_PACKAGE_IDS) {
    const recipe = ltxCandidateRecipe(packageId);
    assert.ok(recipe, packageId);
    assert.equal(typeof recipe.identity.id, "string", packageId);
    assert.ok(recipe.identity.id.length > 0, packageId);
    // The Recipe pins the package's exact bytes. A revision id naming a
    // DIFFERENT package is the failure that would make a receipt describe the
    // wrong graph, so check the id it carries is this package's own.
    assert.ok(
      recipe.identity.workflowPackageRevisionId.startsWith(`${packageId}@sha256:`),
      `${packageId}: Recipe pins ${recipe.identity.workflowPackageRevisionId}`,
    );
    assert.equal(recipe.qualification.kind, "candidate", packageId);
  }
});
