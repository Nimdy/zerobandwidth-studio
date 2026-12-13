import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { lineageDetail, lineageRecord, lineageProps, lineageId, lineageSha } from "./fixtures/known-lineage-ui-contract.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";
const moduleName = "@/components/rnd/forensics/known-lineage-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const writes = calls => calls.filter(c => c.init.method && c.init.method !== "GET");
const noMedia = tree => { assert.equal(renderedNodes(tree, n => ["img", "audio", "video", "canvas", "iframe", "script", "object", "embed"].includes(n.type)).length, 0); assert.equal(renderedNodes(tree, n => n.props.dangerouslySetInnerHTML).length, 0); };
const listUrl = d => `/api/forensics/cases/${d.case.id}/lineage`;
const selectedUrl = (d, r) => `${listUrl(d)}?declarationId=${r.event.id}`;
const verified = r => ({ ...structuredClone(r), verification: "SELECTED_ARTIFACTS_REVERIFIED" });
async function panel(props, fetcher) {
  const before = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return fetcher(String(url), init); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  const draw = () => runtime.render(module.KnownLineageWorkbench, props);
  return { runtime, module, calls, draw, flush: async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = before; } };
}
const regular = (detail, records) => async url => {
  if (url === listUrl(detail)) return Response.json({ lineages: records });
  const r = records.find(r => url === selectedUrl(detail, r));
  if (r) return Response.json({ lineage: verified(r) });
  throw Error(`Unexpected request ${url}`);
};
function change(tree, label, value) { control(tree, label).props.onChange({ target: { value } }); }
async function select(p, record) { const tree = await p.flush(); await clickRendered(control(tree, `Select lineage declaration ${record.event.id}`)); return p.flush(); }

test("metadata list reads no originals and selected declaration explicitly verifies only its exact acquired endpoints", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail), p = await panel(lineageProps(detail), regular(detail, [record]));
  try { let tree = await p.flush(); assert.deepEqual(p.calls.map(c => c.url), [listUrl(detail)]); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Selected verified lineage declaration").length, 0); noMedia(tree);
    tree = await select(p, record); assert.equal(p.calls[1].url, selectedUrl(detail, record)); assert.match(text(control(tree, "Selected verified lineage declaration")), /SELECTED_ARTIFACTS_REVERIFIED/);
    assert.match(text(tree), /DIFFERENT_SHA256_OR_LENGTH/); assert.match(text(tree), /Actual external execution UNKNOWN/); assert.match(text(tree), /Shared origin UNKNOWN/); assert.equal(writes(p.calls).length, 0); noMedia(tree);
  } finally { p.dispose(); }
});

test("one explicit UNKNOWN declaration submits only the exact acquired refs and does not admit an analyzer", async () => {
  const detail = lineageDetail(), props = lineageProps(detail); let release, posted = null, created = null;
  const p = await panel(props, async (url, init) => {
    if (init.method === "POST") { posted = JSON.parse(init.body); created = lineageRecord(detail, { note: posted.note }); return new Promise(resolve => { release = () => resolve(Response.json({ lineage: verified(created) }, { status: 201 })); }); }
    if (url === listUrl(detail)) return Response.json({ lineages: created ? [created] : [] });
    if (created && url === selectedUrl(detail, created)) return Response.json({ lineage: verified(created) });
    throw Error(url);
  });
  try { let tree = await p.flush(); change(tree, "Lineage analyst note", "Relationship not supplied; inspect both retained originals."); tree = p.draw(); const button = renderedButton(tree, "Append lineage declaration"), a = button.props.onClick(), b = button.props.onClick();
    assert.deepEqual(posted, { source: { evidenceId: detail.evidence[0].id, artifact: detail.evidence[0].original }, target: { evidenceId: detail.evidence[1].id, artifact: detail.evidence[1].original }, operation: null, manifest: null, note: "Relationship not supplied; inspect both retained originals.", supersedes: null });
    assert.equal(writes(p.calls).length, 1); assert.equal(writes(p.calls)[0].url, listUrl(detail)); release(); await Promise.all([a, b]); tree = await p.flush(); assert.match(text(tree), /Declaration appended/); assert.ok(p.calls.every(c => !c.url.includes("/experiments"))); noMedia(tree);
  } finally { p.dispose(); }
});

