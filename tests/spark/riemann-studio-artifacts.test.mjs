/**
 * RIEMANN P11: ARCHIVING STUDIO ARTIFACTS (docs/riemann/research/P11-studio-artifacts-2026-12-01.md).
 *
 * Real project records (isolated tests/setup.mjs data), the real picker and resolve routes, real admission, the real
 * executor and storage, the real artifact download route; only the ZRE provider child is the in-process stub of
 * tests/spark/riemann-forensics-wrapper.test.mjs (it encodes and decodes with the real container code and real Zstd).
 *
 * Held here:
 *  - the picker reads only, through the owners (project store, receipts), and names every excluded kind with a reason;
 *  - resolve copies EXACTLY the bytes the owner records into the Riemann store, with provenance naming the Studio
 *    source and its SHA-256; one source with the same bytes is one artifact; the original file (bytes AND inode stamp)
 *    and the project record are unchanged; refusals (a path, an excluded kind, a missing record, a stale digest, a
 *    symlink, a traversal, a foreign field) publish nothing;
 *  - SOURCE DRIFT: an original that changes while it is read publishes nothing;
 *  - SEPARATE STORES (the no-overwrite guard): a Riemann store inside ComfyUI's media directory is refused before
 *    anything is read or written;
 *  - P11-T03: pack → restore returns byte-identical files for every supported kind, metadata included (PNG chunks, MP4
 *    atoms, WAV header, receipt JSON), as a NEW artifact downloaded under the original's extension; plain and age.
 *  Real copies of live media can replace the synthetic fixtures with RIEMANN_P11_SAMPLES=<dir> (still.png, clip.mp4,
 *  master.mp4, song.wav); the governed evidence run on the Spark uses that.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();

const { mkProject, mkShot } = await import("../helpers.mjs");
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const studio = await import("@/lib/riemann/integrations/studio-server");
const refs = await import("@/lib/riemann/integrations/studio-ref");
const identities = await import("@/lib/riemann/crypto/identities-server");
const { encodeZre, decodeZre } = await import("@/lib/riemann/container/index");
const resolveRoute = await import("@/app/api/riemann/inputs/resolve/route");
const pickerRoute = await import("@/app/api/riemann/inputs/studio/route");
const runsRoute = await import("@/app/api/riemann/runs/route");
const recipientsRoute = await import("@/app/api/riemann/recipients/route");
const artifactRoute = await import("@/app/api/riemann/artifacts/[id]/route");
const receiptRoute = await import("@/app/api/receipts/[runId]/route");

const BASE = "http://127.0.0.1:3000";
const OUT = process.env.COMFY_OUTPUT_DIR;
const DB = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };

function jsonRequest(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(route, request, ctx) {
  const response = await route(request, ctx);
  const buffer = Buffer.from(await response.arrayBuffer());
  const text = buffer.toString("utf8");
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: response.status, text, body, buffer, headers: response.headers };
}

// ── Format fixtures: real chunk/atom framing, so metadata preservation is about real structures ──────────────────

function pngChunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, "ascii"), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}
function syntheticPng() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat([0, 1].map((y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 12 }, (_, i) => (i * 37 + y * 91) & 255))])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("tEXt", Buffer.from(`prompt\u0000{"seed":424242,"nodes":["KSampler"],"run":"${randomUUID()}"}`, "latin1")),
    pngChunk("iTXt", Buffer.from("workflow\u0000\u0000\u0000\u0000\u0000{\"zre\":\"P11 metadata ✓\"}", "utf8")),
    pngChunk("IDAT", zlib.deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
function atom(type, ...children) {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length, 0); head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}
function syntheticMp4(tag) {
  const ftyp = atom("ftyp", Buffer.from("isom\u0000\u0000\u0002\u0000isomiso2avc1mp41", "latin1"));
  const mvhd = atom("mvhd", Buffer.alloc(100, 7));
  const tool = atom("©too", atom("data", Buffer.from(`\u0000\u0000\u0000\u0001\u0000\u0000\u0000\u0000Lavf61 ${tag}`, "latin1")));
  const moov = atom("moov", mvhd, atom("udta", atom("meta", Buffer.alloc(4), atom("ilst", tool))));
  const mdat = atom("mdat", createHash("sha512").update(tag).digest(), Buffer.alloc(4096, 3));
  return Buffer.concat([ftyp, moov, mdat]);
}
function syntheticWav() {
  const data = Buffer.alloc(8000); for (let i = 0; i < 4000; i += 1) data.writeInt16LE(Math.round(8000 * Math.sin(i / 9)), i * 2);
  const fmt = Buffer.alloc(16); fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(16000, 4); fmt.writeUInt32LE(32000, 8); fmt.writeUInt16LE(2, 12); fmt.writeUInt16LE(16, 14);
  const list = Buffer.from("INFOISFT\u000e\u0000\u0000\u0000ZRE P11 test\u0000\u0000", "latin1");
  const chunk = (id, body) => { const h = Buffer.alloc(8); h.write(id, 0, "ascii"); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
  const inner = Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", fmt), chunk("LIST", list), chunk("data", data)]);
  const riff = Buffer.alloc(8); riff.write("RIFF", 0, "ascii"); riff.writeUInt32LE(inner.length, 4);
  return Buffer.concat([riff, inner]);
}
/** The structural metadata a format carries, listed so a test can compare it, not just the hash. */
function pngChunks(bytes) {
  const out = []; let at = 8;
  while (at < bytes.length) { const len = bytes.readUInt32BE(at); out.push([bytes.toString("ascii", at + 4, at + 8), sha(bytes.subarray(at + 8, at + 8 + len))]); at += 12 + len; }
  return out;
}
function mp4Atoms(bytes) {
  const out = []; let at = 0;
  while (at + 8 <= bytes.length) { const size = bytes.readUInt32BE(at); if (size < 8) break; out.push([bytes.toString("latin1", at + 4, at + 8), size, sha(bytes.subarray(at, at + size))]); at += size; }
  return out;
}

