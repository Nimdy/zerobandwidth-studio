/**
 * P16-T02 container fuzz PROFILES and READERS. One profile = one container format version: how to make a valid seed,
 * how to mutate it structurally, and which independent readers must agree on every input.
 *
 * ADDING A PROFILE (e.g. a later versioned adaptive-PCM container): append an entry to ZRE_FUZZ_PROFILES with
 *   id           stable name, used in seeds and evidence file names;
 *   seed(rng)    -> { bytes, source }         a VALID container and the original it restores;
 *   mutate(rng, seed) -> { bytes, ops }        a hostile variant (structured, optionally resealed);
 *   readers      reader ids from ZRE_READERS that must ALL agree (accept/reject, refusal class and reason, and the
 *                restored bytes' SHA-256) — any disagreement is a defect, never a tolerance;
 *   refusalCodes the closed set of RiemannContractError codes a refusal may carry.
 * and register its readers in ZRE_READERS (an in-process `decode(bytes)` or a `batch(files)` for an out-of-process
 * reference). The committed test (tests/riemann-fuzz-container.test.mjs) iterates the registry, so a new profile is
 * fuzzed, cross-checked and recorded as evidence without editing the test. Profiles today: v1.0 and adaptive-pcm/v1 (11); the v1
 * readers refuse any other version (FORMAT_UNSUPPORTED/version), which is part of what this fuzzes.
 *
 * Structure-aware mutation reuses the independent corpus builder (tests/riemann-zre-corpus.mjs: containers assembled
 * from raw fields with node:crypto/zlib, not lib/riemann). "Resealing" recomputes every digest that covers a change,
 * so a mutation must be refused for its SEMANTIC defect rather than at the first checksum.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decodeZre } from "../lib/riemann/container/index.ts";
import { RiemannContractError } from "../lib/riemann/contracts.ts";
import { PROFILE_PREFIX, decodeAdaptivePcmProfile } from "../lib/riemann/profiles/adaptive-pcm.ts";
import { INTERESTING_U32, INTERESTING_U64, mutateBytes } from "../scripts/riemann/qualification/fuzz-kit.mjs";
import { join, makeModel, noise, seal, sealTerminal, setPayload, sha } from "./riemann-zre-corpus.mjs";

const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const sha256hex = (b) => createHash("sha256").update(b).digest("hex");

// ---------------------------------------------------------------------------------------------------------------
// Readers

/** The production TypeScript decoder, in process. Sink writes are checked against the declared chunk geometry. */
async function tsDecode(bytes) {
  const parts = [];
  let sinkCalls = 0;
  let largestSink = 0;
  try {
    const v = await decodeZre([bytes], {
      sink: (b) => { sinkCalls += 1; largestSink = Math.max(largestSink, b.length); parts.push(Buffer.from(b)); },
    });
    const out = Buffer.concat(parts);
    return {
      ok: true, sha256: sha256hex(out), bytes: out.length, declaredSha256: v.originalSha256, chunkTarget: v.chunkTarget,
      commitment: `${v.chainSha256}:${v.terminalSha256}`, sinkCalls, largestSink,
    };
  } catch (error) {
    if (!(error instanceof RiemannContractError)) return { ok: false, crash: true, error: String(error?.stack ?? error).slice(0, 2000) };
    const sunk = parts.reduce((s, p) => s + p.length, 0);
    return { ok: false, code: error.code, reason: String(error.details?.reason ?? ""), sunkBytes: sunk, sinkCalls, largestSink };
  }
}

/** The independent Python reference (stdlib + system libzstd), out of process, many files per invocation. */
function pythonBatch(files) {
  const results = [];
  for (let i = 0; i < files.length; i += 400) {
    const slice = files.slice(i, i + 400);
    const r = spawnSync("python3", ["-I", "-B", REFERENCE, "verify-batch", ...slice], { encoding: "utf8", timeout: 600_000, maxBuffer: 256 << 20 });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`python reference exited ${r.status}: ${r.stderr.slice(0, 500)}`);
    for (const x of JSON.parse(r.stdout)) {
      results.push(x.ok
        ? { ok: true, sha256: x.original_sha256, commitment: `${x.chain_sha256}:${x.terminal_sha256}` }
        : { ok: false, code: x.code, reason: x.reason });
    }
  }
  return results;
}

export const ZRE_READERS = {
  "ts-decodeZre": { kind: "inline", decode: tsDecode },
  "python-reference": { kind: "batch", batch: pythonBatch },
};

