import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { projectFileSummary } from "@/lib/forensics/file-summary-projection";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = n => String(n).repeat(64);
const panels = "@/components/rnd/forensics/analyst-panels";
const summary = "@/components/rnd/forensics/file-summary";
const clientModules = [panels, summary, "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-tools"];
function fixture() {
  const original = { id: id(3), sha256: sha(1), byteLength: 12000, role: "encoded-original", storage: "originals", objectKey: sha(1) };
  const evidence = { schema: "forensic-evidence/v1", id: id(2), caseId: id(1), original, originalFilename: "claimed.png", declaredMime: "image/png", sourceMethod: "upload", receivedAt: "2026-10-29T00:00:00Z" };
  const analyzer = { id: "metadata", version: "2", implementationSha256: sha(2), environmentSha256: sha(3) };
  const specification = { id: id(4), caseId: id(1), analyzer, inputs: [{ evidenceId: evidence.id, artifact: original, role: "source", ordinal: 0 }], specSha256: sha(4), parameters: {} };
  const finding = { id: "metadata-parser-properties", name: "metadata-parser-properties", kind: "observation", method: "metadata/v2", scope: { evidenceId: evidence.id, sha256: original.sha256, byteLength: original.byteLength }, value: [{ "File:FileType": "JPEG", "File:MIMEType": "image/jpeg", "File:ImageWidth": 4000, "File:ImageHeight": 3000 }], limitations: [], supportingEvidence: [], contradictingEvidence: [], unit: null };
  const receipt = { id: id(5), caseId: id(1), experimentId: specification.id, attemptId: id(6), analyzer, specSha256: specification.specSha256, inputs: [original], outputs: [], findings: [finding], limitations: ["Embedded values are untrusted declarations."], completion: "complete", sealedAt: "2026-10-29T00:00:01Z", receiptSha256: sha(5) };
  const detail = { case: { id: id(1), title: "Controlled case", description: "", status: "open", createdAt: "2026-10-29T00:00:00Z" }, evidence: [evidence], experiments: [specification], attempts: [], receipts: [receipt], audit: [], acquisitions: [] };
  const opened = [], writes = [];
  const workspace = { detail, caseId: detail.case.id, evidence, evidenceId: evidence.id, tools: [], analyzers: [], activeAttempts: [], openReceipt: value => opened.push(value), setTab: () => {}, chooseEvidence: () => {}, runInspection: () => writes.push("run"), acquire: () => writes.push("acquire") };
  return { original, evidence, specification, finding, receipt, detail, workspace, opened, writes };
}

test("the Evidence view shows a source-bound file summary and opens its exact receipt without an inspection", async () => {
  const f = fixture(), runtime = await componentRuntime({ clientModules });
  try {
    // The file profile lives in the Evidence view; the overview summarises the case, not one file.
    const { EvidencePanel } = await runtime.load(panels);
    for (const Component of [EvidencePanel]) {
      const tree = runtime.render(Component, { workspace: f.workspace });
      const region = renderedNodes(tree, n => n.props["aria-label"] === "What is this file?");
      assert.equal(region.length, 1, "the selected source summary is present in the existing workspace panel");
      const text = renderedText(region[0]);
      assert.match(text, /claimed\.png/);
      assert.match(text, /image\/png/);
      assert.match(text, /JPEG/);
      assert.match(text, /4000.*3000/s);
      assert.match(text, /NOT EXAMINED/);
      assert.match(text, /UNKNOWN/);
      const receiptButtons = renderedNodes(region[0], n => n.type === "button" && n.props["aria-label"] === `Open receipt ${f.receipt.id}`);
      assert.equal(receiptButtons.length, 1);
      await clickRendered(receiptButtons[0]);
    }
    assert.deepEqual(f.opened, [f.receipt.id]);
    assert.deepEqual(f.writes, [], "summary navigation never acquires evidence or admits work");
  } finally { runtime.dispose(); }
});

