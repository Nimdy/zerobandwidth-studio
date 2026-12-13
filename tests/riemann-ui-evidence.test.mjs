/**
 * RIEMANN LAB · EVIDENCE, THE MATHEMATICAL GLASS BOX (2026-12-01 redesign).
 *
 * Held here: the ring is the union of the lineages GET /api/riemann/lineage gives (malformed nodes and dangling edges
 * dropped, duplicates merged); every node sits on its region's arc in lineage order; an edge's line style follows its
 * BASIS and nothing else (recorded solid, declared dashed, conceptual dotted); a node's lineage runs upstream and
 * downstream only, so a run never pulls in its experiment's other runs; the path strip prefers a completed run; a
 * run's lifecycle is drawn only between recorded events; and the view says, in words, that no proof dependency
 * between theorems has been acquired. Rendered with mocked routes: selecting a node writes the address, fills the
 * inspector and reads that run's events and report (GETs only); an absent route is said to be missing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const lineage = await import("@/lib/riemann/ui/lineage");
const { HYPOTHESES } = await import("@/lib/riemann/research/hypotheses");
const { THEOREMS } = await import("@/lib/riemann/sources/theorems");

const CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-evidence", "@/components/rnd/riemann/riemann-lineage", "@/components/rnd/riemann/use-riemann-lineage",
  "@/components/rnd/riemann/use-riemann-results",
];

const EXP = "41e1e086-66e5-4a8c-9219-1b82ef637731";
const DONE = "56435276-0ef0-4b70-a900-7dfff4fb2e76";
const REFUSED = "cf22efba-2d4e-4abe-8670-8e6943db1dde";
const REPORT_ARTIFACT = "c0b6e431-0254-4771-a43e-3ec8ecc2a39b";
const OTHER_EXP = "77777777-66e5-4a8c-9219-1b82ef637731";
const OTHER_RUN = "88888888-0ef0-4b70-a900-7dfff4fb2e76";

const node = (id, kind, label, status = "", ref = "") => ({ id, kind, label, status, ref });
/** H-ARITH-1's lineage as the route builds it: sources → theorems → card → hypothesis → experiment → two runs → report. */
const arithGraph = {
  subject: { id: "hypothesis:H-ARITH-1", kind: "hypothesis" },
  nodes: [
    node("source:schoenfeld-rh-lean@0e52d7b1", "source", "schoenfeld-rh-lean (Sutherland)", "pinned"),
    node("source:schoenfeld-bound-end-to-end@mit-20261126", "source", "Sutherland: end-to-end project", "located"),
    node("theorem:schoenfeld_strict_bound", "theorem", "schoenfeld_strict_bound", "external reported; local not_run; statement unreviewed"),
    node("theorem:schoenfeld_strict_bound_iff_riemannHypothesis", "theorem", "schoenfeld_strict_bound_iff_riemannHypothesis", "external reported; local resource_blocked; statement unreviewed"),
    node("theorem:riemannHypothesis", "theorem", "riemannHypothesis", "external reported; local resource_blocked; statement unreviewed"),
    node("card:CARD-SCHOENFELD-INTERVAL", "card", "Certified ψ(x) enclosure from the strict Schoenfeld bound", "conditional_validated_by_published_implication (final)"),
    node("hypothesis:H-ARITH-1", "hypothesis", "H-ARITH-1 v1", "frozen 2026-12-01; conditional_algorithm_validation"),
    node(`experiment:${EXP}`, "experiment", "H-ARITH-1 development revision 41e1e086", "frozen protocol revision"),
    node(`run:${DONE}`, "run", "H-ARITH-1 run 56435276", "completed", `/api/riemann/runs/${DONE}`),
    node(`run:${REFUSED}`, "run", "H-ARITH-1 run cf22efba", "refused", `/api/riemann/runs/${REFUSED}`),
    node(`report:${DONE}`, "report", "riemann-arith-report/v1 of run 56435276", "recorded"),
    node(`artifact:${REPORT_ARTIFACT}`, "artifact", "arith-report c0b6e431", "published"),
    { id: "lemma:bogus", kind: "lemma", label: "not a node kind", status: "", ref: "" },
  ],
  edges: [
    { from: "theorem:schoenfeld_strict_bound", to: "source:schoenfeld-bound-end-to-end@mit-20261126", kind: "statement-read-from", basis: "declared" },
    { from: "theorem:schoenfeld_strict_bound_iff_riemannHypothesis", to: "source:schoenfeld-rh-lean@0e52d7b1", kind: "statement-read-from", basis: "declared" },
    { from: "card:CARD-SCHOENFELD-INTERVAL", to: "theorem:schoenfeld_strict_bound", kind: "cites-theorem", basis: "declared" },
    { from: "card:CARD-SCHOENFELD-INTERVAL", to: "theorem:schoenfeld_strict_bound_iff_riemannHypothesis", kind: "cites-theorem", basis: "declared" },
    { from: "card:CARD-SCHOENFELD-INTERVAL", to: "theorem:riemannHypothesis", kind: "cites-theorem", basis: "declared" },
    { from: "hypothesis:H-ARITH-1", to: "card:CARD-SCHOENFELD-INTERVAL", kind: "has-card", basis: "declared" },
    { from: `experiment:${EXP}`, to: "hypothesis:H-ARITH-1", kind: "tests", basis: "recorded" },
    { from: `experiment:${EXP}`, to: `run:${DONE}`, kind: "ran", basis: "recorded" },
    { from: `experiment:${EXP}`, to: `run:${REFUSED}`, kind: "ran", basis: "recorded" },
    { from: `run:${DONE}`, to: `report:${DONE}`, kind: "reported", basis: "recorded" },
    { from: `report:${DONE}`, to: `artifact:${REPORT_ARTIFACT}`, kind: "published-as", basis: "recorded" },
    { from: "card:CARD-SCHOENFELD-INTERVAL", to: "lemma:bogus", kind: "cites-theorem", basis: "declared" },
    { from: `run:${DONE}`, to: "artifact:nowhere", kind: "produced", basis: "recorded" },
  ],
  truncated: false,
};
/** H-SPEC-1's: an RH-inspired heuristic, conceptually linked to the RH record. */
const specGraph = {
  subject: { id: "hypothesis:H-SPEC-1", kind: "hypothesis" },
  nodes: [node("hypothesis:H-SPEC-1", "hypothesis", "H-SPEC-1 v1", "frozen 2026-12-01; rh_inspired_heuristic"), node("theorem:riemannHypothesis", "theorem", "riemannHypothesis", "external reported; local resource_blocked; statement unreviewed"),
    node(`experiment:${OTHER_EXP}`, "experiment", "H-SPEC-1 qualification revision 77777777", "frozen protocol revision"), node(`run:${OTHER_RUN}`, "run", "H-SPEC-1 run 88888888", "completed")],
  edges: [{ from: "hypothesis:H-SPEC-1", to: "theorem:riemannHypothesis", kind: "inspired-by", basis: "conceptual" },
    { from: `experiment:${OTHER_EXP}`, to: "hypothesis:H-SPEC-1", kind: "tests", basis: "recorded" }, { from: `experiment:${OTHER_EXP}`, to: `run:${OTHER_RUN}`, kind: "ran", basis: "recorded" }],
  truncated: false,
};
const EVENTS_DONE = [
  { sequence: 1, kind: "admitted", stage: null, at: "2026-12-01T15:40:45.712Z", message: "Admitted to the shared worker lane." },
  { sequence: 2, kind: "state.claimed", stage: null, at: "2026-12-01T15:40:45.783Z" },
  { sequence: 3, kind: "stage", stage: "preflight", at: "2026-12-01T15:40:45.794Z" },
  { sequence: 4, kind: "state.running", stage: "benchmarking", at: "2026-12-01T15:40:45.828Z" },
  { sequence: 5, kind: "state.finalizing", stage: "verifying", at: "2026-12-01T15:40:47.564Z" },
  { sequence: 6, kind: "stage", stage: "publishing", at: "2026-12-01T15:40:47.711Z" },
  { sequence: 7, kind: "state.completed", stage: "publishing", at: "2026-12-01T15:40:48.274Z" },
];
const EVENTS_REFUSED = [
  { sequence: 1, kind: "admitted", stage: null, at: "2026-12-01T15:29:30.925Z", message: "Admitted to the shared worker lane." },
  { sequence: 2, kind: "state.claimed", stage: null, at: "2026-12-01T15:29:31.010Z" },
  { sequence: 3, kind: "stage", stage: "preflight", at: "2026-12-01T15:29:31.022Z" },
  { sequence: 4, kind: "state.refused", stage: "preflight", at: "2026-12-01T15:29:31.027Z", message: "Scratch filesystem capacity could not be verified; nothing was started." },
];
const ARITH_REPORT = { report: { descriptor: { budget: { maxOutputBytes: 268435456, maxRssBytes: 469762048, maxWallSeconds: 1740 } }, summary: { peakRssBytes: 113664000 }, wallNs: 1353878149 } };

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const routes = (method, url) => {
  if (url === "/api/riemann/capabilities") return respond(200, { enabled: true, host: { id: "dgx-spark", label: "DGX Spark" } });
  if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [] });
  if (url === "/api/riemann/lineage?subject=H-ARITH-1") return respond(200, { apiVersion: "riemann-api/v1", requestId: "r", ...arithGraph });
  if (url === "/api/riemann/lineage?subject=H-SPEC-1") return respond(200, { apiVersion: "riemann-api/v1", requestId: "r", ...specGraph });
  if (url === "/api/riemann/lineage?subject=riemannHypothesis") return respond(200, { ...specGraph, nodes: specGraph.nodes.slice(0, 2), edges: specGraph.edges.slice(0, 1) });
  if (url.startsWith("/api/riemann/lineage?")) return respond(404, { error: { code: "NOT_FOUND", message: "No theorem record or hypothesis has that name." } });
  if (url === `/api/riemann/runs/${DONE}/events?after=0&limit=200`) return respond(200, { events: EVENTS_DONE, nextSequence: 7, terminal: true });
  if (url === `/api/riemann/runs/${REFUSED}/events?after=0&limit=200`) return respond(200, { events: EVENTS_REFUSED, nextSequence: 4, terminal: true });
  if (url === `/api/riemann/runs/${DONE}/report`) return respond(200, ARITH_REPORT);
  if (url === `/api/riemann/runs/${REFUSED}/report`) return respond(404, { error: { code: "NOT_FOUND", message: "This run has no verified report (yet)." } });
  return respond(200, { items: [] });
};