test("declared operation and an already acquired JSON manifest remain inert exact documentation refs", async () => {
  const detail = lineageDetail(); let body;
  const p = await panel(lineageProps(detail), async (url, init) => {
    if (init.method === "POST") { body = JSON.parse(init.body); return Response.json({ error: "Deliberate server documentation refusal" }, { status: 409 }); }
    return Response.json({ lineages: [] });
  });
  try { let tree = await p.flush(); change(tree, "Lineage operation knowledge", "DECLARED"); tree = p.draw();
    change(tree, "Lineage declared operation name", "<tool> controlled conversion"); change(tree, "Lineage declared tool", "$(untrusted-tool)"); change(tree, "Lineage declared tool version", "1.0"); change(tree, "Lineage declared description", "A supplied declaration only; no command is executed."); change(tree, "Lineage acquired JSON manifest", detail.evidence[2].id); tree = p.draw();
    await clickRendered(renderedButton(tree, "Append lineage declaration")); assert.deepEqual(body.manifest, { evidenceId: detail.evidence[2].id, artifact: detail.evidence[2].original });
    assert.deepEqual(body.operation, { name: "<tool> controlled conversion", tool: "$(untrusted-tool)", toolVersion: "1.0", description: "A supplied declaration only; no command is executed." }); assert.equal(body.supersedes, null); assert.match(text(p.draw()), /Deliberate server documentation refusal/); assert.equal(writes(p.calls).length, 1); noMedia(p.draw());
  } finally { p.dispose(); }
});

test("equal stored bytes remain separate acquisitions with UNKNOWN copying origin and execution", async () => {
  const detail = lineageDetail(); detail.evidence[1].original = { ...detail.evidence[1].original, sha256: detail.evidence[0].original.sha256, byteLength: detail.evidence[0].original.byteLength, objectKey: detail.evidence[0].original.objectKey };
  const record = lineageRecord(detail), p = await panel(lineageProps(detail), regular(detail, [record]));
  try { const tree = await select(p, record); assert.notEqual(record.declaration.source.evidenceId, record.declaration.target.evidenceId); assert.match(text(tree), /SAME_SHA256_AND_LENGTH/); assert.deepEqual(record.declaration.inferences, { sharedOrigin: "UNKNOWN", transformationExecuted: "UNKNOWN", authenticity: "UNKNOWN" }); assert.match(text(tree), /Matching bytes or compatible measurements do not establish copying/); noMedia(tree); } finally { p.dispose(); }
});

test("selected manifest-backed documentation is distinct from byte identity and unverified authorship", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail, { support: "DOCUMENTED_DECLARATION" }), p = await panel(lineageProps(detail), regular(detail, [record]));
  try { const tree = await select(p, record); assert.match(text(control(tree, "Selected verified lineage declaration")), /DOCUMENTED_DECLARATION/); assert.match(text(tree), /authorship remains unverified/); assert.match(text(tree), /Supplied JSON documentation; authorship and external execution remain UNKNOWN/); noMedia(tree); } finally { p.dispose(); }
});

test("append-only correction locks ordered endpoints and preserves the superseded declaration", async () => {
  const detail = lineageDetail(), old = lineageRecord(detail, { support: "ANALYST_DECLARATION" }), original = JSON.stringify(old); let records = [old], correction = null, body;
  const p = await panel(lineageProps(detail), async (url, init) => {
    if (init.method === "POST") { body = JSON.parse(init.body); correction = lineageRecord(detail, { id: 501, support: "ANALYST_DECLARATION", supersedes: old.event.id, note: body.note }); records = [{ ...old, status: "SUPERSEDED", supersededBy: [correction.event.id] }, correction]; return Response.json({ lineage: verified(correction) }, { status: 201 }); }
    if (url === listUrl(detail)) return Response.json({ lineages: records });
    const r = records.find(r => url === selectedUrl(detail, r)); if (r) return Response.json({ lineage: verified(r) }); throw Error(url);
  });
  try { let tree = await select(p, old); await clickRendered(renderedButton(tree, "Correct selected declaration")); tree = p.draw(); assert.equal(control(tree, "Lineage source acquisition").props.disabled, true); assert.equal(control(tree, "Lineage target acquisition").props.disabled, true);
    change(tree, "Lineage analyst note", "Corrected supplied documentation; outcomes remain UNKNOWN."); await clickRendered(renderedButton(p.draw(), "Append corrected declaration")); tree = await p.flush();
    assert.equal(body.supersedes, old.event.id); assert.deepEqual(body.source, old.declaration.source); assert.deepEqual(body.target, old.declaration.target); assert.equal(JSON.stringify(old), original); assert.equal(renderedNodes(tree, n => n.props["aria-label"]?.startsWith("Select lineage declaration ")).length, 2); assert.match(text(tree), /SUPERSEDED/); assert.equal(writes(p.calls).length, 1);
  } finally { p.dispose(); }
});

