/**
 * P03-T01..T03 — dataset manifest, deterministic controls and frozen splits (lib/riemann/datasets).
 * Instrument tests only: no performance relation is asserted anywhere in this file.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { RiemannContractError } from "../lib/riemann/contracts.ts";
import {
  FLOAT_SPECIAL_CLASSES,
  GENERATOR_IDS,
  SplitAccessLedger,
  assignSplits,
  buildSyntheticDataset,
  canonicalManifestBytes,
  checkDrift,
  assertNoDrift,
  floatSpecialCoverage,
  generateFixture,
  isProjectRelativeId,
  listGenerators,
  manifestSha256,
  regenerateSyntheticEntry,
  validateManifest,
  verifySplits,
} from "../lib/riemann/datasets/index.ts";
import { isCanonical } from "../lib/riemann/jcs.ts";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const RULE = { schema: "riemann-split-rule/v1", seed: "p03-test-split", permille: { train: 600, development: 200, held_out: 200 } };

function smallDataset(seed = "p03-ds") {
  return buildSyntheticDataset({
    datasetId: "p03/controls",
    seed,
    splitRule: RULE,
    families: [
      { generatorId: "structured-text", files: 5, length: 3000 },
      { generatorId: "random-bytes", files: 4, length: 2000 },
      { generatorId: "float-specials-f64le", files: 3, length: 1024 },
    ],
  });
}

test("T02: every generator is deterministic per (id, version, seed, length) and seed-sensitive", () => {
  assert.ok(GENERATOR_IDS.length >= 13);
  for (const g of listGenerators()) {
    const a = generateFixture(g.generatorId, g.version, "seed-A", 4096);
    const b = generateFixture(g.generatorId, g.version, "seed-A", 4096);
    assert.equal(sha(a.bytes), sha(b.bytes), `${g.generatorId} reproduces`);
    assert.deepEqual([a.generatorId, a.generatorVersion, a.seed, a.length], [g.generatorId, g.version, "seed-A", 4096]);
    if (g.generatorId === "empty") assert.equal(a.bytes.length, 0);
    else if (g.generatorId !== "zstd-compressed-text") assert.equal(a.bytes.length, 4096, `${g.generatorId} honours length`);
    if (!["zeros", "empty", "alternating-00ff", "constant-fill"].includes(g.generatorId)) {
      const c = generateFixture(g.generatorId, g.version, "seed-B", 4096);
      assert.notEqual(sha(a.bytes), sha(c.bytes), `${g.generatorId} depends on the seed`);
    }
  }
  assert.throws(() => generateFixture("random-bytes", 2, "s", 10), (e) => e instanceof RiemannContractError && e.details.reason === "generator_version");
  assert.throws(() => generateFixture("nope", 1, "s", 10), (e) => e.details.reason === "unknown_generator");
});

test("T02: float fixtures carry every special bit pattern, signalling NaN payloads included", () => {
  for (const [id, width] of [["float-specials-f32le", 4], ["float-specials-f64le", 8]]) {
    const fx = generateFixture(id, 1, "floats", 512);
    const covered = floatSpecialCoverage(fx.bytes, width);
    for (const c of FLOAT_SPECIAL_CLASSES) assert.ok(covered.has(c), `${id} covers ${c}`);
    const view = new DataView(fx.bytes.buffer, fx.bytes.byteOffset, fx.bytes.byteLength);
    const words = [];
    for (let o = 0; o + width <= fx.bytes.length; o += width) words.push(width === 4 ? view.getUint32(o, true) : `${view.getUint32(o + 4, true)}:${view.getUint32(o, true)}`);
    // Exact signalling-NaN bits survive generation (no float conversion quietened them).
    if (width === 4) { assert.ok(words.includes(0x7f800001)); assert.ok(words.includes(0x7fa5a5a5)); }
    else { assert.ok(words.includes(`${0x7ff00000}:1`)); assert.ok(words.includes(`${0x7ff4abcd}:${0xdeadbeef}`)); }
  }
  // Smooth signals are finite and have no specials beyond ordinary values.
  const smooth = floatSpecialCoverage(generateFixture("smooth-f64le", 1, "s", 8 * 256).bytes, 8);
  assert.deepEqual([...smooth], ["ordinary"]);
});

test("T01: the manifest is canonical JCS with a stable SHA-256 and project-relative ids only", () => {
  const { manifest } = smallDataset();
  const bytes = canonicalManifestBytes(manifest);
  assert.ok(isCanonical(bytes));
  assert.equal(manifestSha256(manifest), sha(bytes));
  assert.equal(manifestSha256(smallDataset().manifest), manifestSha256(manifest), "rebuild is byte-identical");
  assert.notEqual(manifestSha256(smallDataset("other").manifest), manifestSha256(manifest));
  for (const e of manifest.entries) {
    assert.equal(e.reconstructionBoundary, "whole_file");
    assert.match(e.byteLength, /^(0|[1-9][0-9]*)$/);
    assert.equal(e.provenance.kind, "synthetic");
    assert.ok(isProjectRelativeId(e.fileId));
    assert.deepEqual(regenerateSyntheticEntry(e).length, Number(e.byteLength));
  }
  for (const bad of ["/home/u/x.bin", "../x", "a/../b", "C:/x", "a\\b", "~/x", "./x", "a//b", ""]) {
    assert.equal(isProjectRelativeId(bad), false, bad);
    const m = structuredClone(manifest);
    m.entries[0].fileId = bad;
    assert.throws(() => validateManifest(m), (e) => e instanceof RiemannContractError && e.details.reason === "file_id", bad);
  }
  const extra = structuredClone(manifest);
  extra.entries[0].hostPath = "/srv/data";
  assert.throws(() => validateManifest(extra), (e) => e.details.reason === "manifest_shape");
  const unsorted = structuredClone(manifest);
  unsorted.entries.reverse();
  assert.throws(() => validateManifest(unsorted), (e) => e.details.reason === "entry_order");
});

test("T01: drift — a byte, a length or a missing file invalidates and names the entry", () => {
  const { manifest, files } = smallDataset();
  assert.equal(checkDrift(manifest, files).ok, true);
  const target = manifest.entries[3].fileId;

  const flipped = new Map(files);
  const b = files.get(target).slice();
  b[7] ^= 1;
  flipped.set(target, b);
  const d1 = checkDrift(manifest, flipped);
  assert.equal(d1.ok, false);
  assert.deepEqual(d1.findings.map((f) => [f.fileId, f.kind]), [[target, "sha256"]]);
  assert.throws(() => assertNoDrift(d1), (e) => e.code === "SOURCE_CHANGED" && e.details.fileId === target && e.message.includes(target));

  const shorter = new Map(files);
  shorter.set(target, files.get(target).subarray(1));
  assert.deepEqual(checkDrift(manifest, shorter).findings.map((f) => f.kind), ["byte_length", "sha256"]);

  const missing = new Map(files);
  missing.delete(target);
  assert.deepEqual(checkDrift(manifest, missing).findings.map((f) => [f.fileId, f.kind]), [[target, "missing"]]);

  const stray = new Map(files);
  stray.set("text/stray", new Uint8Array(3));
  assert.deepEqual(checkDrift(manifest, stray).findings.map((f) => f.kind), ["unexpected"]);
});

test("T03: splits are frozen per family by source group, deterministic and rule-checked", () => {
  const { manifest } = smallDataset();
  const v = verifySplits(manifest);
  assert.equal(v.ok, true, JSON.stringify(v.findings));
  for (const fam of ["text", "random", "float-special"]) {
    const splits = new Set(manifest.entries.filter((e) => e.family === fam).map((e) => e.split));
    assert.deepEqual([...splits].sort(), ["development", "held_out", "train"], `${fam} has all three splits`);
  }
  // Same groups, same rule -> same assignment regardless of input order.
  const subjects = manifest.entries.map((e) => ({ family: e.family, sourceGroup: e.sourceGroup }));
  const a = assignSplits(RULE, subjects);
  const b = assignSplits(RULE, [...subjects].reverse());
  assert.deepEqual([...a.entries()].sort(), [...b.entries()].sort());
  // Group-level: two files of one group cannot straddle splits.
  const sameGroup = assignSplits(RULE, [{ family: "x", sourceGroup: "g/1" }, { family: "x", sourceGroup: "g/1" }, { family: "x", sourceGroup: "g/2" }, { family: "x", sourceGroup: "g/3" }]);
  assert.equal(sameGroup.size, 3);
  // A moved file is caught.
  const moved = structuredClone(manifest);
  const t = moved.entries.find((e) => e.split === "train");
  t.split = "held_out";
  const mv = verifySplits(moved);
  assert.equal(mv.ok, false);
  assert.ok(mv.findings.some((f) => f.fileId === t.fileId && f.kind === "split_rule_mismatch"));
  // Identical bytes in two splits is exact leakage.
  const leak = structuredClone(manifest);
  const tr = leak.entries.find((e) => e.family === "text" && e.split === "train");
  const ho = leak.entries.find((e) => e.family === "text" && e.split === "held_out");
  ho.sha256 = tr.sha256;
  assert.ok(verifySplits(leak).findings.some((f) => f.kind === "content_leak"));
});

test("T03: held_out is refused inside a tuning call, every access is an event, repeats are flagged", () => {
  const { manifest } = smallDataset();
  const msha = manifestSha256(manifest);
  let n = 0;
  const ledger = new SplitAccessLedger(msha, [], () => `2026-12-01T00:00:0${n++}Z`);
  ledger.request("tuning", ["train", "development"], "tune-1");
  assert.throws(() => ledger.request("tuning", ["held_out"], "tune-2"), (e) => e instanceof RiemannContractError && e.details.reason === "held_out_refused");
  assert.throws(() => ledger.request("development_evaluation", ["development", "held_out"], "dev-peek"), (e) => e.details.reason === "held_out_refused");
  assert.deepEqual(ledger.summary(), { grantedHeldOutAccesses: 0, refusedHeldOutRequests: 2, heldOutAccessedMoreThanOnce: false });
  ledger.request("qualification", ["held_out"], "qualify-1");
  assert.equal(ledger.summary().heldOutAccessedMoreThanOnce, false);
  const events = ledger.events();
  assert.deepEqual(events.map((e) => [e.label, e.outcome, e.heldOut]), [
    ["tune-1", "granted", false], ["tune-2", "refused", true], ["dev-peek", "refused", true], ["qualify-1", "granted", true],
  ]);
  // A later run that inherits the prior events sees the second access as a repeat.
  const later = new SplitAccessLedger(msha, events);
  later.request("qualification", ["held_out"], "qualify-2");
  assert.equal(later.summary().grantedHeldOutAccesses, 2);
  assert.equal(later.summary().heldOutAccessedMoreThanOnce, true);
  // Events for another manifest revision do not count.
  const other = new SplitAccessLedger("0".repeat(64), events);
  assert.equal(other.summary().grantedHeldOutAccesses, 0);
});
