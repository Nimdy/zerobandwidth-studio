/**
 * RIEMANN P16-T02 FUZZ KIT — deterministic, seeded, bounded mutation fuzzing shared by the committed fuzz tests
 * (tests/riemann-fuzz-*.test.mjs) and the longer Spark campaign (the same tests with RIEMANN_FUZZ_SCALE raised).
 *
 * Plain JavaScript with no repository imports, so a target's decoder can never share a bug with its fuzzer's PRNG or
 * mutators. Every case is a pure function of (target, base seed, case index): a failure names its seed and index, and
 * `caseRng(seed, target, index)` regenerates exactly that input. Nothing here touches the network, `data/` or a live
 * service.
 *
 * Budget knobs (environment, read once):
 *   RIEMANN_FUZZ_SEED   base seed (default "p16-t02"); a campaign records the value it used.
 *   RIEMANN_FUZZ_SCALE  multiplier on each target's default case count (default 1 = the fast `npm test` budget).
 *   RIEMANN_FUZZ_EVIDENCE_DIR  when set, each target writes `<target>.json` there: seed, cases, outcome histogram,
 *                       slowest case, disagreements. The campaign retains these as evidence.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const FUZZ_SEED = process.env.RIEMANN_FUZZ_SEED?.trim() || "p16-t02";
const scaleText = process.env.RIEMANN_FUZZ_SCALE?.trim() || "1";
if (!/^[1-9][0-9]{0,4}$/.test(scaleText)) throw new Error("RIEMANN_FUZZ_SCALE must be an integer from 1 to 99999");
export const FUZZ_SCALE = Number(scaleText);

/** The number of cases a target runs: its fast default times the campaign scale. */
export function caseCount(defaultCases) {
  return defaultCases * FUZZ_SCALE;
}

/** xoshiro128** seeded from SHA-256(seed | target | index): independent streams per case. */
export class FuzzRng {
  constructor(...labels) {
    const d = createHash("sha256").update(labels.map(String).join("\u0000")).digest();
    this.s = new Uint32Array([d.readUInt32LE(0), d.readUInt32LE(4), d.readUInt32LE(8), d.readUInt32LE(12)]);
    if ((this.s[0] | this.s[1] | this.s[2] | this.s[3]) === 0) this.s[0] = 1;
  }
  u32() {
    const s = this.s;
    const r = Math.imul(rotl(Math.imul(s[1], 5) >>> 0, 7), 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3]; s[2] ^= t; s[3] = rotl(s[3], 11);
    return r;
  }
  /** Uniform integer in [0, n). */
  int(n) {
    if (!Number.isInteger(n) || n < 1) throw new RangeError("int bound");
    if (n === 1) return 0;
    return Math.floor((this.u32() / 4294967296) * n);
  }
  chance(p) { return this.u32() / 4294967296 < p; }
  pick(list) { return list[this.int(list.length)]; }
  bytes(n) {
    const out = Buffer.alloc(n);
    for (let i = 0; i < n; i++) out[i] = this.u32() & 0xff;
    return out;
  }
}
function rotl(x, k) { return ((x << k) | (x >>> (32 - k))) >>> 0; }

export function caseRng(target, index, seed = FUZZ_SEED) {
  return new FuzzRng(seed, target, index);
}

/** Boundary values a length/offset/count field is most likely to mishandle. */
export const INTERESTING_U32 = [0, 1, 2, 3, 4, 7, 8, 15, 16, 31, 32, 63, 64, 95, 96, 127, 128, 159, 160, 255, 256, 4095, 4096,
  65535, 65536, 65537, 1048575, 1048576, 1048577, 16777215, 16777216, 16777217, 33554432, 33554433, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];
export const INTERESTING_U64 = [...INTERESTING_U32.map(BigInt), BigInt("4294967296"), BigInt("4294967297"), BigInt("1099511627776"),
  BigInt("1099511627777"), BigInt("9007199254740991"), BigInt("9007199254740992"), BigInt("9223372036854775807"),
  BigInt("9223372036854775808"), BigInt("18446744073709551615")];

/**
 * Unstructured byte mutations. Each returns a NEW buffer; `data` is never modified. The operator name is returned
 * with the bytes so a histogram can show which families were exercised.
 */
