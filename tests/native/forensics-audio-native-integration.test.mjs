/** Explicit F10.1 native integration gate; never ordinary npm-test work.
 * Requires the private CPU/device-fenced DGX source snapshot and capsule.
 * Only the local UDS transport and host readiness observation are test seams;
 * acquisition, database, admission, Service/Runner, children, adoption,
 * receipts, read routes, cancellation and offline export are real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const SCIENCE = 'DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT';

async function bridge(root, capsule, task, serverSource, diagnostics) {
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/audio_native_stdio_bridge.py'),
    '--task-root', task, '--root', root, '--capsule', capsule, '--server-source', serverSource], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let stderr = '', sequence = 0, closedProof = null, exit = null, firstFailure = null;
  const sensitiveTokens = new Set(), pending = new Map();
  function errorDetails(error) {
    const redact = value => { let text = String(value ?? ''); for (const token of sensitiveTokens) text = text.replaceAll(token, '[redacted lease token]'); return text; };
    return { message: redact(error?.message ?? error), stack: redact(error?.stack ?? '') };
  }
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  let acceptReady, rejectReady;
  const ready = new Promise((resolve, reject) => { acceptReady = resolve; rejectReady = reject; });
  const startup = setTimeout(() => rejectReady(new Error(`Native Service startup timed out: ${stderr}`)), 20_000);
  child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-1024 * 1024); });
  lines.on('line', line => {
    try {
      assert.ok(Buffer.byteLength(line) <= 8 * 1024 ** 2); const value = JSON.parse(line);
      if (value.kind === 'ready') { clearTimeout(startup); acceptReady(value); return; }
      if (value.kind === 'closed') { closedProof = value; return; }
      const request = pending.get(value.id); assert.ok(request, 'Native bridge returned an unrequested response');
      pending.delete(value.id); clearTimeout(request.timer);
      if (value.ok) request.resolve(value.result); else request.reject(new Error(`Actual Service refused ${value.error?.code}: ${value.error?.message}`));
    } catch (error) { rejectReady(error); for (const request of pending.values()) request.reject(error); }
  });
  const exited = new Promise(resolve => child.once('close', (code, signal) => {
    exit = { code, signal }; clearTimeout(startup);
    const error = new Error(`Native Service bridge exited ${code}/${signal}: ${stderr}`);
    rejectReady(error); for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); } resolve(exit);
  }));
  const initial = await ready;
  return { initial, errorDetails, get requestCount() { return sequence; }, get firstFailure() { return firstFailure; },
    async call(request) {
      if (typeof request.leaseToken === 'string' && request.leaseToken.length) sensitiveTokens.add(request.leaseToken);
      const id = ++sequence;
      try {
        assert.equal(exit, null); assert.ok(id <= 512);
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Native request ${request.action} timed out: ${stderr}`)); }, 15_000);
          pending.set(id, { resolve, reject, timer }); child.stdin.write(`${JSON.stringify({ id, request })}\n`);
        });
      } catch (error) {
        if (!firstFailure) { firstFailure = { id, action: request.action, count: sequence, ...errorDetails(error) }; await fs.writeFile(path.join(diagnostics, 'TRANSPORT_FAILURE.json'), JSON.stringify(firstFailure, null, 2), { flag: 'wx' }); }
        throw error;
      }
    },
    async close() {
      child.stdin.end(); const timed = await Promise.race([exited, delay(10_000).then(() => null)]);
      if (timed === null) { child.kill('SIGTERM'); await exited; throw new Error(`Native Service did not settle before close: ${stderr}`); }
      assert.equal(timed.code, 0, stderr); assert.equal(closedProof?.allExecutionsSettled, true); return { ...closedProof, stderr };
    },
  };
}

/** Frozen bounded job budget. Each entry is one actual ordinary CPU job.
 * Controls are owned constructed media, never independent captured references. */
