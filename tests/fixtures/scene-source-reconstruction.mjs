/** A sealed scene-geometry-incremental reconstruction over seven sealed photographs, through the store's own adoption and
 * sealing, for the scene-workspace source tests (tests/forensics-scene-source.test.mjs,
 * tests/forensics-reconstruction-workspace-ui.test.mjs). No image is decoded and nothing runs on a GPU. */
import * as store from "@/lib/forensics/store";
import { normalizedPhotoFrame, resolveGeometryInputs } from "@/lib/forensics/geometry-inputs";
import { parseGeometryParameters } from "@/lib/forensics/geometry-parameters";
import { LEARNED_GEOMETRY_LABELS, LEARNED_GEOMETRY_ROLE, registeredLearnedGeometryParameters } from "@/lib/forensics/learned-geometry-parameters";
import { resolveLocalizeInputs } from "@/lib/forensics/reconstruction-inputs";
import { LOCALIZE_ROLES, RECONSTRUCTION_LABELS, RECONSTRUCTION_LEARNED_ROLES, RECONSTRUCTION_ROLES, registeredReconstructionParameters } from "@/lib/forensics/reconstruction-parameters";
import { hash, sealed, photoReceipt } from "./forensic-photo-receipts.mjs";

/* A synthetic scene-geometry-incremental record in the shape forensics-server/geometry_incremental.py writes, over seven
 * sealed photographs: frames 0–2 in the primary model (a ring of radius 4 around the origin), frames 3–4 in a second
 * model with its own gauge (radius 2), frame 5 not registered, frame 6 rejected. Frame 2 is flagged by the guard. */
export const K = { fx: 38.4, fy: 38.4, cx: 16, cy: 12 }, W = 32, H = 24;
const plain = v => v || 0;
function ring(degrees, radius) {
  const a = degrees * Math.PI / 180, c = plain(Math.cos(a)), s = plain(Math.sin(a));
  return { worldToCameraR: [[c, 0, plain(-s)], [0, 1, 0], [s, 0, c]], worldToCameraT: [0, 0, radius], center: [plain(-radius * s), 0, plain(-radius * c)] };
}
export const POSES = [ring(0, 4), ring(25, 4), ring(50, 4), ring(0, 2), ring(30, 2)];
const MODEL_OF = [0, 0, 0, 1, 1, null, null];
export const NOT_REGISTERED = "Not registered: last attempt (model 0) too few inliers";
export const REJECTED = "insufficient sharpness under declared threshold";
/** The analyzer's default (since c70d0d3f): COLMAP's single focal length, refined and labelled an estimate. */
export const CLAIM = "estimated by bundle adjustment from an assumed start, not a calibration";
/** Model 0 started at the declared thresholds; model 1 only after COLMAP's second relaxation step (inliers halved twice). */
export const INITIALIZATION = [{ relaxationStep: 0, relaxed: false, initMinNumInliers: 100, initMinTriAngleDegrees: 16 }, { relaxationStep: 2, relaxed: true, initMinNumInliers: 25, initMinTriAngleDegrees: 16 }];
export const GUARD_REASON = "no link with at least 30 shared 3D points within 60 degrees of viewing direction; strongest link: 3 points at 50.0 degrees";

