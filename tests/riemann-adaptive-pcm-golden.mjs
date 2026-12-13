/**
 * Golden-vector recipes for the ZRE profile adaptive-pcm/v1 (docs/riemann/11-profile-adaptive-pcm-v1.md).
 *
 * Every source is built here from integers only (no floating point, no platform RNG), so a test can rebuild it and
 * compare its SHA-256 with the vector's record. A vector is either SELECTED (the frozen selector chose the candidate)
 * or FORCED (the candidate was fixed so every inverse branch has a vector; decoders accept every candidate).
 *
 * Writing the vectors (on the DGX Spark, never WSL), from the repository root:
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning tests/riemann-adaptive-pcm-golden.mjs write tests/fixtures/riemann/zre-adaptive-pcm-v1
 * The written .zrap bytes are the record; regenerating with another Zstd build may change compressed frames (and, at a
 * near-tie, a selection), which is why tests compare streams for the recorded candidate, not regenerated files.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const sha = (b) => createHash("sha256").update(b).digest("hex");

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
}

function u16(n) { return [n & 0xff, (n >>> 8) & 0xff]; }
function u32(n) { return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]; }
function ascii(s) { return [...s].map((c) => c.charCodeAt(0)); }

function chunk(id, body) {
  const out = [...ascii(id), ...u32(body.length), ...body];
  if (body.length & 1) out.push(0);
  return out;
}

/** A RIFF/WAVE file: fmt, optional chunks, data (frames + `partial` extra bytes), more chunks, bytes after RIFF. */
function wav({ bits, channels, frames, sample, rate = 48000, extensible = false, tag = 1, before = [], after = [], partial = 0, trailing = [] }) {
  const width = bits / 8;
  const align = channels * width;
  let fmt = [...u16(extensible ? 0xfffe : tag), ...u16(channels), ...u32(rate), ...u32(rate * align), ...u16(align), ...u16(bits)];
  if (extensible) {
    fmt = [...fmt, ...u16(22), ...u16(bits), ...u32(channels === 6 ? 0x3f : 0),
      0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
  }
  const data = [];
  const mask = bits === 32 ? 0xffffffff : (1 << bits) - 1;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      let v = sample(f, c);
      if (bits === 8) { data.push(v & 0xff); continue; }
      v = bits === 32 ? v >>> 0 : v & mask;
      for (let b = 0; b < width; b++) data.push(Math.floor(v / 2 ** (8 * b)) & 0xff);
    }
  }
  for (let i = 0; i < partial; i++) data.push((i * 37 + 11) & 0xff);
  const body = [...ascii("WAVE"), ...chunk("fmt ", fmt), ...before.flatMap(([id, b]) => chunk(id, b)), ...chunk("data", data), ...after.flatMap(([id, b]) => chunk(id, b))];
  return Uint8Array.from([...ascii("RIFF"), ...u32(body.length), ...body, ...trailing]);
}

/** Triangle wave in [-amp, amp] with the given period (integers only). */
function tri(f, period, amp) {
  const p = f % period;
  const half = period / 2;
  return Math.round(((p < half ? p : period - p) * 4 * amp) / period - amp);
}

/** Piecewise parabola in [-amp/2, amp/2) with the given period (integers only): a smooth curve, not a line. */
function quad(f, period, amp) {
  const p = f % period;
  return Math.floor((4 * amp * p * (period - p)) / (period * period)) - (amp >> 1);
}

