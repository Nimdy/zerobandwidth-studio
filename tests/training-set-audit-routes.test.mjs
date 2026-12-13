import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sharp = (await import("sharp")).default;
const cpu = await import("@/lib/qa/cockpit-python");
const calls = [];
let alterBatch = (batch) => batch;
let duringWorker = async () => {};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
mock.module("@/lib/qa/cockpit-python", { namedExports: { ...cpu,
  execCockpitPython: async (args, options) => {
    const request = JSON.parse(await fs.readFile(args[1], "utf8"));
    calls.push({ args, options, request });
    await duringWorker(request);
    const items = [];
    for (const item of request.items) {
      const source = await fs.readFile(item.path);
      const base = { itemId: item.itemId, position: item.position, kind: item.kind, role: item.role, bytesSha256: item.bytesSha256, sourceSize: null, bucket: null, resize: null, crop: null, artifact: null, faces: [] };
      if (hash(source) !== item.bytesSha256) {
        items.push({ ...base, status: "source-conflict", reason: "Source changed after admission." });
        continue;
      }
      const bytes = await sharp(source).resize(608, 832, { fit: "fill" }).removeAlpha().png().toBuffer();
      const rgb = await sharp(bytes).removeAlpha().raw().toBuffer();
      const file = `${String(item.position).padStart(4, "0")}-${item.bytesSha256.slice(0, 12)}.png`;
      await fs.writeFile(path.join(request.outputDir, file), bytes);
      const metadata = await sharp(source).metadata();
      items.push({ ...base, status: "transformed", reason: "Faces were not measured.", sourceSize: [metadata.width, metadata.height], bucket: [608, 832], resize: [608, 832], crop: [0, 0], artifact: { file, sha256: hash(bytes), rgbSha256: hash(rgb), bytes: bytes.length, width: 608, height: 832 } });
    }
    const batch = alterBatch({ version: 1, status: items.every((entry) => entry.status === "transformed") ? "complete" : "partial", transform: {
      id: "aitk-ecee894-bucket-v1", trainerCommit: "ecee894ed2b1f3716d9d7326693061ec1a3105bb",
      bucketScriptSha256: "0c690491050606fd0c3692f8b1bdb3cf20aba2f53de747358afdb656c185372f",
      resolution: 723, divisibility: 32, pillowVersion: "fixture-only",
    }, instrument: { status: "not-requested", name: "buffalo_l", models: {}, reason: "Faces are not measured: the face instrument (InsightFace) was removed from the Studio on 2026-12-06." }, items });
    return { stdout: JSON.stringify(batch), stderr: "" };
  },
} });

const store = await import("@/lib/training/training-set-store");
const { storeLabImageBytes } = await import("@/lib/lab/lab-inputs-server");
const { cockpitDb, cockpitDbPath } = await import("@/lib/server/sqlite");
const server = await import("@/lib/training/training-set-audit-server");
const route = await import("@/app/api/training/sets/[setId]/audit/route");
const imageRoute = await import("@/app/api/training/sets/[setId]/audit/[sha256]/items/[itemId]/route");
const ctx = (params) => ({ params: Promise.resolve(params) });
const cacheRoot = path.join(path.dirname(cockpitDbPath()), "training-set-audits");
const recipeId = "ltx25-subject-stills-v2";
const request = (body) => new Request("http://localhost/api/training/audit", { method: "POST", body: JSON.stringify(body) });

async function fixture(count = 1) {
  const set = store.insertTrainingSet({ subjectId: randomUUID(), subjectName: "Audit fixture", trigger: "probe", name: "Audit fixture" });
  const paths = [];
  for (let n = 0; n < count; n++) {
    const bytes = await sharp({ create: { width: 608, height: 832, channels: 3, background: { r: 11 + n, g: 23, b: 47 } } }).png().toBuffer();
    const input = await storeLabImageBytes(bytes, "image/png");
    store.insertTrainingItem(set.setId, { kind: "take-frame", source: { runId: randomUUID(), takeSha256: "a".repeat(64), frame: 0, ptsSeconds: 0, inputSha256: input.sha256, width: 608, height: 832, fps: 24, takePrompt: "", ref: input.ref }, bytesSha256: input.sha256, byteLength: bytes.length, extension: "png", caption: "probe", role: "train", droppedReason: null, lineage: null });
    paths.push(path.join(process.env.COMFY_OUTPUT_DIR, "lab/inputs", `${input.sha256}.png`));
  }
  return { set: store.readTrainingSet(set.setId), paths };
}
async function inspect(set) {
  return route.POST(request({ recipeId, expectedSetDigest: set.digest }), ctx({ setId: set.setId }));
}
async function latest(setId, sha) {
  return route.GET(new Request(`http://localhost/api/training/audit${sha ? `?sha=${sha}` : ""}`), ctx({ setId }));
}
function ledgerSnapshot() {
  return JSON.stringify([cockpitDb().prepare("SELECT * FROM cockpit_jobs").all(), cockpitDb().prepare("SELECT * FROM subject_training_runs").all()]);
}

