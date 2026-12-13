/**
 * RIEMANN LAB · DEFECTS FROM THE DEPLOY-252 OPERATOR WALKTHROUGH (2026-12-02), mounted.
 *
 * Held here, each against the real RiemannLab with every route intercepted:
 *  - Evidence on a FRESH installation (no lean-export-check run of its own) marks nothing "Done here" or "checked
 *    here"; the program's development record is drawn separately and labelled as the project's own record on the DGX
 *    Spark, not run on this installation. With one verified local report the ladder follows THAT report only.
 *  - Evidence → Run a check states its cost before admission, sends exactly {apiVersion, kind, target, checker} to
 *    POST /api/riemann/computations under an Idempotency-Key, and watches the run with Request cancellation reachable.
 *  - Exports → Result of a completed pack names the OUTPUT as its container (.zre, or .zrap under adaptive-pcm/v1)
 *    and keeps the source's SHA-256 and size as the source's; the download names the right extension.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const leanResults = await import("@/lib/riemann/research/proof/lean-results");
const CLIENT_MODULES = readdirSync(path.join(process.cwd(), "components/rnd/riemann"))
  .filter((name) => /\.tsx?$/.test(name)).map((name) => `@/components/rnd/riemann/${name.replace(/\.tsx?$/, "")}`);

const uuid = (n) => `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`;
const RUN = uuid(61);
const LOCAL = uuid(62);

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = (extra = {}) => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }, { operation: "benchmark", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed on this host" }, fixtures: { available: false, reason: "x" }, experiments: { lanes: [] },
  ...extra,
});

async function mount(search, routes) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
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
async function press(lab, label) {
  const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
  assert.ok(button, `an enabled "${label}"`);
  await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await settle(lab);
}

/** The route body of GET /api/riemann/runs/[id]/report for a verified Lean report (as the provider writes it). */
const leanReport = ({ targetId, axiomPolicy, verdicts, enforcedBy = axiomPolicy === "permitted" ? "nanoda" : null, outcome = "completed" }) => ({
  apiVersion: "riemann-api/v1", requestId: "r", artifactId: uuid(70), trialCount: verdicts.length, reportSha256: "6".repeat(64),
  report: {
    schema: "riemann-lean-report/v1", outcome, wallMs: 1300749, finishedAt: "2026-12-02T01:05:20.629Z",
    descriptor: { target: { targetId, axiomPolicy } }, axiomPolicy: { enforcedBy, permitted: axiomPolicy === "all" ? "all" : ["propext", "Classical.choice", "Quot.sound"] },
    checks: { count: verdicts.length, ndjsonSha256: "7".repeat(64), verdicts },
  },
});

const freshRoutes = (method, url) => {
  if (url === "/api/riemann/capabilities") return respond(200, capabilities());
  if (url.startsWith("/api/riemann/lineage")) return respond(404, { error: { code: "NOT_FOUND", message: "none" } });
  return respond(200, { items: [], nextCursor: null });
};