test("summary refuses cross-case, wrong original, substituted specification and ambiguous multi-input observations", () => {
  const mutations = [
    f => { f.receipt.caseId = id(99); }, f => { f.evidence.caseId = id(99); },
    f => { f.receipt.inputs = [{ ...f.original, id: id(99) }]; },
    f => { f.receipt.inputs = [{ ...f.original, sha256: sha(9) }]; },
    f => { f.receipt.inputs = [{ ...f.original, byteLength: 1 }]; },
    f => { f.receipt.inputs = [{ ...f.original, objectKey: sha(9) }]; },
    f => { f.receipt.inputs = [{ ...f.original, role: "native-decoded", storage: "derived" }]; },
    f => { f.receipt.inputs = [f.original, f.original]; },
    f => { f.specification.caseId = id(99); }, f => { f.specification.specSha256 = sha(9); },
    f => { f.specification.analyzer = { ...f.specification.analyzer, implementationSha256: sha(9) }; },
    f => { f.specification.inputs = [{ ...f.specification.inputs[0], evidenceId: id(99) }]; },
    f => { f.specification.inputs = [{ ...f.specification.inputs[0], artifact: { ...f.original, sha256: sha(9) } }]; },
    f => { f.specification.inputs = [f.specification.inputs[0], f.specification.inputs[0]]; },
    f => { f.detail.experiments = []; }, f => { f.detail.experiments.push(f.specification); },
  ];
  for (const mutate of mutations) {
    const f = fixture(); mutate(f);
    assert.equal(projectFileSummary(f.detail, f.evidence.id)?.records.length ?? 0, 0, String(mutate));
  }
  for (const change of [f => { f.finding.scope.sha256 = sha(9); }, f => { f.finding.method = "metadata/v1"; }, f => { f.finding.id = "future-format-score"; }, f => { f.finding.kind = "hypothesis"; }]) {
    const f = fixture(); change(f);
    assert.deepEqual(projectFileSummary(f.detail, f.evidence.id).records[0].facts, [], "unknown or unbound finding never becomes a source fact");
  }
});

test("no records, failed, partial and unsupported receipts are truthful and never imply successful inspection", async () => {
  const f = fixture(), runtime = await componentRuntime({ clientModules });
  try {
    const { FileSummary } = await runtime.load(summary);
    f.detail.receipts = [];
    let text = renderedText(runtime.render(FileSummary, { workspace: f.workspace }));
    assert.match(text, /No source-bound sealed inspection/); assert.match(text, /NOT EXAMINED/);
    for (const status of ["failed", "partial"]) {
      f.receipt.completion = status; f.detail.receipts = [f.receipt];
      assert.deepEqual(projectFileSummary(f.detail, f.evidence.id).records[0].facts, []);
      text = renderedText(runtime.render(FileSummary, { workspace: f.workspace }));
      assert.match(text, new RegExp(`inspection is\\s+${status}`)); assert.doesNotMatch(text, /Parser-observed file type/);
    }
    f.receipt.completion = "complete";
    f.receipt.analyzer = f.specification.analyzer = { ...f.receipt.analyzer, version: "99" };
    const p = projectFileSummary(f.detail, f.evidence.id);
    assert.equal(p.records[0].supported, false); assert.deepEqual(p.records[0].facts, []);
    assert.match(renderedText(runtime.render(FileSummary, { workspace: f.workspace })), /no supported summary projection/);
    assert.deepEqual(f.writes, []);
  } finally { runtime.dispose(); }
});