export function incrementalRecord(params, mutate) {
  const frames = params.frames, ids = frames.map(f => f.id);
  const claim = { mode: "estimated", claim: CLAIM, status: "estimated", source: "focalLengthFactor 1.2 times the larger image dimension; centred principal point; one focal length shared by both axes (fx = fy) refined by bundle adjustment", uncertainty: "unknown", refined: true };
  const camera = i => ({ frameId: ids[i], model: "PINHOLE", params: [K.fx, K.fy, K.cx, K.cy], intrinsicsClaim: claim, ...POSES[i], observations: 4, reprojectionRmsPx: .4, registrationInliers: 60,
    guard: i === 2 ? { flagged: true, adequateLinks: 0, reason: GUARD_REASON, strongestLink: null } : { flagged: false, adequateLinks: 1, reason: null, strongestLink: null } });
  const point = (id, xyz, frameIdx) => ({ id, xyz, rgb: null, trackLength: frameIdx.length, reprojectionErrorPx: .3, flags: [], frameIds: frameIdx.map(i => ids[i]) });
  const model = (index, members, points) => ({ index, status: "kept", primary: index === 0, initialPair: [ids[members[0]], ids[members[1]]], registeredCount: members.length, registeredFrameIds: members.map(i => ids[i]),
    pointCount: points.length, reprojectionRmsPx: .4, medianTriangulationAngleDegrees: 12, maximumRelativeFocalChange: 0, guardFlaggedFrameIds: index === 0 ? [ids[2]] : [],
    cameras: members.map(camera), points, pointExclusions: { rule: "", count: 0, points: [] }, gauge: "model-local similarity gauge; not comparable with any other model",
    initialization: INITIALIZATION[index] });
  const outcome = i => MODEL_OF[i] === 0 ? { outcome: "registered-primary", models: [0], reason: null }
    : MODEL_OF[i] === 1 ? { outcome: "registered-other-model", models: [1], reason: "Registered in model 1, a separate component (own gauge)" }
    : i === 5 ? { outcome: "not-registered", models: [], reason: NOT_REGISTERED } : { outcome: "rejected", models: [], reason: `Rejected: ${REJECTED}` };
  const view = (f, i) => ({ id: f.id, sourceEvidenceId: f.sourceIdentity.sourceEvidenceId, streamIndex: 0, decodedOrdinal: 0, pts: null, timeBaseNumerator: null, timeBaseDenominator: null,
    nativeSha256: f.sourceIdentity.nativeSha256, displayProxySha256: f.sourceIdentity.displaySha256, width: W, height: H, ordering: i,
    state: MODEL_OF[i] === 0 ? "registered" : i === 6 ? "rejected" : "unregistered", reasons: MODEL_OF[i] === 0 ? [] : i === 6 ? [REJECTED] : [outcome(i).reason],
    camera: MODEL_OF[i] === 0 ? { model: "PINHOLE", params: [K.fx, K.fy, K.cx, K.cy], intrinsicsSource: { status: "estimated", source: claim.source, uncertainty: claim.uncertainty }, ...POSES[i], trackCount: 4, reprojectionRmsPx: .4 } : null,
    features: [], sourceIdentity: f.sourceIdentity });
  const record = {
    schema: "forensic-geometry-incremental/v1", method: "scene-geometry-incremental/v1", policy: params.policy,
    coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" },
    thresholds: { identity: "colmap-3.13-default/v1" }, intrinsics: { mode: "estimated", claims: {} },
    frames: frames.map((f, i) => ({ id: f.id, sourceKind: f.sourceKind, inputOrder: i, width: W, height: H, displaySha256: f.sourceIdentity.displaySha256, nativeSha256: f.sourceIdentity.nativeSha256,
      usable: i !== 6, rejectionReasons: i === 6 ? [REJECTED] : [], featureCount: i === 6 ? null : 300, ...outcome(i) })),
    matchGraph: { minInliers: 15, pairCount: 21, edgeCount: 4, components: [] },
    models: [
      model(0, [0, 1, 2], [point("1", [0, 0, 0], [0, 1, 2]), point("2", [.2, .1, 0], [0, 1, 2]), point("3", [-.3, 0, .2], [1, 2]), point("4", [.1, -.2, .1], [0, 2])]),
      model(1, [3, 4], [point("5", [0, 0, 0], [3, 4]), point("6", [.1, .1, .1], [3, 4])]),
    ],
    primaryModelIndex: 0, merge: { attempted: false, reason: "Models are separate components; nothing is merged." },
    attempts: [{ model: 0, phase: "initial-pair", frameIds: [ids[0], ids[1]], outcome: "registered", inliers: 60, visiblePoints: null, reason: null }],
    guard: { version: "wide-baseline-link-guard/v1", minSharedPoints: 30, maxViewAngleDegrees: 60, rule: "Flags are reported, never used to delete or move a camera.", flaggedFrameIds: [ids[2]] },
    summary: { inputFrames: 7, usableFrames: 6, modelCount: 2, keptModelCount: 2, registeredInPrimary: 3, registeredInAnyModel: 5, guardFlaggedCount: 1 },
    execution: { threads: 4, extractionThreads: 4, matchingWorkers: 4, mapperThreads: 1, determinism: "single-threaded mapper" },
    primaryView: { schema: "forensic-geometry/v1", coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" }, chronology: "unordered",
      frames: frames.map(view), points: [], pairs: [], support: { connectedComponents: 2, medianTriangulationAngleDegrees: 12, rotationOnly: false, staticSceneSupport: "insufficient", intrinsicsStable: true, degeneracies: [] },
      diagnostics: [], limitations: [] },
    diagnostics: [], limitations: ["No F5 camera authority."],
  };
  mutate?.(record);
  return record;
}

