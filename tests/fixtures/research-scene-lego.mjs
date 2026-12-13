// A synthetic stand-in for the retained LEGO 30K scene record: the exact contract the route serves
// (400 cameras, the registered checkpoint identity), generated here. No archive byte is read or copied.
const hex = n => n.toString(16).padStart(64, "0");
const SPLITS = [["train", 100], ["validation", 100], ["test", 200]];

/** OpenCV world-to-camera for a camera at `center` looking at the origin with Z up. */
function lookAtOrigin(center) {
  const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = norm(center.map(x => -x)), x = norm(cross(z, [0, 0, 1])), y = cross(z, x);
  const t = [x, y, z].map(r => -(r[0] * center[0] + r[1] * center[1] + r[2] * center[2]));
  return [...x, t[0], ...y, t[1], ...z, t[2], 0, 0, 0, 1];
}
const image = (id, kind, n) => ({ url: `/api/forensics/research-scenes/lego-30k/assets/${encodeURIComponent(id)}/${kind}`, sha256: hex(n), byteLength: 1000 + n, role: kind === "original" ? "source" : kind });

export function syntheticLegoScene({ heldOutExcludedFromTraining = true } = {}) {
  let n = 1;
  const cameras = SPLITS.flatMap(([split, count]) => Array.from({ length: count }, (_, i) => {
    const id = `${split}:r_${i}`, angle = (i / count) * Math.PI * 2, center = [4 * Math.cos(angle), 4 * Math.sin(angle), 1.5 + (split === "test" ? 1 : 0)];
    const camera = { id, split, label: `${split.toUpperCase()} r_${i}`, width: 800, height: 800, K: [1111, 0, 400, 0, 1111, 400, 0, 0, 1], w2c: lookAtOrigin(center), metadataSha256: hex(n++), source: image(id, "original", n++) };
    if (i < 4) camera.retained = Object.fromEntries(["prediction", "residual", "depth", "alpha"].map(kind => [kind, image(id, kind, n++)]));
    if (split === "test" || i < 8) camera.measurement = { ssim: .98, psnrDb: 34.5, nMAE: .008, pixelCount: 640000, iteration: 30000, evaluationSha256: hex(9001), name: id, scope: "historical-per-camera" };
    return camera;
  }));
  return {
    schema: "forensic-research-scene/v1", id: "lego-30k", label: "LEGO 30K research reconstruction", sourceRole: "SYNTHETIC_SOURCE", modelRole: "RESEARCH_RECONSTRUCTION",
    qualification: "UNQUALIFIED", uncertainty: "UNKNOWN",
    checkpoint: { sha256: "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30", byteLength: 67567109, count: 286285, shDegree: 3, step: 30000 },
    configuration: { sha256: hex(9002), value: {} }, cameras,
    navigation: { enabled: false, reason: "Research rendering is disabled until controlled deployment and explicit activation.", center: [0, 0, 0],
      limits: { yaw: Math.PI, pitch: 1.5, roll: Math.PI, pan: 1.5, zoomMin: .5, zoomMax: 2, width: 512, height: 512, debounceMs: 400 } },
    renderer: { id: "reference", sourceSha256: hex(9003), gsplatVersion: "1.6.0", shDegree: 3 },
    provenance: { archive: "synthetic-test-archive", bindingSha256: hex(9004), cameraConvention: "OpenCV world-to-camera, row-major.", imageTreatment: "RGBA over white.", producerFiles: {},
      historicalApplicationReceipt: null, heldOutExcludedFromTraining, heldOutPolicy: "held-out is evaluated only after the last step" },
    evaluation: { sha256: hex(9001), iteration: 30000, train: { n: 8, ssim: .99, psnrDb: 39, nMAE: .003 }, validation: { n: 8, ssim: .98, psnrDb: 36.4, nMAE: .005 }, test: { n: 200, ssim: .98, psnrDb: 34.3, nMAE: .008 } },
    limitations: ["Synthetic-source appearance reconstruction; not verified physical geometry."],
  };
}