test("embedded declarations remain untrusted, historical host pseudo-tags stay out, and receipts never collapse into one latest truth", () => {
  const f = fixture();
  f.receipt.findings.push({ ...f.finding, id: "embedded-metadata", value: [{ "IFD0:Make": "CameraCo", "ExifIFD:DateTimeOriginal": "2001:02:03 04:05:06", "System:FileModifyDate": "HOST-TIME-MUST-NOT-SURFACE", "System:Directory": "/private/HOST-PATH", "File:FileType": "WRONG-FAMILY-TYPE" }] });
  const oldAnalyzer = { ...f.receipt.analyzer, version: "1" }, oldSpec = { ...f.specification, id: id(14), analyzer: oldAnalyzer, specSha256: sha(6) };
  const oldReceipt = { ...f.receipt, id: id(15), analyzer: oldAnalyzer, experimentId: oldSpec.id, specSha256: oldSpec.specSha256, findings: [{ ...f.receipt.findings[1], method: "forensics-cpu-reference/v1", scope: {} }], sealedAt: "2026-10-28T00:00:00Z" };
  f.detail.experiments.push(oldSpec); f.detail.receipts.push(oldReceipt);
  const p = projectFileSummary(f.detail, f.evidence.id);
  assert.equal(p.records.length, 2, "both exact historical and current receipts stay separately referenced");
  const facts = p.records.flatMap(r => r.facts);
  assert.ok(facts.some(x => x.value === "2001:02:03 04:05:06" && x.basis === "declaration"));
  assert.ok(facts.some(x => x.value === "CameraCo" && x.basis === "declaration"));
  assert.doesNotMatch(JSON.stringify(facts), /HOST-TIME|HOST-PATH|WRONG-FAMILY/);
  assert.equal(p.evidence.declaredMime, "image/png");
  assert.ok(facts.some(x => x.value === "image/jpeg"), "the parser observation does not rewrite the upload declaration");
});

function replaceInstrument(f, analyzerId, version, findings) {
  f.receipt.analyzer = f.specification.analyzer = { ...f.receipt.analyzer, id: analyzerId, version };
  f.receipt.findings = findings;
}
const fact = (f, id, method, value, scope = { sourceSha256: f.original.sha256, streamIndex: 0, startSample: 0, sampleCount: 64 }) => ({ ...f.finding, id, name: id, method, scope, value });

test("container declarations, occupied sample coverage and PCM encoded/carrier depth remain distinct", () => {
  const f = fixture();
  replaceInstrument(f, "container", "2", [fact(f, "container-reported", "container/v2", { format: { format_name: "matroska,webm", duration: "180.000000", filename: "/HOST-PATH" }, streams: [{ index: 0, codec_type: "video", codec_name: "h264", width: 1920, height: 1080, nb_frames: "5400", avg_frame_rate: "30/1" }] }, f.finding.scope)]);
  let facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts;
  assert.ok(facts.some(x => x.value === "180.000000" && x.basis === "declaration"));
  assert.ok(facts.some(x => x.value === "5400" && x.basis === "declaration"));
  assert.doesNotMatch(JSON.stringify(facts), /HOST-PATH|verified.*180/i);
  replaceInstrument(f, "video-inspection", "1", [fact(f, "timing-selected-frame-count", "video-inspection/v1", 2, { sourceSha256: f.original.sha256, streamIndex: 0, startOrdinal: 2699, frameCount: 2 })]);
  facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts;
  assert.ok(facts.some(x => x.label === "Recorded start decoded ordinal" && x.value === "2699"));
  replaceInstrument(f, "audio-navigation", "1", [fact(f, "audio-navigation-coverage", "audio-navigation/v1", { decodedSampleFrames: 9600000, actualStartSample: 7680000, actualSampleCount: 64000, occupiedDurationSeconds: { numerator: "300", denominator: "1" }, outsideSelection: "overview-only;not-selected-inspection", sourceEndOfStream: "OBSERVED_TOOL_COMPLETION" })]);
  facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts;
  assert.ok(facts.some(x => x.value === "300/1" && x.label.includes("occupied") && x.basis === "coverage"));
  assert.ok(facts.some(x => x.value === "overview-only;not-selected-inspection"));
  assert.ok(!facts.some(x => /sample rate|codec|carrier bits/i.test(x.label)), "report-only properties are not invented from coverage");
  const endpoint = { input: { evidenceId: f.evidence.id, sha256: f.original.sha256, byteLength: f.original.byteLength }, policy: { version: "audio-inspection/v1", streamIndex: 0, startSample: 0, sampleCount: 64 }, declarations: { codecName: "pcm_s24le", bitsPerSample: 24 }, native: { sampleRate: 32000, channelCount: 2, storedSampleFormat: "s32le", scalarBits: 32 }, eligibility: { status: "AVAILABLE", reason: null }, encodedDomain: { encodedBits: 24 } };
  replaceInstrument(f, "audio-inspection", "2", [fact(f, "audio-encoding-endpoints", "audio-encoding-endpoints/v1", endpoint)]);
  facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts;
  assert.ok(facts.some(x => x.value === "24" && x.label.includes("encoded") && x.basis === "declaration"));
  assert.ok(facts.some(x => x.value === "32" && x.label === "Native carrier bits"));
  assert.ok(facts.some(x => x.value === "32000" && x.label.includes("sample rate")));
  endpoint.eligibility = { status: "UNAVAILABLE", reason: "NOT_ALIGNED" };
  facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts;
  assert.ok(!facts.some(x => x.label === "Eligible encoded integer domain bits"));
  assert.ok(facts.some(x => x.value === "NOT_ALIGNED"));
  endpoint.input.sha256 = sha(9);
  assert.deepEqual(projectFileSummary(f.detail, f.evidence.id).records[0].facts, [], "nested endpoint report cannot substitute another original");
});