/** `again` re-runs the reconstruction in an existing fixture's case over the same photographs: a second, separate receipt. */
export async function reconstruction(title = "Workspace source", mutate, again) {
  const c = again?.case ?? store.createForensicCase({ title });
  const photos = again?.photos ?? []; if (!again) for (let i = 0; i < 7; i++) photos.push(await photoReceipt(c.id));
  const resolved = await resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.map(p => p.receipt.id), parseGeometryParameters("scene-geometry-incremental", undefined));
  const result = await sealed(c.id, "scene-geometry-incremental", { inputs: resolved.inputs, parameters: resolved.parameters, evidenceId: resolved.inputs[0].evidenceId, parents: resolved.inputs.map(i => i.artifact) }, [
    ["incremental-geometry.json", "analysis-report", Buffer.from(JSON.stringify(incrementalRecord(resolved.parameters, mutate)))],
    ["solver-details.json", "analysis-report", Buffer.from("{}")],
    ["matches.npz", "analysis-report", Buffer.from("npz fixture")],
  ]);
  return { case: c, photos, frames: resolved.parameters.frames, ...result };
}

/* ---------- A trained splat over that reconstruction ---------- */

/** The 62-field SH3 layout forensics-server/reference_reconstruction/incremental.py writes (PLY_PROPERTIES, ply_header). */
export const PLY_PROPERTIES = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", ...Array.from({ length: 45 }, (_, i) => `f_rest_${i}`),
  "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"];
export const plyHeader = count => Buffer.from(["ply", "format binary_little_endian 1.0", `element vertex ${count}`, ...PLY_PROPERTIES.map(p => `property float ${p}`), "end_header", ""].join("\n"), "ascii");
/** `count` Gaussians around the primary model's points; `nx` of the first carries a random tag so every fixture's bytes (and so
 * its content-addressed object) are its own. */
export function splatPly(count = 6, at = i => [Math.cos(i) * .3, Math.sin(i) * .2, (i % 3) * .1]) {
  const header = plyHeader(count), body = Buffer.alloc(count * PLY_PROPERTIES.length * 4), field = name => PLY_PROPERTIES.indexOf(name);
  for (let i = 0; i < count; i++) {
    const row = (name, value) => body.writeFloatLE(value, (i * PLY_PROPERTIES.length + field(name)) * 4);
    const [x, y, z] = at(i); row("x", x); row("y", y); row("z", z);
    row("f_dc_0", 1.2 * Math.cos(i)); row("f_dc_1", .4); row("f_dc_2", -.8 * Math.sin(i));
    row("opacity", 2); row("scale_0", Math.log(.06)); row("scale_1", Math.log(.06)); row("scale_2", Math.log(.03)); row("rot_0", 1);
  }
  body.writeFloatLE(Math.random(), field("nx") * 4);
  return Buffer.concat([header, body]);
}
const SMOKE = registeredReconstructionParameters("3dgs-smoke-synthetic-200/v1", "reconstruction-evaluation/v1");
/** A sealed scene-geometry-localize receipt against `r` (two held-back photographs: one registered at an estimated pose,
 * one failed), then a sealed gaussian-reconstruction receipt trained from `r`'s geometry record through the store's own
 * adoption and sealing. `change.report` edits the job's report, `change.ply` replaces the exported bytes. Nothing runs on a GPU.
 * The inputs are frozen in resolveReconstructionInputs' order; that resolver also requires the registered 160x120 training
 * resolution, which this 32x24 fixture does not have, so it is not called. */