const SAMPLES = process.env.RIEMANN_P11_SAMPLES ?? null;
const sample = (name, fallback) => (SAMPLES && existsSync(path.join(SAMPLES, name)) ? readFileSync(path.join(SAMPLES, name)) : fallback());
const MEDIA = {
  still: sample("still.png", syntheticPng),
  clip: sample("clip.mp4", () => syntheticMp4("clip")),
  take: sample("take.mp4", () => syntheticMp4("take")),
  master: sample("master.mp4", () => syntheticMp4("master")),
  song: sample("song.wav", syntheticWav),
};

// ── A Studio project that records each supported kind ────────────────────────────────────────────────────────

const PROJECT = randomUUID();
const SHOT = randomUUID();
const KEYFRAME_RUN = randomUUID();
const CLIP_RUN = randomUUID();
const TAKE_RUN = randomUUID();
const outRef = (filename, subfolder) => ({ filename, subfolder, type: "output" });
const REFS = {
  still: outRef(`${randomUUID()}_00001_.png`, `keyframe/projects/${PROJECT}/shots/${SHOT}/runs`),
  clip: outRef(`${randomUUID()}_00001_.mp4`, `video/projects/${PROJECT}`),
  take: outRef(`${randomUUID()}_00001_.mp4`, `video/projects/${PROJECT}`),
  master: outRef(`master-${randomUUID()}.mp4`, `export/${PROJECT}`),
  song: outRef(`song-${randomUUID()}.wav`, `songs/${PROJECT}`),
};
const fileOf = (r) => path.join(OUT, r.subfolder, r.filename);
for (const [key, r] of Object.entries(REFS)) { mkdirSync(path.dirname(fileOf(r)), { recursive: true }); writeFileSync(fileOf(r), MEDIA[key]); }

