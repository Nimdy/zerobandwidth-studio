// Riemann lineage (GET /api/riemann/lineage): a real frozen-protocol run through the worker, then its lineage — the
// recorded run → report → artifact and run → receipt links, the experiment that ran it, and the declared registry chain
// hypothesis → card → theorem → source — with every edge's basis taken from the closed EDGE_BASIS table, no edge of a
// proof-dependency kind, and no sideways expansion into the experiment's other runs. Isolated database and storage
// (tests/setup.mjs). No GPU.
import { test, before, mock, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/riemann/store-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const experiments = await import("@/lib/riemann/experiment-server");
const research = await import("@/lib/riemann/research-lanes-server");
const lineageServer = await import("@/lib/riemann/lineage-server");
const lineageRoute = await import("@/app/api/riemann/lineage/route");
const { CARDS } = await import("@/lib/riemann/research/cards");
const { THEOREMS } = await import("@/lib/riemann/sources/theorems");

const BASE = "http://127.0.0.1:3000";
const V = "riemann-api/v1";
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });
const { EDGE_KINDS, EDGE_BASIS, LINEAGE_MAX_NODES } = lineageServer;
/** Registry-level node kinds: an edge between two of them can only be declared or conceptual, never recorded. */
const REGISTRY_KINDS = new Set(["hypothesis", "card", "theorem", "source"]);
/** Words a proof-dependency edge kind would use. */
const PROOF_WORDS = /proo|prove|impl|lemma|depend|entail|deriv(es|ation)|axiom|follows/i;

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

async function lineageOf(subject) {
  const query = subject === undefined ? "" : `?subject=${encodeURIComponent(subject)}`;
  const response = await lineageRoute.GET(new Request(`${BASE}/api/riemann/lineage${query}`));
  const body = await response.json();
  assert.equal(body.apiVersion, V);
  assert.equal(typeof body.requestId, "string");
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, body };
}

async function arithRun(experimentRevisionId) {
  const { run } = await experiments.admitExperimentRun(experimentRevisionId, `lineage-${randomUUID()}`, HOST);
  const ctx = { workerName: "riemann-lineage-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-lineage-test"), leaseMs: 60_000, heartbeatMs: 1_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId);
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50 });
  const done = store.getRun(run.runId);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  return done;
}

/** The guard every graph must pass: basis by table, closed kinds, matching endpoint kinds, no proof relation. */
function assertEdgesLabelled(graph) {
  const kinds = new Map(graph.nodes.map((n) => [n.id, n.kind]));
  assert.equal(new Set(graph.nodes.map((n) => n.id)).size, graph.nodes.length, "node ids are unique");
  assert.ok(graph.nodes.length <= LINEAGE_MAX_NODES);
  for (const n of graph.nodes) {
    for (const field of ["id", "kind", "label", "status", "ref"]) assert.equal(typeof n[field], "string", `${n.id}.${field}`);
  }
  for (const e of graph.edges) {
    assert.ok(EDGE_KINDS.includes(e.kind), `closed edge kind: ${e.kind}`);
    assert.equal(e.basis, EDGE_BASIS[e.kind].basis, `${e.kind} carries its table basis`);
    assert.ok(["recorded", "declared", "conceptual"].includes(e.basis));
    assert.equal(kinds.get(e.from), EDGE_BASIS[e.kind].from, `${e.kind} starts at a ${EDGE_BASIS[e.kind].from}`);
    assert.equal(kinds.get(e.to), EDGE_BASIS[e.kind].to, `${e.kind} ends at a ${EDGE_BASIS[e.kind].to}`);
    assert.doesNotMatch(e.kind, PROOF_WORDS, `no proof-dependency edge kind (${e.kind})`);
    assert.ok(!(kinds.get(e.from) === "theorem" && kinds.get(e.to) === "theorem"), "no edge between two theorem records");
    if (REGISTRY_KINDS.has(kinds.get(e.from)) && REGISTRY_KINDS.has(kinds.get(e.to))) {
      assert.notEqual(e.basis, "recorded", `a registry link is never labelled recorded (${e.from} -> ${e.to})`);
    }
  }
}

