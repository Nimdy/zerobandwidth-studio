import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { mkProject } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-scene-studio-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
const {
  adoptSceneBuilderStyleProof,
  commitSceneBuilderShotPlan,
  commitSceneBuilderStudioSession,
  getProject,
  prepareSceneBuilderShotPromptForKeyframe,
  selectSceneBuilderStudioStyleAnchor,
  selectSceneBuilderStudioStyle,
  startSceneBuilderShotPlanning,
  updateShot,
  updateSceneBuilderShotPlanning,
} = await import("@/lib/projects/store");
const ADOPT = await import("@/lib/projects/scene-builder-adopt-server");
const BOARD_TYPES = await import("@/lib/projects/storyboard-board-types");
const { projectSceneBuilderStyleProofSource } = await import("@/lib/projects/scene-builder-style-proof-source-server");
const { sceneBuilderStudioSha256 } = await import("@/lib/projects/scene-builder-studio");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const SHA = {
  source: "a".repeat(64),
  art: "b".repeat(64),
  concepts: "c".repeat(64),
  concept: "d".repeat(64),
  proof: "e".repeat(64),
};

function signedConcept(concept) {
  return { ...concept, sha256: sceneBuilderStudioSha256(concept) };
}

function session() {
  const value = {
    version: 1,
    id: "session-1",
    scope: { kind: "project" },
    sources: [{
      role: "planning-board",
      artifactId: "f".repeat(64),
      sha256: "f".repeat(64),
      byteLength: 10,
      mediaType: "image/png",
      originalName: "board.png",
      width: 100,
      height: 100,
      declaredRole: "project-storyboard",
      suggestedRole: "project-storyboard",
      summary: "Timed board",
      confidence: 1,
    }],
    sourceSetSha256: SHA.source,
    analyzer: { kind: "local-cpu-vlm", model: "test" },
    concept: "Signals awaken.",
    artDirection: {
      renderingMedium: "cinematic surrealism",
      palette: ["indigo", "cyan"],
      lighting: "signal bloom",
      composition: "deep symmetry",
      scale: "monumental",
      materials: ["particles"],
      characterLanguage: "silhouettes",
      environmentLanguage: "signal halls",
      motionLanguage: "pulses",
      motifs: ["core"],
      temporalEvolution: "cold to warm",
      exclusions: ["labels"],
      evidence: [{ sourceArtifactId: "f".repeat(64), region: "center", observation: "A cyan core glows.", confidence: 1 }],
    },
    artDirectionSha256: SHA.art,
    styleConcepts: [
      { id: "faithful", title: "Faithful", description: "Baseline", palette: ["indigo"], lighting: "bloom", composition: "symmetry", materials: ["particles"], motifs: ["core"], characterTreatment: "silhouette", environmentTreatment: "hall", variationFromFaithful: "None", styleContract: "Indigo cinematic signal hall with cyan volumetric bloom", sha256: SHA.concept },
      signedConcept({ id: "variant", title: "Variant", description: "Variant", palette: ["violet"], lighting: "glow", composition: "layers", materials: ["glass"], motifs: ["portal"], characterTreatment: "figure", environmentTreatment: "space", variationFromFaithful: "More layers", styleContract: "Violet layered signal space" }),
      { id: "minimal", title: "Minimal", description: "Minimal", palette: ["black"], lighting: "point", composition: "sparse", materials: ["mist"], motifs: ["pulse"], characterTreatment: "none", environmentTreatment: "void", variationFromFaithful: "Less detail", styleContract: "Sparse black signal void", sha256: "2".repeat(64) },
    ],
    conceptSetSha256: SHA.concepts,
    scenes: [{ id: "scene-1", sceneNumber: 1, start: 0, end: 4.8, title: "Awakening", description: "A signal wakes.", camera: "push", mood: "quiet", color: "cyan", confidence: 1 }],
    warnings: [],
    createdAt: "2026-07-19T00:00:00.000Z",
    updatedAt: "2026-07-19T00:00:00.000Z",
  };
  value.artDirectionSha256 = sceneBuilderStudioSha256(value.artDirection);
  return value;
}

