import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { inspectionView, inspectionId as id, inspectionSha as sha } from "./fixtures/video-inspection-contract.mjs";
import { VIDEO_NAVIGATION_LIMITS, VIDEO_NAVIGATION_POLICY, VIDEO_NAVIGATION_ORDINAL_BASIS } from "@/lib/forensics/video-navigation-types";

const navigation = "@/components/rnd/forensics/video-navigation-workbench";
const inspection = "@/components/rnd/forensics/video-inspection-workbench";
const workspaceName = "@/components/rnd/forensics/forensics-workspace";
const clientModules = [navigation, inspection, workspaceName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-panels", "@/components/rnd/forensics/analyst-primitives"];
import { navigationView, detailFor, analyzers } from "./fixtures/video-navigation-view.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";
function visibleNodes(tree, predicate) { const found = []; function visit(node) { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== "object" || node.props.hidden === true) return; if (predicate(node)) found.push(node); visit(node.props.children); } visit(tree); return found; }
function control(tree, label) { const found = visibleNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; }
const text = tree => renderedText(tree).replace(/\s+/g, " ");
const posts = calls => calls.filter(c => c.init.method && c.init.method !== "GET");
async function fetchBoundary(run, responder) { const previous = globalThis.fetch, calls = []; globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET", `Unexpected mutation ${url}`); return responder(String(url), init); }; try { await run(calls); } finally { globalThis.fetch = previous; } }
async function panel(name, props) { const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules }); const module = await runtime.load(name === "ForensicsWorkspace" ? workspaceName : name === "VideoInspectionWorkbench" ? inspection : navigation); const render = () => runtime.render(module[name], props); return { runtime, module, props, render, async flush() { for (let i = 0; i < 6; i++) { render(); await runtime.flushEffects(); } return render(); } }; }
function navigationProps(view = navigationView()) { return { detail: detailFor(view), evidenceId: view.evidence.id, analyzers: analyzers(), refresh: async () => {}, onViewReceipt() {}, onStageInspection() {} }; }

test("the actual navigation surface shows only the exact governed MP4 and never promotes browser time to a native selection", async () => {
  const view = navigationView(); await fetchBoundary(async calls => {
    const staged = [], props = navigationProps(view); props.onStageInspection = value => staged.push(value);
    const p = await panel("VideoNavigationWorkbench", props); let tree = await p.flush();
    const display = control(tree, "Governed MP4 display derivative"); assert.equal(display.type, "video"); assert.equal(display.props.src, view.display.url); assert.equal(display.props.preload, "metadata"); assert.equal(display.props.autoPlay, undefined);
    display.props.onTimeUpdate({ currentTarget: { currentTime: 12 } }); tree = p.render();
    assert.equal(control(tree, "Provisional source index ordinal").props.value, 0, "a browser clock update cannot silently select a source frame");
    assert.match(text(tree), /browser clock, not native frame identity/i); assert.match(text(tree), /UNKNOWN until F7.2/); assert.equal(posts(calls).length, 0); assert.deepEqual(staged, []);
    control(tree, "Provisional source index ordinal").props.onChange({ target: { value: "300" } }); control(p.render(), "Native inspection frame count").props.onChange({ target: { value: "2" } }); tree = p.render();
    await clickRendered(renderedButton(tree, "Stage F7.2 native inspection window")); assert.equal(staged.length, 1); assert.deepEqual(staged[0].parameters, { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 300, frameCount: 2 });
    assert.equal(staged[0].navigationReceiptId, view.receipt.id); assert.equal(staged[0].sourceSha256, view.evidence.original.sha256); assert.equal(staged[0].indexArtifactSha256, view.report.indexes.source.sha256); assert.equal(posts(calls).length, 0);
    control(tree, "Provisional source index ordinal").props.onChange({ target: { value: "399" } }); tree = p.render(); assert.equal(renderedButton(tree, "Stage F7.2 native inspection window").props.disabled, true, "an incomplete requested interval must not be substituted");
    p.runtime.dispose();
  }, () => Response.json(view));
});

