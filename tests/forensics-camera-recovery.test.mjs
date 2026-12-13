import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { forensicHash } from "@/lib/forensics/canonical";
import { assertImageOnly, cameraRecoveriesFrom, cameraRecoveryFrom, readCameraRecovery, SYN1_SPEC, SYN1B_SPEC } from "@/lib/forensics/camera-recovery-server";
import { sceneLayers, recoveryStanding, recoveryUnavailable } from "@/lib/forensics/scene-workspace";
import deployed from "../lib/forensics/research-scenes/lego-30k-syn1.json" with { type: "json" };
import deployedB from "../lib/forensics/research-scenes/lego-30k-syn1b.json" with { type: "json" };
import { syntheticLegoScene } from "./fixtures/research-scene-lego.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hex = n => n.toString(16).padStart(64, "0");
const CASE = uid(1);
const POLICY = { version: "reference-geometry-policy/v1", cameraModel: "PINHOLE", intrinsicsMode: "assumed", calibrationEvidenceId: null, focalLengthFactor: 1.2, maxFeatures: 1024, matchRatio: .8, ransacMaxError: 2, randomSeed: 7, sensitivity: "bounded-v1" };
const SELECT = { version: "frame-selection-policy/v1", sourceMode: "unordered-images", maxFrames: 16, minSharpness: 0, duplicateDifference: .002, minTemporalDistanceSeconds: 0, sceneChangeThreshold: .6, sceneSegment: 0, excludedFrames: [], masks: [] };
const IMAGES = ["train:r_1", "train:r_2", "train:r_3"], ARC = ["test:r_10", "test:r_14", "test:r_18"];
const imageSha = id => sha(Buffer.from(`image ${id}`));
const LEGO = { cameras: [...IMAGES, ...ARC, "validation:r_0"].map(id => ({ id, split: id.split(":")[0], width: 800, height: 800, source: { sha256: imageSha(id) } })) };
const centreOf = (id, i) => [4 * Math.cos(i * .25), 4 * Math.sin(i * .25), id.startsWith("test") ? .6 : 2];
const ANALYZER = name => ({ id: name, version: "1", implementationSha256: hex(11), environmentSha256: hex(12) });
const SQRT = Math.SQRT1_2, ROTATION = [[SQRT, -SQRT, 0], [SQRT, SQRT, 0], [0, 0, 1]];