const shot = { ...mkShot({ id: SHOT, label: "Opening", keyframe: REFS.still, clip: REFS.clip, clipRunId: CLIP_RUN, status: "completed", stage: "done" }), keyframeRunId: KEYFRAME_RUN, takes: [{ clip: REFS.take, clipRunId: TAKE_RUN, createdAt: "2026-12-01T10:00:00.000Z" }] };
const project = {
  ...mkProject([shot], { id: PROJECT, slug: "p11", castPolicy: "none" }), name: "P11 Archive",
  finalCut: { ref: REFS.master, createdAt: "2026-12-01T11:00:00.000Z", enhanced: false, clipCount: 1 },
  song: { ref: REFS.song, name: "Bed", durationSeconds: 0.25, source: "upload", attachedAt: "2026-12-01T09:00:00.000Z" },
};
await writeFile(DB(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
// A Run the receipts owner serves (a legacy-unreceipted projection is still a 200 receipt).
cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
  VALUES (?, 'render-stage', 'gpu', 'completed', ?, ?, 'clip', '{}', '{}', ?, ?)`).run(CLIP_RUN, PROJECT, SHOT, "2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z");

const SOURCES = {
  still: `studio:shot-still:${PROJECT}:${SHOT}`,
  clip: `studio:shot-clip:${PROJECT}:${SHOT}`,
  take: `studio:shot-take:${PROJECT}:${SHOT}:${TAKE_RUN}`,
  master: `studio:project-master:${PROJECT}`,
  song: `studio:project-song:${PROJECT}`,
  receipt: `studio:run-receipt:${CLIP_RUN}`,
};
const EXT = { still: "png", clip: "mp4", take: "mp4", master: "mp4", song: "wav", receipt: "json" };

/** Everything Studio holds that archiving must not change: each file's bytes and full inode stamp, and the project record. */
function studioState() {
  const files = Object.values(REFS).map((r) => { const st = lstatSync(fileOf(r), { bigint: true }); return [sha(readFileSync(fileOf(r))), [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs, st.nlink, st.mode].map(String)]; });
  return JSON.stringify({ files, db: sha(readFileSync(DB())) });
}
const artifactCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n;
const stagingLeft = () => (existsSync(storage.riemannRoots().inputs) ? readdirSync(storage.riemannRoots().inputs).filter((n) => n.includes("studio")) : []);

async function picker(query = "") {
  return call(pickerRoute.GET, new Request(`${BASE}/api/riemann/inputs/studio${query}`));
}
async function resolve(body, key = `resolve-${randomUUID()}`) {
  return call(resolveRoute.POST, jsonRequest("/api/riemann/inputs/resolve", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": key }));
}
async function described(source) {
  const r = await picker(`?source=${encodeURIComponent(source)}`);
  assert.equal(r.status, 200, r.text);
  return r.body.source;
}
async function resolved(source) {
  const d = await described(source);
  const r = await resolve({ owner: "studio", source, expectedSha256: d.sha256 });
  assert.equal(r.status, 200, r.text);
  return r.body;
}

// ── Riemann harness (tests/spark/riemann-forensics-wrapper.test.mjs) ───────────────────────────────────────────────

const A = await identities.createSyntheticIdentityForTests({ label: "P11 recovery" });
const recipient = (await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "P11 recovery", recipient: A.recipient }, { "idempotency-key": `recipient-${randomUUID()}` }))).body.recipient;
async function admit(body) {
  return call(runsRoute.POST, jsonRequest("/api/riemann/runs", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": `run-${randomUUID()}` }));
}
async function provide(attemptDir) {
  const job = JSON.parse(await readFile(path.join(attemptDir, "job.json"), "utf8"));
  const source = await readFile(job.input.path);
  let out; let summary;
  if (job.operation === "pack") {
    const parts = [];
    await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: job.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
    out = Buffer.concat(parts); summary = { kind: "pack" };
  } else {
    const parts = [];
    const verification = await decodeZre((async function* () { yield new Uint8Array(source); })(), { sink: (chunk) => { parts.push(Buffer.from(chunk)); } });
    out = Buffer.concat(parts); summary = { kind: job.operation, originalSha256: verification.originalSha256, originalBytes: String(out.length) };
  }
  await writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
}
const fakeIdentity = (input) => ({ pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null });
async function execute(run) {
  const ctx = { workerName: "riemann-p11-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-p11-test"), leaseMs: 60_000, heartbeatMs: 60_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's own job is claimed");
  await executor.runRiemannTaskJob(job, ctx, {
    reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
    prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
    launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); },
  });
  return store.getRun(run.runId);
}
async function roundTrip(artifact, encrypted) {
  const pack = await admit({ operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 },
    ...(encrypted ? { envelope: { profileId: "age-x25519/v1", recipientIds: [recipient.recipientId] }, decryptionIdentityId: A.identityId } : {}) });
  assert.equal(pack.status, 202, pack.text);
  const packed = await execute(pack.body.run);
  assert.equal(packed.state, "completed", JSON.stringify(packed.reason));
  const container = store.getArtifact(packed.outputArtifactId);
  const restore = await admit({ operation: "restore", input: { artifactId: container.artifactId, expectedSha256: container.sha256 }, ...(encrypted ? { decryptionIdentityId: A.identityId } : {}) });
  assert.equal(restore.status, 202, restore.text);
  const restoredRun = await execute(restore.body.run);
  assert.equal(restoredRun.state, "completed", JSON.stringify(restoredRun.reason));
  return { container, restored: store.getArtifact(restoredRun.outputArtifactId) };
}

// ── The picker ───────────────────────────────────────────────────────────────────────────────────────────────

test("the picker lists projects and every supported artifact a project records, through the owners, writing nothing", async () => {
  const before = studioState();
  const count = artifactCount();
  const top = await picker();
  assert.equal(top.status, 200, top.text);
  assert.deepEqual(top.body.projects.map((p) => [p.projectId, p.name, p.shotCount]), [[PROJECT, "P11 Archive", 1]]);
  assert.deepEqual(top.body.excluded.map((e) => e.kind).sort(), Object.keys(refs.STUDIO_EXCLUDED_KINDS).sort(), "every excluded kind is named");
  assert.ok(top.body.excluded.every((e) => e.reason.length > 40), "each with its reason");
  const listed = await picker(`?projectId=${PROJECT}`);
  assert.equal(listed.status, 200, listed.text);
  const bySource = new Map(listed.body.sources.map((s) => [s.source, s]));
  for (const [key, source] of Object.entries(SOURCES)) assert.ok(bySource.has(source), `${key} is offered`);
  assert.ok(bySource.has(`studio:run-receipt:${KEYFRAME_RUN}`), "the still's Run receipt is offered too");
  assert.equal(bySource.get(SOURCES.clip).byteLength, String(MEDIA.clip.length), "sized by lstat");
  assert.equal(bySource.get(SOURCES.still).fileName, REFS.still.filename, "the recorded file name, never a directory");
  assert.ok(!listed.text.includes(OUT), "no host path in the listing");
  const d = await described(SOURCES.still);
  assert.equal(d.sha256, sha(MEDIA.still), "described by the hash of the bytes read now");
  assert.equal(d.mediaType, "image/png");
  assert.equal(d.resolvedArtifactId, null);
  assert.equal((await picker(`?projectId=${randomUUID()}`)).status, 404);
  assert.equal((await picker(`?source=${encodeURIComponent(SOURCES.still)}&projectId=${PROJECT}`)).status, 422);
  assert.equal(artifactCount(), count, "the picker registered nothing");
  assert.equal(studioState(), before, "and changed nothing in Studio");
});

// ── Resolve ──────────────────────────────────────────────────────────────────────────────────────────────────

test("resolve copies exactly the recorded bytes, names the Studio source and its SHA-256, and changes nothing in Studio", async () => {
  const before = studioState();
  for (const [key, source] of Object.entries(SOURCES)) {
    const d = await described(source);
    const idem = `resolve-${randomUUID()}`;
    const first = await resolve({ owner: "studio", source, expectedSha256: d.sha256 }, idem);
    assert.equal(first.status, 200, `${key}: ${first.text}`);
    const artifact = first.body.artifact;
    assert.deepEqual(Object.keys(artifact).sort(), ["artifactId", "byteLength", "kind", "owner", "sha256"]);
    assert.equal(artifact.kind, "opaque-source");
    assert.equal(artifact.owner, "studio");
    assert.equal(artifact.sha256, d.sha256);
    assert.equal(first.body.registered, true);
    assert.equal(first.body.source.source, source);
    assert.equal(first.body.source.copied, true);
    const record = store.getArtifact(artifact.artifactId);
    const stored = readFileSync(storage.resolveLocator(record.locator));
    if (key === "receipt") {
      const served = await call(receiptRoute.GET, new Request(`${BASE}/api/receipts/${CLIP_RUN}`), { params: Promise.resolve({ runId: CLIP_RUN }) });
      assert.equal(served.status, 200);
      assert.ok(stored.equals(served.buffer), "the receipt copy is byte-identical to what GET /api/receipts serves");
    } else {
      assert.ok(stored.equals(MEDIA[key]), `${key}: the stored object is exactly the Studio file`);
    }
    const provenance = store.getArtifactProvenance(artifact.artifactId);
    assert.equal(provenance.provenance.schema, "riemann-studio-artifact-copy/v1");
    assert.equal(provenance.provenance.source, source);
    assert.equal(provenance.provenance.sourceSha256, d.sha256);
    assert.equal(provenance.provenance.extension, EXT[key]);
    assert.equal(provenance.provenance.copied, true);
    assert.ok(!JSON.stringify(provenance).includes(OUT) && !first.text.includes(OUT), "no host path recorded or answered");
    // One source with the same bytes is one artifact: a replay and a fresh key both return it.
    const replay = await resolve({ owner: "studio", source, expectedSha256: d.sha256 }, idem);
    assert.equal(replay.body.artifact.artifactId, artifact.artifactId);
    const again = await resolve({ owner: "studio", source, expectedSha256: d.sha256 });
    assert.equal(again.body.artifact.artifactId, artifact.artifactId);
    assert.equal(again.body.registered, false);
    assert.equal((await described(source)).resolvedArtifactId, artifact.artifactId);
    const conflict = await resolve({ owner: "studio", source: SOURCES.master === source ? SOURCES.song : SOURCES.master, expectedSha256: d.sha256 }, idem);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  }
  assert.deepEqual(stagingLeft(), [], "no staging copy is left behind");
  assert.equal(studioState(), before, "every Studio file (bytes and inode stamp) and the project record are unchanged");
});

test("resolve refuses by name and publishes nothing: a path, an excluded kind, a missing record, a stale digest, a symlink, a traversal, a foreign field", async () => {
  const before = studioState();
  // A shot whose still is a symlink, and one whose recorded subfolder climbs out of ComfyUI's output.
  const outside = path.join(path.dirname(OUT), `outside-${randomUUID()}.png`);
  writeFileSync(outside, MEDIA.still);
  const linkRef = outRef(`link-${randomUUID()}.png`, "keyframe");
  mkdirSync(path.join(OUT, "keyframe"), { recursive: true });
  symlinkSync(outside, fileOf(linkRef));
  const climb = outRef(path.basename(outside), "keyframe/../..");
  const linkShot = { ...mkShot({ id: randomUUID(), index: 1, keyframe: linkRef }) };
  const climbShot = { ...mkShot({ id: randomUUID(), index: 2, keyframe: climb }) };
  const db = JSON.parse(readFileSync(DB(), "utf8"));
  const saved = readFileSync(DB());
  db.projects[0].shots.push(linkShot, climbShot);
  writeFileSync(DB(), JSON.stringify(db));
  const count = artifactCount();
  const good = sha(MEDIA.still);
  try {
    const cases = [
      [{ owner: "studio", source: fileOf(REFS.still), expectedSha256: good }, 422, "SPEC_INVALID", "source_invalid"],
      [{ owner: "studio", source: `studio:model-weights:${PROJECT}`, expectedSha256: good }, 422, "FORMAT_UNSUPPORTED", "kind_excluded"],
      [{ owner: "studio", source: `studio:lab-output:${PROJECT}`, expectedSha256: good }, 422, "FORMAT_UNSUPPORTED", "kind_excluded"],
      [{ owner: "studio", source: `studio:shot-still:${randomUUID()}:${SHOT}`, expectedSha256: good }, 404, "NOT_FOUND", "project_missing"],
      [{ owner: "studio", source: `studio:shot-still:${PROJECT}:${randomUUID()}`, expectedSha256: good }, 404, "NOT_FOUND", "shot_missing"],
      [{ owner: "studio", source: `studio:shot-take:${PROJECT}:${SHOT}:${randomUUID()}`, expectedSha256: good }, 404, "NOT_FOUND", "artifact_not_recorded"],
      [{ owner: "studio", source: `studio:run-receipt:${randomUUID()}`, expectedSha256: good }, 404, "NOT_FOUND", "receipt_unavailable"],
      [{ owner: "studio", source: SOURCES.still, expectedSha256: "e".repeat(64) }, 409, "SOURCE_CHANGED", "digest_mismatch"],
      [{ owner: "studio", source: `studio:shot-still:${PROJECT}:${linkShot.id}`, expectedSha256: good }, 409, "SOURCE_CHANGED", "not_regular_file"],
      [{ owner: "studio", source: `studio:shot-still:${PROJECT}:${climbShot.id}`, expectedSha256: good }, 409, "SOURCE_CHANGED", "path_traversal"],
      [{ owner: "studio", exportId: randomUUID(), source: SOURCES.still, expectedSha256: good }, 422, "SPEC_INVALID", "field_not_for_owner"],
      [{ owner: "forensics", exportId: randomUUID(), source: SOURCES.still, expectedSha256: good }, 422, "SPEC_INVALID", "field_not_for_owner"],
      [{ owner: "lab", source: SOURCES.still, expectedSha256: good }, 422, "SPEC_INVALID", "owner_unsupported"],
      [{ owner: "studio", source: SOURCES.still, expectedSha256: good, path: fileOf(REFS.still) }, 400, "UNKNOWN_FIELD", null],
    ];
    for (const [body, status, code, reason] of cases) {
      const r = await resolve(body);
      assert.equal(r.status, status, `${code}/${reason}: ${r.text}`);
      assert.equal(r.body.error.code, code);
      if (reason) assert.equal(r.body.error.details.reason, reason);
      assert.ok(!r.text.includes(OUT), "no host path in a refusal");
    }
    assert.equal(artifactCount(), count, "no refusal registered anything");
    assert.deepEqual(stagingLeft(), [], "and no refusal left a staging copy");
  } finally {
    writeFileSync(DB(), saved);
    rmSync(fileOf(linkRef), { force: true });
    rmSync(outside, { force: true });
  }
  assert.equal(studioState(), before);
});

test("SOURCE DRIFT: an original that changes while it is read publishes nothing, and the next resolve sees the new bytes", async () => {
  const scratch = outRef(`drift-${randomUUID()}.mp4`, `video/projects/${PROJECT}`);
  writeFileSync(fileOf(scratch), syntheticMp4("drift"));
  const db = JSON.parse(readFileSync(DB(), "utf8"));
  const saved = readFileSync(DB());
  const driftShot = mkShot({ id: randomUUID(), index: 3, clip: scratch });
  db.projects[0].shots.push(driftShot);
  writeFileSync(DB(), JSON.stringify(db));
  try {
    const source = `studio:shot-clip:${PROJECT}:${driftShot.id}`;
    const d = await described(source);
    const count = artifactCount();
    await assert.rejects(
      studio.resolveStudioInput({ owner: "studio", source, expectedSha256: d.sha256 }, `drift-${randomUUID()}`, { afterRead: (file) => appendFileSync(file, "x") }),
      (error) => error.code === "SOURCE_CHANGED" && error.details.reason === "changed_while_read",
    );
    assert.equal(artifactCount(), count, "nothing was published");
    assert.deepEqual(stagingLeft(), []);
    const r = await resolve({ owner: "studio", source, expectedSha256: d.sha256 });
    assert.equal(r.status, 409, "the old digest no longer names the file");
    assert.equal(r.body.error.details.reason, "digest_mismatch");
  } finally {
    writeFileSync(DB(), saved);
    rmSync(fileOf(scratch), { force: true });
  }
});

test("SEPARATE STORES: a Riemann store inside ComfyUI's media directory is refused before anything is read or written", async () => {
  const before = studioState();
  const count = artifactCount();
  const previous = process.env.COCKPIT_RIEMANN_ROOT;
  const nested = path.join(OUT, `riemann-${randomUUID()}`);
  process.env.COCKPIT_RIEMANN_ROOT = nested;
  try {
    const r = await resolve({ owner: "studio", source: SOURCES.still, expectedSha256: sha(MEDIA.still) });
    assert.equal(r.status, 503, r.text);
    assert.equal(r.body.error.details.reason, "riemann_store_overlaps_studio_media");
    assert.ok(!existsSync(path.join(nested, "artifacts", sha(MEDIA.still).slice(0, 2))), "no object was published among Studio's media");
    assert.deepEqual(existsSync(path.join(nested, "inputs")) ? readdirSync(path.join(nested, "inputs")) : [], [], "and no staging copy was made there");
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_RIEMANN_ROOT; else process.env.COCKPIT_RIEMANN_ROOT = previous;
    rmSync(nested, { recursive: true, force: true });
  }
  assert.equal(artifactCount(), count);
  assert.equal(studioState(), before);
});

// ── P11-T03: every supported kind round-trips byte for byte, metadata included ───────────────────────────────

test("P11-T03: pack → restore returns byte-identical files for every supported kind (PNG chunks, MP4 atoms, WAV header, receipt JSON) as a NEW artifact", async () => {
  const before = studioState();
  for (const [key, source] of Object.entries(SOURCES)) {
    const { artifact } = await resolved(source);
    const original = readFileSync(storage.resolveLocator(store.getArtifact(artifact.artifactId).locator));
    for (const encrypted of key === "still" || key === "clip" ? [false, true] : [false]) {
      const { container, restored } = await roundTrip(artifact, encrypted);
      assert.equal(container.kind, encrypted ? "zre-age" : "zre");
      assert.equal(restored.kind, "restored-file", "a NEW restored-file artifact");
      assert.notEqual(restored.artifactId, artifact.artifactId);
      const bytes = readFileSync(storage.resolveLocator(restored.locator));
      assert.ok(bytes.equals(original), `${key}${encrypted ? " (age)" : ""}: byte-identical`);
      if (!encrypted) {
        // Recoverable without Studio: the independent Python reference decoder reproduces the same bytes.
        const dir = mkdtempSync(path.join(os.tmpdir(), "p11-ref-"));
        try {
          writeFileSync(path.join(dir, "c.zre"), readFileSync(storage.resolveLocator(container.locator)));
          const r = spawnSync("python3", ["-I", "-B", path.join(process.cwd(), "scripts/riemann/reference/zre_reference.py"), "decode", path.join(dir, "c.zre"), path.join(dir, "out")], { encoding: "utf8", timeout: 120_000 });
          assert.equal(r.status, 0, r.stdout + r.stderr);
          assert.ok(readFileSync(path.join(dir, "out")).equals(original), `${key}: the Python reference decoder reproduces it`);
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
      if (key === "still") assert.deepEqual(pngChunks(bytes), pngChunks(MEDIA.still), "every PNG chunk, text metadata included, is preserved");
      if (key === "clip" || key === "master" || key === "take") assert.deepEqual(mp4Atoms(bytes), mp4Atoms(MEDIA[key]), "every top-level MP4 atom is preserved");
      if (key === "song") assert.equal(bytes.subarray(0, 44).toString("latin1"), MEDIA.song.subarray(0, 44).toString("latin1"), "the RIFF/WAVE header is preserved");
      if (key === "receipt") assert.deepEqual(JSON.parse(bytes.toString("utf8")), JSON.parse(original.toString("utf8")));
      const download = await call(artifactRoute.GET, new Request(`${BASE}/api/riemann/artifacts/${restored.artifactId}`), params(restored.artifactId));
      assert.equal(download.status, 200);
      assert.ok(download.buffer.equals(original), "the download is the exact bytes");
      assert.match(download.headers.get("content-disposition"), new RegExp(`filename="${restored.artifactId}\\.${EXT[key]}"`), "offered under the original's extension");
    }
  }
  assert.equal(studioState(), before, "no restore wrote into the project or over a Studio file");
});

test("a restored file that differs from its Studio source is never named as the original", () => {
  assert.equal(studio.studioDownloadExtension({ artifactId: randomUUID(), sha256: "0".repeat(64), kind: "restored-file", parents: [] }), null);
});

// ── Deep links and entry points ──────────────────────────────────────────────────────────────────────────────

test("the Archive with ZRE deep link names the Studio identity, survives the Riemann link parser, and drops anything else", async () => {
  const links = await import("@/lib/riemann/ui/links");
  for (const source of Object.values(SOURCES)) {
    const ref = refs.parseStudioSource(source);
    assert.equal(refs.studioSourceString(ref), source);
    const href = refs.studioArchiveHref(ref);
    const parsed = links.parseRiemannLink(new URL(`${BASE}${href}`).searchParams);
    assert.equal(parsed.view, "exports");
    assert.equal(parsed.source, source);
    assert.equal(links.riemannHref(parsed), href, "one canonical address");
  }
  for (const bad of ["/etc/passwd", "studio:shot-still:../x:y", "studio:model-weights:p", "studio:shot-still:a", `studio:shot-still:${"a".repeat(90)}:b`]) {
    assert.equal(links.parseRiemannLink({ view: "exports", source: bad }).source, null, bad);
  }
  assert.equal(links.riemannHref({ view: "data", source: SOURCES.still }), "/rnd/riemann?view=data", "the source belongs to Exports only");
  assert.equal(links.parseRiemannLink({ view: "exports", source: "studio" }).source, "studio");
});
