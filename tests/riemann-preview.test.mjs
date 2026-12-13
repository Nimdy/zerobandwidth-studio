// GET /api/riemann/artifacts/[id]/preview: a server-computed preview of one published artifact from at most its first
// 16 MiB, through the P13 adapters' own parsers (pcm-wav, safetensors, ply) and byte statistics for everything; cached
// per artifact SHA-256 in Riemann's private reports storage. Artifacts are made through the real upload routes.
// Isolated database and storage (tests/setup.mjs). No GPU.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const { cockpitDb } = await import("@/lib/server/sqlite");
const preview = await import("@/lib/riemann/preview-server");
const uploadsRoute = await import("@/app/api/riemann/uploads/route");
const bytesRoute = await import("@/app/api/riemann/uploads/[id]/bytes/route");
const previewRoute = await import("@/app/api/riemann/artifacts/[id]/preview/route");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const MiB = 1024 * 1024;
const params = (id) => ({ params: Promise.resolve({ id }) });

async function publish(bytes, label) {
  const reserve = await uploadsRoute.POST(new Request(`${BASE}/api/riemann/uploads`, {
    method: "POST",
    body: JSON.stringify({ apiVersion: V, declaredBytes: String(bytes.length), purpose: "input", label }),
    headers: { "content-type": "application/json", "idempotency-key": `preview-${randomUUID()}` },
  }));
  assert.equal(reserve.status, 201);
  const { upload } = await reserve.json();
  const put = await bytesRoute.PUT(new Request(`${BASE}/api/riemann/uploads/${upload.uploadId}/bytes`, {
    method: "PUT", body: bytes, headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) },
  }), params(upload.uploadId));
  assert.equal(put.status, 201);
  return (await put.json()).artifact;
}

async function getPreview(id) {
  const response = await previewRoute.GET(new Request(`${BASE}/api/riemann/artifacts/${id}/preview`), params(id));
  const body = await response.json();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.apiVersion, V);
  assert.equal(typeof body.requestId, "string");
  return { status: response.status, body };
}

const rowCounts = () => Object.fromEntries((cockpitDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'riemann_%'").all())
  .map(({ name }) => [name, cockpitDb().prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n]));

// --- fixtures -------------------------------------------------------------------------------------------------
const ascii = (s) => Buffer.from(s, "latin1");
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };

function wav({ channels, rate, frames, sampleOf }) {
  const align = channels * 2;
  const data = Buffer.alloc(frames * align);
  for (let f = 0; f < frames; f++) for (let c = 0; c < channels; c++) data.writeInt16LE(sampleOf(f, c), f * align + c * 2);
  const fmt = Buffer.concat([u16(1), u16(channels), u32(rate), u32(rate * align), u16(align), u16(16)]);
  const body = Buffer.concat([ascii("WAVE"), ascii("fmt "), u32(fmt.length), fmt, ascii("data"), u32(data.length), data]);
  return Buffer.concat([ascii("RIFF"), u32(body.length), body]);
}

function safetensors(entries) {
  // entries: [{name, dtype, shape, bytes}], laid out contiguously in order.
  const header = {};
  let offset = 0;
  for (const e of entries) { header[e.name] = { dtype: e.dtype, shape: e.shape, data_offsets: [offset, offset + e.bytes.length] }; offset += e.bytes.length; }
  let json = Buffer.from(JSON.stringify(header));
  const pad = (8 - (json.length % 8)) % 8;
  json = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const len = Buffer.alloc(8); len.writeUInt32LE(json.length, 0);
  return Buffer.concat([len, json, ...entries.map((e) => e.bytes)]);
}
const f32 = (values) => { const b = Buffer.alloc(4 * values.length); values.forEach((v, i) => b.writeFloatLE(v, 4 * i)); return b; };
const i32 = (values) => { const b = Buffer.alloc(4 * values.length); values.forEach((v, i) => b.writeInt32LE(v, 4 * i)); return b; };
const bf16 = (values) => { const b = Buffer.alloc(2 * values.length); values.forEach((v, i) => { const t = Buffer.alloc(4); t.writeFloatBE(v); b.writeUInt16LE(t.readUInt16BE(0), 2 * i); }); return b; };

