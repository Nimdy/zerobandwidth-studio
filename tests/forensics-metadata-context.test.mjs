import test from "node:test";
import assert from "node:assert/strict";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, forensicAnalyzerVersion, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";
import { metadataContextComparisons, reconstructContainerContextReport, reconstructMetadataContextReport } from "@/lib/forensics/metadata-context-types";
import { canonicalForensicJson } from "@/lib/forensics/canonical";
import { getForensicReceipt } from "@/lib/forensics/store";
import { readPhotoPreview } from "@/lib/forensics/photo-preview-read-server";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { adoptedPhoto, photoId } from "./fixtures/photo-preview-adopted.mjs";
import { adoptedMetadataContext, metadataDeclaredDate } from "./fixtures/metadata-context-adopted.mjs";
import { WORKSPACE_SHELL_MODULES } from "./workspace-shell-modules.mjs";

const declarations = (version = "1") => ({ protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" },
  analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: ["metadata", "container"].includes(id) ? version : forensicAnalyzerVersion(id), implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) });
const offered = value => listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => value });

test("installed metadata/container v1 keeps the service healthy while fresh v2 inspections remain unavailable", async () => {
  const result = await offered(declarations());
  assert.equal(result.service.available, true);
  for (const id of ["metadata", "container"]) {
    const item = result.analyzers.find(a => a.id === id);
    assert.equal(item.available, false, `${id}/v1 is historical, not the new host-context extraction`);
    assert.equal(item.revision, null, "a missing v2 implementation has no fabricated execution identity");
    assert.match(item.reason, /revision|version|v2/i);
  }
  for (const id of ["native-frames", "audio-inspection", "jpeg-structure"]) assert.equal(result.analyzers.find(a => a.id === id).available, true, id);
});

test("exact current v2 declarations expose their own execution revisions while malformed declarations fail closed", async () => {
  const result = await offered(declarations("2")); assert.equal(result.service.available, true);
  for (const id of ["metadata", "container"]) assert.deepEqual(result.analyzers.find(a => a.id === id).revision, { id, version: "2", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) });
  for (const change of [r => { r.analyzers.find(a => a.id === "metadata").version = "3"; }, r => { r.analyzers.find(a => a.id === "metadata").version = 2; }, r => { r.analyzers[0].id = "unregistered-parser"; }, r => { r.analyzers.push(r.analyzers[0]); }, r => { r.analyzers.find(a => a.id === "metadata").implementationSha256 = null; }, r => { r.analyzers.find(a => a.id === "container").environmentSha256 = "F".repeat(64); }, r => { r.analyzers.find(a => a.id === "metadata").reason = "unavailable"; }, r => { const a = r.analyzers.find(a => a.id === "container"); a.available = false; a.reason = null; }]) {
    const value = declarations("2"); change(value); const refused = await offered(value); assert.equal(refused.service.available, false); assert.ok(refused.analyzers.every(a => !a.available && a.revision === null));
  }
  const value = declarations("2"), unavailable = value.analyzers.find(a => a.id === "metadata"); Object.assign(unavailable, { available: false, reason: "Native parser pin unavailable", implementationSha256: null, environmentSha256: null });
  const partial = await offered(value); assert.equal(partial.service.available, true); assert.equal(partial.analyzers.find(a => a.id === "metadata").available, false); assert.equal(partial.analyzers.find(a => a.id === "container").revision.version, "2");
});

test("metadata projection preserves the existing zero-to-one-GiB identity domain without allocating large media", () => {
  const identity = { evidenceId: photoId(900), sha256: "a".repeat(64), byteLength: 1073741824 }, raw = [{ SourceFile: `./${identity.sha256}`, "IFD0:Orientation": 6 }];
  assert.equal(reconstructMetadataContextReport(raw, identity).input.byteLength, 1073741824);
  assert.equal(reconstructContainerContextReport({ format: {} }, { packets: [] }, identity, 16).input.byteLength, 1073741824);
  for (const byteLength of [0, 134217729]) assert.equal(reconstructMetadataContextReport(raw, { ...identity, byteLength }).input.byteLength, byteLength);
  for (const byteLength of [-1, 1073741825]) assert.throws(() => reconstructMetadataContextReport(raw, { ...identity, byteLength }));
});

test("v2 declaration comparisons preserve exact offsets, fractions, missing information and the accepted scalar/text domains", () => {
  const examples = [
    [{ "ExifIFD:DateTimeOriginal": "2026:01:02 03:04:05.123456789", "ExifIFD:OffsetTimeOriginal": "+01:00", "XMP-exif:DateTimeOriginal": "2026-01-02T02:04:05.123456789Z" }, "agreement", { numerator: "0", denominator: "1" }],
    [{ "ExifIFD:DateTimeOriginal": "2026:01:02 03:04:05.123456789Z", "XMP-exif:DateTimeOriginal": "2026-01-02T03:04:05.123456798Z" }, "disagreement", { numerator: "9", denominator: "1000000000" }],
    [{ "ExifIFD:DateTimeOriginal": "2026:01:02 03:04:05", "XMP-exif:DateTimeOriginal": "2026-01-02T03:04:05Z" }, "not-comparable"],
    [{ "IFD0:Orientation": 6, "XMP-tiff:Orientation": "6" }, "agreement"],
    [{ "IFD0:Make": " Example ", "XMP-tiff:Make": "Example" }, "agreement"],
    [{ "IFD0:Make": "Example", "XMP-tiff:Make": "example" }, "disagreement"],
    [{ "ExifIFD:DateTimeOriginal": "2026:02:30 03:04:05Z", "XMP-exif:DateTimeOriginal": "2026-02-28T03:04:05Z" }, "not-comparable"],
  ];
  for (const [record, state, difference] of examples) { const observed = metadataContextComparisons([record]).comparisons[0]; assert.equal(observed.state, state); if (difference) assert.deepEqual(observed.differenceSeconds, difference); }
});