/** Runs every reader of a profile over a list of inputs; returns per-reader result arrays in input order. */
export async function readAll(profile, inputs, scratchDir) {
  const out = {};
  for (const id of profile.readers) {
    const reader = ZRE_READERS[id];
    if (reader.kind === "inline") {
      out[id] = [];
      for (const bytes of inputs) {
        const t0 = process.hrtime.bigint();
        const r = await reader.decode(bytes);
        r.ms = Number(process.hrtime.bigint() - t0) / 1e6;
        out[id].push(r);
      }
    } else {
      const dir = path.join(scratchDir, `${profile.id}-${id}`);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const files = inputs.map((bytes, i) => {
        const f = path.join(dir, `${i}.zre`);
        writeFileSync(f, bytes);
        return f;
      });
      out[id] = reader.batch(files);
    }
  }
  return out;
}

/** The comparable projection of a result: equal projections = agreement. */
export function verdict(r) {
  if (r.crash) return "CRASH";
  return r.ok ? `ok:${r.sha256}` : `${r.code}/${r.reason}`;
}

// ---------------------------------------------------------------------------------------------------------------
// v1.0 seeds

const CHUNK_TARGETS = [1, 2, 3, 4, 7, 16, 64, 255, 1000, 4096, 65536];

function seedSource(rng) {
  const n = rng.pick([0, 1, 2, 3, 5, 17, 100, 1000, 4097, 9000, 20000]);
  const kind = rng.int(4);
  if (kind === 0) return Buffer.alloc(n);
  if (kind === 1) return noise(n, rng.u32() | 1);
  if (kind === 2) return Buffer.from(Array.from({ length: n }, (_, i) => (i % 37 < 30 ? 0x61 + (i % 7) : rng.u32() & 0xff)));
  // Mixed: compressible runs between noise, so a zstd manifest carries both record kinds.
  const parts = [];
  let left = n;
  while (left > 0) {
    const len = Math.min(left, 1 + rng.int(3000));
    parts.push(rng.chance(0.5) ? Buffer.alloc(len, rng.u32() & 0xff) : noise(len, rng.u32() | 1));
    left -= len;
  }
  return Buffer.concat(parts);
}

const ADVISORY_NAMES = [undefined, undefined, "a.bin", "café 😀.tar", "x".repeat(255), "名前.zip", "-rf", "%2e%2e", " leading space"];

function v1Seed(rng) {
  const source = seedSource(rng);
  const chunkTarget = rng.pick(CHUNK_TARGETS);
  // Keep K bounded so a single case stays fast.
  const c = source.length / chunkTarget > 2000 ? 4096 : chunkTarget;
  const model = makeModel({ source, chunkTarget: c, codec: rng.chance(0.5) ? "zstd" : "raw", filename: rng.pick(ADVISORY_NAMES) });
  return { model, bytes: join(model), source };
}

const clone = (m) => ({
  header: Buffer.from(m.header), manifest: Buffer.from(m.manifest), terminal: Buffer.from(m.terminal),
  trailing: Buffer.from(m.trailing), source: m.source,
  chunks: m.chunks.map((c) => ({ header: Buffer.from(c.header), payload: Buffer.from(c.payload) })),
});

// ---------------------------------------------------------------------------------------------------------------
// v1.0 structured mutators. Each edits a cloned model in place and returns its name.

const HEADER_U32 = [12, 16, 20, 24, 28];
const HEADER_U64 = [32, 40];
const CHUNK_U32 = [24, 28];
const CHUNK_U64 = [8, 16];
const TERMINAL_U64 = [16, 24, 32, 40];