// --- tests ----------------------------------------------------------------------------------------------------

test("a 16-bit stereo WAV previews as a pcm-waveform: format facts from the adapter, a bounded envelope that brackets the signal", async () => {
  const rate = 44100;
  const frames = 44100; // one second
  const amp = [16000, 8000];
  const bytes = wav({ channels: 2, rate, frames, sampleOf: (f, c) => Math.round(amp[c] * Math.sin((2 * Math.PI * 441 * f) / rate)) });
  const artifact = await publish(bytes, "tone.wav");
  const before = rowCounts();
  const { status, body } = await getPreview(artifact.artifactId);
  assert.equal(status, 200, JSON.stringify(body).slice(0, 300));
  assert.equal(body.kind, "pcm-waveform");
  assert.deepEqual(body.adapter, { detected: "pcm-wav", refusal: null });
  assert.equal(body.channels, 2);
  assert.equal(body.sampleRate, rate);
  assert.equal(body.bitsPerSample, 16);
  assert.equal(body.frames, frames);
  assert.equal(body.durationSeconds, 1);
  assert.equal(body.envelopeFrames, frames);
  assert.equal(body.envelope.length, 2);
  for (let c = 0; c < 2; c++) {
    const env = body.envelope[c];
    assert.equal(env.length, 2048, "at most 2,048 buckets per channel");
    const lo = Math.min(...env.map((b) => b.min));
    const hi = Math.max(...env.map((b) => b.max));
    const full = amp[c] / 32768;
    assert.ok(Math.abs(hi - full) < 1e-3 && Math.abs(lo + full) < 1e-3, `channel ${c}: [${lo}, ${hi}] vs ±${full}`);
    assert.ok(env.every((b) => b.min <= b.max && b.min >= -1 && b.max <= 1));
  }
  assert.deepEqual(body.sample, { bytesRead: String(bytes.length), totalBytes: String(bytes.length), complete: true });
  assert.equal(body.byteStats.histogram.length, 256);
  assert.equal(body.byteStats.histogram.reduce((a, b) => a + b, 0), bytes.length);
  assert.equal(body.artifactId, artifact.artifactId);
  assert.equal(body.sha256, artifact.sha256);
  assert.deepEqual(rowCounts(), before, "a preview writes no database row");

  // A short WAV has fewer buckets than frames would allow: one bucket per frame.
  const tiny = await publish(wav({ channels: 1, rate: 8000, frames: 10, sampleOf: (f) => f * 1000 - 5000 }), "tiny.wav");
  const t = (await getPreview(tiny.artifactId)).body;
  assert.equal(t.envelope[0].length, 10);
  assert.deepEqual(t.envelope[0][0], { min: -5000 / 32768, max: -5000 / 32768 });
});

test("a safetensors file previews as tensors: names, dtypes and shapes from the validated header, float stats only", async () => {
  const bytes = safetensors([
    { name: "weight", dtype: "F32", shape: [2, 3], bytes: f32([1, -2, 3.5, 0, 4, -1]) },
    { name: "bias", dtype: "F32", shape: [3], bytes: f32([0.5, NaN, Infinity]) },
    { name: "index", dtype: "I32", shape: [4], bytes: i32([1, 2, 3, 4]) },
    { name: "scale", dtype: "BF16", shape: [4], bytes: bf16([1.5, -3, -Infinity, NaN]) },
  ]);
  const artifact = await publish(bytes, "model.safetensors");
  const { status, body } = await getPreview(artifact.artifactId);
  assert.equal(status, 200);
  assert.equal(body.kind, "tensor");
  assert.deepEqual(body.adapter, { detected: "safetensors", refusal: null });
  assert.equal(body.tensorCount, 4);
  assert.equal(body.tensorsTruncated, false);
  const by = Object.fromEntries(body.tensors.map((t) => [t.name, t]));
  assert.deepEqual(by.weight, { name: "weight", dtype: "F32", shape: [2, 3], stats: { min: -2, max: 4, mean: 5.5 / 6, nanCount: 0, infCount: 0 } });
  assert.deepEqual(by.bias.stats, { min: 0.5, max: 0.5, mean: 0.5, nanCount: 1, infCount: 1 });
  assert.equal(by.index.stats, null, "integer tensors carry no stats");
  assert.deepEqual(by.index.shape, [4]);
  assert.deepEqual(by.scale.stats, { min: -3, max: 1.5, mean: -0.75, nanCount: 1, infCount: 1 });
  assert.equal(body.sample.complete, true);
  assert.equal(body.byteStats.histogram.length, 256);

  // A file the adapter refuses is still detected by its format, with the adapter's own refusal, and byte-stats only.
  const broken = Buffer.from(bytes);
  broken.writeUInt32LE(0x7fffffff, 0); // header length beyond the file
  const refused = (await getPreview((await publish(broken, "broken.safetensors")).artifactId)).body;
  assert.equal(refused.kind, "byte-stats");
  assert.equal(refused.adapter.detected, "safetensors");
  assert.equal(typeof refused.adapter.refusal.code, "string");
  assert.equal(typeof refused.adapter.refusal.detail, "string");
});

