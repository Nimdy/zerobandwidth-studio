import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const moduleName = "@/components/rnd/forensics/forensics-workspace";
const clientModules = [moduleName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels", "@/components/rnd/forensics/spatial-viewer", "@/components/rnd/forensics/artifact-created-notice"];
const labelled = (tree, label) => {
  const matches = renderedNodes(tree, node => node.props["aria-label"] === label);
  assert.equal(matches.length, 1, `expected one ${label}`); return matches[0];
};
const workspaceTab = (tree, label) => renderedButton(labelled(tree, "Investigation workspace"), label);
const caseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const evidenceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const attemptId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const receiptId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const fixture = () => ({
  case: { id: caseId, title: "Mounted forensic case", status: "open", createdAt: "2026-09-30T00:00:00.000Z" },
  evidence: [{ id: evidenceId, originalFilename: "opaque.jpg", declaredMime: "image/jpeg", receivedAt: "2026-09-30T00:00:00.000Z", original: { id: "original", sha256: "a".repeat(64), byteLength: 8 } }],
  experiments: [{ id: "experiment", analyzer: { id: "metadata" }, inputs: [{ evidenceId }] }],
  attempts: [{ id: attemptId, experimentId: "experiment", status: "running", updatedAt: "2026-09-30T00:00:00.000Z" }],
  receipts: [{ id: receiptId, attemptId: "earlier", analyzer: { id: "container" }, inputs: [{ id: "original" }], outputs: [], findings: [], limitations: [], completion: "failed", sealedAt: "2026-09-30T00:00:00.000Z", receiptSha256: "d".repeat(64) }],
  audit: [{ id: "note-1", at: "2026-09-30T00:00:00.000Z", kind: "human-note", details: { note: "Earlier opinion" } }],
  acquisitions: [{ id: "pending", state: "receiving", receivedAt: "2026-09-30T00:00:00.000Z", error: null }],
});

const EXPORT_ID = "00000000-0000-4000-8000-0000000000e1";
test("Forensics workspace submits exact evidence and explicit inspection, cancel, note, recovery and export intent", async () => {
  const oldFetch = globalThis.fetch, oldDocument = globalThis.document;
  const calls = [], downloads = [], detail = fixture();
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href); } }) };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === "/api/forensics/cases" && init.method === "POST") return Response.json({ case: detail.case });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers: [{ id: "container", label: "Container", available: true, defaultParameters: { maxPackets: 256 }, resources: {}, capabilities: {} }] });
    if (url === `/api/forensics/cases/${caseId}`) return Response.json(detail);
    // The export route's real response shape: the sealed record carries its own id, size and originals setting.
    if (url === "/api/forensics/exports") { const body = JSON.parse(init.body); return Response.json({ exportId: EXPORT_ID, record: { id: EXPORT_ID, receiptId: body.receiptId, sha256: "e".repeat(64), byteLength: 4096, includeOriginals: body.includeOriginals } }); }
    if (url === "/api/forensics/recovery") return Response.json({ acquisitions: [] });
    if (url.startsWith("/api/forensics/compare?")) return Response.json({ sameInputs: true, sameSpecification: false, rows: [], limitations: [] });
    return Response.json({});
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(moduleName);
    const draw = () => runtime.render(ForensicsWorkspace, {});
    const flush = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); } };
    await flush(); assert.ok(calls.every(call => !call.init.method), "mount is read-only");
    await clickRendered(renderedButton(draw(), "New case"));
    renderedNodes(draw(), n => n.props?.id === "forensic-case-title")[0].props.onChange({ target: { value: "Exact title" } });
    renderedNodes(draw(), n => n.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
    assert.equal(JSON.parse(calls.find(call => call.url === "/api/forensics/cases" && call.init.method === "POST").init.body).title, "Exact title");
    const opaque = new File([new Uint8Array([0, 255, 34])], "not-an-image.jpg", { type: "image/jpeg" });
    renderedNodes(draw(), n => n.props?.type === "file")[0].props.onChange({ target: { files: [opaque], value: "picked" } }); await flush();
    const upload = calls.find(call => call.url.endsWith("/evidence"));
    assert.equal(upload.init.body, opaque, "the original File object is sent without parsing or a proxy");
    assert.equal(upload.init.headers["x-forensic-filename"], "not-an-image.jpg");
    assert.equal(renderedNodes(draw(), n => n.type === "img" || n.type === "video").length, 0, "no evidence preview before immutable acquisition");
    await clickRendered(workspaceTab(draw(), "Analyze")); await flush();
    const parameters = labelled(draw(), "Inspection parameters");
    parameters.props.onChange({ target: { value: '{"maxPackets":17}' } });
    await clickRendered(renderedButton(draw(), "Run inspection")); await flush();
    const admission = JSON.parse(calls.find(call => call.url === "/api/forensics/experiments").init.body);
    assert.deepEqual({ ...admission, idempotencyKey: "generated" }, { caseId, evidenceId, analyzerId: "container", parameters: { maxPackets: 17 }, idempotencyKey: "generated" });
    assert.match(admission.idempotencyKey, /^[0-9a-f-]{36}$/);
    await clickRendered(workspaceTab(draw(), "History")); await flush();
    await clickRendered(renderedButton(draw(), "Stop inspection")); await flush();
    assert.ok(calls.some(call => call.url === `/api/forensics/attempts/${attemptId}/cancel` && call.init.body === "{}"));
    labelled(draw(), "History view").props.onChange({ target: { value: "audit" } });
    const note = labelled(draw(), "New analyst note");
    note.props.onChange({ target: { value: "A revised observation" } });
    renderedNodes(draw(), n => n.type === "select" && renderedNodes(n, option => option.type === "option" && option.props.value === "note-1").length === 1)[0].props.onChange({ target: { value: "note-1" } });
    renderedNodes(draw(), n => n.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush();
    assert.deepEqual(JSON.parse(calls.find(call => call.url.endsWith("/notes")).init.body), { note: "A revised observation", supersedes: "note-1" });
    await clickRendered(workspaceTab(draw(), "Evidence")); await flush();
    await clickRendered(renderedButton(draw(), "Recover interrupted acquisitions")); await flush();
    assert.ok(calls.some(call => call.url === "/api/forensics/recovery" && call.init.method === "POST"));
    await clickRendered(renderedButton(draw(), "Export evidence bundle")); await flush();
    assert.deepEqual(JSON.parse(calls.filter(call => call.url === "/api/forensics/exports").at(-1).init.body), { receiptId, includeOriginals: false });
    renderedNodes(draw(), n => n.props?.type === "checkbox")[0].props.onChange({ target: { checked: true } });
    await clickRendered(renderedButton(draw(), "Export evidence bundle")); await flush();
    assert.equal(JSON.parse(calls.filter(call => call.url === "/api/forensics/exports").at(-1).init.body).includeOriginals, true);
    assert.deepEqual(downloads, [`/api/forensics/exports/${EXPORT_ID}`, `/api/forensics/exports/${EXPORT_ID}`]);
    assert.match(renderedText(draw()), /eeeeeeeeeeeeeeeeeeee/); assert.match(renderedText(draw()), /Original media\s*Included/);
    await clickRendered(workspaceTab(draw(), "Compare")); await flush();
    labelled(draw(), "Receipt A").props.onChange({ target: { value: receiptId } }); labelled(draw(), "Receipt B").props.onChange({ target: { value: receiptId } });
    const comparePanel = labelled(draw(), "Primary investigation");
    await clickRendered(renderedNodes(comparePanel, node => node.type === "button" && node.props.role !== "tab" && renderedText(node).trim() === "Compare")[0]); await flush();
    assert.ok(calls.some(call => call.url === `/api/forensics/compare?a=${receiptId}&b=${receiptId}`));
  } finally { runtime.dispose(); globalThis.fetch = oldFetch; globalThis.document = oldDocument; }
});