export const RECIPES = {
  "wav-s16-stereo-correlated": {
    description: "s16 stereo, 5,000 frames (two modular blocks): a triangle tone, right channel = left + small noise",
    source: () => { const r = lcg(1); return wav({ bits: 16, channels: 2, frames: 5000, sample: (f, c) => tri(f, 97, 9000) + (c === 1 ? (r() % 7) - 3 : 0) }); },
  },
  "wav-s16-mono-smooth": {
    description: "s16 mono, 3,000 frames: a slow triangle (period 400) plus ±1 noise",
    source: () => { const r = lcg(2); return wav({ bits: 16, channels: 1, frames: 3000, sample: (f) => tri(f, 400, 12000) + (r() % 3) - 1 }); },
  },
  "wav-s16-mono-walk": {
    description: "s16 mono, 3,000 frames: a bounded random walk (steps -64..63)",
    source: () => { const r = lcg(3); let v = 0; return wav({ bits: 16, channels: 1, frames: 3000, sample: () => { v = Math.max(-30000, Math.min(30000, v + (r() % 128) - 64)); return v; } }); },
  },
  "wav-s16-mono-quadratic": {
    description: "s16 mono, 4,000 frames: a slow parabola (period 2,000) plus ±1 noise",
    source: () => { const r = lcg(11); return wav({ bits: 16, channels: 1, frames: 4000, sample: (f) => quad(f, 2000, 20000) + (r() % 3) - 1 }); },
  },
  "wav-s24-mono": {
    description: "s24 mono, 1,500 frames: a random walk at 24-bit scale",
    source: () => { const r = lcg(4); let v = 0; return wav({ bits: 24, channels: 1, frames: 1500, sample: () => { v = Math.max(-8000000, Math.min(8000000, v + (r() % 20001) - 10000)); return v; } }); },
  },
  "wav-s32-stereo-extremes": {
    description: "s32 stereo, 700 frames: alternating near-full-scale extremes (modular wrap at k = 32)",
    source: () => { const r = lcg(5); return wav({ bits: 32, channels: 2, frames: 700, sample: (f, c) => ((f + c) & 1 ? 2147483000 + (r() % 600) : -2147483000 - (r() % 600)) }); },
  },
  "wav-extensible-s16-6ch": {
    description: "WAVE_FORMAT_EXTENSIBLE, PCM sub-format, s16, 6 channels, 600 frames",
    source: () => wav({ bits: 16, channels: 6, frames: 600, extensible: true, sample: (f, c) => tri(f + 13 * c, 120, 5000 + 100 * c) }),
  },
  "wav-odd-tail-list-trailing": {
    description: "s16 stereo, 900 frames + a 3-byte partial frame (odd data, pad byte), a LIST chunk before and after, 5 bytes after RIFF",
    source: () => wav({
      bits: 16, channels: 2, frames: 900, sample: (f, c) => tri(f, 60 + c, 7000), partial: 3,
      before: [["LIST", ascii("INFOISFT\u0005\u0000\u0000\u0000zero\u0000")]], after: [["junk", [1, 2, 3]]], trailing: [9, 8, 7, 6, 5],
    }),
  },
  "wav-near-constant": {
    description: "s16 mono, 4,000 frames of silence with three clicks (near-constant)",
    source: () => wav({ bits: 16, channels: 1, frames: 4000, sample: (f) => (f === 1000 || f === 2000 || f === 3000 ? 20000 : 0) }),
  },
  "wav-empty-data": {
    description: "s16 stereo with a zero-length data chunk",
    source: () => wav({ bits: 16, channels: 2, frames: 0, sample: () => 0 }),
  },
  "wav-u8-unsupported": {
    description: "8-bit unsigned WAV (outside the profile: WAV candidates ineligible, stored opaque if forced)",
    source: () => wav({ bits: 8, channels: 1, frames: 2000, sample: (f) => 128 + tri(f, 50, 100) }),
  },
  "wav-s16-mono-beyond-window": {
    description: "s16 mono, 140,000 frames (280,044 bytes): longer than the 262,144-byte selection window",
    source: () => { const r = lcg(7); return wav({ bits: 16, channels: 1, frames: 140000, sample: (f) => tri(f, 1000, 15000) + (r() % 5) - 2 }); },
  },
  "raw-u16-ramp": {
    description: "not a WAV: 4,000 little-endian u16 words climbing slowly with noise in the low byte",
    source: () => { const r = lcg(8); const out = new Uint8Array(8000); for (let i = 0; i < 4000; i++) { out[2 * i] = r() & 0xff; out[2 * i + 1] = (i >> 6) & 0xff; } return out; },
  },
  "random-bytes": {
    description: "2,000 LCG bytes (incompressible control)",
    source: () => { const r = lcg(9); return Uint8Array.from({ length: 2000 }, () => r() >>> 24); },
  },
  empty: { description: "zero bytes", source: () => new Uint8Array(0) },
  "three-bytes": { description: "bytes 00 61 ff", source: () => Uint8Array.of(0x00, 0x61, 0xff) },
};