test("FRESH INSTALL: Evidence marks nothing done here, and the development record is drawn separately, labelled as the DGX Spark's", async () => {
  const lab = await mount("view=evidence&evidence=proofs", freshRoutes);
  try {
    const tree = lab.draw();
    const ladder = textOf(renderedNodes(tree, (n) => n.props?.["data-workbench-panel"] === "riemann-ladder")[0]);
    assert.ok(ladder.length > 0, "the ladder panel is drawn");
    assert.doesNotMatch(ladder, /Done here|Partly checked here/, "a fresh install has run nothing here");
    assert.match(ladder, /Not run here/);
    assert.match(ladder, /Not run on this installation/);
    for (const r of leanResults.RECORDED_LEAN_CHECKS) assert.ok(!ladder.includes(r.runId.slice(0, 8)), `the ladder cites no development run (${r.runId.slice(0, 8)})`);
    assert.match(ladder, /Not run here/, "the export-route chip counts this installation's checks only");
    const record = textOf(renderedNodes(tree, (n) => n.props?.["data-riemann-lean-development-record"] !== undefined)[0]);
    assert.ok(record.includes(leanResults.DEVELOPMENT_RECORD_LABEL), "the development record says whose runs they are and that they did not run here");
    for (const id of ["187fad56", "eb748f22", "ec11d2cb", "43074a30"]) assert.ok(record.includes(id), `the development record lists ${id}`);
    assert.match(record, /Every axiom permitted: the challenge's proofs are sorry/);
    assert.match(record, /Permitted axioms only \(propext, Classical\.choice, Quot\.sound\), enforced by nanoda/);
    const text = textOf(tree);
    assert.match(text, /Local verification \(this installation\) Not run on this installation/);
    assert.match(text, /Development record \(DGX Spark\) partial — locally checked published export on the project's DGX Spark/);
    assert.ok(lab.requests.some((r) => r.method === "GET" && r.url === "/api/riemann/results?lane=lean-export-check&limit=100"), "this installation's checks are read from its own results");
    assert.ok(lab.requests.every((r) => r.method === "GET"), "reading Evidence writes nothing");
  } finally { lab.restore(); }
});

test("a verified local report is the only source of a 'here' state: nanoda's acceptance here marks A done and E/F partly checked", async () => {
  const lab = await mount("view=evidence&evidence=proofs", (method, url) => {
    if (url === "/api/riemann/results?lane=lean-export-check&limit=100") {
      return respond(200, { items: [{ runId: LOCAL, kind: "computation", lane: "lean-export-check", hypothesisId: null, purpose: null, executionState: "completed", hypothesisResult: "not_applicable", reportVerified: true, headline: [], completedAt: "2026-12-02T01:05:21Z", reason: null, userDefined: false, userCriterion: null }], nextCursor: null });
    }
    if (url === `/api/riemann/runs/${LOCAL}/report`) return respond(200, leanReport({ targetId: "grh-compact-solution@mit-20261125", axiomPolicy: "permitted", verdicts: [{ checker: "nanoda", subject: "export", verdict: "accepted" }] }));
    return freshRoutes(method, url);
  });
  try {
    const tree = lab.draw();
    const ladder = textOf(renderedNodes(tree, (n) => n.props?.["data-workbench-panel"] === "riemann-ladder")[0]);
    assert.match(ladder, /A Source revision located \S* ?Done here/);
    assert.match(ladder, /E Axiom check \S* ?Partly checked here nanoda accepted the published solution export here with only propext, Classical\.choice, Quot\.sound permitted \(runs 00000062\)/);
    assert.match(ladder, /F Kernel replay of the published export \S* ?Partly checked here 1 of 5 checkers accepted compact-solution\.ndjson\.zst here \(nanoda; runs 00000062\)/);
    assert.match(ladder, /C Statement review \S* ?Not run here/, "the challenge was not checked here");
    assert.match(ladder, /1 check run here/);
    assert.match(textOf(tree), /Local verification \(this installation\) partial — locally checked published export on this installation: compact-solution\.ndjson\.zst \(pinned hash\) accepted by nanoda \(runs 00000062\)/);
  } finally { lab.restore(); }
});

test("Run a check: the cost is stated first, the exact computation request is sent under a key, and the run is watched with Cancel reachable", async () => {
  let run = null;
  const lab = await mount("view=evidence&evidence=proofs", (method, url, init) => {
    if (method === "POST" && url === "/api/riemann/computations") {
      run = { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), operation: "benchmark", state: "queued", stage: null, stopRequested: false, revision: 1, processedBytes: "0", totalBytes: "1", receiptId: null, reason: null, createdAt: "t", updatedAt: "t", computation: "lean-export-check", progressUnit: "checks" };
      return respond(202, { run });
    }
    if (method === "POST" && url === `/api/riemann/runs/${RUN}/cancel`) { run = { ...run, stopRequested: true }; return respond(200, { run }); }
    if (url === `/api/riemann/runs/${RUN}`) return respond(200, { run });
    if (url.startsWith(`/api/riemann/runs/${RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: false });
    void init;
    return freshRoutes(method, url);
  });
  try {
    let tree = lab.draw();
    assert.match(textOf(tree), /Cost before admission: Small: proof-fixture-cpu\/v1/);
    const selects = renderedNodes(tree, (n) => n.type === "select");
    const targetSelect = selects.find((s) => renderedNodes(s, (o) => o.type === "option" && o.props.value === "grh-compact-solution@mit-20261125").length > 0);
    assert.ok(targetSelect, "a target select over the closed set");
    assert.deepEqual(renderedNodes(targetSelect, (o) => o.type === "option").map((o) => o.props.value), ["fixture/v1", "grh-compact-challenge@mit-20261125", "grh-compact-solution@mit-20261125"]);
    targetSelect.props.onChange({ currentTarget: { value: "grh-compact-solution@mit-20261125" }, target: { value: "grh-compact-solution@mit-20261125" } });
    await settle(lab);
    tree = lab.draw();
    const checkerSelect = renderedNodes(tree, (n) => n.type === "select").find((s) => renderedNodes(s, (o) => o.type === "option" && o.props.value === "lean4lean").length > 0);
    assert.deepEqual(renderedNodes(checkerSelect, (o) => o.type === "option").map((o) => o.props.value), ["leanchecker", "con-ron", "con-leche", "nanoda", "lean4lean"]);
    checkerSelect.props.onChange({ currentTarget: { value: "lean4lean" }, target: { value: "lean4lean" } });
    await settle(lab);
    assert.match(textOf(lab.draw()), /Cost before admission: proof-export-cpu\/v1: needs about 28 GiB of free host memory and 9 GiB of scratch, and takes about 20–30 minutes per checker on the DGX Spark .* The guardian may refuse it/);
    assert.equal(lab.requests.filter((r) => r.method === "POST").length, 0, "choosing sends nothing");
    await press(lab, "Run check");
    const posts = lab.requests.filter((r) => r.method === "POST" && r.url === "/api/riemann/computations");
    assert.equal(posts.length, 1);
    assert.deepEqual(JSON.parse(posts[0].body), { apiVersion: "riemann-api/v1", kind: "lean-export-check", target: "grh-compact-solution@mit-20261125", checker: "lean4lean" });
    assert.match(posts[0].headers["idempotency-key"], /^riemann-ui-|^[A-Za-z0-9-]{16,}$/);
    tree = lab.draw();
    const monitor = renderedNodes(tree, (n) => n.props?.["data-riemann-lean-monitor"] !== undefined)[0];
    assert.ok(monitor, "the admitted check is watched in place");
    assert.match(textOf(monitor), /Lean export check \S* ?Queued/);
    await press(lab, "Request cancellation");
    const cancel = lab.requests.filter((r) => r.method === "POST" && r.url === `/api/riemann/runs/${RUN}/cancel`);
    assert.equal(cancel.length, 1, "Cancel reaches the existing cancel route");
  } finally { lab.restore(); }
});

test("monitor labels: a U- run keeps its hypothesis id through the run view, and the admission line follows the run's state", async () => {
  const vm = await import("@/lib/riemann/ui/view-model");
  const flow = await import("@/lib/riemann/ui/custom-flow");
  const run = vm.parseRunView({ run: { schema: "riemann-run-view/v1", runId: RUN, state: "running", stopRequested: false, operation: "benchmark", hypothesisId: "U-apr-stop-margin", experimentRevisionId: uuid(90), processedBytes: "1", totalBytes: null } });
  assert.equal(run.hypothesisId, "U-apr-stop-margin", "a custom run's own hypothesis id survives the parse");
  assert.equal(vm.experimentRunTitle(run, "Stop margin"), "Stop margin · U-apr-stop-margin run (user-defined)");
  assert.equal(vm.experimentRunTitle(run), "U-apr-stop-margin run (user-defined)");
  assert.equal(vm.experimentRunTitle({ hypothesisId: "H-ARITH-1" }), "H-ARITH-1 run");
  assert.equal(vm.experimentRunTitle({ hypothesisId: null }), "Benchmark run");
  assert.match(vm.summarizeRun(run).title, /^Custom experiment · U-apr-stop-margin \(user-defined\)$/);
  assert.equal(flow.admittedRunLine("Run admitted.", 1, null), "Run admitted.", "before the run is read the admission stands");
  assert.equal(flow.admittedRunLine("Run admitted.", 1, { runId: RUN, state: "queued" }), "Run 00000061 admitted: Queued.");
  assert.equal(flow.admittedRunLine("Run admitted.", 1, { runId: RUN, state: "running", stopRequested: true }), "Run 00000061: Stopping.");
  assert.equal(flow.admittedRunLine("Run admitted.", 1, { runId: RUN, state: "cancelled" }), "Run 00000061: Cancelled.");
  assert.equal(flow.admittedRunLine("3 runs admitted; the shared lane runs them one at a time.", 3, { runId: RUN, state: "failed" }), "3 runs admitted; latest run 00000061: Failed.");
});

const packRun = (extra) => ({
  schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), operation: "pack", state: "completed", stage: null, stopRequested: false,
  revision: 5, processedBytes: "132344", totalBytes: "132344", receiptId: uuid(80), reason: null, createdAt: "2026-12-02T01:57:00Z", updatedAt: "2026-12-02T01:57:01Z",
  codec: { codecId: "zstd/v1", level: 3 }, input: { artifactId: uuid(81), sha256: "a".repeat(64), byteLength: "132344", kind: "opaque-source" },
  output: { artifactId: uuid(82), sha256: "b".repeat(64), byteLength: "95436", kind: "zre", owner: "riemann" },
  evidence: { integrity: "passed", bitExactRoundTrip: "passed", envelopeAuthentication: "not_applicable" }, measurements: { inputBytes: "132344", encodeNanoseconds: "154003000" },
  ...extra,
});

for (const [name, run, ext, download] of [
  ["an adaptive-pcm/v1 pack names its output a .zrap container", packRun({ profile: { profileId: "adaptive-pcm/v1", admissionId: uuid(83), mode: "encode" } }), "zrap", "Download .zrap (adaptive-pcm/v1)"],
  ["a v1 pack names its output a .zre container", packRun({}), "zre", "Download .zre"],
]) {
  test(`Exports result: ${name}; the source SHA-256 and size stay the source's`, async () => {
    const lab = await mount(`view=exports&run=${RUN}`, (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, capabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [run], nextCursor: null });
      if (url === `/api/riemann/runs/${RUN}`) return respond(200, { run });
      if (url.startsWith(`/api/riemann/runs/${RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: true });
      return respond(200, { items: [], nextCursor: null });
    });
    try {
      const tree = lab.draw();
      const monitor = renderedNodes(tree, (n) => n.props?.["data-workbench-panel"] === "riemann-monitor")[0];
      const text = textOf(monitor);
      assert.match(text, new RegExp(`Container SHA-256 \\(\\.${ext}\\) ${"b".repeat(64)}`), "the output's digest is the container's");
      assert.match(text, new RegExp(`Source SHA-256 ${"a".repeat(64)}`), "the source digest is the input's");
      assert.doesNotMatch(text, new RegExp(`Source SHA-256 ${"b".repeat(64)}`), "the container is never called the source");
      assert.match(text, /Original bytes 132,344 bytes/);
      assert.match(text, new RegExp(`Delivered bytes \\(\\.${ext}\\) 95,436 bytes`));
      assert.doesNotMatch(text, /Kind zre/);
      if (ext === "zrap") assert.doesNotMatch(text, /\(\.zre\)/, "a .zrap is never labelled .zre");
      const anchors = renderedNodes(tree, (n) => n.type === "a" && n.props.href === `/api/riemann/artifacts/${uuid(82)}`).map((a) => renderedText(a).trim());
      assert.ok(anchors.length >= 2, "the result and the artifact panel both offer the download");
      assert.ok(anchors.every((label) => label === download), `every download says ${download}: ${JSON.stringify(anchors)}`);
    } finally { lab.restore(); }
  });
}

test("FRESH INSTALL: a source's SHA-256 computed on the development machine reads as recorded, never as a check made here", async () => {
  /* UI review (2026-12-12): the source cards showed "Locally computed SHA-256" and "Local verification" for bytes acquired
     on the DGX Spark, which a clean install does not have and this page never re-reads. Break-test: the "(recorded)"
     labels and the note dropped; this goes red. */
  const lab = await mount("view=evidence&evidence=proofs", freshRoutes);
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.match(text, /Locally computed SHA-256 \(recorded\) d558294b0c2c659b76118cc8af8aa24c42464a22e1c0180440fa46997a4518c3/);
    assert.doesNotMatch(text, /Locally computed SHA-256 (?!\(recorded\))/, "every computed hash is labelled recorded");
    const notes = renderedNodes(tree, (n) => n.props?.["data-recorded-hash"] !== undefined).map(textOf);
    assert.ok(notes.length >= 1 && notes.every((note) => /this page does not re-read them/.test(note)), "each recorded hash says it is not re-read here");
    assert.match(text, /Local verification \(recorded\) Development record \(P00-T04/);
  } finally { lab.restore(); }
});
