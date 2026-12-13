import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraFrameIndex, cameraPaths, cameraStanding, defaultLayerState, parseRetainedLegoScene, photoAlignmentRect, sceneComparisonState,
  sceneEvidenceChain, sceneLayers, sceneTierInventory, stepCamera,
} from "@/lib/forensics/scene-workspace";
import { browserViewportCalibration } from "@/lib/forensics/research-browser-camera";
import { syntheticLegoScene } from "./fixtures/research-scene-lego.mjs";

const byId = (scene, id) => scene.cameras.find(c => c.id === id);

test("only the exact retained LEGO binding is accepted; a differing record is refused, not adapted", () => {
  assert.equal(parseRetainedLegoScene(syntheticLegoScene()).cameras.length, 400);
  for (const change of [s => { s.cameras.pop(); }, s => { s.checkpoint.sha256 = "f".repeat(64); }, s => { s.qualification = "QUALIFIED"; }, s => { s.uncertainty = "LOW"; }, s => { s.checkpoint.count = 1; }]) {
    const scene = syntheticLegoScene(); change(scene);
    assert.throws(() => parseRetainedLegoScene(scene), /differs from the retained LEGO 30K binding/);
  }
});

test("layers come from the record: the reconstruction is on, camera overlays start off, and absent records are unavailable with their reason", () => {
  const scene = syntheticLegoScene(), layers = Object.fromEntries(sceneLayers(scene).map(l => [l.id, l]));
  assert.equal(layers.reconstruction.available && layers.reconstruction.defaultVisible, true);
  for (const id of ["positions", "frustums", "path"]) assert.deepEqual([layers[id].available, layers[id].defaultVisible], [true, false], id);
  assert.equal(layers.annotations.available, false); assert.match(layers.annotations.reason, /No annotation is recorded/);
  assert.equal(layers.groundTruth.available, false); assert.match(layers.groundTruth.reason, /No independently measured ground truth is recorded/);
  assert.equal(layers.photo.available, false, "no photograph is placed before a camera is chosen");
  assert.equal(Object.fromEntries(sceneLayers(scene, byId(scene, "test:r_5")).map(l => [l.id, l])).photo.available, true);
  assert.deepEqual(Object.entries(defaultLayerState(sceneLayers(scene))).filter(([, on]) => on).map(([id]) => id), ["reconstruction"], "clean reconstructed view by default");
  const unposed = syntheticLegoScene(); unposed.cameras[7].K = [1, 2];
  const missing = Object.fromEntries(sceneLayers(unposed).map(l => [l.id, l]));
  assert.equal(missing.positions.available || missing.frustums.available || missing.path.available, false, "no partial camera drawing from an incomplete calibration");
});

test("the frame-index path follows numeric frame order and is absent when an id carries no index", () => {
  const scene = syntheticLegoScene(), paths = cameraPaths(scene);
  assert.deepEqual(paths.train.slice(8, 12), ["train:r_8", "train:r_9", "train:r_10", "train:r_11"]);
  assert.equal(paths.test.length, 200);
  assert.equal(cameraFrameIndex({ id: "test:r_17", split: "test" }), 17);
  assert.equal(cameraFrameIndex({ id: "test:r_17", split: "train" }), null, "an id naming another split is not trusted");
  const odd = syntheticLegoScene(); odd.cameras[3].id = "train:first";
  assert.equal(cameraPaths(odd), null);
  assert.equal(Object.fromEntries(sceneLayers(odd).map(l => [l.id, l])).path.available, false);
});

test("contribution is read from the split and the archive's held-out declaration; without the declaration it is UNKNOWN", () => {
  const scene = syntheticLegoScene();
  assert.equal(cameraStanding(scene, byId(scene, "train:r_2")).role, "included");
  assert.equal(cameraStanding(scene, byId(scene, "validation:r_2")).role, "withheld");
  assert.equal(cameraStanding(scene, byId(scene, "test:r_150")).role, "withheld");
  const standing = cameraStanding(scene, byId(scene, "test:r_1"));
  assert.match(standing.poseDetail, /not estimated .* and not physically measured/);
  assert.deepEqual(standing.retained, ["alpha", "depth", "prediction", "residual"]);
  assert.deepEqual(cameraStanding(scene, byId(scene, "test:r_150")).retained, []);
  const undeclared = syntheticLegoScene({ heldOutExcludedFromTraining: false });
  assert.equal(cameraStanding(undeclared, byId(undeclared, "test:r_1")).role, "unknown");
  assert.equal(cameraStanding(undeclared, byId(undeclared, "train:r_1")).role, "included");
});

