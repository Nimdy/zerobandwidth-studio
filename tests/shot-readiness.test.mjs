/**
 * SHOT READINESS: one reading per shot that repeats the policy's own blocker
 * rather than paraphrasing it, and the previous-same-scene rule the shot card's
 * boundary select reads. Born under the storyboard's Produce mode (#59), kept
 * when that mode was withdrawn (#109) because it decides nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { shotReadiness, readinessCounts, previousSameSceneShot, shotCanContinueFromPrevious } =
  await import("@/lib/projects/shot-readiness");
const { artistDirection, artistIdentityInput } = await import("./artist-direction-fixture.mjs");
const { mkProject, mkShot } = await import("./helpers.mjs");

const REF = (filename) => ({ filename, subfolder: "x", type: "output" });

test("artifacts outrank policy: approved > rendering > failed > clip > keyframe > ready", () => {
  const project = mkProject([]);
  const read = (o) => shotReadiness(project, mkShot(o)).state;
  assert.equal(read({ status: "approved", clip: REF("c.mp4"), keyframe: REF("k.png") }), "approved");
  assert.equal(read({ status: "rendering", keyframe: REF("k.png") }), "rendering");
  assert.equal(read({ status: "queued" }), "rendering");
  assert.equal(read({ status: "failed" }), "failed");
  const failed = mkShot({ status: "failed" });
  failed.error = "  CUDA out of memory ";
  assert.equal(shotReadiness(project, failed).message, "CUDA out of memory", "the failure is ComfyUI's own words, trimmed");
  assert.equal(read({ status: "completed", clip: REF("c.mp4"), keyframe: REF("k.png") }), "clip");
  assert.equal(read({ status: "draft", keyframe: REF("k.png") }), "keyframe");
  const ready = shotReadiness(project, { ...mkShot({}), stillDirection: artistDirection() });
  assert.equal(ready.state, "ready");
  assert.equal(ready.lane, "keyframe-artist", "a reviewed text direction uses the sole current still family");
  assert.equal(ready.code, null);
});

test("an unreviewed shot reports direction review regardless of old cast or camera policy", () => {
  for (const shot of [mkShot({}), mkShot({ cameraMove: "dolly-in" }), mkShot({ castMemberIds: ["char-1"] })]) {
    const reading = shotReadiness(mkProject([shot]), shot);
    assert.deepEqual(reading, {
      state: "blocked", lane: null, code: "still-direction-required",
      message: "Open Still and review this shot's exact direction before rendering.",
    });
    shot.stillDirection = artistDirection();
    assert.equal(shotReadiness(mkProject([shot]), shot).state, "ready", "legacy cast/camera settings do not replace the reviewed still direction");
  }
});

test("cast and drawing alone require review; explicit accepted inputs enable the artist lane", () => {
  const artifact = {
    ref: { filename: "proof-headshot-1.png", subfolder: "character-library/c1", type: "output" },
    artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 4321,
    provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" },
    selectedAt: "2026-09-04T00:00:00.000Z",
  };
  const shot = mkShot({ id: "s1", index: 1, castMemberIds: ["c1"] });
  shot.storyboardPanelId = "p1";
  const project = {
    ...mkProject([shot]),
    castPolicy: "single",
    castDescriptors: {
      c1: { name: "Zero", description: "a wisp", image: artifact.ref, sourceArtifact: artifact, turnarounds: [] },
    },
    storyboardBoard: {
      version: 1, id: "b", title: "Board",
      panels: [{
        id: "p1", order: 0, sceneNumber: 1, beat: "beat", sketchPrompt: "a frame", seed: 1, camera: "static",
        subjectArrows: [],
        art: { ref: REF("p1.png"), width: 1184, height: 880, sourceSha256: "a".repeat(64), runId: "r" },
        artRunId: null, lastRunId: null, renderError: null,
        createdAt: "2026-09-03T00:00:00.000Z", updatedAt: "2026-09-03T00:00:00.000Z",
      }],
      createdAt: "2026-09-03T00:00:00.000Z", updatedAt: "2026-09-03T00:00:00.000Z",
    },
  };
  assert.equal(shotReadiness(project, project.shots[0]).state, "blocked");
  project.shots[0].stillDirection = artistDirection([
    { role: "composition", origin: { kind: "drawing", panelId: "p1", runId: "r" }, ref: REF("p1.png"), sha256: "a".repeat(64), byteLength: 10 },
    { ...artistIdentityInput, ref: artifact.ref, sha256: artifact.artifactSha256, byteLength: artifact.byteLength },
  ]);
  const reading = shotReadiness(project, project.shots[0]);
  assert.equal(reading.state, "ready");
  assert.equal(reading.lane, "keyframe-artist");
});

test("the band counts come straight from the shots", () => {
  const project = mkProject([
    mkShot({ id: "a", index: 0, keyframe: REF("k.png"), clip: REF("c.mp4"), status: "approved" }),
    mkShot({ id: "b", index: 1, keyframe: REF("k2.png") }),
    mkShot({ id: "c", index: 2, cameraMove: "dolly-in" }),
    { ...mkShot({ id: "d", index: 3 }), stillDirection: artistDirection() },
  ]);
  assert.deepEqual(readinessCounts(project, project.shots), { shots: 4, keyframed: 2, rendered: 1, approved: 1, blocked: 1 });
  assert.deepEqual(readinessCounts(project, []), { shots: 0, keyframed: 0, rendered: 0, approved: 0, blocked: 0 });
});

test("the previous same-scene shot is the immediate predecessor by index, and only within the scene", () => {
  const clip = REF("c.mp4");
  const project = mkProject([
    mkShot({ id: "b", index: 1, sceneNumber: 1, clip }),
    mkShot({ id: "a", index: 0, sceneNumber: 1 }),
    mkShot({ id: "c", index: 2, sceneNumber: 2 }),
    mkShot({ id: "d", index: 3, sceneNumber: 2, clip }),
    mkShot({ id: "e", index: 4, sceneNumber: 2 }),
  ]);
  const shot = (id) => project.shots.find((s) => s.id === id);
  assert.equal(previousSameSceneShot(project, shot("a")), null, "the first shot has no predecessor");
  assert.equal(previousSameSceneShot(project, shot("b"))?.id, "a", "by INDEX, not by array order");
  assert.equal(previousSameSceneShot(project, shot("c")), null, "a scene boundary is a cut, never a handoff");
  assert.equal(previousSameSceneShot(project, shot("d"))?.id, "c");
  assert.equal(previousSameSceneShot(project, shot("e"))?.id, "d");
  assert.equal(shotCanContinueFromPrevious(project, shot("b")), false, "the predecessor has no clip to open from");
  assert.equal(shotCanContinueFromPrevious(project, shot("e")), true, "the predecessor's clip is the frame to open from");
  assert.equal(shotCanContinueFromPrevious(project, shot("a")), false);
});
