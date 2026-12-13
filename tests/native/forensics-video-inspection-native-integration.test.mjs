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

async function bridge(root, capsule, task, serverSource, diagnostics) {
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/inspection_stdio_bridge.py'),
    '--task-root', task, '--root', root, '--capsule', capsule, '--server-source', serverSource], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let stderr = '', sequence = 0, closedProof = null, exit = null, firstFailure = null;
  const sensitiveTokens = new Set();
  const errorDetails = error => {
    const redact = value => {
      let text = String(value ?? '');
      for (const token of sensitiveTokens) text = text.replaceAll(token, '[redacted lease token]');
      return text;
    };
    return { message: redact(error?.message ?? error), stack: redact(error?.stack ?? '') };
  };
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
    get requestCount() { return sequence; },
    get firstFailure() { return structuredClone(firstFailure); },
    errorDetails,
    async call(request) {
      if (typeof request.leaseToken === 'string' && request.leaseToken.length) sensitiveTokens.add(request.leaseToken);
      const id = ++sequence;
      try {
        assert.equal(exit, null, 'Native bridge must remain open for every request');
        assert.ok(id <= 512, `Native test transport request cap exceeded: ${id} > 512 (${request.action})`);
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Native request ${request.action} timed out: ${stderr}`)); }, 15_000);
          pending.set(id, { resolve, reject, timer }); child.stdin.write(`${JSON.stringify({ id, request })}\n`);
        });
      } catch (error) {
        if (firstFailure === null) {
          firstFailure = { id, action: request.action, count: sequence, ...errorDetails(error) };
          await fs.writeFile(path.join(diagnostics, 'TRANSPORT_FAILURE.json'), JSON.stringify(firstFailure, null, 2), { flag: 'wx' });
        }
        throw error;
      }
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

const POLICY = { version: 'video-inspection/v1', streamIndex: 0, startOrdinal: 269, frameCount: 8 };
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

test('native video inspection acquires, decodes, measures, seals, cancels and exports under the actual CPU sandbox', { timeout: 300_000 }, async () => {
  const task = process.env.ZB_INSPECTION_NATIVE_TASK_ROOT, capsule = process.env.ZB_INSPECTION_NATIVE_CAPSULE;
  const sourceManifestSha256 = process.env.ZB_INSPECTION_NATIVE_SOURCE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2');
  assert.ok(task && path.isAbsolute(task) && capsule && path.isAbsolute(capsule));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`));
  assert.ok(process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const evidenceName = process.env.ZB_INSPECTION_NATIVE_EVIDENCE_NAME ?? 'native-integration';
  assert.match(evidenceName, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', evidenceName); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store');
  const storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store');
  const worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { compareVideoInspectionReports } = await import('@/lib/forensics/video-inspection-types');
  const { readVideoInspection } = await import('@/lib/forensics/video-inspection-read-server');
  const timingRoute = await import('@/app/api/forensics/video-inspection/[receiptId]/route');
  const receiptRoute = await import('@/app/api/forensics/receipts/[id]/route');
  const caseRoute = await import('@/app/api/forensics/cases/[id]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route');
  const exporter = await import('@/lib/forensics/export');
  await storage.initializeForensicStorage();
  const serverSource = process.env.ZB_INSPECTION_NATIVE_SERVER_ROOT;
  assert.ok(serverSource && serverSource.startsWith(`${task}/`) && path.isAbsolute(serverSource));
  const transport = await bridge(storage.forensicRoots().root, capsule, task, serverSource, out);
  let closeAttempted = false, primaryFailure = null;
  const failureDetails = error => ({ ...transport.errorDetails(error),
    transportRequestCount: transport.requestCount, firstTransportFailure: transport.firstFailure });
  async function closeTransport() {
    closeAttempted = true;
    try { return await transport.close(); }
    catch (error) {
      await fs.writeFile(path.join(out, 'CLOSE_FAILURE.json'), JSON.stringify(failureDetails(error), null, 2), { flag: 'wx' });
      throw error;
    }
  }
  try {
  const applicationIdentity = { scope: 'isolated-native-source-test/v1', sourceManifestSha256 };
  const application = { buildSha: forensicHash(applicationIdentity), buildIdentity: applicationIdentity,
    hostQualification: { profileId: 'dgx-spark', scope: 'Native CPU qualification; no GPU execution.' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: request => transport.call(request), profileId: () => 'dgx-spark' });
  const available = await registry(), offered = available.analyzers.find(row => row.id === 'video-inspection');
  assert.equal(available.service.available, true); assert.equal(offered?.available, true);
  assert.equal(offered.resources.gpu, false); assert.equal(offered.revision.implementationSha256, transport.initial.implementationSha256);
  assert.ok(Object.values(transport.initial.isolationProof.checks).every(value => value === true));
  const fixtureDirectory = path.resolve('tests/fixtures/forensics/video-inspection');
  const manifestBytes = await fs.readFile(path.join(fixtureDirectory, 'manifest.json')), manifest = JSON.parse(manifestBytes);
  const truthBytes = await fs.readFile(path.join(fixtureDirectory, 'DECLARED_EXPECTATIONS.json'));
  assert.equal(hash(truthBytes), manifest.constructionTruthSHA256); const truth = JSON.parse(truthBytes);
  assert.equal(manifest.declaredBeforeEncoding, true); assert.equal(manifest.fixtures.length, 7);
  const investigation = store.createForensicCase({ title: 'F7.2 native owned video inspection controls', description: 'Seven independently declared construction controls; exact observed native/timing facts, no detector or population-rate claim.' });
  const records = {}, calls = []; let GPUPreparationCalls = 0;
  const service = async request => { calls.push({ action: request.action, attemptId: request.attemptId ?? null }); return await transport.call(request); };
  const nativePrepareSeam = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 },
    host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 },
    scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  async function inspect(name, evidence, { label = name, mutation = null, cancel = false, policy = POLICY, expectedFailure = false } = {}) {
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, evidenceId: evidence.id,
      analyzerId: 'video-inspection', parameters: policy, idempotencyKey: randomUUID() },
    { registry, identity: async () => application, wake: () => {} });
    const workerName = 'inspection-native-cpu-qualification', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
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
        if (mutation === 'decoder') { report.decoder.ffmpegSha256 = '0'.repeat(64); report.previews.forEach(p => { p.ffmpegSha256 = report.decoder.ffmpegSha256; }); changed.push('report.decoder.ffmpegSha256', 'all preview decoder pins'); }
        if (mutation === 'source' || mutation === 'decoder') {
          const inputFile = path.join(directory, 'inspection-input.json'), originalInput = await fs.readFile(inputFile), input = JSON.parse(originalInput);
          if (mutation === 'source') input.input.sha256 = report.input.sha256;
          else { input.decoder.ffmpegSha256 = report.decoder.ffmpegSha256; input.previews.forEach(p => { p.ffmpegSha256 = report.decoder.ffmpegSha256; }); }
          const alteredInput = Buffer.from(canonicalForensicJson(input));
          await fs.writeFile(path.join(out, `${mutation}-substitution-original-input.json`), originalInput, { flag: 'wx' }); await fs.writeFile(inputFile, alteredInput);
          const inputRow = result.manifest.outputs.find(o => o.basename === 'inspection-input.json'); assert.ok(inputRow); inputRow.sha256 = hash(alteredInput); inputRow.byteLength = alteredInput.length;
          changed.push('retained inspection-input metadata and untrusted manifest hash');
        }
        // methodSourceSha256 exists only in the report, not the closed inspection input.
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
      } else if (mutation === 'preview') {
        const preview = report.previews[0], file = path.join(directory, preview.basename), raw = await fs.readFile(file), altered = Buffer.from(raw); altered[altered.length - 1] ^= 1;
        await fs.writeFile(path.join(out, 'preview-substitution-original.png'), raw, { flag:'wx' }); await fs.writeFile(file, altered);
        const row = result.manifest.outputs.find(o => o.basename === preview.basename); assert.ok(row); row.sha256 = hash(altered); row.byteLength = altered.length;
        changed.push('retained display PNG bytes', 'untrusted output manifest preview hash');
      } else assert.fail('Unknown bounded substitution');
      substitution = { changed, originalReportSHA256: hash(before), manifestHashesUpdatedToReachSpecificBindingGuard: true };
      return result;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service: serviceForRun, prepare: nativePrepareSeam,
      prepareGpu: async () => { GPUPreparationCalls++; throw new Error('Native inspection tests have no GPU preparation authority'); }, pollMs: 2000, sleep: delay });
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
    const view = await readVideoInspection(receipt.id, investigation.id), expected = truth.controls[name]; assert.ok(expected);
    if (name === 'malformed.bin' || expectedFailure || mutation || cancel) {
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
      assert.equal(report.nativeLayout.width, 96); assert.equal(report.nativeLayout.height, 64);
      assert.equal(report.coverage.requestedStartOrdinal, policy.startOrdinal); assert.equal(report.coverage.requestedFrameCount, policy.frameCount);
      assert.equal(report.coverage.observedFrameCount, policy.frameCount); assert.equal(report.coverage.firstOrdinal, policy.startOrdinal); assert.equal(report.coverage.lastOrdinal, policy.startOrdinal + policy.frameCount - 1);
      assert.equal(report.coverage.decodedPrefixLastOrdinal, report.coverage.lastOrdinal);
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
        const observed = manifest.readback[name]; assert.equal(frame.rawPts, observed.rawPTS[originalOrdinal]);
        if (expected.ptsFormulaBaseTicks) {
          const formula = i => expected.ptsFormulaBaseTicks === 'ordinal+floor(ordinal/3)' ? i + Math.floor(i / 3) : expected.ptsFormulaBaseTicks === 'ordinal+50' ? i + 50 : i;
          assert.deepEqual(frame.presentationTime, rational(formula(originalOrdinal)));
          assert.deepEqual(frame.sourceRelativeTime, rational(formula(originalOrdinal) - formula(0)));
        } else assert.equal(frame.sourceRelativeTime, null);
        if (expected.nativeOracle === 'base-gray-construction') assert.equal(frame.outputSha256, manifest.independentGrayOracle.frames[originalOrdinal].baseSHA256);
        if (expected.nativeOracle === 'gray-construction-plus12-below-row38') assert.equal(frame.outputSha256, manifest.independentGrayOracle.frames[originalOrdinal].derivativeSHA256);
        assert.deepEqual(derivations.find(d => d.outputName === frame.basename).parents, [evidence.original]);
        const preview = report.previews[index], shown = view.previews[index]; assert.ok(preview && shown); assert.equal(preview.outputOrdinal, originalOrdinal); assert.equal(preview.nativeSha256, frame.outputSha256); assert.equal(preview.displayOnly, true);
        const previewDerivation = derivations.find(d => d.outputName === preview.basename); assert.ok(previewDerivation); assert.deepEqual(previewDerivation.parents, [adopted]);
        assert.equal(previewDerivation.output.role, 'display-proxy'); assert.equal(previewDerivation.output.sha256, preview.sha256); assert.deepEqual(shown.artifact, previewDerivation.output);
        const png = await storage.readArtifactBytes(previewDerivation.output); assert.equal(hash(png), preview.sha256); assert.equal(png.length, preview.byteLength); assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a'); assert.equal(png.readUInt32BE(16),96); assert.equal(png.readUInt32BE(20),64); assert.equal(png[24],8); assert.equal(png[25],2);
      }
      for (const retained of Object.values(report.retained)) {
        const adopted = derivations.find(d => d.outputName === retained.basename)?.output; assert.ok(adopted);
        assert.equal(adopted.sha256, retained.sha256); assert.equal(adopted.byteLength, retained.byteLength); assert.equal(adopted.role, 'analysis-report');
      }
      assert.deepEqual(report.selection, { coordinate:'absolute-decoder-output-ordinal', strategy:'sequential-from-source-start-no-seek', requestedStartOrdinal:policy.startOrdinal, requestedFrameCount:policy.frameCount, actualFirstOrdinal:policy.startOrdinal, actualLastOrdinal:policy.startOrdinal+policy.frameCount-1, decodedPrefixFirstOrdinal:0, absoluteOrdinalBasis:'continuous-decoder-output-from-source-start', sourceFirstRawPts:manifest.readback[name].rawPTS[0], captureTime:'UNKNOWN', timestampOrder:'preserved-not-sorted' });
      assert.equal(report.duplicateGroups.length,0); assert.deepEqual(nativeExecution.commands.map(c=>c.tool),['ffprobe','ffprobe','ffmpeg','ffmpeg','video_inspection']);
      const nativeFilter = nativeExecution.commands[2].arguments[nativeExecution.commands[2].arguments.indexOf('-vf') + 1];
      assert.equal(nativeFilter, `trim=end_frame=${policy.startOrdinal + policy.frameCount},showinfo,select=between(n\\,${policy.startOrdinal}\\,${policy.startOrdinal + policy.frameCount - 1})`);
      if (name === 'long-no-pts.h264') {
        assert.ok(report.frames.every(f => f.rawPts === null && f.presentationTime === null && f.sourceRelativeTime === null && f.timestampStatus === 'UNKNOWN'));
        assert.equal(report.cadenceSummary.status,'NOT_APPLICABLE'); assert.equal(report.cadenceSummary.eligiblePairs,0); assert.equal(report.cadenceSummary.unavailablePairs,policy.frameCount-1); assert.equal(report.selection.sourceFirstRawPts,null);
      } else {
        const expectedDeltas = [];
        const formula = i => expected.ptsFormulaBaseTicks === 'ordinal+floor(ordinal/3)' ? i + Math.floor(i/3) : i;
        for(let i=policy.startOrdinal;i<policy.startOrdinal+policy.frameCount-1;i++)expectedDeltas.push(formula(i+1)-formula(i));
        const histogram = [...new Set(expectedDeltas)].sort((a,b)=>a-b).map(v=>({deltaSeconds:rational(v),count:expectedDeltas.filter(x=>x===v).length})); assert.deepEqual(report.cadenceSummary.histogram,histogram);
      }
      const command = nativeExecution.commands.find(c => c.tool === 'video_inspection'); assert.ok(command);
      assert.equal(command.scriptSha256, report.methodSourceSha256);
      assert.ok(nativeExecution.commands.filter(c => c.tool === 'ffprobe').every(c => c.executableSha256 === report.decoder.ffprobeSha256));
      assert.ok(nativeExecution.commands.filter(c => c.tool === 'ffmpeg').every(c => c.executableSha256 === report.decoder.ffmpegSha256));
      for (const flag of ['-I','-B','-S']) assert.ok(command.arguments.includes(flag));
    }
    const publicResponse = await timingRoute.GET(new Request(`http://isolated.invalid/api/forensics/video-inspection/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) });
    assert.equal(publicResponse.status, 200); const publicView = await publicResponse.json();
    const receiptResponse = await receiptRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: receipt.id }) }); assert.equal(receiptResponse.status, 200);
    assert.equal((await receiptResponse.json()).receipt.receiptSha256, receipt.receiptSha256); await storage.verifyArtifact(evidence.original);
    await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify({ evidence, experiment: admission.experiment, receipt, view, publicView, nativeExecution, substitution, cancellation }, null, 2), { flag: 'wx' });
    return { name: label, evidence, experiment: admission.experiment, receipt, report: view.report, reportArtifact: view.reportArtifact, jobId: job.id, nativeExecution, substitution, cancellation };
  }
    for (const fixture of manifest.fixtures) {
      const bytes = await fs.readFile(path.join(fixtureDirectory, fixture.basename)); assert.equal(hash(bytes), fixture.sha256); assert.equal(bytes.length, fixture.byteLength);
      const evidence = await store.acquireEvidence({ caseId: investigation.id, originalFilename: fixture.basename, declaredMime: 'application/octet-stream', sourceMethod: 'upload',
        buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield bytes; })());
      assert.equal(evidence.original.sha256, fixture.sha256); records[fixture.basename] = await inspect(fixture.basename, evidence);
    }
    const original = records['long-cfr.mkv'];
    const adjacent = await inspect('long-cfr.mkv',original.evidence,{label:'adjacent-long-cfr.mkv',policy:{...POLICY,startOrdinal:277}}); assert.deepEqual(adjacent.report.frames.map(f=>f.outputOrdinal),[277,278,279,280,281,282,283,284]);
    const boundary = await inspect('long-bframes.mp4',records['long-bframes.mp4'].evidence,{label:'boundary-long-bframes.mp4',policy:{...POLICY,startOrdinal:253}}); assert.deepEqual(boundary.report.frames.map(f=>f.outputOrdinal),[253,254,255,256,257,258,259,260]); assert.ok(boundary.report.frames.find(f=>f.outputOrdinal===256).keyFrame);
    const unavailable = await inspect('long-cfr.mkv',original.evidence,{label:'unavailable-tail-long-cfr.mkv',policy:{...POLICY,startOrdinal:380},expectedFailure:true});
    const repeated = await inspect('long-cfr.mkv',original.evidence,{label:'repeat-long-cfr.mkv'}); assert.deepEqual(scientificProjection(repeated.report),scientificProjection(original.report));
    const sourceSubstitution=await inspect('long-cfr.mkv',original.evidence,{label:'source-substitution-long-cfr.mkv',mutation:'source'});
    const nativeSubstitution=await inspect('long-cfr.mkv',original.evidence,{label:'native-substitution-long-cfr.mkv',mutation:'native'});
    const methodSubstitution=await inspect('long-cfr.mkv',original.evidence,{label:'method-substitution-long-cfr.mkv',mutation:'method'});
    const decoderSubstitution=await inspect('long-cfr.mkv',original.evidence,{label:'decoder-substitution-long-cfr.mkv',mutation:'decoder'});
    const previewSubstitution=await inspect('long-cfr.mkv',original.evidence,{label:'preview-substitution-long-cfr.mkv',mutation:'preview'});
    const cancelled=await inspect('long-cfr.mkv',original.evidence,{label:'cancelled-long-cfr.mkv',cancel:true});
    const comparison=compareVideoInspectionReports(original.report,adjacent.report); assert.equal(comparison.comparable,true); assert.equal(comparison.sameInputBytes,true);
    const derivativeComparison=compareVideoInspectionReports(original.report,records['known-derivative.mkv'].report); assert.equal(derivativeComparison.comparable,true); assert.equal(derivativeComparison.sameInputBytes,false);
    const response = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify({ receiptId: original.receipt.id, includeOriginals: true }) }));
    assert.equal(response.status, 201); const exported = await response.json(), bundle = await exporter.readExportBundle(exported.exportId);
    const archive = Buffer.from(await new Response(bundle.stream).arrayBuffer()); assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`);
    const verified = spawnSync('python3', ['-I','-B',path.resolve('scripts/verify-forensic-bundle.py'),archivePath,'--expected-sha256',exported.record.sha256], { encoding:'utf8', timeout:15_000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout); const decoded = JSON.parse(verified.stdout); assert.equal(decoded.status, 'verified'); assert.deepEqual(decoded.originalsOmitted, []);
    const caseResponse = await caseRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: investigation.id }) }); assert.equal(caseResponse.status, 200);
    await fs.writeFile(path.join(out, 'case-route.json'), JSON.stringify(await caseResponse.json(), null, 2), { flag:'wx' });
    assert.equal(transport.firstFailure, null); assert.ok(transport.requestCount <= 512);
    const closed = await closeTransport(); assert.equal(closed.requests, transport.requestCount); assert.equal(GPUPreparationCalls, 0);
    const result = { schema:'forensics-video-inspection-native-integration/v1', sourceManifestSha256, fixtureManifestSha256:hash(manifestBytes), caseId:investigation.id,
      applicationRegistry:available, bridge:transport.initial, settlement:closed, transportSeam:'Stdio replaces only private UDS transport.',
      transportRequests:{count:transport.requestCount,cap:512,pollMs:2000,firstFailure:transport.firstFailure},
      preparationSeam:'Fixed private host/scratch readiness only; actual tools, guards, cgroup, protocol and worker execute unchanged.',
      records:Object.values(records).map(r => ({ filename:r.name,evidenceId:r.evidence.id,inputSha256:r.evidence.original.sha256,experimentId:r.experiment.id,attemptId:r.receipt.attemptId,
        receiptSha256:r.receipt.receiptSha256,completion:r.receipt.completion,reportSha256:r.reportArtifact?.sha256 ?? null,cadenceStatus:r.report?.cadenceSummary.status ?? null,jobId:r.jobId })),
      adjacentWindow:{receiptId:adjacent.receipt.id,policy:adjacent.report.policy,selection:adjacent.report.selection,frames:adjacent.report.frames}, boundaryWindow:{receiptId:boundary.receipt.id,selection:boundary.report.selection,frames:boundary.report.frames}, unavailableTail:{receiptId:unavailable.receipt.id,completion:unavailable.receipt.completion},
      deterministicScientificProjection:true, deterministicReportException:'Only retained.decoderLog SHA/byteLength vary; both real raw logs are preserved.',
      repeatedDecoderLogs:[original.report.retained.decoderLog,repeated.report.retained.decoderLog],
      negativeControls:{actualWorkerSourceSubstitution:sourceSubstitution.substitution,actualWorkerNativeSubstitution:nativeSubstitution.substitution,actualWorkerMethodSubstitution:methodSubstitution.substitution,actualWorkerDecoderSubstitution:decoderSubstitution.substitution,actualWorkerPreviewSubstitution:previewSubstitution.substitution,actualActiveChildCancellation:cancelled.cancellation},
      comparison,derivativeComparison, export:exported, offlineExportVerification:{exitCode:verified.status,stdout:verified.stdout}, privateCPUImplementationAggregate:transport.initial.implementationSha256,
      canonicalGpuAdmittedAggregateMayAlsoIncludeCandidate26:true, GPUPreparationCalls,GPUJobs:0,ComfyFreeCalls:0,productionConnections:0,productionWrites:false,
      actualRoutesInvokedWithoutHTTPServer:['GET video inspection','GET receipt','GET case','POST export'],noPopulationDetectionRateClaimed:true };
    await fs.writeFile(path.join(out,'RESULT.json'), JSON.stringify(result,null,2), {flag:'wx'});
  } catch (error) {
    primaryFailure = error;
    await fs.writeFile(path.join(out, 'PRIMARY_FAILURE.json'), JSON.stringify(failureDetails(error), null, 2), { flag: 'wx' });
    throw error;
  } finally {
    if (!closeAttempted) {
      try { await closeTransport(); }
      catch (error) { if (primaryFailure === null) throw error; }
    }
  }
});