test("historical F5 receipts disclose unqualified research with the service down while preserving raw findings and exports", async () => {
  const oldFetch = globalThis.fetch, oldDocument = globalThis.document, calls = [], detail = fixture();
  const research = ["spatial-dataset", "gaussian-train", "spatial-render", "spatial-evaluate", "scene-consistency", "spatial-runtime-probe", "oracle-init-validate", "oracle-scale-validate", "oracle-orient-validate"];
  const foundation = ["container", "scene-geometry", "arc-analysis"];
  detail.receipts = [...research, ...foundation].map((id, index) => ({
    ...detail.receipts[0], id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`, analyzer: { id }, completion: index === 0 ? "failed" : "complete",
    findings: [{ id: "retained-interpretation", kind: "inference", name: "Historical interpretation", value: { recordedStatus: "SUPPORTED", runtimeProof: "legacy-runtime-qualified", recipeId: "historical-recipe" }, unit: null, method: "Retained historical method", scope: { assumptions: ["Original historical assumption"] }, supportingEvidence: ["a".repeat(64)], contradictingEvidence: [], limitations: ["Original recorded limitation"] }],
  }));
  const originalReceipts = JSON.stringify(detail.receipts);
  globalThis.document = { createElement: () => ({ click() {} }) };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: false, reason: "Service intentionally unavailable" }, analyzers: [] });
    if (url === `/api/forensics/cases/${caseId}`) return Response.json(detail);
    if (url === "/api/forensics/exports") return Response.json({ exportId: "historical-export", record: { sha256: "e".repeat(64) } });
    throw new Error(`Unexpected request ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(moduleName), draw = () => runtime.render(ForensicsWorkspace, {});
    const flush = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } };
    await flush();
    await clickRendered(renderedButton(labelled(draw(), "Inspector detail"), "Receipt")); await flush();
    const receiptSection = tree => labelled(tree, "Receipts and derived artifacts");
    for (const selected of detail.receipts) {
      const section = receiptSection(draw()), selector = renderedNodes(section, node => node.type === "select")[0];
      selector.props.onChange({ target: { value: selected.id } });
      const tree = draw(), selectedSection = receiptSection(tree), notices = renderedNodes(labelled(tree, "Investigation inspector"), node => node.props["aria-label"] === "F5 research qualification status");
      assert.match(renderedText(tree), /Service intentionally unavailable/);
      assert.equal(notices.length, research.includes(selected.analyzer.id) ? 1 : 0, selected.analyzer.id);
      if (notices.length) {
        assert.match(renderedText(notices[0]), /F5 EXPERIMENTAL \/ UNQUALIFIED/);
        assert.match(renderedText(notices[0]), /GPU availability.*completed execution.*qualification/i);
        assert.match(renderedText(notices[0]), /physical truth.*authenticity/i);
      }
      const json = renderedNodes(selectedSection, node => node.type === "pre").map(renderedText);
      assert.ok(json.includes(JSON.stringify(selected, null, 2)), `${selected.analyzer.id}: original complete receipt`);
      assert.ok(json.some(value => value.trimEnd() === JSON.stringify(selected.findings[0].value, null, 2)), `${selected.analyzer.id}: original finding value`);
      assert.match(renderedText(selectedSection).replace(/\s+/g, " "), new RegExp(`${selected.completion} · 0 adopted outputs`));
      await clickRendered(renderedButton(labelled(tree, "Investigation inspector"), "Export evidence bundle"));
      const exported = calls.filter(call => call.url === "/api/forensics/exports").at(-1);
      assert.deepEqual(JSON.parse(exported.init.body), { receiptId: selected.id, includeOriginals: false });
    }
    assert.equal(JSON.stringify(detail.receipts), originalReceipts);
    assert.ok(calls.filter(call => call.init.method === "POST").every(call => call.url === "/api/forensics/exports"));
  } finally { runtime.dispose(); globalThis.fetch = oldFetch; globalThis.document = oldDocument; }
});