const labelled = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const workspacePath = "@/components/rnd/forensics/forensics-workspace";
const workspaceModules = [workspacePath, "@/components/rnd/forensics/use-analyst-workspace", ...WORKSPACE_SHELL_MODULES, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels"];

test("historical v1 metadata opens unchanged through actual History while current v2 execution is unavailable", async () => {
  const f = await adoptedMetadataContext({ version: "1" }), before = canonicalForensicJson(f.receipt), detail = f.detail, registry = await offered(declarations());
  const previous = globalThis.fetch, calls = []; globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET", "historical review must never create or replay an inspection");
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json(registry);
    if (url === `/api/forensics/cases/${f.c.id}`) return Response.json(detail);
    throw Error(`Unexpected historical navigation request ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: workspaceModules });
  try {
    const { ForensicsWorkspace } = await runtime.load(workspacePath), draw = () => runtime.render(ForensicsWorkspace, {}), flush = async () => { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); }, tab = (tree, name) => renderedButton(labelled(tree, "Investigation workspace"), name);
    await flush(); await clickRendered(tab(draw(), "Analyze")); await flush(); labelled(draw(), "Choose analyzer").props.onChange({ target: { value: "metadata" } }); await flush();
    await clickRendered(tab(draw(), "History")); let tree = await flush(); const rows = renderedNodes(labelled(tree, "Primary investigation"), n => n.type === "button" && renderedText(n).includes(f.receipt.id)); assert.equal(rows.length, 1); await clickRendered(rows[0]); tree = await flush();
    for (const name of ["Analyze", "Overview", "History", "Analyze"]) { await clickRendered(tab(draw(), name)); tree = await flush(); assert.equal(tree.props["data-evidence-id"], f.evidence.id); assert.equal(labelled(tree, "Sealed receipt").props.value, f.receipt.id); if (name === "Analyze") { assert.equal(labelled(tree, "Choose analyzer").props.value, "metadata"); assert.equal(renderedButton(labelled(tree, "Primary investigation"), "Run inspection").props.disabled, true); } }
    assert.match(renderedText(tree), /metadata\s*\/\s*1/); assert.match(renderedText(tree), /2035:12:31/); assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before); assert.equal(calls.filter(c => c.init.method && c.init.method !== "GET").length, 0);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

test("actual governed photo preview reads v2 EXIF6 only from this source while embedded dates and host context stay distinct", async () => {
  const photo = await adoptedPhoto(), metadata = await adoptedMetadataContext({ caseRecord: photo.c, evidence: photo.evidence }), view = await readPhotoPreview(photo.receipt.id, photo.c.id), previous = globalThis.fetch, calls = [];
  assert.equal(metadata.report.normalized[0]["ExifIFD:DateTimeOriginal"], metadataDeclaredDate); assert.equal(metadata.receipt.findings[0].kind, "observation"); assert.equal(metadata.report.normalized[0]["System:FileModifyDate"], undefined); assert.equal(metadata.report.normalized[0]["File:FileType"], undefined); assert.equal(metadata.report.parserProperties[0]["File:FileType"], "JPEG"); assert.equal(metadata.report.compositeDerived[0]["Composite:ImageSize"], "64 48"); assert.equal(metadata.report.normalized[0]["XMP-dc:Description"], "/embedded/private/author/path"); assert.match(metadata.limitations.join(" "), /untrusted declarations; no trust in acquisition time/);
  const wrong = structuredClone(metadata.receipt); wrong.id = photoId(990); wrong.sealedAt = "2099-01-01T00:00:00Z"; wrong.inputs[0].sha256 = "f".repeat(64); wrong.findings[0].value[0]["IFD0:Orientation"] = 3;
  const props = { detail: { ...metadata.detail, receipts: [...metadata.detail.receipts, wrong] }, evidenceId: photo.evidence.id, analyzers: [], refresh: async () => {}, onViewReceipt() {} };
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET"); assert.equal(url, `/api/forensics/photo/${photo.receipt.id}?caseId=${photo.c.id}`); return Response.json(view); };
  const module = "@/components/rnd/forensics/photo-preview", runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [module] });
  try {
    const { PhotoPreview } = await runtime.load(module), draw = () => runtime.render(PhotoPreview, props); let tree = draw(); await runtime.flushEffects(); tree = draw();
    const images = value => renderedNodes(value, n => n.type === "opaque-component" && n.props.component === "@/components/rnd/forensics/image-viewer:ImageViewer"); assert.equal(images(tree).length, 1); assert.equal(images(tree)[0].props.orientation, 6); assert.equal(images(tree)[0].props.src, view.preview.url); assert.equal(images(tree)[0].props.orientationSource, `IFD0:Orientation in Metadata receipt ${metadata.receipt.id.slice(0, 8)}`);
    props.detail.receipts = props.detail.receipts.filter(r => r.id !== metadata.receipt.id); tree = draw(); assert.equal(images(tree)[0].props.orientation, null, "a newer declaration for another source never supplies orientation"); assert.equal(calls.length, 1); assert.ok(calls.every(c => !c.init.method || c.init.method === "GET"));
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});
