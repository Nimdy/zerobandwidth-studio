import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  assertSceneBuilderStyleProofPayload,
  assertSceneBuilderStyleProofRunIdentity,
  createSceneBuilderStyleProofPayload,
  sceneBuilderStyleProofPrompt,
  sceneBuilderStyleProofResourceId,
  sceneBuilderStyleProofRunInputPlan,
  sceneBuilderStyleProofSourceSha256,
  sceneBuilderStyleProofSourceSnapshot,
} from "@/lib/projects/scene-builder-style-proof-contract";
import { sceneBuilderStudioSha256 } from "@/lib/projects/scene-builder-studio";

function source() {
  const artDirection = {
    renderingMedium: "fine luminous filament illustration",
    palette: ["indigo", "cyan", "magenta"],
    lighting: "restrained signal bloom",
    composition: "deep negative space",
    scale: "intimate figures in a vast void",
    materials: ["particles", "translucent signal threads"],
    characterLanguage: "hollow non-human signal entities",
    environmentLanguage: "dark circuit-cosmic architecture dissolving into void",
    motionLanguage: "flowing filaments",
    motifs: ["small chest cores", "signal threads"],
    temporalEvolution: "cyan and violet signals converge",
    exclusions: ["solid bodies", "giant white orb", "glossy floor"],
    evidence: [{ sourceArtifactId: "d".repeat(64), region: "art panels", observation: "Fine cyan and violet filaments define translucent figures.", confidence: 1 }],
  };
  const unsigned = {
    id: "faithful",
    title: "Original Signal",
    description: "Faithful baseline",
    palette: ["indigo", "cyan", "magenta"],
    lighting: "volumetric signal bloom",
    composition: "monumental symmetry",
    materials: ["particles", "reflective liquid"],
    motifs: ["signal core"],
    characterTreatment: "anonymous silhouettes",
    environmentTreatment: "vast signal halls",
    variationFromFaithful: "None",
    styleContract: "Cinematic digital surrealism, monumental indigo space, cyan and violet signal light, reflective particles, deep layered perspective",
  };
  return sceneBuilderStyleProofSourceSnapshot({
    version: 2,
    projectId: "project-1",
    sessionId: "session-1",
    sourceSetSha256: "a".repeat(64),
    artDirectionSha256: sceneBuilderStudioSha256(artDirection),
    conceptSetSha256: "c".repeat(64),
    anchor: {
      artifactId: "d".repeat(64),
      sha256: "d".repeat(64),
      byteLength: 1234,
      mediaType: "image/png",
      originalName: "neon-steelwave-reference.png",
      width: 1536,
      height: 864,
      declaredRole: "visual-style-reference",
    },
    artDirection,
    concept: { ...unsigned, sha256: sceneBuilderStudioSha256(unsigned) },
    width: 1024,
    height: 576,
  });
}

test("Style Proof payload binds one comparison set, reviewed anchor, shared seed, raster, output, and exact Qwen model bytes", async () => {
  const runId = randomUUID();
  const proofSetId = randomUUID();
  const snapshot = source();
  const payload = createSceneBuilderStyleProofPayload({ source: snapshot, runId, proofSetId, seed: 424242 });
  const parsed = assertSceneBuilderStyleProofPayload(payload);
  assert.equal(parsed.resource.sourceSha256, sceneBuilderStyleProofSourceSha256(snapshot));
  assert.equal(parsed.resource.id, sceneBuilderStyleProofResourceId("project-1", "session-1", snapshot.concept.sha256));
  assert.equal(parsed.intent.proofSetId, proofSetId);
  assert.equal(parsed.intent.seed, 424242);
  assert.equal(parsed.intent.anchorSha256, snapshot.anchor.sha256);
  const compilation = await compileWorkflowPackage({
    artifactId: parsed.package.artifactId,
    expectedRevisionId: parsed.package.expectedRevisionId,
    bindings: parsed.bindings,
  });
  assert.deepEqual(
    compilation.declaredArtifacts.filter(
      (artifact) => artifact.id === parsed.output.role && artifact.direction === "output",
    ),
    [{
      id: "generated-image",
      direction: "output",
      mediaKind: parsed.output.mediaKind,
      cardinality: parsed.output.cardinality,
      description: "One generated project keyframe emitted by the workflow.",
    }],
  );
  const bindings = new Map(parsed.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual([...bindings.keys()].sort(), ["height", "outputPrefix", "prompt", "referenceImage", "seed", "width"]);
  assert.equal(bindings.get("referenceImage"), sceneBuilderStyleProofRunInputPlan(snapshot, runId).selector);
  assert.equal(bindings.get("prompt"), sceneBuilderStyleProofPrompt(snapshot));
  assert.match(bindings.get("prompt"), /Image 1 as the sole visual authority/);
  assert.match(bindings.get("prompt"), /no document chrome or written text/i);
  assertSceneBuilderStyleProofRunIdentity(parsed, {
    id: runId,
    projectId: "project-1",
    shotId: null,
    stage: null,
    resourceType: "project-style-proof",
    resourceId: `project-1:session-1:${snapshot.concept.sha256}`,
  });
});

test("Style Proof payload rejects a hidden prompt mutation", () => {
  const payload = createSceneBuilderStyleProofPayload({ source: source(), runId: randomUUID(), proofSetId: randomUUID(), seed: 7 });
  const changed = structuredClone(payload);
  changed.bindings.find((binding) => binding.slotId === "prompt").value += ". hidden rewrite";
  assert.throws(() => assertSceneBuilderStyleProofPayload(changed), /prompt or dimensions drifted/i);
});

test("Style Proof payload rejects a substituted visual anchor selector", () => {
  const payload = createSceneBuilderStyleProofPayload({ source: source(), runId: randomUUID(), proofSetId: randomUUID(), seed: 7 });
  const changed = structuredClone(payload);
  changed.bindings.find((binding) => binding.slotId === "referenceImage").value = "other.png";
  assert.throws(() => assertSceneBuilderStyleProofPayload(changed), /exact reviewed anchor bytes/i);
});

test("Style Proof comparison rejects an unbound or malformed set identity", () => {
  const payload = createSceneBuilderStyleProofPayload({ source: source(), runId: randomUUID(), proofSetId: randomUUID(), seed: 7 });
  const changed = structuredClone(payload);
  changed.intent.proofSetId = "not-a-comparison-set";
  assert.throws(() => assertSceneBuilderStyleProofPayload(changed), /intent is inconsistent/i);
});