export const AUDIO_NATIVE_PLAN = Object.freeze([
  { label: 's16-nonzero-window', source: 's16', start: 4093, count: 8192, outcome: 'complete' },
  { label: 's32-native-codes', source: 's32', start: 3, count: 4096, outcome: 'complete' },
  { label: 'finite-float-bits', source: 'float', start: 3, count: 4096, outcome: 'complete' },
  { label: 'aac-native-packing', source: 'aac', start: 1537, count: 4096, outcome: 'complete' },
  { label: 'av-generated-timestamp-gap', source: 'av-gap', start: 4093, count: 8192, stream: 1, video: 0, outcome: 'complete' },
  { label: 'nonfinite-selected-refusal', source: 'nonfinite', start: 3, count: 8192, outcome: 'failed' },
  { label: 'unsupported-u8-refusal', source: 'unsupported', start: 3, count: 4096, outcome: 'failed' },
  { label: 'malformed-container-refusal', source: 'malformed', start: 0, count: 4096, outcome: 'failed' },
  { label: 'coherent-source-substitution', source: 's16', start: 4093, count: 8192, mutation: 'source', outcome: 'failed' },
  { label: 'coherent-window-substitution', source: 's16', start: 4093, count: 8192, mutation: 'window', outcome: 'failed' },
  { label: 'coherent-wav-byte-substitution', source: 's16', start: 4093, count: 8192, mutation: 'wav', outcome: 'failed' },
  { label: 'cancelled-persisted-audio-child', source: 's16', start: 4093, count: 8192, cancel: true, outcome: 'cancelled' },
]);
function reduced(n, d = 1n) {
  n = BigInt(n); d = BigInt(d); let a = n < 0n ? -n : n, b = d;
  while (b) [a, b] = [b, a % b]; return { numerator: String(n / a), denominator: String(d / a) };
}
/** Independent scalar-bit oracle over adopted selected raw bytes. It never
 * imports the native Python method or reads display WAV amplitudes as truth. */
function exactChannelTruth(raw, report, channelIndex) {
  const d = BigInt(report.native.scalarScaleDenominator), bytes = report.native.scalarBits / 8, channels = report.native.channelCount;
  const values = [], negativeZeros = [], start = report.coverage.actualStartSample;
  for (let i = 0; i < report.coverage.actualSampleCount; i++) {
    const offset = (i * channels + channelIndex) * bytes;
    if (report.native.storedSampleFormat === 's16le') { values.push(BigInt(raw.readInt16LE(offset))); negativeZeros.push(false); }
    else if (report.native.storedSampleFormat === 's32le') { values.push(BigInt(raw.readInt32LE(offset))); negativeZeros.push(false); }
    else {
      const bits = raw.readUInt32LE(offset), exponent = (bits >>> 23) & 255, mantissa = BigInt(bits & 0x7fffff);
      assert.notEqual(exponent, 255, 'Successful selected float control must be finite');
      const magnitude = exponent === 0 ? mantissa : ((1n << 23n) + mantissa) << BigInt(exponent - 1);
      values.push(bits >>> 31 ? -magnitude : magnitude); negativeZeros.push(bits === 0x80000000);
    }
  }
  const n = values.length, minimum = values.reduce((a, b) => a < b ? a : b), maximum = values.reduce((a, b) => a > b ? a : b);
  const sum = values.reduce((a, b) => a + b, 0n), squares = values.reduce((a, b) => a + b * b, 0n), zeros = values.filter(v => v === 0n).length;
  const runs = []; for (let i = 0; i < n;) { if (values[i] !== 0n) { i++; continue; } const from = i; while (i < n && values[i] === 0n) i++; runs.push({ startSampleOrdinal: start + from, sampleCount: i - from, openAtWindowStart: from === 0, openAtWindowEnd: i === n }); }
  let maximumStep = 0n; const steps = []; for (let i = 0; i < n - 1; i++) { const delta = values[i + 1] - values[i], abs = delta < 0n ? -delta : delta; if (abs > maximumStep) maximumStep = abs; steps.push(abs); }
  const locations = []; for (const [i, delta] of steps.entries()) if (delta === maximumStep) {
    const to = start + i + 1, boundary = report.frames.findIndex(f => f.firstSampleOrdinal === to);
    locations.push({ fromSampleOrdinal: to - 1, toSampleOrdinal: to, crossesAVFrameBoundary: boundary > 0, timestampRelation: boundary > 0 ? report.timing.frameIntervals[boundary - 1].sourceFilter.classification : 'SAME_NATIVE_FRAME' });
  }
  const count = predicate => values.filter(predicate).length, floating = report.native.storedSampleFormat === 'f32le';
  const minCode = -(1n << BigInt(report.native.scalarBits - 1)), maxCode = (1n << BigInt(report.native.scalarBits - 1)) - 1n;
  return { channelIndex, channelLabel: report.native.channelLabels[channelIndex], sampleCount: n, scaleDenominator: String(d), minimumQ: String(minimum), maximumQ: String(maximum), sumQ: String(sum), sumSquaresQ: String(squares), zeroCount: zeros, negativeZeroCount: negativeZeros.filter(Boolean).length,
    zeroFraction: reduced(zeros, n), zeroRuns: { count: runs.length, longestSampleCount: Math.max(0, ...runs.map(r => r.sampleCount)), firstLocations: runs.slice(0, 32), locationsTruncated: runs.length > 32 },
    digitalLimits: { integerMinimumCodeCount: floating ? null : count(v => v === minCode), integerMaximumCodeCount: floating ? null : count(v => v === maxCode), floatMinusOneCount: floating ? count(v => v === -d) : null, floatPlusOneCount: floating ? count(v => v === d) : null, floatBeyondMinusOneCount: floating ? count(v => v < -d) : null, floatBeyondPlusOneCount: floating ? count(v => v > d) : null, interpretation: 'digital-code-or-full-volume-observations;physical-clipping-UNKNOWN' },
    peakExact: reduced(-minimum > maximum ? -minimum : maximum, d), meanExact: reduced(sum, BigInt(n) * d), meanSquareExact: reduced(squares, BigInt(n) * d * d),
    maximumStep: { pairCount: n - 1, maximumQ: String(maximumStep), maximumExact: reduced(maximumStep, d), occurrenceCount: locations.length, firstLocations: locations.slice(0, 32), locationsTruncated: locations.length > 32, interpretation: 'adjacent-decoder-output-sample-difference;cause-UNKNOWN' } };
}