async function mount(search, routeFn = routes) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url) });
    return routeFn(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const initial = links.parseRiemannLink(new URLSearchParams(search));
  const draw = () => runtime.render(RiemannLab, { initial });
  draw();
  const lab = { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
  await settle(lab);
  return lab;
}
async function settle(lab) {
  for (let i = 0; i < 4; i += 1) { lab.draw(); await lab.runtime.flushEffects(); for (let j = 0; j < 10; j += 1) await new Promise((resolve) => setImmediate(resolve)); }
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
const buttonsNamed = (tree, pattern) => renderedNodes(tree, (n) => n.type === "button" && pattern.test(renderedText(n).replace(/\s+/g, " ").trim()));

// ── View models ───────────────────────────────────────────────────────────────────────────────────────────────────

test("lineage graphs parse strictly and merge: unknown kinds and dangling edges are dropped, duplicates appear once", () => {
  const a = lineage.parseLineage(arithGraph);
  assert.equal(a.nodes.length, 12, "the 'lemma' node is not a lineage kind");
  assert.equal(a.edges.length, 11, "edges to dropped or absent nodes are dropped");
  assert.equal(lineage.parseLineage({ nodes: "x" }), null);
  const merged = lineage.mergeLineage([a, lineage.parseLineage(specGraph), a]);
  assert.equal(merged.nodes.filter((n) => n.id === "theorem:riemannHypothesis").length, 1);
  assert.equal(merged.nodes.length, 15);
  assert.equal(merged.edges.length, 14);
  assert.deepEqual(lineage.basisCounts(merged), { recorded: 7, declared: 6, conceptual: 1 });
  assert.equal(lineage.theoremToTheoremEdges(merged), 0, "no theorem → theorem edge: none has been acquired");
  assert.equal(lineage.lineageSubject(`run:${DONE}`), DONE);
  assert.equal(lineage.lineageSubject("source:x"), null, "a source is not a route subject");
});

test("edge styling follows the basis and nothing else; the ring places every node on its region's arc in lineage order", () => {
  assert.deepEqual(Object.fromEntries(lineage.BASES.map((b) => [b, lineage.EDGE_STYLE[b].dash])), { recorded: undefined, declared: "6 4", conceptual: "1.5 4" }, "recorded solid, declared dashed, conceptual dotted");
  assert.notEqual(lineage.EDGE_STYLE.recorded.stroke, lineage.EDGE_STYLE.declared.stroke);
  const graph = lineage.mergeLineage([lineage.parseLineage(arithGraph), lineage.parseLineage(specGraph)]);
  const layout = lineage.ringLayout(graph);
  assert.deepEqual(layout.regions.map((r) => r.id), ["sources", "theorems", "cards", "hypotheses", "experiments", "runs", "data"]);
  assert.deepEqual(layout.regions.map((r) => r.count), [2, 3, 1, 2, 2, 3, 2]);
  for (let i = 1; i < layout.regions.length; i++) assert.ok(layout.regions[i].a0 > layout.regions[i - 1].a1, "regions in order round the ring, separated by a gap");
  assert.ok(layout.regions.at(-1).a1 - layout.regions[0].a0 < 2 * Math.PI);
  for (const n of graph.nodes) {
    const p = layout.points.get(n.id);
    assert.ok(Math.abs(Math.hypot(p.x - lineage.RING.cx, p.y - lineage.RING.cy) - lineage.RING.radius) < 1e-9, `${n.id} on the ring`);
    const r = layout.regions.find((x) => x.id === lineage.regionOf(n.kind));
    assert.ok(p.angle > r.a0 && p.angle < r.a1, `${n.id} inside its region's arc`);
  }
  const empty = lineage.ringLayout({ nodes: [], edges: [], truncated: false });
  assert.ok(empty.regions.every((r) => r.a1 - r.a0 > 0.1), "an empty region keeps a visible arc");
  assert.match(lineage.edgePath({ x: 0, y: 0 }, { x: 100, y: 0 }), /^M0\.0 0\.0 Q/);
});

test("a dense ring (a well-used installation) still gives every node a pointer target no neighbour covers", () => {
  // Deploy 253 live: 15 hypotheses among ~150 nodes left 9 hypothesis nodes unclickable behind fixed 12-unit targets.
  const kinds = [["source", 13], ["theorem", 7], ["card", 5], ["hypothesis", 15], ["experiment", 30], ["run", 60], ["report", 40]];
  const nodes = kinds.flatMap(([kind, n]) => Array.from({ length: n }, (_, i) => ({ id: `${kind}:${i}`, kind, label: `${kind} ${i}`, status: "completed" })));
  const layout = lineage.ringLayout({ nodes, edges: [], truncated: false });
  assert.ok(layout.hitRadius > 0 && layout.hitRadius <= 12);
  const pts = nodes.map((n) => layout.points.get(n.id));
  let closest = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) closest = Math.min(closest, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
  assert.ok(2 * layout.hitRadius < closest, `targets of radius ${layout.hitRadius} overlap at spacing ${closest.toFixed(2)}`);
  // A sparse ring keeps the full 12-unit target.
  const sparse = lineage.ringLayout({ nodes: nodes.slice(0, 6), edges: [], truncated: false });
  assert.equal(sparse.hitRadius, 12);
});

test("a node's lineage runs upstream and downstream only; the strip prefers a completed run; status chips are separate and toned", () => {
  const graph = lineage.mergeLineage([lineage.parseLineage(arithGraph), lineage.parseLineage(specGraph)]);
  const run = lineage.lineagePath(graph, `run:${DONE}`).nodes;
  assert.ok(run.has(`experiment:${EXP}`) && run.has("hypothesis:H-ARITH-1") && run.has("card:CARD-SCHOENFELD-INTERVAL") && run.has(`report:${DONE}`) && run.has(`artifact:${REPORT_ARTIFACT}`));
  assert.ok(!run.has(`run:${REFUSED}`), "a run's lineage never pulls in its experiment's other runs");
  assert.ok(!run.has("hypothesis:H-SPEC-1"), "nor another hypothesis that shares a theorem");
  const card = lineage.lineagePath(graph, "card:CARD-SCHOENFELD-INTERVAL").nodes;
  assert.ok(card.has(`run:${DONE}`) && card.has(`run:${REFUSED}`) && card.has("source:schoenfeld-rh-lean@0e52d7b1"));
  const strip = lineage.pathStrip(graph, card, "card:CARD-SCHOENFELD-INTERVAL");
  assert.deepEqual(strip.map((s) => s.kind), ["theorem", "card", "hypothesis", "experiment", "run", "report"]);
  assert.equal(strip[4].node.id, `run:${DONE}`, "the completed run, not the refused one");
  assert.deepEqual(strip.map((s) => s.basisToNext), ["declared", "declared", "recorded", "recorded", "recorded", null]);
  assert.deepEqual(lineage.statusChips("external reported; local resource_blocked; statement unreviewed"),
    [{ text: "external reported", tone: "good" }, { text: "local resource blocked", tone: "bad" }, { text: "statement unreviewed", tone: "neutral" }]);
  assert.equal(lineage.statusChips("local not_run")[0].tone, "neutral");
  assert.equal(lineage.statusChips("refused")[0].tone, "bad");
  const rel = lineage.relationsOf(graph, "hypothesis:H-ARITH-1");
  assert.deepEqual(rel.map((r) => [r.direction, r.edge.kind, r.edge.basis]).sort(), [["in", "tests", "recorded"], ["out", "has-card", "declared"]]);
});

test("a run's lifecycle is drawn only between recorded events; a refusal ends it with its own words; admission reads the report's budget", () => {
  const done = lineage.lifecycle(EVENTS_DONE);
  assert.deepEqual(done.segments.map((s) => [s.key, s.label, s.from, s.to]), [
    ["queued", "queued", 0, 71], ["preflight", "preflight", 71, 116], ["work", "benchmarking", 116, 1852], ["verify", "verify", 1852, 1999], ["publish", "publish", 1999, 2562],
  ]);
  assert.deepEqual(done.end, { kind: "completed", at: 2562, message: null });
  const refused = lineage.lifecycle(EVENTS_REFUSED);
  assert.deepEqual(refused.segments.map((s) => s.key), ["queued", "preflight"], "no work, verify or publish: none was recorded");
  assert.deepEqual(refused.end, { kind: "refused", at: 102, message: "Scratch filesystem capacity could not be verified; nothing was started." });
  assert.deepEqual(lineage.lifecycle([]), { startedAt: null, durationMs: 0, segments: [], end: null });
  assert.equal(lineage.mayHaveVerifiedReport(EVENTS_DONE), true);
  assert.equal(lineage.mayHaveVerifiedReport(EVENTS_REFUSED), false);
  assert.equal(lineage.mayHaveVerifiedReport(EVENTS_DONE.slice(0, 3)), true, "a run still in progress may yet publish one");
  for (const kind of ["state.failed", "state.cancelled"]) assert.equal(lineage.mayHaveVerifiedReport([...EVENTS_DONE.slice(0, 3), { sequence: 9, kind, stage: null, at: null, message: null }]), false, kind);
  assert.deepEqual(lineage.resourceAdmission(ARITH_REPORT), { peakRssBytes: 113664000, maxRssBytes: 469762048, wallNs: 1353878149, maxWallSeconds: 1740, maxOutputBytes: 268435456 });
  assert.equal(lineage.resourceAdmission({ report: { summary: {} } }), null, "a report stating nothing gives no bars");
});

// ── Rendered ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("the lineage ring reads every subject's lineage (GETs only), states the basis legend and the absent proof dependencies, and opens on the algorithm card", async () => {
  const lab = await mount("view=evidence");
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.ok(lab.requests.every((r) => r.method === "GET"), "Evidence only reads");
    const subjects = lab.requests.filter((r) => r.url.startsWith("/api/riemann/lineage?")).map((r) => decodeURIComponent(r.url.split("subject=")[1])).sort();
    assert.deepEqual(subjects, [...HYPOTHESES.map((h) => h.hypothesisId), ...THEOREMS.map((t) => t.name)].sort(), "every hypothesis and theorem record, once each");
    assert.match(text, /recorded · in the run ledger \( ?7 ?\)/);
    assert.match(text, /declared · in a source catalog or card \( ?6 ?\)/);
    assert.match(text, /conceptual · inspiration, not dependency \( ?1 ?\)/);
    assert.match(text, /◇ proof dependencies between theorems: none acquired — none drawn/);
    assert.equal(renderedNodes(tree, (n) => n.props?.["data-riemann-node"] !== undefined).length, 15, "one mark per merged node");
    const edges = renderedNodes(tree, (n) => n.props?.["data-riemann-edge"] !== undefined);
    assert.equal(edges.length, 14);
    for (const e of edges) assert.equal(e.props.strokeDasharray, lineage.EDGE_STYLE[e.props["data-riemann-edge"]].dash, "each edge drawn in its basis's style");
    assert.equal(renderedNodes(tree, (n) => n.props?.["data-riemann-node-state"] === "selected").map((n) => n.props["data-riemann-node"])[0], "card:CARD-SCHOENFELD-INTERVAL", "the default selection is the algorithm card");
    assert.match(text, /Runs 3 items · 1 refused/);
    // Inspector.
    assert.match(text, /Selected node \S algorithm card \S decision final/);
    assert.match(text, /Certified ψ\(x\) enclosure from the strict Schoenfeld bound/);
    assert.match(text, /Theorems it relies on · declared/);
    assert.match(text, /schoenfeld_strict_bound_iff_riemannHypothesis The equivalence the composition uses/);
    assert.match(text, /No proof dependencies have been acquired\. .* A finite check cannot confirm or refute RH\./);
    // Path strip and execution lanes, from the recorded events.
    assert.match(text, /Theorem .* Algorithm card .* Hypothesis H-ARITH-1 v1 .* Experiment .* Run H-ARITH-1 run 56435276 completed .* Report/);
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/runs/${DONE}/events?after=0&limit=200`) && lab.requests.some((r) => r.url === `/api/riemann/runs/${REFUSED}/events?after=0&limit=200`));
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/runs/${DONE}/report`), "the completed run's report is read for its admission");
    assert.ok(!lab.requests.some((r) => r.url === `/api/riemann/runs/${REFUSED}/report`), "a refused run never published a report, so it is not asked for one (a certain 404)");
    const lanes = renderedNodes(tree, (n) => n.props?.role === "img" && /queued/.test(n.props["aria-label"] ?? ""));
    assert.ok(lanes.some((l) => /benchmarking 1\.74 s/.test(l.props["aria-label"])), "the work stage named by its recorded stage");
    assert.match(text, /✕ refused after 102 ms — Scratch filesystem capacity could not be verified; nothing was started\./);
    assert.match(text, /peak RSS 108\.\d\d MiB of 448\.00 MiB job budget/);
    assert.match(text, /1\.35 s of 1,740 s budget/);
    assert.doesNotMatch(text, /(^|[^\d,.])0 bytes/);
    // The source list: every registered source, those on the path marked current.
    assert.match(text, /schoenfeld-rh-lean \(Sutherland\)|Schoenfeld/);
    assert.match(text, /Nothing was acquired as bytes/);
  } finally { lab.restore(); }
});

