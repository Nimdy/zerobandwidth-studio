import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const moduleName = "@/components/rnd/forensics/forensics-workspace";
const clientModules = [moduleName, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evidence = (n, filename, mime, byteLength) => ({ id: id(n), caseId: id(41), originalFilename: filename, declaredMime: mime,
  receivedAt: "2026-10-28T00:00:00.000Z", original: { id: id(n + 1000), sha256: String(n % 10).repeat(64), byteLength } });
const sourceJpeg = evidence(4101, "natural-photo.jpg", "image/jpeg", 188432);
const sourceAudio = evidence(4102, "recording.wav", "audio/wav", 96049562); // Displays as 91.6 MiB, within F10.1's 128 MiB input bound.
const sourceVideo = evidence(4103, "recording.mp4", "video/mp4", 18432100);
const sourceUnknown = evidence(4104, "opaque.bin", null, 511);
const sourceOversize = evidence(4105, "large-photo.jpg", "image/jpeg", 33554433);
const sourcePng = evidence(4106, "diagram.png", "image/png", 17200);
const definitions = [
  ["jpeg-structure", "JPEG structure", { version: "jpeg-structure/v1" }, 33554432],
  ["container", "Container & streams", { maxPackets: 256 }, 268435456],
  ["metadata", "Metadata", {}, 268435456],
  ["pixel-domain", "Pixel structure", { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }, 33554432],
  ["audio-inspection", "Native audio inspection", { version: "audio-inspection/v1", streamIndex: 0, startSample: 0, sampleCount: 8192, videoStreamIndex: null }, 134217728],
  ["video-inspection", "Investigator video timeline", { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 0, frameCount: 8 }, 134217728],
  ["video-timing", "Video Timing / Cadence", { version: "video-timing/v1", streamIndex: 0, startOrdinal: 0, frameCount: 16 }, 134217728],
];
const analyzers = definitions.map(([name, label, defaultParameters, maxInputBytes]) => ({ id: name, label, description: `${label} recorded observations`,
  available: true, reason: null, defaultParameters, resources: { gpu: false }, capabilities: { maxInputBytes } }));
function detailFor(n = 41, sources = [sourceJpeg, sourceAudio, sourceVideo, sourceUnknown, sourceOversize, sourcePng]) {
  return { case: { id: id(n), title: `Media guidance case ${n}`, status: "open", createdAt: n === 41 ? "2026-10-28T01:00:00.000Z" : "2026-10-28T00:00:00.000Z" },
    evidence: sources.map(source => ({ ...source, caseId: id(n) })), experiments: [], attempts: [], receipts: [], audit: [], acquisitions: [] };
}
const labelled = (tree, label) => {
  const found = renderedNodes(tree, node => node.props["aria-label"] === label);
  assert.equal(found.length, 1, `expected one ${label}`); return found[0];
};
const tab = (tree, label) => renderedButton(labelled(tree, "Investigation workspace"), label);
const guidance = tree => labelled(tree, "Source media guidance");
const writes = calls => calls.filter(({ init }) => init.method && !["GET", "HEAD"].includes(init.method));
function visibleNodes(tree, predicate) {
  const result = [];
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object" || node.props.hidden === true) return;
    if (predicate(node)) result.push(node);
    visit(node.props.children);
  }
  visit(tree); return result;
}
async function workspace(details = [detailFor()], available = analyzers, explicitWrite) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const name = String(url); calls.push({ url: name, init });
    const written = await explicitWrite?.(name, init);
    if (written) return written;
    assert.ok(!init.method || ["GET", "HEAD"].includes(init.method), `Navigation must not mutate ${name}`);
    if (name === "/api/forensics/cases") return Response.json({ cases: details.map(detail => detail.case) });
    if (name === "/api/forensics/analyzers") return Response.json({ service: { available: available.some(a => a.available), reason: null }, analyzers: available });
    const detail = details.find(detail => name === `/api/forensics/cases/${detail.case.id}`);
    if (detail) return Response.json(detail);
    throw new Error(`Unexpected media-guidance request ${name}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(moduleName), draw = () => runtime.render(ForensicsWorkspace, {});
    return { calls, draw, async flush() { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); },
      dispose() { runtime.dispose(); globalThis.fetch = previous; } };
  } catch (error) { runtime.dispose(); globalThis.fetch = previous; throw error; }
}
async function analyze(w, source) {
  await clickRendered(tab(w.draw(), "Evidence")); let tree = await w.flush();
  const rows = renderedNodes(labelled(tree, "Primary investigation"), node => node.type === "tr" && renderedNodes(node, child => child.props.title === source.originalFilename).length === 1);
  assert.equal(rows.length, 1, `source row ${source.originalFilename}`);
  await clickRendered(renderedButton(rows[0], "Analyze →")); return w.flush();
}
function selectedSurface(tree, name, source) {
  const matches = visibleNodes(labelled(tree, "Primary investigation"), node => node.type === "opaque-component" && node.props.component === `@/components/rnd/forensics/${name}`);
  assert.equal(matches.length, 1, `one visible ${name}`); assert.equal(matches[0].props.evidenceId, source.id);
}
function chooseTool(w, value) {
  labelled(w.draw(), "Choose analyzer").props.onChange({ target: { value } }); return w.flush();
}
async function chooseCase(w, detail) {
  const found = renderedNodes(labelled(w.draw(), "Case results"), node => node.type === "button" && node.props.title === `${detail.case.title}\n${detail.case.id}`);
  assert.equal(found.length, 1, `case ${detail.case.id} remains reachable`);
  await clickRendered(found[0]); return w.flush();
}

test("Evidence → Analyze routes the 91.6 MiB WAV to native audio instead of retaining the preceding JPEG instrument, without admission", async () => {
  const w = await workspace();
  try {
    await w.flush();
    let tree = await analyze(w, sourceJpeg);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "jpeg-structure");
    tree = await analyze(w, sourceAudio);
    assert.equal(tree.props["data-evidence-id"], sourceAudio.id);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", "a newly selected audio source must not inherit the unrelated JPEG default");
    selectedSurface(tree, "audio-inspection-workbench:AudioInspectionWorkbench", sourceAudio);
    assert.equal(writes(w.calls).length, 0, "opening the appropriate instrument never submits an analysis");
  } finally { w.dispose(); }
});

test("New case → Acquire → Analyze uses each acquired JPG, WAV and video with only the explicit case/acquisition writes", async () => {
  const details = [], acquired = [], created = [], casesById = new Map();
  const controls = [
    { filename: "new-photo.jpg", mime: "image/jpeg", expected: "jpeg-structure", surface: "jpeg-workbench:JpegWorkbench" },
    { filename: "new-recording.wav", mime: "audio/wav", expected: "audio-inspection", surface: "audio-inspection-workbench:AudioInspectionWorkbench" },
    { filename: "new-recording.mp4", mime: "video/mp4", expected: "video-inspection", surface: "video-inspection-workbench:VideoInspectionWorkbench" },
  ];
  const w = await workspace(details, analyzers, async (url, init) => {
    if (init.method !== "POST") return;
    if (url === "/api/forensics/cases") {
      const input = JSON.parse(init.body), n = 60 + created.length;
      assert.deepEqual(Object.keys(input), ["title"]);
      const detail = detailFor(n, []); detail.case.title = input.title;
      details.push(detail); created.push(detail.case); casesById.set(detail.case.id, detail);
      return Response.json({ case: detail.case }, { status: 201 });
    }
    const match = /^\/api\/forensics\/cases\/([0-9a-f-]+)\/evidence$/.exec(url);
    assert.ok(match, `only explicit case/acquisition POSTs are allowed, received ${url}`);
    const detail = casesById.get(match[1]); assert.ok(detail);
    assert.ok(init.body instanceof File, "intake sends the original opaque File rather than parsed browser media");
    const file = init.body, n = 6100 + acquired.length;
    assert.equal(decodeURIComponent(init.headers["x-forensic-filename"]), file.name);
    assert.equal(init.headers["x-forensic-declared-mime"], file.type);
    assert.equal(init.headers["content-type"], "application/octet-stream");
    const source = { ...evidence(n, file.name, file.type, file.size), caseId: detail.case.id };
    detail.evidence.push(source); acquired.push({ source, file });
    return Response.json({ evidence: source }, { status: 201 });
  });
  const drain = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); return w.flush(); };
  try {
    await w.flush();
    for (const [index, control] of controls.entries()) {
      await clickRendered(renderedButton(labelled(w.draw(), "Investigation browser"), "New case"));
      let tree = w.draw();
      const title = renderedNodes(tree, node => node.props.id === "forensic-case-title"); assert.equal(title.length, 1);
      title[0].props.onChange({ target: { value: `New ${control.mime} investigator case` } });
      const forms = renderedNodes(w.draw(), node => node.type === "form" && renderedNodes(node, child => child.props.id === "forensic-case-title").length === 1);
      assert.equal(forms.length, 1); forms[0].props.onSubmit({ preventDefault() {} }); tree = await drain();
      assert.equal(tree.props["data-case-id"], created[index].id);
      assert.equal(tree.props["data-evidence-id"], "");
      assert.equal(writes(w.calls).length, 2 * index + 1, "creating a case never acquires or analyzes a source automatically");
      // These opaque tiny controls exercise intake/navigation only. They do not
      // pretend to validate native JPEG/WAV/video compatibility.
      const file = new File([new Uint8Array([0, 255, 34, index])], control.filename, { type: control.mime });
      const input = labelled(labelled(tree, "Primary investigation"), "Acquire source file");
      assert.notEqual(input.props.disabled, true);
      input.props.onChange({ target: { files: [file], value: "picked" } }); tree = await drain();
      assert.equal(acquired[index].file, file, "the selected File is transferred unchanged");
      assert.equal(tree.props["data-evidence-id"], acquired[index].source.id);
      assert.equal(writes(w.calls).length, 2 * index + 2, "acquisition alone never admits an analyzer");
      tree = await analyze(w, acquired[index].source);
      assert.equal(labelled(tree, "Choose analyzer").props.value, control.expected);
      selectedSurface(tree, control.surface, acquired[index].source);
      assert.equal(writes(w.calls).length, 2 * index + 2, "opening Analyze only selects the appropriate instrument");
      assert.deepEqual(details[index].experiments, []); assert.deepEqual(details[index].attempts, []); assert.deepEqual(details[index].receipts, []);
    }
    assert.deepEqual(writes(w.calls).map(call => call.url), created.flatMap(record => ["/api/forensics/cases", `/api/forensics/cases/${record.id}/evidence`]));
    assert.equal(w.calls.filter(call => /experiments|attempts|exports|recovery/.test(call.url)).length, 0, "no implicit job, cancellation, export or recovery request is sent");
  } finally { w.dispose(); }
});

test("new video and PNG sources choose their own instruments while explicit source/case choices survive returning to them", async () => {
  const a = detailFor(), laterVideo = { ...sourceVideo, id: id(4203), originalFilename: "second-case.mp4", original: { ...sourceVideo.original, id: id(5203) } };
  const b = detailFor(42, [laterVideo]), w = await workspace([a, b]);
  try {
    await w.flush();
    await analyze(w, sourceJpeg); await chooseTool(w, "container");
    let tree = await analyze(w, sourceAudio);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection");
    await chooseTool(w, "metadata");
    tree = await analyze(w, sourceVideo);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "video-inspection");
    selectedSurface(tree, "video-inspection-workbench:VideoInspectionWorkbench", sourceVideo);
    await chooseTool(w, "video-timing");
    tree = await analyze(w, sourcePng);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "pixel-domain", "an ordinary non-JPEG image does not default to JPEG syntax");
    selectedSurface(tree, "pixel-workbench:PixelWorkbench", sourcePng);
    tree = await analyze(w, sourceAudio); assert.equal(labelled(tree, "Choose analyzer").props.value, "metadata");
    tree = await analyze(w, sourceVideo); assert.equal(labelled(tree, "Choose analyzer").props.value, "video-timing");
    tree = await analyze(w, sourceJpeg); assert.equal(labelled(tree, "Choose analyzer").props.value, "container");
    tree = await chooseCase(w, b);
    assert.equal(tree.props["data-evidence-id"], laterVideo.id);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "video-inspection", "a fresh case does not inherit the preceding source's explicit tool");
    await chooseTool(w, "metadata");
    tree = await chooseCase(w, a); assert.equal(labelled(tree, "Choose analyzer").props.value, "container");
    tree = await chooseCase(w, b); assert.equal(labelled(tree, "Choose analyzer").props.value, "metadata");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("comparison navigation keeps its instrument until an explicit Analyze choice leaves that comparison context", async () => {
  const w = await workspace();
  try {
    await w.flush(); await analyze(w, sourceAudio);
    await clickRendered(tab(w.draw(), "Compare")); let tree = await w.flush();
    const video = renderedNodes(labelled(tree, "Investigation navigation"), node => node.type === "button" && node.props.title === sourceVideo.originalFilename);
    assert.equal(video.length, 1); await clickRendered(video[0]); tree = await w.flush();
    assert.equal(tree.props["data-evidence-id"], sourceVideo.id);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", "changing comparison focus must not silently replace the current comparison instrument");
    tree = await analyze(w, sourceVideo);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "video-inspection", "Evidence → Analyze is now an explicit source-inspection choice, even for the same source selected while comparing");
    selectedSurface(tree, "video-inspection-workbench:VideoInspectionWorkbench", sourceVideo);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("a historical receipt remains the exact selected record across guidance, task navigation and same-source reselection", async () => {
  const detail = detailFor(41, [sourceAudio]);
  const old = { id: id(4190), caseId: detail.case.id, experimentId: id(4180), attemptId: id(4170), analyzer: { id: "container", version: "1" },
    inputs: [{ ...sourceAudio.original }], outputs: [], completion: "complete", sealedAt: "2026-10-28T00:00:00.000Z", receiptSha256: "b".repeat(64),
    findings: [{ id: "capture-time", kind: "unknown", name: "Capture time", value: "UNKNOWN", unit: null, method: "Recorded observation", scope: {}, limitations: [] }], limitations: ["Only the retained bounded observations were inspected."] };
  detail.receipts = [old, { ...old, id: id(4191), attemptId: id(4171), completion: "failed", sealedAt: "2026-10-28T00:01:00.000Z", receiptSha256: "c".repeat(64), findings: [] }];
  const before = JSON.stringify(detail.receipts), w = await workspace([detail]);
  try {
    await w.flush(); await analyze(w, sourceAudio); await chooseTool(w, "container");
    await clickRendered(tab(w.draw(), "History")); let tree = await w.flush();
    const row = renderedNodes(labelled(tree, "Primary investigation"), node => node.type === "button" && renderedText(node).includes(old.id));
    assert.equal(row.length, 1); await clickRendered(row[0]); tree = await w.flush();
    assert.equal(labelled(tree, "Sealed receipt").props.value, old.id);
    for (const name of ["Analyze", "Compare", "Overview", "History", "Analyze"]) {
      await clickRendered(tab(w.draw(), name)); tree = await w.flush();
      assert.equal(labelled(tree, "Sealed receipt").props.value, old.id, `${name} must not substitute the newer failed record`);
      if (["Analyze", "Compare"].includes(name)) assert.equal(labelled(tree, "Choose analyzer").props.value, "container", "navigation preserves explicit inspection context");
    }
    const source = renderedNodes(labelled(tree, "Investigation navigation"), node => node.type === "button" && node.props.title === sourceAudio.originalFilename);
    assert.equal(source.length, 1); await clickRendered(source[0]); tree = await w.flush();
    assert.equal(labelled(tree, "Sealed receipt").props.value, old.id);
    assert.equal(JSON.stringify(detail.receipts), before, "guidance cannot rewrite historical findings, seal or failure");
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("guidance describes declaration-based audio eligibility and its useful next action without treating 91.6 MiB as a JPEG limit", async () => {
  const w = await workspace();
  try {
    await w.flush(); const tree = await analyze(w, sourceAudio), text = renderedText(guidance(tree)).replace(/\s+/g, " ");
    assert.match(text, /Suitable for declared audio/i);
    assert.match(text, /Eligibility UNKNOWN until native inspection/i);
    assert.doesNotMatch(text, /Over 32(?:\.0)? MiB limit/i, "the JPEG ceiling is not an audio-input ceiling");
    const use = labelled(guidance(tree), "Use Native audio inspection");
    assert.notEqual(use.props.disabled, true, "the 91.6 MiB file is within the frozen native audio source bound");
    await clickRendered(use); const after = await w.flush();
    assert.equal(labelled(after, "Choose analyzer").props.value, "audio-inspection");
    assert.equal(writes(w.calls).length, 0, "Use selects an instrument; its separate Run action owns admission");
    assert.ok(w.calls.every(call => call.url === "/api/forensics/cases" || call.url === "/api/forensics/analyzers" || call.url.startsWith("/api/forensics/cases/")), "guidance does not parse media or request display conversion");
  } finally { w.dispose(); }
});

test("unknown and oversized source guidance stays explicit and offers an admissible registered fallback without hiding specialist tools", async () => {
  const w = await workspace();
  try {
    await w.flush(); let tree = await analyze(w, sourceUnknown), text = renderedText(guidance(tree)).replace(/\s+/g, " ");
    assert.equal(labelled(tree, "Choose analyzer").props.value, "container");
    assert.match(text, /UNKNOWN|unknown|unrecognized|unspecified|undeclared/i);
    assert.match(text, /Eligibility UNKNOWN until native inspection/i);
    assert.doesNotMatch(text, /Suitable for declared (?:audio|video|JPEG|image)/i);
    tree = await analyze(w, sourceOversize); text = renderedText(guidance(tree)).replace(/\s+/g, " ");
    assert.match(text, /Over 32(?:\.0)? MiB limit/i);
    assert.ok(["metadata", "container", "c2pa"].includes(labelled(tree, "Choose analyzer").props.value), "both JPEG/pixel source bounds require an admissible registered general-inspection fallback");
    const choices = renderedNodes(labelled(tree, "Choose analyzer"), node => node.type === "option").map(node => node.props.value);
    for (const tool of ["jpeg-structure", "audio-inspection", "video-inspection", "geometry", "lego-scene", "spatial"]) assert.ok(choices.includes(tool), `${tool} remains explicitly selectable; suggestions are not a new execution authority`);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("unavailable audio remains visibly unavailable rather than appearing admitted or qualified", async () => {
  const available = analyzers.map(analyzer => analyzer.id === "audio-inspection" ? { ...analyzer, available: false, reason: "Pinned native audio tool unavailable" } : analyzer);
  const w = await workspace([detailFor()], available);
  try {
    await w.flush(); const tree = await analyze(w, sourceAudio), text = renderedText(guidance(tree)).replace(/\s+/g, " ");
    assert.match(text, /Analyzer unavailable/i);
    assert.match(text, /Eligibility UNKNOWN until native inspection/i);
    assert.notEqual(labelled(tree, "Choose analyzer").props.value, "jpeg-structure", "unavailable native audio must not fall back to unrelated JPEG syntax");
    const option = renderedNodes(labelled(tree, "Choose analyzer"), node => node.type === "option" && node.props.value === "audio-inspection");
    assert.equal(option.length, 1); assert.match(renderedText(option[0]), /unavailable/i);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("a declared audio type with a JPEG filename keeps audio as a navigation hint without parsing the source", async () => {
  const conflicting = { ...sourceAudio, originalFilename: "misleading.jpg" }, w = await workspace([detailFor(41, [conflicting])]);
  try {
    await w.flush(); const tree = await analyze(w, conflicting);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", "the filename must not override an explicit audio declaration");
    selectedSurface(tree, "audio-inspection-workbench:AudioInspectionWorkbench", conflicting);
    assert.equal(writes(w.calls).length, 0);
  } finally { w.dispose(); }
});

test("a retained NOT_APPLICABLE receipt remains readable and byte-for-byte represented when its analyzer is unavailable", async () => {
  const detail = detailFor(41, [sourceJpeg]);
  const retained = { id: id(4198), caseId: detail.case.id, experimentId: id(4188), attemptId: id(4178), analyzer: { id: "pixel-domain", version: "1" },
    inputs: [{ ...sourceJpeg.original }], outputs: [], completion: "complete", sealedAt: "2026-10-28T00:00:00.000Z", receiptSha256: "d".repeat(64),
    findings: [{ id: "native-applicability", kind: "observation", name: "Native applicability", value: "NOT_APPLICABLE", unit: null, method: "Retained native-domain observation", scope: { bitDepth: 16 }, limitations: ["This recorded higher-bit domain is unsupported."] }],
    limitations: ["Unsupported native measurements remain unavailable; no 8-bit replacement was measured."] };
  detail.receipts = [retained];
  const unavailable = analyzers.map(analyzer => ({ ...analyzer, available: false, reason: "Native service unavailable" })), w = await workspace([detail], unavailable);
  try {
    await w.flush(); await clickRendered(tab(w.draw(), "History")); let tree = await w.flush();
    const rows = renderedNodes(labelled(tree, "Primary investigation"), node => node.type === "button" && renderedText(node).includes(retained.id));
    assert.equal(rows.length, 1); await clickRendered(rows[0]); tree = await w.flush();
    await clickRendered(tab(tree, "Analyze")); tree = await w.flush();
    assert.equal(labelled(tree, "Sealed receipt").props.value, retained.id);
    const stored = renderedNodes(labelled(tree, "Receipts and derived artifacts"), node => node.type === "pre").map(renderedText);
    assert.ok(stored.includes(JSON.stringify(retained, null, 2)), "the exact original completion, unsupported finding, scope, limitations and seal remain represented");
    assert.equal(writes(w.calls).length, 0, "reading unsupported historical evidence never retries or replaces its analysis");
  } finally { w.dispose(); }
});

test("Lineage and Reports recorded-audio comparison callbacks preserve their explicitly requested tool, source and exact receipt in one event", async () => {
  for (const [tabName, component] of [["Lineage", "known-lineage-workbench:KnownLineageWorkbench"], ["Reports", "case-report-workbench:CaseReportWorkbench"]]) {
    const detail = detailFor();
    const receipt = n => ({ id: id(n), caseId: detail.case.id, experimentId: id(n + 20), attemptId: id(n + 40), analyzer: { id: "audio-inspection", version: "1" },
      inputs: [{ ...sourceAudio.original }], outputs: [], completion: "complete", sealedAt: "2026-10-28T00:00:00.000Z", receiptSha256: String(n % 10).repeat(64), findings: [], limitations: [] });
    const a = receipt(4301), b = receipt(4302); detail.receipts = [a, b];
    const w = await workspace([detail]);
    try {
      await w.flush(); let tree = await analyze(w, sourceJpeg);
      assert.equal(labelled(tree, "Choose analyzer").props.value, "jpeg-structure");
      await clickRendered(tab(tree, tabName)); tree = await w.flush();
      const surfaces = visibleNodes(labelled(tree, "Primary investigation"), node => node.type === "opaque-component" && node.props.component === `@/components/rnd/forensics/${component}`);
      assert.equal(surfaces.length, 1, `${tabName} exposes its existing recorded comparison callback`);
      surfaces[0].props.onCompareReceipts(sourceAudio.id, a.id, b.id, "audio-inspection"); tree = await w.flush();
      assert.equal(tree.props["data-evidence-id"], sourceAudio.id, `${tabName}: comparison uses the explicitly selected acquired audio source`);
      assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", `${tabName}: the preceding JPEG render closure must not replace the requested audio instrument`);
      selectedSurface(tree, "audio-inspection-workbench:AudioInspectionWorkbench", sourceAudio);
      const audio = visibleNodes(labelled(tree, "Primary investigation"), node => node.type === "opaque-component" && node.props.component === "@/components/rnd/forensics/audio-inspection-workbench:AudioInspectionWorkbench")[0];
      assert.equal(audio.props.mode, "compare"); assert.equal(audio.props.selectedReceiptId, a.id);
      await clickRendered(renderedButton(labelled(tree, "Inspector detail"), "Receipt")); tree = await w.flush();
      assert.equal(labelled(tree, "Sealed receipt").props.value, a.id, `${tabName}: the exact requested source receipt is retained`);
      assert.equal(writes(w.calls).length, 0, `${tabName}: recorded comparison navigation submits no inspection or new evidence`);
    } finally { w.dispose(); }
  }
});

// Receipt context (M0-A, 2026-10-28). Reproduced live on case "test2": with Container
// & streams selected, History → View receipt on the audio inspection → Analyze left the
// Container panel naming container receipt b45eab90 while rendering the audio findings.
const finding = (name, value) => ({ id: name, kind: "measurement", name, value, unit: null, method: "fixture/v1", scope: {}, limitations: [], supportingEvidence: [], contradictingEvidence: [] });
function sealed(n, detail, analyzer, inputs, sealedAt, findings, experimentId = id(n + 20)) {
  return { id: id(n), caseId: detail.case.id, experimentId, attemptId: id(n + 40), analyzer: { id: analyzer, version: "1" }, inputs, outputs: [],
    completion: "complete", sealedAt, receiptSha256: String(n % 10).repeat(64), findings, limitations: [] };
}
// Visited instruments stay mounted but hidden; only visible text is what the analyst reads.
function primaryText(tree) {
  const parts = [];
  (function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node === "string" || typeof node === "number") return void parts.push(String(node));
    if (!node || typeof node !== "object" || node.props.hidden === true) return;
    visit(node.props.children);
  })(labelled(tree, "Primary investigation"));
  return parts.join(" ");
}
const receiptRow = (tree, receipt) => {
  const rows = renderedNodes(labelled(tree, "Primary investigation"), node => node.type === "button" && renderedText(node).includes(receipt.id));
  assert.equal(rows.length, 1, `History lists sealed receipt ${receipt.id}`); return rows[0];
};
async function openFromHistory(w, receipt) {
  await clickRendered(tab(w.draw(), "History")); const tree = await w.flush();
  await clickRendered(receiptRow(tree, receipt)); await w.flush();
  await clickRendered(tab(w.draw(), "Analyze")); return w.flush();
}

test("History → View receipt never leaves one analyzer's findings under another instrument (test2 reproduction)", async () => {
  const detail = detailFor();
  const container = sealed(4401, detail, "container", [{ ...sourceAudio.original }], "2026-10-28T13:06:30.000Z", [finding("container-reported", "wav")]);
  const audio = sealed(4402, detail, "audio-inspection", [{ ...sourceAudio.original }], "2026-10-28T13:06:17.000Z", [finding("audio-selected-sample-frames", 262144)]);
  detail.receipts = [audio, container];
  const w = await workspace([detail]);
  try {
    await w.flush(); let tree = await analyze(w, sourceAudio);
    tree = await chooseTool(w, "container");
    assert.equal(labelled(tree, "Recorded inspection").props.value, container.id);
    assert.ok(primaryText(tree).includes("container-reported"));
    tree = await openFromHistory(w, audio);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", "opening a receipt selects the instrument that produced it");
    selectedSurface(tree, "audio-inspection-workbench:AudioInspectionWorkbench", sourceAudio);
    const workbench = visibleNodes(labelled(tree, "Primary investigation"), node => node.props.component === "@/components/rnd/forensics/audio-inspection-workbench:AudioInspectionWorkbench")[0];
    assert.equal(workbench.props.selectedReceiptId, audio.id, "the exact opened receipt reaches its own workbench");
    // The compiled workbench reports the receipt it loaded (observed live on build ffbsA1Tf2lXwtKh7UgRDD);
    // that report must not re-pin the analyst's older Container choice.
    workbench.props.onSelectReceipt(audio.id); tree = await w.flush();
    assert.equal(labelled(tree, "Choose analyzer").props.value, "audio-inspection", "the loaded-receipt report keeps the receipt's own instrument");
    assert.ok(!primaryText(tree).includes("audio-selected-sample-frames"), "no recorded-observation panel renders the audio findings");
    assert.equal(labelled(tree, "Sealed receipt").props.value, audio.id, "the inspector names the same receipt");
    tree = await chooseTool(w, "container");
    assert.equal(labelled(tree, "Recorded inspection").props.value, container.id, "an explicit return to Container shows its own receipt");
    const text = primaryText(tree);
    assert.ok(text.includes("container-reported") && !text.includes("audio-selected-sample-frames"), "selector and rendered findings name the same container receipt");
    assert.equal(writes(w.calls).length, 0, "receipt navigation submits nothing");
  } finally { w.dispose(); }
});

test("a receipt no instrument owns stays in the inspector and is never rendered as the current instrument's observations", async () => {
  const detail = detailFor();
  const container = sealed(4411, detail, "container", [{ ...sourceAudio.original }], "2026-10-28T13:06:30.000Z", [finding("container-reported", "wav")]);
  const unowned = sealed(4412, detail, "oracle-fixture", [{ ...sourceAudio.original }], "2026-10-28T14:00:00.000Z", [finding("oracle-fixture-measure", 7)]);
  detail.receipts = [container, unowned];
  const w = await workspace([detail]);
  try {
    await w.flush(); await analyze(w, sourceAudio); await chooseTool(w, "container");
    const tree = await openFromHistory(w, unowned);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "container");
    assert.equal(labelled(tree, "Recorded inspection").props.value, container.id);
    const text = primaryText(tree);
    assert.ok(text.includes("container-reported") && !text.includes("oracle-fixture-measure"), "the Container panel keeps its own receipt");
    assert.equal(labelled(tree, "Sealed receipt").props.value, unowned.id, "the explicitly opened receipt stays visible in the inspector under its own analyzer");
  } finally { w.dispose(); }
});

test("an older JPEG receipt opened from History reaches the JPEG workbench instead of being replaced by the latest", async () => {
  const detail = detailFor();
  const older = sealed(4421, detail, "jpeg-structure", [{ ...sourceJpeg.original }], "2026-10-27T10:00:00.000Z", [finding("jpeg-segment-count", 9)]);
  const latest = sealed(4422, detail, "jpeg-structure", [{ ...sourceJpeg.original }], "2026-10-28T10:00:00.000Z", [finding("jpeg-segment-count", 11)]);
  detail.receipts = [latest, older];
  const w = await workspace([detail]);
  try {
    await w.flush(); await analyze(w, sourceAudio);
    const tree = await openFromHistory(w, older);
    assert.equal(tree.props["data-evidence-id"], sourceJpeg.id, "the receipt's own source comes into focus");
    assert.equal(labelled(tree, "Choose analyzer").props.value, "jpeg-structure");
    const jpeg = visibleNodes(labelled(tree, "Primary investigation"), node => node.props.component === "@/components/rnd/forensics/jpeg-workbench:JpegWorkbench");
    assert.equal(jpeg.length, 1); assert.equal(jpeg[0].props.selectedReceiptId, older.id);
  } finally { w.dispose(); }
});

test("a derived-input receipt resolves its source through the frozen specification, not the previously focused original", async () => {
  const detail = detailFor();
  const spec = { id: id(4451), caseId: detail.case.id, analyzer: { id: "frame-selection", version: "1" }, parameters: {},
    inputs: [{ evidenceId: sourceVideo.id, artifact: { ...sourceVideo.original }, role: "encoded-original", ordinal: 0 }] };
  const derived = sealed(4431, detail, "frame-selection", [{ id: id(4499), sha256: "e".repeat(64), byteLength: 64 }], "2026-10-28T12:00:00.000Z", [finding("selected-frame-count", 8)], spec.id);
  detail.experiments = [spec]; detail.receipts = [derived];
  const w = await workspace([detail]);
  try {
    await w.flush(); await analyze(w, sourceAudio);
    const tree = await openFromHistory(w, derived);
    assert.equal(tree.props["data-evidence-id"], sourceVideo.id);
    assert.equal(labelled(tree, "Choose analyzer").props.value, "geometry");
    assert.equal(renderedNodes(labelled(tree, "Investigation inspector"), node => node.props["aria-label"] === "Receipt source mismatch").length, 0, "the inspector names the receipt's real source");
  } finally { w.dispose(); }
});