test("visual proof adoption atomically selects its exact concept before semantic planning", async () => {
  const project = mkProject([], { id: "project-1", slug: "studio", kind: "visual" });
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify({ projects: [project] }), "utf8");
  await commitSceneBuilderStudioSession("project-1", session());
  await assert.rejects(
    () => projectSceneBuilderStyleProofSource("project-1", "session-1", "variant"),
    /Select one uploaded Reference Pack source as the reviewed Style Proof anchor/,
  );
  let anchored = await selectSceneBuilderStudioStyleAnchor({
    projectId: "project-1",
    sessionId: "session-1",
    sourceArtifactId: "f".repeat(64),
    expectedSourceSetSha256: SHA.source,
    expectedConceptSetSha256: SHA.concepts,
  });
  assert.equal(anchored.sceneBuilderStudio.sessions[0].styleAnchor.sourceSha256, "f".repeat(64));
  const unselectedVariant = await projectSceneBuilderStyleProofSource("project-1", "session-1", "variant");
  assert.equal(unselectedVariant.concept.id, "variant", "proof comparison is available before style selection");
  let updated = await adoptSceneBuilderStyleProof({
    projectId: "project-1",
    sessionId: "session-1",
    expectedSourceSetSha256: SHA.source,
    expectedConceptSetSha256: SHA.concepts,
    expectedConceptSha256: SHA.concept,
    proof: {
      runId: "proof-run",
      ref: { filename: "proof.png", subfolder: "scene-builder", type: "output" },
      artifactSha256: SHA.proof,
      byteLength: 100,
      outputReceiptEventId: "output-event",
      humanVerdictEventId: "verdict-event",
      adoptedAt: "2026-07-19T00:01:00.000Z",
    },
  });
  assert.equal(updated.shots.length, 0);
  assert.equal(updated.sceneBuilderStudio.sessions[0].selectedStyle.conceptSha256, SHA.concept);
  const plan = {
    version: 1,
    id: "shot-plan-1",
    sourceSetSha256: SHA.source,
    styleConceptSha256: SHA.concept,
    styleProofRunId: "proof-run",
    styleProofArtifactSha256: SHA.proof,
    planner: { kind: "local-cpu-vlm", model: "test", timingPolicy: "semantic-ltx-5.04-v1" },
    items: [{
      id: "scene-1-shot-1",
      sceneId: "scene-1",
      sceneNumber: 1,
      order: 1,
      start: 0,
      end: 4.8,
      label: "Signal awakens",
      purpose: "establish",
      transitionIntent: "scene-start",
      continuityIn: "The Scene begins with a quiet indigo hall.",
      openingState: "A cyan signal is already centered in the quiet indigo hall.",
      visual: "A cyan signal rests at the center of an indigo hall.",
      action: "A cyan signal expands through the hall.",
      motionBeats: ["The cyan signal expands in one smooth pulse.", "Its reflection travels across the floor."],
      framing: "wide frame",
      camera: "The camera slowly pushes toward the signal.",
      mood: "quiet",
      endState: "the expanded signal fills the center of the hall",
      continuityOut: "The next Shot inherits the expanded centered signal filling the hall.",
      audio: "silence",
      atmosphere: "Faint particles brighten as the pulse passes.",
      energy: "low",
      featuresCharacter: false,
      prompt: "Wide frame. A cyan signal rests at the center of an indigo hall. Indigo cinematic signal hall with cyan volumetric bloom.",
      keyframePrompt: "Wide frame. A cyan signal rests at the center of an indigo hall. Indigo cinematic signal hall with cyan volumetric bloom.",
      motionPrompt: "The cyan signal expands in one smooth pulse. Its reflection travels across the floor. The camera slowly pushes toward the signal. The shot resolves with the expanded signal filling the center of the hall. The shot remains silent.",
    }],
    warnings: [],
    createdAt: "2026-07-19T00:02:00.000Z",
  };
  const planningStartedAt = new Date().toISOString();
  const planningInput = {
    projectId: "project-1",
    sessionId: "session-1",
    expectedSourceSetSha256: SHA.source,
    expectedStyleConceptSha256: SHA.concept,
    expectedStyleProofRunId: "proof-run",
    expectedStyleProofArtifactSha256: SHA.proof,
    progress: {
      version: 1,
      id: "planning-run-1",
      status: "planning",
      phase: "planning-scene",
      totalScenes: 1,
      completedScenes: 0,
      plannedShots: 0,
      currentSceneNumber: 1,
      currentSceneTitle: "Awakening",
      startedAt: planningStartedAt,
      updatedAt: planningStartedAt,
    },
  };
  await startSceneBuilderShotPlanning(planningInput);
  await assert.rejects(
    () => startSceneBuilderShotPlanning({
      ...planningInput,
      progress: { ...planningInput.progress, id: "planning-run-2" },
    }),
    /already active/i,
  );
  let planning = (await getProject("project-1")).sceneBuilderStudio.sessions[0].shotPlanning;
  assert.equal(planning.status, "planning");
  assert.equal(planning.currentSceneNumber, 1);
  await updateSceneBuilderShotPlanning({
    projectId: "project-1",
    sessionId: "session-1",
    runId: "planning-run-1",
    patch: { completedScenes: 1, plannedShots: 1, phase: "assembling-plan", updatedAt: "2026-07-19T00:01:59.000Z" },
  });
  await commitSceneBuilderShotPlan({ projectId: "project-1", sessionId: "session-1", plan, planningRunId: "planning-run-1" });
  planning = (await getProject("project-1")).sceneBuilderStudio.sessions[0].shotPlanning;
  assert.equal(planning.status, "completed");
  assert.equal(planning.completedPlanId, plan.id);
  assert.equal(planning.plannedShots, 1);
  /*
   * ADOPT WRITES PANELS, NOT SHOTS (#61). The plan lands on the storyboard
   * board with its camera and framing matched from the planner's words, the
   * plan is marked applied, and the project's shot list is untouched -- Build
   * is the one writer of shots, and it has not run.
   */
  const adopted = await ADOPT.adoptSceneBuilderShotPlanAsPanels({
    projectId: "project-1",
    sessionId: "session-1",
    shotPlanId: plan.id,
    replaceProject: true,
  });
  assert.equal(adopted.outcome, "adopted", JSON.stringify(adopted));
  assert.equal(adopted.panelCount, 1);
  updated = await getProject("project-1");
  assert.equal(updated.shots.length, 0, "no Shot is written by adopt");
  const [panel] = updated.storyboardBoard.panels;
  assert.equal(panel.beat, plan.items[0].label);
  assert.equal(panel.sketchPrompt, plan.items[0].keyframePrompt);
  assert.equal(panel.sceneNumber, 1);
  assert.equal(panel.holdSeconds, BOARD_TYPES.clampStoryboardHold(4.8), "the plan's timing becomes the hold, on the board's own grid");
  assert.equal(panel.camera, "push-in", "\"slowly pushes toward the signal\" is the board's push-in");
  assert.equal(panel.shotSize, "wide", "\"wide frame\" is the board's wide");
  assert.ok(updated.sceneBuilderStudio.sessions[0].shotPlan.appliedAt, "the plan is marked applied");
  assert.match(adopted.notes[0], /1 panel adopted onto the board/);
  assert.match(adopted.notes[1], /motion beats were not carried/);

  /* A second adoption onto a board that already has panels is refused unless it replaces them. */
  const refused = await ADOPT.adoptSceneBuilderShotPlanAsPanels({
    projectId: "project-1", sessionId: "session-1", shotPlanId: plan.id, replaceProject: false,
  });
  assert.deepEqual(refused, { outcome: "board-not-empty", panelCount: 1 });
  const replaced = await ADOPT.adoptSceneBuilderShotPlanAsPanels({
    projectId: "project-1", sessionId: "session-1", shotPlanId: plan.id, replaceProject: true,
  });
  assert.equal(replaced.outcome, "adopted");
  assert.equal((await getProject("project-1")).storyboardBoard.panels.length, 1, "replace does not accumulate");
});