test("selecting writes the address and re-reads the inspector; Path only, region drill-down, search and Open result work", async () => {
  const lab = await mount("view=evidence");
  try {
    const nav = () => lab.runtime.navigation.at(-1);
    const runMark = renderedNodes(lab.draw(), (n) => n.props?.["data-riemann-node"] === `run:${DONE}`)[0];
    runMark.props.onClick();
    await settle(lab);
    assert.deepEqual([nav().method, nav().args[0]], ["replace", `/rnd/riemann?view=evidence&node=${encodeURIComponent(`run:${DONE}`)}`]);
    let tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /Selected node \S run/);
    assert.match(text, /H-ARITH-1 run 56435276/);
    assert.ok(!renderedNodes(tree, (n) => n.props?.["data-riemann-node-state"] === "path").some((n) => n.props["data-riemann-node"] === `run:${REFUSED}`), "the sibling run is not on its lineage");
    await clickRendered(buttonsNamed(tree, /^Open result in Compare$/)[0]);
    assert.deepEqual([nav().method, nav().args[0]], ["push", `/rnd/riemann?view=compare&run=${DONE}`], "a run's result opens in Compare");
  } finally { lab.restore(); }

  const again = await mount(`view=evidence&node=${encodeURIComponent("hypothesis:H-ARITH-1")}`);
  try {
    let tree = again.draw();
    assert.equal(renderedNodes(tree, (n) => n.props?.["data-riemann-node-state"] === "selected")[0].props["data-riemann-node"], "hypothesis:H-ARITH-1", "a deep link selects its node");
    const open = buttonsNamed(tree, /^Open result in Compare$/)[0];
    assert.equal(open.props.disabled, true, "a hypothesis has no result to open");
    assert.match(textOf(tree), /Unavailable: Select a run or a report to open its result\./);
    await clickRendered(buttonsNamed(tree, /^Path only$/)[0]);
    tree = again.draw();
    assert.equal(buttonsNamed(tree, /^Show everything$/)[0].props["aria-pressed"], true);
    assert.equal(renderedNodes(tree, (n) => n.props?.["data-riemann-node"] === "hypothesis:H-SPEC-1").length, 0, "Path only hides what is not on the path");
    const runsLabel = renderedNodes(tree, (n) => n.type === "button" && n.props["data-riemann-ring-label"] === "runs")[0];
    await clickRendered(runsLabel);
    tree = again.draw();
    const drill = renderedNodes(tree, (n) => n.type === "section" && n.props["aria-label"] === "Runs in the lineage")[0];
    assert.deepEqual(renderedNodes(drill, (n) => n.type === "button").map((b) => renderedText(b).trim()).sort(), ["H-ARITH-1 run 56435276", "H-ARITH-1 run cf22efba", "H-SPEC-1 run 88888888"]);
    const search = renderedNodes(tree, (n) => n.type === "input" && n.props.type === "search")[0];
    search.props.onChange({ currentTarget: { value: "schoenfeld" } });
    tree = again.draw();
    const sources = renderedNodes(tree, (n) => n.type === "aside" && n.props["aria-label"] === "Sources")[0];
    const rows = renderedNodes(sources, (n) => n.type === "button" && /external:/.test(renderedText(n)));
    assert.ok(rows.length >= 1 && rows.every((r) => /schoenfeld/i.test(renderedText(r))), "the search narrows the list");
    assert.ok(renderedNodes(sources, (n) => n.type === "button" && /^schoenfeld_strict_bound/.test(renderedText(n).trim())).length >= 1, "and finds theorems by name");
    assert.ok(again.requests.every((r) => r.method === "GET"));
  } finally { again.restore(); }
});

test("the theorem catalog keeps every declaration's full text; a missing lineage route is said to be missing", async () => {
  const catalog = await mount("view=evidence&evidence=proofs");
  try {
    const text = textOf(catalog.draw());
    assert.match(text, /External validation is not local verification/);
    assert.match(text, /theorem riemannHypothesis : RiemannHypothesis/);
    // The ladder is drawn from this installation's own runs (lean-results.ts): the source rebuild is not offered.
    assert.match(text, /Kernel replay of the published export/);
    assert.match(text, /Not offered: the source-rebuild judge needs bubblewrap/);
    assert.doesNotMatch(text, /RH verified here(?!”)/);
  } finally { catalog.restore(); }
  const missing = await mount("view=evidence", (method, url) => url.startsWith("/api/riemann/lineage") ? respond(404, undefined) : routes(method, url));
  try {
    const text = textOf(missing.draw());
    assert.match(text, /The lineage could not be read/);
    assert.match(text, /The lineage route is not installed on this server \(HTTP 404\)\./);
    assert.equal(renderedNodes(missing.draw(), (n) => n.props?.["data-riemann-node"] !== undefined).length, 0, "no invented ring");
  } finally { missing.restore(); }
});