test("the evidence chain binds actual identities and records no observation, finding or report for a caseless archive", () => {
  const scene = syntheticLegoScene(), camera = byId(scene, "train:r_1"), chain = sceneEvidenceChain(scene, camera);
  assert.deepEqual(chain.map(s => s.id), ["photograph", "camera", "process", "result", "observation", "finding", "report"]);
  assert.deepEqual(chain.slice(4).map(s => s.status), ["none", "none", "none"]);
  assert.equal(chain[0].identities[0].value, camera.source.sha256);
  assert.equal(chain[1].identities[0].value, camera.metadataSha256);
  assert.equal(chain[2].identities[0].value, scene.checkpoint.sha256);
  assert.equal(chain[3].status, "recorded"); assert.equal(chain[3].identities[0].value, camera.retained.prediction.sha256);
  assert.equal(chain[2].identities.some(i => /Browser asset/.test(i.label)), false, "an asset is named only once this browser verified it");
  assert.equal(sceneEvidenceChain(scene, camera, "e".repeat(64))[2].identities.at(-1).value, "e".repeat(64));
  const bare = sceneEvidenceChain(scene, byId(scene, "validation:r_50"));
  assert.equal(bare[3].status, "none"); assert.deepEqual(bare[3].identities, []);
});

test("the tier inventory keeps the hypothetical tier empty and names what is unknown", () => {
  const inventory = sceneTierInventory(syntheticLegoScene());
  assert.deepEqual(inventory.hypothetical, []);
  assert.match(inventory.observed[0].detail, /100 TRAIN, 100 VALIDATION, 200 TEST/);
  assert.match(inventory.unknown.map(e => `${e.label} ${e.detail}`).join(" "), /Recorded as UNKNOWN/);
  assert.match(inventory.inferred[0].label, /^216 historical appearance measurements$/);
  assert.match(inventory.reconstructed[1].label, /^12 retained historical predictions$/);
});

test("comparison is unavailable with one recorded state and synthesizes no second state", () => {
  const state = sceneComparisonState(syntheticLegoScene());
  assert.equal(state.available, false); assert.equal(state.states.length, 1);
  assert.match(state.reasons.join(" "), /Only one recorded state/);
});

test("the photograph lands exactly where the calibrated browser camera projects it", () => {
  const camera = byId(syntheticLegoScene(), "test:r_9");
  for (const [w, h] of [[1920, 994], [960, 994], [1000, 1400]]) {
    const rect = photoAlignmentRect(camera, w, h), K = browserViewportCalibration(camera, w, h), scale = rect.width / camera.width;
    assert.ok(Math.abs(K[2] - (camera.K[2] * scale + rect.left)) < 1e-9 && Math.abs(K[5] - (camera.K[5] * scale + rect.top)) < 1e-9, `${w}x${h}`);
    assert.ok(Math.abs(K[0] - camera.K[0] * scale) < 1e-9);
    assert.ok(rect.left >= 0 && rect.top >= 0 && rect.left * 2 + rect.width - w < 1e-9 && rect.top * 2 + rect.height - h < 1e-9);
  }
  assert.equal(photoAlignmentRect(camera, 0, 100), null);
});

test("camera stepping wraps within the visible list", () => {
  assert.equal(stepCamera(["a", "b", "c"], "c", 1), "a");
  assert.equal(stepCamera(["a", "b", "c"], "a", -1), "c");
  assert.equal(stepCamera(["a", "b"], null, 1), "a");
  assert.equal(stepCamera([], "a", 1), null);
});
