import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraCenter, worldToCamera, cameraToWorld, cameraFrustum, projectGeometryPoint, geometryBounds } from "@/lib/forensics/geometry-types";

const near = (a, b) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-10, `${a} != ${b}`));
test("geometry uses world-to-camera R,t and derives camera center rather than treating translation as position", () => {
  const rotation = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], translation = [2, -3, 5];
  near(cameraCenter(rotation, translation), [5, 3, -2]);
  near(worldToCamera(cameraCenter(rotation, translation), rotation, translation), [0, 0, 0]);
  for (const point of [[0, 0, 0], [10, -4, 8], [-1, 2, -3]]) near(cameraToWorld(worldToCamera(point, rotation, translation), rotation, translation), point);
  const corners = cameraFrustum(rotation, translation, [100, 100], [50, 40], 100, 80, 2);
  near(worldToCamera(corners[0], rotation, translation), [-1, -0.8, 2]);
  near(worldToCamera(corners[2], rotation, translation), [1, 0.8, 2]);
});
test("viewer orbit rotates depth into screen position while pan and zoom change only the view", () => {
  const orbit = { yaw: 0, pitch: 0, zoom: 1, pan: [0, 0] }, point = [0, 0, 2];
  const front = projectGeometryPoint(point, [0, 0, 0], 2, orbit);
  const side = projectGeometryPoint(point, [0, 0, 0], 2, { ...orbit, yaw: Math.PI / 2 });
  assert.ok(side[0] > front[0] + 100);
  near(projectGeometryPoint(point, [0, 0, 0], 2, { ...orbit, pan: [20, -10] }), [front[0] + 20, front[1] - 10, front[2]]);
  assert.deepEqual(point, [0, 0, 2]);
  assert.deepEqual(geometryBounds([]), { center: [0, 0, 0], radius: 1 });
  assert.equal(geometryBounds([[1, 2, 3], [1, 2, 3]]).radius, 1);
});

