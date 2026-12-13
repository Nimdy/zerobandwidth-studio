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
import { readAudioWindowInspection, readGovernedAudioWindowPreview } from "@/lib/forensics/audio-window-read-server";
import { AUDIO_WINDOW_INFERENCES, AUDIO_WINDOW_LIMITATIONS, AUDIO_WINDOW_LIMITS, AUDIO_WINDOW_NAMES, AUDIO_WINDOW_SCIENTIFIC_STATUS, AUDIO_WINDOW_STRATEGY, AUDIO_WINDOW_VERSION_OUTPUT } from "@/lib/forensics/audio-window-types";
import { forensicAnalyzerCapabilities, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
import { adoptedAudioWindow, latePolicy } from "./fixtures/audio-window-adopted.mjs";

const verify = (file, expected) => spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", file, ...(expected ? ["--expected-sha256", expected] : [])], { encoding: "utf8", timeout: 60000 });
const archive = record => path.join(forensicRoots().exports, `${record.id}.tar`);
async function rewriteBundle(source, mutate) {
  const raw = await fs.readFile(source), members = new Map();
  for (let offset = 0; offset < raw.length && raw[offset] !== 0;) { const header = Buffer.from(raw.subarray(offset, offset + 512)), name = header.subarray(0, 100).toString().split("\0")[0], length = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/, ""), 8); members.set(name, { header, bytes: Buffer.from(raw.subarray(offset + 512, offset + 512 + length)) }); offset += 512 + Math.ceil(length / 512) * 512; }
  mutate(members);
  const manifest = JSON.parse(members.get("manifest.json").bytes); manifest.files = manifest.files.map(row => ({ ...row, sha256: forensicByteHash(members.get(row.path).bytes), byteLength: members.get(row.path).bytes.length })); members.get("manifest.json").bytes = Buffer.from(canonicalForensicJson(manifest)); members.get("manifest.sha256").bytes = Buffer.from(`${forensicByteHash(members.get("manifest.json").bytes)}\n`);
  const chunks = []; for (const { header, bytes } of members.values()) { header.fill(0, 124, 136); header.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124, 12); header.fill(32, 148, 156); header.write(`${[...header].reduce((s, b) => s + b, 0).toString(8).padStart(6, "0")}\0 `, 148, 8); chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)); }
  const out = `${source}.changed-${randomUUID()}.tar`; await fs.writeFile(out, Buffer.concat([...chunks, Buffer.alloc(1024)])); return out;
}

test("F10.2 types mirror the native contract exactly: limits, names, strategy, inferences, limitations and version output", () => {
  const native = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", "import json,sys;sys.path.insert(0,'forensics-server');import audio_window as a;print(json.dumps(dict(limits=a.LIMITS,names=a.NAMES,strategy=a.STRATEGY,inferences=a.INFERENCES,limitations=a.LIMITATIONS,status=a.SCIENTIFIC_STATUS,version=a.VERSION_OUTPUT)))"], { encoding: "utf8" }));
  assert.deepEqual({ limits: { ...AUDIO_WINDOW_LIMITS }, names: { ...AUDIO_WINDOW_NAMES }, strategy: { ...AUDIO_WINDOW_STRATEGY }, inferences: { ...AUDIO_WINDOW_INFERENCES }, limitations: [...AUDIO_WINDOW_LIMITATIONS], status: AUDIO_WINDOW_SCIENTIFIC_STATUS, version: AUDIO_WINDOW_VERSION_OUTPUT }, native);
  const p = latePolicy(10 ** 8, 262144);
  assert.deepEqual(parseForensicAnalyzerParameters("audio-window-inspection", p), p);
  for (const bad of [{ ...p, sampleCount: 1 }, { ...p, sampleCount: 262145 }, { ...p, version: "audio-inspection/v1" }, { ...p, videoStreamIndex: null }, latePolicy(AUDIO_WINDOW_LIMITS.maxDecodedSampleFrames - 1, 2)])
    assert.throws(() => parseForensicAnalyzerParameters("audio-window-inspection", bad));
  assert.deepEqual(forensicAnalyzerCapabilities("audio-window-inspection"), { maxInputBytes: 134217728, maxPixels: 16777216, maxDecodedFrames: 262144, maxDurationSeconds: 3600, maxOutputs: 64, maxOutputBytes: 268435456, maxTasks: 32 });
});