const has = (graph, from, to, kind, basis) => graph.edges.some((e) => e.from === from && e.to === to && e.kind === kind && e.basis === basis);

test("the edge table itself: closed kinds, a basis for every kind, no proof-dependency kind, registry links never recorded", () => {
  assert.deepEqual(Object.keys(EDGE_BASIS).sort(), [...EDGE_KINDS].sort());
  for (const kind of EDGE_KINDS) {
    assert.doesNotMatch(kind, PROOF_WORDS);
    const row = EDGE_BASIS[kind];
    if (REGISTRY_KINDS.has(row.from) && REGISTRY_KINDS.has(row.to)) assert.notEqual(row.basis, "recorded", kind);
    else assert.equal(row.basis, "recorded", `${kind}: a link that touches a record is a recorded link`);
  }
});

test("a frozen-protocol run's lineage: recorded experiment → run → report → artifact and run → receipt, declared hypothesis → card → theorem → source, and nothing sideways", async () => {
  const experiment = research.createProtocolExperiment(
    { apiVersion: V, hypothesisId: "H-ARITH-1", purpose: "development", seed: "lineage-1", budget: { profileId: "baseline-cpu/v1" } },
    null, { testBudget: { checkpoints: [50, 74, 100, 1000] } },
  ).experimentRevision;
  const run = await arithRun(experiment.experimentRevisionId);
  const sibling = await arithRun(experiment.experimentRevisionId);
  const report = store.getResearchReport(run.id);
  assert.ok(report && run.receiptId);

  const { status, body } = await lineageOf(run.id);
  assert.equal(status, 200, JSON.stringify(body).slice(0, 300));
  assert.deepEqual(body.subject, { id: `run:${run.id}`, kind: "run" });
  assert.equal(body.truncated, false);
  assertEdgesLabelled(body);
  const R = `run:${run.id}`;
  const E = `experiment:${experiment.experimentRevisionId}`;
  // Recorded links.
  assert.ok(has(body, E, R, "ran", "recorded"));
  assert.ok(has(body, R, `report:${run.id}`, "reported", "recorded"));
  assert.ok(has(body, `report:${run.id}`, `artifact:${report.artifactId}`, "published-as", "recorded"));
  assert.ok(has(body, R, `receipt:${run.receiptId}`, "receipt", "recorded"));
  assert.ok(has(body, E, "hypothesis:H-ARITH-1", "tests", "recorded"));
  // Declared registry links, exactly as the registries write them.
  assert.ok(has(body, "hypothesis:H-ARITH-1", "card:CARD-SCHOENFELD-INTERVAL", "has-card", "declared"));
  const card = CARDS.find((c) => c.cardId === "CARD-SCHOENFELD-INTERVAL");
  for (const s of card.sourceStatements) assert.ok(has(body, "card:CARD-SCHOENFELD-INTERVAL", `theorem:${s.theoremName}`, "cites-theorem", "declared"), s.theoremName);
  for (const loc of THEOREMS.find((t) => t.name === "schoenfeld_strict_bound").statementLocation) {
    assert.ok(has(body, "theorem:schoenfeld_strict_bound", `source:${loc.sourceId}`, "statement-read-from", "declared"), loc.sourceId);
  }
  // The run's own node and refs.
  const node = body.nodes.find((n) => n.id === R);
  assert.equal(node.status, "completed");
  assert.equal(node.ref, `/api/riemann/runs/${run.id}`);
  assert.equal(body.nodes.find((n) => n.id === `report:${run.id}`).ref, `/api/riemann/runs/${run.id}/report`);
  // Lineage is not neighbourhood: the experiment's other run is not part of this run's lineage.
  assert.equal(body.nodes.some((n) => n.id === `run:${sibling.id}`), false);

  // The experiment revision as subject reaches both of its runs, downstream.
  const ex = (await lineageOf(experiment.experimentRevisionId)).body;
  assertEdgesLabelled(ex);
  assert.deepEqual(ex.subject, { id: E, kind: "experiment" });
  assert.ok(has(ex, E, R, "ran", "recorded") && has(ex, E, `run:${sibling.id}`, "ran", "recorded"));
  assert.ok(has(ex, `run:${sibling.id}`, `report:${sibling.id}`, "reported", "recorded"));

  // A theorem as subject: its sources upstream, the cards, hypothesis, experiment and runs downstream.
  const th = (await lineageOf("schoenfeld_strict_bound")).body;
  assertEdgesLabelled(th);
  assert.ok(has(th, "card:CARD-SCHOENFELD-INTERVAL", "theorem:schoenfeld_strict_bound", "cites-theorem", "declared"));
  assert.ok(has(th, E, R, "ran", "recorded"));
  assert.ok(th.nodes.some((n) => n.kind === "source"));
});

