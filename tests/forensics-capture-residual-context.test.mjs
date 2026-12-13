import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { captureResidualView, captureResidualProps, captureResidualId } from "./fixtures/capture-residual-ui-contract.mjs";
import { continuityView } from "./fixtures/visual-continuity-contract.mjs";

const hookModule = "@/components/rnd/forensics/use-analyst-workspace";
const uiModule = "@/components/rnd/forensics/capture-residual-workbench";
const panelModule = "@/components/rnd/forensics/analyst-panels";
const control = (tree, label) => {
  const nodes = renderedNodes(tree, node => node.props["aria-label"] === label);
  assert.equal(nodes.length, 1, label);return nodes[0];
};
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();

function captureDetail(view) {
  const detail = captureResidualProps(view).detail;
  detail.case = { schema: "forensic-case/v1", ...detail.case, createdAt: "2026-10-27T00:00:00.000Z", description: "Synthetic navigation control" };
  return detail;
}

/** Actual hook, F8.1 workbench event closures and ContextInspector render
 * together. Only HTTP responses are fixture data; navigation never writes.
 */
async function workspace({ view = captureResidualView(), withWorkbench = true, changeDetail, legacy } = {}) {
  const detail = legacy ? {
    case: { schema: "forensic-case/v1", id: legacy.evidence.caseId, title: "Accepted F7.2/F7.3 context control", description: "Synthetic UI control", status: "open", createdAt: "2026-10-26T00:00:00.000Z" },
    evidence: [legacy.evidence], experiments: [legacy.parent.specification, legacy.specification], receipts: [legacy.parent.receipt, legacy.receipt],
    attempts: [], acquisitions: [], audit: [],
  } : captureDetail(view);
  changeDetail?.(detail, view);
  const oldFetch = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null },
      analyzers: ["jpeg-structure", "pixel-domain", "capture-residual", "video-inspection", "visual-continuity"].map(id => ({ id, label: id, description: "Bounded recorded observations", available: true, reason: null, defaultParameters: { version: `${id}/v1` } })) });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    for (const source of view.sources) for (const kind of ["jpeg", "pixel"])
      if (url === `/api/forensics/${kind}/${source[kind].receipt.id}?caseId=${detail.case.id}`) return Response.json(source[kind]);
    if (url === `/api/forensics/capture-residual/${view.receipt.id}?caseId=${detail.case.id}`) return Response.json(view);
    if (legacy && url === `/api/forensics/video-inspection/${legacy.parent.receipt.id}?caseId=${detail.case.id}`) return Response.json(legacy.parent);
    if (legacy && url === `/api/forensics/visual-continuity/${legacy.receipt.id}?caseId=${detail.case.id}`) return Response.json(legacy);
    throw new Error(`Unexpected F8.1 context-control request ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true,
    clientModules: [hookModule, uiModule, panelModule, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives"] });
  try {
    const { useAnalystWorkspace } = await runtime.load(hookModule);
    const { CaptureResidualWorkbench } = await runtime.load(uiModule);
    const { ContextInspector } = await runtime.load(panelModule);
    let state;
    // Real React setters are stable; preserve that parent contract in this
    // harness whose minimal useState otherwise creates a new setter per draw.
    const selectReceipt = id => state.setSelectedReceipt(id);
    function Probe() {
      state = useAnalystWorkspace();
      return { type: "div", props: { children: [
        withWorkbench && state.detail && state.tool?.id === "capture-residual" ? { type: CaptureResidualWorkbench, props: {
          detail: state.detail, analyzers: state.analyzers, evidenceId: state.evidenceId, refresh: state.refresh,
          onViewReceipt: state.openReceipt, onSelectReceipt: selectReceipt, selectedReceiptId: state.selectedReceipt,
          onRunInspection: state.runStage, pending: !!state.busy,
        } } : null,
        state.detail && state.inspectorOpen ? { type: ContextInspector, props: { workspace: state } } : null,
      ] } };
    }
    const draw = () => runtime.render(Probe, {});
    return { view, detail, calls, draw, get state() { return state; },
      async flush() { for (let i = 0; i < 6; i++) { draw();await runtime.flushEffects(); }return draw(); },
      dispose() { runtime.dispose();globalThis.fetch = oldFetch; } };
  } catch (error) { runtime.dispose();globalThis.fetch = oldFetch;throw error; }
}

function assertCenterPair(w, tree) {
  assert.equal(w.state.evidenceId, w.view.evidence[0].id, "the investigation rail keeps source A for the recorded F8.1 pair");
  const choices = renderedNodes(tree, node => node.type === "select" && node.props["aria-label"] === "Recorded capture residual comparison");
  assert.equal(choices.length, 1, "one recorded F8.1 comparison choice");
  assert.equal(choices[0].props.value, w.view.receipt.id);
  for (const [i, letter] of ["A", "B"].entries()) {
    const figure = control(tree, `Residual source ${letter} display derivative`);
    assert.equal(figure.props["data-native-sha256"], w.view.sources[i].pixel.report.nativeFrame.outputSha256);
    assert.equal(figure.props["data-display-sha256"], w.view.previews[i].artifact.sha256);
    assert.equal(renderedNodes(figure, node => node.type === "img").length, 1);
  }
}

function assertInspector(w, tree, receipt, evidence) {
  const inspector = control(tree, "Investigation inspector");
  assert.equal(w.state.receipt.id, receipt.id);
  assert.equal(control(inspector, "Sealed receipt").props.value, receipt.id);
  const sourceHeading = renderedNodes(inspector, node => node.type === "h3" && node.props.title === evidence.originalFilename);
  assert.equal(sourceHeading.length, 1, "the actual inspector heading names the opened receipt's original");
  assert.match(text(inspector), new RegExp(receipt.receiptSha256));
  assert.equal(w.state.inspectorTab, "receipt");assert.equal(w.state.inspectorOpen, true);
}

test("F8.1 source-B parent navigation preserves the recorded center pair while its actual inspector shows source B", async () => {
  const w = await workspace();
  try {
    await w.flush();w.state.chooseTool("capture-residual");let tree = await w.flush();
    assertCenterPair(w, tree);assert.equal(w.state.selectedReceipt, w.view.receipt.id);
    for (const [kind, label] of [["pixel", "Open source B native pixel parent receipt"], ["jpeg", "Open source B JPEG parent receipt"]]) {
      await clickRendered(renderedButton(tree, label));tree = await w.flush();
      assertCenterPair(w, tree);
      assertInspector(w, tree, w.view.sources[1][kind].receipt, w.view.evidence[1]);
      assert.equal(w.state.selectedReceipt, w.view.sources[1][kind].receipt.id);
      w.state.setInspectorTab("provenance");tree = w.draw();
      const inspector = control(tree, "Investigation inspector");
      const displayedHashes = renderedNodes(inspector, node => node.type === "code").map(text);
      assert.ok(displayedHashes.includes(w.view.evidence[1].original.sha256), "the inspector provenance uses source B's exact original hash");
      assert.ok(!displayedHashes.includes(w.view.evidence[0].original.sha256), "the center's source A must not silently replace B in the inspector");
      await clickRendered(renderedButton(tree, "Open receipt / export"));tree = await w.flush();
      assertCenterPair(w, tree);assertInspector(w, tree, w.view.receipt, w.view.evidence[0]);
      assert.equal(w.state.selectedReceipt, w.view.receipt.id);
    }
    assert.equal(w.calls.filter(call => call.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("selected-parent actions pass the owning F8.1 receipt only for the actual recorded source relationship", async () => {
  const w = await workspace();
  try {
    await w.flush();w.state.chooseTool("capture-residual");let tree = await w.flush();
    for (const [kind, label] of [["pixel", "Open selected B native pixel receipt"], ["jpeg", "Open selected B JPEG receipt"]]) {
      await clickRendered(renderedButton(tree, label));tree = await w.flush();
      assertCenterPair(w, tree);assertInspector(w, tree, w.view.sources[1][kind].receipt, w.view.evidence[1]);
      await clickRendered(renderedButton(tree, "Open receipt / export"));tree = await w.flush();
    }
    assert.equal(w.calls.filter(call => call.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("wrong-case, unrelated and non-F8.1 owners cannot retain an F8.1 source-A center during source-B navigation", async () => {
  for (const kind of ["wrong-case", "unrelated", "non-F8.1", "missing"]) {
    let ownerId;
    const w = await workspace({ withWorkbench: false, changeDetail(detail, view) {
      if (kind === "missing") { ownerId = captureResidualId(999);return; }
      if (kind === "non-F8.1") { ownerId = view.sources[0].pixel.receipt.id;return; }
      const owner = structuredClone(view.receipt), spec = structuredClone(view.specification);
      owner.id = captureResidualId(950);owner.experimentId = spec.id = captureResidualId(951);
      owner.sealedAt = "2026-10-26T00:00:00.000Z";
      if (kind === "wrong-case") owner.caseId = spec.caseId = captureResidualId(952);
      else for (const [index, source] of spec.parameters.sources.entries()) {
        source.jpeg.receiptId = captureResidualId(953 + index * 2);
        source.pixel.receiptId = captureResidualId(954 + index * 2);
      }
      detail.receipts.push(owner);detail.experiments.push(spec);ownerId = owner.id;
    } });
    try {
      await w.flush();w.state.chooseTool("capture-residual");w.draw();
      assert.equal(w.state.evidenceId, w.view.evidence[0].id);
      w.state.openReceipt(w.view.sources[1].pixel.receipt.id, ownerId);const tree = w.draw();
      assert.equal(w.state.evidenceId, w.view.evidence[1].id, `${kind} owner must use ordinary source-B navigation`);
      assertInspector(w, tree, w.view.sources[1].pixel.receipt, w.view.evidence[1]);
      assert.equal(w.calls.filter(call => call.init.method === "POST").length, 0);
    } finally { w.dispose(); }
  }
});

test("F6 original-input navigation keeps its accepted source/receipt mapping and ignores an F8.1 center hint", async () => {
  const w = await workspace({ withWorkbench: false });
  try {
    await w.flush();
    for (const [tool, kind] of [["jpeg-structure", "jpeg"], ["pixel-domain", "pixel"]]) {
      w.state.chooseTool(tool);w.draw();
      w.state.openReceipt(w.view.sources[1][kind].receipt.id, w.view.receipt.id);let tree = w.draw();
      assert.equal(w.state.evidenceId, w.view.evidence[1].id);
      assertInspector(w, tree, w.view.sources[1][kind].receipt, w.view.evidence[1]);
      w.state.openReceipt(w.view.sources[0][kind].receipt.id);tree = w.draw();
      assert.equal(w.state.evidenceId, w.view.evidence[0].id);
      assertInspector(w, tree, w.view.sources[0][kind].receipt, w.view.evidence[0]);
    }
    assert.equal(w.calls.filter(call => call.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});

test("accepted F7.2 and F7.3 source selection remains read-only without an F8.1 owner relationship", async () => {
  const legacy = continuityView(), w = await workspace({ withWorkbench: false, legacy });
  try {
    await w.flush();
    for (const [tool, receipt] of [["video-inspection", legacy.parent.receipt], ["visual-continuity", legacy.receipt]]) {
      w.state.chooseTool(tool);w.draw();w.state.openReceipt(receipt.id, captureResidualId(999));const tree = w.draw();
      assert.equal(w.state.evidenceId, legacy.evidence.id);assert.equal(w.state.selectedReceipt, receipt.id);
      assertInspector(w, tree, receipt, legacy.evidence);
    }
    assert.equal(w.calls.filter(call => call.init.method === "POST").length, 0);
  } finally { w.dispose(); }
});
