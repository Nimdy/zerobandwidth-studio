import { test } from "node:test";
import assert from "node:assert/strict";
import {
  POSE_BONES,
  POSE_JOINTS,
  POSE_PRESETS,
  adaptPoseToView,
  clampPoseDenoise,
  decodeCharacterPose,
  decodePose,
  encodePose,
  getPosePreset,
  movePoseJoint,
  parsePose,
  poseForView,
} from "@/lib/projects/pose-presets";

const VIEWS = ["front", "side", "back", "headshot"];

function assertNormalized(pose, label) {
  for (const j of POSE_JOINTS) {
    const [x, y] = pose[j];
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label}: ${j} is finite`);
    assert.ok(x >= 0 && x <= 1, `${label}: ${j}.x=${x} in [0,1]`);
    assert.ok(y >= 0 && y <= 1, `${label}: ${j}.y=${y} in [0,1]`);
  }
}

function boneLength(pose, bone) {
  const [px, py] = pose[bone.parent];
  const [cx, cy] = pose[bone.child];
  return Math.hypot(cx - px, cy - py);
}

test("every preset keeps all joints normalized in [0,1]", () => {
  assert.ok(POSE_PRESETS.length >= 9, "nine pose presets");
  for (const preset of POSE_PRESETS) {
    assert.equal(Object.keys(preset.pose).length, POSE_JOINTS.length);
    assertNormalized(preset.pose, preset.id);
  }
});

test("bone-length invariants hold for every preset", () => {
  for (const preset of POSE_PRESETS) {
    for (const bone of POSE_BONES) {
      assert.ok(
        Math.abs(boneLength(preset.pose, bone) - bone.length) < 1e-9,
        `${preset.id}: ${bone.parent}→${bone.child} keeps its length`,
      );
    }
  }
});

test("view adaptation produces valid normalized output for every preset", () => {
  for (const preset of POSE_PRESETS) {
    for (const view of VIEWS) {
      assertNormalized(adaptPoseToView(preset.pose, view), `${preset.id}/${view}`);
    }
  }
});

test("back view mirrors the pose around the hips", () => {
  const front = getPosePreset("singing-mic").pose;
  const back = adaptPoseToView(front, "back");
  const cx = front.hips[0];
  for (const j of POSE_JOINTS) {
    assert.ok(Math.abs(back[j][0] - (2 * cx - front[j][0])) < 1e-9, `${j} mirrored`);
    assert.equal(back[j][1], front[j][1], `${j} keeps its height`);
  }
});

test("side view collapses toward the spine line", () => {
  const front = getPosePreset("t-pose").pose;
  const side = adaptPoseToView(front, "side");
  const cx = front.hips[0];
  const spreadFront = Math.abs(front.lWrist[0] - cx);
  const spreadSide = Math.abs(side.lWrist[0] - cx);
  assert.ok(spreadSide < spreadFront * 0.6, "arm spread collapses in profile");
  assert.ok(spreadSide > 0.01, "arms keep a readable offset");
});

test("headshot adaptation scales the head up to fill the frame", () => {
  const front = getPosePreset("a-pose").pose;
  const shot = adaptPoseToView(front, "headshot");
  const headLen = (p) => Math.hypot(p.head[0] - p.neck[0], p.head[1] - p.neck[1]);
  assert.ok(headLen(shot) > headLen(front) * 2.5, "head bone scaled up");
  assert.ok(shot.head[1] < shot.neck[1], "head sits above the neck");
});

test("dragging a limb joint rotates without stretching (FK)", () => {
  const pose = getPosePreset("a-pose").pose;
  const moved = movePoseJoint(pose, "lWrist", [0.2, 0.3]);
  for (const bone of POSE_BONES) {
    assert.ok(
      Math.abs(boneLength(moved, bone) - bone.length) < 1e-9,
      `${bone.parent}→${bone.child} unchanged`,
    );
  }
  // The wrist rotated around the elbow toward the target direction.
  const dir = Math.atan2(moved.lWrist[1] - moved.lElbow[1], moved.lWrist[0] - moved.lElbow[0]);
  const want = Math.atan2(0.3 - pose.lElbow[1], 0.2 - pose.lElbow[0]);
  assert.ok(Math.abs(dir - want) < 1e-9, "wrist points at the drag target");
  // Untouched chains stay put.
  assert.deepEqual(moved.rWrist, pose.rWrist);
  assert.deepEqual(moved.lAnkle, pose.lAnkle);
});

test("dragging a mid-chain joint carries its subtree rigidly", () => {
  const pose = getPosePreset("a-pose").pose;
  const moved = movePoseJoint(pose, "lElbow", [0.3, 0.25]);
  const forearm = POSE_BONES.find((b) => b.child === "lWrist");
  assert.ok(Math.abs(boneLength(moved, forearm) - forearm.length) < 1e-9);
  assert.notDeepEqual(moved.lWrist, pose.lWrist, "wrist followed the elbow");
});

test("dragging the hips translates the whole figure", () => {
  const pose = getPosePreset("hero-stance").pose;
  const moved = movePoseJoint(pose, "hips", [0.6, 0.5]);
  const dx = moved.hips[0] - pose.hips[0];
  const dy = moved.hips[1] - pose.hips[1];
  assert.ok(Math.abs(dx - 0.1) < 1e-9 && Math.abs(dy - (0.5 - pose.hips[1])) < 1e-9);
  for (const j of POSE_JOINTS) {
    assert.ok(Math.abs(moved[j][0] - (pose[j][0] + dx)) < 1e-9, `${j} translated in x`);
    assert.ok(Math.abs(moved[j][1] - (pose[j][1] + dy)) < 1e-9, `${j} translated in y`);
  }
});

test("pose serialization round-trips exactly", () => {
  for (const preset of POSE_PRESETS) {
    const back = parsePose(encodePose(preset.pose));
    assert.deepEqual(back, preset.pose, preset.id);
  }
});

test("decodePose rejects malformed payloads", () => {
  const good = getPosePreset("t-pose").pose;
  assert.ok(decodePose(JSON.parse(JSON.stringify(good))));
  assert.equal(decodePose(null), null);
  assert.equal(decodePose("nope"), null);
  assert.equal(decodePose({ ...good, head: [0.5] }), null, "wrong tuple size");
  assert.equal(decodePose({ ...good, neck: [NaN, 0.2] }), null, "NaN coord");
  assert.equal(decodePose({ ...good, hips: [9, 0.5] }), null, "far out of range");
  const { lWrist: _dropped, ...partial } = good;
  assert.equal(decodePose(partial), null, "missing joint");
});

test("decodeCharacterPose validates settings and clamps denoise", () => {
  const front = getPosePreset("walking").pose;
  const decoded = decodeCharacterPose({
    enabled: true,
    samePoseAllViews: false,
    denoise: 0.2, // below the floor — must clamp, not reject
    views: { front, bogusView: front },
  });
  assert.ok(decoded);
  assert.equal(decoded.denoise, clampPoseDenoise(0.2));
  assert.deepEqual(Object.keys(decoded.views), ["front"], "unknown views dropped");
  assert.equal(decodeCharacterPose({ enabled: "yes", samePoseAllViews: true, views: {} }), null);
  assert.equal(
    decodeCharacterPose({ enabled: true, samePoseAllViews: true, views: { front: { head: "x" } } }),
    null,
    "corrupt joints reject the payload",
  );
});

test("poseForView resolves same-pose, per-view, and fallback cases", () => {
  const custom = movePoseJoint(getPosePreset("a-pose").pose, "lWrist", [0.25, 0.2]);
  // samePoseAllViews: every view derives from the front pose.
  const same = { samePoseAllViews: true, views: { front: custom } };
  assert.deepEqual(poseForView(same, "back"), adaptPoseToView(custom, "back"));
  // per-view: a stored view wins; a missing one falls back to the default preset.
  const perView = { samePoseAllViews: false, views: { side: custom } };
  assert.deepEqual(poseForView(perView, "side"), custom);
  assert.deepEqual(
    poseForView(perView, "headshot"),
    adaptPoseToView(getPosePreset("a-pose").pose, "headshot"),
  );
  // no settings at all (old records): still a valid pose for every view.
  for (const view of VIEWS) assertNormalized(poseForView(undefined, view), `fallback/${view}`);
});