test("F10.2 reads a sealed late window: exact requested/measured coverage, census identity, recomputed findings and only its own governed WAV", async () => {
  const f = await adoptedAudioWindow(), view = await readAudioWindowInspection(f.receipt.id, f.caseRecord.id), r = view.report;
  assert.deepEqual([r.coverage.requestedStartSample, r.coverage.actualStartSample, r.coverage.actualSampleCount], [488013, 488013, 4097]);
  assert.equal(r.census.decodedSampleFrames, 8000 * 75 + 333); assert.equal(r.coverage.coveringFirstSample, r.coverage.coveringFirstFrame * 1024);
  assert.equal(view.navigation, null, "no navigation receipt in this case, so no agreement is claimed");
  assert.equal(view.preview.url, `/api/forensics/artifacts/${f.outputByName["audio-04-preview.wav"].id}?caseId=${f.caseRecord.id}&display=audio-window&receiptId=${f.receipt.id}`);
  const wav = await readGovernedAudioWindowPreview(f.receipt.id, f.caseRecord.id, f.outputByName["audio-04-preview.wav"].id);
  assert.deepEqual(wav.bytes, f.blobs["audio-04-preview.wav"]); assert.deepEqual(wav.bytes.subarray(80), f.blobs["audio-03-selected.raw"]);
  for (const other of ["audio-03-selected.raw", "audio-02-covering.raw", "report.json"])
    await assert.rejects(readGovernedAudioWindowPreview(f.receipt.id, f.caseRecord.id, f.outputByName[other].id), /Only this complete audio window receipt's exact governed WAV/);
  assert.deepEqual(f.receipt.findings.find(x => x.id === "audio-selected-sample-frames").scope, { sourceSha256: f.evidence.original.sha256, streamIndex: 0, startSample: 488013, sampleCount: 4097 });
});

test("F10.2 adoption refuses plausible substitutions that do not recompute from the retained census and covering frames", async () => {
  const cases = [
    ["rehashed measurement", { reportChange: r => { r.channels[1].sumQ = String(BigInt(r.channels[1].sumQ) + 1n); } }, /do not recompute/],
    ["selected PCM of another window", { blobChange: b => { const s = Buffer.from(b["audio-03-selected.raw"]); s.writeInt16LE(s.readInt16LE(0) ^ 1, 0); b["audio-03-selected.raw"] = s; } }, /do not recompute/],
    ["covering frame bytes", { blobChange: b => { const c = Buffer.from(b["audio-02-covering.raw"]); c[c.length >> 1] ^= 1; b["audio-02-covering.raw"] = c; } }, /do not recompute|checksum/],
    ["census claiming another extent", { blobChange: b => { const text = b["command-02.stderr"].toString(), at = text.lastIndexOf("nb_samples:"), m = /^nb_samples:(\d+)/.exec(text.slice(at)); assert.ok(m); b["command-02.stderr"] = Buffer.from(text.slice(0, at) + `nb_samples:${Number(m[1]) + 1}` + text.slice(at + m[0].length)); } }, /do not recompute|checksum|census/],
    ["whole-stream digest", { blobChange: b => { b["audio-01-census.sha256"] = Buffer.from(`SHA256=${"0".repeat(64)}\n`); } }, /do not recompute/],
    ["extraction of other frames", { executionChange: e => { e.commands[2].arguments = e.commands[2].arguments.map(a => a.replace(/^aselect=between\(n\\,(\d+)/, (_, k) => `aselect=between(n\\,${Number(k) + 1}`)); } }, /exact recipe/],
    ["seeking decode", { executionChange: e => { e.commands[1].arguments.splice(e.commands[1].arguments.indexOf("-i"), 0, "-ss", "61"); } }, /exact recipe/],
    ["unpinned decoder", { executionChange: e => { e.commands[1].executableSha256 = "0".repeat(64); } }, /pins/],
    ["owned child stdout", { blobChange: b => { const v = JSON.parse(b["command-04.stdout"]); v.channels[0].zeroCount += 1; b["command-04.stdout"] = Buffer.from(JSON.stringify(v)); } }, /actual stdout/],
    ["published finding", { findingsChange: fs => { fs[0].value += 1; } }, /findings or limitations differ/],
  ];
  for (const [label, change, expected] of cases) await assert.rejects(adoptedAudioWindow({ ...change, seal: false }), expected, label);
});

test("F10.2 WAV ancestry is closed to the same attempt's selected PCM", async () => {
  const f = await adoptedAudioWindow({ seal: false }), ds = store.listCaseDerivations(f.spec.caseId);
  const input = { caseId: f.spec.caseId, evidenceId: f.evidence.id, experimentId: f.spec.id, attemptId: f.attempt.id, analyzer: f.spec.analyzer, parametersSha256: f.spec.parametersSha256, parents: [f.outputByName["audio-03-selected.raw"]], role: "display-proxy" };
  assert.equal(store.isAudioWindowDisplayParent(input, "audio-04-preview.wav", f.spec, ds), true);
  for (const mutate of [i => { i.attemptId = randomUUID(); }, i => { i.parents = [f.outputByName["audio-02-covering.raw"]]; }, i => { i.parents = [f.evidence.original]; }, i => { i.parents.push(f.evidence.original); }, i => { i.role = "analysis-report"; }, i => { i.analyzer = { ...i.analyzer, id: "audio-inspection" }; }]) {
    const changed = structuredClone(input); mutate(changed); assert.equal(store.isAudioWindowDisplayParent(changed, "audio-04-preview.wav", f.spec, ds), false);
  }
  for (const name of ["audio-03-preview.wav", "preview.wav", "audio-03-selected.raw"]) assert.equal(store.isAudioWindowDisplayParent(input, name, f.spec, ds), false);
  assert.equal(store.isAudioInspectionDisplayParent(input, "audio-04-preview.wav", f.spec, ds), false, "F10.1's rule grants nothing to F10.2");
  await assert.rejects(store.adoptDerivedArtifact({ ...input, parents: [f.outputByName["audio-02-covering.raw"]] }, "audio-04-preview.wav"), /Derived parents/);
});

test("F10.2 sealed exports verify offline with or without originals; rehashed lineage and measurement substitutions are refused", async () => {
  const f = await adoptedAudioWindow(), before = canonicalForensicJson(store.getForensicReceipt(f.receipt.id));
  for (const includeOriginals of [true, false]) {
    const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals }), result = verify(archive(exported), exported.sha256);
    assert.equal(result.status, 0, result.stderr || result.stdout); assert.equal(JSON.parse(result.stdout).status, "verified");
  }
  assert.equal(canonicalForensicJson(store.getForensicReceipt(f.receipt.id)), before, "export never changes the sealed receipt");
  const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals: true });
  const parent = await rewriteBundle(archive(exported), m => { const ds = JSON.parse(m.get("derivations.json").bytes); ds.find(d => d.outputName === "audio-04-preview.wav").parents = [f.outputByName["audio-02-covering.raw"]]; m.get("derivations.json").bytes = Buffer.from(canonicalForensicJson(ds)); });
  assert.equal(verify(parent).status, 1);
});

