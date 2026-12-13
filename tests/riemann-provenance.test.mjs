// Riemann Lab provenance records: independent evidence dimensions stay independent, and atlas reference values
// that this repository claims to check are actually re-derived here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE_RECORDS, LOCAL_REPLAY_BLOCKERS } from "../lib/riemann/sources/registry.ts";
import { THEOREMS } from "../lib/riemann/sources/theorems.ts";
import { HYPOTHESES } from "../lib/riemann/research/hypotheses.ts";
import { PRIME_COUNTS, ZETA_ZERO_ORDINATES } from "../lib/riemann/sources/reference-data.ts";

test("a local verification pass requires locally computed bytes; a pinned git source has a full SHA", () => {
  for (const r of SOURCE_RECORDS) {
    if (r.localVerification === "passed" || r.localVerification === "partial") {
      assert.match(r.locallyComputedSha256 ?? "", /^[0-9a-f]{64}$/, `${r.sourceId} claims local verification without acquired bytes`);
    }
    if (r.sourceStatus === "pinned" && r.kind !== "verification_report") {
      // A git source is pinned by its full commit SHA; an acquired file (no revision) by the SHA-256 of its bytes.
      if (r.revision !== null || r.locallyComputedSha256 === null) assert.match(r.revision ?? "", /^[0-9a-f]{40}$/, `${r.sourceId} is pinned without a full commit SHA`);
      else assert.match(r.locallyComputedSha256, /^[0-9a-f]{64}$/, `${r.sourceId} is pinned without acquired bytes`);
    }
    if (r.publisherClaimedHash) {
      assert.notEqual(r.publisherClaimedHash.value, r.locallyComputedSha256, `${r.sourceId} copied a publisher hash into the local field`);
    }
    if (r.localVerification === "resource_blocked") assert.ok(r.localVerificationReason, `${r.sourceId} is blocked without a reason`);
  }
  assert.ok(LOCAL_REPLAY_BLOCKERS.length > 0);
  assert.equal(new Set(SOURCE_RECORDS.map((r) => r.sourceId)).size, SOURCE_RECORDS.length, "source ids are unique");
  assert.ok(SOURCE_RECORDS.some((r) => r.sourceId.startsWith("schoenfeld-bound-end-to-end")), "end-to-end Schoenfeld project recorded");
});

test("the theorem catalog never widens Dirichlet GRH or turns an external report into a local pass", () => {
  for (const t of THEOREMS) {
    assert.notEqual(t.localVerification, "passed", `${t.name}: no local replay has run`);
    assert.equal(t.elaboratedType, null, `${t.name}: no elaborated type has been exported locally`);
    assert.ok(!/arbitrary L-function/i.test(t.plainStatement), `${t.name} claims arbitrary L-functions`);
    if (t.scope.includes("dirichlet")) {
      assert.ok(t.notThis.some((n) => /Dirichlet L-functions only/.test(n)), `${t.name} lacks its Dirichlet scope limit`);
    }
  }
  const names = THEOREMS.map((t) => t.name);
  for (const required of ["riemannHypothesis", "riemannZeta_eq_zero_re", "LFunction_ne_zero_of_half_lt_re", "LFunction_eq_zero_re", "LFunction_eq_zero_re_of_isPrimitive", "schoenfeld_strict_bound_iff_riemannHypothesis"]) {
    assert.ok(names.includes(required), `${required} missing`);
  }
});

test("no hypothesis claims proof derivation without a linked card", () => {
  for (const h of HYPOTHESES) {
    if (h.derivation === "proof_derived") assert.ok(h.cardId, `${h.hypothesisId} is proof-derived with no card`);
    assert.ok(h.stoppingRule && h.budget && h.primaryMetric, `${h.hypothesisId} is not frozen`);
  }
});

test("prime counts marked sieve-checked are re-derived exactly", () => {
  const checked = PRIME_COUNTS.values.filter((v) => v.check === "sieve-checked");
  const limit = 10 ** Math.max(...checked.map((v) => v.exponent));
  const composite = new Uint8Array(limit + 1);
  const counts = new Map();
  let pi = 0;
  for (let n = 2; n <= limit; n++) {
    if (!composite[n]) {
      pi++;
      for (let m = n * n; m <= limit; m += n) composite[m] = 1;
    }
    if (Number.isInteger(Math.log10(n)) && 10 ** Math.round(Math.log10(n)) === n) counts.set(Math.round(Math.log10(n)), pi);
  }
  for (const row of checked) assert.equal(String(counts.get(row.exponent)), row.count, `π(10^${row.exponent})`);
});

test("zeta ordinates are ordered, distinct and labelled reference-only", () => {
  const t = ZETA_ZERO_ORDINATES.values.map((v) => Number(v.ordinate));
  for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1]);
  assert.match(ZETA_ZERO_ORDINATES.localCheck, /Not computed locally/);
});
