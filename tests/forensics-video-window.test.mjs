import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { forensicRoots } from "@/lib/forensics/storage";
import { canonicalForensicJson, forensicByteHash } from "@/lib/forensics/canonical";
import { readVideoWindowInspection } from "@/lib/forensics/video-window-read-server";
import { VIDEO_WINDOW_CODECS, VIDEO_WINDOW_CONTAINERS, VIDEO_WINDOW_DECODER, VIDEO_WINDOW_INFERENCES, VIDEO_WINDOW_LIMITATIONS, VIDEO_WINDOW_LIMITS, VIDEO_WINDOW_MISSING_PTS, VIDEO_WINDOW_NAMES,
  VIDEO_WINDOW_SCIENTIFIC_STATUS, VIDEO_WINDOW_STRATEGY, VIDEO_WINDOW_VERSION_OUTPUT } from "@/lib/forensics/video-window-types";
import { forensicAnalyzerCapabilities, forensicAnalyzerResources, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
import { coverageFor } from "@/lib/forensics/investigation-map";
import { intervalInspections } from "@/lib/forensics/interval-inspection";
import { assertInvestigatorVideoCoverage, nativeVideoCoverage } from "@/lib/forensics/investigator-contracts";
import { adoptedVideoWindow, lateVideoPolicy } from "./fixtures/video-window-adopted.mjs";

const verify = (file, expected) => spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", file, ...(expected ? ["--expected-sha256", expected] : [])], { encoding: "utf8", timeout: 120000 });
const archive = record => path.join(forensicRoots().exports, `${record.id}.tar`);
async function rewriteBundle(source, mutate) {
  const raw = await fs.readFile(source), members = new Map();
  for (let offset = 0; offset < raw.length && raw[offset] !== 0;) { const header = Buffer.from(raw.subarray(offset, offset + 512)), name = header.subarray(0, 100).toString().split("\0")[0], length = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/, "").trim(), 8); members.set(name, { header, bytes: Buffer.from(raw.subarray(offset + 512, offset + 512 + length)) }); offset += 512 + Math.ceil(length / 512) * 512; }
  mutate(members);
  const manifest = JSON.parse(members.get("manifest.json").bytes); manifest.files = manifest.files.map(row => ({ ...row, sha256: forensicByteHash(members.get(row.path).bytes), byteLength: members.get(row.path).bytes.length })); members.get("manifest.json").bytes = Buffer.from(canonicalForensicJson(manifest));
  const chunks = []; for (const { header, bytes } of members.values()) { header.fill(0, 124, 136); header.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124, 12); header.fill(32, 148, 156); header.write(`${[...header].reduce((s, b) => s + b, 0).toString(8).padStart(6, "0")}\0 `, 148, 8); chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)); }
  const out = `${source}.changed-${randomUUID()}.tar`; await fs.writeFile(out, Buffer.concat([...chunks, Buffer.alloc(1024)])); return out;
}