const MANIFEST_EDITS = [
  (t) => t.replace(`"codec":"raw"`, `"codec":"zstd"`),
  (t) => t.replace(`"codec":"zstd"`, `"codec":"raw"`),
  (t) => t.replace(`"schema":"zre.manifest.v1"`, `"schema":"zre.manifest.v1","schema":"zre.manifest.v1"`),
  (t) => t.replace(/"byte_length":(\d+)/, (_, n) => `"byte_length":${Number(n) + 1}`),
  (t) => t.replace(/"byte_length":(\d+)/, (_, n) => `"byte_length":${n}.0`),
  (t) => t.replace(/"byte_length":(\d+)/, (_, n) => `"byte_length":${n}e0`),
  (t) => t.replace(/"byte_length":(\d+)/, () => `"byte_length":-0`),
  (t) => t.replace(/"byte_length":(\d+)/, () => `"byte_length":1e400`),
  (t) => t.replace(/"byte_length":(\d+)/, () => `"byte_length":9007199254740993`),
  (t) => t.replace(`"name":"fixture"`, `"name":"fix\\u0074ure"`),
  (t) => t.replace(`"name":"fixture"`, `"name":"${"n".repeat(65)}"`),
  (t) => t.replace(`"version":"1"`, `"version":"1","x":null`),
  (t) => t.replace(`"original":`, `"filename_advisory":"\\ud83d\\ude00","original":`),
  (t) => t.replace(`"original":`, `"filename_advisory":"\\ud83d","original":`),
  (t) => t.replace(`"original":`, `"filename_advisory":"a\\u0000b","original":`),
  (t) => t.replace(`"original":`, `"filename_advisory":"\\u00e9","original":`),
  (t) => t.replace(`"original":`, `"filename_advisory":"e\\u0301","original":`),
  (t) => t.replace(`"preservation_scope":"whole_file"`, `"preservation_scope":"whole_file "`),
  (t) => t.replace(`"dictionary":"none"`, `"dictionary":"None"`),
  (t) => t.replace(/"sha256":"([0-9a-f]{64})"/, (_, h) => `"sha256":"${h.slice(0, 63)}"`),
  (t) => t.replace(`{"encoder":`, `{"encoder":{"a":{"b":{}}},"x":`),
  (t) => `[${t}]`,
  (t) => `${t} `,
  (t) => t.replace(/,/, ", "),
  (t) => t.replace(`"schema":"zre.manifest.v1"}`, `"schema":"zre.manifest.v1","~":0}`),
];

function zstdFrameEdit(rng, frame) {
  const f = Buffer.from(frame);
  if (f.length < 8) return f;
  switch (rng.int(6)) {
    case 0: f[4] = rng.u32() & 0xff; break; // frame header descriptor
    case 1: f[5] = rng.u32() & 0xff; break; // window descriptor or FCS
    case 2: { const at = 5 + rng.int(Math.min(8, f.length - 5)); f[at] = rng.pick([0, 0xff, rng.u32() & 0xff]); break; }
    case 3: { // a block header somewhere after the frame header
      const at = 6 + rng.int(Math.max(1, f.length - 9));
      f.writeUIntLE(rng.u32() & 0xffffff, Math.min(at, f.length - 3), 3);
      break;
    }
    case 4: return Buffer.concat([f, f]);
    default: f[f.length - 1 - rng.int(4)] ^= 1 << rng.int(8); // content checksum
  }
  return f;
}

