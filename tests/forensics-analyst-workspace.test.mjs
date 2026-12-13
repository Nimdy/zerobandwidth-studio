import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const moduleName = "@/components/rnd/forensics/forensics-workspace";
// Hooks and pure presentation helpers must execute as real modules, rather
// than the component harness's deliberately opaque unrelated leaves.
const clientModules = [moduleName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const caseRecord = n => ({ id: id(n), title: `Investigation ${String(n).padStart(3, "0")}`, status: n % 3 === 0 ? "closed" : "open", createdAt: new Date(Date.UTC(2026, 9, 1, 0, n)).toISOString() });
function detailFor(n) {
  const evidence = [1, 2].map(offset => ({ id: id(n * 100 + offset), originalFilename: `source-${n}-${offset}.jpg`, declaredMime: "image/jpeg", receivedAt: "2026-10-01T00:00:00.000Z", original: { id: id(n * 100 + 10 + offset), sha256: String(offset).repeat(64), byteLength: 800 + offset } }));
  return { case: { ...caseRecord(n), status: "open" }, evidence, experiments: [], attempts: [], receipts: evidence.map((e, i) => ({ id: id(n * 100 + 20 + i), attemptId: id(n * 100 + 30 + i), analyzer: { id: "container", version: "1" }, inputs: [{ id: e.original.id }], outputs: [], findings: [], limitations: [], completion: "complete", sealedAt: "2026-10-01T00:00:00.000Z", receiptSha256: "a".repeat(64) })), audit: [], acquisitions: [] };
}
const analyzers = [{ id: "container", label: "Container", description: "Recorded container observations", available: true, reason: null, defaultParameters: { maxPackets: 256 }, resources: {}, capabilities: {} }];
const labelled = (tree, name) => {
  const found = renderedNodes(tree, node => node.props["aria-label"] === name);
  assert.equal(found.length, 1, `expected one ${name}`); return found[0];
};
const tab = (tree, name) => renderedButton(labelled(tree, "Investigation workspace"), name);
const caseButton = (tree, record) => {
  const found = renderedNodes(labelled(tree, "Case results"), node => node.type === "button" && node.props.title === `${record.title}\n${record.id}`);
  assert.equal(found.length, 1, `case ${record.id} is reachable`); return found[0];
};
const rootContext = tree => ({ caseId: tree.props["data-case-id"], evidenceId: tree.props["data-evidence-id"] });
const writes = calls => calls.filter(({ init }) => init.method && !["GET", "HEAD"].includes(init.method));

async function workspace(fetcher) {
  const oldFetch = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return fetcher(String(url), init); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(moduleName), draw = () => runtime.render(ForensicsWorkspace, {});
    return { runtime, calls, draw, async flush() { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = oldFetch; } };
  } catch (error) { runtime.dispose(); globalThis.fetch = oldFetch; throw error; }
}
const regularFetch = (cases, details) => async url => {
  if (url === "/api/forensics/cases") return Response.json({ cases });
  if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers });
  const selected = details.find(detail => url === `/api/forensics/cases/${detail.case.id}`);
  if (selected) return Response.json(selected);
  throw new Error(`Unexpected request ${url}`);
};