/** A complete sealed SYN-1 (or, with arc: true, SYN-1b) archive. hook(stage, object) may change one object before it is sealed and written. */
async function build(t, hook = () => {}, { arc = false } = {}) {
  const IMAGES_ = arc ? ARC : IMAGES;
  const root = await mkdtemp(join(tmpdir(), "syn1-recovery-")); t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (path, value, role = "TEST") => {
    const bytes = Buffer.from(JSON.stringify(value, null, 1)); await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), bytes);
    return { path, sha256: sha(bytes), byteLength: bytes.length, role };
  };
  const seal = (stage, receipt, experiment) => {
    hook(stage, experiment, "experiment"); experiment.specSha256 = forensicHash(experiment);
    receipt.specSha256 = experiment.specSha256; hook(stage, receipt, "receipt"); receipt.receiptSha256 = forensicHash(receipt); hook(stage, receipt, "sealed");
  };
  const manifest = await write("prepared/syn1-input-manifest.json", { schema: "forensic-syn1-input-manifest/v1", images: IMAGES_.map(id => ({ file: `${id.split(":")[1]}.png`, sha256: imageSha(id) })) });
  const oracleValue = { schema: "forensic-syn1-oracle/v1", evaluationOnly: true, cameras: IMAGES_.map((id, i) => ({ cameraId: id, sha256: imageSha(id), center: centreOf(id, i) })) }; hook("oracle", oracleValue);
  const oracle = await write("prepared/syn1-oracle-evaluation-only.json", oracleValue);
  const preregValue = { schema: "forensic-syn1-preregistration/v1", experimentId: arc ? SYN1B_SPEC.id : SYN1_SPEC.id, selected: [...IMAGES_], frameSelectionPolicy: SELECT,
    arms: [{ id: "A-default", label: "F4 default policy (assumed intrinsics)", policy: POLICY }, { id: "B-estimated", label: "Solver-estimated intrinsics", policy: { ...POLICY, intrinsicsMode: "estimated" } }],
    selectionRule: arc ? { id: "test-spiral-stride/v1", stride: 4, views: 3, supplyOrder: "ascending frame index" } : { id: "ring-elevation-band/v1", azimuthBins: 16, azimuthBinWidthDegrees: 22.5, elevationBandDegrees: [15, 45], supplyOrder: "ascending frame index" },
    ...(arc ? { roles: { historicalGaussian: "TEST: withheld from the historical Gaussian reconstruction.", syn1b: "F4 image inputs; not untouched holdouts afterwards." } } : {}),
    inputManifestSha256: manifest.sha256, oracleSha256: oracle.sha256, limitations: ["Synthetic renders; not qualification."] };
  hook("prereg", preregValue);
  const preregistration = await write("prepared/syn1-preregistration.json", preregValue);
  const report = await write(`run/${CASE}/frame-selection/selection.json`, { schema: "forensic-frame-selection/v1" });
  const natives = [], nativeReceipts = [];
  for (const [i, id] of IMAGES_.entries()) {
    const artifact = { id: uid(100 + i), sha256: imageSha(id), byteLength: 10 }, output = { id: uid(110 + i), sha256: hex(200 + i), byteLength: 10 };
    const experiment = { schema: "forensic-experiment/v1", id: uid(120 + i), caseId: CASE, inputs: [{ evidenceId: uid(130 + i), artifact, role: "source", ordinal: 0 }], analyzer: ANALYZER("image-measurements"), parameters: { streamIndex: 0, frameOrdinals: [0] } };
    const receipt = { schema: "forensic-receipt/v1", id: uid(140 + i), caseId: CASE, experimentId: experiment.id, inputs: [{ ...artifact }], analyzer: ANALYZER("image-measurements"), outputs: [output], completion: "complete", limitations: [] };
    seal(`native:${id}`, receipt, experiment); nativeReceipts.push(receipt);
    natives.push({ receipt: await write(`run/${CASE}/im-${i}/receipt.json`, receipt), experiment: await write(`run/${CASE}/im-${i}/experiment.json`, experiment) });
  }
  const selectionExperiment = { schema: "forensic-experiment/v1", id: uid(150), caseId: CASE, inputs: nativeReceipts.map((r, i) => ({ evidenceId: uid(130 + i), artifact: r.outputs[0], role: "frame-report", ordinal: i })), analyzer: ANALYZER("frame-selection"), parameters: { policy: SELECT, frames: [] } };
  const selectionReceipt = { schema: "forensic-receipt/v1", id: uid(151), caseId: CASE, experimentId: selectionExperiment.id, inputs: nativeReceipts.map(r => r.outputs[0]), analyzer: ANALYZER("frame-selection"), outputs: [{ id: uid(152), sha256: report.sha256, byteLength: report.byteLength }], completion: "complete" };
  seal("selection", selectionReceipt, selectionExperiment);
  const selection = { receipt: await write(`run/${CASE}/frame-selection/receipt.json`, selectionReceipt), experiment: await write(`run/${CASE}/frame-selection/experiment.json`, selectionExperiment), report };
  const arms = {}, results = [];
  for (const [a, declared] of preregValue.arms.entries()) {
    const frames = nativeReceipts.map((r, i) => ({ id: `${r.id}:0`, sourceIdentity: { receiptId: r.id }, ordering: i, state: i < 2 ? "registered" : "unregistered", reasons: i < 2 ? [] : ["No reference pose registered"] }));
    const geometryValue = { schema: "forensic-geometry/v1", frames, pairs: [{ frameA: frames[0].id, frameB: frames[1].id, counts: { inliers: 236 } }, { frameA: frames[1].id, frameB: frames[2].id, counts: { inliers: 9 } }] };
    hook(`geometry:${declared.id}`, geometryValue);
    const geometry = await write(`run/${CASE}/sg-${a}/geometry.json`, geometryValue);
    const experiment = { schema: "forensic-experiment/v1", id: uid(160 + a), caseId: CASE, inputs: [{ evidenceId: uid(130), artifact: { id: uid(152), sha256: report.sha256 }, role: "frame-selection", ordinal: 0 }], analyzer: ANALYZER("scene-geometry"), parameters: { policy: structuredClone(declared.policy), selectionSha256: report.sha256 } };
    const receipt = { schema: "forensic-receipt/v1", id: uid(170 + a), caseId: CASE, experimentId: experiment.id, inputs: [experiment.inputs[0].artifact], analyzer: ANALYZER("scene-geometry"), outputs: [{ id: uid(180 + a), sha256: geometry.sha256, byteLength: geometry.byteLength }], completion: "complete" };
    seal(`arm:${declared.id}`, receipt, experiment);
    arms[declared.id] = { receipt: await write(`run/${CASE}/sg-${a}/receipt.json`, receipt), experiment: await write(`run/${CASE}/sg-${a}/experiment.json`, experiment), geometry };
    const row = (id, i) => ({ cameraId: id, frameId: frames[i].id, imageSha256: imageSha(id), state: frames[i].state, oracleCenter: centreOf(id, i), oracleFocalPx: 1111.1,
      recovered: i < 2 ? { params: [960, 960, 400, 400], trackCount: 200, reprojectionRmsPx: .7 } : null, aligned: i < 2 ? { center: [4, i + .01, 1.5], worldToCameraR: ROTATION } : null,
      centreError: i < 2 ? .01 : null, orientationErrorDegrees: i < 2 ? 1.5 : null, focalPx: i < 2 ? 960 : null });
    results.push({ id: declared.id, receiptId: receipt.id, completion: "complete", geometrySha256: geometry.sha256, cameras: IMAGES_.map(row), diagnostics: ["fixture"],
      metrics: { selectedFrames: 3, registeredFrames: 2, connectedComponents: 1, alignment: { scale: .5, frameIds: frames.slice(0, 2).map(f => f.id) },
        trajectoryError: { normalizedRms: .01, rmsRelative: .04, medianRelative: .03, maxRelative: .05 }, absoluteRotationErrorsDegrees: [1.5, 1.5], relativeRotationRmsDegrees: null, translationDirectionErrorsDegrees: [] },
      points: { aligned: [[0, 0, 0], [.1, .2, .3]] } });
  }
  const evaluationValue = { schema: "forensic-syn1-evaluation/v1", preregistrationSha256: preregistration.sha256, oracleSha256: oracle.sha256, caseId: CASE, comparator: { sha256: hex(13) },
    arms: results, repeat: { available: false }, referenceBounds: { registeredShare: .9, normalizedCentreRms: .05, relativeRotationRmsDegrees: 2, translationDirectionRmsDegrees: 10 } };
  hook("evaluation", evaluationValue);
  const posthocValue = { schema: "forensic-syn1-posthoc-pair-support/v1", label: "POST-HOC diagnostic; not a preregistered metric", arms: { "A-default": { bands: [{ band: "0-15 deg", pairs: 1, with15Inliers: 1, medianInliers: 236 }],
    ...(arc ? { contiguousRun: IMAGES_.slice(0, 2), contiguousRefit: { placed: Object.fromEntries(IMAGES_.slice(0, 2).map((id, i) => [id, { inRun: true, centreError: .02 + i / 100, orientationErrorDegrees: 1, nearestTrueCamera: id }])) } } : {}) } } };
  hook("posthoc", posthocValue);
  const evaluation = await write("run/syn1-evaluation.json", evaluationValue);
  let arcMeasures;
  if (arc) {
    const arcValue = { schema: "forensic-syn1b-arc-measures/v1", experimentId: SYN1B_SPEC.id, preregistrationSha256: preregistration.sha256, evaluationSha256: evaluation.sha256, order: [...IMAGES_],
      label: "Preregistered SYN-1b measures", decision: { category: "PARTIAL IMPROVEMENT", readFrom: "A-default", standing: "engineering category" },
      arms: [{ id: "A-default", completion: "complete", category: "PARTIAL IMPROVEMENT", distribution: { registered: 2, of: 3 }, adjacency: [], adjacencySummary: { supported: 2, of: 2 },
        featureSupport: { retainedFeatures: {}, pairsWith15Inliers: 1, pairs: 3 }, performance: { wallSeconds: 44, cpuUserSeconds: 43, maxResidentBytes: 1 } }] };
    hook("arc", arcValue); arcMeasures = await write("run/syn1b-arc-measures.json", arcValue);
  }
  const binding = { schema: "forensic-synthetic-camera-recovery-binding/v1", experimentId: arc ? SYN1B_SPEC.id : SYN1_SPEC.id, sceneId: "lego-30k", archive: "fixture", caseId: CASE,
    files: { preregistration, manifest, oracle, evaluation, posthoc: await write("run/syn1-posthoc.json", posthocValue), ...(arcMeasures ? { arcMeasures } : {}), selection, natives, arms } };
  return { root, binding };
}