test("F7.4 types mirror the native contract exactly: limits, names, decoder pins, strategy, codecs, inferences, limitations and version output", () => {
  const native = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", "import json,sys;sys.path.insert(0,'forensics-server');import video_window as v;print(json.dumps(dict(limits=v.LIMITS,names=v.NAMES,decoder=v.DECODER,strategy=v.STRATEGY,codecs=list(v.CODECS),containers=list(v.CONTAINERS),inferences=v.INFERENCES,limitations=v.LIMITATIONS,status=v.SCIENTIFIC_STATUS,version=v.VERSION_OUTPUT,missing=v.MISSING_PTS)))"], { encoding: "utf8" }));
  assert.deepEqual({ limits: { ...VIDEO_WINDOW_LIMITS }, names: { ...VIDEO_WINDOW_NAMES }, decoder: { ...VIDEO_WINDOW_DECODER }, strategy: { ...VIDEO_WINDOW_STRATEGY }, codecs: [...VIDEO_WINDOW_CODECS], containers: [...VIDEO_WINDOW_CONTAINERS],
    inferences: { ...VIDEO_WINDOW_INFERENCES }, limitations: [...VIDEO_WINDOW_LIMITATIONS], status: VIDEO_WINDOW_SCIENTIFIC_STATUS, version: VIDEO_WINDOW_VERSION_OUTPUT, missing: VIDEO_WINDOW_MISSING_PTS }, native);
  const p = lateVideoPolicy(65520, 16);
  assert.deepEqual(parseForensicAnalyzerParameters("video-window-inspection", p), p);
  assert.deepEqual(parseForensicAnalyzerParameters("video-window-inspection", lateVideoPolicy(65535, 1)), lateVideoPolicy(65535, 1));
  for (const bad of [lateVideoPolicy(65535, 2), { ...p, frameCount: 17 }, { ...p, frameCount: 0 }, { ...p, version: "video-inspection/v1" }, { ...p, seek: 0 }, lateVideoPolicy(-1, 2)])
    assert.throws(() => parseForensicAnalyzerParameters("video-window-inspection", bad));
  assert.deepEqual(forensicAnalyzerCapabilities("video-window-inspection"), { maxInputBytes: 134217728, maxPixels: 4194304, maxDecodedFrames: 65536, maxDurationSeconds: 60, maxOutputs: 64, maxOutputBytes: 268435456, maxTasks: 32 });
  assert.deepEqual(forensicAnalyzerResources("video-window-inspection"), { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 900, gpu: false });
  const nativeResources = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", "import json,sys;sys.path.insert(0,'forensics-server');import protocol;print(json.dumps(protocol.resources('video-window-inspection')))"], { encoding: "utf8" }));
  assert.deepEqual(forensicAnalyzerResources("video-window-inspection"), nativeResources);
});

test("F7.4 reads a sealed late window: exact ordinals, retained native frames, governed stills, recomputed findings and measured coverage", async () => {
  const f = await adoptedVideoWindow(), view = await readVideoWindowInspection(f.receipt.id, f.caseRecord.id), r = view.report;
  assert.deepEqual([r.coverage.requestedStartOrdinal, r.coverage.actualFirstOrdinal, r.coverage.actualLastOrdinal, r.coverage.actualFrameCount], [12000, 12000, 12003, 4]);
  assert.deepEqual(r.coverage.decodedPrefixNotInspected, [0, 11999]);
  assert.equal(r.census.decodedPrefixFrames, 12004); assert.equal(r.census.extractionReproducedCensus, true); assert.equal(r.probe.joinedFrames, 12004);
  assert.deepEqual(r.frames.map(x => x.outputOrdinal), [12000, 12001, 12002, 12003]);
  assert.deepEqual(view.natives.map(a => a.sha256), ["frame-000.raw", "frame-001.raw", "frame-002.raw", "frame-003.raw"].map(n => forensicByteHash(f.blobs[n])));
  assert.deepEqual(view.previews.map(p => p.url), view.previews.map(p => `/api/forensics/artifacts/${p.artifact.id}?caseId=${f.caseRecord.id}&display=png`));
  assert.equal(view.navigation, null, "no navigation receipt in this case, so no coordinate agreement is claimed");
  assert.deepEqual(f.receipt.findings.find(x => x.id === "video-window-selected-frame-count").scope, { sourceSha256: f.evidence.original.sha256, streamIndex: 0, startOrdinal: 12000, frameCount: 4 });
  assert.ok(f.receipt.findings.filter(x => x.kind === "unknown").every(x => x.value === "UNKNOWN") && f.receipt.findings.some(x => x.id === "video-window-authenticity"));
  const detail = store.getCaseDetail(f.caseRecord.id);
  assert.deepEqual(coverageFor(detail, f.evidence.id).tracks.find(t => t.id === "measured").intervals.map(i => [i.start, i.end, i.analyzerId]), [[12000, 12003, "video-window-inspection"]]);
  assert.deepEqual(intervalInspections(detail, f.evidence.id, "video").map(x => [x.analyzerId, x.phase, x.measured]), [["video-window-inspection", "complete", { start: 12000, end: 12003, count: 4, streamIndex: 0, findingId: "video-window-selected-frame-count" }]]);
});

