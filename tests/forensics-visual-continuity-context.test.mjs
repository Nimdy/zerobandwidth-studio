import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedButton, clickRendered } from "./component-runtime.mjs";
import { continuityView, continuityId, continuitySha } from "./fixtures/visual-continuity-contract.mjs";

const hookModule = "@/components/rnd/forensics/use-analyst-workspace", uiModule = "@/components/rnd/forensics/visual-continuity-workbench";
const control = (tree, label) => { const nodes = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
function caseDetail(view) {
  const second = structuredClone(view.evidence); second.id = continuityId(990); second.originalFilename = "another-preserved-source.mkv"; second.original.id = continuityId(991); second.original.sha256 = continuitySha("4"); second.original.objectKey = second.original.sha256;
  return { case: { schema: "forensic-case/v1", id: view.evidence.caseId, title: "F7.3 source and receipt context", description: "Synthetic UI control", status: "open", createdAt: "2026-10-26T00:00:00.000Z" }, evidence: [view.evidence, second], experiments: [view.parent.specification, view.specification], receipts: [view.parent.receipt, view.receipt], attempts: [], acquisitions: [], audit: [] };
}
async function workspace({ withWorkbench = false, view = continuityView() } = {}) {
  const detail = caseDetail(view), oldFetch = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers: ["video-inspection", "visual-continuity"].map(id => ({ id, label: id, description: "Bounded recorded observations", available: true, reason: null, defaultParameters: { version: `${id}/v1` } })) });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    if (url === `/api/forensics/video-inspection/${view.parent.receipt.id}?caseId=${detail.case.id}`) return Response.json(view.parent);
    if (url === `/api/forensics/visual-continuity/${view.receipt.id}?caseId=${detail.case.id}`) return Response.json(view);
    if (url === "/api/forensics/experiments" && init.method === "POST") return Response.json({});
    throw new Error(`Unexpected context-control request ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [hookModule, "@/components/rnd/forensics/analyst-tools", uiModule, "@/components/rnd/forensics/video-inspection-workbench", "@/components/rnd/forensics/video-inspection-plots"] });
  try {
    const { useAnalystWorkspace } = await runtime.load(hookModule), { VisualContinuityWorkbench } = await runtime.load(uiModule); let state;
    // Real React setState setters are stable. The harness intentionally returns
    // fresh closures; this stable adapter preserves the real parent contract.
    const selectReceipt = id => state.setSelectedReceipt(id);
    function Probe() {
      state = useAnalystWorkspace();
      return withWorkbench && state.detail && state.tool?.id === "visual-continuity" ? { type: VisualContinuityWorkbench, props: { detail: state.detail, analyzers: state.analyzers, evidenceId: state.evidenceId, refresh: state.refresh, onViewReceipt: state.openReceipt, onSelectReceipt: selectReceipt, selectedReceiptId: state.selectedReceipt, onRunInspection: state.runStage, pending: !!state.busy } } : null;
    }
    const draw = () => runtime.render(Probe, {});
    return { detail, view, calls, draw, get state() { return state; }, async flush() { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = oldFetch; } };
  } catch (e) { runtime.dispose(); globalThis.fetch = oldFetch; throw e; }
}

test("F7.3 derived-input receipts resolve their exact source in the shared workspace and inspector across evidence changes", async () => {
  const w = await workspace();
  try {
    await w.flush(); w.state.chooseTool("visual-continuity"); w.draw();
    assert.deepEqual(w.state.toolReceipts.map(r => r.id), [w.view.receipt.id]); assert.ok(w.view.receipt.inputs.every(a => a.id !== w.view.evidence.original.id), "this control reaches the derived-only source mapping"); assert.equal(w.state.receipt.id, w.view.receipt.id);
    w.state.chooseEvidence(w.detail.evidence[1].id); w.draw(); assert.deepEqual(w.state.toolReceipts, []); assert.equal(w.state.receipt, null);
    w.state.openReceipt(w.view.receipt.id); w.draw(); assert.equal(w.state.evidenceId, w.view.evidence.id); assert.equal(w.state.selectedReceipt, w.view.receipt.id); assert.equal(w.state.receipt.id, w.view.receipt.id); assert.equal(w.state.inspectorTab, "receipt"); assert.equal(w.state.inspectorOpen, true);
    w.state.chooseEvidence(w.detail.evidence[1].id); w.draw(); assert.equal(w.state.selectedReceipt, ""); assert.equal(w.state.receipt, null); assert.equal(w.calls.filter(c => c.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("accepted F7.2 original-input receipt selection and source mapping remain unchanged alongside F7.3", async () => {
  const w = await workspace();
  try {
    await w.flush(); w.state.chooseTool("video-inspection"); w.draw(); assert.deepEqual(w.state.toolReceipts.map(r => r.id), [w.view.parent.receipt.id]); assert.equal(w.state.receipt.id, w.view.parent.receipt.id);
    w.state.chooseEvidence(w.detail.evidence[1].id); w.draw(); assert.deepEqual(w.state.toolReceipts, []); w.state.openReceipt(w.view.parent.receipt.id); w.draw(); assert.equal(w.state.evidenceId, w.view.evidence.id); assert.equal(w.state.receipt.id, w.view.parent.receipt.id); assert.equal(w.state.selectedReceipt, w.view.parent.receipt.id); assert.equal(w.state.inspectorTab, "receipt");
    assert.deepEqual(w.view.parent.receipt.inputs, [w.view.evidence.original]); assert.equal(w.calls.filter(c => c.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("opening explicitly labelled parent provenance retains the F7.3 center and can return to the exact F7.3 inspector receipt", async () => {
  const w = await workspace({ withWorkbench: true });
  try {
    await w.flush(); w.state.chooseTool("visual-continuity"); let tree = await w.flush(); assert.equal(w.state.selectedReceipt, w.view.receipt.id); assert.equal(w.state.receipt.id, w.view.receipt.id); assert.equal(control(tree, "Recorded visual continuity analysis").props.value, w.view.receipt.id); assert.equal(control(tree, "Continuity frame A display derivative").props["data-frame-ordinal"], 269);
    await clickRendered(renderedButton(tree, "Open recorded parent receipt / export")); tree = await w.flush();
    assert.equal(w.state.receipt.id, w.view.parent.receipt.id, "the inspector deliberately shows the explicitly opened F7.2 parent"); assert.equal(w.state.inspectorTab, "receipt"); assert.equal(control(tree, "Recorded visual continuity analysis").props.value, w.view.receipt.id, "the derived analysis remains selected in the center"); assert.equal(control(tree, "Continuity frame B display derivative").props["data-frame-ordinal"], 270);
    await clickRendered(renderedButton(tree, "Open receipt / export")); tree = await w.flush(); assert.equal(w.state.receipt.id, w.view.receipt.id); assert.equal(w.state.selectedReceipt, w.view.receipt.id); assert.equal(control(tree, "Recorded visual continuity analysis").props.value, w.view.receipt.id); assert.equal(w.calls.filter(c => c.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("F7.3 uses the existing exact-parent runStage request while the accepted F7.2 runInspection contract still sends acquired evidence", async () => {
  const w = await workspace({ withWorkbench: true });
  try {
    await w.flush(); w.state.chooseTool("visual-continuity"); let tree = await w.flush(); await clickRendered(renderedButton(tree, "Measure retained adjacent frames")); tree = await w.flush();
    let posted = w.calls.filter(c => c.init.method === "POST"); assert.equal(posted.length, 1); const derived = JSON.parse(posted[0].init.body); assert.deepEqual(derived.sourceReceiptIds, [w.view.parent.receipt.id]); assert.deepEqual(derived.parameters, { version: "visual-continuity/v1" }); assert.equal(derived.analyzerId, "visual-continuity"); assert.equal(derived.evidenceId, undefined); assert.equal(derived.caseId, w.detail.case.id);
    const oldPolicy = { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 269, frameCount: 3 }; await w.state.runInspection("video-inspection", oldPolicy); await w.flush(); posted = w.calls.filter(c => c.init.method === "POST"); assert.equal(posted.length, 2); const acquired = JSON.parse(posted[1].init.body); assert.equal(acquired.evidenceId, w.view.evidence.id); assert.equal(acquired.analyzerId, "video-inspection"); assert.deepEqual(acquired.parameters, oldPolicy); assert.equal(acquired.sourceReceiptIds, undefined);
  } finally { w.dispose(); }
});