const STRUCTURED = {
  headerU32(rng, m) { m.header.writeUInt32LE(rng.pick(INTERESTING_U32) >>> 0, rng.pick(HEADER_U32)); },
  headerU64(rng, m) { m.header.writeBigUInt64LE(rng.pick(INTERESTING_U64), rng.pick(HEADER_U64)); },
  headerVersion(rng, m) { m.header.writeUInt16LE(rng.pick([0, 1, 2, 0xffff]), rng.pick([8, 10])); },
  headerDigestByte(rng, m) { m.header[48 + rng.int(64)] ^= 1 << rng.int(8); },
  headerReservedByte(rng, m) { m.header[rng.pick([28, 29, 30, 31, 112, 120, 127])] = 1 + rng.int(255); },
  manifestText(rng, m) { m.manifest = Buffer.from(rng.pick(MANIFEST_EDITS)(m.manifest.toString("utf8")), "utf8"); },
  manifestBytes(rng, m) { m.manifest = mutateBytes(rng, m.manifest, 2).bytes; },
  chunkU32(rng, m) { if (m.chunks.length) rng.pick(m.chunks).header.writeUInt32LE(rng.pick(INTERESTING_U32) >>> 0, rng.pick(CHUNK_U32)); },
  chunkU64(rng, m) { if (m.chunks.length) rng.pick(m.chunks).header.writeBigUInt64LE(rng.pick(INTERESTING_U64), rng.pick(CHUNK_U64)); },
  chunkCodecFlags(rng, m) { if (m.chunks.length) rng.pick(m.chunks).header[rng.pick([6, 7])] = rng.pick([0, 1, 2, 0xff]); },
  chunkMagic(rng, m) { if (m.chunks.length) rng.pick(m.chunks).header[rng.int(6)] ^= 1 << rng.int(8); },
  chunkDigestByte(rng, m) { if (m.chunks.length) rng.pick(m.chunks).header[32 + rng.int(64)] ^= 1 << rng.int(8); },
  chunkOrder(rng, m) {
    if (m.chunks.length < 1) return;
    const i = rng.int(m.chunks.length);
    const op = rng.int(3);
    if (op === 0) m.chunks.splice(i, 1);
    else if (op === 1) m.chunks.splice(i, 0, { header: Buffer.from(m.chunks[i].header), payload: Buffer.from(m.chunks[i].payload) });
    else { const j = rng.int(m.chunks.length); [m.chunks[i], m.chunks[j]] = [m.chunks[j], m.chunks[i]]; }
  },
  // Payload edits keep the chunk's own digests consistent (stored, and raw for RAW records), so the decoder must
  // reach the frame walk, the decoder or the whole-file identity.
  payloadResealed(rng, m) {
    if (!m.chunks.length) return;
    const i = rng.int(m.chunks.length);
    const c = m.chunks[i];
    const zstd = c.header[6] === 1;
    const p = zstd && rng.chance(0.7) ? zstdFrameEdit(rng, c.payload) : mutateBytes(rng, c.payload, 2).bytes;
    setPayload(m, i, p, zstd ? {} : { raw: p });
  },
  payloadBytes(rng, m) {
    if (!m.chunks.length) return;
    const c = rng.pick(m.chunks);
    c.payload = mutateBytes(rng, c.payload, 2).bytes;
  },
  terminalU64(rng, m) { m.terminal.writeBigUInt64LE(rng.pick(INTERESTING_U64), rng.pick(TERMINAL_U64)); },
  terminalByte(rng, m) { m.terminal[rng.int(160)] ^= 1 << rng.int(8); },
  trailing(rng, m) { m.trailing = Buffer.concat([m.trailing, rng.pick([Buffer.from([0]), Buffer.from("\n"), m.terminal, rng.bytes(1 + rng.int(32))])]); },
};
const STRUCTURED_NAMES = Object.keys(STRUCTURED);

function v1Mutate(rng, seed) {
  const m = clone(seed.model);
  const ops = [];
  const n = 1 + rng.int(rng.chance(0.8) ? 1 : 3);
  for (let i = 0; i < n; i++) {
    const name = rng.pick(STRUCTURED_NAMES);
    ops.push(name);
    STRUCTURED[name](rng, m);
  }
  // Reseal most mutations so the semantic check, not the first checksum, has to refuse them. Terminal edits are
  // resealed only at the terminal digest (seal() would overwrite the edited totals).
  if (ops.every((o) => !o.startsWith("terminal")) && rng.chance(0.75)) { seal(m); ops.push("reseal"); }
  else if (ops.some((o) => o.startsWith("terminal")) && rng.chance(0.75)) { sealTerminal(m); ops.push("reseal-terminal"); }
  let bytes = join(m);
  if (rng.chance(0.15)) {
    const b = mutateBytes(rng, bytes, 2);
    bytes = b.bytes;
    ops.push(...b.ops.map((o) => `bytes.${o}`));
  }
  return { bytes, ops };
}

// ---------------------------------------------------------------------------------------------------------------
// Profile adaptive-pcm/v1 (docs/riemann/11-profile-adaptive-pcm-v1.md): 34-byte ZRRTv1 prefix || one ZRE v1.0
// container whose original is the adaptive stream. Readers: the TS profile decoder and the Python reference's
// independent `profile-verify-batch`. There is no restored-file digest in the format, so an accepted file is compared
// by the restored bytes' SHA-256 plus the stream digest, candidate and sampled-byte count both readers report.

async function tsProfileDecode(bytes) {
  try {
    const r = await decodeAdaptivePcmProfile(bytes);
    return {
      ok: true, sha256: r.restoredSha256, declaredSha256: r.restoredSha256, bytes: r.restored.length, sinkCalls: 0, largestSink: 0,
      commitment: `${r.streamSha256}:${r.candidate.index}:${r.candidate.sampledBytes}`,
    };
  } catch (error) {
    if (!(error instanceof RiemannContractError)) return { ok: false, crash: true, error: String(error?.stack ?? error).slice(0, 2000) };
    return { ok: false, code: error.code, reason: String(error.details?.reason ?? ""), sunkBytes: 0, sinkCalls: 0, largestSink: 0 };
  }
}

