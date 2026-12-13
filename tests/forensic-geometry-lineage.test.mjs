import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Isolate semantic lineage from filesystem integrity and append-only store checks,
// which have their own real-store/descriptor regressions. Every mocked report is
// still represented by the SHA of its exact bytes, including adversarial reports.
let active;
const unexpected = name => () => { throw new Error(`${name} is not read by the F4 source`); };
mock.module("@/lib/forensics/storage", { namedExports: { readArtifactBytes: async (artifact, limit) => {
  const bytes = active.bytes.get(artifact.id); assert.ok(bytes, "unexpected artifact read"); assert.ok(bytes.length <= limit);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), artifact.sha256); return bytes;
},
  // Linked by the trained-splat binding (scene-source-server, research-browser-asset, reconstruction inputs); the F4 path
  // returns before any splat is bound, so a call here is a regression.
  forensicRoots: unexpected("forensicRoots"), readVerifiedArtifactHead: unexpected("readVerifiedArtifactHead"), verifyArtifact: unexpected("verifyArtifact"),
} });
mock.module("@/lib/forensics/store", { namedExports: {
  listCaseDerivations: caseId => active.derivations.filter(d => d.caseId === caseId),
  readExperimentSpec: id => active.spec.id === id ? active.spec : null,
  getForensicReceipt: id => active.receipt.id === id ? active.receipt : null,
  // Read by the scene workspace's case source (lib/forensics/scene-source-server.ts) for the F4 source test below.
  getForensicCase: id => id === active.receipt?.caseId ? { id, title: "F4 case", status: "open" } : null,
  listCaseReceipts: () => [], listCaseAudit: () => [], appendForensicAudit: () => { throw new Error("no write expected"); },
  getCaseArtifact: unexpected("getCaseArtifact"), readEvidenceItem: unexpected("readEvidenceItem"),
} });
const { validateGeometryOutputs, readGeometryView } = await import("@/lib/forensics/geometry-read-server");
const { readCaseReconstructionSource } = await import("@/lib/forensics/scene-source-server");
const { parseReconstructionSource } = await import("@/lib/forensics/scene-source-types");
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = c => c.repeat(64);
const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
function fixture() {
  const frames = [0, 1, 2].map(i => {
    const id = `${uuid(10)}:${i}`, pts = String(BigInt("9007199254740993") + BigInt(i * (i + 1)));
    const camera = i === 1 ? null : { model: "PINHOLE", params: [100, 100, 100, 50], intrinsicsSource: { status: "assumed", source: "synthetic fixture", uncertainty: "not externally calibrated" }, worldToCameraR: identity, worldToCameraT: [-i || 0, 0, 0], center: [i, 0, 0], trackCount: 2, reprojectionRmsPx: 0.2 };
    return { id, sourceEvidenceId: uuid(1), streamIndex: 0, decodedOrdinal: i, pts, timeBaseNumerator: "1", timeBaseDenominator: "90000", nativeSha256: sha(String(i + 1)), displayProxySha256: sha(String(i + 4)), width: 200, height: 100, ordering: i, state: i === 1 ? "rejected" : "registered", reasons: i === 1 ? ["Insufficient static-scene feature support"] : [], camera,
      features: [{ id: "f1", xy: [50, 20], scale: 2, orientation: 0, pointId: "p1", reprojectionErrorPx: 0.2 }, { id: "f2", xy: [100, 80], scale: 3, orientation: 0.1, pointId: null, reprojectionErrorPx: null }],
      sourceIdentity: { id, sourceEvidenceId: uuid(1), receiptId: uuid(10), streamIndex: 0, decodedOrdinal: i, pts, timeBaseNumerator: "1", timeBaseDenominator: "90000", nativeSha256: sha(String(i + 1)), displaySha256: sha(String(i + 4)), nativeArtifactId: uuid(20 + i), displayArtifactId: uuid(30 + i), width: 200, height: 100, bitDepth: 10, nativePixelFormat: "gray10le", decoderBuild: sha("a"), conversionPath: ["exact decode"], displayConversion: ["display-only scaling"], statistics: { planeMean: 15.5 }, inputOrder: 0 } };
  });
  const support = { connectedComponents: 1, medianTriangulationAngleDegrees: 2, rotationOnly: false, staticSceneSupport: "supported", intrinsicsStable: null, degeneracies: [] };
  return { schema: "forensic-geometry/v1", coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" }, chronology: "timed", support, frames, points: [{ id: "p1", xyz: [1, 1, 5], rgb: [10, 20, 30], trackLength: 2, reprojectionErrorPx: 0.2, flags: [] }], pairs: [{ frameA: frames[0].id, frameB: frames[2].id, counts: { candidate: 2, accepted: 1, inliers: 1, rejected: 1 }, models: [{ kind: "F", matrix: identity, inlierCount: 1, residualsPx: [0.2, 7], limitations: ["Synthetic diagnostic matrix"] }], matches: [{ featureA: "f1", featureB: "f1", state: "inlier", residualPx: 0.2, reason: null }, { featureA: "f2", featureB: "f2", state: "rejected", residualPx: 7, reason: "Epipolar residual exceeds threshold" }] }], diagnostics: [], limitations: ["Synthetic test geometry; no authenticity inference"] };
}
function pathFixture(geometry) {
  return { schema: "forensic-path-analysis/v1", sourceGeometrySha256: sha("f"), frameIds: geometry.frames.map(f => f.id), chronology: geometry.chronology,
    classification: { candidate: "linear", label: "insufficient-evidence", status: "insufficient", reasons: ["A missing pose prevents complete support"] },
    models: { line: { points: [[0, 0, 0], [2, 0, 0]], direction: [1, 0, 0] }, plane: null, arc: null }, metrics: { pathLengthRelative: null, registrationFraction: 2 / 3 }, thresholds: { version: "fixture" }, scale: { mode: "relative" }, rotations: { increments: [], totalDegrees: null }, support: structuredClone(geometry.support),
    observed: geometry.frames.map(f => ({ frameId: f.id, center: f.camera?.center ?? null, worldToCameraR: f.camera?.worldToCameraR ?? null, pts: f.pts, timeBaseNumerator: f.timeBaseNumerator, timeBaseDenominator: f.timeBaseDenominator, timeSeconds: geometry.chronology === "timed" ? Number(BigInt(f.pts) - BigInt(geometry.frames[0].pts)) / 90000 : null, registered: !!f.camera })), sensitivity: { runs: [], stable: null }, degeneracies: [], limitations: ["No metric scale"] };
}
function trajectoryFixture(geometry) {
  return { schema: "camera-trajectory/v1", sourceGeometrySha256: sha("f"), chronology: geometry.chronology, coordinateSystem: geometry.coordinateSystem, frameIds: geometry.frames.map(f => f.id),
    registeredFrames: geometry.frames.filter(f => f.camera).map(f => ({ frameId: f.id, ordering: f.ordering, pts: f.pts, timeBaseNumerator: f.timeBaseNumerator, timeBaseDenominator: f.timeBaseDenominator, worldToCameraR: f.camera.worldToCameraR, worldToCameraT: f.camera.worldToCameraT, center: f.camera.center, support: { trackCount: f.camera.trackCount, reprojectionRmsPx: f.camera.reprojectionRmsPx } })),
    registrationGaps: geometry.frames.filter(f => !f.camera).map(f => ({ frameId: f.id, ordering: f.ordering, state: f.state, reasons: f.reasons })), translationGaps: geometry.frames.filter(f => !f.camera?.center).map(f => f.id), metrics: {}, rotations: {}, scaleStatus: { mode: "relative", externalAnchor: null, physicalSpeedAvailable: false }, limitations: ["Relative coordinates"] };
}

function setup(lane = "scene-geometry", mutate = () => {}) {
  const geometry = fixture(), frames = geometry.frames.map(f => structuredClone(f.sourceIdentity)), policy = { sourceMode: "video" };
  const selected = { schema: "forensic-frame-selection/v1", sourceMode: "video", policy: structuredClone(policy), selectedCount: 2, frames: frames.map((f, i) => ({ ...structuredClone(f), selected: i !== 1, selectionOrder: i, rejectionReasons: i === 1 ? [...geometry.frames[i].reasons] : [], measurements: {}, masks: [] })) };
  const data = { geometry, frames, policy, selected, path: pathFixture(geometry), trajectory: trajectoryFixture(geometry), parameters: {} };
  data.trajectory.metrics = structuredClone(data.path.metrics); data.trajectory.rotations = structuredClone(data.path.rotations);
  mutate(data);
  active = { bytes: new Map(), derivations: [], spec: null, receipt: null }; let counter = 100;
  const put = (name, value, output = true, role = "analysis-report") => {
    const bytes = Buffer.from(JSON.stringify(value)), artifact = { id: uuid(counter++), role, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, mediaType: "application/json" };
    active.bytes.set(artifact.id, bytes);
    if (output) active.derivations.push({ id: uuid(counter++), caseId: uuid(2), attemptId: uuid(60), outputName: name, output: artifact });
    return artifact;
  };
  const selection = put("selection.json", data.selected, lane === "frame-selection");
  const inputs = data.frames.flatMap(f => [
    { ordinal: 0, evidenceId: f.sourceEvidenceId, role: "native-frame", artifact: { id: f.nativeArtifactId, sha256: f.nativeSha256, role: "native-decoded", byteLength: 1, mediaType: "application/octet-stream" } },
    { ordinal: 1, evidenceId: f.sourceEvidenceId, role: "geometry-display-input", artifact: { id: f.displayArtifactId, sha256: f.displaySha256, role: "display-proxy", byteLength: 1, mediaType: "image/png" } },
  ]);
  let geometryArtifact;
  if (lane !== "frame-selection") {
    inputs.push({ ordinal: inputs.length, evidenceId: uuid(1), role: "frame-selection", artifact: selection });
    geometryArtifact = put("geometry.json", data.geometry, lane === "scene-geometry");
    if (lane === "arc-analysis") inputs.push({ ordinal: inputs.length, evidenceId: uuid(1), role: "geometry-solution", artifact: geometryArtifact });
  }
  if (lane === "scene-geometry") for (const name of ["solver-details.json", "sensitivity.json", "features.npz", "matches.npz"]) put(name, {});
  if (lane === "arc-analysis") { data.path.sourceGeometrySha256 = geometryArtifact.sha256; data.trajectory.sourceGeometrySha256 = geometryArtifact.sha256; put("path-analysis.json", data.path); put("trajectory.json", data.trajectory); }
  active.spec = { id: uuid(50), caseId: uuid(2), analyzer: { id: lane }, inputs, parameters: { policy: data.policy, ...(lane === "frame-selection" ? { frames: data.frames } : lane === "scene-geometry" ? { selectionSha256: selection.sha256 } : { geometrySha256: geometryArtifact.sha256 }), ...data.parameters } };
  const outputs = active.derivations.map(d => d.output);
  active.receipt = { id: uuid(70), caseId: uuid(2), experimentId: uuid(50), attemptId: uuid(60), analyzer: { id: lane }, completion: "complete", outputs };
  return { ...active, data, outputs, validate: () => validateGeometryOutputs(active.spec, uuid(60), outputs) };
}
const rejects = async state => assert.rejects(state.validate, error => error instanceof Error && /Geometry|geometry|Selection|selection|Trajectory|trajectory|Frame|frame|Path|path|source|Source/.test(error.message));

test("frame selection retains a complete frozen identity and exact presentation order", async () => {
  await setup("frame-selection").validate();
  // The arrival order is not a video's presentation order: comparison uses exact
  // rational PTS, not rounded Number timestamps above the safe integer range.
  await setup("frame-selection", d => { d.frames.reverse(); }).validate();
});

test("sealed geometry viewer resolves only exact native/proxy ancestry and selected candidate records", async () => {
  const state = setup(); await state.validate(); const view = await readGeometryView(state.receipt.id);
  assert.equal(view.geometry.frames.length, 3); assert.equal(view.pathAnalysis, null);
  assert.equal(view.artifactUrls[sha("4")], `/api/forensics/artifacts/${uuid(30)}?caseId=${uuid(2)}&display=png`);
  assert.equal(view.geometry.frames[0].pts, "9007199254740993");
});
test("arc view accepts matching exact pose and timestamp lineage including explicit registration gaps", async () => {
  const state = setup("arc-analysis"); await state.validate(); const view = await readGeometryView(state.receipt.id);
  assert.equal(view.trajectory.registrationGaps[0].frameId, state.data.geometry.frames[1].id);
  assert.equal(view.pathAnalysis.observed[0].pts, state.data.geometry.frames[0].pts);
});
test("zero recovered cameras retain every registration gap and an insufficient path without invented poses", async () => {
  const noPoses = d => {
    for (const frame of d.geometry.frames) {
      frame.camera = null;
      frame.features.forEach(feature => { feature.pointId = null; feature.reprojectionErrorPx = null; });
      if (frame.state !== "rejected") { frame.state = "unregistered"; frame.reasons = ["Static images do not establish recoverable camera translation"]; }
    }
    d.geometry.points = [];
    Object.assign(d.geometry.support, { connectedComponents: 0, medianTriangulationAngleDegrees: null, staticSceneSupport: "insufficient" });
    d.path = pathFixture(d.geometry);
    d.path.classification.candidate = "insufficient-evidence";
    d.path.models.line = null;
    d.path.metrics.registrationFraction = 0;
    d.trajectory = trajectoryFixture(d.geometry);
    d.trajectory.metrics = structuredClone(d.path.metrics);
    d.trajectory.rotations = structuredClone(d.path.rotations);
  };
  const state = setup("arc-analysis", noPoses);
  await state.validate();
  const view = await readGeometryView(state.receipt.id);
  assert.deepEqual(view.trajectory.registeredFrames, []);
  assert.equal(view.trajectory.registrationGaps.length, 3);
  assert.deepEqual(view.trajectory.translationGaps, state.data.geometry.frames.map(frame => frame.id));
  assert.ok(view.pathAnalysis.observed.every(frame => frame.center === null && frame.worldToCameraR === null && !frame.registered));
  assert.equal(view.pathAnalysis.classification.label, "insufficient-evidence");
  await rejects(setup("arc-analysis", d => { noPoses(d); d.path.observed[0].center = [0, 0, 0]; }));
});
test("selection refuses duplicated top-level chronology contradicting the frozen policy", async () => {
  await rejects(setup("frame-selection", d => { d.selected.sourceMode = "unordered-images"; }));
});
test("selection preserves frozen candidate order rather than accepting an identity-equivalent permutation", async () => {
  await rejects(setup("frame-selection", d => { d.selected.frames.reverse(); }));
});
test("geometry requires the parameter-bound selection SHA, even with a valid different selection input", async () => {
  await rejects(setup("scene-geometry", d => { d.parameters.selectionSha256 = sha("e"); }));
});
test("geometry refuses reordered source candidates, revived exclusions and foreign native input bytes", async () => {
  await rejects(setup("scene-geometry", d => { d.geometry.frames.reverse(); d.geometry.frames.forEach((f, i) => { f.ordering = i; }); }));
  await rejects(setup("scene-geometry", d => { const f = d.geometry.frames[1]; f.state = "unregistered"; f.reasons = ["Different decision"]; }));
  const state = setup(); state.spec.inputs = state.spec.inputs.filter(i => i.artifact.id !== uuid(20)); await rejects(state);
});
test("path observed poses, rational timestamps, registration and support must match bound geometry", async () => {
  await rejects(setup("arc-analysis", d => { d.path.observed[0].center = [99, 0, 0]; }));
  await rejects(setup("arc-analysis", d => { d.path.observed[0].pts = "9007199254740994"; }));
  await rejects(setup("arc-analysis", d => { d.path.support.connectedComponents = 2; }));
});
test("trajectory cannot demote a registered source into a forged gap or alter pose support", async () => {
  await rejects(setup("arc-analysis", d => {
    const removed = d.trajectory.registeredFrames.shift();
    d.trajectory.registrationGaps.push({ frameId: removed.frameId, ordering: removed.ordering, state: "unregistered", reasons: ["Forged omission"] });
    d.trajectory.translationGaps.push(removed.frameId);
  }));
  await rejects(setup("arc-analysis", d => { d.trajectory.registeredFrames[0].support.trackCount = 999; }));
});
test("geometry named outputs must belong to the receipt, with duplicate output identity refused", async () => {
  const state = setup(); state.outputs.splice(state.outputs.findIndex(o => state.derivations.find(d => d.output.id === o.id)?.outputName === "geometry.json"), 1); await rejects(state);
  const second = setup(); second.derivations.push({ ...second.derivations.find(d => d.outputName === "geometry.json"), id: uuid(999) }); await rejects(second);
});

test("selection SHA and recovered-support regressions reach the protected operation when each guard is deliberately removed", async () => {
  const { readFile } = await import("node:fs/promises"), ts = (await import("typescript")).default;
  const source = await readFile(new URL("../lib/forensics/geometry-read-server.ts", import.meta.url), "utf8");
  const dependencies = {
    "server-only": {}, "./contracts": await import("@/lib/forensics/contracts"), "./canonical": await import("@/lib/forensics/canonical"),
    "./storage": await import("@/lib/forensics/storage"), "./store": await import("@/lib/forensics/store"), "./geometry-types": await import("@/lib/forensics/geometry-types"),
    "./incremental-geometry-types": await import("@/lib/forensics/incremental-geometry-types"),
  };
  for (const [expression, lane, mutate] of [
    ["selectedArtifact.sha256 !== spec.parameters.selectionSha256", "scene-geometry", d => { d.parameters.selectionSha256 = sha("e"); }],
    ["!same(pathAnalysis.support, geometry.support)", "arc-analysis", d => { d.path.support.connectedComponents = 2; }],
  ]) {
    const changed = source.replace(expression, "false"); assert.notEqual(changed, source, "mutation must remove exactly the authority guard under test");
    const compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const exports = {};
    new Function("require", "exports", compiled.outputText)(name => { assert.ok(name in dependencies, `unexpected dependency ${name}`); return dependencies[name]; }, exports);
    const state = setup(lane, mutate); await rejects(state);
    await exports.validateGeometryOutputs(state.spec, uuid(60), state.outputs);
  }
});

test("an F4 scene-geometry receipt opens as a scene-workspace source: registered frames on their cameras, the rejected frame with its reason, each point sampled where a frame observed it", async () => {
  const state = setup(), frames = state.data.geometry.frames;
  Object.assign(active.receipt, { sealedAt: "2026-12-10T00:00:00.000Z", receiptSha256: sha("1"), specSha256: sha("2"), environmentSha256: sha("3"), analyzer: { id: "scene-geometry", implementationSha256: sha("4") } });
  const source = await readCaseReconstructionSource(uuid(2), state.receipt.id);
  assert.equal(source.method, "scene-geometry");
  assert.deepEqual(source.photos.map(p => [p.outcome, p.reasons]), [["registered", []], ["rejected", ["Insufficient static-scene feature support"]], ["registered", []]]);
  assert.equal(source.photos[0].url, `/api/forensics/artifacts/${uuid(30)}?caseId=${uuid(2)}&display=png`, "the thumbnail is the frame's display proxy");
  assert.equal(source.models.length, 1);
  const [model] = source.models;
  assert.deepEqual(model.cameras.map(c => [c.frameId, c.fx, c.cx, c.cy, c.center]), [[frames[0].id, 100, 100, 50, [0, 0, 0]], [frames[2].id, 100, 100, 50, [2, 0, 0]]]);
  assert.deepEqual([model.points.positions, model.points.trackLengths, model.points.recordedRgb, model.points.samplePhoto, model.points.sampleXY], [[1, 1, 5], [2], [10, 20, 30], [0], [50, 20]]);
  assert.equal(source.identity.receiptId, state.receipt.id);
  assert.equal(parseReconstructionSource(JSON.parse(JSON.stringify(source))).models[0].cameras.length, 2, "the client boundary accepts the F4 source");
  await assert.rejects(readCaseReconstructionSource(uuid(3), state.receipt.id), error => error.status === 404, "another case does not open this receipt");
});