const refused = async (promise, pattern) => assert.rejects(promise, error => error.code === "camera-recovery-integrity" && pattern.test(error.message) || assert.fail(`${error.message}`));

test("a sealed SYN-1 archive yields a view joined through image bytes, with aligned frustums and image-only pair support", async t => {
  const { root, binding } = await build(t);
  const view = await readCameraRecovery(root, binding, LEGO);
  assert.deepEqual(view.selection.supplied, IMAGES);
  assert.deepEqual([view.coverage.kind, view.coverage.split, view.coverage.endpointSeparationDegrees, view.roles, view.arc], ["ring", "train", null, null, null]);
  const arm = view.arms[0];
  assert.deepEqual([arm.id, arm.registered, arm.selected, arm.aligned, arm.alignmentCameras], ["A-default", 2, 3, true, 2]);
  assert.deepEqual(arm.cameras.map(c => [c.cameraId, c.state, c.alignedCenter !== null]), [["train:r_1", "registered", true], ["train:r_2", "registered", true], ["train:r_3", "unregistered", false]]);
  assert.equal(arm.cameras[0].alignedCorners.length, 4, "an aligned camera carries its frustum in scene coordinates");
  assert.ok(Math.abs(arm.cameras[0].centreErrorNormalized - .01 / 4) < 1e-12, "centre error as a share of the oracle radius (rms / normalized rms)");
  assert.deepEqual(arm.cameras[0].matchedWith, [{ cameraId: "train:r_2", inliers: 236 }]);
  assert.deepEqual(arm.cameras[2].matchedWith, [], "a pair under 15 inliers is not counted as support");
  assert.deepEqual(arm.points, { count: 2, positions: [0, 0, 0, .1, .2, .3] });
  assert.equal(view.posthoc.label, "POST-HOC diagnostic; not a preregistered metric");
  assert.deepEqual(view.standing, { source: "SYNTHETIC_SOURCE", reconstruction: "F4_IMAGE_ONLY", oracle: "GENERATOR_CAMERAS_EVALUATION_ONLY", qualification: "UNQUALIFIED" });
});