test("a hypothesis whose frozen derivation is an RH-inspired heuristic links the RH record conceptually, and only conceptually", async () => {
  const { status, body } = await lineageOf("H-SPEC-1");
  assert.equal(status, 200);
  assertEdgesLabelled(body);
  assert.ok(has(body, "hypothesis:H-SPEC-1", "theorem:riemannHypothesis", "inspired-by", "conceptual"));
  assert.equal(body.edges.filter((e) => e.to === "theorem:riemannHypothesis").every((e) => e.basis === "conceptual"), true);
  const rh = (await lineageOf("riemannHypothesis")).body;
  assertEdgesLabelled(rh);
  assert.ok(has(rh, "hypothesis:H-SPEC-1", "theorem:riemannHypothesis", "inspired-by", "conceptual"));
  assert.ok(has(rh, "card:CARD-SCHOENFELD-INTERVAL", "theorem:riemannHypothesis", "cites-theorem", "declared"));
  assert.equal(rh.edges.some((e) => e.from.startsWith("theorem:") && e.to.startsWith("theorem:")), false, "no theorem-to-theorem edge exists");
});

test("H-ZK-4 → Theorem T is a declared registry link both ways, Theorem T reads from its pinned results document, and nothing calls it a proof dependency", async () => {
  const { status, body } = await lineageOf("H-ZK-4");
  assert.equal(status, 200);
  assertEdgesLabelled(body);
  assert.ok(has(body, "hypothesis:H-ZK-4", "theorem:theorem_T_principal_key_difference", "uses-theorem", "declared"));
  assert.ok(has(body, "theorem:theorem_T_principal_key_difference", "source:h-crypto-2-h-zk-4-results@87081eb2", "statement-read-from", "declared"));
  assert.equal(body.edges.some((e) => e.to === "theorem:riemannHypothesis"), false, "H-ZK-4 is not RH-inspired");
  const t = (await lineageOf("theorem_T_principal_key_difference")).body;
  assertEdgesLabelled(t);
  assert.ok(has(t, "hypothesis:H-ZK-4", "theorem:theorem_T_principal_key_difference", "uses-theorem", "declared"), "found from the theorem too");
  assert.equal(t.nodes.find((n) => n.id === "source:h-crypto-2-h-zk-4-results@87081eb2").status, "pinned");
  assert.match(t.nodes.find((n) => n.id === "theorem:theorem_T_principal_key_difference").status, /external none; local not_run/);
  assert.ok(has(t, "theorem:theorem_T_principal_key_difference", "source:h-crypto-2-theorem-t-note@99a9db92", "statement-read-from", "declared"), "the reviewed note is a source too");
  assert.ok(has(t, "hypothesis:H-ZK-5", "theorem:theorem_T_principal_key_difference", "uses-theorem", "declared"));
  for (const id of ["H-ZK-1", "H-ZK-2", "H-ZK-3P"]) {
    const r = await lineageOf(id);
    assert.equal(r.status, 200, id);
    assert.equal(r.body.edges.some((e) => e.kind === "uses-theorem"), false, `${id} uses no theorem record`);
  }
});

test("a malformed subject is 422, an unknown one 404", async () => {
  for (const bad of [undefined, "", "a b", "x".repeat(129), "../etc"]) {
    const r = await lineageOf(bad);
    assert.equal(r.status, 422, JSON.stringify(bad));
    assert.equal(r.body.error.code, "SPEC_INVALID");
  }
  for (const unknown of [randomUUID(), "H-NONE-1", "no_such_theorem"]) {
    const r = await lineageOf(unknown);
    assert.equal(r.status, 404, unknown);
    assert.equal(r.body.error.code, "NOT_FOUND");
  }
});