function pythonProfileBatch(files) {
  const results = [];
  for (let i = 0; i < files.length; i += 400) {
    const r = spawnSync("python3", ["-I", "-B", REFERENCE, "profile-verify-batch", ...files.slice(i, i + 400)], { encoding: "utf8", timeout: 600_000, maxBuffer: 256 << 20 });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`python reference exited ${r.status}: ${r.stderr.slice(0, 500)}`);
    for (const x of JSON.parse(r.stdout)) {
      results.push(x.ok
        ? { ok: true, sha256: x.restored_sha256, commitment: `${x.stream_sha256}:${x.candidate_index}:${x.sampled_bytes}` }
        : { ok: false, code: x.code, reason: x.reason });
    }
  }
  return results;
}

ZRE_READERS["ts-adaptive-pcm"] = { kind: "inline", decode: tsProfileDecode };
ZRE_READERS["python-profile-reference"] = { kind: "batch", batch: pythonProfileBatch };

/** Parses a VALID v1 container into the corpus model shape, so the v1 structured mutators and seal() apply to it. */
function parseModel(container) {
  const header = Buffer.from(container.subarray(0, 128));
  const m = header.readUInt32LE(20);
  const k = Number(header.readBigUInt64LE(40));
  const manifest = Buffer.from(container.subarray(128, 128 + m));
  const chunks = [];
  let o = 128 + m;
  for (let i = 0; i < k; i++) {
    const h = Buffer.from(container.subarray(o, o + 96));
    const s = h.readUInt32LE(28);
    chunks.push({ header: h, payload: Buffer.from(container.subarray(o + 96, o + 96 + s)) });
    o += 96 + s;
  }
  const terminal = Buffer.from(container.subarray(o, o + 160));
  if (o + 160 !== container.length) throw new Error("golden inner container does not parse");
  return { header, manifest, chunks, terminal, trailing: Buffer.alloc(0), source: null };
}

const ADAPTIVE_GOLDEN_DIR = fileURLToPath(new URL("./fixtures/riemann/zre-adaptive-pcm-v1/", import.meta.url));
const PREFIX = Buffer.from(PROFILE_PREFIX);
/** Every golden vector, decoded once (and checked against its recorded source digest) to give seeds their source. */
const ADAPTIVE_SEEDS = await (async () => {
  const out = [];
  for (const name of readdirSync(ADAPTIVE_GOLDEN_DIR).filter((f) => f.endsWith(".zrap")).sort()) {
    const bytes = readFileSync(path.join(ADAPTIVE_GOLDEN_DIR, name));
    const expected = JSON.parse(readFileSync(path.join(ADAPTIVE_GOLDEN_DIR, name.replace(/\.zrap$/, ".json")), "utf8"));
    const decoded = await decodeAdaptivePcmProfile(bytes);
    if (decoded.restoredSha256 !== expected.source_sha256) throw new Error(`${name}: golden vector does not restore its recorded source`);
    const inner = bytes.subarray(PREFIX.length);
    const parts = [];
    await decodeZre([inner], { sink: (b) => { parts.push(Buffer.from(b)); } });
    out.push({ name, bytes, source: Buffer.from(decoded.restored), stream: Buffer.concat(parts), model: parseModel(inner), chunkTarget: inner.readUInt32LE(24) });
  }
  return out;
})();

function adaptiveSeed(rng) {
  const g = rng.pick(ADAPTIVE_SEEDS);
  return { bytes: g.bytes, source: g.source, golden: g };
}

/** Edits of the adaptive stream itself (§5): header, candidate, budget, adapter mode, WAV offsets, side information. */
function streamEdit(rng, stream) {
  const s = Buffer.from(stream);
  const k = rng.int(9);
  if (s.length < 6 && k < 6) return mutateBytes(rng, s, 2).bytes;
  switch (k) {
    case 0: s[0] = rng.pick([0, 2, 0xff]); return s; // version
    case 1: s[1] = rng.pick([0, 1, 2, 3, 4, 5, 0xff]); return s; // candidate (valid ones reinterpret the body)
    case 2: s.writeUInt32LE(rng.pick([0, 1, 3, 262143, 262144, 262145, 0xffffffff, s.length - 6, s.length - 5]) >>> 0, 2); return s; // sampled_bytes
    case 3: if (s.length > 6) s[6] = rng.pick([0, 1, 2, 0xff]); return s; // adapter mode
    case 4: if (s.length >= 19) s.writeUInt32LE(rng.pick(INTERESTING_U32) >>> 0, 7 + 4 * rng.int(3)); return s; // WAV offsets
    case 5: { const at = 6 + rng.int(Math.max(1, Math.min(s.length - 6, 128))); if (at < s.length) s[at] ^= 1 << rng.int(8); return s; } // early body
    case 6: return Buffer.from(s.subarray(0, rng.int(s.length + 1)));
    case 7: return Buffer.concat([s, rng.bytes(1 + rng.int(16))]);
    default: return mutateBytes(rng, s, 3).bytes;
  }
}

