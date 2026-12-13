/**
 * #185: actual PIL trainer transforms, strict evidence parsing and train-only summaries.
 * CLI tests need Pillow (CI pins it); local runs default to the existing QA Python.
 * No model weights or GPU are needed.
 * They block insightface imports (faces are not measured since 2026-12-06, §8dz).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const {
  TRAINING_AUDIT_TRANSFORM, TRAINING_AUDIT_MODELS,
  parseTrainingSetAuditBatch, parseTrainingSetAudit, summarizeTrainingSetAudit,
} = await import("@/lib/training/training-set-audit");
const { cockpitPythonBin } = await import("@/lib/qa/cockpit-python");
const sharp = (await import("sharp")).default;
const exec = promisify(execFile);
const python = process.env.TRAINING_AUDIT_TEST_PYTHON || cockpitPythonBin();

const root = await fs.mkdtemp(path.join(os.tmpdir(), "training-set-audit-test-"));
after(() => fs.rm(root, { recursive: true, force: true }));
const script=path.join(root,"lib/qa/training_set_audit.py");
await fs.mkdir(path.dirname(script),{recursive:true});
await fs.writeFile(script,await fs.readFile(path.join(process.cwd(),"lib/qa/training_set_audit.py")));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const env = { ...process.env, CUDA_VISIBLE_DEVICES: "", PYTHONPATH: root };
await fs.writeFile(path.join(root, "insightface.py"), 'raise AssertionError("Tests must not load InsightFace or download models")\n');

function measured(position, extra = {}) {
  const source = "a".repeat(64);
  return {
    itemId: id(position), position, kind: "take-frame", role: "train", bytesSha256: source,
    status: "measured", sourceSize: [1088, 1472], bucket: [608, 832], resize: [615, 832], crop: [3, 0],
    artifact: { file: `${String(position).padStart(4, "0")}-${source.slice(0, 12)}.png`, sha256: "b".repeat(64), rgbSha256: "c".repeat(64), bytes: 123, width: 608, height: 832 },
    faces: [{ box: [10, 20, 90, 120], widthPx: 80, heightPx: 100, confidence: 0.8, poseDeg: null }],
    reason: null, ...extra,
  };
}
function batch(items) {
  return {
    version: 1, status: items.some((entry) => !["measured", "no-face", "transformed"].includes(entry.status)) ? "partial" : "complete",
    transform: { ...TRAINING_AUDIT_TRANSFORM, pillowVersion: "fixture" },
    instrument: { status: "available", name: "buffalo_l", models: TRAINING_AUDIT_MODELS, reason: null },
    items,
  };
}
function widthFace(width) {
  return { box: [0, 0, width, 100], widthPx: width, heightPx: 100, confidence: 0.9, poseDeg: null };
}

test("reports preserve unknown pose and every detection, and reject invented or inconsistent evidence", () => {
  const original = batch([measured(1, { faces: [widthFace(90), { ...widthFace(120), poseDeg: { pitch: 35.6, yaw: 68, roll: -42.5 } }] })]);
  const parsed = parseTrainingSetAuditBatch(original);
  assert.equal(parsed.items[0].faces.length, 2);
  assert.equal(parsed.items[0].faces[0].poseDeg, null);
  assert.equal(parsed.items[0].faces[1].poseDeg.roll, -42.5, "a suspect pose remains an estimate, not a back label");
  assert.ok(Object.isFrozen(parsed.items[0].faces[1].poseDeg));
  original.items[0].faces.length = 0;
  assert.equal(parsed.items[0].faces.length, 2, "the parsed report owns its values");
  for (const change of [
    (r) => { delete r.items[0].faces[0].poseDeg; },
    (r) => { r.items[0].faces[0].confidence = NaN; },
    (r) => { r.items[0].artifact.file = "../outside.png"; },
    (r) => { r.items[0].artifact.width = 960; },
    (r) => { r.items[0].status = "no-face"; },
    (r) => { r.transform.divisibility = 64; },
    (r) => { r.instrument.models = {}; },
  ]) {
    const bad = structuredClone(batch([measured(1)]));
    change(bad);
    assert.throws(() => parseTrainingSetAuditBatch(bad), /Invalid training set audit/);
  }
  const report = parseTrainingSetAudit({
    ...batch([measured(1)]), setId: id(9), setDigest: "d".repeat(64),
    recipeId: "ltx25-subject-stills-v2", recipeDigest: "e".repeat(64),
    createdAt: "2026-09-30T00:00:00Z", workerSha256: "f".repeat(64),
  });
  assert.equal(report.workerSha256, "f".repeat(64));
  assert.equal(report.instrument.runtime, undefined, "older reports remain readable");
  assert.equal(report.instrument.codeSha256, undefined, "old helper provenance stays unknown");
  const codeBound = structuredClone(batch([measured(1)])); codeBound.instrument.codeSha256 = "a".repeat(64);
  assert.equal(parseTrainingSetAuditBatch(codeBound).instrument.codeSha256, "a".repeat(64));
  codeBound.instrument.codeSha256 = "invalid";
  assert.throws(() => parseTrainingSetAuditBatch(codeBound));
  const withRuntime = structuredClone(batch([measured(1)]));
  withRuntime.instrument.runtime = {
    insightfaceVersion: "2.0", onnxruntimeVersion: "1.30.0",
    intraOpThreads: 2, interOpThreads: 1, providers: ["CPUExecutionProvider"],
  };
  const runtime = parseTrainingSetAuditBatch(withRuntime).instrument.runtime;
  assert.deepEqual(runtime, withRuntime.instrument.runtime);
  assert.ok(Object.isFrozen(runtime.providers));
  assert.equal(runtime.opencvThreads, undefined, "historical ORT-only reports do not invent an OpenCV bound");
  const boundedOpenCv = structuredClone(withRuntime);
  Object.assign(boundedOpenCv.instrument.runtime, { opencvVersion: "4.14.0", opencvThreads: 2 });
  assert.deepEqual(parseTrainingSetAuditBatch(boundedOpenCv).instrument.runtime, boundedOpenCv.instrument.runtime);
  for (const change of [
    (r) => { r.instrument.runtime.opencvThreads = 20; },
    (r) => { delete r.instrument.runtime.opencvVersion; },
    (r) => { delete r.instrument.runtime.opencvThreads; },
    (r) => { r.instrument.runtime.opencvVersion = ""; },
  ]) {
    const invalid = structuredClone(boundedOpenCv); change(invalid);
    assert.throws(() => parseTrainingSetAuditBatch(invalid), /Invalid training set audit/);
  }
  for (const change of [
    (r) => { r.instrument.runtime.intraOpThreads = 0; },
    (r) => { r.instrument.runtime.providers = ["CUDAExecutionProvider"]; },
    (r) => { delete r.instrument.runtime.onnxruntimeVersion; },
  ]) {
    const invalid = structuredClone(withRuntime);
    change(invalid);
    assert.throws(() => parseTrainingSetAuditBatch(invalid), /Invalid training set audit/);
  }
});

test("summaries include train roles only and never choose the largest person or turn no-face into back", () => {
  const items = [
    measured(1, { faces: [widthFace(60)] }),
    measured(2, { faces: [widthFace(160)] }),
    measured(3, { faces: [widthFace(800)], role: "held-out" }),
    measured(4, { faces: [widthFace(900)], role: "dropped" }),
    measured(5, { faces: [widthFace(40), widthFace(300)] }),
    measured(6, { status: "no-face", faces: [], reason: "No face was detected; orientation is unmeasured." }),
    measured(7, { status: "measurement-unavailable", faces: [], reason: "Missing model." }),
  ];
  assert.deepEqual(summarizeTrainingSetAudit(parseTrainingSetAuditBatch(batch(items)).items), {
    trainItems: 5, measuredItems: 4, noFaceItems: 1, multipleFaceItems: 1, unmeasuredItems: 1, poseEstimatedItems: 0,
    faceWidthsPx: { count: 2, min: 60, median: 110, max: 160 },
  });
  assert.equal(summarizeTrainingSetAudit([]).faceWidthsPx, null);
});

async function requestFile(label, items) {
  const dir = path.join(root, label);
  await fs.mkdir(dir, { recursive: true });
  const request = { version: 1, resolution: 723, divisibility: 32, outputDir: path.join(dir, "out"), modelDir: path.join(root, "no-models"), items };
  const file = path.join(dir, "request.json");
  await fs.writeFile(file, JSON.stringify(request));
  return { request, file };
}
async function imageSource(label, width = 1088, height = 1472) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 3;
    raw[at] = (x * 7 + y) % 256;
    raw[at + 1] = (y * 5 + x) % 256;
    raw[at + 2] = (x + y * 3) % 256;
  }
  const bytes = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const file = path.join(root, label + ".png");
  await fs.writeFile(file, bytes);
  return { path: file, bytesSha256: sha(bytes) };
}
function requestItem(n, source, extra = {}) {
  return { itemId: id(n), position: n, kind: "take-frame", role: "train", ...source, ...extra };
}
async function run(args, extra = {}) {
  const { stdout } = await exec(python, args, { env: { ...env, ...extra }, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return JSON.parse(stdout);
}

test("the real CLI publishes the exact PIL cover/crop pixels, without importing detector code", async () => {
  const source = await imageSource("portrait");
  const { request, file } = await requestFile("transform", [requestItem(1, source)]);
  const parsed = parseTrainingSetAuditBatch(await run([script, file, "--transform-only"]));
  const item = parsed.items[0];
  assert.equal(item.status, "transformed");
  assert.equal(parsed.instrument.status, "not-requested");
  assert.deepEqual([item.sourceSize, item.bucket, item.resize, item.crop], [[1088, 1472], [608, 832], [615, 832], [3, 0]]);
  // Independent expected transform: the pinned trainer's known portrait geometry, not the worker's helper.
  const expected = await run(["-c", [
    "import json,hashlib,sys",
    "from PIL import Image,ImageOps",
    "im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')",
    "out=im.resize((615,832),Image.Resampling.BICUBIC).crop((3,0,611,832))",
    "print(json.dumps({'rgb':hashlib.sha256(out.tobytes()).hexdigest()}))",
  ].join("\n"), source.path]);
  assert.equal(item.artifact.rgbSha256, expected.rgb);
  const png = await fs.readFile(path.join(request.outputDir, item.artifact.file));
  assert.equal(sha(png), item.artifact.sha256);
  assert.equal(png.length, item.artifact.bytes);
  assert.deepEqual(await sharp(png).metadata().then((m) => [m.width, m.height]), [608, 832]);
  assert.equal(sha(await fs.readFile(source.path)), source.bytesSha256, "source bytes are never resized in place");
});

/* Faces are not measured since 2026-12-06 (InsightFace removed, §8dz): the plain CLI is transform-only. */
test("the batch makes every still's trainer view, measures no faces, says why, and continues after bad sources", async () => {
  const source = await imageSource("batch", 1216, 1632);
  const broken = path.join(root, "not-image.bin");
  await fs.writeFile(broken, "not an image");
  const { file } = await requestFile("batch-request", [
    requestItem(1, source),
    requestItem(2, source, { role: "held-out" }),
    requestItem(3, source, { bytesSha256: "0".repeat(64) }),
    requestItem(4, source, { kind: "take-clip" }),
    requestItem(5, { path: broken, bytesSha256: sha(Buffer.from("not an image")) }),
  ]);
  const parsed = parseTrainingSetAuditBatch(await run([script, file]));
  assert.equal(parsed.status, "partial");
  assert.deepEqual(parsed.items.map((entry) => entry.status), ["transformed", "transformed", "source-conflict", "unsupported-kind", "unreadable"]);
  assert.equal(parsed.instrument.status, "not-requested");
  assert.match(parsed.instrument.reason, /InsightFace\) was removed from the Studio on 2026-12-06/);
  assert.equal(parsed.instrument.codeSha256, undefined, "no face helper bytes are named");
  assert.deepEqual(parsed.items.map((entry) => entry.faces.length), [0, 0, 0, 0, 0]);
  assert.deepEqual(parsed.items[0].bucket, [608, 832]);
  assert.ok(parsed.items[0].artifact && parsed.items[1].artifact);
  assert.equal(parsed.items[2].artifact, null);
  assert.equal(parsed.items[3].artifact, null);
  const single = await requestFile("single-request", [requestItem(1, await imageSource("single", 128, 96))]);
  assert.equal(parseTrainingSetAuditBatch(await run([script, single.file])).status, "complete");
});