test("F10.2 export admission refuses a rehashed measurement instead of exporting an unverified success", async () => {
  const f = await adoptedAudioWindow({ validate: false, reportChange: r => { r.channels[0].zeroCount += 1; r.channels[0].zeroFraction = { numerator: String(r.channels[0].zeroCount), denominator: String(r.channels[0].sampleCount) }; } });
  await assert.rejects(exportForensicReceipt(f.receipt.id, { includeOriginals: true }), /do not recompute/);
});

/** The bundle verifier's own recomputation, called in process on the sealed records so a coherent substitution
 * reaches it (inside an archive the receipt seal would refuse first). */
function verifierWindow(f, mutation) {
  const files = Object.fromEntries(Object.entries(f.outputByName).map(([name, artifact]) => [artifact.id, f.blobs[name].toString("base64")]));
  const program = `import base64,importlib.util,json,sys
spec_=importlib.util.spec_from_file_location('verifier','scripts/verify-forensic-bundle.py');v=importlib.util.module_from_spec(spec_);spec_.loader.exec_module(v)
d=json.load(sys.stdin);files={k:base64.b64decode(x) for k,x in d['files'].items()};names={a['id']:n for n,a in d['byName'].items()}
m=d['mutation']
if m=='report':
    for n in ('report.json','command-04.stdout'):
        r=json.loads(files[d['byName'][n]['id']]);r['channels'][0]['sumQ']=str(int(r['channels'][0]['sumQ'])+1);files[d['byName'][n]['id']]=json.dumps(r).encode()
if m=='selected':
    b=bytearray(files[d['byName']['audio-03-selected.raw']['id']]);b[0]^=1;files[d['byName']['audio-03-selected.raw']['id']]=bytes(b)
if m=='finding':d['receipt']['findings'][0]['value']+=1
if m=='seek':d['receipt']['execution']['service']['commands'][1]['arguments'].insert(0,'-ss')
try:v.validate_audio_window(d['spec'],d['receipt'],{x['output']['id']:x for x in d['derivations']},lambda a,cap:files[a['id']]);print('verified')
except ValueError as e:print('refused:'+str(e))`;
  return execFileSync("python3", ["-I", "-B", "-c", program], { input: JSON.stringify({ spec: store.getExperimentSpec(f.spec.id), receipt: store.getForensicReceipt(f.receipt.id), derivations: store.listCaseDerivations(f.caseRecord.id), files, byName: f.outputByName, mutation }), encoding: "utf8", maxBuffer: 64 * 1024 ** 2 }).trim();
}
test("F10.2 offline verifier recomputes the window itself and refuses coherent report, PCM, finding and command substitutions", async () => {
  const f = await adoptedAudioWindow({ policy: latePolicy(8000 * 70 + 5, 3000) });
  assert.equal(verifierWindow(f, null), "verified");
  for (const [mutation, reason] of [["report", /report does not recompute/], ["selected", /selected PCM is not the exact covering slice/], ["finding", /published findings/], ["seek", /exact governed command/]])
    assert.match(verifierWindow(f, mutation), reason, mutation);
});

test("F10.2 failed and cancelled receipts export and verify with no measurement, findings or playback", async () => {
  for (const terminalStatus of ["failed", "cancelled"]) {
    const f = await adoptedAudioWindow({ emptyFailure: true, completion: "failed", terminalStatus }), view = await readAudioWindowInspection(f.receipt.id, f.caseRecord.id);
    assert.deepEqual([view.report, view.preview, view.nativeArtifacts, f.receipt.findings.length], [null, null, null, 0]);
    const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals: true }), result = verify(archive(exported), exported.sha256);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});