function adaptiveMutate(rng, seed) {
  const g = seed.golden;
  const kind = rng.int(10);
  if (kind < 3) {
    // The 34-byte prefix: magic, id length, transform id; truncation inside it; another research id.
    const op = rng.int(4);
    if (op === 0) return { bytes: Buffer.from(g.bytes.subarray(0, rng.int(PREFIX.length + 1))), ops: ["prefix.truncate"] };
    if (op === 1) {
      const id = rng.pick(["research:adaptive.v2/pcm", "research:adaptive.v1/raw", "research:wav.v1/identity", "research:byte_shuffle.v1/w2"]);
      const p = Buffer.alloc(10 + id.length);
      PREFIX.copy(p, 0, 0, 8); p.writeUInt16LE(id.length, 8); p.write(id, 10, "latin1");
      return { bytes: Buffer.concat([p, g.bytes.subarray(PREFIX.length)]), ops: ["prefix.other-id"] };
    }
    const m = mutateBytes(rng, g.bytes.subarray(0, PREFIX.length), 2);
    return { bytes: Buffer.concat([m.bytes, g.bytes.subarray(PREFIX.length)]), ops: m.ops.map((o) => `prefix.${o}`) };
  }
  if (kind < 6) {
    // The inner container: the v1 structured mutators, resealed so the semantic check must refuse.
    const m = clone(g.model);
    const ops = [];
    for (let i = 0, n = 1 + rng.int(2); i < n; i++) { const name = rng.pick(STRUCTURED_NAMES); ops.push(`inner.${name}`); STRUCTURED[name](rng, m); }
    if (ops.every((o) => !o.startsWith("inner.terminal")) && rng.chance(0.75)) { seal(m); ops.push("reseal"); }
    else if (rng.chance(0.75)) { sealTerminal(m); ops.push("reseal-terminal"); }
    return { bytes: Buffer.concat([PREFIX, join(m)]), ops };
  }
  // The adaptive stream, edited and RE-ENCODED into a fully valid container (every digest recomputed), so only the
  // profile's stream rules can refuse it. One in ten keeps the stream but stores it under a "raw" manifest codec.
  const raw = rng.chance(0.1);
  const stream = raw ? g.stream : streamEdit(rng, g.stream);
  const model = makeModel({ source: stream, chunkTarget: g.chunkTarget, codec: raw ? "raw" : "zstd" });
  return { bytes: Buffer.concat([PREFIX, join(model)]), ops: [raw ? "stream.raw-manifest" : "stream.edit", "reencoded"] };
}

export const ZRE_FUZZ_PROFILES = [
  {
    id: "zre-v1.0",
    describe: "ZRE container v1.0 (docs/riemann/05-container-format-v1.md)",
    seed: v1Seed,
    mutate: v1Mutate,
    readers: ["ts-decodeZre", "python-reference"],
    refusalCodes: ["FORMAT_UNSUPPORTED", "INTEGRITY_FAILED", "DECODE_LIMIT"],
    /** Fast `npm test` budget; the Spark campaign multiplies it. */
    defaultCases: 600,
    perCaseMsLimit: 5_000,
  },
  {
    id: "adaptive-pcm-v1",
    describe: "Profile adaptive-pcm/v1 (docs/riemann/11-profile-adaptive-pcm-v1.md): ZRRTv1 prefix + ZRE v1.0 container of the adaptive stream",
    seed: adaptiveSeed,
    mutate: adaptiveMutate,
    readers: ["ts-adaptive-pcm", "python-profile-reference"],
    refusalCodes: ["FORMAT_UNSUPPORTED", "INTEGRITY_FAILED", "DECODE_LIMIT"],
    /** The prefix, the inner container and the stream's own rules (§3, 05, §5) must each be reached. */
    mustReach: [/^profile_(magic|identifier)$/, /^profile_inner_codec$/, /^adaptive_/, /^(wav_body|adapter_stream|modular|sample_stream)/, /^(stored_sha256|chunk_|terminal_|manifest_)/],
    defaultCases: 400,
    perCaseMsLimit: 5_000,
  },
];

export { sha };