test("F7.4 records missing primary timestamps as UNKNOWN and never substitutes another clock", async () => {
  const f = await adoptedVideoWindow({ policy: lateVideoPolicy(9704, 3), options: { pts: "missing" } }), r = (await readVideoWindowInspection(f.receipt.id, f.caseRecord.id)).report;
  const missing = r.frames.find(x => x.outputOrdinal === 9705); // the synthetic control omits frame.pts where n % 97 === 5
  assert.deepEqual([missing.rawPts, missing.timestampStatus, missing.presentationTime, missing.timestampReason], [null, "UNKNOWN", null, VIDEO_WINDOW_MISSING_PTS]);
  assert.equal(r.timing.cadenceSummary.status, "NOT_APPLICABLE"); assert.ok(r.timing.prefix.missingPrimaryPts.count > 90);
});

test("F7.4 adoption refuses plausible substitutions that do not recompute from the retained census, probe, extraction and frames", async () => {
  const flip = (b, name) => { const x = Buffer.from(b[name]); x[x.length >> 1] ^= 1; b[name] = x; };
  const cases = [
    ["frames swapped between ordinals", { blobChange: b => { [b["frame-001.raw"], b["frame-002.raw"]] = [b["frame-002.raw"], b["frame-001.raw"]]; } }, /not census decoder-output ordinal 12001/],
    ["one native byte", { blobChange: b => flip(b, "frame-003.raw") }, /not census decoder-output ordinal 12003/],
    ["census claiming another frame", { blobChange: b => { b["command-03.stderr"] = Buffer.from(b["command-03.stderr"].toString().replace(/(n:5000 .*? checksum:)[0-9A-F]{8}/, "$100000000")); } }, /did not reproduce the census/],
    ["rehashed report field", { reportChange: r => { r.frames[0].pictureType = r.frames[0].pictureType === "B" ? "P" : "B"; } }, /does not recompute/],
    ["seeking decode", { executionChange: e => { e.commands[3].arguments.splice(e.commands[3].arguments.indexOf("-i"), 0, "-ss", "500"); } }, /exact recipe/],
    ["another window extracted", { executionChange: e => { e.commands[3].arguments = e.commands[3].arguments.map(a => a.replace("between(n\\,12000", "between(n\\,12001")); } }, /exact recipe/],
    ["unpinned decoder", { executionChange: e => { e.commands[2].executableSha256 = "0".repeat(64); } }, /pins/],
    ["owned child stdout", { blobChange: b => { const v = JSON.parse(b["command-06.stdout"]); v.census.keyFrameCount += 1; b["command-06.stdout"] = Buffer.from(JSON.stringify(v)); } }, /actual stdout/],
    ["FFprobe decoding errors", { blobChange: b => { b["command-02.stderr"] = Buffer.from("[h264 @ 0x1] error while decoding MB 1 1\n"); } }, /FFprobe decoding errors/],
    ["published finding", { findingsChange: fs => { fs[0].value += 1; } }, /findings or limitations differ/],
  ];
  for (const [label, change, expected] of cases) await assert.rejects(adoptedVideoWindow({ ...change, seal: false }), expected, label);
});