test("a reconstruction that received camera calibration is refused as not image-only, even with every seal intact", async t => {
  const calibrated = (stage, value, kind) => { if (stage === "arm:B-estimated" && kind === "experiment") Object.assign(value.parameters.policy, { intrinsicsMode: "analyst-calibration", calibrationEvidenceId: uid(9) }); };
  let fixture = await build(t, calibrated);
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO), /not image-only/);
  // As a calibrated run would record it: the calibration artifact is an input of both the experiment and its receipt.
  const calibration = { id: uid(7), sha256: hex(14) };
  fixture = await build(t, (stage, value, kind) => {
    if (stage !== "arm:A-default") return;
    if (kind === "experiment") value.inputs.push({ evidenceId: uid(8), artifact: { ...calibration }, role: "camera-calibration", ordinal: 1 });
    if (kind === "receipt") value.inputs.push({ ...calibration });
  });
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO), /not image-only/);
  fixture = await build(t, (stage, value, kind) => { if (stage === "arm:A-default" && kind === "experiment") value.parameters.calibrationSha256 = hex(15); });
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO), /not image-only/);
  assert.throws(() => assertImageOnly({ analyzer: { id: "scene-geometry" }, parameters: { policy: { ...POLICY, calibrationEvidenceId: uid(3) } }, inputs: [] }), /not image-only/);
  assert.doesNotThrow(() => assertImageOnly({ analyzer: { id: "scene-geometry" }, parameters: { policy: POLICY, selectionSha256: hex(1) }, inputs: [] }));
});

