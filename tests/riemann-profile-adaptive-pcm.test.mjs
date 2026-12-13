/**
 * The ZRE profile adaptive-pcm/v1 format contract (docs/riemann/11-profile-adaptive-pcm-v1.md), checked against BOTH
 * decoders: the TypeScript reference (lib/riemann/profiles/adaptive-pcm.ts) and the independent Python decoder
 * (scripts/riemann/reference/zre_reference.py). Golden vectors: tests/fixtures/riemann/zre-adaptive-pcm-v1 (recipes in
 * tests/riemann-adaptive-pcm-golden.mjs). Backward compatibility: every v1 golden vector still decodes, every v1 reader
 * refuses a profile file with FORMAT_UNSUPPORTED / "magic" and emits nothing, and the v1 codec allowlist is unchanged.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { decodeZre, encodeZreBytes, inspectZre, parseManifest } from "../lib/riemann/container/index.ts";
import { MANIFEST_CODEC_FOR, PRODUCTION_CODEC_IDS, RiemannContractError } from "../lib/riemann/contracts.ts";
import { createArm } from "../lib/riemann/benchmarks/arms.ts";
import { encodeResearchEnvelope } from "../lib/riemann/benchmarks/artifacts.ts";
import * as profile from "../lib/riemann/profiles/adaptive-pcm.ts";
import { run as offlineCli } from "../scripts/riemann/offline/zre.mjs";
import { RECIPES, VECTORS } from "./riemann-adaptive-pcm-golden.mjs";

const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/riemann/zre-adaptive-pcm-v1/", import.meta.url));
const V1_FIXTURES = fileURLToPath(new URL("./fixtures/riemann/zre-v1/", import.meta.url));
const sha = (b) => createHash("sha256").update(b).digest("hex");

function python(...args) {
  const r = spawnSync("python3", ["-I", "-B", REFERENCE, ...args], { encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return r;
}

function scratch() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zrap-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function vectors() {
  return readdirSync(FIXTURES).filter((f) => f.endsWith(".zrap")).sort().map((f) => ({
    name: f.replace(/\.zrap$/, ""), file: path.join(FIXTURES, f), bytes: readFileSync(path.join(FIXTURES, f)),
    record: JSON.parse(readFileSync(path.join(FIXTURES, f.replace(/\.zrap$/, ".json")), "utf8")),
  }));
}

async function refusalOf(promise) {
  try { await promise; } catch (error) {
    assert.ok(error instanceof RiemannContractError, `not a contract error: ${error}`);
    return { code: error.code, reason: error.details.reason };
  }
  assert.fail("expected a refusal");
}

async function streamOf(bytes) {
  const parts = [];
  await decodeZre([bytes.subarray(profile.PROFILE_PREFIX_BYTES)], { sink: (b) => { parts.push(Buffer.from(b)); } });
  return Buffer.concat(parts);
}

async function wrapStream(stream, codec = "zstd") {
  const { container } = await encodeZreBytes(stream, { codec, level: 3, chunkTarget: 4 * 1024 * 1024 });
  return Buffer.concat([Buffer.from(profile.PROFILE_PREFIX), Buffer.from(container)]);
}

test("every golden vector is listed by the recipes, and both decoders restore it to its rebuilt source", async () => {
  const all = vectors();
  assert.deepEqual(all.map((v) => v.name), VECTORS.map(([name]) => name).sort());
  const py = JSON.parse(python("profile-verify-batch", ...all.map((v) => v.file)).stdout);
  assert.equal(py.length, all.length);
  for (const [i, v] of all.entries()) {
    const source = RECIPES[v.record.recipe].source();
    assert.equal(sha(source), v.record.source_sha256, `${v.name}: the recipe rebuilds its source`);
    assert.equal(sha(v.bytes), v.record.file_sha256, `${v.name}: fixture bytes are the recorded ones`);
    const ts = await profile.decodeAdaptivePcmProfile(v.bytes);
    assert.equal(ts.restoredSha256, v.record.source_sha256, `${v.name}: TS restores the source`);
    assert.deepEqual(Buffer.from(ts.restored), Buffer.from(source));
    assert.equal(ts.candidate.index, v.record.candidate_index);
    assert.equal(ts.candidate.sampledBytes, v.record.sampled_bytes);
    assert.equal(ts.streamSha256, v.record.stream_sha256);
    const p = py[i];
    assert.equal(p.ok, true, `${v.name}: python ${p.code}/${p.reason}`);
    assert.equal(p.restored_sha256, v.record.source_sha256, `${v.name}: Python restores the source`);
    assert.equal(p.candidate_index, v.record.candidate_index);
    assert.equal(p.sampled_bytes, v.record.sampled_bytes);
    assert.equal(p.stream_sha256, v.record.stream_sha256);
    assert.equal(p.file_sha256, v.record.file_sha256);
  }
});

test("conformance: the TS reference reproduces every vector's adaptive stream for its recorded candidate (the P14 target)", async () => {
  for (const v of vectors()) {
    const source = RECIPES[v.record.recipe].source();
    const forced = await profile.encodeAdaptivePcmProfileWithCandidate(source, v.record.candidate_index);
    assert.equal(forced.streamSha256, v.record.stream_sha256, `${v.name}: stream bytes for candidate ${v.record.candidate_index}`);
    if (v.record.selected_by === "selector" && v.record.generator.zstd === process.versions.zstd) {
      // Same Zstd build as the generator: the selection and the whole file reproduce exactly.
      const selected = await profile.encodeAdaptivePcmProfile(source);
      assert.equal(selected.candidate.index, v.record.candidate_index, `${v.name}: selection`);
      assert.equal(sha(selected.artifact), v.record.file_sha256, `${v.name}: file bytes`);
    }
  }
});

test("the vectors cover every candidate as SELECTED and as FORCED, both adapter modes, and the edge sources", () => {
  const all = vectors().map((v) => v.record);
  const selected = new Set(all.filter((r) => r.selected_by === "selector").map((r) => r.candidate_index));
  const forced = new Set(all.filter((r) => r.selected_by === "forced").map((r) => r.candidate_index));
  assert.deepEqual([...selected].sort(), [0, 1, 2, 3, 4], "the frozen selector chose every branch on some recipe");
  assert.deepEqual([...forced].sort(), [0, 1, 2, 3, 4]);
  const modes = new Set(all.filter((r) => r.candidate_index >= 2 && r.adapter_mode).map((r) => r.adapter_mode));
  assert.deepEqual([...modes].sort(), ["adapted", "opaque"]);
  for (const recipe of ["empty", "three-bytes", "wav-near-constant", "wav-empty-data", "wav-odd-tail-list-trailing", "wav-extensible-s16-6ch", "wav-s24-mono", "wav-s32-stereo-extremes", "wav-s16-mono-beyond-window"]) {
    assert.ok(all.some((r) => r.recipe === recipe), recipe);
  }
  assert.ok(all.some((r) => r.sampled_bytes === 262144 && r.source_bytes > 262144), "a source longer than the window records the window");
});

test("a profile file is byte for byte the H-CMP-2 candidate arm's artifact", async () => {
  const arm = createArm(profile.ADAPTIVE_PCM_PROFILE.armId, { chunkRawBytes: 4 * 1024 * 1024 });
  const ctx = { now: () => process.hrtime.bigint() };
  for (const recipe of ["wav-s16-stereo-correlated", "raw-u16-ramp", "empty"]) {
    const source = RECIPES[recipe].source();
    const armed = await arm.encode(Uint8Array.from(source), ctx);
    const own = await profile.encodeAdaptivePcmProfile(Uint8Array.from(source));
    assert.deepEqual(Buffer.from(own.artifact), Buffer.from(armed.artifact), recipe);
  }
  assert.deepEqual(Buffer.from(profile.PROFILE_PREFIX), Buffer.from(encodeResearchEnvelope(profile.ADAPTIVE_PCM_PROFILE.transformId, new Uint8Array(0))));
  assert.equal(profile.PROFILE_PREFIX_BYTES, 34);
});

test("backward compatibility: every v1 golden vector still decodes in both decoders, and the v1 allowlist is unchanged", async () => {
  const names = readdirSync(V1_FIXTURES).filter((f) => f.endsWith(".zre")).sort();
  assert.equal(names.length, 4);
  for (const name of names) {
    const expected = JSON.parse(readFileSync(path.join(V1_FIXTURES, name.replace(/\.zre$/, ".json")), "utf8"));
    const parts = [];
    const v = await decodeZre([readFileSync(path.join(V1_FIXTURES, name))], { sink: (b) => { parts.push(Buffer.from(b)); } });
    assert.equal(v.originalSha256, expected.source_sha256);
    assert.equal(sha(Buffer.concat(parts)), expected.source_sha256);
  }
  const py = JSON.parse(python("verify-batch", ...names.map((n) => path.join(V1_FIXTURES, n))).stdout);
  assert.ok(py.every((r) => r.ok), JSON.stringify(py));
  assert.deepEqual([...PRODUCTION_CODEC_IDS], ["raw/v1", "zstd/v1"]);
  assert.deepEqual({ ...MANIFEST_CODEC_FOR }, { "raw/v1": "raw", "zstd/v1": "zstd" });
  // A v1 manifest naming the profile as a codec is still refused.
  const manifest = Buffer.from(JSON.stringify({ encoder: { name: "x", version: "1" }, encoding: { codec: "adaptive-pcm", dictionary: "none", preservation_scope: "whole_file", transform: "none" }, original: { byte_length: 0, sha256: "0".repeat(64) }, schema: "zre.manifest.v1" }));
  assert.throws(() => parseManifest(manifest), (e) => e.code === "FORMAT_UNSUPPORTED" && e.details.reason === "manifest_codec");
});

test("old readers refuse a profile file with FORMAT_UNSUPPORTED / magic and emit nothing", async () => {
  const v = vectors().find((x) => x.name === "wav-s16-stereo-correlated.forced-4");
  let emitted = 0;
  assert.deepEqual(await refusalOf(decodeZre([v.bytes], { sink: () => { emitted++; } })), { code: "FORMAT_UNSUPPORTED", reason: "magic" });
  assert.equal(emitted, 0);
  assert.deepEqual(await refusalOf(inspectZre([v.bytes])), { code: "FORMAT_UNSUPPORTED", reason: "magic" });
  const py = python("verify", v.file);
  assert.equal(py.status, 4);
  assert.deepEqual(JSON.parse(py.stdout), { ok: false, code: "FORMAT_UNSUPPORTED", reason: "magic" });
  const w = scratch();
  try {
    const target = path.join(w.dir, "restored.bin");
    let out = "";
    const code = await offlineCli(["restore", v.file, "--output", target, "--json"], { stdout: (s) => { out += s; }, stderr: () => {} });
    assert.equal(code, 4);
    assert.equal(JSON.parse(out).error.code, "FORMAT_UNSUPPORTED");
    assert.equal(existsSync(target), false, "no output exists");
    assert.deepEqual(readdirSync(w.dir), [], "no partial file either");
    const pyTarget = path.join(w.dir, "py.bin");
    assert.equal(python("decode", v.file, pyTarget).status, 4);
    assert.equal(existsSync(pyTarget), false);
  } finally { w.cleanup(); }
});

test("the Python profile-decode writes exactly the source and never replaces an existing file", () => {
  const v = vectors().find((x) => x.name === "wav-odd-tail-list-trailing.forced-4");
  const w = scratch();
  try {
    const target = path.join(w.dir, "out.wav");
    const r = python("profile-decode", v.file, target);
    assert.equal(r.status, 0, r.stdout);
    assert.equal(sha(readFileSync(target)), v.record.source_sha256);
    assert.equal(python("profile-decode", v.file, target).status, 5, "an existing target is refused");
  } finally { w.cleanup(); }
});

/** Each case: a name, the expected refusal, and the file bytes; both decoders must answer it identically. */
async function refusalCorpus() {
  const get = (name) => vectors().find((x) => x.name === name);
  const modular = get("wav-s16-stereo-correlated.forced-4");
  const delta = get("wav-s16-stereo-correlated.forced-2");
  const sm = await streamOf(modular.bytes);
  const sd = await streamOf(delta.bytes);
  const dataOffset = sm.readUInt32LE(7);
  const tStart = 19 + dataOffset;
  const edit = (base, fn) => { const s = Buffer.from(base); fn(s); return s; };
  const cases = [];
  const add = (name, code, reason, bytes) => cases.push({ name, code, reason, bytes });
  add("magic", "FORMAT_UNSUPPORTED", "profile_magic", edit(modular.bytes, (b) => { b[0] ^= 1; }));
  add("v1 container alone", "FORMAT_UNSUPPORTED", "profile_magic", Buffer.from(modular.bytes.subarray(34)));
  add("identifier byte", "FORMAT_UNSUPPORTED", "profile_identifier", edit(modular.bytes, (b) => { b[20] ^= 1; }));
  add("another research envelope", "FORMAT_UNSUPPORTED", "profile_identifier", Buffer.from(encodeResearchEnvelope("research:wav.v1/identity", modular.bytes.subarray(34))));
  add("truncated prefix", "INTEGRITY_FAILED", "truncated", Buffer.from(modular.bytes.subarray(0, 20)));
  add("payload bit flip", "INTEGRITY_FAILED", "stored_sha256", edit(modular.bytes, (b) => { b[34 + 128 + modular.bytes.readUInt32LE(34 + 20) + 96 + 5] ^= 1; }));
  add("trailing byte", "INTEGRITY_FAILED", "trailing_data", Buffer.concat([modular.bytes, Buffer.of(0)]));
  add("inner raw container", "INTEGRITY_FAILED", "profile_inner_codec", await wrapStream(sm, "raw"));
  add("stream version", "INTEGRITY_FAILED", "adaptive_header", await wrapStream(edit(sm, (s) => { s[0] = 2; })));
  add("stream shorter than its header", "INTEGRITY_FAILED", "adaptive_header", await wrapStream(sm.subarray(0, 5)));
  add("unknown candidate", "INTEGRITY_FAILED", "adaptive_candidate", await wrapStream(edit(sm, (s) => { s[1] = 5; })));
  add("sampled beyond budget", "INTEGRITY_FAILED", "adaptive_budget", await wrapStream(edit(sm, (s) => { s.writeUInt32LE(262145, 2); })));
  add("sampled not min(N, window)", "INTEGRITY_FAILED", "adaptive_sampled_bytes", await wrapStream(edit(sm, (s) => { s.writeUInt32LE(s.readUInt32LE(2) - 1, 2); })));
  add("adapter mode", "INTEGRITY_FAILED", "adapter_stream_mode", await wrapStream(edit(sm, (s) => { s[6] = 7; })));
  add("adapter body empty", "INTEGRITY_FAILED", "adapter_stream_empty", await wrapStream(sm.subarray(0, 6)));
  add("WAV body truncated", "INTEGRITY_FAILED", "wav_body_truncated", await wrapStream(sm.subarray(0, 12)));
  add("WAV regions overrun", "INTEGRITY_FAILED", "wav_body_bounds", await wrapStream(edit(sm, (s) => { s.writeUInt32LE(s.readUInt32LE(15) + 1, 15); })));
  add("stored WAV header out of profile", "INTEGRITY_FAILED", "wav_body_header", await wrapStream(edit(sm, (s) => { s.writeUInt16LE(0, 19 + 22); })));
  add("modular version", "INTEGRITY_FAILED", "modular_header", await wrapStream(edit(sm, (s) => { s[tStart] = 2; })));
  add("modular non-unit matrix", "INTEGRITY_FAILED", "modular_non_unit", await wrapStream(edit(sm, (s) => { s.writeInt16LE(2, tStart + 14); s.writeInt16LE(0, tStart + 16); s.writeInt16LE(0, tStart + 18); s.writeInt16LE(1, tStart + 20); })));
  add("modular frames", "INTEGRITY_FAILED", "sample_stream_length", await wrapStream(edit(sm, (s) => { s.writeUInt32LE(s.readUInt32LE(tStart + 3) + 1, tStart + 3); })));
  const truncatedSide = Buffer.concat([sm.subarray(0, tStart), sm.subarray(tStart, tStart + 10)]);
  truncatedSide.writeUInt32LE(10, 15);
  add("modular side truncated", "INTEGRITY_FAILED", "modular_truncated", await wrapStream(truncatedSide));
  const shortSamples = Buffer.from(sd.subarray(0, sd.length - 1));
  shortSamples.writeUInt32LE(shortSamples.readUInt32LE(15) - 1, 15);
  add("restored samples short", "INTEGRITY_FAILED", "wav_body_samples", await wrapStream(shortSamples));
  return cases;
}