test("audit routes save hash-bound CPU results, read without acting, and keep missing instrumentation advisory", async () => {
  const { set } = await fixture();
  const before = ledgerSnapshot();
  const callCount = calls.length;
  assert.deepEqual(await (await latest(set.setId)).json(), { audit: null, auditSha256: null, currentRecipeDigest: null });
  assert.equal(calls.length, callCount);
  const response = await inspect(set);
  assert.equal(response.status, 200);
  const envelope = await response.json();
  assert.equal(envelope.audit.setDigest, set.digest);
  assert.equal(envelope.currentRecipeDigest, envelope.audit.recipeDigest);
  assert.equal(envelope.audit.items[0].status, "transformed");
  assert.equal(envelope.audit.status, "complete");
  assert.equal(calls.at(-1).options.niceness, 10);
  assert.equal(calls.at(-1).options.timeout, 300_000);
  assert.equal(calls.at(-1).request.items[0].bytesSha256, set.items[0].bytesSha256);
  assert.equal(hash(await fs.readFile(path.join(cacheRoot, envelope.auditSha256, "audit.json"))), envelope.auditSha256);
  assert.equal(await fs.stat(calls.at(-1).args[1]).then(() => true, () => false), false, "source-path request is removed");
  const countAfter = calls.length;
  assert.deepEqual(await (await latest(set.setId)).json(), envelope);
  assert.deepEqual(await (await latest(set.setId, envelope.auditSha256)).json(), envelope);
  assert.equal(calls.length, countAfter, "both GET forms are reads");
  assert.equal(ledgerSnapshot(), before, "inspection neither admits training nor creates a Run");
  assert.equal(store.readTrainingSet(set.setId).digest, set.digest);
  const frozen = await server.readFrozenTrainingSetAudit(envelope.auditSha256, set.setId, set.digest, envelope.audit.recipeDigest);
  assert.equal(frozen.status, "current", "inspection is usable evidence, never a training guard");
  assert.equal((await server.readFrozenTrainingSetAudit(envelope.auditSha256, set.setId, "f".repeat(64), envelope.audit.recipeDigest)).status, "stale");
  assert.equal((await server.readFrozenTrainingSetAudit(undefined, set.setId, set.digest, envelope.audit.recipeDigest)).status, "not-run");
  const image = await imageRoute.GET(new Request("http://localhost"), ctx({ setId: set.setId, sha256: envelope.auditSha256, itemId: set.items[0].itemId }));
  assert.equal(image.status, 200);
  assert.equal(hash(new Uint8Array(await image.arrayBuffer())), envelope.audit.items[0].artifact.sha256);
  assert.equal((await latest(randomUUID(), envelope.auditSha256)).status, 404, "a report cannot cross sets");
});

test("unverified source items remain visible; valid items are inspected and post-admission byte drift is not measured", async () => {
  const { set, paths } = await fixture(2);
  const originals = await Promise.all(paths.map((file) => fs.readFile(file)));
  try {
    await fs.writeFile(paths[0], "changed before source-owner verification");
    const response = await inspect(set);
    assert.equal(response.status, 200);
    const { audit } = await response.json();
    assert.equal(audit.items[0].status, "source-conflict");
    assert.equal(audit.items[0].artifact, null);
    assert.equal(audit.items[1].status, "transformed");
    assert.equal(calls.at(-1).request.items.length, 1);
    await fs.writeFile(paths[1], "changed before source-owner verification too");
    const allMissing = await (await inspect(set)).json();
    assert.equal(allMissing.audit.status, "partial");
    assert.deepEqual(allMissing.audit.items.map((item) => item.status), ["source-conflict", "source-conflict"]);
    assert.equal(calls.at(-1).request.items.length, 0);
    await fs.writeFile(paths[1], originals[1]);
    await fs.writeFile(paths[0], originals[0]);
    duringWorker = async () => { await fs.writeFile(paths[0], "changed after source-owner verification"); };
    const raced = await (await inspect(set)).json();
    assert.equal(raced.audit.items[0].status, "source-conflict");
    assert.equal(raced.audit.items[0].artifact, null);
  } finally {
    duringWorker = async () => {};
    await Promise.all(paths.map((file, index) => fs.writeFile(file, originals[index])));
  }
});

