import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { getProjectReadOnly, claimProjectKeyframeRenderForSource, adoptProjectKeyframeRenderForSource, failProjectKeyframeRender } from "@/lib/projects/store";
import { createProjectKeyframeArtistSourceSnapshot, projectKeyframeArtistSourceSha256 } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import { issueLtxI2vPromptCandidate, acceptPromptCandidate } from "@/lib/projects/prompt-candidate-server";
import { promptCandidateAcceptanceInput } from "@/lib/projects/prompt-authorship";

const timestamp = "2026-09-08T00:00:00.000Z";
const drawing = { ref: ref("drawing.png", "art"), runId: "drawing-run", sourceSha256: "b".repeat(64), width: 1024, height: 576, settledAt: timestamp };
const oldStill = ref("old-still.png");
const oldClip = ref("old-clip.mp4");
function fixture(kind = "drawing") {
  const shot = { ...mkShot({ id: "artist-shot", index: 1, keyframe: oldStill, clip: oldClip, status: "completed", stage: "done" }),
    keyframeRunId: "prior-still", clipRunId: "prior-clip", output: oldClip, takes: [{ clip: oldClip, clipRunId: "prior-clip", createdAt: timestamp }],
    storyboardPanelId: "p1", keyframeSketch: { panelId: "old-panel", ref: ref("old-drawing.png"), runId: "old-drawing", sourceSha256: "a".repeat(64) } };
  const sourceArtifact = { ref: ref("identity.png", "cast"), artifactId: `sha256:${"c".repeat(64)}`, artifactSha256: "c".repeat(64), byteLength: 17,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: timestamp };
  const inputs = kind === "drawing" ? [{ role: "composition", origin: { kind: "drawing", panelId: "p1", runId: drawing.runId },
    ref: drawing.ref, sha256: "d".repeat(64), byteLength: 23 }]
    : [{ role: "identity", origin: { kind: "character", characterId: "c1", view: "source" }, ref: sourceArtifact.ref, sha256: sourceArtifact.artifactSha256, byteLength: sourceArtifact.byteLength }];
  const content = { version: 1, exactInstruction: "The exact reviewed instruction.", inputs, treatment: { mode: "reference", referenceInputIndex: 0, text: "" }, compositionText: "", subjectText: "" };
  shot.stillDirection = { ...content, revision: stableJsonSha256(content), acceptedAt: timestamp };
  shot.castMemberIds = kind === "drawing" ? [] : ["c1"];
  return { ...mkProject([shot], { id: `artist-store-${randomUUID()}` }), castPolicy: kind === "drawing" ? "none" : "single",
    castDescriptors: kind === "drawing" ? {} : { c1: { name: "Artist's subject", description: "", image: sourceArtifact.ref, sourceArtifact, turnarounds: [] } },
    storyboardBoard: { version: 1, id: "board", title: "Board", panels: [{ id: "p1", order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "Drawing", seed: 1,
      camera: "static", subjectArrows: [], art: drawing, artRunId: null, lastRunId: null, renderError: null, createdAt: timestamp, updatedAt: timestamp }], createdAt: timestamp, updatedAt: timestamp } };
}
async function save(project) {
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
}
async function current(id) { const project = await getProjectReadOnly(id); assert.ok(project); return project; }
function hash(project) { return projectKeyframeArtistSourceSha256(createProjectKeyframeArtistSourceSnapshot(project, project.shots[0])); }

