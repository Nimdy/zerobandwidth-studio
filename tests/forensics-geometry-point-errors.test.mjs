import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { parseGeometryArtifact } from "@/lib/forensics/geometry-types";

// The pinned geometry environment supplies NumPy; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

// The production exporter functions, loaded from geometry_child.py by name (as the other F4 tests do, so
// pycolmap is not needed). The reconstruction is duck-typed, but the stored errors it carries are exactly
// what COLMAP 3.13 stores (forensics-server/tests/test_geometry_point_errors.py measures them with pycolmap),
// and the exported rows go through the child's own finite-JSON writer before the real TypeScript validator.
const EXPORT = String.raw`
import ast, hashlib, json, math, sys, types
import numpy as np
tree = ast.parse(open('forensics-server/geometry_child.py').read())
names = {'clean', 'encoded', 'stored_point_error', 'sparse_points', 'record_point_exclusions'}
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in names
         or isinstance(n, ast.Assign) and any(getattr(t, 'id', None) in ('MEASUREMENT_BOUND', 'POINT_EXCLUSION_RULE') for t in n.targets)]
space = {'np': np, 'math': math, 'json': json, 'hashlib': hashlib}
exec(compile(ast.Module(body=nodes, type_ignores=[]), 'geometry_child.py', 'exec'), space)
SENTINEL = math.sqrt(sys.float_info.max)

class Pose:
    def __init__(self, t): self.t = np.asarray(t, float)
    def __mul__(self, xyz): return np.asarray(xyz, float) + self.t
class Camera:
    def img_from_cam(self, p): return None if p[2] <= 0 else np.array([50*p[0]/p[2] + 32, 50*p[1]/p[2] + 24])
centers = {1: np.zeros(3), 2: np.array([1., 0, 0])}
images = {i: types.SimpleNamespace(camera_id=i, cam_from_world=(lambda c=c: Pose(-c)), projection_center=(lambda c=c: c),
                                    points2D=[types.SimpleNamespace(xy=np.array([4. + 5*k, 6. + 3*k])) for k in range(10)]) for i, c in centers.items()}
# id: stored error, position. Every point is observed as feature k=id-1 in both images.
stored = {1: (0.7310585786300049, (0, 0, 5)), 2: (1e15, (0, .5, 5)), 3: (0., (0, -.5, 5)),
          4: (SENTINEL, (.5, 0, -5)), 5: (math.nextafter(1e15, math.inf), (.2, 0, 5)), 6: (math.nan, (.3, 0, 5)),
          7: (math.inf, (.4, 0, 5)), 8: (-math.inf, (.6, 0, 5)), 9: (-1., (.7, 0, 5)),
          10: (SENTINEL/2, (0, 0, 12))}  # 10: projectable here, carrying what COLMAP stores when one of two observers is behind it
points = {pid: types.SimpleNamespace(error=e, xyz=np.array(xyz, float), track=types.SimpleNamespace(
    elements=[types.SimpleNamespace(image_id=i, point2D_idx=pid - 1) for i in (1, 2)])) for pid, (e, xyz) in stored.items()}
rec = types.SimpleNamespace(points3D=points, images=images, cameras={1: Camera(), 2: Camera()})
observations, angles, rows, excluded = space['sparse_points'](rec, {1, 2})
result, details = {'diagnostics': ['Recovered 2/2 cameras']}, {}
space['record_point_exclusions'](result, details, excluded)
sys.stdout.write(space['encoded']({'rows': rows, 'observations': [[i, k, pid, e] for (i, k), (pid, e) in observations.items()],
    'angles': len(angles), 'details': details, 'diagnostics': result['diagnostics'],
    'features': {str(i): [im.points2D[k].xy for k in range(10)] for i, im in images.items()}}).decode())
`;