test("refusals: both decoders refuse every malformed file with the same named code and reason, and return nothing", async () => {
  const cases = await refusalCorpus();
  const w = scratch();
  try {
    const files = cases.map((c, i) => { const f = path.join(w.dir, `${i}.zrap`); writeFileSync(f, c.bytes); return f; });
    const py = JSON.parse(python("profile-verify-batch", ...files).stdout);
    for (const [i, c] of cases.entries()) {
      assert.deepEqual(await refusalOf(profile.decodeAdaptivePcmProfile(c.bytes)), { code: c.code, reason: c.reason }, `TS: ${c.name}`);
      assert.deepEqual({ ok: py[i].ok, code: py[i].code, reason: py[i].reason }, { ok: false, code: c.code, reason: c.reason }, `Python: ${c.name}`);
    }
  } finally { w.cleanup(); }
});

test("bounds: the stream bound covers every vector, and header-only inspection bounds the restored length", async () => {
  for (const v of vectors()) {
    assert.ok(BigInt(v.record.stream_bytes) <= profile.profileStreamBound(BigInt(v.record.source_bytes)), v.name);
    assert.ok(BigInt(v.record.file_bytes) <= profile.profileFileBound(BigInt(v.record.source_bytes), 4 * 1024 * 1024), v.name);
    const inspected = await profile.inspectAdaptivePcmProfile([v.bytes.subarray(0, 7), v.bytes.subarray(7)]);
    assert.equal(inspected.streamBytes, BigInt(v.record.stream_bytes));
    assert.ok(BigInt(v.record.source_bytes) <= inspected.restoredBytesBound, v.name);
  }
  assert.deepEqual(await refusalOf(profile.inspectAdaptivePcmProfile([Buffer.from("RIFF....WAVE")])), { code: "FORMAT_UNSUPPORTED", reason: "profile_magic" });
});

test("source eligibility: only an in-profile PCM WAV within the declared size", () => {
  const wav = RECIPES["wav-s16-stereo-correlated"].source();
  assert.equal(profile.sourceEligibility(wav, 16 * 1024 * 1024).eligible, true);
  assert.equal(profile.sourceEligibility(wav, wav.length - 1).reason, "source_too_large");
  assert.equal(profile.sourceEligibility(RECIPES["wav-u8-unsupported"].source(), 1 << 20).reason, "source_not_pcm_wav");
  assert.equal(profile.sourceEligibility(RECIPES["raw-u16-ramp"].source(), 1 << 20).reason, "source_not_pcm_wav");
  assert.equal(profile.sourceEligibility(RECIPES["wav-extensible-s16-6ch"].source(), 1 << 20).eligible, true);
});