test("real artist store claim keeps prior media and adoption records the exact selected drawing lineage", async () => {
  const project = fixture(); await save(project);
  const before = await current(project.id); const sourceHash = hash(before); const runId = randomUUID();
  const claimed = await claimProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, "artist-intent");
  assert.equal(claimed.outcome, "claimed");
  assert.deepEqual(claimed.shot.keyframe, oldStill);
  assert.deepEqual(claimed.shot.clip, oldClip);
  assert.equal(claimed.shot.takes.length, 1);
  const output = ref("new-artist-still.png");
  const adopted = await adoptProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, output, "artist-intent");
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.shot.keyframeSketch, { panelId: "p1", ref: drawing.ref, runId: drawing.runId, sourceSha256: drawing.sourceSha256 });
  assert.equal(adopted.shot.clip, null);
  /* The cleared clip is already a past take in this record, so it is kept once, never doubled (owner, 2026-12-01). */
  assert.deepEqual(adopted.shot.takes.map(take => [take.clip.filename, take.clipRunId]), [["old-clip.mp4", "prior-clip"]]);
  assert.equal(adopted.shot.keyframeFromSketchInstructionSha256, null, "old composer staleness does not own an artist direction");
  const later = await current(project.id); later.shots[0].clip = oldClip; later.shots[0].clipRunId = "later-clip"; await save(later);
  const replay = await adoptProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, output, "artist-intent");
  assert.equal(replay.outcome, "already-adopted"); assert.deepEqual(replay.shot.clip, oldClip);
});
test("a direct character artist still clears an older drawing lineage only on successful adoption", async () => {
  const project = fixture("character"); await save(project); const before = await current(project.id); const sourceHash = hash(before); const runId = randomUUID();
  const claimed = await claimProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, "artist-intent");
  assert.equal(claimed.outcome, "claimed"); assert.equal(claimed.shot.keyframeSketch.panelId, "old-panel");
  const adopted = await adoptProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, ref("direct.png"), "artist-intent");
  assert.equal(adopted.outcome, "adopted"); assert.equal(adopted.shot.keyframeSketch, null);
});
test("real artist adoption rejects a changed accepted source and failed replacement preserves prior media", async () => {
  const project = fixture(); await save(project); const before = await current(project.id); const sourceHash = hash(before); const runId = randomUUID();
  assert.equal((await claimProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, "artist-intent")).outcome, "claimed");
  const edited = await current(project.id); edited.shots[0].seed++; await save(edited);
  const refused = await adoptProjectKeyframeRenderForSource(project.id, before.shots[0].id, runId, sourceHash, ref("refused.png"), "artist-intent");
  assert.equal(refused.outcome, "diverged"); assert.deepEqual(refused.shot.keyframe, oldStill); assert.deepEqual(refused.shot.clip, oldClip);
  const failed = await failProjectKeyframeRender(project.id, before.shots[0].id, runId, "Controlled fixture failure");
  assert.deepEqual(failed.shot.keyframe, oldStill); assert.deepEqual(failed.shot.clip, oldClip); assert.equal(failed.shot.takes.length, 1);
});

test("accepting a full LTX guide candidate changes motion without overwriting the accepted artist still or its visible exact prompt", async () => {
  const project = fixture("character");
  project.shots[0].prompt = project.shots[0].stillDirection.exactInstruction;
  project.shots[0].motionPrompt = "Existing motion.";
  project.shots[0].createdAt = timestamp;
  project.shots[0].updatedAt = timestamp;
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, oldStill.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, oldStill.subfolder, oldStill.filename), "isolated keyframe bytes");
  await save(project);
  const before = await current(project.id);
  const candidate = await issueLtxI2vPromptCandidate(project.id, before.shots[0].id, { fields: {
    initialFraming: { mode: "text", text: "Start with an entirely different framing description." },
    action: { mode: "text", text: "The subject reaches the doorway and stops." },
    interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" },
    camera: { mode: "static" }, audio: { mode: "silence" }, atmosphere: { mode: "source-owned" },
  } });
  assert.equal(candidate.outcome, "issued", JSON.stringify(candidate));
  assert.ok(candidate.candidate.keyframePrompt.length > 0, "the guide must contain a real opening-text overwrite risk");
  const accepted = await acceptPromptCandidate(project.id, before.shots[0].id, promptCandidateAcceptanceInput(candidate.candidate));
  assert.equal(accepted.outcome, "accepted");
  assert.deepEqual(accepted.shot.stillDirection, before.shots[0].stillDirection);
  assert.equal(accepted.shot.prompt, before.shots[0].prompt);
  assert.notEqual(accepted.shot.motionPrompt, before.shots[0].motionPrompt);
  assert.match(accepted.shot.motionPrompt, /reaches the doorway/);
  assert.deepEqual(accepted.shot.keyframe, oldStill);
  assert.deepEqual(accepted.shot.clip, oldClip);
});
