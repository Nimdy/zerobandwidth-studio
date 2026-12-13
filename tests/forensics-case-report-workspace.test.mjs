import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { reportDetail, reportOptions, reportCreated, addReportMarker } from "./fixtures/case-report-ui-contract.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";
const workspaceModule = "@/components/rnd/forensics/forensics-workspace", reportModule = "@/components/rnd/forensics/case-report-workbench";
const clientModules = [workspaceModule, reportModule, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const tab = (tree, label) => renderedButton(control(tree, "Investigation workspace"), label);
const reportsRoute = detail => `/api/forensics/cases/${detail.case.id}/reports`;
const writes = calls => calls.filter(c => c.init.method && c.init.method !== "GET");
async function workspace(detail, submit) {
  const before = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: false, reason: "No native backend is needed to review retained records." }, analyzers: [{ id: "audio-inspection", label: "Audio", description: "Recorded native audio", available: false, reason: "Unavailable", resources: {}, capabilities: {}, defaultParameters: {} }] });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    if (url === reportsRoute(detail)) return init.method === "POST" ? submit(JSON.parse(init.body)) : Response.json({ options: reportOptions(detail) });
    throw Error("Unexpected request " + url);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules }), { ForensicsWorkspace } = await runtime.load(workspaceModule), draw = () => runtime.render(ForensicsWorkspace, {});
  return { calls, draw, flush: async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = before; } };
}

test("the Reports task retains ordered drafts across existing tasks and opens the actual supporting inspector without writes", async () => {
  const detail = reportDetail(), r = detail.receipts[0], w = await workspace(detail, () => { throw Error("Navigation must not create reports"); });
  try { let tree = await w.flush(); await clickRendered(tab(tree, "Reports")); tree = await w.flush(); control(tree, `Include report receipt ${r.id}`).props.onChange({ target: { checked: true } }); control(w.draw(), `Include finding ${r.id} recorded-window`).props.onChange({ target: { checked: true } }); control(w.draw(), "Case report title").props.onChange({ target: { value: "Retained report draft" } });
    for (const name of ["Evidence", "Overview", "History", "Compare", "Reports"]) { await clickRendered(tab(w.draw(), name)); tree = await w.flush(); assert.equal(tree.props["data-case-id"], detail.case.id); }
    assert.equal(control(tree, "Case report title").props.value, "Retained report draft"); assert.equal(control(tree, `Include finding ${r.id} recorded-window`).props.checked, true);
    await clickRendered(renderedButton(tree, `Open supporting receipt ${r.id.slice(0, 8)}`)); tree = await w.flush(); assert.equal(control(tree, "Sealed receipt").props.value, r.id);
    await clickRendered(renderedButton(tree, `Inspect recorded ${r.analyzer.id} ${r.id.slice(0, 8)}`)); tree = await w.flush(); assert.equal(tab(tree, "Analyze").props["aria-selected"], true); assert.equal(tree.props["data-evidence-id"], detail.evidence[0].id); assert.equal(control(tree, "Sealed receipt").props.value, r.id);
    await clickRendered(tab(tree, "Reports")); tree = await w.flush(); assert.equal(control(tree, "Case report title").props.value, "Retained report draft"); assert.equal(writes(w.calls).length, 0); assert.ok(w.calls.every(c => !c.url.includes("/experiments")));
  } finally { w.dispose(); }
});

test("one explicit Reports submission crosses the existing shared HTTP guard and displays its exact immutable package", async () => {
  const detail = reportDetail(), r = detail.receipts[0], submitted = []; let release;
  const w = await workspace(detail, selection => { submitted.push(selection); return new Promise(resolve => { release = () => { const result = reportCreated(detail, selection); addReportMarker(detail, result); resolve(Response.json(result, { status: 201 })); }; }); });
  try { let tree = await w.flush(); await clickRendered(tab(tree, "Reports")); await w.flush(); control(w.draw(), `Include report receipt ${r.id}`).props.onChange({ target: { checked: true } }); control(w.draw(), `Include finding ${r.id} recorded-window`).props.onChange({ target: { checked: true } });
    const button = renderedButton(w.draw(), "Seal report and evidence package"), first = button.props.onClick(); await clickRendered(tab(w.draw(), "History")); await w.flush(); await clickRendered(tab(w.draw(), "Reports")); tree = await w.flush(); assert.equal(renderedButton(tree, "Sealing selected report…").props.disabled, true); await button.props.onClick(); assert.equal(submitted.length, 1);
    assert.deepEqual(submitted[0].receipts, [{ receiptId: r.id, receiptSha256: r.receiptSha256, findingIds: ["recorded-window"] }]); assert.deepEqual(submitted[0].notes, []); assert.deepEqual(submitted[0].knownTransformations, []); assert.equal(submitted[0].includeOriginals, false);
    release(); await first; tree = await w.flush(); const frames = renderedNodes(tree, n => n.type === "iframe"); assert.equal(frames.length, 1); assert.equal(frames[0].props.sandbox, ""); assert.equal(writes(w.calls).length, 1); assert.equal(writes(w.calls)[0].url, reportsRoute(detail)); assert.ok(w.calls.every(c => !c.url.includes("/experiments"))); assert.match(text(control(tree, "Sealed case report")), /EXPLICIT_SELECTED_RECORDS_ONLY/);
  } finally { w.dispose(); }
});

test("recorded comparison navigation uses a selection-neutral cue instead of claiming a stale source receipt", async () => {
  const detail = reportDetail(), r = detail.receipts[0], w = await workspace(detail, () => { throw Error("No report creation expected"); });
  try { let tree = await w.flush(); await clickRendered(tab(tree, "Reports")); await w.flush(); control(w.draw(), `Include report receipt ${r.id}`).props.onChange({ target: { checked: true } }); await clickRendered(renderedButton(w.draw(), `Open recorded comparison ${r.id.slice(0, 8)}`)); tree = await w.flush(); assert.equal(tab(tree, "Compare").props["aria-selected"], true);
    const cues = renderedNodes(tree, n => n.props.role === "status").map(text).filter(t => t.includes("Choose the recorded A and B receipts")); assert.equal(cues.length, 1); assert.ok(cues.every(cue => !detail.receipts.some(receipt => cue.includes(receipt.id)))); assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});