test("ordinary Evidence → Analyze → later index → Stage changes the visible accepted F7.2 form and submits no job", async () => {
  const view = navigationView(), detail = detailFor(view);
  await fetchBoundary(async calls => {
    const p = await panel("ForensicsWorkspace", {}); let tree = await p.flush();
    const tabs = control(tree, "Investigation workspace"); await clickRendered(renderedButton(tabs, "Evidence")); tree = await p.flush();
    await clickRendered(renderedButton(control(tree, "Primary investigation"), "Analyze →")); tree = await p.flush();
    assert.equal(control(tree, "Choose analyzer").props.value, "video-navigation");
    control(tree, "Provisional source index ordinal").props.onChange({ target: { value: "300" } }); tree = p.render();
    control(tree, "Native inspection frame count").props.onChange({ target: { value: "2" } }); tree = p.render();
    await clickRendered(renderedButton(control(tree, "Governed video navigation"), "Stage F7.2 native inspection window")); tree = await p.flush();
    assert.equal(control(tree, "Choose analyzer").props.value, "video-inspection"); assert.equal(control(tree, "First output ordinal").props.value, "300"); assert.equal(control(tree, "Requested frame count").props.value, "2");
    assert.match(text(tree), /No inspection submitted/); assert.match(text(tree), /independently verifies the actual native interval/); assert.equal(posts(calls).length, 0);
    // The consumed stage is not reapplied when the analyst changes the existing form.
    control(tree, "First output ordinal").props.onChange({ target: { value: "302" } }); tree = await p.flush(); assert.equal(control(tree, "First output ordinal").props.value, "302"); assert.equal(posts(calls).length, 0);
    p.runtime.dispose();
  }, url => {
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers: analyzers() });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    if (url === `/api/forensics/video-navigation/${view.receipt.id}?caseId=${detail.case.id}`) return Response.json(view);
    throw Error(`Unexpected UI read ${url}`);
  });
});

test("an old native registry reports navigation unavailable accurately while retained navigation stays readable", async () => {
  const view = navigationView(); await fetchBoundary(async calls => {
    const props = navigationProps(view); props.analyzers = props.analyzers.filter(a => a.id !== "video-navigation");
    const p = await panel("VideoNavigationWorkbench", props), tree = await p.flush();
    assert.equal(renderedButton(tree, "Prepare governed video navigation").props.disabled, true); assert.match(text(tree), /does not advertise video-navigation\/v1/); assert.equal(control(tree, "Governed MP4 display derivative").props.src, view.display.url); assert.equal(posts(calls).length, 0); p.runtime.dispose();
    props.analyzers = [{ ...analyzers()[0], available: false, reason: "Native implementation identity differs from admitted revision" }];
    const other = await panel("VideoNavigationWorkbench", props), unavailable = await other.flush(); assert.match(text(unavailable), /Native implementation identity differs from admitted revision/); assert.equal(renderedButton(unavailable, "Prepare governed video navigation").props.disabled, true); other.runtime.dispose();
  }, () => Response.json(view));
});

test("the MP4 URL guard rejects cross-case, cross-receipt, original-role and substituted adopted output identities", async () => {
  const view = navigationView(), p = await panel("VideoNavigationWorkbench", navigationProps(view));
  try {
    const guard = p.module.videoNavigationDisplayUrl; assert.equal(guard(view), view.display.url);
    for (const mutate of [v => { v.display.url = "https://example.invalid/display.mp4"; }, v => { v.display.url = v.display.url.replace(v.evidence.caseId, id(999)); }, v => { v.display.url = v.display.url.replace(v.receipt.id, id(998)); }, v => { v.display.artifact.storage = "originals"; }, v => { v.display.artifact.role = "encoded-original"; }, v => { v.display.artifact.sha256 = sha("9"); }, v => { v.receipt.outputs = []; }, v => { v.receipt.caseId = id(997); }]) { const wrong = structuredClone(view); mutate(wrong); assert.equal(guard(wrong), null); }
  } finally { p.runtime.dispose(); }
});