test("EXIF orientation is applied before bucket selection and RGB pixels agree with the trainer", async () => {
  const file = path.join(root, "oriented.jpg");
  const bytes = await sharp({ create: { width: 96, height: 64, channels: 3, background: { r: 30, g: 90, b: 180 } } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await fs.writeFile(file, bytes);
  const source = { path: file, bytesSha256: sha(bytes) };
  const requested = await requestFile("oriented-request", [requestItem(1, source)]);
  const result = parseTrainingSetAuditBatch(await run([script, requested.file, "--transform-only"]));
  assert.deepEqual(result.items[0].sourceSize, [64, 96]);
  assert.deepEqual(result.items[0].bucket, [64, 96]);
  const expected = await run(["-c", [
    "import json,hashlib,sys",
    "from PIL import Image",
    "im=Image.open(sys.argv[1]).convert('RGB').transpose(Image.Transpose.ROTATE_270)",
    "print(json.dumps({'rgb':hashlib.sha256(im.tobytes()).hexdigest()}))",
  ].join("\n"), file]);
  assert.equal(result.items[0].artifact.rgbSha256, expected.rgb);
});

test("pinned bucket edge cases need no model imports", async () => {
  const result = await run(["-c", [
    "import json,runpy,sys",
    "m=runpy.run_path(sys.argv[1])",
    "sizes=[(1088,1472),(1216,1632),(1920,1088),(64,96),(1,1)]",
    "print(json.dumps({'geometry':[m['trainer_geometry'](*s) for s in sizes]}))",
  ].join("\n"), script]);
  assert.deepEqual(result.geometry, [
    [[608,832],[615,832],[3,0]], [[608,832],[620,832],[6,0]],
    [[960,544],[960,544],[0,0]], [[64,96],[64,96],[0,0]], [[32,32],[32,32],[0,0]],
  ]);
});
