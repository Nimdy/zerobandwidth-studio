/**
 * EXPORT MUST NOT THROW AWAY FRAMES THE GPU ALREADY MADE (2026-09-19).
 *
 * `shot.fps` is the rate REQUESTED of the sampler. `ltx25-i2v-two-stage-temporal`
 * renders at that rate and then doubles it -- Lightricks' latent temporal
 * upscaler plus `ComfyMathExpression a*2` -- so a 24 fps shot on that lane writes
 * a 48 fps file, and nothing writes 48 back onto the Shot.
 *
 * `projectExportSource` took its assembly rate from `project.fps`, so those clips
 * were stitched back down to 24 and the lane's whole benefit was discarded at the
 * last step. Measured the same day: temporal delivered 1920x1088 @ 48 fps in
 * 5m01s against standard's 24 fps in 6m21s -- more frames in LESS time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { effectiveClipFps, cutFrameRate } = await import("@/lib/projects/clip-frame-rate");
const { projectExportSource } = await import("@/lib/projects/export-source");

const clip = { filename: "c.mp4", subfolder: "video/x", type: "output" };
const shot = (over = {}) => ({ id: "s1", index: 1, fps: 24, clip, ...over });
const project = (shots, over = {}) => ({ id: "p1", slug: "p", fps: 24, shots, ...over });

test("the temporal package doubles the rate; every other lane keeps it", () => {
  const p = project([]);
  assert.equal(effectiveClipFps(p, shot({ ltxPackageId: "ltx25-i2v-two-stage-temporal" })), 48);
  assert.equal(effectiveClipFps(p, shot({ ltxPackageId: "ltx25-i2v-two-stage" })), 24);
  assert.equal(effectiveClipFps(p, shot({ ltxPackageId: "ltx25-i2v" })), 24);
  /* An unknown pin decodes nowhere and the resolver refuses it on its own terms,
   * so doubling for it would be inventing a fact about a graph nobody can read. */
  assert.equal(effectiveClipFps(p, shot({ ltxPackageId: "some-future-package" })), 24);
});

test("a project pin counts, and the shot pin still wins", () => {
  assert.equal(
    effectiveClipFps(project([], { ltxPackageId: "ltx25-i2v-two-stage-temporal" }), shot()),
    48,
    "an unpinned shot inherits the project's temporal pin",
  );
  assert.equal(
    effectiveClipFps(
      project([], { ltxPackageId: "ltx25-i2v-two-stage-temporal" }),
      shot({ ltxPackageId: "ltx25-i2v-two-stage" }),
    ),
    24,
    "the shot's own pin overrides the project's",
  );
});

test("a mixed cut takes the HIGHEST rate, so nothing is downsampled away", () => {
  /* Duplication up to 48 invents nothing. Stitching 48 down to 24 destroys frames
   * the GPU already paid for, and a mixed cut is normal while a lane is being
   * tried on some shots and not others. */
  const shots = [
    shot({ id: "a", ltxPackageId: "ltx25-i2v-two-stage" }),
    shot({ id: "b", ltxPackageId: "ltx25-i2v-two-stage-temporal" }),
  ];
  assert.equal(cutFrameRate(project(shots), shots), 48);
  assert.equal(cutFrameRate(project([]), []), null, "no clips, no opinion");
  const noClip = [{ id: "c", index: 1, fps: 24, ltxPackageId: "ltx25-i2v-two-stage-temporal" }];
  assert.equal(cutFrameRate(project(noClip), noClip), null, "a shot with no clip contributes nothing");
});

test("export assembles at the clips' rate, not the project's declared one", () => {
  const shots = [shot({ ltxPackageId: "ltx25-i2v-two-stage-temporal" })];
  assert.equal(
    projectExportSource(project(shots)).plan.fps,
    48,
    "the 48 fps the temporal lane produced survives to assembly",
  );
  assert.equal(
    projectExportSource(project([shot({ ltxPackageId: "ltx25-i2v-two-stage" })])).plan.fps,
    24,
    "an ordinary cut is unchanged",
  );
});

test("a frame-edited cut keeps its own rate, because its trims are counted in frames", () => {
  /* Moving this rate would move every cut point in the edit, so `timelineEditMode`
   * stays authoritative even when the clips underneath it carry more frames. The
   * edit path needs verified per-take metadata, so this asserts the BRANCH rather
   * than building a full frame-accurate fixture: with an edit mode present the
   * clips' rate is never consulted. */
  const p = project([shot({ ltxPackageId: "ltx25-i2v-two-stage-temporal" })], {
    timelineEditMode: { fps: 30, version: 1 },
  });
  assert.equal(cutFrameRate(p, p.shots), 48, "the clips really do carry 48");
  assert.throws(
    () => projectExportSource(p),
    /verified timeline metadata/,
    "the edit path refuses on its own terms rather than silently re-rating the cut",
  );
});