test("changing the selected style invalidates proof and semantic Shot plan", async () => {
  const updated = await selectSceneBuilderStudioStyle({
    projectId: "project-1",
    sessionId: "session-1",
    conceptId: "variant",
    expectedSourceSetSha256: SHA.source,
    expectedConceptSetSha256: SHA.concepts,
  });
  const current = updated.sceneBuilderStudio.sessions[0];
  assert.equal(current.selectedStyle.conceptId, "variant");
  assert.equal(current.adoptedStyleProof, undefined);
  assert.equal(current.shotPlanning, undefined);
  assert.equal(current.shotPlan, undefined);
  assert.equal((await getProject("project-1")).storyboardBoard.panels.length, 1, "existing adopted panels are preserved until another explicit adoption");
});

test("failed semantic planning cannot be overwritten by a late model response", async () => {
  const project = mkProject([], { id: "project-failed-planning", slug: "studio-failed", kind: "visual" });
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify({ projects: [project] }), "utf8");
  await commitSceneBuilderStudioSession("project-failed-planning", session());
  await adoptSceneBuilderStyleProof({
    projectId: "project-failed-planning",
    sessionId: "session-1",
    expectedSourceSetSha256: SHA.source,
    expectedConceptSetSha256: SHA.concepts,
    expectedConceptSha256: SHA.concept,
    proof: {
      runId: "proof-run",
      ref: { filename: "proof.png", subfolder: "scene-builder", type: "output" },
      artifactSha256: SHA.proof,
      byteLength: 100,
      outputReceiptEventId: "output-event",
      humanVerdictEventId: "verdict-event",
      adoptedAt: "2026-07-19T00:01:00.000Z",
    },
  });
  const startedAt = "2026-07-19T00:02:00.000Z";
  await startSceneBuilderShotPlanning({
    projectId: "project-failed-planning",
    sessionId: "session-1",
    expectedSourceSetSha256: SHA.source,
    expectedStyleConceptSha256: SHA.concept,
    expectedStyleProofRunId: "proof-run",
    expectedStyleProofArtifactSha256: SHA.proof,
    progress: {
      version: 1,
      id: "late-run",
      status: "planning",
      phase: "planning-scene",
      totalScenes: 1,
      completedScenes: 0,
      plannedShots: 0,
      currentSceneNumber: 1,
      currentSceneTitle: "Awakening",
      startedAt,
      updatedAt: startedAt,
    },
  });
  await updateSceneBuilderShotPlanning({
    projectId: "project-failed-planning",
    sessionId: "session-1",
    runId: "late-run",
    patch: {
      status: "failed",
      phase: "failed",
      error: "Shot planning for Scene 1 did not checkpoint within ten minutes.",
      completedAt: "2026-07-19T00:12:00.000Z",
      updatedAt: "2026-07-19T00:12:00.000Z",
    },
  });
  await assert.rejects(
    () => updateSceneBuilderShotPlanning({
      projectId: "project-failed-planning",
      sessionId: "session-1",
      runId: "late-run",
      patch: { completedScenes: 1, plannedShots: 3, phase: "assembling-plan", updatedAt: "2026-07-19T00:13:00.000Z" },
    }),
    /already finished/i,
  );
  const plan = {
    version: 1,
    id: "late-plan",
    sourceSetSha256: SHA.source,
    styleConceptSha256: SHA.concept,
    styleProofRunId: "proof-run",
    styleProofArtifactSha256: SHA.proof,
    planner: { kind: "local-cpu-vlm", model: "test", timingPolicy: "semantic-ltx-5.04-v1" },
    items: [],
    warnings: [],
    createdAt: "2026-07-19T00:13:00.000Z",
  };
  await assert.rejects(
    () => commitSceneBuilderShotPlan({
      projectId: "project-failed-planning",
      sessionId: "session-1",
      plan,
      planningRunId: "late-run",
    }),
    /already finished/i,
  );
  const current = (await getProject("project-failed-planning")).sceneBuilderStudio.sessions[0];
  assert.equal(current.shotPlanning.status, "failed");
  assert.equal(current.shotPlan, undefined);
});