export async function trainedSplat(r, change = {}) {
  const held = [await photoReceipt(r.case.id, { distinctPlanes: true }), await photoReceipt(r.case.id, { distinctPlanes: true })];
  const localize = await resolveLocalizeInputs(r.case.id, [r.receipt.id, ...held.map(p => p.receipt.id)], { version: "scene-geometry-localize/v1" });
  const queries = localize.inputs.filter(i => i.role === LOCALIZE_ROLES.query);
  const record = { schema: "forensic-localization/v1", method: "scene-geometry-localize/v1", model: { sha256: localize.inputs[0].artifact.sha256, sha256After: localize.inputs[0].artifact.sha256 }, modelMutated: false,
    frames: queries.map((q, i) => i === 0
      ? { displaySha256: q.artifact.sha256, status: "registered", reason: null, params: [K.fx, K.fy, K.cx, K.cy], worldToCameraR: POSES[1].worldToCameraR, worldToCameraT: POSES[1].worldToCameraT, width: W, height: H }
      : { displaySha256: q.artifact.sha256, status: "failed", reason: "Not registered: too few inliers against the frozen model", params: null, worldToCameraR: null, worldToCameraT: null, width: W, height: H }) };
  const loc = await sealed(r.case.id, "scene-geometry-localize", { inputs: localize.inputs, parameters: localize.parameters, evidenceId: localize.inputs[0].evidenceId, parents: localize.inputs.map(i => i.artifact) },
    [["localization.json", "analysis-report", Buffer.from(JSON.stringify(record))]]);
  const inputs = [
    { ...localize.inputs[0], role: RECONSTRUCTION_ROLES.geometry },
    { evidenceId: localize.inputs[0].evidenceId, artifact: loc.outputs["localization.json"], role: RECONSTRUCTION_ROLES.localization },
    ...localize.inputs.filter(i => i.role === LOCALIZE_ROLES.modelFrame).map(i => ({ ...i, role: RECONSTRUCTION_ROLES.train })),
    { ...queries[0], role: RECONSTRUCTION_ROLES.heldout },
  ].map((input, ordinal) => ({ ...input, ordinal }));
  const ply = change.ply ?? splatPly(change.count);
  // The smoke configuration by default; `configId` names another registered one (a full-size splat under the TUM configuration).
  const params = change.configId ? registeredReconstructionParameters(change.configId, "reconstruction-evaluation/v1") : SMOKE;
  const report = outputs => ({ schema: "forensic-reconstruction-report/v1", parameters: params, configSha256: params.configSha256, criteriaSha256: params.criteriaSha256, termination: "completed",
    ply: { sha256: outputs["gaussians.ply"].sha256, byteLength: outputs["gaussians.ply"].byteLength }, heldOut: { openedAfterStep: 200 } });
  const result = await sealed(r.case.id, "gaussian-reconstruction", { inputs, parameters: params, evidenceId: inputs[0].evidenceId, parents: inputs.map(i => i.artifact) }, [
    ["gaussians.ply", "other", ply],
    ["heldout-renders.npz", "other", Buffer.from(`npz fixture ${Math.random()}`)],
    ["reconstruction-report.json", "analysis-report", outputs => Buffer.from(JSON.stringify((change.report ?? (x => x))(report(outputs))))],
    ["evaluation.json", "analysis-report", Buffer.from(JSON.stringify({ labels: { ...RECONSTRUCTION_LABELS }, registrationFailures: [{ displaySha256: queries[1].artifact.sha256, reason: "Not registered" }] }))],
  ]);
  return { ...result, loc, held, ply, plyArtifact: result.outputs["gaussians.ply"] };
}

/* ---------- A DA3-BASE learned-geometry run, and a splat initialized from it ---------- */

