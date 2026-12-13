/**
 * The Riemann Lab's research programme closure (2026-12-03): the registries say what the research documents say.
 *  - H-PQ-1 and H-MIKE-1 are frozen crypto-lane hypotheses with no Lab harness. H-PQ-1 names its offline run;
 *    H-MIKE-1 is INCOMPLETE, never presented as an outcome or a run.
 *  - Theorem L is credited to PR #17 of MuncleUscles/post-quantum-signatures (its first statement is a pinned external
 *    source); Theorems G and N are this project's paper proofs, and N is recorded as not independently reviewed.
 *  - Every theorem's statement location resolves to a registered source. (That every offline record's
 *    document exists is tests/riemann-research-records.test.mjs, private with the records.)
 * Values, not prose: each assertion reads a field the views render.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { HYPOTHESES } = await import("@/lib/riemann/research/hypotheses");
const { OFFLINE_RECORDS, offlineRecord, offlineFollowUps, offlineDispositionLabel } = await import("@/lib/riemann/research/h-crypto-2");
const { experimentLanes, laneHarness } = await import("@/lib/riemann/experiment-lanes");
const { THEOREMS, isPaperProof } = await import("@/lib/riemann/sources/theorems");
const { SOURCE_RECORDS } = await import("@/lib/riemann/sources/registry");

test("H-PQ-1 and H-MIKE-1 are frozen crypto hypotheses with no harness; H-PQ-1 is recorded offline and H-MIKE-1 is incomplete", () => {
  const lanes = Object.fromEntries(experimentLanes(true, null).map((l) => [l.hypothesisId, l]));
  for (const id of ["H-PQ-1", "H-MIKE-1"]) {
    const h = HYPOTHESES.find((x) => x.hypothesisId === id);
    assert.ok(h, id);
    assert.equal(h.lane, "crypto", id);
    assert.equal(h.phase, "P10-follow-on", id);
    assert.equal(h.version, 1, id);
    assert.notEqual(h.derivation, "proof_derived", id);
    assert.equal(laneHarness(id), null, `${id} has no Lab harness`);
    assert.equal(lanes[id].available, false, id);
    assert.match(lanes[id].reason, /Not a Lab run on this installation/, id);
    assert.ok(h.notAClaimOf.some((c) => /no hardness claim/i.test(c)), `${id}: no hardness claim`);
    assert.ok(h.notAClaimOf.some((c) => /no post-quantum security claim/i.test(c)), `${id}: no post-quantum security claim`);
  }
  const pq = offlineRecord("H-PQ-1");
  assert.equal(pq.disposition, "recorded");
  assert.equal(pq.run, "qual-80bff034");
  assert.ok(lanes["H-PQ-1"].reason.includes("recorded in qualification run qual-80bff034 (offline)"));
  assert.ok(HYPOTHESES.find((x) => x.hypothesisId === "H-PQ-1").notAClaimOf.some((c) => /^Not new cryptography/.test(c)));

  const mike = offlineRecord("H-MIKE-1");
  assert.equal(mike.disposition, "incomplete");
  assert.equal(mike.run, null, "no run is named for a question with no verdict");
  assert.equal(offlineDispositionLabel(mike), "incomplete · no verdict");
  assert.match(lanes["H-MIKE-1"].reason, /^Incomplete: discontinued by the owner, no verdict/);
  assert.doesNotMatch(lanes["H-MIKE-1"].reason, /recorded in qualification run|nothing was run/);
  assert.equal(mike.document, "docs/riemann/research/H-MIKE-1-closure-2026-12-03.md", "the closure record is its only source");
});

test("EF-A is a preregistered, recorded conditional-algorithm validation in the arithmetic lane, scoped to what the Dirichlet-GRH proof covers", () => {
  const h = HYPOTHESES.find((x) => x.hypothesisId === "EF-A");
  assert.ok(h);
  assert.deepEqual([h.version, h.phase, h.lane, h.derivation], [1, "P08", "arithmetic", "conditional_algorithm_validation"]);
  assert.equal(laneHarness("EF-A"), null, "no Lab harness: recorded offline");
  const lane = experimentLanes(true, null).find((l) => l.hypothesisId === "EF-A");
  assert.equal(lane.available, false);
  assert.ok(lane.reason.includes("recorded in qualification run ef-a-quadclassunit-20261203 (offline)"), lane.reason);
  const r = offlineRecord("EF-A");
  assert.equal(r.disposition, "recorded");
  assert.equal(r.document, "docs/riemann/research/EF-A/RESULTS.md");
  assert.ok(h.notAClaimOf.some((c) => /^Original mathematics/.test(c)), "an established technique");
  assert.ok(h.notAClaimOf.some((c) => /Hecke L-functions/.test(c)), "the full class number is not proved under the lab's proof");
  const names = new Set(THEOREMS.map((t) => t.name));
  for (const t of h.usesTheorems) assert.ok(names.has(t), t);
});

test("Theorem L is credited to PR #17 of post-quantum-signatures, Theorems G and N are this project's, and none is a checked or Lean statement", () => {
  const byName = Object.fromEntries(THEOREMS.map((t) => [t.name, t]));
  const L = byName.theorem_L_incomparable_encoding_floor;
  const G = byName.theorem_G_grinding_floor;
  const N = byName.theorem_N_nonantichain_floor;
  for (const t of [L, G, N]) {
    assert.ok(t, "registered");
    assert.equal(t.scope, "hash-chain-encodings");
    assert.equal(isPaperProof(t), true);
    assert.equal(t.externalVerification, "none");
    assert.equal(t.localVerification, "not_run");
    assert.deepEqual(t.permittedAxiomsReported, []);
    assert.ok(t.paperClassification, `${t.name} carries its own attribution label`);
    assert.ok(t.notThis.some((n) => /Not formalized in Lean/.test(n)), t.name);
  }
  assert.equal(isPaperProof(byName.theorem_T_principal_key_difference), true);
  assert.equal(isPaperProof(byName.riemannHypothesis), false);

  const pr17 = SOURCE_RECORDS.find((s) => s.sourceId === L.statementLocation[0].sourceId);
  assert.equal(pr17.kind, "external_research_note", "Theorem L's first statement is the external note");
  assert.equal(pr17.revision, "150bce9924226df29612b62132b4b4c16996a902", "pinned by PR #17's merge commit");
  assert.match(pr17.url, /^https:\/\/github\.com\/MuncleUscles\/post-quantum-signatures\//);
  assert.match(L.paperClassification.label, /^Credited to PR #17/);
  assert.ok(L.notThis.some((n) => /^Not ours/.test(n)), "Theorem L says it is not this project's");
  assert.doesNotMatch(G.paperClassification.label, /^Credited/);
  assert.doesNotMatch(N.paperClassification.label, /^Credited/);
  assert.match(N.paperClassification.label, /Not independently reviewed/, "Theorem N postdates the independent review");
  assert.ok(!N.statementLocation.some((l) => l.sourceId === "theorem-l-review@f328e01e"), "and is not read from it");
});

test("every theorem's statement location is a registered source", () => {
  const ids = new Set(SOURCE_RECORDS.map((s) => s.sourceId));
  for (const t of THEOREMS) for (const l of t.statementLocation) assert.ok(ids.has(l.sourceId), `${t.name}: ${l.sourceId}`);
});