/** [vector name, recipe, forced candidate or null]. */
export const VECTORS = [
  ...Object.keys(RECIPES).map((r) => [`${r}.selected`, r, null]),
  ...[0, 1, 2, 3, 4].map((i) => [`wav-s16-stereo-correlated.forced-${i}`, "wav-s16-stereo-correlated", i]),
  ...[2, 3, 4].map((i) => [`wav-s24-mono.forced-${i}`, "wav-s24-mono", i]),
  ...[2, 3, 4].map((i) => [`wav-s32-stereo-extremes.forced-${i}`, "wav-s32-stereo-extremes", i]),
  ...[2, 3, 4].map((i) => [`wav-extensible-s16-6ch.forced-${i}`, "wav-extensible-s16-6ch", i]),
  ...[3, 4].map((i) => [`wav-odd-tail-list-trailing.forced-${i}`, "wav-odd-tail-list-trailing", i]),
  ["wav-empty-data.forced-4", "wav-empty-data", 4],
  ["wav-u8-unsupported.forced-3", "wav-u8-unsupported", 3],
  ["raw-u16-ramp.forced-2", "raw-u16-ramp", 2],
  ["empty.forced-3", "empty", 3],
  ["three-bytes.forced-1", "three-bytes", 1],
];

async function write(outdir) {
  const profile = await import("../lib/riemann/profiles/adaptive-pcm.ts");
  mkdirSync(outdir, { recursive: true });
  const summary = [];
  for (const [name, recipe, forced] of VECTORS) {
    const src = RECIPES[recipe].source();
    const enc = forced === null ? await profile.encodeAdaptivePcmProfile(src) : await profile.encodeAdaptivePcmProfileWithCandidate(src, forced);
    const dec = await profile.decodeAdaptivePcmProfile(enc.artifact);
    if (dec.restoredSha256 !== sha(src)) throw new Error(`${name}: TS round trip failed`);
    const record = {
      schema: "zre-profile-golden-vector/v1",
      name, recipe, description: RECIPES[recipe].description,
      profile: profile.ADAPTIVE_PCM_PROFILE_ID,
      generator: { program: "tests/riemann-adaptive-pcm-golden.mjs", node: process.version, zstd: process.versions.zstd ?? null },
      selected_by: forced === null ? "selector" : "forced",
      estimates: enc.estimates,
      source_bytes: src.length, source_sha256: sha(src),
      candidate_index: enc.candidate.index, candidate_name: enc.candidate.name, sampled_bytes: enc.candidate.sampledBytes,
      adapter_mode: enc.candidate.index >= 2 ? (dec.streamBytes > 6 ? ["opaque", "adapted"][(await streamByte(enc.artifact, profile))] : null) : null,
      stream_bytes: enc.streamBytes, stream_sha256: enc.streamSha256,
      file_bytes: enc.artifact.length, file_sha256: sha(enc.artifact),
    };
    writeFileSync(path.join(outdir, `${name}.zrap`), enc.artifact);
    writeFileSync(path.join(outdir, `${name}.json`), `${JSON.stringify(record, null, 2)}\n`);
    summary.push(`${name.padEnd(44)} cand=${enc.candidate.index}(${enc.candidate.name}) src=${src.length} file=${enc.artifact.length} est=${JSON.stringify(enc.estimates)}`);
  }
  process.stdout.write(`${summary.join("\n")}\n`);
}

/** The adapter mode byte (stream offset 6) of a profile file's stream. */
async function streamByte(artifact, profile) {
  const { decodeZre } = await import("../lib/riemann/container/index.ts");
  const parts = [];
  await decodeZre([artifact.subarray(profile.PROFILE_PREFIX_BYTES)], { sink: (b) => { parts.push(Buffer.from(b)); } });
  return Buffer.concat(parts)[6];
}

if (process.argv[2] === "write" && process.argv[3]) await write(process.argv[3]);
