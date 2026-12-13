/**
 * P16-T02 — SEEDED STRUCTURE-AWARE FUZZING OF THE .zre CONTAINER, with differential agreement between the production
 * TypeScript decoder and the independent Python reference (scripts/riemann/reference/zre_reference.py).
 *
 * For every registered profile (tests/riemann-fuzz-zre-profiles.mjs; v1.0 today) and every case index, a valid seed
 * container is built and — except for every tenth case, which stays valid — mutated (header/manifest/chunk/payload/
 * Zstd-frame/terminal/EOF edits, most of them RESEALED so a semantic check must refuse them). Held for every case:
 *  - every reader either accepts or refuses with a RiemannContractError whose code is in the profile's closed set and
 *    whose reason is named; any other exception is a crash and fails the test;
 *  - all readers agree: accept/refuse, refusal code AND reason (one recorded exception: which of several manifest
 *    JSON defects is named, see `comparable`), and on acceptance the restored bytes'
 *    SHA-256 (plus the rolling commitment and terminal digest);
 *  - an accepted container restores bytes whose digest and length equal what it declares, and an unmutated seed
 *    restores its source exactly;
 *  - the TS decoder's sink only ever receives whole chunks no larger than the declared chunk target (no partial or
 *    oversized buffer, whatever the declarations say), and each case finishes inside the per-case time limit.
 * The fast budget runs in `npm test`; the Spark campaign reruns this file with RIEMANN_FUZZ_SCALE and retains the
 * per-target summary (seed, counts, outcome histogram, slowest case, peak RSS) as evidence.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { FuzzTally, caseCount, caseRng } from "../scripts/riemann/qualification/fuzz-kit.mjs";
import { ZRE_FUZZ_PROFILES, readAll, sha, verdict } from "./riemann-fuzz-zre-profiles.mjs";

const SCRATCH = mkdtempSync(path.join(os.tmpdir(), "riemann-fuzz-zre-"));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/**
 * Verdicts compare exactly, with ONE recorded exception: two refusals whose reasons are both strict-JSON (JCS) reasons
 * of the manifest compare by class only. A manifest carrying several JSON defects (a duplicate key early, a syntax
 * error later) is named by its first defect in text order by the TypeScript single-pass parser and in parse-then-check
 * order by the Python reference; which defect is named is not a format rule (05 §4 requires refusal, not an order).
 * Every other reason follows the normative state machine and must match exactly. Such cases are kept in the evidence.
 */
const JCS_REASONS = new Set(["bom", "utf8", "syntax", "duplicate_key", "lone_surrogate", "nonfinite", "depth", "noncanonical"].map((r) => `manifest_${r}`));
function comparable(v) {
  const m = /^([A-Z_]+)\/(.*)$/.exec(v);
  return m && JCS_REASONS.has(m[2]) ? `${m[1]}/manifest_json` : v;
}