/** One little-endian float32 C-order .npy (numpy's v1.0 format, header padded to 64 bytes). */
export function npyFloat32(shape, values) {
  let header = `{'descr': '<f4', 'fortran_order': False, 'shape': (${shape.join(", ")}), }`;
  header += " ".repeat((64 - ((10 + header.length + 1) % 64)) % 64) + "\n";
  const head = Buffer.alloc(10); head.write("\x93NUMPY", 0, "latin1"); head[6] = 1; head[7] = 0; head.writeUInt16LE(header.length, 8);
  const body = Buffer.alloc(values.length * 4); values.forEach((v, i) => body.writeFloatLE(v, 4 * i));
  return Buffer.concat([head, Buffer.from(header, "latin1"), body]);
}
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A ZIP_STORED archive of [name, bytes] members, as numpy.savez writes the DA3 provider's arrays. */
export function storedZip(members, method = 0) {
  const locals = [], centrals = []; let offset = 0;
  for (const [name, data] of members) {
    const n = Buffer.from(name, "utf8"), crc = crc32(data), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, data); centrals.push(central, n); offset += 30 + n.length + data.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
export const LEARNED_PARAMS = registeredLearnedGeometryParameters("da3-base-images-only/v1");
export const DA3_INIT = registeredReconstructionParameters("3dgs-tum-640x480-30k-da3init/v1", "reconstruction-evaluation-da3init/v1");
/** Every DA3 world point of view `view` at pixel (x, y): finite, on a plane in front of the ring. */
export const learnedPoint = (view, x, y) => [x * .01 - .16 + view * .001, y * .01 - .12, 0];
/** A sealed learned-geometry receipt in the shape forensics-server/learned_geometry_job.py seals: three photographs at the
 * primary model's ring poses, cameras in the provider's integer-centre convention (cx, cy shifted by -0.5), one stored
 * geometry array per view. `change.manifest` / `change.arrays` / `change.document` edit the manifest, the archive members
 * or the record before sealing. */
export async function learnedRun(title = "Learned workspace source", change = {}) {
  const c = change.case ?? store.createForensicCase({ title });
  const photos = change.photos ?? []; if (!change.photos) for (let i = 0; i < 3; i++) photos.push(await photoReceipt(c.id, { distinctPlanes: true }));
  const frames = await Promise.all(photos.map(p => normalizedPhotoFrame(p.receipt)));
  const inputs = frames.map((f, ordinal) => ({ evidenceId: f.png.evidenceId, artifact: f.png.artifact, role: LEARNED_GEOMETRY_ROLE, ordinal }));
  const shas = inputs.map(i => i.artifact.sha256), raw = "a".repeat(64);
  const members = shas.map((sha, view) => {
    const values = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) values.push(...learnedPoint(view, x, y));
    return [`geometry/${sha}.npy`, npyFloat32([H, W, 3], values)];
  });
  const manifest = { schema: "da3-base-artifacts/v1", frameOrder: shas, rawOutputSha256: raw,
    files: Object.fromEntries(members.map(([name, bytes]) => [name, { sha256: hash(bytes), bytes: bytes.length, shape: [H, W, 3], dtype: "<f4" }])) };
  change.manifest?.(manifest);
  const arrays = storedZip(change.arrays ? change.arrays(members) : members);
  const document = outputs => ({
    schema: "recon-eval-reconstruction/v1", sourceSchema: "da3-base-provider/v1", methodKind: "learned-estimate", inputFrames: shas, sourceSha256: raw,
    processing: { intrinsicsMapping: "DA3 intrinsics at integer pixel centres; COLMAP's principal point shifted by -0.5" },
    artifacts: { manifest: "artifacts.json", sha256: outputs["artifacts.json"].sha256 },
    scaleSource: "Relative scale: DA3-BASE's own world frame.", confidenceLabel: "model output, not physical accuracy",
    models: [{ index: 0, primary: true, gauge: "DA3-BASE world frame for this run", frames: shas.map((key, i) => ({ key, role: "input",
      camera: { model: "PINHOLE", params: [K.fx, K.fy, K.cx - .5, K.cy - .5], width: W, height: H }, worldToCameraR: POSES[i].worldToCameraR, worldToCameraT: POSES[i].worldToCameraT })) }],
  });
  const report = outputs => ({ schema: "forensic-learned-geometry-report/v1", recipeId: LEARNED_PARAMS.recipeId, parameters: LEARNED_PARAMS, configSha256: LEARNED_PARAMS.configSha256, configId: LEARNED_PARAMS.configId,
    termination: "completed", frames: shas, importAudit: { verdict: "allowed" }, runtime: { forwardPasses: 1, retries: 0, wallSeconds: 20 }, labels: { ...LEARNED_GEOMETRY_LABELS },
    outputs: Object.fromEntries(["reconstruction.json", "artifacts.json", "learned-geometry-arrays.npz"].map(n => [n, { sha256: outputs[n].sha256, byteLength: outputs[n].byteLength }])) });
  const result = await sealed(c.id, "learned-geometry", { inputs, parameters: LEARNED_PARAMS, evidenceId: inputs[0].evidenceId, parents: inputs.map(i => i.artifact) }, [
    ["learned-geometry-arrays.npz", "other", arrays],
    ["artifacts.json", "analysis-report", Buffer.from(JSON.stringify(manifest))],
    ["reconstruction.json", "analysis-report", outputs => { const d = document(outputs); change.document?.(d); return Buffer.from(JSON.stringify(d)); }],
    ["learned-geometry-report.json", "analysis-report", outputs => Buffer.from(JSON.stringify(report(outputs)))],
  ]);
  return { case: c, photos, inputs, ...result };
}
/** A sealed scene-geometry-localize-da3/v1 receipt against learned run `r` (one held-back photograph registered, one failed),
 * then a sealed gaussian-reconstruction-da3-init/v1 receipt over it in resolveLearnedReconstructionInputs' order. The
 * registered TUM resolution is not this 32x24 fixture's, so that resolver is not called. Nothing runs on a GPU. */