test("export is an explicit verified declaration selection anchored to a real existing endpoint receipt", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail), props = lineageProps(detail), exports = []; props.onExport = async (...args) => exports.push(args);
  const p = await panel(props, regular(detail, [record]));
  try { let tree = await select(p, record); control(tree, "Include lineage original bytes in export").props.onChange({ target: { checked: true } }); tree = p.draw();
    await clickRendered(renderedButton(tree, "Export selected declaration and receipt")); assert.equal(exports.length, 1); assert.equal(exports[0][0].id, detail.receipts[0].id); assert.deepEqual(exports[0][1], { includeOriginals: true, knownTransformationIds: [record.event.id] }); assert.deepEqual(exports[0][0].inputs, detail.receipts[0].inputs); assert.equal(writes(p.calls).length, 0);
  } finally { p.dispose(); }
});

test("wrong case acquired pins selected verification or retained declaration identity refuse actions", async () => {
  const mutations = [v => { v.event.caseId = lineageId(999); }, v => { v.declaration.source.artifact.sha256 = lineageSha("f"); }, v => { v.verification = "METADATA_ONLY"; }, v => { v.eventSha256 = lineageSha("f"); }, v => { v.declaration.inferences.sharedOrigin = "KNOWN"; }];
  for (const [index, mutate] of mutations.entries()) {
    const detail = lineageDetail(), good = lineageRecord(detail), wrong = JSON.parse(JSON.stringify(verified(good))); mutate(wrong);
    const p = await panel(lineageProps(detail), async url => Response.json(url === listUrl(detail) ? { lineages: [good] } : { lineage: wrong }));
    try { const tree = await select(p, good); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length, `mutation${index}`); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Selected verified lineage declaration").length, 0); assert.equal(writes(p.calls).length, 0); noMedia(tree); } finally { p.dispose(); }
  }
});

test("closed pending duplicate-endpoint and absent-anchor states cannot write a declaration or fabricate an export", async () => {
  for (const alter of [p => { p.detail.case.status = "closed"; }, p => { p.pending = true; }]) {
    const props = lineageProps(); alter(props); const p = await panel(props, async () => Response.json({ lineages: [] }));
    try { const tree = await p.flush(); assert.equal(renderedButton(tree, "Append lineage declaration").props.disabled, true); assert.equal(writes(p.calls).length, 0); } finally { p.dispose(); }
  }
  const detail = lineageDetail(), record = lineageRecord(detail); detail.receipts = []; detail.experiments = []; const p = await panel(lineageProps(detail), regular(detail, [record]));
  try { let tree = await p.flush(); change(tree, "Lineage target acquisition", detail.evidence[0].id); assert.equal(renderedButton(p.draw(), "Append lineage declaration").props.disabled, true); tree = await select(p, record); assert.equal(renderedButton(tree, "Export selected declaration and receipt").props.disabled, true); assert.match(text(tree), /No existing endpoint receipt/); } finally { p.dispose(); }
});

test("existing receipt observation and compatible-revision navigation expose exact IDs without analyzer admission", async () => {
  const detail = lineageDetail(), props = lineageProps(detail), opened = [], analyzed = [], compared = []; props.onViewReceipt = id => opened.push(id); props.onAnalyzeEvidence = (...args) => analyzed.push(args); props.onCompareReceipts = (...args) => compared.push(args);
  const p = await panel(props, async () => Response.json({ lineages: [] }));
  try { const tree = await p.flush(); await clickRendered(renderedButton(tree, `Open source receipt ${detail.receipts[0].id.slice(0,8)}`)); await clickRendered(renderedButton(tree, "Inspect recorded target audio-inspection")); await clickRendered(renderedButton(tree, "Open recorded audio-inspection comparison")); assert.deepEqual(opened, [detail.receipts[0].id]); assert.deepEqual(analyzed, [[detail.evidence[1].id, "audio-inspection", detail.receipts[1].id]]); assert.deepEqual(compared, [[detail.evidence[0].id, detail.receipts[0].id, detail.receipts[1].id, "audio-inspection"]]); assert.match(text(tree), /8192/); assert.match(text(tree), /outsideSelection/); assert.equal(writes(p.calls).length, 0); noMedia(tree); } finally { p.dispose(); }
});

test("hostile supplied text is inert React content and never an image HTML URL or execution path", async () => {
  const detail = lineageDetail(), hostile = '<img src="https://hostile.invalid/x" onerror="run()"><script>run()</script>', record = lineageRecord(detail, { support: "ANALYST_DECLARATION", note: hostile, operationDescription: hostile });
  const p = await panel(lineageProps(detail), regular(detail, [record]));
  try { const tree = await select(p, record); assert.ok(text(tree).includes(hostile)); noMedia(tree); assert.ok(p.calls.every(c => c.url.startsWith(`/api/forensics/cases/${detail.case.id}/lineage`))); assert.equal(writes(p.calls).length, 0); } finally { p.dispose(); }
});