test("cached report/image changes and redirected image paths are detected, and frozen reads record unavailable", async () => {
  const { set } = await fixture();
  const { audit, auditSha256 } = await (await inspect(set)).json();
  const imagePath = path.join(cacheRoot, auditSha256, audit.items[0].artifact.file);
  const imageBytes = await fs.readFile(imagePath);
  await fs.writeFile(imagePath, "damaged");
  await assert.rejects(server.readTrainingSetAuditImage(set.setId, auditSha256, set.items[0].itemId), /no longer matches/);
  await fs.unlink(imagePath);
  const elsewhere = path.join(cacheRoot, `fixture-${randomUUID()}.png`);
  await fs.writeFile(elsewhere, imageBytes);
  await fs.symlink(elsewhere, imagePath);
  await assert.rejects(server.readTrainingSetAuditImage(set.setId, auditSha256, set.items[0].itemId), /redirected/);
  const reportPath = path.join(cacheRoot, auditSha256, "audit.json");
  await fs.appendFile(reportPath, " ");
  assert.equal((await latest(set.setId, auditSha256)).status, 409);
  assert.equal((await server.readFrozenTrainingSetAudit(auditSha256, set.setId, set.digest, audit.recipeDigest)).status, "unavailable");
});

test("request paths, stale set digests, and worker identity/path substitutions cannot publish a report", async () => {
  const { set } = await fixture();
  assert.equal((await route.POST(request({ recipeId, expectedSetDigest: "f".repeat(64) }), ctx({ setId: set.setId }))).status, 409);
  assert.equal((await route.POST(request({ recipeId, expectedSetDigest: set.digest, outputDir: "/tmp/arbitrary" }), ctx({ setId: set.setId }))).status, 400);
  try {
    /* The face instrument went with InsightFace (2026-12-06): a report that still claims one cannot publish. */
    alterBatch = (batch) => ({ ...batch, status: "partial", instrument: { ...batch.instrument, status: "unavailable" }, items: batch.items.map((item) => ({ ...item, status: "measurement-unavailable" })) });
    assert.equal((await inspect(set)).status, 502, "a report claiming a face instrument cannot publish current evidence");
    alterBatch = (batch) => ({ ...batch, transform: { ...batch.transform, resolution: 724 } });
    assert.equal((await inspect(set)).status, 502);
    alterBatch = (batch) => ({ ...batch, items: batch.items.map((item) => ({ ...item, itemId: randomUUID() })) });
    assert.equal((await inspect(set)).status, 502);
    alterBatch = (batch) => ({ ...batch, items: batch.items.map((item) => ({ ...item, artifact: { ...item.artifact, file: "../outside.png" } })) });
    assert.ok([409, 502].includes((await inspect(set)).status));
    assert.deepEqual(await (await latest(set.setId)).json(), { audit: null, auditSha256: null, currentRecipeDigest: null });
  } finally { alterBatch = (batch) => batch; }
});