test("F7.4 still ancestry is closed to the same attempt's native frame of the same index", async () => {
  const f = await adoptedVideoWindow({ seal: false }), ds = store.listCaseDerivations(f.spec.caseId);
  const input = { caseId: f.spec.caseId, evidenceId: f.evidence.id, experimentId: f.spec.id, attemptId: f.attempt.id, analyzer: f.spec.analyzer, parametersSha256: f.spec.parametersSha256, parents: [f.outputByName["frame-001.raw"]], role: "display-proxy" };
  assert.equal(store.isVideoWindowDisplayParent(input, "preview-001.png", f.spec, ds), true);
  for (const mutate of [i => { i.attemptId = randomUUID(); }, i => { i.parents = [f.outputByName["frame-002.raw"]]; }, i => { i.parents = [f.evidence.original]; }, i => { i.parents.push(f.evidence.original); }, i => { i.role = "analysis-report"; }, i => { i.analyzer = { ...i.analyzer, id: "video-inspection" }; }]) {
    const changed = structuredClone(input); mutate(changed); assert.equal(store.isVideoWindowDisplayParent(changed, "preview-001.png", f.spec, ds), false);
  }
  for (const name of ["preview-002.png", "preview-004.png", "preview.png", "frame-001.raw"]) assert.equal(store.isVideoWindowDisplayParent(input, name, f.spec, ds), false, name);
  assert.equal(store.isVideoInspectionDisplayParent(input, "preview-001.png", f.spec, ds), false, "F7.2's rule grants nothing to F7.4");
  await assert.rejects(store.adoptDerivedArtifact({ ...input, parents: [f.outputByName["frame-002.raw"]] }, "preview-001.png"), /Derived parents/);
});

test("F7.4 sealed exports verify offline with or without originals; rehashed lineage and unverified measurements are refused", async () => {
  const f = await adoptedVideoWindow(), before = canonicalForensicJson(store.getForensicReceipt(f.receipt.id));
  for (const includeOriginals of [true, false]) {
    const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals }), result = verify(archive(exported), exported.sha256);
    assert.equal(result.status, 0, result.stderr || result.stdout); assert.equal(JSON.parse(result.stdout).status, "verified");
  }
  assert.equal(canonicalForensicJson(store.getForensicReceipt(f.receipt.id)), before, "export never changes the sealed receipt");
  const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals: true });
  const parent = await rewriteBundle(archive(exported), m => { const ds = JSON.parse(m.get("derivations.json").bytes); ds.find(d => d.outputName === "preview-000.png").parents = [f.outputByName["frame-001.raw"]]; m.get("derivations.json").bytes = Buffer.from(canonicalForensicJson(ds)); });
  assert.equal(verify(parent).status, 1);
  const unverified = await adoptedVideoWindow({ validate: false, reportChange: r => { r.census.keyFrameCount += 1; } });
  await assert.rejects(exportForensicReceipt(unverified.receipt.id, { includeOriginals: true }), /does not recompute/);
});

/** The bundle verifier's own recomputation, called in process on the sealed records so a coherent substitution
 * reaches it (inside an archive the receipt seal would refuse first). */
function verifierWindow(f, mutation) {
  const files = Object.fromEntries(Object.entries(f.outputByName).map(([name, artifact]) => [artifact.id, f.blobs[name].toString("base64")]));
  const program = `import base64,importlib.util,json,sys
spec_=importlib.util.spec_from_file_location('verifier','scripts/verify-forensic-bundle.py');v=importlib.util.module_from_spec(spec_);spec_.loader.exec_module(v)
d=json.load(sys.stdin);files={k:base64.b64decode(x) for k,x in d['files'].items()};m=d['mutation']
if m=='report':
    for n in ('report.json','command-06.stdout'):
        r=json.loads(files[d['byName'][n]['id']]);r['frames'][0]['adler32']='00000000';files[d['byName'][n]['id']]=json.dumps(r).encode()
if m=='frame':
    b=bytearray(files[d['byName']['frame-002.raw']['id']]);b[7]^=1;files[d['byName']['frame-002.raw']['id']]=bytes(b)
if m=='finding':d['receipt']['findings'][0]['value']+=1
if m=='seek':d['receipt']['execution']['service']['commands'][2]['arguments'].insert(0,'-ss')
try:v.validate_video_window(d['spec'],d['receipt'],{x['output']['id']:x for x in d['derivations']},lambda a,cap:files[a['id']]);print('verified')
except ValueError as e:print('refused:'+str(e))`;
  return execFileSync("python3", ["-I", "-B", "-c", program], { input: JSON.stringify({ spec: store.getExperimentSpec(f.spec.id), receipt: store.getForensicReceipt(f.receipt.id), derivations: store.listCaseDerivations(f.caseRecord.id), files, byName: f.outputByName, mutation }), encoding: "utf8", maxBuffer: 256 * 1024 ** 2 }).trim();
}
test("F7.4 offline verifier recomputes the window itself and refuses coherent report, frame, finding and command substitutions", async () => {
  const f = await adoptedVideoWindow({ policy: lateVideoPolicy(8190, 3) });
  assert.equal(verifierWindow(f, null), "verified");
  for (const [mutation, reason] of [["report", /report does not recompute/], ["frame", /retained frame 8192 is not its census ordinal/], ["finding", /published findings/], ["seek", /exact governed command/]])
    assert.match(verifierWindow(f, mutation), reason, mutation);
});

