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
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/pixel_stdio_bridge.py'),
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

test('native pixel acquisition, actual sandboxed parser, worker adoption, receipt, read routes and export preserve exact evidence', { timeout: 120_000 }, async () => {
  const task = process.env.ZB_PIXEL_NATIVE_TASK_ROOT, capsule = process.env.ZB_PIXEL_NATIVE_CAPSULE;
  const sourceManifestSha256 = process.env.ZB_PIXEL_NATIVE_SOURCE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2');
  assert.ok(task && path.isAbsolute(task) && capsule && path.isAbsolute(capsule));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`));
  assert.ok(process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const evidenceName = process.env.ZB_PIXEL_NATIVE_EVIDENCE_NAME ?? 'native-integration';
  assert.match(evidenceName, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', evidenceName); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store');
  const storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store');
  const worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { comparePixelDomainReports } = await import('@/lib/forensics/pixel-types');
  const { readPixelInspection } = await import('@/lib/forensics/pixel-read-server');
  const pixelRoute = await import('@/app/api/forensics/pixel/[receiptId]/route');
  const receiptRoute = await import('@/app/api/forensics/receipts/[id]/route');
  const caseRoute = await import('@/app/api/forensics/cases/[id]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route');
  const exporter = await import('@/lib/forensics/export');
  await storage.initializeForensicStorage();
  const serverSource = process.env.ZB_PIXEL_NATIVE_SERVER_ROOT;
  assert.ok(serverSource && serverSource.startsWith(`${task}/`) && path.isAbsolute(serverSource));
  const transport = await bridge(storage.forensicRoots().root, capsule, task, serverSource);
  let transportClosed = false;
  const applicationIdentity = { scope: 'isolated-native-source-test/v1', sourceManifestSha256 };
  const application = { buildSha: forensicHash(applicationIdentity), buildIdentity: applicationIdentity,
    hostQualification: { profileId: 'dgx-spark', scope: 'native CPU qualification; no GPU execution' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: request => transport.call(request), profileId: () => 'dgx-spark' });
  const available = await registry(), offered = available.analyzers.find(row => row.id === 'pixel-domain');
  assert.equal(available.service.available, true); assert.equal(offered?.available, true);
  assert.equal(offered.resources.gpu, false); assert.equal(offered.revision.implementationSha256, transport.initial.implementationSha256);
  assert.ok(Object.values(transport.initial.isolationProof.checks).every(value => value === true));
  const fixtureDirectory = path.resolve('tests/fixtures/forensics/pixel-domain');
  const manifestBytes = await fs.readFile(path.join(fixtureDirectory, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const truthBytes = await fs.readFile(path.join(fixtureDirectory, 'DECLARED_EXPECTATIONS.json'));
  assert.equal(hash(truthBytes), manifest.declarationsSha256); const truth = JSON.parse(truthBytes);
  const investigation = store.createForensicCase({ title: 'F6.2 native owned pixel controls', description: 'Fixed constructed CPU corpus; descriptive code-value measurements only, no processing-history or detection-rate claim.' });
  const records = {}, calls = [], service = async request => { calls.push({ action: request.action, attemptId: request.attemptId ?? null }); return await transport.call(request); };
  let GPUPreparationCalls = 0;
  const nativePrepareSeam = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 },
    host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 },
    scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  async function inspect(name, evidence, { label = name, mutation = null } = {}) {
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, evidenceId: evidence.id,
      analyzerId: 'pixel-domain', parameters: { version: 'pixel-domain/v1', streamIndex: 0, frameOrdinals: [0] }, idempotencyKey: randomUUID() },
    { registry, identity: async () => application, wake: () => {} });
    const workerName = 'pixel-native-cpu-qualification', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
    const context = { workerName, owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
    const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, admission.attempt.jobId);
    let substitution = null, actualExecution = null;
    const serviceForRun = async request => {
      const actual = await service(request);
      if (request.action === 'status' && actual.manifest?.execution) actualExecution = actual.manifest.execution;
      if (!mutation || substitution || request.action !== 'status' || actual.status !== 'succeeded') return actual;
      // Change actual settled native outputs before the existing worker adopts
      // and seals them. Update untrusted manifest hashes so the specific source
      // and native-component joins, rather than a generic hash check, must fail.
      const outputDirectory = path.join(storage.forensicRoots().scratch, admission.attempt.id, 'outputs');
      const reportFile = path.join(outputDirectory, 'report.json');
      const before = await fs.readFile(reportFile), report = JSON.parse(before), result = structuredClone(actual);
      const changed = [];
      if (mutation === 'source') {
        report.input.sha256 = '0'.repeat(64); changed.push('report.input.sha256');
      } else if (mutation === 'native') {
        const rawFile = path.join(outputDirectory, report.nativeFrame.basename), stat = await fs.lstat(rawFile);
        assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
        const native = await fs.readFile(rawFile), altered = Buffer.from(native); altered[0] ^= 1;
        await fs.writeFile(path.join(out, 'native-substitution-original.raw'), native, { flag: 'wx' });
        await fs.writeFile(rawFile, altered);
        const rawOutput = result.manifest.outputs.find(row => row.basename === report.nativeFrame.basename); assert.ok(rawOutput);
        rawOutput.sha256 = hash(altered); rawOutput.byteLength = altered.length;
        report.nativeFrame.outputSha256 = hash(altered); report.analysisPlane.sourceNativeSha256 = hash(altered);
        // The recorded analysisPlane.sha256 stays fixed: native extraction must
        // independently reject a different retained byte, even when joins agree.
        changed.push('native raw bytes', 'manifest native hash', 'report native hash and component parent');
      } else assert.fail('Unknown bounded negative control');
      const after = Buffer.from(canonicalForensicJson(report));
      await fs.writeFile(path.join(out, `${mutation}-substitution-original-report.json`), before, { flag: 'wx' });
      await fs.writeFile(reportFile, after);
      const output = result.manifest.outputs.find(row => row.basename === 'report.json'); assert.ok(output);
      output.sha256 = hash(after); output.byteLength = after.length;
      substitution = { changed, originalReportSHA256: hash(before), substitutedReportSHA256: hash(after),
        manifestHashesUpdatedToReachSpecificBindingGuard: true };
      return result;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service: serviceForRun, prepare: nativePrepareSeam,
      prepareGpu: async () => { GPUPreparationCalls++; throw new Error('Native pixel tests have no GPU preparation authority'); }, pollMs: 20, sleep: delay });
    const receipt = store.getForensicReceipt(admission.attempt.id); assert.ok(receipt);
    assert.equal(receipt.inputs[0].sha256, evidence.original.sha256);
    assert.equal(receipt.inputs[0].byteLength, evidence.original.byteLength);
    assert.deepEqual(receipt.analyzer, admission.experiment.analyzer);
    const nativeExecution = receipt.execution.service ?? actualExecution;
    assert.ok(nativeExecution); assert.equal(nativeExecution.isolation, 'landlock-seccomp-cgroup/v1');
    assert.equal(nativeExecution.network, 'denied'); assert.equal(nativeExecution.resources.gpu, false);
    assert.ok(nativeExecution.commands.length >= 1);
    if (name !== 'malformed.png') {
      assert.deepEqual(nativeExecution.commands.map(c => c.tool), ['ffprobe','ffmpeg','pixel_domain']);
      const command = nativeExecution.commands.at(-1);
      for (const flag of ['-I','-B','-S']) assert.ok(command.arguments.includes(flag));
    }
    assert.ok(nativeExecution.commands.every(command => command.maxResidentBytes > 0));
    const view = await readPixelInspection(receipt.id, investigation.id), expected = truth.fixtures[name]; assert.ok(expected);
    if (name === 'malformed.png' || mutation) {
      assert.equal(receipt.completion, 'failed'); assert.equal(view.report, null); assert.equal(jobs.getJob(job.id).status, 'failed');
      if (mutation) { assert.ok(substitution); assert.match(jobs.getJob(job.id).lastError, /no unverified output was sealed/); }
    } else {
      assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.execution));
      assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.ok(view.reportArtifact);
      const { url: _reportURL, ...storedReportArtifact } = view.reportArtifact;
      const encodedReport = await storage.readArtifactBytes(storedReportArtifact); assert.equal(hash(encodedReport), view.reportArtifact.sha256);
      const report = view.report; assert.equal(report.input.evidenceId, evidence.id); assert.equal(report.input.sha256, evidence.original.sha256);
      assert.equal(report.methodSourceSha256, transport.initial.methodSourceSha256);
      assert.equal(report.nativeFrame.decoderBuild, transport.initial.decoderBuildSha256);
      assert.deepEqual(Object.values(report.inference), ['UNKNOWN','UNKNOWN','UNKNOWN']);
      assert.equal(report.applicability, 'APPLICABLE'); assert.equal(report.nativeFrame.width, expected.width); assert.equal(report.nativeFrame.height, expected.height);
      const raw = receipt.outputs.filter(o => o.role === 'native-decoded'); assert.equal(raw.length, 1);
      assert.equal(raw[0].sha256, report.nativeFrame.outputSha256); assert.equal(raw[0].byteLength, report.nativeFrame.rawByteLength);
      const decoded = await storage.readArtifactBytes(raw[0]); assert.equal(hash(decoded), raw[0].sha256);
      if (name.endsWith('.png')) assert.equal(report.analysisPlane.sha256, manifest.readback[name].planeSha256, 'Lossless owned grayscale PNG decodes to the independently constructed bytes');
      if (name === 'constant.png') {
        assert.deepEqual(report.metrics.summary, { minimum: 117, maximum: 117, mean: 117, variance: 0 });
        for (const axis of ['horizontal','vertical']) assert.equal(report.metrics.energy[axis].sumSquaredDifference, '0');
        assert.equal(report.metrics.autocorrelation.status, 'NOT_APPLICABLE');
        assert.ok(report.metrics.autocorrelation.lags.every(l => l.horizontal.value === null && l.vertical.value === null));
        const unavailable = receipt.findings.filter(f => f.id.includes('-autocorrelation-lag-')); assert.equal(unavailable.length, 8);
        assert.ok(unavailable.every(f => f.kind === 'unknown' && f.value === report.metrics.autocorrelation.reason && f.unit === null), 'The real worker accepts explicit abstention reasons while the recorded scientific values stay null');
      }
    }
    const publicResponse = await pixelRoute.GET(new Request(`http://isolated.invalid/api/forensics/pixel/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) });
    assert.equal(publicResponse.status, 200); const publicView = await publicResponse.json();
    const receiptResponse = await receiptRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: receipt.id }) });
    assert.equal(receiptResponse.status, 200); assert.equal((await receiptResponse.json()).receipt.receiptSha256, receipt.receiptSha256);
    await storage.verifyArtifact(evidence.original);
    await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify({ evidence, experiment: admission.experiment, receipt, view, publicView, nativeExecution, substitution }, null, 2), { flag: 'wx' });
    return { name: label, evidence, experiment: admission.experiment, receipt, report: view.report, reportArtifact: view.reportArtifact, jobId: job.id, nativeExecution, substitution };
  }
  try {
    for (const fixture of manifest.fixtures) {
      const bytes = await fs.readFile(path.join(fixtureDirectory, fixture.basename));
      assert.equal(hash(bytes), fixture.sha256); assert.equal(bytes.length, fixture.byteLength);
      const evidence = await store.acquireEvidence({ caseId: investigation.id, originalFilename: fixture.basename,
        declaredMime: fixture.basename.endsWith('.png') ? 'image/png' : 'image/jpeg', sourceMethod: 'upload',
        buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification },
      (async function* () { yield bytes; })());
      assert.equal(evidence.original.sha256, fixture.sha256);
      records[fixture.basename] = await inspect(fixture.basename, evidence);
    }
    const repeated = await inspect('source.png', records['source.png'].evidence, { label: 'repeat-source.png' });
    assert.equal(repeated.reportArtifact.sha256, records['source.png'].reportArtifact.sha256, 'Same source/evidence and pinned decoder/method produce byte-identical report');
    const substituted = await inspect('source.png', records['source.png'].evidence, { label: 'source-substitution.png', mutation: 'source' });
    const nativeSubstituted = await inspect('source.png', records['source.png'].evidence, { label: 'native-substitution.png', mutation: 'native' });
    const comparison = comparePixelDomainReports(records['source.png'].report, records['bilinear-up.png'].report);
    assert.equal(comparison.comparable, true); assert.equal(comparison.sameInputBytes, false); assert.equal(comparison.sameDimensions, false);
    const selected = records['source.png'];
    const exportResponse = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receiptId: selected.receipt.id, includeOriginals: true }) }));
    assert.equal(exportResponse.status, 201); const exported = await exportResponse.json();
    const bundle = await exporter.readExportBundle(exported.exportId); const archive = Buffer.from(await new Response(bundle.stream).arrayBuffer());
    assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`);
    const verified = spawnSync('python3', ['-I','-B',path.resolve('scripts/verify-forensic-bundle.py'),archivePath,'--expected-sha256',exported.record.sha256], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout);
    const caseResponse = await caseRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: investigation.id }) });
    assert.equal(caseResponse.status, 200); const caseView = await caseResponse.json();
    await fs.writeFile(path.join(out, 'case-route.json'), JSON.stringify(caseView, null, 2), { flag: 'wx' });
    const closed = await transport.close(); transportClosed = true; assert.equal(GPUPreparationCalls, 0);
    const result = { schema: 'forensics-pixel-native-integration/v1', sourceManifestSha256, fixtureManifestSha256: hash(manifestBytes),
      caseId: investigation.id, applicationRegistry: available, bridge: transport.initial, settlement: closed, transportSeam: 'stdio replaces only private UDS transport',
      preparationSeam: 'Fixed test host/scratch readiness; no production planner or GPU preparation. Actual parser rlimits/cgroup/Landlock/seccomp remain enforced.',
      records: Object.values(records).map(r => ({ filename: r.name, evidenceId: r.evidence.id, inputSha256: r.evidence.original.sha256,
        experimentId: r.experiment.id, attemptId: r.receipt.attemptId, receiptSha256: r.receipt.receiptSha256, completion: r.receipt.completion,
        reportSha256: r.reportArtifact?.sha256 ?? null, applicability: r.report?.applicability ?? null, jobId: r.jobId,
        commands: r.nativeExecution.commands })), deterministicRepeatedReportSHA256: repeated.reportArtifact.sha256,
      negativeControls: { constantPlaneAutocorrelation: 'NOT_APPLICABLE with null lag values',
        actualWorkerSourceSubstitution: { ...substituted.substitution, receiptSha256: substituted.receipt.receiptSha256, completion: substituted.receipt.completion },
        actualWorkerNativeSubstitution: { ...nativeSubstituted.substitution, receiptSha256: nativeSubstituted.receipt.receiptSha256, completion: nativeSubstituted.receipt.completion } },
      comparison,
      privateCPUImplementationAggregate: transport.initial.implementationSha256,
      canonicalGpuAdmittedAggregateMayAlsoIncludeCandidate26: true,
      sourceBindingScope: 'Exact owned native source modules and tool pins; GPU capsule remains disabled. Canonical candidate26 are independently pinned during controlled admission.',
      export: exported, offlineExportVerification: { exitCode: verified.status, stdout: verified.stdout },
      GPUPreparationCalls, GPUJobs: 0, ComfyFreeCalls: 0, productionConnections: 0, productionWrites: false,
      actualRoutesInvokedWithoutHTTPServer: ['GET pixel report','GET receipt','GET case','POST export'], noPopulationDetectionRateClaimed: true };
    await fs.writeFile(path.join(out, 'RESULT.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  } finally { if (!transportClosed) await transport.close(); }
});