test("random bytes are byte-stats only, entropy about 8 bits per byte; a PLY is detected by its adapter", async () => {
  const bytes = randomBytes(256 * 1024);
  const { body } = await getPreview((await publish(bytes, "noise.bin")).artifactId);
  assert.equal(body.kind, "byte-stats");
  assert.deepEqual(body.adapter, { detected: null, refusal: null });
  assert.ok(body.entropyBitsPerByte > 7.9 && body.entropyBitsPerByte <= 8, String(body.entropyBitsPerByte));
  assert.deepEqual(body.histogram, body.byteStats.histogram);
  assert.equal(body.entropyBitsPerByte, body.byteStats.entropyBitsPerByte);
  assert.ok(Math.abs(body.zeroFraction - 1 / 256) < 0.002);
  assert.ok(Math.abs(body.printableFraction - 98 / 256) < 0.01);

  const ply = Buffer.concat([ascii("ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nend_header\n"), f32([1, 2, 3, 4])]);
  const p = (await getPreview((await publish(ply, "points.ply")).artifactId)).body;
  assert.equal(p.kind, "byte-stats");
  assert.deepEqual(p.adapter, { detected: "ply", refusal: null });
});

test("THE READ BOUND: a file over 16 MiB is previewed from its first 16 MiB only, and says so", async () => {
  assert.equal(preview.PREVIEW_READ_MAX_BYTES, 16 * MiB);
  // 16 MiB of zeros, then 1 MiB of 0xFF: any byte read past the bound shows up in the histogram.
  const bytes = Buffer.concat([Buffer.alloc(16 * MiB, 0), Buffer.alloc(MiB, 0xff)]);
  const artifact = await publish(bytes, "big.bin");
  const { status, body } = await getPreview(artifact.artifactId);
  assert.equal(status, 200);
  assert.deepEqual(body.sample, { bytesRead: String(16 * MiB), totalBytes: String(17 * MiB), complete: false });
  assert.equal(body.histogram[0xff], 0, "no byte past the bound was read");
  assert.equal(body.histogram[0], 16 * MiB);
  assert.equal(body.zeroFraction, 1);

  // A safetensors file past the bound is named, with a limit refusal: the adapter validates whole files only.
  const big = safetensors([{ name: "w", dtype: "F32", shape: [4 * MiB + 16], bytes: Buffer.alloc(4 * (4 * MiB + 16)) }]);
  assert.ok(big.length > 16 * MiB);
  const s = (await getPreview((await publish(big, "big.safetensors")).artifactId)).body;
  assert.equal(s.kind, "byte-stats");
  assert.equal(s.adapter.detected, "safetensors");
  assert.equal(s.adapter.refusal.code, "limit");
  assert.equal(s.sample.complete, false);

  // A WAV past the bound: format facts are the whole file's, the envelope covers only the frames inside the bound.
  const frames = 5 * 1024 * 1024; // mono 16-bit: 10 MiB … stereo 20 MiB
  const longWav = wav({ channels: 2, rate: 48000, frames, sampleOf: (f) => (f < 3 * MiB ? 100 : -30000) });
  const w = (await getPreview((await publish(longWav, "long.wav")).artifactId)).body;
  assert.equal(w.kind, "pcm-waveform");
  assert.equal(w.frames, frames);
  assert.equal(w.sample.complete, false);
  assert.equal(w.envelopeFrames, Math.floor((16 * MiB - 44) / 4));
  assert.ok(w.envelopeFrames < frames);
  assert.equal(w.envelope[0].length, 2048);
});