test("F7.4 failed and cancelled receipts export and verify with no measurement, findings, stills or coverage", async () => {
  for (const terminalStatus of ["failed", "cancelled"]) {
    const f = await adoptedVideoWindow({ emptyFailure: true, completion: "failed", terminalStatus }), view = await readVideoWindowInspection(f.receipt.id, f.caseRecord.id);
    assert.deepEqual([view.report, view.previews.length, view.natives.length, f.receipt.findings.length], [null, 0, 0, 0]);
    assert.deepEqual(coverageFor(store.getCaseDetail(f.caseRecord.id), f.evidence.id).tracks.find(t => t.id === "measured").intervals, [], "a refusal or cancellation adds zero coverage");
    const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals: true }), result = verify(archive(exported), exported.sha256);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});

test("F7.4 native frames associate with a video interval anchor through F7.2's exact primary-PTS rule, and nothing else does", async () => {
  const f = await adoptedVideoWindow(), r = (await readVideoWindowInspection(f.receipt.id, f.caseRecord.id)).report, coverage = nativeVideoCoverage(r);
  assert.deepEqual(coverage.frames.map(x => x.outputOrdinal), [12000, 12001, 12002, 12003]);
  const index = { frames: r.frames.map(x => ({ rawPts: x.rawPts, relativeTime: x.sourceRelativeTime })) };
  const navigation = { report: { clockMapping: { sourceOriginPts: r.timing.sourceFirstRawPts, sourceTimeBase: r.timing.streamTimeBase } }, sourceIndex: index };
  const anchor = { kind: "video-interval", streamIndex: 0, start: { numerator: "12000", denominator: "25" }, endExclusive: { numerator: "12004", denominator: "25" } };
  assertInvestigatorVideoCoverage(anchor, coverage, navigation, [12001, 12002], false);
  assertInvestigatorVideoCoverage({ ...anchor, endExclusive: { numerator: "12003", denominator: "25" } }, coverage, navigation, [12000, 12001, 12002, 12003], true);
  assert.throws(() => assertInvestigatorVideoCoverage(anchor, coverage, navigation, [12000, 12001], true), /whole|exceeds|cover/i, "a whole-interval claim needs frames spanning the anchor");
  assert.throws(() => assertInvestigatorVideoCoverage(anchor, coverage, navigation, [11999, 12000], false), /exceeds actual selected-frame coverage/);
  assert.throws(() => assertInvestigatorVideoCoverage(anchor, coverage, navigation, [12001, 12003], false), /adjacent ordered selection/);
  assert.throws(() => assertInvestigatorVideoCoverage({ ...anchor, streamIndex: 1 }, coverage, navigation, [12001], false), /shared primary-PTS origin/);
  assert.throws(() => assertInvestigatorVideoCoverage(anchor, coverage, { ...navigation, report: { clockMapping: { ...navigation.report.clockMapping, sourceOriginPts: "1" } } }, [12001], false), /shared primary-PTS origin/);
  assert.throws(() => assertInvestigatorVideoCoverage({ ...anchor, endExclusive: { numerator: "12002", denominator: "25" } }, coverage, navigation, [12002], false), /outside the analyst's anchored interval/);
  assert.throws(() => assertInvestigatorVideoCoverage(anchor, coverage, { ...navigation, sourceIndex: { frames: [...index.frames, index.frames[1]] } }, [12001], false), /unavailable or ambiguous/);
});