test("read envelopes compare historical recipe evidence against current recipe bytes even under the same ID", async () => {
  const { set } = await fixture();
  const current = await (await inspect(set)).json();
  const historical = { ...current.audit, recipeDigest: "f".repeat(64) };
  const bytes = Buffer.from(`${JSON.stringify(historical)}\n`);
  const historicalSha = hash(bytes);
  await fs.mkdir(path.join(cacheRoot, historicalSha));
  await fs.writeFile(path.join(cacheRoot, historicalSha, "audit.json"), bytes);
  await fs.writeFile(path.join(cacheRoot, "latest", `${set.setId}.json`), JSON.stringify({ setId: set.setId, auditSha256: historicalSha }));
  for (const sha of [undefined, historicalSha]) {
    const response = await latest(set.setId, sha);
    assert.equal(response.status, 200);
    const envelope = await response.json();
    assert.equal(envelope.audit.recipeId, current.audit.recipeId);
    assert.equal(envelope.audit.recipeDigest, historical.recipeDigest, "immutable report retains its historical recipe digest");
    assert.equal(envelope.currentRecipeDigest, current.currentRecipeDigest, "read projection hashes the current registry recipe");
    assert.notEqual(envelope.currentRecipeDigest, envelope.audit.recipeDigest, "same recipe ID cannot hide changed recipe bytes");
  }
  assert.equal(hash(await fs.readFile(path.join(cacheRoot, historicalSha, "audit.json"))), historicalSha, "GET does not update the cached report");
  assert.equal((await server.readFrozenTrainingSetAudit(historicalSha, set.setId, set.digest, current.currentRecipeDigest)).status, "stale");
  const unknown = { ...current.audit, recipeId: "historical-recipe-not-in-current-catalog" };
  const unknownBytes = Buffer.from(`${JSON.stringify(unknown)}\n`);
  const unknownSha = hash(unknownBytes);
  await fs.mkdir(path.join(cacheRoot, unknownSha));
  await fs.writeFile(path.join(cacheRoot, unknownSha, "audit.json"), unknownBytes);
  const unknownEnvelope = await (await latest(set.setId, unknownSha)).json();
  assert.equal(unknownEnvelope.currentRecipeDigest, null);
  assert.equal(unknownEnvelope.audit.recipeId, unknown.recipeId);
});


test("advisory frozen read rejects a FIFO before open and remains unavailable without hanging Start", async t => {
  const { set } = await fixture();
  const { audit, auditSha256 } = await (await inspect(set)).json();
  const file = path.join(cacheRoot, auditSha256, "audit.json"), saved = await fs.readFile(file);
  await fs.unlink(file); await promisify(execFile)("mkfifo", [file]);
  const open = fs.open.bind(fs); let fifoOpens = 0;
  const interception = t.mock.method(fs, "open", async (name, ...args) => {
    if (name === file) { fifoOpens++; throw new Error("Test prevents a blocking FIFO open."); }
    return open(name, ...args);
  });
  try {
    const got = await server.readFrozenTrainingSetAudit(auditSha256, set.setId, set.digest, audit.recipeDigest);
    assert.equal(got.status, "unavailable");
    assert.equal(fifoOpens, 0, "regular-file check must happen before open, so a FIFO cannot hold Start");
  } finally { interception.mock.restore(); await fs.unlink(file); await fs.writeFile(file, saved); }
});

test("advisory cache reads cap bytes even when a regular report grows after stat", async t => {
  const { set } = await fixture();
  const { audit, auditSha256 } = await (await inspect(set)).json();
  const file = path.join(cacheRoot, auditSha256, "audit.json"), saved = await fs.readFile(file);
  const open = fs.open.bind(fs); let largestRead = 0, reads = 0, unboundedReads = 0;
  const interception = t.mock.method(fs, "open", async (name, ...args) => {
    const handle = await open(name, ...args); if (name !== file) return handle;
    assert.ok(args[0] & constants.O_NONBLOCK, "a replaced FIFO must also be nonblocking");
    const stat = handle.stat.bind(handle), read = handle.read.bind(handle); let first = true;
    t.mock.method(handle, "stat", async (...options) => { const value = await stat(...options); if (first) { first = false; await fs.appendFile(file, Buffer.alloc(1 << 20)); } return value; });
    t.mock.method(handle, "read", async (...parameters) => { reads++; largestRead = Math.max(largestRead, parameters[2]); return read(...parameters); });
    t.mock.method(handle, "readFile", async () => { unboundedReads++; throw new Error("Test prevents an unbounded read."); });
    return handle;
  });
  try {
    const got = await server.readFrozenTrainingSetAudit(auditSha256, set.setId, set.digest, audit.recipeDigest);
    assert.equal(got.status, "unavailable"); assert.equal(unboundedReads, 0); assert.ok(reads > 0);
    assert.ok(largestRead <= saved.length + 1, "no request reads beyond the originally bounded allocation");
  } finally { interception.mock.restore(); await fs.writeFile(file, saved); }
});