test('actual native audio CPU controls bind acquired samples, clocks, WAV, refusals, cancellation and verifiable export', { timeout: 300_000 }, async () => {
  const task = process.env.ZB_AUDIO_NATIVE_TASK_ROOT, capsule = process.env.ZB_AUDIO_NATIVE_CAPSULE, serverSource = process.env.ZB_AUDIO_NATIVE_SERVER_ROOT;
  const sourceManifestSha256 = process.env.ZB_AUDIO_NATIVE_SOURCE_MANIFEST_SHA256, fixtureRoot = process.env.ZB_AUDIO_NATIVE_FIXTURE_ROOT, fixtureManifestSha256 = process.env.ZB_AUDIO_NATIVE_FIXTURE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2'); assert.equal(process.env.ZB_CPU_TEST_MODE, '1');
  assert.ok(task && path.isAbsolute(task) && capsule?.startsWith(`${task}/`) && serverSource?.startsWith(`${task}/`) && fixtureRoot?.startsWith(`${task}/`));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/); assert.match(fixtureManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`) && process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const name = process.env.ZB_AUDIO_NATIVE_EVIDENCE_NAME ?? 'native-audio'; assert.match(name, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', name); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store'), storage = await import('@/lib/forensics/storage'), jobs = await import('@/lib/projects/gpu-job-store'), worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry'), { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { readAudioInspection } = await import('@/lib/forensics/audio-read-server'), reportRoute = await import('@/app/api/forensics/audio/[receiptId]/route');
  const artifactRoute = await import('@/app/api/forensics/artifacts/[id]/route'), exportRoute = await import('@/app/api/forensics/exports/route'), exporter = await import('@/lib/forensics/export');
  const { cockpitDb } = await import('@/lib/server/sqlite'); await storage.initializeForensicStorage();
  const authority = () => new Map(cockpitDb().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'forensic_%' ORDER BY name").all().map(row => [row.name, cockpitDb().prepare(`SELECT * FROM ${row.name}`).all().map(r => canonicalForensicJson(r))]));
  const before = authority(), transport = await bridge(storage.forensicRoots().root, capsule, task, serverSource, out);
  const identity = { scope: 'isolated-native-audio-engineering-controls/v1', sourceManifestSha256 }, application = { buildSha: forensicHash(identity), buildIdentity: identity, hostQualification: { profileId: 'dgx-spark', scope: 'Owned generated digital controls; no independently captured audio, editing or authenticity qualification.' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: r => transport.call(r), profileId: () => 'dgx-spark' });
  const readiness = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  const investigation = store.createForensicCase({ title: 'F10.1 controlled native audio integration', description: 'Eight owned generated digital controls; no physical recording cohort or manipulation detector.' });
  const manifestBytes = await fs.readFile(path.join(fixtureRoot, 'manifest.json')); assert.equal(hash(manifestBytes), fixtureManifestSha256);
  const manifest = JSON.parse(manifestBytes); assert.equal(manifest.schema, 'forensics-audio-controlled-corpus/v1'); assert.equal(manifest.controls.length, 8);
  await fs.writeFile(path.join(out, 'FROZEN_JOB_PLAN.json'), JSON.stringify(AUDIO_NATIVE_PLAN, null, 2), { flag: 'wx' });
  let closed = null, primaryFailure = null, executions = 0, GPUPreparationCalls = 0;
  const sources = new Map(), records = [], refusals = [], calls = [], completeViews = [];
  async function execute(plan) {
    const source = sources.get(plan.source); assert.ok(source);
    const policy = { version: 'audio-inspection/v1', streamIndex: plan.stream ?? 0, startSample: plan.start, sampleCount: plan.count, videoStreamIndex: plan.video ?? null };
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, evidenceId: source.evidence.id, analyzerId: 'audio-inspection', parameters: policy, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });
    const workerName = 'audio-native-cpu-gate', generation = jobs.bootWorkerGeneration(workerName), context = { workerName, owner: randomUUID(), generation, leaseMs: 60_000, heartbeatMs: 5000 };
    const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, admission.attempt.jobId);
    let nativeExecution = null, mutationProof = null, cancellation = null, admittedWireInputs = null;
    if (plan.cancel) await fs.writeFile(path.join(storage.forensicRoots().root, 'cancel-barrier-attempt.json'), JSON.stringify({ attemptId: admission.attempt.id }), { flag: 'wx' });
    const service = async request => {
      calls.push({ action: request.action, attemptId: request.attemptId ?? null }); let forwarded = request;
      if (request.action === 'execute') {
        executions++; admittedWireInputs = structuredClone(request.inputs); assert.equal(request.resources.gpu, false); assert.equal(request.analyzer.id, 'audio-inspection');
        if (plan.mutation === 'window') { forwarded = structuredClone(request); forwarded.parameters.startSample++; mutationProof = { seam: 'Untrusted execution request changes only window while retaining admitted spec identity; actual native outputs remain internally coherent.', originalPolicy: policy, nativePolicy: forwarded.parameters }; }
        if (plan.mutation === 'source') {
          const alternate = sources.get('s32'); forwarded = structuredClone(request); Object.assign(forwarded.inputs[0], { evidenceId: alternate.evidence.id, sha256: alternate.evidence.original.sha256, byteLength: alternate.evidence.original.byteLength });
          mutationProof = { seam: 'Untrusted execution request selects a different acquired source without modifying either original; native source/config/report are coherent.', admittedEvidenceId: source.evidence.id, actualEvidenceId: alternate.evidence.id };
        }
      }
      let actual = await transport.call(forwarded);
      if (request.action === 'status' && actual.manifest?.execution) nativeExecution = actual.manifest.execution;
      if (plan.cancel && request.action === 'execute' && !cancellation) {
        const deadline = Date.now() + 5000, proofPath = path.join(storage.forensicRoots().root, 'cancel-barrier-process.json');
        while (Date.now() < deadline) {
          try { const proof = JSON.parse(await fs.readFile(proofPath, 'utf8')); assert.equal(proof.attemptId, admission.attempt.id); assert.equal(proof.checkpointPersistedBeforeBarrier, true); assert.equal(proof.nativeGateReleasePending, true); assert.ok(proof.process?.pid > 0);
            const journal = JSON.parse(await fs.readFile(path.join(storage.forensicRoots().root, 'service-state', `${admission.attempt.id}.json`), 'utf8')); assert.deepEqual(journal.process, proof.process); assert.equal(journal.status, 'running'); jobs.requestStopJob(job.id); cancellation = { actualNativeProcess: proof.process, ordinaryWorkerStopRequested: true, privateGateBarrier: proof }; break;
          } catch (error) { if (error.code !== 'ENOENT') throw error; } await delay(2);
        } assert.ok(cancellation, 'Cancellation must reach the actual persisted native child');
      }
      if (request.action === 'status' && actual.status === 'succeeded' && plan.mutation === 'source') {
        actual = structuredClone(actual); actual.manifest.inputs = admittedWireInputs; mutationProof.manifestInputsPresentedAsAdmittedSource = true;
      }
      if (request.action === 'status' && actual.status === 'succeeded' && plan.mutation === 'wav' && !mutationProof) {
        const directory = path.join(storage.forensicRoots().scratch, admission.attempt.id, 'outputs'), wavPath = path.join(directory, 'audio-03-preview.wav');
        const original = await fs.readFile(wavPath), altered = Buffer.from(original); assert.ok(altered.length > 80); altered[80] ^= 1;
        await fs.writeFile(path.join(out, 'wav-original-native-preview.wav'), original, { flag: 'wx' }); await fs.writeFile(wavPath, altered);
        const report = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8')); report.preview.sha256 = hash(altered); const reportBytes = Buffer.from(canonicalForensicJson(report));
        actual = structuredClone(actual);
        for (const basename of ['report.json', 'command-05.stdout']) { await fs.writeFile(path.join(directory, basename), reportBytes); const row = actual.manifest.outputs.find(a => a.basename === basename); assert.ok(row); Object.assign(row, { sha256: hash(reportBytes), byteLength: reportBytes.length }); }
        const row = actual.manifest.outputs.find(a => a.basename === 'audio-03-preview.wav'); assert.ok(row); Object.assign(row, { sha256: hash(altered), byteLength: altered.length });
        mutationProof = { seam: 'Changed display data byte with coherent output manifest/report file hashes; selected native raw parent remains unchanged.', originalSHA256: hash(original), substitutedSHA256: hash(altered), nativeOriginalsMutated: false };
      }
      return actual;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service, prepare: readiness, prepareGpu: async () => { GPUPreparationCalls++; throw Error('No GPU authority'); }, pollMs: 100, sleep: delay });
    const attempt = store.getAttempt(admission.attempt.id), receipt = store.getForensicReceipt(admission.attempt.id), settled = jobs.getJob(job.id);
    assert.ok(nativeExecution); assert.equal(nativeExecution.isolation, 'landlock-seccomp-cgroup/v1'); assert.equal(nativeExecution.network, 'denied'); assert.equal(nativeExecution.resources.gpu, false);
    if (plan.outcome === 'complete') {
      assert.equal(attempt.status, 'succeeded', JSON.stringify(receipt?.execution)); assert.equal(settled.status, 'succeeded'); assert.equal(receipt?.completion, 'complete'); assert.equal(nativeExecution.error, null);
      assert.deepEqual(nativeExecution.commands.map(c => c.tool), ['ffprobe', 'ffprobe', 'ffprobe', 'ffmpeg', 'audio_inspection']); assert.ok(nativeExecution.commands.every(c => c.returnCode === 0 && c.maxResidentBytes > 0));
      assert.equal(nativeExecution.commands[4].scriptSha256, transport.initial.methodSourceSha256); for (const flag of ['-I', '-B', '-S']) assert.ok(nativeExecution.commands[4].arguments.includes(flag));
      const view = await readAudioInspection(receipt.id, investigation.id), report = view.report; assert.ok(report); assert.equal(report.scientificStatus, SCIENCE); assert.ok(Object.values(report.inferences).every(v => v === 'UNKNOWN'));
      assert.equal(canonicalForensicJson(report.policy), canonicalForensicJson(policy)); assert.equal(report.input.evidenceId, source.evidence.id); assert.equal(report.native.nativeSampleFormat, source.fixture.expectedNativeFormat);
      const prefix = await storage.readArtifactBytes(view.nativeArtifacts.prefix), selected = await storage.readArtifactBytes(view.nativeArtifacts.selected), wav = await storage.readArtifactBytes(view.preview.artifact);
      assert.equal(hash(selected), report.retained.selectedRaw.sha256); assert.equal(hash(prefix), report.retained.prefixRaw.sha256); assert.deepEqual(wav.subarray(80), selected); assert.equal(wav.toString('ascii', 0, 4), 'RIFF'); assert.equal(wav.toString('ascii', 8, 12), 'WAVE'); assert.equal(wav.readUInt32LE(76), selected.length);
      const stride = report.native.channelCount * report.native.scalarBits / 8; assert.deepEqual(selected, prefix.subarray(policy.startSample * stride, (policy.startSample + policy.sampleCount) * stride));
      for (const [i, channel] of report.channels.entries()) { const expected = exactChannelTruth(selected, report, i); const { rmsApprox, rmsInterpretation, ...exact } = channel; assert.equal(canonicalForensicJson(exact), canonicalForensicJson(expected)); const square = expected.meanSquareExact; assert.ok(Math.abs(rmsApprox - Math.sqrt(Number(square.numerator) / Number(square.denominator))) <= 1e-12 * Math.max(Number.MIN_VALUE, rmsApprox)); }
      if (source.fixture.originalPackedPCM) { const originalPCM = source.bytes.subarray(44); assert.equal(hash(originalPCM), source.fixture.originalPackedPCM.sha256); assert.deepEqual(selected, originalPCM.subarray(policy.startSample * stride, (policy.startSample + policy.sampleCount) * stride)); }
      if (plan.label === 's16-nonzero-window') { assert.ok(report.selectionMap.length > 1); assert.ok(report.coverage.actualStartSample > report.frames[0].sampleCount); assert.ok(report.channels.some(c => c.zeroRuns.longestSampleCount >= 32)); assert.ok(report.channels.some(c => c.digitalLimits.integerMaximumCodeCount >= 32)); }
      if (plan.label === 'finite-float-bits') { assert.ok(report.channels.some(c => c.negativeZeroCount > 0)); assert.ok(report.channels.some(c => c.digitalLimits.floatBeyondPlusOneCount > 0)); }
      if (plan.label === 'aac-native-packing') assert.equal(report.commandRecipe.packing, 'planar-to-packed-same-width-rate-channel-order');
      if (plan.label === 'av-generated-timestamp-gap') { assert.equal(report.packetAlignment.status, 'AVAILABLE'); assert.ok(report.timing.frameIntervals.some(i => i.probe.classification === 'GAP' || i.sourceFilter.classification === 'GAP')); }
      const response = await reportRoute.GET(new Request(`http://isolated.invalid/api/forensics/audio/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) }); assert.equal(response.status, 200); assert.equal(canonicalForensicJson(await response.json()), canonicalForensicJson(view));
      const display = await artifactRoute.GET(new Request(`http://isolated.invalid${view.preview.url}`), { params: Promise.resolve({ id: view.preview.artifact.id }) }); assert.equal(display.status, 200); assert.equal(display.headers.get('content-type'), 'audio/wav'); assert.deepEqual(Buffer.from(await display.arrayBuffer()), wav);
      for (const [artifact, url] of [[view.nativeArtifacts.selected, `/api/forensics/artifacts/${view.nativeArtifacts.selected.id}?caseId=${investigation.id}&display=wav&receiptId=${receipt.id}`], [source.evidence.original, `/api/forensics/artifacts/${source.evidence.original.id}?caseId=${investigation.id}&display=wav&receiptId=${receipt.id}`], [view.preview.artifact, view.preview.url.replace(receipt.id, randomUUID())]]) { const refused = await artifactRoute.GET(new Request(`http://isolated.invalid${url}`), { params: Promise.resolve({ id: artifact.id }) }); assert.notEqual(refused.status, 200); }
      completeViews.push(view); await fs.writeFile(path.join(out, `${plan.label}-readback.json`), JSON.stringify(view, null, 2), { flag: 'wx' });
    } else if (plan.cancel) {
      assert.ok(cancellation); assert.equal(attempt.status, 'cancelled'); assert.equal(settled.status, 'stopped'); assert.equal(nativeExecution.error.code, 'cancelled'); await fs.unlink(path.join(storage.forensicRoots().root, 'cancel-barrier-attempt.json'));
    } else { assert.equal(attempt.status, 'failed'); assert.equal(settled.status, 'failed'); assert.equal(receipt?.completion, 'failed'); if (plan.mutation) { assert.ok(mutationProof); assert.match(settled.lastError, /no unverified output was sealed/); } else { assert.notEqual(nativeExecution.error, null); assert.ok(nativeExecution.commands.some(c => c.returnCode !== 0) || nativeExecution.commands.length < 5); } }
    const result = { label: plan.label, analyzerId: 'audio-inspection', experimentId: admission.experiment.id, attemptId: attempt.id, jobId: job.id, status: attempt.status, receiptId: receipt?.id ?? null, receiptSHA256: receipt?.receiptSha256 ?? null, nativeExecution, mutationProof, cancellation };
    records.push(result); await fs.writeFile(path.join(out, `${plan.label}.json`), JSON.stringify({ admission, receipt, attempt, ...result }, null, 2), { flag: 'wx' });
  }
  try {
    assert.ok(Object.values(transport.initial.isolationProof.checks).every(v => v === true)); const available = await registry(); assert.equal(available.service.available, true); assert.equal(available.analyzers.find(a => a.id === 'audio-inspection')?.available, true);
    for (const fixture of manifest.controls) {
      assert.match(fixture.basename, /^[A-Za-z0-9_.-]+$/); const bytes = await fs.readFile(path.join(fixtureRoot, fixture.basename)); assert.equal(hash(bytes), fixture.sha256); assert.equal(bytes.length, fixture.byteLength);
      const evidence = await store.acquireEvidence({ caseId: investigation.id, originalFilename: fixture.basename, declaredMime: fixture.basename.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream', sourceMethod: 'upload', buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield bytes; })());
      sources.set(fixture.alias, { evidence, fixture, bytes });
    }
    assert.deepEqual([...sources.keys()].sort(), ['aac', 'av-gap', 'float', 'malformed', 'nonfinite', 's16', 's32', 'unsupported']);
    const otherCase = store.createForensicCase({ title: 'F10.1 isolated admission refusal', description: 'No recordings or executions.' });
    for (const input of [
      { label: 'cross-case-source', caseId: otherCase.id, evidenceId: sources.get('s16').evidence.id, parameters: { version: 'audio-inspection/v1', streamIndex: 0, startSample: 0, sampleCount: 4, videoStreamIndex: null } },
      { label: 'wrong-original-evidence', caseId: investigation.id, evidenceId: randomUUID(), parameters: { version: 'audio-inspection/v1', streamIndex: 0, startSample: 0, sampleCount: 4, videoStreamIndex: null } },
      { label: 'same-audio-video-stream', caseId: investigation.id, evidenceId: sources.get('s16').evidence.id, parameters: { version: 'audio-inspection/v1', streamIndex: 0, startSample: 0, sampleCount: 4, videoStreamIndex: 0 } },
      { label: 'prefix-escape', caseId: investigation.id, evidenceId: sources.get('s16').evidence.id, parameters: { version: 'audio-inspection/v1', streamIndex: 0, startSample: 2879999, sampleCount: 4, videoStreamIndex: null } },
    ]) {
      const beforeCount = cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count; let refusal = null;
      try { await worker.admitForensicExperiment({ ...input, analyzerId: 'audio-inspection', idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} }); } catch (error) { refusal = { message: error.message, code: error.code ?? null }; }
      assert.ok(refusal, input.label); assert.equal(cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count, beforeCount); refusals.push({ ...input, ...refusal, admittedJobs: 0 });
    }
    for (const plan of AUDIO_NATIVE_PLAN) await execute(plan);
    assert.equal(executions, AUDIO_NATIVE_PLAN.length); assert.deepEqual(records.map(r => r.label), AUDIO_NATIVE_PLAN.map(p => p.label));
    const canonical = completeViews[0]; assert.ok(canonical);
    const response = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receiptId: canonical.receipt.id, includeOriginals: true }) })); assert.equal(response.status, 201);
    const exported = await response.json(), bundle = await exporter.readExportBundle(exported.exportId), archive = Buffer.from(await new Response(bundle.stream).arrayBuffer()); assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`), verified = spawnSync('python3', ['-I', '-B', path.resolve('scripts/verify-forensic-bundle.py'), archivePath, '--expected-sha256', exported.record.sha256], { encoding: 'utf8', timeout: 20_000 }); assert.equal(verified.status, 0, verified.stderr || verified.stdout); const offline = JSON.parse(verified.stdout); assert.equal(offline.status, 'verified'); assert.deepEqual(offline.originalsOmitted, []);
    const after = authority(); let oldRows = 0; for (const [table, rows] of before) for (const row of rows) { assert.ok(new Set(after.get(table)).has(row), `Historical ${table} row changed`); oldRows++; }
    for (const source of sources.values()) await storage.verifyArtifact(source.evidence.original);
    for (const view of completeViews) { assert.deepEqual(await readAudioInspection(view.receipt.id, investigation.id), view); for (const artifact of view.receipt.outputs) await storage.verifyArtifact(artifact); }
    assert.equal(GPUPreparationCalls, 0); assert.equal(transport.firstFailure, null); closed = await transport.close(); assert.equal(closed.terminalRecords, transport.initial.existingTerminalRecords + AUDIO_NATIVE_PLAN.length); assert.equal(closed.allExecutionsSettled, true); assert.deepEqual(closed.privateCancellationBarrierAttemptIds, [records.find(r => r.cancellation).attemptId]);
    await fs.writeFile(path.join(out, 'RESULT.json'), JSON.stringify({ schema: 'forensics-audio-native-integration/v1', status: 'PASSED', sourceManifestSha256, fixtureManifestSha256, caseId: investigation.id, frozenPlan: AUDIO_NATIVE_PLAN, bridge: transport.initial, settlement: closed,
      acquisitions: [...sources.values()].map(s => ({ evidence: s.evidence, fixture: s.fixture })), records, refusals, executions, requestCount: transport.requestCount, requestCap: 512, oldRowsVerifiedExact: oldRows, originalsAndCompletedArtifactsUnchanged: true,
      transportSeam: 'Stdio replaces private UDS only; one persisted-child checkpoint barrier makes ordinary cancellation deterministic without changing child grants or recipe.',
      preparationSeam: 'Fixed private readiness; no production planner operation. Actual source acquisition, admission, worker, Service, Inventory, Runner, children and kernel fences execute.',
      scientificStatus: SCIENCE, independentlyCapturedRecordings: 0, manipulationDetectionQualification: false, export: exported, offlineExportVerification: { exitCode: verified.status, ...offline },
      actualRoutesInvokedWithoutHTTPServer: ['GET audio', 'GET governed WAV', 'POST export'], GPUJobs: 0, GPUPreparationCalls, ComfyFreeCalls: 0, productionConnections: 0, productionWrites: false }, null, 2), { flag: 'wx' });
  } catch (error) { primaryFailure = error; await fs.writeFile(path.join(out, 'FAILURE.json'), JSON.stringify({ ...transport.errorDetails(error), executions, calls, records, refusals, firstTransportFailure: transport.firstFailure }, null, 2), { flag: 'wx' }); throw error;
  } finally { if (!closed) try { await transport.close(); } catch (error) { if (!primaryFailure) throw error; } }
});