test("case change aborts a selected byte-verification read and cannot expose its stale export action", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail), props = lineageProps(detail); let release;
  const p = await panel(props, async url => url === listUrl(detail) ? Response.json({ lineages: [record] }) : url === selectedUrl(detail, record) ? new Promise(resolve => { release = resolve; }) : Response.json({ lineages: [] }));
  try { let tree = await p.flush(); await clickRendered(control(tree, `Select lineage declaration ${record.event.id}`)); await p.flush(); const request = p.calls.find(c => c.url === selectedUrl(detail, record)); assert.ok(request);
    props.detail = { ...lineageDetail(), case: { ...detail.case, id: lineageId(999) }, evidence: [], receipts: [], experiments: [] }; props.evidenceId = ""; tree = await p.flush(); assert.equal(request.init.signal.aborted, true); release(Response.json({ lineage: verified(record) })); await p.runtime.flushEffects(); tree = p.draw(); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Selected verified lineage declaration").length, 0); assert.equal(writes(p.calls).length, 0);
  } finally { p.dispose(); }
});

test("the real Lineage task preserves drafts and navigates source-bound historical receipts without writes", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail), previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: false, reason: "Native backend intentionally unavailable" }, analyzers: [{ id: "audio-inspection", label: "Audio", description: "Bounded recorded audio", available: false, reason: "Native backend unavailable", resources: {}, capabilities: {}, defaultParameters: {} }] });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    return regular(detail, [record])(String(url));
  };
  const workspaceModule = "@/components/rnd/forensics/forensics-workspace", runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [workspaceModule, moduleName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"] });
  try {
    const { ForensicsWorkspace } = await runtime.load(workspaceModule), draw = () => runtime.render(ForensicsWorkspace, {}), flush = async () => { for (let i = 0; i < 7; i++) { draw(); await runtime.flushEffects(); } return draw(); };
    let tree = await flush(); const tab = label => renderedButton(control(draw(), "Investigation workspace"), label);
    await clickRendered(tab("Lineage")); tree = await flush(); assert.equal(control(tree, "Supplied transformation lineage workbench").type, "section");
    change(tree, "Lineage analyst note", "Retain this draft while acquiring supplied documentation.");
    await clickRendered(renderedButton(draw(), "Acquire a supplied manifest in Evidence")); tree = await flush(); assert.equal(renderedButton(control(tree, "Investigation workspace"), "Evidence").props["aria-selected"], true);
    await clickRendered(tab("Lineage")); tree = await flush(); assert.equal(control(tree, "Lineage analyst note").props.value, "Retain this draft while acquiring supplied documentation.");
    await clickRendered(renderedButton(tree, "Inspect recorded target audio-inspection")); tree = await flush(); assert.equal(tree.props["data-evidence-id"], detail.evidence[1].id); assert.equal(control(tree, "Sealed receipt").props.value, detail.receipts[1].id); assert.equal(renderedButton(control(tree, "Investigation workspace"), "Analyze").props["aria-selected"], true);
    assert.equal(writes(calls).length, 0); assert.ok(calls.every(c => !c.url.includes("/experiments")));
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

test("selected declaration observations follow its exact pair while a different form draft is retained", async () => {
  const detail = lineageDetail(), record = lineageRecord(detail, { targetIndex: 2 }), p = await panel(lineageProps(detail), regular(detail, [record]));
  try {
    let tree = await p.flush(); assert.equal(control(tree, "Lineage target acquisition").props.value, detail.evidence[1].id);
    assert.equal(control(tree, "Existing endpoint observations").props["data-context"], "unsaved-draft");
    assert.equal(renderedNodes(control(tree, "Existing endpoint observations"), n => n.type === "button" && text(n).includes(`Open target receipt ${detail.receipts[1].id.slice(0,8)}`)).length, 1);
    tree = await select(p, record);
    assert.equal(control(tree, "Lineage target acquisition").props.value, detail.evidence[1].id, "selection preserves the unsaved target draft");
    const observations = control(tree, "Existing endpoint observations");
    assert.equal(observations.props["data-context"], "selected-declaration"); assert.equal(observations.props["data-source-evidence-id"], record.declaration.source.evidenceId); assert.equal(observations.props["data-target-evidence-id"], record.declaration.target.evidenceId);
    assert.match(text(observations), /Target recorded inspections · supplied-transformation.json/);
    assert.equal(renderedNodes(observations, n => n.type === "button" && text(n).includes(`Open target receipt ${detail.receipts[1].id.slice(0,8)}`)).length, 0, "unsaved target observations must not appear under the selected declaration");
    assert.equal(renderedNodes(observations, n => n.type === "button" && text(n).includes("Open recorded audio-inspection comparison")).length, 0);
    assert.equal(writes(p.calls).length, 0); noMedia(tree);
  } finally { p.dispose(); }
});