test("changed bytes, a broken seal, a wrong join, a non-TRAIN source, a different selection or an unlabelled post-hoc file are refused", async t => {
  const tampered = await build(t);
  const file = join(tampered.root, tampered.binding.files.arms["A-default"].geometry.path), bytes = await readFile(file);
  await writeFile(file, Buffer.concat([bytes.subarray(0, bytes.length - 2), Buffer.from(" }")]));
  await assert.rejects(readCameraRecovery(tampered.root, tampered.binding, LEGO), /digest differs/);
  const cases = [
    [(stage, value, kind) => { if (stage === "native:train:r_2" && kind === "sealed") value.completion = "failed"; }, /does not reseal/],
    [(stage, value) => { if (stage === "evaluation") value.arms[0].cameras[0].cameraId = "train:r_3"; }, /does not join its photograph/],
    [(stage, value, kind) => { if (stage === "native:train:r_3" && kind === "experiment") value.inputs[0].artifact.sha256 = imageSha("validation:r_0"); }, /rewrote its experiment's inputs/],
    [(stage, value) => { if (stage === "prereg") value.selected = ["train:r_1", "train:r_2", "validation:r_0"]; }, /not exactly the preregistered selection/],
    [(stage, value) => { if (stage === "posthoc") value.label = "diagnostic"; }, /post-hoc diagnostic is not labelled/],
    [(stage, value) => { if (stage === "oracle") value.evaluationOnly = false; }, /not marked evaluation-only/],
  ];
  for (const [hook, pattern] of cases) {
    const fixture = await build(t, hook);
    await assert.rejects(readCameraRecovery(fixture.root, fixture.binding, LEGO), pattern);
  }
  // Experiment and receipt agree, both seals hold, and the one original is a VALIDATION photograph.
  const source = await build(t, (stage, value, kind) => {
    if (stage !== "native:train:r_3") return;
    if (kind === "experiment") value.inputs[0].artifact.sha256 = imageSha("validation:r_0");
    if (kind === "receipt") value.inputs[0].sha256 = imageSha("validation:r_0");
  });
  await refused(readCameraRecovery(source.root, source.binding, LEGO), /not a complete measurement of a retained TRAIN photograph/);
});

test("an archive refusal (size, digest, link) makes only its own experiment unavailable, naming the file; an unexpected error still fails the response", async t => {
  const corruptions = [
    [async file => { const bytes = await readFile(file); await writeFile(file, bytes.subarray(0, bytes.length - 1)); }, /size differs from its registered identity/],
    [async file => { const bytes = await readFile(file); bytes[bytes.length - 2] ^= 1; await writeFile(file, bytes); }, /digest differs from its registered identity/],
    [async file => { await rename(file, file + ".moved"); await symlink(file + ".moved", file); }, /links are not admitted/],
  ];
  const both = async () => {
    const one = await build(t), two = await build(t, () => {}, { arc: true });
    return [one, two, [{ spec: SYN1_SPEC, root: one.root, binding: one.binding, lego: LEGO }, { spec: SYN1B_SPEC, root: two.root, binding: two.binding, lego: LEGO }]];
  };
  for (const [corrupt, pattern] of corruptions) for (const target of [0, 1]) {
    const [one, two, records] = await both(), fixture = [one, two][target], asset = fixture.binding.files.arms["A-default"].geometry;
    await corrupt(join(fixture.root, asset.path));
    const { experiments } = await cameraRecoveriesFrom(records);
    assert.deepEqual(experiments.map(e => e.experimentId), [SYN1_SPEC.id, SYN1B_SPEC.id]);
    const refusedOne = experiments[target], other = experiments[1 - target];
    assert.equal(refusedOne.available, false); assert.equal(refusedOne.view, undefined);
    assert.match(refusedOne.reason, pattern); assert.ok(refusedOne.reason.startsWith(`Camera recovery record refused: ${asset.path}: `), refusedOne.reason);
    assert.equal(other.available, true, `${other.reason}`); assert.equal(other.view.experimentId, records[1 - target].spec.id); assert.equal(other.view.arms[0].registered, 2);
  }
  // Not an integrity refusal: an unreadable file is an operational fault, and the whole response fails rather than hiding it.
  const [one, , records] = await both(), file = join(one.root, one.binding.files.arms["A-default"].geometry.path);
  await chmod(file, 0); t.after(() => chmod(file, 0o600).catch(() => {}));
  await assert.rejects(cameraRecoveriesFrom(records), error => error.code === "EACCES");
  await assert.rejects(cameraRecoveriesFrom([records[1], { ...records[0], binding: null }]), TypeError);
});

test("an absent archive is reported as unavailable rather than substituted", async t => {
  const { binding } = await build(t);
  assert.deepEqual(await cameraRecoveryFrom(join(tmpdir(), "syn1-recovery-absent-" + process.pid), binding, LEGO), { available: false, reason: "The SYN-1 run archive is not present on this host." });
});

test("the deployed binding names the preregistration and image manifest frozen in this repository, and only sealed run outputs", async () => {
  const frozen = await readFile(new URL("../docs/forensics/syn1/syn1-preregistration.json", import.meta.url)), manifest = await readFile(new URL("../docs/forensics/syn1/syn1-input-manifest.json", import.meta.url));
  assert.equal(deployed.files.preregistration.sha256, sha(frozen)); assert.equal(deployed.files.manifest.sha256, sha(manifest));
  assert.equal(deployed.experimentId, JSON.parse(frozen).experimentId);
  assert.equal(deployed.files.natives.length, JSON.parse(frozen).selected.length);
  assert.deepEqual(Object.keys(deployed.files.arms), JSON.parse(frozen).arms.map(a => a.id));
  const all = [deployed.files.preregistration, deployed.files.manifest, deployed.files.oracle, deployed.files.evaluation, deployed.files.posthoc, deployed.files.selection.receipt, deployed.files.selection.experiment, deployed.files.selection.report,
    ...deployed.files.natives.flatMap(n => [n.receipt, n.experiment]), ...Object.values(deployed.files.arms).flatMap(a => [a.receipt, a.experiment, ...(a.geometry ? [a.geometry] : [])])];
  for (const asset of all) { assert.match(asset.sha256, /^[a-f0-9]{64}$/); assert.match(asset.path, /^(prepared|run)\/[A-Za-z0-9_./-]+$/); assert.ok(!asset.path.includes("..")); }
  assert.ok(all.filter(a => a.path.startsWith("run/") && a.path.includes("/")).every(a => a.path === deployed.files.evaluation.path || a.path === deployed.files.posthoc.path || a.path.startsWith(`run/${deployed.caseId}/`)));
});

test("SYN-1 layers and standings say why they are unavailable and keep F4's estimate apart from the supplied calibration", () => {
  const scene = syntheticLegoScene();
  assert.equal(recoveryUnavailable({ status: "loading" }), "Verifying the synthetic camera-recovery records.");
  const unaligned = { status: "ready", view: { experimentId: SYN1_SPEC.id, selection: { supplied: IMAGES } }, arm: { completion: "complete", aligned: false, registered: 1, selected: 3, cameras: [] } };
  assert.match(recoveryUnavailable(unaligned), /F4 recovered 1 of 3 cameras: too few to place them in scene coordinates/);
  const layers = Object.fromEntries(sceneLayers(scene, null, unaligned).map(l => [l.id, l]));
  assert.deepEqual(["recovered", "residuals", "sparse"].map(id => layers[id].available), [false, false, false]);
  const aligned = { status: "ready", view: { experimentId: SYN1_SPEC.id, selection: { supplied: IMAGES } }, arm: { completion: "complete", aligned: true, registered: 2, selected: 3, alignmentCameras: 2, points: { count: 5, positions: [] },
    cameras: [{ cameraId: "train:r_1", state: "registered", alignedCenter: [0, 0, 0], reasons: [] }, { cameraId: "train:r_3", state: "unregistered", alignedCenter: null, reasons: ["No reference pose registered"] }] } };
  const ready = Object.fromEntries(sceneLayers(scene, null, aligned).map(l => [l.id, l]));
  assert.deepEqual(["recovered", "residuals", "sparse"].map(id => [ready[id].available, ready[id].tier]), [[true, "inferred"], [true, "inferred"], [true, "reconstructed"]]);
  assert.equal(recoveryStanding(aligned, "train:r_1").label, "Recovered by F4 from pixels alone");
  assert.equal(recoveryStanding(aligned, "train:r_3").label, "Supplied, not registered");
  assert.equal(recoveryStanding(aligned, "test:r_5").supplied, false);
  assert.equal(recoveryStanding({ status: "unavailable", reason: "x" }, "train:r_1"), null);
});

test("a sealed SYN-1b archive reads as one arc of TEST photographs with its roles, preregistered measures and decision", async t => {
  const { root, binding } = await build(t, () => {}, { arc: true });
  const view = await readCameraRecovery(root, binding, LEGO, SYN1B_SPEC);
  assert.equal(view.experimentId, SYN1B_SPEC.id); assert.deepEqual(view.selection.supplied, ARC);
  assert.deepEqual([view.coverage.kind, view.coverage.split, view.coverage.adjacentSeparationsDegrees.length], ["arc", "test", 2]);
  assert.ok(view.coverage.endpointSeparationDegrees > 0); assert.match(view.coverage.description, /3 TEST-split views along one \d+° arc/);
  assert.match(view.selection.rule, /every 4th frame of the TEST spiral/);
  assert.match(view.roles.syn1b, /not untouched holdouts/);
  assert.equal(view.arc.decision.category, "PARTIAL IMPROVEMENT"); assert.deepEqual(view.arc.order, ARC);
  assert.equal(view.arc.arms[0].featureSupport.retainedFeatures, undefined, "only the summary counts are passed to the browser");
  assert.ok(view.arms[0].alignmentSpread.rmsRadius > 0 && view.arms[0].alignmentSpread.maxSeparationDegrees > 0);
  assert.deepEqual(view.posthoc.refit.run, ARC.slice(0, 2)); assert.equal(view.posthoc.refit.placed[ARC[1]].centreError, .03);
  const stray = await build(t, (stage, value) => { if (stage === "posthoc") value.arms["A-default"].contiguousRefit.placed["train:r_1"] = { inRun: true, centreError: 0, orientationErrorDegrees: 0, nearestTrueCamera: "train:r_1" }; }, { arc: true });
  await refused(readCameraRecovery(stray.root, stray.binding, LEGO, SYN1B_SPEC), /post-hoc refit names an unsupplied camera/);
});

test("each experiment's split is its own rule: SYN-1b refuses a TRAIN photograph and SYN-1 still refuses a TEST one", async t => {
  const swap = (stage, to) => (s, value, kind) => {
    if (s !== stage) return;
    if (kind === "experiment") value.inputs[0].artifact.sha256 = imageSha(to);
    if (kind === "receipt") value.inputs[0].sha256 = imageSha(to);
  };
  let fixture = await build(t, swap("native:test:r_14", "train:r_2"), { arc: true });
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO, SYN1B_SPEC), /not a complete measurement of a retained TEST photograph/);
  fixture = await build(t, swap("native:train:r_2", "test:r_14"));
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO, SYN1_SPEC), /not a complete measurement of a retained TRAIN photograph/);
  fixture = await build(t, () => {}, { arc: true });
  await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO, SYN1_SPEC), /binding identity/);
});

