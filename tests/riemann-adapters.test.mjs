/**
 * P13-T01..T04, T06/T07 — domain adapters: capability contract, PCM/WAV, safetensors and binary PLY.
 *
 * Every test asserts observable behaviour: detection results and refusal codes, whole-file byte-exact restoration
 * through the registered research transforms (in-profile files take the adapted path, everything else passes through
 * opaque), separate sample-exactness, raw-bit preservation of float specials, record order, bounded output, and
 * refusal of hostile headers BEFORE anything is sized from them.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  ADAPTER_CAPABILITIES,
  parsePly,
  parseSafetensors,
  parseWav,
  plyTransform,
  safetensorsTransform,
  sampleExact,
  streamMode,
  wavTransform,
} from "../lib/riemann/adapters/index.ts";
import { RESEARCH_TRANSFORM_IDS, createArm, researchTransform, verifyArtifact } from "../lib/riemann/benchmarks/index.ts";
import { SeededRng, generateFixture } from "../lib/riemann/datasets/index.ts";

const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u32 = (v) => Uint8Array.of(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
const u16 = (v) => Uint8Array.of(v & 0xff, (v >>> 8) & 0xff);
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const chunk = (id, payload) => cat(ascii(id), u32(payload.length), payload, payload.length & 1 ? Uint8Array.of(0) : new Uint8Array(0));

const PCM_GUID = Uint8Array.of(0x01, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71);

function fmtChunk({ tag = 1, channels = 2, rate = 48000, bits = 16, extensible = false, validBits = bits, subformat = PCM_GUID } = {}) {
  const align = channels * (bits / 8);
  const base = cat(u16(extensible ? 0xfffe : tag), u16(channels), u32(rate), u32(rate * align), u16(align), u16(bits));
  return chunk("fmt ", extensible ? cat(base, u16(22), u16(validBits), u32(3), subformat) : base);
}

function makeWav({ fmt = {}, samples, before = [], after = [], trailing = new Uint8Array(0), dataFirst = false } = {}) {
  const data = chunk("data", samples);
  const f = fmtChunk(fmt);
  const body = cat(ascii("WAVE"), ...before, ...(dataFirst ? [data, f] : [f, data]), ...after);
  return cat(ascii("RIFF"), u32(body.length), body, trailing);
}

const rng = new SeededRng("riemann-test/adapters", "1");
const WAV_IDS = RESEARCH_TRANSFORM_IDS.filter((id) => id.startsWith("research:wav.v1/"));

function roundTrip(transform, bytes) {
  const before = bytes.slice();
  const stream = transform.forward(bytes);
  assert.deepEqual(bytes, before, "forward leaves its input intact");
  assert.deepEqual(transform.inverse(stream), bytes, `${transform.transformId} restores the whole file (${bytes.length} bytes)`);
  return stream;
}

test("contract: every offered adapter declares a whole-file boundary, no loss, opaque passthrough and bounds", () => {
  assert.deepEqual(ADAPTER_CAPABILITIES.map((c) => c.adapterId), ["pcm-wav", "safetensors", "ply-binary-le"]);
  for (const c of ADAPTER_CAPABILITIES) {
    assert.equal(c.reconstructionBoundary, "whole-file");
    assert.equal(c.lossy, false);
    assert.equal(c.unsupported, "opaque-passthrough");
    assert.ok(c.maxInputBytes > 0 && c.maxHeaderBytes > 0 && c.accepts.length > 0 && c.preserves.length > 0);
  }
});

test("PCM: 16-bit stereo with LIST before and an ancillary chunk + trailing byte after the data restores whole-file and sample-exact", () => {
  const samples = rng.fillBytes(new Uint8Array(4 * 3001 + 3)); // a partial final frame
  const wav = makeWav({
    samples,
    before: [chunk("LIST", cat(ascii("INFO"), chunk("ICMT", ascii("odd")) ))],
    after: [chunk("zbxx", ascii("tail"))],
    trailing: Uint8Array.of(0xee),
  });
  const d = parseWav(wav);
  assert.equal(d.supported, true);
  assert.deepEqual([d.view.channels, d.view.bitsPerSample, d.view.dataBytes, d.view.trailingBytes], [2, 16, samples.length, 1]);
  assert.deepEqual(d.view.chunkIds, ["LIST", "fmt ", "data", "zbxx"]);
  assert.ok(WAV_IDS.length >= 7);
  for (const id of WAV_IDS) {
    const t = researchTransform(id);
    const stream = roundTrip(t, wav);
    assert.equal(streamMode(stream), "adapted", `${id} takes the adapted path`);
    assert.ok(stream.length <= wav.length + 1 + 12 + 14 + 6 * 2 * Math.ceil(3001 / 4096), `${id} output is bounded`);
    assert.equal(sampleExact(wav, t.inverse(stream)), true, "sample-exact is reported separately");
  }
});

test("PCM: 24-bit extensible and 32-bit mono, 1–8 channels, round-trip on the adapted path", () => {
  for (const [bits, channels, extensible] of [[24, 2, true], [24, 6, false], [32, 1, false], [16, 8, true], [16, 1, false]]) {
    const frames = 2 * 4096 + 17;
    const wav = makeWav({ fmt: { bits, channels, extensible }, samples: rng.fillBytes(new Uint8Array(frames * channels * (bits / 8))) });
    const d = parseWav(wav);
    assert.equal(d.supported, true, `${bits}-bit ${channels}ch`);
    for (const id of WAV_IDS) assert.equal(streamMode(roundTrip(researchTransform(id), wav)), "adapted");
  }
});

test("PCM: out-of-profile and malformed files are typed refusals and pass through opaque, byte-exact", () => {
  const s = rng.fillBytes(new Uint8Array(400));
  const good = makeWav({ samples: s });
  const cases = {
    "8-bit unsigned": [makeWav({ fmt: { bits: 8, channels: 1 }, samples: s }), "unsupported"],
    "IEEE float": [makeWav({ fmt: { tag: 3, bits: 32, channels: 1 }, samples: s }), "unsupported"],
    "mu-law": [makeWav({ fmt: { tag: 7, bits: 8, channels: 1 }, samples: s }), "unsupported"],
    "extensible float sub-format": [makeWav({ fmt: { extensible: true, subformat: Uint8Array.of(3, ...PCM_GUID.subarray(1)) }, samples: s }), "unsupported"],
    "valid bits < container": [makeWav({ fmt: { extensible: true, bits: 24, validBits: 20 }, samples: rng.fillBytes(new Uint8Array(600)) }), "unsupported"],
    "9 channels": [makeWav({ fmt: { channels: 9 }, samples: rng.fillBytes(new Uint8Array(36 * 4)) }), "unsupported"],
    "RF64": [cat(ascii("RF64"), good.subarray(4)), "unsupported"],
    "RIFX": [cat(ascii("RIFX"), good.subarray(4)), "unsupported"],
    "data before fmt": [makeWav({ samples: s, dataFirst: true }), "unsupported"],
    "truncated RIFF": [good.subarray(0, good.length - 5), "malformed"],
    "duplicate data": [makeWav({ samples: s, after: [chunk("data", s)] }), "malformed"],
    "no data": [cat(ascii("RIFF"), u32(4 + 24), ascii("WAVE"), fmtChunk()), "malformed"],
    "fmt too short": [cat(ascii("RIFF"), u32(4 + 8 + 8 + 8), ascii("WAVE"), chunk("fmt ", new Uint8Array(8)), chunk("data", new Uint8Array(0))), "malformed"],
    "blockAlign lies": [(() => { const w = good.slice(); w[32] = 3; return w; })(), "malformed"],
    "byteRate lies": [(() => { const w = good.slice(); w[28] ^= 1; return w; })(), "malformed"],
    "chunk overruns RIFF": [(() => { const w = good.slice(); w[40] = 0xff; w[41] = 0xff; return w; })(), "malformed"],
    "not RIFF": [ascii("hello world, not audio"), "unsupported"],
    "empty": [new Uint8Array(0), "unsupported"],
  };
  for (const [name, [bytes, code]] of Object.entries(cases)) {
    const d = parseWav(bytes);
    assert.equal(d.supported, false, name);
    assert.equal(d.refusal.code, code, `${name}: ${d.refusal.detail}`);
    for (const id of WAV_IDS) assert.equal(streamMode(roundTrip(researchTransform(id), bytes)), "opaque", `${name} via ${id}`);
  }
  const many = makeWav({ samples: s, before: Array.from({ length: 1100 }, () => chunk("junk", new Uint8Array(0))) });
  assert.equal(parseWav(many).refusal.code, "limit", "the chunk walk is bounded");
});

test("PCM: every prefix and 400 seeded header corruptions of a WAV round-trip without an exception", () => {
  const wav = makeWav({ samples: rng.fillBytes(new Uint8Array(4 * 50)), before: [chunk("LIST", ascii("INFOx"))] });
  const t = wavTransform({ inter: "modmat", predictor: "lift53", levels: 4, layout: "planes" });
  for (let n = 0; n <= wav.length; n++) roundTrip(t, wav.subarray(0, n));
  for (let i = 0; i < 400; i++) {
    const x = wav.slice();
    for (let k = 0; k < 1 + rng.nextInt(3); k++) x[rng.nextInt(64)] = rng.nextInt(256);
    roundTrip(t, x);
  }
});

test("PCM: a damaged adapted stream is refused, never silently decoded", () => {
  const wav = makeWav({ samples: rng.fillBytes(new Uint8Array(4 * 100)) });
  const t = researchTransform("research:wav.v1/none/delta/planes");
  const stream = t.forward(wav);
  const badMode = stream.slice(); badMode[0] = 7;
  assert.throws(() => t.inverse(badMode), (e) => e.reason === "adapter_stream_mode");
  const overrun = stream.slice(); overrun[9] = 0xff; overrun[10] = 0xff; // transformedBytes field
  assert.throws(() => t.inverse(overrun), (e) => e.reason === "wav_body_bounds");
  const lied = stream.slice(); lied[5] ^= 0x04; // dataBytes field no longer matches the stored header
  assert.throws(() => t.inverse(lied), (e) => /^wav_body/.test(e.reason));
  assert.throws(() => t.inverse(new Uint8Array(0)), (e) => e.reason === "adapter_stream_empty");
});

function safetensors(header, data, { pad = 0 } = {}) {
  const json = ascii(JSON.stringify(header) + " ".repeat(pad));
  return cat(u32(json.length), u32(0), json, data);
}

test("tensors: float specials, ±0, inf, NaN payloads, subnormals, gaps and odd tails restore bit for bit", () => {
  const f32 = new Uint8Array(4 * 9);
  const v = new DataView(f32.buffer);
  [0x00000000, 0x80000000, 0x7f800000, 0xff800000, 0x7fc12345, 0x7f800001, 0x00000001, 0x807fffff, 0x3f800000].forEach((b, i) => v.setUint32(i * 4, b, true));
  const bf16 = Uint8Array.of(0x00, 0x80, 0x80, 0x7f, 0xc1, 0x7f, 0x01, 0x00, 0x81, 0xff);
  const f16 = Uint8Array.of(0x00, 0x00, 0x00, 0x80, 0x00, 0x7c, 0x01, 0x7e, 0x01, 0x00, 0xff, 0x83);
  const gap = Uint8Array.of(0xde, 0xad, 0xbe);
  const u8 = Uint8Array.of(1, 2, 3, 4, 5);
  const data = cat(f32, gap, bf16, f16, u8);
  const o1 = f32.length + gap.length;
  const header = {
    __metadata__: { format: "pt", note: "specials" },
    a: { dtype: "F32", shape: [3, 3], data_offsets: [0, f32.length] },
    b: { dtype: "BF16", shape: [5], data_offsets: [o1, o1 + 10] },
    c: { dtype: "F16", shape: [2, 3], data_offsets: [o1 + 10, o1 + 22] },
    d: { dtype: "U8", shape: [5], data_offsets: [o1 + 22, o1 + 27] },
  };
  const file = safetensors(header, data, { pad: 5 });
  const d = parseSafetensors(file);
  assert.equal(d.supported, true);
  assert.deepEqual(d.view.tensors.map((t) => [t.name, t.dtype, t.elements]), [["a", "F32", 9], ["b", "BF16", 5], ["c", "F16", 6], ["d", "U8", 5]]);
  const planes = safetensorsTransform("planes");
  const stream = roundTrip(planes, file);
  assert.equal(streamMode(stream), "adapted");
  assert.equal(stream.length, file.length + 1, "the transform is in place: one mode byte of side information");
  assert.deepEqual(stream.subarray(1, 1 + d.view.dataStart), file.subarray(0, d.view.dataStart), "the header is untouched");
  assert.notDeepEqual(stream.subarray(1), file, "float tensors were actually plane-split");
  roundTrip(safetensorsTransform("identity"), file);
  const synthetic = generateFixture("safetensors-mixed", 1, "t", 70001).bytes;
  assert.equal(parseSafetensors(synthetic).supported, true);
  assert.equal(streamMode(roundTrip(planes, synthetic)), "adapted");
});

test("tensors: hostile headers are refused before allocation, and pass through opaque", () => {
  const ok = { x: { dtype: "F32", shape: [2], data_offsets: [0, 8] } };
  const data = new Uint8Array(8);
  const cases = {
    "header length beyond 32 bits": [cat(u32(10), u32(1), ascii("{}")), "limit"],
    "header length 2 GiB": [cat(u32(0x80000000), u32(0), ascii("{}")), "limit"],
    "header beyond the file": [cat(u32(1000), u32(0), ascii("{}")), "malformed"],
    "invalid UTF-8": [cat(u32(4), u32(0), Uint8Array.of(0x7b, 0xff, 0xfe, 0x7d)), "malformed"],
    "JSON array": [safetensors([1, 2], data), "unsupported"],
    "unknown dtype": [safetensors({ x: { dtype: "F128", shape: [1], data_offsets: [0, 8] } }, data), "unsupported"],
    "shape product overflow": [safetensors({ x: { dtype: "F32", shape: [2 ** 31, 2 ** 31, 2 ** 31], data_offsets: [0, 8] } }, data), "limit"],
    "negative dimension": [safetensors({ x: { dtype: "F32", shape: [-2], data_offsets: [0, 8] } }, data), "malformed"],
    "rank 33": [safetensors({ x: { dtype: "F32", shape: new Array(33).fill(1), data_offsets: [0, 4] } }, data), "malformed"],
    "span disagrees with shape": [safetensors({ x: { dtype: "F32", shape: [3], data_offsets: [0, 8] } }, data), "malformed"],
    "offsets beyond data": [safetensors({ x: { dtype: "F32", shape: [4], data_offsets: [0, 16] } }, data), "malformed"],
    "overlap": [safetensors({ x: { dtype: "F32", shape: [2], data_offsets: [0, 8] }, y: { dtype: "F32", shape: [1], data_offsets: [4, 8] } }, data), "unsupported"],
    "extra field": [safetensors({ x: { ...ok.x, stride: [1] } }, data), "malformed"],
    "metadata not strings": [safetensors({ __metadata__: { n: 1 }, ...ok }, data), "malformed"],
    "pickle": [Uint8Array.of(0x80, 0x04, 0x95, 0x10, 0, 0, 0, 0, 0, 0, 0, 0x8c, 0x08, 0x5f, 0x5f, 0x6d, 0x61, 0x69, 0x6e), "limit"],
    "too short": [Uint8Array.of(1, 2, 3), "unsupported"],
  };
  for (const [name, [bytes, code]] of Object.entries(cases)) {
    const t0 = process.hrtime.bigint();
    const d = parseSafetensors(bytes);
    assert.ok(process.hrtime.bigint() - t0 < BigInt(1e9), `${name} is refused promptly (no tensor-sized allocation)`);
    assert.equal(d.supported, false, name);
    assert.equal(d.refusal.code, code, `${name}: ${d.refusal.detail}`);
    assert.equal(streamMode(roundTrip(safetensorsTransform("planes"), bytes)), "opaque", name);
  }
});

function ply(lines, body, { endian = "binary_little_endian" } = {}) {
  return cat(ascii(["ply", `format ${endian} 1.0`, ...lines, "end_header", ""].join("\n")), body);
}

test("points: binary PLY vertex records split into columns and planes, record order and later elements preserved", () => {
  const n = 101;
  const stride = 4 * 3 + 2 + 1;
  const vertices = rng.fillBytes(new Uint8Array(n * stride));
  const faces = rng.fillBytes(new Uint8Array(37));
  const file = ply(["comment a comment line may end with end_header", `element vertex ${n}`, "property float x", "property float y", "property float z", "property ushort intensity", "property uchar label", "element face 3", "property list uchar int vertex_indices"], cat(vertices, faces));
  const d = parsePly(file);
  assert.equal(d.supported, true);
  assert.deepEqual([d.view.vertexCount, d.view.stride, d.view.suffixBytes], [n, stride, 37]);
  for (const mode of ["identity", "fields", "fieldplanes"]) {
    const t = plyTransform(mode);
    const stream = roundTrip(t, file);
    assert.equal(streamMode(stream), "adapted");
    assert.equal(stream.length, file.length + 1);
    assert.deepEqual(stream.subarray(1 + d.view.vertexEnd), faces, "later elements are verbatim");
    if (mode === "fields") {
      const xs = stream.subarray(1 + d.view.vertexStart, 1 + d.view.vertexStart + 4 * n);
      for (let i = 0; i < n; i++) assert.deepEqual(xs.subarray(4 * i, 4 * i + 4), vertices.subarray(i * stride, i * stride + 4), "column x keeps record order");
    }
  }
  const synthetic = generateFixture("ply-binary-points", 1, "p", 50001).bytes;
  assert.equal(synthetic.length, 50001);
  assert.equal(parsePly(synthetic).supported, true);
  assert.equal(streamMode(roundTrip(plyTransform("fieldplanes"), synthetic)), "adapted");
});

test("points: ASCII, big-endian, CRLF, lists in vertices, oversized headers and impossible counts are refused", () => {
  const props = ["element vertex 2", "property float x"];
  const cases = {
    ascii: [ply(props, ascii("1\n2\n"), { endian: "ascii" }), "unsupported"],
    "big endian": [ply(props, new Uint8Array(8), { endian: "binary_big_endian" }), "unsupported"],
    crlf: [ascii("ply\r\nformat binary_little_endian 1.0\r\nend_header\r\n"), "unsupported"],
    "list in vertex": [ply(["element vertex 1", "property list uchar int idx"], new Uint8Array(8)), "unsupported"],
    "face first": [ply(["element face 1", "property float x"], new Uint8Array(4)), "unsupported"],
    "count beyond the file": [ply(["element vertex 4294967295", "property double x"], new Uint8Array(16)), "malformed"],
    "unknown type": [ply(["element vertex 1", "property half x"], new Uint8Array(2)), "unsupported"],
    "unterminated": [ascii("ply\nformat binary_little_endian 1.0\nelement vertex 1\n"), "malformed"],
    "no end within 64 KiB": [cat(ascii("ply\ncomment "), new Uint8Array(70000).fill(0x61)), "limit"],
    "binary byte in header": [cat(ascii("ply\nformat binary_little_endian 1.0\ncomment "), Uint8Array.of(0x01), ascii("\nend_header\n")), "malformed"],
  };
  for (const [name, [bytes, code]] of Object.entries(cases)) {
    const d = parsePly(bytes);
    assert.equal(d.supported, false, name);
    assert.equal(d.refusal.code, code, `${name}: ${d.refusal.detail}`);
    assert.equal(streamMode(roundTrip(plyTransform("fieldplanes"), bytes)), "opaque", name);
  }
});

test("adapter arms: the research envelope of an adapted artifact verifies independently through the trusted decoder", async () => {
  const inputs = {
    "research:wav.v1/none/lift53x4/planes": generateFixture("pcm-wav-s16-stereo", 1, "a", 60001).bytes,
    "research:safetensors.v1/planes": generateFixture("safetensors-mixed", 1, "a", 60000).bytes,
    "research:ply.v1/fieldplanes": generateFixture("ply-binary-points", 1, "a", 60000).bytes,
  };
  for (const [id, input] of Object.entries(inputs)) {
    const arm = createArm(`${id}+zstd/v1@3`, { chunkRawBytes: 16384 });
    const ctx = { now: () => process.hrtime.bigint() };
    const enc = await arm.encode(input, ctx);
    const v = await verifyArtifact("zre-research-transform-v1", enc.artifact, BigInt(1 << 26));
    assert.deepEqual(v.restored, input, id);
    assert.equal(v.artifactBytes, enc.artifact.length);
  }
});
