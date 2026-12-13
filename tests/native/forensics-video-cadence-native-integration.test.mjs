/** Explicit native CPU qualification, not part of the ordinary npm-test glob.
 * Requires the documented private capsule, source snapshot and 2GiB/32-task
 * scope. The only transport seam is stdio; Service/Runner/parser, acquisition,
 * the private application DB, worker adoption, receipts and export are real.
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

async function bridge(root, capsule, task, serverSource) {
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/cadence_stdio_bridge.py'),
    '--task-root', task, '--root', root, '--capsule', capsule, '--server-source', serverSource], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let stderr = '', sequence = 0, closedProof = null, exit = null;
  const pending = new Map();
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  let acceptReady, rejectReady;
  const ready = new Promise((resolve, reject) => { acceptReady = resolve; rejectReady = reject; });
  const startup = setTimeout(() => rejectReady(new Error(`Native Service startup timed out: ${stderr}`)), 20_000);
  child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-1024 * 1024); });
  lines.on('line', line => {
    try {
      assert.ok(Buffer.byteLength(line) <= 8 * 1024 ** 2);
      const value = JSON.parse(line);
      if (value.kind === 'ready') { clearTimeout(startup); acceptReady(value); return; }
      if (value.kind === 'closed') { closedProof = value; return; }
      const request = pending.get(value.id);
      assert.ok(request, 'Native bridge returned an unrequested response');
      pending.delete(value.id); clearTimeout(request.timer);
      if (value.ok) request.resolve(value.result);
      else request.reject(new Error(`Actual Service refused ${value.error?.code}: ${value.error?.message}`));
    } catch (error) { rejectReady(error); for (const request of pending.values()) request.reject(error); }
  });
  const exited = new Promise(resolve => child.once('close', (code, signal) => {
    exit = { code, signal }; clearTimeout(startup);
    const error = new Error(`Native Service bridge exited ${code}/${signal}: ${stderr}`);
    rejectReady(error); for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
    resolve(exit);
  }));
  const initial = await ready;
  return {
    initial,
    async call(request) {
      assert.equal(exit, null); const id = ++sequence; assert.ok(id <= 512);
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Native request ${request.action} timed out: ${stderr}`)); }, 15_000);
        pending.set(id, { resolve, reject, timer }); child.stdin.write(`${JSON.stringify({ id, request })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      const timed = await Promise.race([exited, delay(10_000).then(() => null)]);
      if (timed === null) { child.kill('SIGTERM'); await exited; throw new Error(`Native Service did not settle before close: ${stderr}`); }
      assert.equal(timed.code, 0, stderr); assert.equal(closedProof?.allExecutionsSettled, true);
      return { ...closedProof, stderr };
    },
  };
}

const POLICY = { version: 'video-timing/v1', streamIndex: 0, startOrdinal: 0, frameCount: 8 };
function rational(n, d = 25n) {
  n = BigInt(n); d = BigInt(d); const gcd = (a, b) => b === 0n ? a : gcd(b, a % b);
  const factor = gcd(n < 0n ? -n : n, d); return { numerator: String(n / factor), denominator: String(d / factor) };
}
function scientificProjection(report) {
  const result = structuredClone(report);
  // The immutable raw decoder log contains per-process addresses/attempt paths
  // and timing diagnostics. Retain each real log identity, without demanding
  // byte-repeatable provenance for an otherwise identical measurement.
  result.retained.decoderLog = { basename: result.retained.decoderLog.basename };
  return result;
}

test('native video timing acquires, decodes, measures, seals, cancels and exports under the actual CPU sandbox', { timeout: 180_000 }, async () => {
  const task = process.env.ZB_CADENCE_NATIVE_TASK_ROOT, capsule = process.env.ZB_CADENCE_NATIVE_CAPSULE;
  const sourceManifestSha256 = process.env.ZB_CADENCE_NATIVE_SOURCE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2');
  assert.ok(task && path.isAbsolute(task) && capsule && path.isAbsolute(capsule));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`));
  assert.ok(process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const evidenceName = process.env.ZB_CADENCE_NATIVE_EVIDENCE_NAME ?? 'native-integration';
  assert.match(evidenceName, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', evidenceName); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store');
  const storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store');
  const worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { compareVideoTimingReports } = await import('@/lib/forensics/video-timing-types');
  const { readVideoTimingInspection } = await import('@/lib/forensics/video-timing-read-server');
  const timingRoute = await import('@/app/api/forensics/video-timing/[receiptId]/route');
  const receiptRoute = await import('@/app/api/forensics/receipts/[id]/route');
  const caseRoute = await import('@/app/api/forensics/cases/[id]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route');
  const exporter = await import('@/lib/forensics/export');
  await storage.initializeForensicStorage();
  const serverSource = process.env.ZB_CADENCE_NATIVE_SERVER_ROOT;
  assert.ok(serverSource && serverSource.startsWith(`${task}/`) && path.isAbsolute(serverSource));
  const transport = await bridge(storage.forensicRoots().root, capsule, task, serverSource);
  let transportClosed = false;
  const applicationIdentity = { scope: 'isolated-native-source-test/v1', sourceManifestSha256 };
  const application = { buildSha: forensicHash(applicationIdentity), buildIdentity: applicationIdentity,
    hostQualification: { profileId: 'dgx-spark', scope: 'Native CPU qualification; no GPU execution.' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: request => transport.call(request), profileId: () => 'dgx-spark' });
  const available = await registry(), offered = available.analyzers.find(row => row.id === 'video-timing');
  assert.equal(available.service.available, true); assert.equal(offered?.available, true);
  assert.equal(offered.resources.gpu, false); assert.equal(offered.revision.implementationSha256, transport.initial.implementationSha256);
  assert.ok(Object.values(transport.initial.isolationProof.checks).every(value => value === true));
  const fixtureDirectory = path.resolve('tests/fixtures/forensics/video-timing');
  const manifestBytes = await fs.readFile(path.join(fixtureDirectory, 'manifest.json')), manifest = JSON.parse(manifestBytes);
  const truthBytes = await fs.readFile(path.join(fixtureDirectory, 'DECLARED_EXPECTATIONS.json'));
  assert.equal(hash(truthBytes), manifest.constructionTruthSHA256); const truth = JSON.parse(truthBytes);
  assert.equal(manifest.declaredBeforeEncoding, true); assert.equal(manifest.fixtures.length, 8);
  const investigation = store.createForensicCase({ title: 'F7.1 native owned video timing controls', description: 'Eight independently declared construction controls; exact observed native/timing facts, no detector or population-rate claim.' });
  const records = {}, calls = []; let GPUPreparationCalls = 0;
  const service = async request => { calls.push({ action: request.action, attemptId: request.attemptId ?? null }); return await transport.call(request); };
  const nativePrepareSeam = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 },
    host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 },
    scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  async function inspect(name, evidence, { label = name, mutation = null, cancel = false, policy = POLICY } = {}) {
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, evidenceId: evidence.id,
      analyzerId: 'video-timing', parameters: policy, idempotencyKey: randomUUID() },
    { registry, identity: async () => application, wake: () => {} });
    const workerName = 'cadence-native-cpu-qualification', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
    const context = { workerName, owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
    const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, admission.attempt.jobId);
    let substitution = null, actualExecution = null, cancellation = null;
    const serviceForRun = async request => {
      const actual = await service(request);
      if (request.action === 'status' && actual.manifest?.execution) actualExecution = actual.manifest.execution;
      if (cancel && !cancellation && request.action === 'execute') {
        const journal = path.join(storage.forensicRoots().root, 'service-state', `${admission.attempt.id}.json`);
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const state = JSON.parse(await fs.readFile(journal, 'utf8'));
          if (state.process && state.status === 'running') {
            // The ordinary worker is already running. The existing public stop
            // store requests its cancellation; no second worker is awakened.
            jobs.requestStopJob(job.id); cancellation = { actualNativeProcess: state.process, requestedAfterNativeLaunch: true }; break;
          }
          if (['succeeded','failed','cancelled'].includes(state.status)) break;
          await delay(2);
        }
        assert.ok(cancellation, 'Cancellation must reach an actual launched native process');
      }
      if (!mutation || substitution || request.action !== 'status' || actual.status !== 'succeeded') return actual;
      const directory = path.join(storage.forensicRoots().scratch, admission.attempt.id, 'outputs');
      const reportFile = path.join(directory, 'report.json'), before = await fs.readFile(reportFile), report = JSON.parse(before), result = structuredClone(actual);
      const changed = [];
      if (['source','method','decoder'].includes(mutation)) {
        if (mutation === 'source') { report.input.sha256 = '0'.repeat(64); changed.push('report.input.sha256'); }
        if (mutation === 'method') { report.methodSourceSha256 = '0'.repeat(64); changed.push('report.methodSourceSha256'); }
        if (mutation === 'decoder') { report.decoder.ffmpegSha256 = '0'.repeat(64); changed.push('report.decoder.ffmpegSha256'); }
        if (mutation === 'source' || mutation === 'decoder') {
          const inputFile = path.join(directory, 'timing-input.json'), originalInput = await fs.readFile(inputFile), input = JSON.parse(originalInput);
          if (mutation === 'source') input.input.sha256 = report.input.sha256;
          else input.decoder.ffmpegSha256 = report.decoder.ffmpegSha256;
          const alteredInput = Buffer.from(canonicalForensicJson(input));
          await fs.writeFile(path.join(out, `${mutation}-substitution-original-input.json`), originalInput, { flag: 'wx' }); await fs.writeFile(inputFile, alteredInput);
          const inputRow = result.manifest.outputs.find(o => o.basename === 'timing-input.json'); assert.ok(inputRow); inputRow.sha256 = hash(alteredInput); inputRow.byteLength = alteredInput.length;
          changed.push('retained timing-input metadata and untrusted manifest hash');
        }
        // methodSourceSha256 exists only in the report, not the closed timing input.
        const after = Buffer.from(canonicalForensicJson(report));
        await fs.writeFile(path.join(out, `${mutation}-substitution-original-report.json`), before, { flag: 'wx' });
        await fs.writeFile(reportFile, after);
        const row = result.manifest.outputs.find(o => o.basename === 'report.json'); assert.ok(row); row.sha256 = hash(after); row.byteLength = after.length;
      } else if (mutation === 'native') {
        const frame = report.frames[0], file = path.join(directory, frame.basename), st = await fs.lstat(file);
        assert.ok(st.isFile() && !st.isSymbolicLink() && st.nlink === 1);
        const raw = await fs.readFile(file), altered = Buffer.from(raw); altered[0] ^= 1;
        await fs.writeFile(path.join(out, 'native-substitution-original.raw'), raw, { flag: 'wx' }); await fs.writeFile(file, altered);
        const row = result.manifest.outputs.find(o => o.basename === frame.basename); assert.ok(row); row.sha256 = hash(altered); row.byteLength = altered.length;
        // Actual output/manifest hashes agree, but the independently produced
        // report still binds the original native frame. Its adoption must fail.
        changed.push('retained native raw bytes', 'untrusted output manifest native hash');
      } else assert.fail('Unknown bounded substitution');
      substitution = { changed, originalReportSHA256: hash(before), manifestHashesUpdatedToReachSpecificBindingGuard: true };
      return result;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service: serviceForRun, prepare: nativePrepareSeam,
      prepareGpu: async () => { GPUPreparationCalls++; throw new Error('Native timing tests have no GPU preparation authority'); }, pollMs: 20, sleep: delay });
    const receipt = store.getForensicReceipt(admission.attempt.id), state = store.getAttempt(admission.attempt.id); assert.ok(state);
    if (cancel && !receipt) {
      assert.equal(state.status, 'cancelled'); assert.equal(jobs.getJob(job.id).status, 'stopped'); assert.ok(cancellation);
      await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify({ evidence, experiment: admission.experiment, receipt: null, state, cancellation }, null, 2), { flag: 'wx' });
      return { cancellation, completion: 'cancelled', attemptId: admission.attempt.id, jobId: job.id };
    }
    assert.ok(receipt); assert.equal(receipt.inputs[0].sha256, evidence.original.sha256); assert.equal(receipt.inputs[0].byteLength, evidence.original.byteLength);
    assert.deepEqual(receipt.analyzer, admission.experiment.analyzer);
    const nativeExecution = receipt.execution.service ?? actualExecution;
    assert.ok(nativeExecution); assert.equal(nativeExecution.isolation, 'landlock-seccomp-cgroup/v1'); assert.equal(nativeExecution.network, 'denied'); assert.equal(nativeExecution.resources.gpu, false);
    assert.ok(nativeExecution.commands.length >= 1); assert.ok(nativeExecution.commands.every(c => c.maxResidentBytes > 0));
    const view = await readVideoTimingInspection(receipt.id, investigation.id), expected = truth.controls[name]; assert.ok(expected);
    if (name === 'malformed.bin' || mutation || cancel) {
      assert.equal(receipt.completion, 'failed'); assert.equal(view.report, null);
      assert.equal(jobs.getJob(job.id).status, cancel ? 'stopped' : 'failed');
      if (mutation) { assert.ok(substitution); assert.match(jobs.getJob(job.id).lastError, /no unverified output was sealed/); }
      if (cancel) { assert.ok(cancellation); assert.equal(state.status, 'cancelled'); assert.equal(nativeExecution.error.code, 'cancelled'); }
    } else {
      assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.execution)); assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.ok(view.reportArtifact);
      const { url: _reportURL, ...storedReportArtifact } = view.reportArtifact;
      const encoded = await storage.readArtifactBytes(storedReportArtifact); assert.equal(hash(encoded), view.reportArtifact.sha256);
      const report = view.report;
      assert.equal(report.methodSourceSha256, transport.initial.methodSourceSha256);
      assert.equal(report.decoder.ffmpegSha256, transport.initial.decoderBuildSha256); assert.equal(report.decoder.ffprobeSha256, transport.initial.probeBuildSha256);
      assert.deepEqual(report.input, { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength });
      assert.deepEqual(report.policy, policy); assert.ok(Object.values(report.inferences).every(v => v === 'UNKNOWN')); assert.equal(report.decoder.decodeOrder, 'UNKNOWN');
      assert.equal(report.nativeLayout.width, 64); assert.equal(report.nativeLayout.height, 48);
      assert.equal(report.coverage.requestedStartOrdinal, policy.startOrdinal); assert.equal(report.coverage.requestedFrameCount, policy.frameCount);
      assert.equal(report.coverage.observedFrameCount, policy.frameCount); assert.equal(report.coverage.firstOrdinal, policy.startOrdinal); assert.equal(report.coverage.lastOrdinal, policy.startOrdinal + policy.frameCount - 1);
      assert.ok(report.coverage.decodedPrefixLastOrdinal >= report.coverage.lastOrdinal);
      assert.equal(report.coverage.contiguous, true); assert.equal(report.coverage.selectionComplete, true); assert.equal(report.coverage.outsideInterval, 'uninspected'); assert.equal(report.coverage.sourceEndOfStream, 'UNKNOWN');
      assert.equal(report.frames.length, policy.frameCount); assert.equal(report.adjacentIntervals.length, policy.frameCount - 1);
      const derivations = store.listCaseDerivations(investigation.id).filter(d => d.attemptId === admission.attempt.id);
      for (const [index, frame] of report.frames.entries()) {
        const originalOrdinal = policy.startOrdinal + index;
        assert.equal(frame.outputOrdinal, originalOrdinal); assert.equal(frame.selectedIndex, index); assert.equal(frame.basename, `frame-${String(index).padStart(3,'0')}.raw`);
        const adopted = derivations.find(d => d.outputName === frame.basename)?.output; assert.ok(adopted);
        assert.equal(adopted.role, 'native-decoded'); assert.equal(adopted.sha256, frame.outputSha256); assert.equal(adopted.byteLength, frame.rawByteLength);
        const bytes = await storage.readArtifactBytes(adopted); assert.equal(hash(bytes), frame.outputSha256);
        if (manifest.readback[name].nativeFrameSHA256) assert.equal(frame.outputSha256, manifest.readback[name].nativeFrameSHA256[originalOrdinal]);
        if (expected.ptsBaseTicks) assert.deepEqual(frame.presentationTime, rational(expected.ptsBaseTicks[originalOrdinal]));
      }
      for (const retained of Object.values(report.retained)) {
        const adopted = derivations.find(d => d.outputName === retained.basename)?.output; assert.ok(adopted);
        assert.equal(adopted.sha256, retained.sha256); assert.equal(adopted.byteLength, retained.byteLength); assert.equal(adopted.role, 'analysis-report');
      }
      const expectedHistogram = policy.startOrdinal === 2 && policy.frameCount === 4 && name === 'cfr.mkv' ? { '1': 3 } : expected.histogramBaseTicks;
      if (expectedHistogram) assert.deepEqual(report.cadenceSummary.histogram,
        Object.entries(expectedHistogram).sort((a,b) => BigInt(a[0]) < BigInt(b[0]) ? -1 : BigInt(a[0]) > BigInt(b[0]) ? 1 : 0).map(([ticks,count]) => ({ deltaSeconds: rational(ticks), count })));
      if (expected.meanSeconds) assert.deepEqual(report.cadenceSummary.meanSeconds, expected.meanSeconds);
      if (expected.populationVarianceSecondsSquared) assert.deepEqual(report.cadenceSummary.populationVarianceSecondsSquared, expected.populationVarianceSecondsSquared);
      if (expected.duplicateGroups) assert.deepEqual(report.duplicateGroups.map(g => g.ordinals), expected.duplicateGroups);
      if (expected.adjacentNativeEqualCount !== undefined) assert.equal(report.adjacentIntervals.filter(p => p.sameNativeBytes).length, expected.adjacentNativeEqualCount);
      if (expected.requiredPictureType) assert.ok(report.frames.some(f => f.pictureType === expected.requiredPictureType));
      if (name === 'no-pts.h264') {
        assert.ok(report.frames.every(f => f.rawPts === null && f.presentationTime === null && f.timestampStatus === 'UNKNOWN'));
        assert.equal(report.cadenceSummary.status, 'NOT_APPLICABLE'); assert.equal(report.cadenceSummary.eligiblePairs, 0); assert.equal(report.cadenceSummary.unavailablePairs, 7);
        assert.equal(report.cadenceSummary.meanSeconds, null); assert.ok(report.adjacentIntervals.every(p => p.classification === 'UNKNOWN' && p.deltaSeconds === null));
      }
      const command = nativeExecution.commands.find(c => c.tool === 'video_timing'); assert.ok(command);
      assert.equal(command.scriptSha256, report.methodSourceSha256);
      assert.ok(nativeExecution.commands.filter(c => c.tool === 'ffprobe').every(c => c.executableSha256 === report.decoder.ffprobeSha256));
      assert.ok(nativeExecution.commands.filter(c => c.tool === 'ffmpeg').every(c => c.executableSha256 === report.decoder.ffmpegSha256));
      for (const flag of ['-I','-B','-S']) assert.ok(command.arguments.includes(flag));
    }
    const publicResponse = await timingRoute.GET(new Request(`http://isolated.invalid/api/forensics/video-timing/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) });
    assert.equal(publicResponse.status, 200); const publicView = await publicResponse.json();
    const receiptResponse = await receiptRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: receipt.id }) }); assert.equal(receiptResponse.status, 200);
    assert.equal((await receiptResponse.json()).receipt.receiptSha256, receipt.receiptSha256); await storage.verifyArtifact(evidence.original);
    await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify({ evidence, experiment: admission.experiment, receipt, view, publicView, nativeExecution, substitution, cancellation }, null, 2), { flag: 'wx' });
    return { name: label, evidence, experiment: admission.experiment, receipt, report: view.report, reportArtifact: view.reportArtifact, jobId: job.id, nativeExecution, substitution, cancellation };
  }
  try {
    for (const fixture of manifest.fixtures) {
      const bytes = await fs.readFile(path.join(fixtureDirectory, fixture.basename)); assert.equal(hash(bytes), fixture.sha256); assert.equal(bytes.length, fixture.byteLength);
      const evidence = await store.acquireEvidence({ caseId: investigation.id, originalFilename: fixture.basename, declaredMime: 'application/octet-stream', sourceMethod: 'upload',
        buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield bytes; })());
      assert.equal(evidence.original.sha256, fixture.sha256); records[fixture.basename] = await inspect(fixture.basename, evidence);
    }
    const original = records['cfr.mkv'];
    const selectedWindow = await inspect('cfr.mkv', original.evidence, { label: 'selected-window-cfr.mkv', policy: { ...POLICY, startOrdinal: 2, frameCount: 4 } });
    assert.deepEqual(selectedWindow.report.frames.map(f => f.outputOrdinal), [2,3,4,5]);
    const repeated = await inspect('cfr.mkv', original.evidence, { label: 'repeat-cfr.mkv' });
    assert.deepEqual(scientificProjection(repeated.report), scientificProjection(original.report));
    const sourceSubstitution = await inspect('cfr.mkv', original.evidence, { label: 'source-substitution-cfr.mkv', mutation: 'source' });
    const nativeSubstitution = await inspect('cfr.mkv', original.evidence, { label: 'native-substitution-cfr.mkv', mutation: 'native' });
    const methodSubstitution = await inspect('cfr.mkv', original.evidence, { label: 'method-substitution-cfr.mkv', mutation: 'method' });
    const decoderSubstitution = await inspect('cfr.mkv', original.evidence, { label: 'decoder-substitution-cfr.mkv', mutation: 'decoder' });
    const cancelled = await inspect('cfr.mkv', original.evidence, { label: 'cancelled-cfr.mkv', cancel: true });
    const comparison = compareVideoTimingReports(original.report, records['vfr.mkv'].report); assert.equal(comparison.comparable, true); assert.equal(comparison.sameInputBytes, false);
    const response = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify({ receiptId: original.receipt.id, includeOriginals: true }) }));
    assert.equal(response.status, 201); const exported = await response.json(), bundle = await exporter.readExportBundle(exported.exportId);
    const archive = Buffer.from(await new Response(bundle.stream).arrayBuffer()); assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`);
    const verified = spawnSync('python3', ['-I','-B',path.resolve('scripts/verify-forensic-bundle.py'),archivePath,'--expected-sha256',exported.record.sha256], { encoding:'utf8', timeout:15_000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout); const decoded = JSON.parse(verified.stdout); assert.equal(decoded.status, 'verified'); assert.deepEqual(decoded.originalsOmitted, []);
    const caseResponse = await caseRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: investigation.id }) }); assert.equal(caseResponse.status, 200);
    await fs.writeFile(path.join(out, 'case-route.json'), JSON.stringify(await caseResponse.json(), null, 2), { flag:'wx' });
    const closed = await transport.close(); transportClosed = true; assert.equal(GPUPreparationCalls, 0);
    const result = { schema:'forensics-video-timing-native-integration/v1', sourceManifestSha256, fixtureManifestSha256:hash(manifestBytes), caseId:investigation.id,
      applicationRegistry:available, bridge:transport.initial, settlement:closed, transportSeam:'Stdio replaces only private UDS transport.',
      preparationSeam:'Fixed private host/scratch readiness only; actual tools, guards, cgroup, protocol and worker execute unchanged.',
      records:Object.values(records).map(r => ({ filename:r.name,evidenceId:r.evidence.id,inputSha256:r.evidence.original.sha256,experimentId:r.experiment.id,attemptId:r.receipt.attemptId,
        receiptSha256:r.receipt.receiptSha256,completion:r.receipt.completion,reportSha256:r.reportArtifact?.sha256 ?? null,cadenceStatus:r.report?.cadenceSummary.status ?? null,jobId:r.jobId })),
      selectedWindow:{ receiptId:selectedWindow.receipt.id,reportSha256:selectedWindow.reportArtifact.sha256,policy:selectedWindow.report.policy,coverage:selectedWindow.report.coverage,frames:selectedWindow.report.frames },
      deterministicScientificProjection:true, deterministicReportException:'Only retained.decoderLog SHA/byteLength vary; both real raw logs are preserved.',
      repeatedDecoderLogs:[original.report.retained.decoderLog,repeated.report.retained.decoderLog],
      negativeControls:{actualWorkerSourceSubstitution:sourceSubstitution.substitution,actualWorkerNativeSubstitution:nativeSubstitution.substitution,actualWorkerMethodSubstitution:methodSubstitution.substitution,actualWorkerDecoderSubstitution:decoderSubstitution.substitution,actualActiveChildCancellation:cancelled.cancellation},
      comparison, export:exported, offlineExportVerification:{exitCode:verified.status,stdout:verified.stdout}, privateCPUImplementationAggregate:transport.initial.implementationSha256,
      canonicalGpuAdmittedAggregateMayAlsoIncludeCandidate26:true, GPUPreparationCalls,GPUJobs:0,ComfyFreeCalls:0,productionConnections:0,productionWrites:false,
      actualRoutesInvokedWithoutHTTPServer:['GET video timing','GET receipt','GET case','POST export'],noPopulationDetectionRateClaimed:true };
    await fs.writeFile(path.join(out,'RESULT.json'), JSON.stringify(result,null,2), {flag:'wx'});
  } finally { if (!transportClosed) await transport.close(); }
});
