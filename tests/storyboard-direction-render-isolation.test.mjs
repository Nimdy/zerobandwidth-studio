import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ltxReferenceSnapshotV3, mkProject, mkShot, ref } from "./helpers.mjs";
import { buildLtxReference } from "@/lib/comfy/ltx-reference-lane";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { projectLtxShotConfiguration } from "@/lib/projects/ltx-shot-configuration";
import { readLtxShotWorkflowPackage } from "@/lib/projects/ltx-shot-package-server";
import { createLtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { composeShotPrompt } from "@/lib/projects/prompt";
import { parseStoryboard } from "@/lib/projects/storyboard";

const workflowPackage = await readLtxShotWorkflowPackage();
const rawTemplate = readFileSync(new URL("../templates/ltx25-i2v.json", import.meta.url), "utf8");
const template = JSON.parse(rawTemplate);
const sourceIdentity = { sha256: "a".repeat(64), byteLength: 12_345 };
const frozenKeyframe = { ...ref("ltx_reference_direction.png"), type: "input" };

function configurationFor(project, shot) {
  return projectLtxShotConfiguration(workflowPackage, {
    projectSlug: project.slug,
    shotLabel: shot.label,
    prompt: shot.prompt,
    seed: shot.seed,
    keyframe: shot.keyframe,
  });
}

test("planning direction is absent from prompts, LTX bindings, snapshots, and submitted graphs", () => {
  const project = mkProject([], { slug: "direction-isolation" });
  const shot = {
    ...mkShot({ prompt: "She crosses a wet pier in one continuous shot." }),
    seed: 4242,
    keyframe: ref("pier.png", "keyframes"),
    method: "motion",
  };
  const direction = parseStoryboard(`
## 0:00–0:05 — Crossing
She crosses a wet pier in one continuous shot.
Camera: crane pull-back with a slow lift
Mood: lonely release
`).shots[0].direction;
  const directed = { ...shot, direction };

  assert.equal(composeShotPrompt(project, directed), composeShotPrompt(project, shot));
  assert.deepEqual(configurationFor(project, directed), configurationFor(project, shot));

  const runEvidence = ltxReferenceSnapshotV3({
    runId: "11111111-1111-4111-8111-111111111111",
    projectId: project.id,
    shotId: shot.id,
    prompt: shot.prompt,
    seed: shot.seed,
    sourceKeyframe: shot.keyframe,
    frozenKeyframe,
    sourceKeyframeIdentity: sourceIdentity,
    outputPrefix: ltxReferenceOutputPrefix(project, shot),
  }).intent.runEvidence;

  const plainSnapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    sourceIdentity,
    frozenKeyframe,
    runEvidence,
  );
  const directedSnapshot = createLtxReferenceJobSnapshot(
    project,
    directed,
    sourceIdentity,
    frozenKeyframe,
    runEvidence,
  );
  assert.deepEqual(directedSnapshot, plainSnapshot);

  const params = {
    prompt: directedSnapshot.rawPrompt,
    referenceImageName: "keyframes/pier.png",
    seed: directedSnapshot.seed,
    outputPrefix: directedSnapshot.outputPrefix,
  };
  const plainGraph = buildLtxReference(template, sha256Hex(rawTemplate), params);
  const directedGraph = buildLtxReference(template, sha256Hex(rawTemplate), params);
  assert.deepEqual(directedGraph, plainGraph);
});