function exported() {
  const result = spawnSync(python, ["-I", "-B", "-c", EXPORT], { encoding: "utf8", timeout: 60_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" } });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** A complete forensic-geometry/v1 document around the exporter's rows and links. */
function artifact(out) {
  const links = new Map(out.observations.map(([image, index, pointId, error]) => [`${image}:${index}`, { pointId, error }]));
  const frames = [1, 2].map((image, ordering) => {
    const id = `${uuid(10)}:${ordering}`, center = image === 1 ? [0, 0, 0] : [1, 0, 0];
    const source = { id, sourceEvidenceId: uuid(1), receiptId: uuid(10), streamIndex: 0, decodedOrdinal: ordering, pts: null, timeBaseNumerator: null, timeBaseDenominator: null,
      nativeSha256: String(image).repeat(64), displaySha256: String(image + 4).repeat(64), nativeArtifactId: uuid(20 + image), displayArtifactId: uuid(30 + image),
      width: 64, height: 48, bitDepth: 8, nativePixelFormat: "rgb24", decoderBuild: "a".repeat(64), conversionPath: ["rgb24"], displayConversion: ["png"], statistics: {}, inputOrder: ordering };
    return { id, sourceEvidenceId: uuid(1), streamIndex: 0, decodedOrdinal: ordering, pts: null, timeBaseNumerator: null, timeBaseDenominator: null,
      nativeSha256: source.nativeSha256, displayProxySha256: source.displaySha256, width: 64, height: 48, ordering, state: "registered", reasons: [],
      camera: { model: "PINHOLE", params: [50, 50, 32, 24], intrinsicsSource: { status: "assumed", source: "fixture", uncertainty: "fixture" }, worldToCameraR: identity,
        worldToCameraT: center.map(v => -v || 0), center, trackCount: 0, reprojectionRmsPx: null },
      features: out.features[image].map((xy, index) => { const link = links.get(`${image}:${index}`); return { id: String(index), xy, scale: 1, orientation: 0, pointId: link?.pointId ?? null, reprojectionErrorPx: link?.error ?? null }; }),
      sourceIdentity: source };
  });
  return { schema: "forensic-geometry/v1", coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" },
    chronology: "unordered", support: { connectedComponents: 1, medianTriangulationAngleDegrees: 5, rotationOnly: false, staticSceneSupport: "supported", intrinsicsStable: null, degeneracies: [] },
    frames, points: structuredClone(out.rows), pairs: [], diagnostics: out.diagnostics, limitations: ["fixture"] };
}

test("an invalid stored COLMAP point error omits the point and its links, keeps valid errors exactly, and the document adopts", () => {
  const out = exported(), geometry = parseGeometryArtifact(artifact(out));
  assert.deepEqual(geometry.points.map(p => [p.id, p.reprojectionErrorPx]), [["1", 0.7310585786300049], ["2", 1e15], ["3", 0]], "valid stored errors pass through unchanged, the bound itself included");
  assert.deepEqual(out.details.pointExclusions.points.map(p => [p.id, p.reason, p.storedError, p.trackLength]), [
    ["4", "exceeds-bound", "1.3407807929942596e+154", 2], ["5", "exceeds-bound", "1000000000000000.1", 2], ["6", "non-finite", "nan", 2],
    ["7", "non-finite", "inf", 2], ["8", "non-finite", "-inf", 2], ["9", "negative", "-1.0", 2], ["10", "exceeds-bound", "6.703903964971298e+153", 2]]);
  assert.equal(out.details.pointExclusions.count, 7);
  assert.equal(out.details.pointExclusions.boundPx, 1e15);
  assert.ok(out.details.pointExclusions.points.every(p => typeof p.storedError === "string"), "the stored value is recorded as text, never as a measurement");
  assert.match(out.diagnostics.at(-1), /^Excluded 7 reconstructed point\(s\) whose stored COLMAP reprojection error is not a valid measurement/);
  const linked = geometry.frames.flatMap(f => f.features).filter(f => f.pointId !== null);
  assert.deepEqual([...new Set(linked.map(f => f.pointId))].sort(), ["1", "2", "3"], "no feature refers to an omitted point");
  assert.equal(linked.length, 6, "both observations of each kept point, and none of point 10's, though both images project it");
  assert.equal(out.angles, 3, "rays come only from kept points");
  for (const feature of geometry.frames.flatMap(f => f.features)) assert.equal(feature.pointId === null, feature.reprojectionErrorPx === null);
});

test("the real validator still refuses what the qualified exporter emitted, and any dangling or negative point measurement", () => {
  const out = exported();
  // b8c95b6f wrote float(point.error) for every point: here, point 4's sentinel.
  const sentinel = artifact(out); sentinel.points.push({ id: "4", xyz: [0.5, 0, -5], rgb: null, trackLength: 2, reprojectionErrorPx: 1.3407807929942596e154, flags: [] });
  assert.throws(() => parseGeometryArtifact(sentinel), /non-finite or out-of-bounds measurement/);
  // ...and linked image 1's projectable observation of point 10 to it.
  const dangling = artifact(out); dangling.frames[0].features[9] = { ...dangling.frames[0].features[9], pointId: "10", reprojectionErrorPx: 0 };
  assert.throws(() => parseGeometryArtifact(dangling), /feature refers to absent point/);
  const negative = artifact(out); negative.points[0] = { ...negative.points[0], reprojectionErrorPx: -1 };
  assert.throws(() => parseGeometryArtifact(negative), /non-finite or out-of-bounds measurement/);
});