test("credential absence differs from failure; offline states never turn into an authenticity verdict", () => {
  const f = fixture();
  assert.equal(projectFileSummary(f.detail, f.evidence.id).credentialStatus, "NOT EXAMINED");
  replaceInstrument(f, "c2pa", "1", []); f.receipt.completion = "failed";
  assert.match(projectFileSummary(f.detail, f.evidence.id).credentialStatus, /failed/);
  f.receipt.completion = "complete";
  f.receipt.findings = [fact(f, "c2pa-offline-report", "forensics-cpu-reference/v1", { manifestPresence: "absent", signature: { state: "unknown" }, signerTrust: { state: "unknown" }, raw: { private: "DO-NOT-SURFACE-RAW-CLAIM" } }, {})];
  const p = projectFileSummary(f.detail, f.evidence.id);
  assert.ok(p.records[0].facts.some(x => x.value === "absent" && x.basis === "credential"));
  assert.ok(p.records[0].facts.some(x => x.label.includes("Signer trust") && x.value === "unknown"));
  assert.doesNotMatch(JSON.stringify(p.records[0].facts), /DO-NOT-SURFACE|authentic.*true/i);
});

test("reader statuses outside the projected categories are listed, so an assertion mismatch is not hidden beside valid binding and signature", () => {
  const f = fixture();
  replaceInstrument(f, "c2pa", "1", []); f.receipt.completion = "complete";
  // Shape of the installed reader's report for the C2PA public test file adobe-20220124-E-uri-CA.jpg (reference corpus run 2026-11-01).
  const status = (code) => ({ code, url: "self#jumbf=/c2pa/x/c2pa.assertions/a", explanation: "recorded" });
  f.receipt.findings = [fact(f, "c2pa-offline-report", "forensics-cpu-reference/v1", { manifestPresence: "present",
    assetBinding: { state: "valid", statuses: [status("assertion.dataHash.match")] }, signature: { state: "valid", statuses: [status("claimSignature.validated")] }, signerTrust: { state: "unknown" },
    raw: { reader: { validation_status: [status("assertion.hashedURI.mismatch"), status("signingCredential.untrusted")],
      validation_results: { activeManifest: { success: [status("assertion.dataHash.match"), status("claimSignature.validated")], informational: [], failure: [status("assertion.hashedURI.mismatch")] } },
      manifests: { m: { assertions: [{ data: { code: "injected.manifest.text" } }] } } } } }, {})];
  const facts = projectFileSummary(f.detail, f.evidence.id).records[0].facts, row = facts.find(x => x.label.startsWith("Reader statuses outside these categories"));
  assert.equal(row?.value, "assertion.hashedURI.mismatch, signingCredential.untrusted");
  assert.equal(row.basis, "credential");
  assert.doesNotMatch(JSON.stringify(facts), /injected\.manifest\.text/, "manifest content is never read for status codes");
  f.receipt.findings[0].value.raw.reader.validation_status = [status("assertion.dataHash.match")]; f.receipt.findings[0].value.raw.reader.validation_results = {};
  assert.ok(!projectFileSummary(f.detail, f.evidence.id).records[0].facts.some(x => x.label.startsWith("Reader statuses outside")), "no row when every status is categorised");
});