test("analyst rail searches all 240 cases and pages independently of the active investigation", async () => {
  const cases = Array.from({ length: 240 }, (_, i) => caseRecord(i + 1)), oldest = cases[0], newest = cases.at(-1);
  const w = await workspace(regularFetch(cases, [detailFor(1), detailFor(240)]));
  try {
    let tree = await w.flush();
    assert.equal(rootContext(tree).caseId, newest.id, "most recent case opens without creation or admission");
    const caseRows = tree => renderedNodes(labelled(tree, "Case results"), node => node.type === "button" && typeof node.props.title === "string");
    assert.equal(caseRows(tree).length, 12, "the rail starts with a bounded list, not 240 mounted rows");
    await clickRendered(renderedNodes(labelled(tree, "Case results"), node => node.type === "button" && renderedText(node).startsWith("Show more"))[0]);
    tree = w.draw(); assert.equal(caseRows(tree).length, 52);
    labelled(tree, "Search cases").props.onChange({ target: { value: oldest.title.toUpperCase() } });
    tree = w.draw(); assert.equal(caseRows(tree).length, 1, "search reaches a case outside the rendered page");
    await clickRendered(caseButton(tree, oldest)); tree = await w.flush();
    assert.equal(rootContext(tree).caseId, oldest.id);
    labelled(tree, "Search cases").props.onChange({ target: { value: newest.id } });
    tree = w.draw(); assert.equal(caseRows(tree).length, 1); assert.equal(caseButton(tree, newest).props["aria-current"], undefined);
    assert.equal(rootContext(tree).caseId, oldest.id, "filtering never selects or fetches a different case");
    labelled(tree, "Search cases").props.onChange({ target: { value: "" } });
    labelled(w.draw(), "Case ordering and filter").props.onChange({ target: { value: "closed" } });
    tree = w.draw(); assert.equal(caseRows(tree).length, 40);
    assert.ok(caseRows(tree).every(node => renderedText(node).includes("closed")));
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("task tabs and collapsible panels retain case, source, instrument, parameters and selected receipt without writes", async () => {
  const detail = detailFor(7), second = detail.evidence[1], receipt = detail.receipts[1];
  const w = await workspace(regularFetch([detail.case], [detail]));
  try {
    let tree = await w.flush();
    assert.deepEqual(renderedNodes(labelled(tree, "Investigation workspace"), node => node.props.role === "tab").map(node => renderedText(node).trim()), ["Overview", "Evidence", "Analyze", "Coverage", "Compare", "Findings", "Lineage", "Reports", "History"]);
    await clickRendered(renderedNodes(labelled(tree, "Investigation navigation"), node => node.type === "button" && node.props.title === second.originalFilename)[0]);
    await clickRendered(tab(w.draw(), "Analyze")); tree = await w.flush();
    labelled(tree, "Choose analyzer").props.onChange({ target: { value: "container" } });
    labelled(w.draw(), "Inspection parameters").props.onChange({ target: { value: '{"maxPackets":17}' } });
    await clickRendered(tab(w.draw(), "History")); tree = await w.flush();
    const receiptRow = renderedNodes(labelled(tree, "Primary investigation"), node => node.type === "button" && renderedText(node).includes(receipt.id))[0];
    await clickRendered(receiptRow); tree = w.draw();
    assert.equal(labelled(tree, "Sealed receipt").props.value, receipt.id);
    for (const label of ["Overview", "Evidence", "Compare", "Lineage", "History", "Analyze"]) {
      await clickRendered(tab(w.draw(), label)); tree = await w.flush();
      assert.deepEqual(rootContext(tree), { caseId: detail.case.id, evidenceId: second.id }, label);
      assert.equal(labelled(tree, "Sealed receipt").props.value, receipt.id, `${label}: receipt selection remains contextual`);
    }
    assert.equal(labelled(tree, "Choose analyzer").props.value, "container");
    assert.equal(labelled(tree, "Inspection parameters").props.value, '{"maxPackets":17}');
    // The investigation browser, the evidence rail and the inspector each open and close without changing the selection.
    for (const controls of ["forensics-case-browser", "forensics-investigation-rail", "forensics-context-inspector"]) {
      const toggle = () => { const found = renderedNodes(w.draw(), node => node.type === "button" && node.props["aria-controls"] === controls); assert.equal(found.length, 1, `one ${controls} toggle`); return found[0]; };
      const before = toggle().props["aria-expanded"];
      await clickRendered(toggle()); assert.equal(toggle().props["aria-expanded"], !before, `${controls} toggles`);
      await clickRendered(toggle()); assert.equal(toggle().props["aria-expanded"], before);
    }
    tree = w.draw();
    assert.deepEqual(rootContext(tree), { caseId: detail.case.id, evidenceId: second.id });
    assert.equal(labelled(tree, "Sealed receipt").props.value, receipt.id);
    assert.equal(writes(w.calls).length, 0, "navigation, selection and disclosure never admit or mutate evidence");
  } finally { w.dispose(); }
});

test("a late response from the abandoned case cannot replace the active case or source", async () => {
  const a = detailFor(11), b = detailFor(10), callsToA = [];
  let releaseA;
  const w = await workspace(async (url, init) => {
    if (url === "/api/forensics/cases") return Response.json({ cases: [a.case, b.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers });
    if (url === `/api/forensics/cases/${a.case.id}`) { callsToA.push(init); return new Promise(resolve => { releaseA = resolve; }); }
    if (url === `/api/forensics/cases/${b.case.id}`) return Response.json(b);
    throw new Error(`Unexpected request ${url}`);
  });
  try {
    let tree = await w.flush(); assert.equal(callsToA.length, 1);
    await clickRendered(caseButton(tree, b.case)); tree = await w.flush();
    assert.equal(callsToA[0].signal.aborted, true, "the prior polling/read lifecycle is cancelled");
    assert.deepEqual(rootContext(tree), { caseId: b.case.id, evidenceId: b.evidence[0].id });
    releaseA(Response.json(a)); tree = await w.flush();
    assert.deepEqual(rootContext(tree), { caseId: b.case.id, evidenceId: b.evidence[0].id });
    assert.equal(renderedNodes(labelled(tree, "Investigation navigation"), node => node.props.title === a.evidence[0].originalFilename).length, 0);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("the shared submission guard survives navigation and rejects a stale enabled handler while one admission is pending", async () => {
  const detail = detailFor(17); detail.receipts = [];
  let resolveAdmission;
  const read = regularFetch([detail.case], [detail]);
  const w = await workspace(async (url, init) => {
    if (url === "/api/forensics/experiments" && init.method === "POST") return new Promise(resolve => { resolveAdmission = resolve; });
    return read(url, init);
  });
  try {
    await w.flush(); await clickRendered(tab(w.draw(), "Analyze")); await w.flush();
    labelled(w.draw(), "Inspection parameters").props.onChange({ target: { value: '{"maxPackets":17}' } });
    const enabledRun = renderedButton(w.draw(), "Run inspection");
    const firstSubmission = clickRendered(enabledRun);
    assert.equal(writes(w.calls).length, 1);
    await clickRendered(tab(w.draw(), "History")); await w.flush();
    await clickRendered(tab(w.draw(), "Analyze")); await w.flush();
    assert.equal(renderedButton(w.draw(), "Run inspection").props.disabled, true);
    await clickRendered(enabledRun); // A queued click may still hold the pre-render closure.
    assert.equal(writes(w.calls).length, 1, "no second HTTP admission crosses the shared intent owner");
    const body = JSON.parse(writes(w.calls)[0].init.body);
    assert.deepEqual({ ...body, idempotencyKey: "generated" }, { caseId: detail.case.id, evidenceId: detail.evidence[0].id, analyzerId: "container", parameters: { maxPackets: 17 }, idempotencyKey: "generated" });
    assert.match(body.idempotencyKey, /^[0-9a-f-]{36}$/);
    detail.experiments = [{ id: id(1750), analyzer: { id: "container" }, inputs: [{ evidenceId: detail.evidence[0].id }] }];
    detail.attempts = [{ id: id(1751), experimentId: id(1750), status: "running", updatedAt: "2026-10-01T00:00:00.000Z" }];
    resolveAdmission(Response.json({})); await firstSubmission; await w.flush();
    assert.equal(renderedButton(w.draw(), "Inspection in progress").props.disabled, true, "the durable attempt blocks a later duplicate after HTTP settlement");
    assert.equal(writes(w.calls).length, 1);
    await clickRendered(tab(w.draw(), "History")); await w.flush();
    assert.equal(renderedButton(w.draw(), "Stop inspection").props.disabled, false, "run controls remain reachable in History");
  } finally { w.dispose(); }
});

test("task-tab keyboard navigation updates its selected state without starting an inspection", async () => {
  const detail = detailFor(21), w = await workspace(regularFetch([detail.case], [detail]));
  try {
    let tree = await w.flush(); const focused = [], preventions = [];
    const tabs = renderedNodes(labelled(tree, "Investigation workspace"), node => node.props.role === "tab");
    tabs[0].props.onKeyDown({ key: "End", preventDefault() { preventions.push("End"); }, currentTarget: { parentElement: { querySelectorAll() { return tabs.map((_, i) => ({ focus() { focused.push(i); } })); } } } });
    tree = await w.flush(); assert.equal(tab(tree, "History").props["aria-selected"], true); assert.deepEqual(focused, [tabs.length - 1]);
    const history = tab(tree, "History");
    history.props.onKeyDown({ key: "Home", preventDefault() { preventions.push("Home"); }, currentTarget: { parentElement: null } });
    tree = await w.flush(); assert.equal(tab(tree, "Overview").props["aria-selected"], true); assert.deepEqual(preventions, ["End", "Home"]);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("Pixel integrates into existing Analyze/Compare surface with the same selected case and source and no navigation writes", async () => {
  const detail = detailFor(11), baseFetch = regularFetch([detail.case], [detail]);
  const pixel = { ...analyzers[0], id: "pixel-domain", label: "Pixel structure", defaultParameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] } };
  const w = await workspace(async url => url === "/api/forensics/analyzers" ? Response.json({ service: { available: true, reason: null }, analyzers: [...analyzers, pixel] }) : baseFetch(url));
  try {
    await w.flush(); await clickRendered(tab(w.draw(), "Analyze")); let tree = await w.flush();
    labelled(tree, "Choose analyzer").props.onChange({ target: { value: "pixel-domain" } }); tree = await w.flush();
    const selected = rootContext(tree), surface = t => renderedNodes(t, n => n.type === "opaque-component" && n.props.component === "@/components/rnd/forensics/pixel-workbench:PixelWorkbench");
    assert.equal(surface(tree).length, 1); assert.equal(surface(tree)[0].props.mode, "analysis");
    assert.equal(surface(tree)[0].props.evidenceId, selected.evidenceId); assert.equal(typeof surface(tree)[0].props.onRunInspection, "function");
    await clickRendered(tab(tree, "Compare")); tree = await w.flush();
    assert.equal(surface(tree).length, 1); assert.equal(surface(tree)[0].props.mode, "compare"); assert.deepEqual(rootContext(tree), selected);
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Receipt A").length, 0, "the instrument owns the existing comparison surface");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("reselecting the same source or instrument preserves the explicitly opened receipt instead of substituting a newer failed inspection", async () => {
  const detail = detailFor(23), source = detail.evidence[0], original = detail.receipts[0];
  const latest = { ...original, id: id(23999), attemptId: id(23998), completion: "failed", sealedAt: "2026-10-01T00:01:00.000Z" };
  detail.receipts = [original, latest]; const w = await workspace(regularFetch([detail.case], [detail]));
  try {
    await w.flush(); await clickRendered(tab(w.draw(), "Analyze")); let tree = await w.flush();
    labelled(tree, "Choose analyzer").props.onChange({ target: { value: "container" } }); await w.flush();
    await clickRendered(tab(w.draw(), "History")); tree = await w.flush();
    const older = renderedNodes(labelled(tree, "Primary investigation"), n => n.type === "button" && renderedText(n).includes(original.id))[0];
    await clickRendered(older); await clickRendered(tab(w.draw(), "Analyze")); tree = await w.flush();
    assert.equal(labelled(tree, "Sealed receipt").props.value, original.id);
    const selectedSource = renderedNodes(labelled(tree, "Investigation navigation"), n => n.type === "button" && n.props.title === source.originalFilename)[0];
    await clickRendered(selectedSource); tree = await w.flush(); assert.equal(labelled(tree, "Sealed receipt").props.value, original.id, "same source click preserves the inspected receipt");
    labelled(tree, "Choose analyzer").props.onChange({ target: { value: "container" } }); tree = await w.flush(); assert.equal(labelled(tree, "Sealed receipt").props.value, original.id, "same instrument selection preserves the inspected receipt");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});


test("Video timing integrates into existing Analyze/Compare surface with the same selected case and source and no navigation writes", async () => {
  const detail = detailFor(11), baseFetch = regularFetch([detail.case], [detail]);
  const timing = { ...analyzers[0], id: "video-timing", label: "Video Timing / Cadence", defaultParameters: { version: "video-timing/v1", streamIndex: 0, startOrdinal: 0, frameCount: 16 } };
  const w = await workspace(async url => url === "/api/forensics/analyzers" ? Response.json({ service: { available: true, reason: null }, analyzers: [...analyzers, timing] }) : baseFetch(url));
  try {
    await w.flush(); await clickRendered(tab(w.draw(), "Analyze")); let tree = await w.flush();
    labelled(tree, "Choose analyzer").props.onChange({ target: { value: "video-timing" } }); tree = await w.flush();
    const selected = rootContext(tree), surface = t => renderedNodes(t, n => n.type === "opaque-component" && n.props.component === "@/components/rnd/forensics/video-timing-workbench:VideoTimingWorkbench");
    assert.equal(surface(tree).length, 1); assert.equal(surface(tree)[0].props.mode, "analysis");
    assert.equal(surface(tree)[0].props.evidenceId, selected.evidenceId); assert.equal(typeof surface(tree)[0].props.onRunInspection, "function");
    await clickRendered(tab(tree, "Compare")); tree = await w.flush();
    assert.equal(surface(tree).length, 1); assert.equal(surface(tree)[0].props.mode, "compare"); assert.deepEqual(rootContext(tree), selected);
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Receipt A").length, 0, "the instrument owns the existing comparison surface");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});