test("the preview is cached per SHA-256: served from the cache, recomputed when the cache is missing or malformed", async () => {
  const bytes = randomBytes(4096);
  const artifact = await publish(bytes, "cached.bin");
  const first = await getPreview(artifact.artifactId);
  assert.equal(first.body.cached, false);
  const file = preview.previewCachePath(artifact.sha256);
  assert.ok(existsSync(file), "the preview was written to the reports cache");
  const cachedDoc = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(cachedDoc.sha256, artifact.sha256);
  const second = await getPreview(artifact.artifactId);
  assert.equal(second.body.cached, true);
  const strip = ({ requestId, cached, ...rest }) => rest;
  assert.deepEqual(strip(second.body), strip(first.body), "the cached preview is identical");

  // Served from the cache without reading the object: a marked (still well-formed) cache entry is what comes back.
  writeFileSync(file, JSON.stringify({ ...cachedDoc, preview: { ...cachedDoc.preview, entropyBitsPerByte: 1.25 } }));
  assert.equal((await getPreview(artifact.artifactId)).body.entropyBitsPerByte, 1.25);
  // A malformed cache entry is never trusted: recomputed and rewritten.
  writeFileSync(file, "{not json");
  const recomputed = await getPreview(artifact.artifactId);
  assert.equal(recomputed.body.cached, false);
  assert.equal(recomputed.body.entropyBitsPerByte, first.body.entropyBitsPerByte);
  // A cache entry for other bytes (wrong sha) is never trusted.
  writeFileSync(file, JSON.stringify({ ...cachedDoc, sha256: "0".repeat(64) }));
  assert.equal((await getPreview(artifact.artifactId)).body.cached, false);
  unlinkSync(file);
  assert.equal((await getPreview(artifact.artifactId)).body.cached, false);
  assert.ok(existsSync(file));
});

test("a Studio artifact's preview reads the Lab's own copy of it; a Forensics reference held by its owner is still 404 (walkthrough defect 7, mutation-checked)", async () => {
  const store = await import("@/lib/riemann/store-server");
  const bytes = randomBytes(4096);
  const uploaded = await publish(bytes, "studio-copy-preview");
  const record = store.getArtifact(uploaded.artifactId);
  // A Studio copy (integrations/studio-server.ts): the same content-addressed object in Riemann's store, owner "studio".
  const studio = store.insertArtifact({ sha256: record.sha256, byteLength: BigInt(record.byteLength), kind: "opaque-source", owner: "studio", locator: record.locator });
  const served = await getPreview(studio.artifactId);
  assert.equal(served.status, 200, JSON.stringify(served.body));
  assert.equal(served.body.artifactId, studio.artifactId);
  assert.equal(served.body.sha256, record.sha256);
  assert.equal(served.body.sample.totalBytes, "4096");
  // A Forensics export is a reference: its bytes stay with the Forensics owner, and no preview is offered.
  const forensic = store.insertArtifact({ sha256: "f".repeat(64), byteLength: BigInt(10), kind: "forensic-export", owner: "forensics", locator: `forensics-export:${randomUUID()}` });
  const refused = await getPreview(forensic.artifactId);
  assert.equal(refused.status, 404);
  assert.match(refused.body.error.message, /held by their owner/);
});

test("a malformed id is 400 INVALID_ID; an unknown one is 404 NOT_FOUND", async () => {
  const bad = await getPreview("not-a-uuid");
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, "INVALID_ID");
  const missing = await getPreview(randomUUID());
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, "NOT_FOUND");
});