for (const profile of ZRE_FUZZ_PROFILES) {
  test(`fuzz ${profile.id}: ${profile.readers.join(" = ")} on ${caseCount(profile.defaultCases)} seeded cases`, async () => {
    const target = `container-${profile.id}`;
    const n = caseCount(profile.defaultCases);
    const tally = new FuzzTally(target, { defaultCases: profile.defaultCases, limits: { perCaseMs: profile.perCaseMsLimit } });
    const problems = [];
    const jsonReasonOrder = [];
    const reasons = new Set();
    const [primary] = profile.readers;
    // Batches bound memory and scratch for a long campaign; every case is still a pure function of (seed, index).
    for (let start = 0; start < n; start += 2000) {
    const cases = [];
    for (let i = start; i < Math.min(n, start + 2000); i++) {
      const rng = caseRng(target, i);
      const seed = profile.seed(rng);
      if (i % 10 === 0) cases.push({ i, bytes: seed.bytes, ops: ["valid-seed"], source: seed.source, valid: true });
      else {
        const { bytes, ops } = profile.mutate(rng, seed);
        cases.push({ i, bytes, ops, source: seed.source, valid: false });
      }
    }
    const results = await readAll(profile, cases.map((c) => c.bytes), path.join(SCRATCH, String(start)));
    rmSync(path.join(SCRATCH, String(start)), { recursive: true, force: true });
    for (const r of results[primary]) if (!r.ok && r.reason) reasons.add(r.reason);
    for (const [k, c] of cases.entries()) {
      const p = results[primary][k];
      const verdicts = profile.readers.map((id) => verdict(results[id][k]));
      tally.record(c.i, verdicts[0].startsWith("ok:") ? "accepted" : verdicts[0].replace(/^([A-Z_]+)\/.*$/, "$1"), { ms: p.ms ?? 0, ops: c.ops });
      const where = `${target} seed=${tally.summary.seed} case=${c.i} ops=${c.ops.join("+")}`;
      for (const id of profile.readers) {
        const r = results[id][k];
        if (r.crash) { tally.crash({ case: c.i, reader: id, error: r.error }); problems.push(`${where}: ${id} CRASHED ${r.error}`); }
        else if (!r.ok && (!profile.refusalCodes.includes(r.code) || !r.reason)) problems.push(`${where}: ${id} refused with an unnamed/foreign code ${r.code}/${r.reason}`);
      }
      if (new Set(verdicts).size !== 1) jsonReasonOrder.push({ case: c.i, verdicts });
      if (new Set(verdicts.map(comparable)).size !== 1) {
        tally.disagree({ case: c.i, ops: c.ops, verdicts: Object.fromEntries(profile.readers.map((id, j) => [id, verdicts[j]])) });
        problems.push(`${where}: readers disagree ${JSON.stringify(Object.fromEntries(profile.readers.map((id, j) => [id, verdicts[j]])))}`);
      }
      if (p.ok) {
        // Accepted: the bytes are what the container declares, and the commitments agree across readers.
        if (p.sha256 !== p.declaredSha256) problems.push(`${where}: accepted bytes differ from the declared digest`);
        for (const id of profile.readers.slice(1)) {
          const r = results[id][k];
          if (r.ok && r.commitment !== p.commitment) problems.push(`${where}: ${id} commitment differs (${r.commitment} vs ${p.commitment})`);
        }
        if (p.chunkTarget !== undefined && p.largestSink > p.chunkTarget) problems.push(`${where}: sink received ${p.largestSink} bytes > chunk target ${p.chunkTarget}`);
      }
      if (c.valid && (!p.ok || p.sha256 !== sha(c.source).toString("hex") || p.bytes !== c.source.length)) problems.push(`${where}: a valid seed did not restore its source exactly`);
      if (!p.ok && !p.crash && p.sinkCalls > 0) {
        // A refusal may follow verified whole chunks (the caller's quarantine discards them), but never more than the
        // header declared, and never a buffer larger than its chunk target.
        const declaredN = c.bytes.readBigUInt64LE(32);
        const declaredC = c.bytes.readUInt32LE(24);
        if (BigInt(p.sunkBytes) > declaredN || p.largestSink > declaredC) problems.push(`${where}: refused after sinking ${p.sunkBytes} bytes (largest ${p.largestSink})`);
      }
      if ((p.ms ?? 0) > profile.perCaseMsLimit) problems.push(`${where}: took ${p.ms.toFixed(0)} ms > ${profile.perCaseMsLimit} ms`);
    }
    }
    const summary = tally.finish({ readers: profile.readers, profile: profile.describe, distinctReasons: [...reasons].sort(), manifestJsonReasonOrder: jsonReasonOrder.length, manifestJsonReasonOrderSamples: jsonReasonOrder.slice(0, 20) });
    assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problem(s)`);
    // The fuzzer is not vacuous: valid seeds are accepted, and refusals span all three classes and many reasons.
    assert.ok(summary.outcomes.accepted >= Math.floor(n / 10), JSON.stringify(summary.outcomes));
    for (const code of profile.refusalCodes) assert.ok(summary.outcomes[code] > 0, `no ${code} refusal in ${JSON.stringify(summary.outcomes)}`);
    assert.ok(reasons.size >= 25, `only ${reasons.size} distinct refusal reasons: ${[...reasons].join(", ")}`);
    // A profile can name refusal families its mutators must reach, so a fuzzer stuck at an outer layer fails.
    for (const family of profile.mustReach ?? []) assert.ok([...reasons].some((r) => family.test(r)), `no refusal matching ${family} in ${[...reasons].join(", ")}`);
  });
}
