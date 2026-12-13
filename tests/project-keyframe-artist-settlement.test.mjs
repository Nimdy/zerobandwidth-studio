import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { createProjectKeyframeArtistSourceSnapshot, createProjectKeyframeArtistWorkflowPackagePayload } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { adoptProjectKeyframeArtistOutput } from "@/lib/projects/project-keyframe-artist-output-settlement-server";
import { PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER } from "@/lib/projects/workflow-package-resource-adapter";

const runId = "41111111-1111-4111-8111-111111111112";
const output = { filename: "accepted.png", subfolder: "", type: "output" };
function payload() {
  const content = { version: 1, exactInstruction: "Exact still.", inputs: [], treatment: { mode: "custom", text: "Ink." }, compositionText: "", subjectText: "" };
  const shot = { ...mkShot({ id: "artist-shot", index: 1 }), stillDirection: { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-08T00:00:00.000Z" } };
  const project = mkProject([shot]);
  return createProjectKeyframeArtistWorkflowPackagePayload({ runId, source: createProjectKeyframeArtistSourceSnapshot(project, shot) });
}
function checkpoint() {
  return { outputs: [{ direction: "output", role: "generated-image", ordinal: 0, mediaKind: "image", state: "present",
    identity: { sha256: "a".repeat(64), byteLength: 42, locator: output } }] };
}
test("artist output checks exact receipt and bytes before the existing source CAS without an output-approval gate", async () => {
  const p = payload();
  const calls = [];
  const result = await adoptProjectKeyframeArtistOutput({ payload: p, runId, output }, {
    readCheckpoint: () => { calls.push("receipt"); return checkpoint(); },
    identifyArtifact: async () => { calls.push("bytes"); return { sha256: "a".repeat(64), byteLength: 42 }; },
    adoptShot: async (...args) => { calls.push("adopt"); assert.equal(args[5], "artist-intent"); assert.equal(args[3], p.resource.sourceSha256); return { outcome: "adopted" }; },
  });
  assert.deepEqual(result, { outcome: "adopted" });
  assert.deepEqual(calls, ["receipt", "bytes", "adopt"]);
});
for (const [name, change] of [
  ["locator", c => { c.outputs[0].identity.locator = { ...output, filename: "stranger.png" }; }],
  ["role", c => { c.outputs[0].role = "wrong"; }],
  ["ordinal", c => { c.outputs[0].ordinal = 1; }],
  ["cardinality", c => { c.outputs.push(structuredClone(c.outputs[0])); }],
  ["missing output", c => { c.outputs = []; }],
  ["state", c => { c.outputs[0].state = "missing"; }],
  ["byte hash", c => { c.outputs[0].identity.sha256 = "b".repeat(64); }],
  ["byte length", c => { c.outputs[0].identity.byteLength++; }],
]) test(`artist output refuses ${name} drift before adoption`, async () => {
  let adopted = false;
  const c = checkpoint(); change(c);
  await assert.rejects(adoptProjectKeyframeArtistOutput({ payload: payload(), runId, output }, {
    readCheckpoint: () => c, identifyArtifact: async () => ({ sha256: "a".repeat(64), byteLength: 42 }),
    adoptShot: async () => { adopted = true; return { outcome: "adopted" }; },
  }));
  assert.equal(adopted, false);
});
test("artist output respects live fencing after asynchronous byte verification and propagates idempotent adoption", async () => {
  let live = true;
  let adopted = false;
  await assert.rejects(adoptProjectKeyframeArtistOutput({ payload: payload(), runId, output, assertLive() { if (!live) throw Error("lost fence"); } }, {
    readCheckpoint: checkpoint, identifyArtifact: async () => { live = false; return { sha256: "a".repeat(64), byteLength: 42 }; },
    adoptShot: async () => { adopted = true; return { outcome: "adopted" }; },
  }), /lost fence/);
  assert.equal(adopted, false);
  const result = await adoptProjectKeyframeArtistOutput({ payload: payload(), runId, output }, {
    readCheckpoint: checkpoint, identifyArtifact: async () => ({ sha256: "a".repeat(64), byteLength: 42 }),
    adoptShot: async () => ({ outcome: "already-adopted" }),
  });
  assert.equal(result.outcome, "already-adopted");
});
test("the actual project-keyframe adapter requires receipt authority for artist stills", async () => {
  const p = payload();
  await assert.rejects(PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER.adopt({ payload: p, output,
    run: { id: runId, projectId: p.resource.sourceSnapshot.projectId, shotId: p.resource.id, stage: "keyframe", resourceType: "project-keyframe", resourceId: p.resource.id },
  }), /receipt|initial|not found|missing/i);
});