test("SYN-1b arc measures bound to another preregistration, evaluation or order are refused", async t => {
  for (const mutate of [v => { v.preregistrationSha256 = hex(1); }, v => { v.evaluationSha256 = hex(2); }, v => { v.order = [...ARC].reverse(); }]) {
    const fixture = await build(t, (stage, value) => { if (stage === "arc") mutate(value); }, { arc: true });
    await refused(readCameraRecovery(fixture.root, fixture.binding, LEGO, SYN1B_SPEC), /arc measures belong to another preregistration or evaluation/);
  }
});

test("the deployed SYN-1b binding names its committed preregistration and manifest, its arc measures, and no geometry for a refused arm", async () => {
  const frozen = await readFile(new URL("../docs/forensics/syn1b/syn1b-preregistration.json", import.meta.url)), manifest = await readFile(new URL("../docs/forensics/syn1b/syn1b-input-manifest.json", import.meta.url));
  assert.equal(deployedB.experimentId, SYN1B_SPEC.id);
  assert.equal(deployedB.files.preregistration.sha256, sha(frozen)); assert.equal(deployedB.files.manifest.sha256, sha(manifest));
  assert.ok(deployedB.files.arcMeasures && /^[a-f0-9]{64}$/.test(deployedB.files.arcMeasures.sha256));
  assert.deepEqual(Object.keys(deployedB.files.arms), JSON.parse(frozen).arms.map(a => a.id));
  assert.equal(deployedB.files.natives.length, 16); assert.ok(JSON.parse(frozen).selected.every(id => id.startsWith("test:")));
  assert.notEqual(deployedB.caseId, deployed.caseId, "a separate case from SYN-1");
});