test("summary tool navigation exposes unavailable service honestly and never alters selected receipts or runs work", async () => {
  const f = fixture(), runtime = await componentRuntime({ clientModules }), selected = [];
  f.workspace.tools = [{ id: "metadata", label: "Metadata", available: false, reason: "Native service unavailable", qualification: "descriptive" }];
  f.workspace.chooseTool = value => selected.push(value); f.workspace.selectedReceipt = f.receipt.id;
  try {
    const { FileSummary } = await runtime.load(summary);
    let tree = runtime.render(FileSummary, { workspace: f.workspace });
    assert.match(renderedText(tree), /Analyzer unavailable: Native service unavailable/);
    await clickRendered(renderedButton(tree, "Use Metadata"));
    assert.deepEqual(selected, ["metadata"]); assert.equal(f.workspace.selectedReceipt, f.receipt.id); assert.deepEqual(f.writes, []);
    f.workspace.evidenceId = id(99);
    tree = runtime.render(FileSummary, { workspace: f.workspace });
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "What is this file?").length, 0, "an abandoned selected source cannot keep the prior summary");
  } finally { runtime.dispose(); }
});

test("the file profile leads with recorded properties and keeps conflicting values and their receipt links separate", async () => {
  const f = fixture(), runtime = await componentRuntime({ clientModules });
  const otherSpec = { ...f.specification, id: id(24), specSha256: sha(7) };
  const otherReceipt = { ...f.receipt, id: id(25), experimentId: otherSpec.id, specSha256: otherSpec.specSha256,
    receiptSha256: sha(8), sealedAt: "2026-10-28T00:00:00Z", findings: [{ ...f.finding, value: [{ "File:FileType": "PNG" }] }] };
  f.detail.experiments.push(otherSpec); f.detail.receipts.push(otherReceipt);
  try {
    const { FileSummary } = await runtime.load(summary), tree = runtime.render(FileSummary, { workspace: f.workspace });
    const profile = renderedNodes(tree, n => n.props["aria-label"] === "File overview")[0];
    assert.ok(profile, "a field-oriented profile is present before technical receipt details");
    assert.match(renderedText(profile), /JPEG/); assert.match(renderedText(profile), /PNG/);
    assert.match(renderedText(profile), /Different recorded values are retained separately/);
    assert.match(renderedText(profile), /What remains uninspected or unavailable/);
    const details = renderedNodes(tree, n => n.type === "details" && n.props["aria-label"] === "Supporting inspection records");
    assert.equal(details.length, 1); assert.notEqual(details[0].props.open, true, "technical records start collapsed");
    const refs = renderedNodes(profile, n => n.type === "button" && n.props["aria-label"] === `View source receipt ${otherReceipt.id} for Parser-observed file type`);
    assert.equal(refs.length, 1); await clickRendered(refs[0]);
    assert.deepEqual(f.opened, [otherReceipt.id]); assert.deepEqual(f.writes, []);
  } finally { runtime.dispose(); }
});