import { parseGeometryArtifact, parsePathAnalysisArtifact, parseCameraTrajectoryArtifact } from "@/lib/forensics/geometry-types";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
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
function propsFor(geometry = fixture()) { return { geometry, geometrySha256: sha("f"), pathAnalysis: pathFixture(geometry), trajectory: trajectoryFixture(geometry), artifactUrls: Object.fromEntries(geometry.frames.map(f => [f.displayProxySha256, `/api/forensics/artifacts/${f.sourceIdentity.displayArtifactId}?caseId=${uuid(2)}`])) }; }
const nodeWith = (tree, label) => { const nodes = renderedNodes(tree, node => node.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
async function viewer(props = propsFor()) { const runtime = await componentRuntime({ clientModules: ["@/components/rnd/forensics/geometry-viewer"] }); const { GeometryViewer } = await runtime.load("@/components/rnd/forensics/geometry-viewer"); return { runtime, props, render: () => runtime.render(GeometryViewer, props) }; }

test("geometry runtime boundary preserves exact time and native/display identities without accepting nonfinite or invented poses", () => {
  const source = fixture(), value = parseGeometryArtifact(source);
  assert.notEqual(value, source); assert.equal(value.frames[0].pts, "9007199254740993");
  for (const [name, change] of [
    ["NaN", g => { g.points[0].xyz[0] = NaN; }], ["infinity", g => { g.frames[0].features[0].xy[1] = Infinity; }],
    ["string measurement", g => { g.points[0].reprojectionErrorPx = "0.2"; }], ["reflection", g => { g.frames[0].camera.worldToCameraR = [[-1, 0, 0], [0, 1, 0], [0, 0, 1]]; }],
    ["translation mistaken for center", g => { g.frames[2].camera.center = [-2, 0, 0]; }], ["borrowed native bytes", g => { g.frames[0].nativeSha256 = sha("b"); }],
    ["lost exact PTS", g => { g.frames[0].pts = 9007199254740993; }], ["unknown field", g => { g.metricScale = "metres"; }],
    ["missing feature", g => { g.pairs[0].matches[0].featureA = "missing"; }], ["missing point", g => { g.frames[0].features[0].pointId = "missing"; }],
    ["fake rejected pose", g => { g.frames[1].camera = structuredClone(g.frames[0].camera); }], ["unexplained rejection", g => { g.frames[1].reasons = []; }],
    ["invented partial rotation-only translation", g => { g.frames[0].camera.center = null; }], ["oversized scope", g => { g.frames = Array(65).fill(g.frames[0]); }],
  ]) { const broken = structuredClone(source); change(broken); assert.throws(() => parseGeometryArtifact(broken), undefined, name); }
});
test("path and first-class trajectory preserve all source gaps, orientations and rational times", () => {
  const geometry = fixture(), path = pathFixture(geometry), trajectory = trajectoryFixture(geometry);
  assert.equal(parsePathAnalysisArtifact(path).observed[0].pts, "9007199254740993");
  assert.equal(parseCameraTrajectoryArtifact(trajectory).registrationGaps.length, 1);
  for (const change of [t => { t.translationGaps = []; }, t => { t.registrationGaps = []; }, t => { t.registeredFrames[1].center = [-2, 0, 0]; }, t => { t.scaleStatus.mode = "meters"; }, t => { t.registeredFrames[0].pts = 1.5; }]) { const t = structuredClone(trajectory); change(t); assert.throws(() => parseCameraTrajectoryArtifact(t)); }
  const missing = structuredClone(path); missing.observed.pop(); assert.throws(() => parsePathAnalysisArtifact(missing));
  const unordered = structuredClone(path); unordered.chronology = "unordered"; unordered.classification.label = "arc-like"; assert.throws(() => parsePathAnalysisArtifact(unordered));
  const fakeTiming = structuredClone(path); fakeTiming.chronology = "ordered"; assert.throws(() => parsePathAnalysisArtifact(fakeTiming));
});
test("actual geometry viewer scrubs exact source pixels and PTS, selects cameras, and visibly transforms 3D points", async () => {
  const v = await viewer(); let tree = v.render();
  assert.equal(renderedNodes(nodeWith(tree, "Exact source frame display proxy"), n => n.type === "image")[0].props.href, v.props.artifactUrls[sha("4")]);
  assert.match(renderedText(tree), /9007199254740993 × 1\/90000/);
  const point = () => renderedNodes(tree, n => n.props["data-point-id"] === "p1")[0].props;
  const before = [point().cx, point().cy]; await clickRendered(renderedButton(tree, "Orbit right")); tree = v.render(); assert.notDeepEqual([point().cx, point().cy], before);
  await clickRendered(renderedButton(tree, "Reset view")); tree = v.render(); assert.deepEqual([point().cx, point().cy], before);
  await clickRendered(renderedButton(tree, "Pan right")); tree = v.render(); near([point().cx, point().cy], [before[0] + 24, before[1]]);
  nodeWith(tree, "Geometry frame timeline").props.onChange({ target: { value: "1" } }); tree = v.render();
  assert.match(renderedText(tree), /Insufficient static-scene feature support/);
  assert.equal(renderedNodes(nodeWith(tree, "Exact source frame display proxy"), n => n.type === "image")[0].props.href, v.props.artifactUrls[sha("5")]);
  const camera = nodeWith(tree, `Select camera 3: ${v.props.geometry.frames[2].id}`); camera.props.onClick(); tree = v.render();
  assert.equal(nodeWith(tree, "Selected geometry frame").props.value, v.props.geometry.frames[2].id);
  assert.match(renderedText(tree), /9007199254740999 × 1\/90000/);
  // A rejected middle frame breaks both observed path segments; the fitted line remains explicitly separate.
  assert.equal(renderedNodes(tree, n => n.type === "line" && n.props.markerEnd).length, 0);
  assert.equal(renderedNodes(tree, n => n.props["data-fit"] === "line").length, 1);
  v.runtime.dispose();
});
test("correspondence filter executes, letterboxing preserves aspect ratio, and features link to sparse points", async () => {
  const v = await viewer(); let tree = v.render(), pairs = nodeWith(tree, "Matched source frame pixels");
  const images = renderedNodes(pairs, n => n.type === "image"); assert.equal(images[0].props.width / images[0].props.height, 2); assert.equal(images[0].props.y, 80);
  const firstLine = renderedNodes(pairs, n => n.props["data-match-state"] === "inlier")[0]; near([firstLine.props.x1, firstLine.props.y1], [120, 128]);
  nodeWith(tree, "Match state filter").props.onChange({ target: { value: "rejected" } }); tree = v.render();
  const matches = renderedNodes(tree, n => n.props["data-match-state"]); assert.equal(matches.length, 1); assert.equal(matches[0].props["data-match-state"], "rejected");
  const featureLabel = renderedNodes(tree, n => n.type === "label" && renderedText(n).trim() === "Source features")[0]; renderedNodes(featureLabel, n => n.type === "input")[0].props.onChange({ target: { checked: true } }); tree = v.render();
  assert.equal(renderedNodes(nodeWith(tree, "Exact source frame display proxy"), n => n.type === "circle").length, 2);
  nodeWith(tree, "Inspect feature ID").props.onChange({ target: { value: "f1" } }); tree = v.render();
  assert.equal(renderedNodes(tree, n => n.props["data-point-id"] === "p1")[0].props.r, 5); assert.match(renderedText(tree), /Feature f1 → point p1/);
  v.runtime.dispose();
});
test("viewer refuses a foreign path hash and wrong source pose rather than displaying authoritative-looking overlays", async () => {
  for (const change of [p => { p.pathAnalysis.sourceGeometrySha256 = sha("e"); }, p => { p.pathAnalysis.observed[0].center = [1, 0, 0]; }, p => { p.trajectory.sourceGeometrySha256 = sha("e"); }]) {
    const props = propsFor(); change(props); const v = await viewer(props), tree = v.render();
    assert.equal(renderedNodes(tree, n => n.props.role === "alert").length, 1); assert.equal(renderedNodes(tree, n => n.type === "image").length, 0); v.runtime.dispose();
  }
});
test("viewer displays no substituted image when hash-bound URLs are absent or external", async () => {
  const props = propsFor(); props.artifactUrls = { [sha("4")]: "https://example.invalid/foreign.png" }; const v = await viewer(props), tree = v.render();
  assert.equal(renderedNodes(tree, n => n.type === "image").length, 0); assert.match(renderedText(tree), /exact display proxy is not in the supplied verified artifact links/); v.runtime.dispose();
});
test("unordered photos have no time arrows or fabricated seconds and rotation-only poses have no fake centers", async () => {
  const geometry = fixture(); geometry.chronology = "unordered";
  for (const frame of geometry.frames) { frame.pts = null; frame.timeBaseNumerator = null; frame.timeBaseDenominator = null; if (frame.camera) { frame.camera.worldToCameraT = null; frame.camera.center = null; } }
  geometry.support.rotationOnly = true;
  const props = propsFor(geometry); props.pathAnalysis = null; const v = await viewer(props), tree = v.render();
  assert.match(renderedText(tree), /capture time not established/); assert.match(renderedText(tree), /0\s+retained candidate camera centers/);
  assert.equal(renderedNodes(tree, n => n.type === "line" && n.props.markerEnd).length, 0); assert.equal(renderedNodes(tree, n => String(n.props["aria-label"]).startsWith("Select camera")).length, 0); v.runtime.dispose();
});

test("diagnostic display controls change only projection, visible layers, and the exact selected source", async () => {
  const geometry = fixture();
  geometry.points.push(...Array.from({ length: 599 }, (_, index) => ({ ...structuredClone(geometry.points[0]), id: `q${index}`, xyz: [index / 50, 2, 4] })));
  geometry.pairs.push({ ...structuredClone(geometry.pairs[0]), frameB: geometry.frames[1].id });
  const v = await viewer(propsFor(geometry)); let tree = v.render();
  const screen = () => { const p = renderedNodes(tree, n => n.props["data-point-id"] === "p1")[0].props; return [p.cx, p.cy]; };
  const toggle = (name, checked) => { const label = renderedNodes(tree, n => n.type === "label" && renderedText(n).trim() === name)[0]; assert.ok(label, name); renderedNodes(label, n => n.type === "input")[0].props.onChange({ target: { checked } }); tree = v.render(); };
  for (const name of ["Orbit left", "Orbit right", "Orbit up", "Orbit down", "Pan left", "Pan right", "Pan up", "Pan down", "Zoom in", "Zoom out"]) {
    await clickRendered(renderedButton(tree, "Reset view")); tree = v.render(); const before = screen(); await clickRendered(renderedButton(tree, name)); tree = v.render(); assert.notDeepEqual(screen(), before, name);
  }
  await clickRendered(renderedButton(tree, "Reset view")); tree = v.render(); let before = screen();
  nodeWith(tree, "Sparse scene with recovered cameras").props.onKeyDown({ key: "ArrowLeft", preventDefault() {} }); tree = v.render(); assert.notDeepEqual(screen(), before);
  const svg = nodeWith(tree, "Sparse scene with recovered cameras"); let captured;
  svg.props.onPointerDown({ clientX: 10, clientY: 20, pointerId: 4, currentTarget: { setPointerCapture(id) { captured = id; } } });
  before = screen(); svg.props.onPointerMove({ clientX: 25, clientY: 30, shiftKey: true }); tree = v.render(); assert.equal(captured, 4); near(screen(), [before[0] + 15, before[1] + 10]);
  nodeWith(tree, "Sparse scene with recovered cameras").props.onPointerUp(); before = screen(); nodeWith(tree, "Sparse scene with recovered cameras").props.onPointerMove({ clientX: 100, clientY: 200, shiftKey: false }); tree = v.render(); assert.deepEqual(screen(), before);
  toggle("Fit cameras", true); assert.notDeepEqual(screen(), before);
  toggle("Sparse points", false); assert.equal(renderedNodes(tree, n => n.props["data-point-id"]).length, 0); toggle("Sparse points", true);
  nodeWith(tree, "Point display limit").props.onChange({ target: { value: "500" } }); tree = v.render(); assert.equal(renderedNodes(tree, n => n.props["data-point-id"]).length, 500); assert.equal(v.props.geometry.points.length, 600);
  toggle("Cameras", false); assert.equal(renderedNodes(tree, n => String(n.props["aria-label"]).startsWith("Select camera")).length, 0); toggle("Cameras", true);
  toggle("Line / arc fits", false); assert.equal(renderedNodes(tree, n => n.props["data-fit"]).length, 0); toggle("Line / arc fits", true);
  toggle("Reprojection colors", false); assert.equal(renderedNodes(tree, n => n.props["data-point-id"] === "p1")[0].props.fill, "rgb(10,20,30)");
  nodeWith(tree, "Selected geometry frame").props.onChange({ target: { value: geometry.frames[1].id } }); tree = v.render(); assert.equal(nodeWith(tree, "Selected geometry frame").props.value, geometry.frames[1].id);
  await clickRendered(renderedButton(tree, "View 3")); tree = v.render(); assert.equal(nodeWith(tree, "Selected geometry frame").props.value, geometry.frames[2].id);
  nodeWith(tree, "Geometry match pair").props.onChange({ target: { value: "1" } }); tree = v.render(); assert.equal(renderedNodes(nodeWith(tree, "Matched source frame pixels"), n => n.type === "image")[1].props.href, v.props.artifactUrls[geometry.frames[1].displayProxySha256]);
  v.runtime.dispose();
});

test("recorded ambiguity remains visible beside retained candidate geometry without changing or hiding its poses", async () => {
  const geometry = fixture(); geometry.support.degeneracies = ["calibration-homography-ambiguity"];
  const props = propsFor(geometry); props.pathAnalysis.classification = { candidate: "arc-like", label: "insufficient-evidence", status: "insufficient", reasons: ["Recorded degeneracy: calibration-homography-ambiguity"] };
  const v = await viewer(props); let tree = v.render();
  const retained = () => renderedNodes(tree, n => n.props["data-point-id"] || String(n.props["aria-label"]).startsWith("Select camera ")).map(n => ({ point: n.props["data-point-id"], camera: n.props["aria-label"], cx: n.props.cx, cy: n.props.cy }));
  const before = retained(); assert.equal(before.length, 3, "one sparse point and two retained camera poses remain inspectable");
  const support = nodeWith(tree, "Reconstruction support");
  assert.equal(renderedNodes(support, n => n.type === "li")[0].props.children, geometry.support.degeneracies[0]);
  assert.match(renderedText(support), /insufficient-evidence\s+·\s+insufficient/);
  assert.equal(renderedNodes(tree, n => n.type === "details" && renderedNodes(n, c => c.props["aria-label"] === "Reconstruction support").length > 0).length, 0, "the support evidence is visible without opening a details control");
  // A geometry-only receipt still exposes its recorded ambiguity, even before
  // any path analyzer has supplied a classification.
  props.pathAnalysis = null; tree = v.render();
  assert.equal(renderedNodes(nodeWith(tree, "Reconstruction support"), n => n.type === "li")[0].props.children, geometry.support.degeneracies[0]);
  assert.deepEqual(retained(), before);
  const clear = structuredClone(geometry); clear.support.degeneracies = []; props.geometry = clear; tree = v.render();
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Reconstruction support").length, 0, "no stale ambiguity is carried into a different supplied artifact");
  assert.deepEqual(retained(), before);
  v.runtime.dispose();
});