export async function trainedLearnedSplat(r, change = {}) {
  const held = [await photoReceipt(r.case.id, { distinctPlanes: true }), await photoReceipt(r.case.id, { distinctPlanes: true })];
  const localize = await resolveLocalizeInputs(r.case.id, [r.receipt.id, ...held.map(p => p.receipt.id)], { version: "scene-geometry-localize-da3/v1" });
  const [document, manifest, arrays] = localize.inputs, queries = localize.inputs.filter(i => i.role === LOCALIZE_ROLES.query);
  const record = { schema: "forensic-localization/v1", method: "scene-geometry-localize-da3/v1", modelMutated: false,
    model: { sha256: document.artifact.sha256, sha256After: document.artifact.sha256, manifestSha256: manifest.artifact.sha256, manifestSha256After: manifest.artifact.sha256, arraysSha256: arrays.artifact.sha256, arraysSha256After: arrays.artifact.sha256 },
    frames: queries.map((q, i) => i === 0
      ? { displaySha256: q.artifact.sha256, status: "registered", reason: null, params: [K.fx, K.fy, K.cx, K.cy], worldToCameraR: POSES[1].worldToCameraR, worldToCameraT: POSES[1].worldToCameraT, width: W, height: H }
      : { displaySha256: q.artifact.sha256, status: "failed", reason: "Not registered: too few inliers against the frozen learned geometry", params: null, worldToCameraR: null, worldToCameraT: null, width: W, height: H }) };
  const loc = await sealed(r.case.id, "scene-geometry-localize", { inputs: localize.inputs, parameters: localize.parameters, evidenceId: document.evidenceId, parents: localize.inputs.map(i => i.artifact) },
    [["localization.json", "analysis-report", Buffer.from(JSON.stringify(record))]]);
  const inputs = [
    { ...document, role: RECONSTRUCTION_LEARNED_ROLES.document }, { ...manifest, role: RECONSTRUCTION_LEARNED_ROLES.manifest }, { ...arrays, role: RECONSTRUCTION_LEARNED_ROLES.arrays },
    { evidenceId: document.evidenceId, artifact: loc.outputs["localization.json"], role: RECONSTRUCTION_ROLES.localization },
    ...localize.inputs.filter(i => i.role === LOCALIZE_ROLES.modelFrame).map(i => ({ ...i, role: RECONSTRUCTION_ROLES.train })),
    { ...queries[0], role: RECONSTRUCTION_ROLES.heldout },
  ].map((input, ordinal) => ({ ...input, ordinal }));
  const ply = change.ply ?? splatPly(change.count);
  // DA3_INIT by default; `change.parameters` names another registered DA3-init configuration (a seeded one, the
  // compute-matched control), and `change.steps` its final step.
  const params = change.parameters ?? DA3_INIT;
  const report = outputs => ({ schema: "forensic-reconstruction-report/v1", parameters: params, configSha256: params.configSha256, criteriaSha256: params.criteriaSha256, termination: "completed",
    ply: { sha256: outputs["gaussians.ply"].sha256, byteLength: outputs["gaussians.ply"].byteLength }, heldOut: { openedAfterStep: change.steps ?? 30000 }, init: { kind: "learned-dense", points: 6 * 3 } });
  const result = await sealed(r.case.id, "gaussian-reconstruction", { inputs, parameters: params, evidenceId: inputs[0].evidenceId, parents: inputs.map(i => i.artifact) }, [
    ["gaussians.ply", "other", ply],
    ["heldout-renders.npz", "other", Buffer.from(`npz fixture ${Math.random()}`)],
    ["reconstruction-report.json", "analysis-report", outputs => Buffer.from(JSON.stringify((change.report ?? (x => x))(report(outputs))))],
    ["evaluation.json", "analysis-report", Buffer.from(JSON.stringify({ labels: { ...RECONSTRUCTION_LABELS }, registrationFailures: [{ displaySha256: queries[1].artifact.sha256, reason: "Not registered" }] }))],
  ]);
  return { ...result, loc, held, ply, plyArtifact: result.outputs["gaussians.ply"] };
}
