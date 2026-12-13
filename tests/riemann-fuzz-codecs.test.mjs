/**
 * P16-T02 — SEEDED FUZZING OF EVERY RESEARCH TRANSFORM, THE DOMAIN ADAPTERS AND THE RESEARCH ENVELOPE.
 *
 * Targets (each a pure function of seed and case index; see scripts/riemann/qualification/fuzz-kit.mjs):
 *  1. transform round trip — for every registered research transform (byte shuffle, modular delta, XOR, the sample
 *     pipeline with lifting / delta / unit modular maps / planes, the WAV, safetensors and PLY adapters, adaptive
 *     selection) and inputs drawn from seeded fixtures (WAV, safetensors, PLY, structured, float specials), random
 *     bytes and MUTATED fixtures: forward never throws, inverse(forward(x)) is x bit for bit, forward leaves x intact.
 *  2. hostile inverse — the forward stream of a fixture, then byte-mutated: inverse either refuses with a named error
 *     (TransformStreamError / ModularParameterError reason) or returns bytes no longer than the stream it read (no
 *     allocation amplification from a stored length or count), within the time limit; never another exception.
 *  3. adapters — parseWav / parseSafetensors / parsePly over mutated in-profile files: a Detection, never a throw,
 *     and a supported view's declared regions lie inside the file.
 *  4. research envelope — verifyArtifact("zre-research-transform-v1") over mutated envelopes (magic, id length, id
 *     text, the inner v1 container): refuses with ArtifactCheckError or the container's RiemannContractError, or
 *     restores bytes; never another exception.
 * A refusal is fine; a crash, a wrong round trip, an amplified output or a slow case fails, naming seed and case.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { parsePly, parseSafetensors, parseWav } from "../lib/riemann/adapters/index.ts";
import {
  RESEARCH_TRANSFORM_IDS,
  encodeResearchEnvelope,
  installSelectionCompressor,
  researchTransform,
  verifyArtifact,
} from "../lib/riemann/benchmarks/index.ts";
import { compressChunk, encodeZreBytes } from "../lib/riemann/container/index.ts";
import { RiemannContractError } from "../lib/riemann/contracts.ts";
import { generateFixture } from "../lib/riemann/datasets/index.ts";
import { FuzzTally, caseCount, caseRng, mutateBytes, namedRefusal } from "../scripts/riemann/qualification/fuzz-kit.mjs";

// The adaptive selector's estimator, exactly as the server-side arm builder installs it (arms.ts).
installSelectionCompressor(compressChunk);

const PER_CASE_MS = 5_000;
const FIXTURES = ["pcm-wav-s16-stereo", "safetensors-mixed", "ply-binary-points", "structured-text", "monotone-u16le", "smooth-f32le", "float-specials-f64le", "alternating-00ff", "zeros"];

function fixtureInput(rng) {
  const kind = rng.int(5);
  if (kind === 0) return { bytes: rng.bytes(rng.int(3000)), label: "random" };
  const id = rng.pick(FIXTURES);
  const base = Buffer.from(generateFixture(id, 1, `fuzz-${rng.u32()}`, rng.pick([0, 1, 7, 64, 1000, 9000, 20000])).bytes);
  if (kind <= 2) return { bytes: base, label: id };
  const m = mutateBytes(rng, base, 4);
  return { bytes: m.bytes, label: `${id}~${m.ops.join("+")}` };
}

const isBytes = (v) => v instanceof Uint8Array;

test(`fuzz research transforms: exact round trip for every registered transform (${caseCount(500)} cases)`, () => {
  const target = "transforms-roundtrip";
  const n = caseCount(500);
  const tally = new FuzzTally(target, { defaultCases: 500, limits: { perCaseMs: PER_CASE_MS } });
  const problems = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    // Every transform is exercised at least once per pass through the registry.
    const id = i < RESEARCH_TRANSFORM_IDS.length ? RESEARCH_TRANSFORM_IDS[i] : rng.pick(RESEARCH_TRANSFORM_IDS);
    const t = researchTransform(id);
    const { bytes, label } = fixtureInput(rng);
    const before = Buffer.from(bytes);
    const t0 = process.hrtime.bigint();
    let outcome = "exact";
    try {
      const stream = t.forward(bytes);
      if (!isBytes(stream)) throw new Error("forward returned a non-byte value");
      if (!before.equals(bytes)) outcome = "input-modified";
      else if (!Buffer.from(t.inverse(stream)).equals(before)) outcome = "inexact";
    } catch (error) {
      outcome = `threw:${error?.reason ?? error?.name ?? "?"}`;
      problems.push(`case ${i} ${id} on ${label}: forward/inverse threw ${String(error?.stack ?? error).slice(0, 300)}`);
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (outcome !== "exact" && !outcome.startsWith("threw")) problems.push(`case ${i} ${id} on ${label} (${bytes.length} B): ${outcome}`);
    if (ms > PER_CASE_MS) problems.push(`case ${i} ${id}: ${ms.toFixed(0)} ms`);
    tally.record(i, outcome, { ms, ops: [id] });
  }
  tally.finish({ transforms: RESEARCH_TRANSFORM_IDS.length });
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problem(s), seed ${tally.summary.seed}`);
});

test("regression (P16-T02 finding): a pooled Node Buffer input is not modified, not aliased, and its pool neighbours are untouched", () => {
  // Buffer.from(<small array>) allocates from Node's shared 8 KiB pool, so `a` and `b` share one ArrayBuffer at
  // nonzero offsets. Before the fix, `input.slice()` was a VIEW of `a`, the transforms wrote into it, and delta_mod's
  // `new DataView(out.buffer)` wrote at offset 0 of the pool.
  const rng = caseRng("buffer-regression", 0);
  const failures = [];
  for (const id of RESEARCH_TRANSFORM_IDS) {
    const t = researchTransform(id);
    for (const fixture of [null, "pcm-wav-s16-stereo", "safetensors-mixed", "ply-binary-points"]) {
      const raw = fixture ? generateFixture(fixture, 1, "pool", 3000).bytes : rng.bytes(3001);
      if (raw.length >= 4096) continue;
      const guard = Buffer.from(rng.bytes(512));
      const a = Buffer.from(raw);
      const b = Buffer.from(rng.bytes(512));
      if (a.buffer !== b.buffer || a.byteOffset === 0) continue; // not pooled on this runtime: nothing to prove
      const [ga, gb, gg] = [Buffer.from(a), Buffer.from(b), Buffer.from(guard)];
      const stream = t.forward(a);
      const label = `${id} on ${fixture ?? "random"}`;
      if (!a.equals(ga)) failures.push(`${label}: forward modified its Buffer input`);
      if (!b.equals(gb) || !guard.equals(gg)) failures.push(`${label}: forward wrote into another pooled Buffer`);
      if (stream.buffer === a.buffer) failures.push(`${label}: forward's output aliases its input's memory`);
      const restored = t.inverse(Buffer.from(stream));
      if (!Buffer.from(restored).equals(ga)) failures.push(`${label}: Buffer round trip is not exact`);
    }
  }
  assert.deepEqual(failures, []);
});

test(`fuzz research transforms: hostile streams refuse by name or decode without amplification (${caseCount(800)} cases)`, () => {
  const target = "transforms-hostile-inverse";
  const n = caseCount(800);
  const tally = new FuzzTally(target, { defaultCases: 800, limits: { perCaseMs: PER_CASE_MS } });
  const problems = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const id = i < RESEARCH_TRANSFORM_IDS.length ? RESEARCH_TRANSFORM_IDS[i] : rng.pick(RESEARCH_TRANSFORM_IDS);
    const t = researchTransform(id);
    const { bytes } = fixtureInput(rng);
    const stream = Buffer.from(t.forward(bytes));
    const { bytes: hostile, ops } = rng.chance(0.1) ? { bytes: rng.bytes(rng.int(200)), ops: ["random-stream"] } : mutateBytes(rng, stream, 3);
    const t0 = process.hrtime.bigint();
    let outcome;
    try {
      const out = t.inverse(hostile);
      if (!isBytes(out)) throw new Error("inverse returned a non-byte value");
      outcome = "decoded";
      if (out.length > hostile.length) problems.push(`case ${i} ${id}: inverse produced ${out.length} bytes from a ${hostile.length}-byte stream`);
    } catch (error) {
      const named = namedRefusal(error);
      if (!named || !/^(TransformStreamError|ModularParameterError)$/.test(error?.name ?? "")) {
        outcome = "crash";
        problems.push(`case ${i} ${id} ops=${ops.join("+")}: ${String(error?.stack ?? error).slice(0, 400)}`);
      } else outcome = `refused:${named.reason}`;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms > PER_CASE_MS) problems.push(`case ${i} ${id}: ${ms.toFixed(0)} ms`);
    tally.record(i, outcome, { ms, ops });
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problem(s), seed ${s.seed}`);
  assert.ok(Object.keys(s.outcomes).filter((k) => k.startsWith("refused:")).length >= 5, JSON.stringify(s.outcomes));
});

test(`fuzz adapters: mutated WAV, safetensors and PLY files always yield a bounded Detection (${caseCount(1500)} cases)`, () => {
  const target = "adapters-detect";
  const n = caseCount(1500);
  const tally = new FuzzTally(target, { defaultCases: 1500, limits: { perCaseMs: PER_CASE_MS } });
  const problems = [];
  const parsers = [["pcm-wav-s16-stereo", parseWav], ["safetensors-mixed", parseSafetensors], ["ply-binary-points", parsePly]];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const [fixture, parse] = parsers[i % parsers.length];
    const base = Buffer.from(generateFixture(fixture, 1, `adapters-${rng.u32()}`, rng.pick([1, 64, 4000, 30000])).bytes);
    // Header-heavy mutations: most of an adapter's parsing happens in the first bytes.
    const head = Math.min(base.length, 1 + rng.int(512));
    const m = mutateBytes(rng, base.subarray(0, head), 4);
    const hostile = Buffer.concat([m.bytes, base.subarray(head)]);
    const t0 = process.hrtime.bigint();
    let outcome;
    try {
      const d = parse(hostile);
      if (d.supported) {
        outcome = "supported";
        const v = d.view;
        if (fixture === "pcm-wav-s16-stereo" && v.dataOffset + v.dataBytes > hostile.length) problems.push(`case ${i} WAV view's data region overruns the file`);
      } else {
        outcome = `refused:${d.refusal.code}`;
        if (!["unsupported", "malformed", "limit"].includes(d.refusal.code) || typeof d.refusal.detail !== "string") problems.push(`case ${i} ${fixture}: unnamed refusal`);
      }
    } catch (error) {
      outcome = "crash";
      problems.push(`case ${i} ${fixture} ops=${m.ops.join("+")}: ${String(error?.stack ?? error).slice(0, 400)}`);
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms > PER_CASE_MS) problems.push(`case ${i} ${fixture}: ${ms.toFixed(0)} ms`);
    tally.record(i, `${fixture}:${outcome}`, { ms, ops: m.ops });
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problem(s), seed ${s.seed}`);
});

test(`fuzz the research envelope: verifyArtifact refuses by name or restores exactly (${caseCount(300)} cases)`, async () => {
  const target = "research-envelope";
  const n = caseCount(300);
  const tally = new FuzzTally(target, { defaultCases: 300, limits: { perCaseMs: PER_CASE_MS } });
  const problems = [];
  for (let i = 0; i < n; i++) {
    const rng = caseRng(target, i);
    const id = rng.pick(RESEARCH_TRANSFORM_IDS);
    const { bytes } = fixtureInput(rng);
    const stream = researchTransform(id).forward(bytes);
    const { container } = await encodeZreBytes(stream, { codec: rng.chance(0.5) ? "zstd" : "raw", chunkTarget: rng.pick([256, 4096, 65536]) });
    const envelope = Buffer.from(encodeResearchEnvelope(id, container));
    let hostile = envelope;
    let ops = ["valid"];
    if (i % 8 !== 0) {
      const region = rng.int(3);
      if (region === 0) { // the envelope's own header: magic, id length, id text
        const head = 10 + Buffer.byteLength(id);
        const m = mutateBytes(rng, envelope.subarray(0, head), 2);
        hostile = Buffer.concat([m.bytes, envelope.subarray(head)]);
        ops = m.ops.map((o) => `envelope.${o}`);
      } else {
        const m = mutateBytes(rng, envelope, 2);
        hostile = m.bytes;
        ops = m.ops;
      }
    }
    const t0 = process.hrtime.bigint();
    let outcome;
    try {
      const v = await verifyArtifact("zre-research-transform-v1", hostile, BigInt(64 << 20));
      outcome = "restored";
      if (ops[0] === "valid" && !Buffer.from(v.restored).equals(bytes)) problems.push(`case ${i} ${id}: a valid envelope restored the wrong bytes`);
    } catch (error) {
      const named = namedRefusal(error);
      const known = error instanceof RiemannContractError || ["ArtifactCheckError", "TransformStreamError", "ModularParameterError"].includes(error?.name);
      if (!named || !known) { outcome = "crash"; problems.push(`case ${i} ${id} ops=${ops.join("+")}: ${String(error?.stack ?? error).slice(0, 400)}`); }
      else outcome = `refused:${named.reason ?? named.code}`;
      if (ops[0] === "valid") problems.push(`case ${i} ${id}: a valid envelope was refused (${outcome})`);
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms > PER_CASE_MS) problems.push(`case ${i}: ${ms.toFixed(0)} ms`);
    tally.record(i, outcome, { ms, ops });
  }
  const s = tally.finish();
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problem(s), seed ${s.seed}`);
  assert.ok(s.outcomes.restored >= Math.floor(n / 8), JSON.stringify(s.outcomes));
});