export const BYTE_MUTATORS = {
  flipBit(rng, data) {
    if (data.length === 0) return Buffer.from([rng.u32() & 0xff]);
    const out = Buffer.from(data);
    out[rng.int(out.length)] ^= 1 << rng.int(8);
    return out;
  },
  setByte(rng, data) {
    if (data.length === 0) return Buffer.from([rng.pick([0, 0xff, 0x7f, 0x80])]);
    const out = Buffer.from(data);
    out[rng.int(out.length)] = rng.pick([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff, rng.u32() & 0xff]);
    return out;
  },
  overwriteU32(rng, data) {
    if (data.length < 4) return BYTE_MUTATORS.setByte(rng, data);
    const out = Buffer.from(data);
    out.writeUInt32LE(rng.pick(INTERESTING_U32) >>> 0, rng.int(out.length - 3));
    return out;
  },
  overwriteU64(rng, data) {
    if (data.length < 8) return BYTE_MUTATORS.overwriteU32(rng, data);
    const out = Buffer.from(data);
    out.writeBigUInt64LE(rng.pick(INTERESTING_U64), rng.int(out.length - 7));
    return out;
  },
  insertBytes(rng, data) {
    const at = rng.int(data.length + 1);
    return Buffer.concat([data.subarray(0, at), rng.bytes(1 + rng.int(rng.chance(0.2) ? 512 : 8)), data.subarray(at)]);
  },
  deleteRange(rng, data) {
    if (data.length === 0) return Buffer.alloc(0);
    const at = rng.int(data.length);
    const len = 1 + rng.int(Math.min(data.length - at, rng.chance(0.2) ? 4096 : 16));
    return Buffer.concat([data.subarray(0, at), data.subarray(at + len)]);
  },
  duplicateRange(rng, data) {
    if (data.length === 0) return Buffer.alloc(0);
    const at = rng.int(data.length);
    const len = 1 + rng.int(Math.min(data.length - at, 256));
    const to = rng.int(data.length + 1);
    return Buffer.concat([data.subarray(0, to), data.subarray(at, at + len), data.subarray(to)]);
  },
  truncate(rng, data) {
    return Buffer.from(data.subarray(0, rng.int(data.length + 1)));
  },
  appendBytes(rng, data) {
    return Buffer.concat([data, rng.bytes(1 + rng.int(64))]);
  },
};
export const BYTE_MUTATOR_NAMES = Object.keys(BYTE_MUTATORS);

/** Applies 1–`max` random byte mutations. */
export function mutateBytes(rng, data, max = 3) {
  let out = Buffer.from(data);
  const names = [];
  const n = 1 + rng.int(max);
  for (let i = 0; i < n; i++) {
    const name = rng.pick(BYTE_MUTATOR_NAMES);
    names.push(name);
    out = BYTE_MUTATORS[name](rng, out);
  }
  return { bytes: out, ops: names };
}

/** Wall-clock around one case (high resolution, ms). */
export async function timed(fn) {
  const t0 = process.hrtime.bigint();
  let value;
  let error = null;
  try {
    value = await fn();
  } catch (e) {
    error = e;
  }
  return { value, error, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

/**
 * Per-target tally: outcome histogram, the slowest case, peak RSS and any recorded disagreement or crash. `finish()`
 * returns the summary and writes it as evidence when RIEMANN_FUZZ_EVIDENCE_DIR is set.
 */
export class FuzzTally {
  constructor(target, { defaultCases, limits = {} } = {}) {
    this.target = target;
    this.summary = {
      schema: "riemann-fuzz-target/v1",
      target,
      seed: FUZZ_SEED,
      scale: FUZZ_SCALE,
      defaultCases: defaultCases ?? null,
      cases: 0,
      outcomes: {},
      operators: {},
      slowest: { ms: 0, index: null },
      peakRssBytes: process.memoryUsage().rss,
      limits,
      disagreements: [],
      crashes: [],
      node: process.version,
      startedAt: new Date().toISOString(),
    };
  }
  record(index, outcome, { ms = 0, ops = [] } = {}) {
    const s = this.summary;
    s.cases += 1;
    s.outcomes[outcome] = (s.outcomes[outcome] ?? 0) + 1;
    for (const op of ops) s.operators[op] = (s.operators[op] ?? 0) + 1;
    if (ms > s.slowest.ms) s.slowest = { ms: Math.round(ms * 1000) / 1000, index };
    if ((index & 63) === 0) s.peakRssBytes = Math.max(s.peakRssBytes, process.memoryUsage().rss);
  }
  disagree(entry) { this.summary.disagreements.push(entry); }
  crash(entry) { this.summary.crashes.push(entry); }
  finish(extra = {}) {
    const s = this.summary;
    s.peakRssBytes = Math.max(s.peakRssBytes, process.memoryUsage().rss);
    s.finishedAt = new Date().toISOString();
    Object.assign(s, extra);
    const dir = process.env.RIEMANN_FUZZ_EVIDENCE_DIR?.trim();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, `${this.target}.json`), `${JSON.stringify(s, null, 2)}\n`);
    }
    return s;
  }
}

/** The error shape every refusal must have: a contract code or a named reason. Anything else is a crash. */
export function namedRefusal(error) {
  if (!error || typeof error !== "object") return null;
  const code = typeof error.code === "string" && /^[A-Z][A-Z0-9_]+$/.test(error.code) ? error.code : null;
  const reason = typeof error.reason === "string" ? error.reason
    : typeof error.details?.reason === "string" ? error.details.reason : null;
  if (!code && !reason) return null;
  return { code: code ?? error.name ?? "Error", reason: reason ?? null };
}