test("a source switch aborts pending navigation readback and cannot display or stage the old source", async () => {
  const view = navigationView(); let release;
  await fetchBoundary(async calls => {
    const props = navigationProps(view), p = await panel("VideoNavigationWorkbench", props); await p.flush();
    const newer = { ...view.evidence, id: id(91), originalFilename: "another-recording.mkv", original: { ...view.evidence.original, id: id(92), sha256: sha("7") } };
    props.detail = { ...props.detail, evidence: [...props.detail.evidence, newer] }; props.evidenceId = newer.id;
    let tree = await p.flush(); assert.equal(calls[0].init.signal.aborted, true); release(Response.json(view)); await p.runtime.flushEffects(); tree = p.render();
    assert.equal(renderedNodes(tree, n => n.type === "video").length, 0); assert.equal(renderedNodes(tree, n => n.type === "button" && renderedText(n) === "Stage F7.2 native inspection window").length, 0); assert.equal(posts(calls).length, 0); p.runtime.dispose();
  }, () => new Promise(resolve => { release = resolve; }));
});

test("a staged window is refused for an explicit historical receipt or a substituted source, parent receipt or index", async () => {
  const view = navigationView(), native = inspectionView(); native.receipt.id = id(51); native.specification.id = id(52); native.receipt.experimentId = native.specification.id;
  const base = { detail: { ...detailFor(view), receipts: [view.receipt, native.receipt], experiments: [view.specification, native.specification] }, analyzers: analyzers(), evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {},
    stagedWindow: { token: "synthetic-stage-token", caseId: view.evidence.caseId, evidenceId: view.evidence.id, sourceSha256: view.evidence.original.sha256, navigationReceiptId: view.receipt.id, navigationReceiptSha256: view.receipt.receiptSha256, indexArtifactSha256: view.report.indexes.source.sha256, indexOrdinal: 300, parameters: { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 300, frameCount: 2 } } };
  await fetchBoundary(async calls => {
    for (const mutate of [p => { p.selectedReceiptId = native.receipt.id; }, p => { p.stagedWindow.caseId = id(99); }, p => { p.stagedWindow.sourceSha256 = sha("9"); }, p => { p.stagedWindow.navigationReceiptSha256 = sha("9"); }, p => { p.stagedWindow.indexArtifactSha256 = sha("9"); }, p => { p.stagedWindow.parameters.startOrdinal = 301; }]) {
      const props = structuredClone({ ...base, refresh: undefined, onViewReceipt: undefined }); props.refresh = async () => {}; props.onViewReceipt = () => {}; mutate(props);
      const p = await panel("VideoInspectionWorkbench", props), tree = await p.flush(); assert.equal(control(tree, "First output ordinal").props.value, "0"); assert.doesNotMatch(text(tree), /Provisional navigation request staged/); p.runtime.dispose();
    }
    assert.equal(posts(calls).length, 0);
  }, () => Response.json(native));
});

// #62: the Prepare control is classified LIVE in the control registry; this drives the actual button.
test("the governed video navigation preparation admits its exact stream policy once through the workspace admission", async () => {
  const view = navigationView(); await fetchBoundary(async calls => {
    const admitted = [], props = navigationProps(view); let release;
    props.onRunInspection = (analyzerId, parameters) => { admitted.push([analyzerId, parameters]); return new Promise(resolve => { release = resolve; }); };
    const p = await panel("VideoNavigationWorkbench", props); let tree = await p.flush();
    assert.deepEqual(admitted, [], "mounting and reading the recorded navigation admit nothing");
    control(tree, "Navigation stream index").props.onChange({ target: { value: "x" } }); tree = p.render();
    assert.equal(renderedButton(tree, "Prepare governed video navigation").props.disabled, true, "an invalid stream draft cannot be admitted");
    control(tree, "Navigation stream index").props.onChange({ target: { value: "0" } }); tree = p.render();
    const prepare = renderedButton(tree, "Prepare governed video navigation"); assert.equal(prepare.props.disabled, false);
    prepare.props.onClick(); prepare.props.onClick();
    assert.deepEqual(admitted, [["video-navigation", { ...VIDEO_NAVIGATION_POLICY, streamIndex: 0 }]], "one admission despite double activation");
    release(); await p.flush();
    assert.match(text(p.render()), /One ordinary CPU navigation preparation admitted/);
    assert.equal(posts(calls).length, 0, "the workspace admission owns the request; the workbench sends none of its own");
    p.runtime.dispose();
  }, () => Response.json(view));
});
