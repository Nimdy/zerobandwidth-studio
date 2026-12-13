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

async function bridge(root, capsule, task) {
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/jpeg_stdio_bridge.py'),
    '--task-root', task, '--root', root, '--capsule', capsule], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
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

test('native JPEG acquisition, actual sandboxed parser, worker adoption, receipt, read routes and export preserve exact evidence', { timeout: 120_000 }, async () => {
  const task = process.env.ZB_JPEG_NATIVE_TASK_ROOT, capsule = process.env.ZB_JPEG_NATIVE_CAPSULE;
  const sourceManifestSha256 = process.env.ZB_JPEG_NATIVE_SOURCE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2');
  assert.ok(task && path.isAbsolute(task) && capsule && path.isAbsolute(capsule));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`));
  assert.ok(process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const evidenceName = process.env.ZB_JPEG_NATIVE_EVIDENCE_NAME ?? 'native-integration';
  assert.match(evidenceName, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', evidenceName); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store');
  const storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store');
  const worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { compareJpegStructureReports } = await import('@/lib/forensics/jpeg-types');
  const { readJpegInspection } = await import('@/lib/forensics/jpeg-read-server');
  const jpegRoute = await import('@/app/api/forensics/jpeg/[receiptId]/route');
  const receiptRoute = await import('@/app/api/forensics/receipts/[id]/route');
  const caseRoute = await import('@/app/api/forensics/cases/[id]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route');
  const exporter = await import('@/lib/forensics/export');
  await storage.initializeForensicStorage();
  const transport = await bridge(storage.forensicRoots().root, capsule, task);
  let transportClosed = false;
  const applicationIdentity = { scope: 'isolated-native-source-test/v1', sourceManifestSha256 };
  const application = { buildSha: forensicHash(applicationIdentity), buildIdentity: applicationIdentity,
    hostQualification: { profileId: 'dgx-spark', scope: 'native CPU qualification; no GPU execution' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: request => transport.call(request), profileId: () => 'dgx-spark' });
  const available = await registry(), offered = available.analyzers.find(row => row.id === 'jpeg-structure');
  assert.equal(available.service.available, true); assert.equal(offered?.available, true);
  assert.equal(offered.resources.gpu, false); assert.equal(offered.revision.implementationSha256, transport.initial.implementationSha256);
  assert.ok(Object.values(transport.initial.isolationProof.checks).every(value => value === true));
  const fixtureDirectory = path.resolve('tests/fixtures/forensics/jpeg-structure');
  const manifestBytes = await fs.readFile(path.join(fixtureDirectory, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const truthBytes = await fs.readFile(path.join(fixtureDirectory, manifest.truth.basename));
  assert.equal(hash(truthBytes), manifest.truth.sha256); const truth = JSON.parse(truthBytes);
  const investigation = store.createForensicCase({ title: 'F6.1 native owned JPEG controls', description: 'Small fixed CPU corpus; descriptive structure only, no detection-rate or tampering qualification.' });
  const records = {}, calls = [], service = async request => { calls.push({ action: request.action, attemptId: request.attemptId ?? null }); return await transport.call(request); };
  let GPUPreparationCalls = 0;
  const nativePrepareSeam = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 },
    host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 },
    scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  async function inspect(name, evidence, { label = name, substituteSource = false } = {}) {
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, evidenceId: evidence.id,
      analyzerId: 'jpeg-structure', parameters: { version: 'jpeg-structure/v1' }, idempotencyKey: randomUUID() },
    { registry, identity: async () => application, wake: () => {} });
    const workerName = 'jpeg-native-cpu-qualification', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
    const context = { workerName, owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
    const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, admission.attempt.jobId);
    let substitution = null, actualExecution = null;
    const serviceForRun = async request => {
      const actual = await service(request);
      if (request.action === 'status' && actual.manifest?.execution) actualExecution = actual.manifest.execution;
      if (!substituteSource || substitution || request.action !== 'status' || actual.status !== 'succeeded') return actual;
      // Deliberate untrusted-output mutation after a real parser settles, before
      // the actual application worker adopts/seals it. Original evidence stays
      // untouched. Updating the untrusted manifest's hash prevents a generic
      // byte mismatch from standing in for the JPEG source-binding guard.
      const reportFile = path.join(storage.forensicRoots().scratch, admission.attempt.id, 'outputs', 'report.json');
      const stat = await fs.lstat(reportFile); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
      const before = await fs.readFile(reportFile), report = JSON.parse(before);
      report.input.sha256 = '0'.repeat(64);
      const after = Buffer.from(canonicalForensicJson(report));
      await fs.writeFile(path.join(out, 'source-substitution-original-report.json'), before, { flag: 'wx' });
      await fs.writeFile(reportFile, after);
      const result = structuredClone(actual), output = result.manifest.outputs.find(row => row.basename === 'report.json');
      assert.ok(output); output.sha256 = hash(after); output.byteLength = after.length;
      substitution = { deliberatelyAlteredField: 'report.input.sha256', originalReportSHA256: hash(before),
        substitutedReportSHA256: hash(after), manifestHashUpdatedToReachSourceBindingGuard: true };
      return result;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service: serviceForRun, prepare: nativePrepareSeam,
      prepareGpu: async () => { GPUPreparationCalls++; throw new Error('Native JPEG tests have no GPU preparation authority'); }, pollMs: 20, sleep: delay });
    const receipt = store.getForensicReceipt(admission.attempt.id); assert.ok(receipt);
    assert.equal(receipt.inputs[0].sha256, evidence.original.sha256);
    assert.equal(receipt.inputs[0].byteLength, evidence.original.byteLength);
    assert.deepEqual(receipt.analyzer, admission.experiment.analyzer);
    const nativeExecution = receipt.execution.service ?? actualExecution;
    assert.ok(nativeExecution); assert.equal(nativeExecution.isolation, 'landlock-seccomp-cgroup/v1');
    assert.equal(nativeExecution.network, 'denied'); assert.equal(nativeExecution.resources.gpu, false);
    assert.equal(nativeExecution.commands.length, 1); assert.equal(nativeExecution.commands[0].tool, 'jpeg_structure');
    assert.ok(nativeExecution.commands[0].arguments.includes('-I')); assert.ok(nativeExecution.commands[0].arguments.includes('-B'));
    assert.ok(nativeExecution.commands[0].maxResidentBytes > 0);
    const view = await readJpegInspection(receipt.id, investigation.id);
    const expected = truth.cases[name]; assert.ok(expected);
    if (name === 'truncated.jpg' || substituteSource) {
      assert.equal(receipt.completion, 'failed'); assert.equal(view.report, null);
      assert.equal(jobs.getJob(job.id).status, 'failed');
      if (substituteSource) { assert.ok(substitution); assert.match(jobs.getJob(job.id).lastError, /no unverified output was sealed/); }
    } else {
      assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.execution));
      assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.ok(view.reportArtifact);
      const { url: _reportURL, ...storedReportArtifact } = view.reportArtifact;
      const encodedReport = await storage.readArtifactBytes(storedReportArtifact);
      assert.equal(hash(encodedReport), view.reportArtifact.sha256);
      assert.equal(view.report.input.evidenceId, evidence.id); assert.equal(view.report.input.sha256, evidence.original.sha256);
      assert.deepEqual(Object.values(view.report.inference), ['UNKNOWN','UNKNOWN','UNKNOWN','UNKNOWN']);
      if (name === 'source-rgb.png') assert.equal(view.report.applicability, 'NOT_APPLICABLE');
      else {
        assert.equal(view.report.applicability, 'APPLICABLE'); assert.equal(view.report.frame.width, expected.width);
        assert.equal(view.report.frame.height, expected.height); assert.equal(view.report.frame.marker, expected.frameMarker);
        assert.deepEqual(view.report.frame.components.map(c => [c.hSampling,c.vSampling]), truth.encoding.componentSamplingFactors);
        assert.deepEqual(view.report.quantizationTables.map(q => q.valuesNaturalOrder), truth.tablesNaturalOrder[expected.tables]);
      }
    }
    const publicResponse = await jpegRoute.GET(new Request(`http://isolated.invalid/api/forensics/jpeg/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) });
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
    const repeated = await inspect('original-q50.jpg', records['original-q50.jpg'].evidence, { label: 'repeat-original-q50.jpg' });
    assert.equal(repeated.reportArtifact.sha256, records['original-q50.jpg'].reportArtifact.sha256, 'Same source/evidence and parser must emit byte-identical deterministic report');
    const substituted = await inspect('original-q50.jpg', records['original-q50.jpg'].evidence, { label: 'substituted-source-control.jpg', substituteSource: true });
    const original = records['original-q50.jpg'].report;
    const exact = compareJpegStructureReports(original, records['identical-copy.jpg'].report);
    assert.equal(exact.sameInputBytes, true); assert.equal(exact.sameRecordedStructure, true);
    const metadata = compareJpegStructureReports(original, records['metadata-comment.jpg'].report);
    assert.equal(metadata.sameCompressionDeclarations, true); assert.equal(metadata.sameRecordedStructure, false);
    const history = compareJpegStructureReports(records['quality90.jpg'].report, records['reencoded-q90.jpg'].report);
    assert.equal(history.sameCompressionDeclarations, true);
    const selected = records['original-q50.jpg'];
    const exportResponse = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receiptId: selected.receipt.id, includeOriginals: true }) }));
    assert.equal(exportResponse.status, 201); const exported = await exportResponse.json();
    const bundle = await exporter.readExportBundle(exported.exportId); const archive = Buffer.from(await new Response(bundle.stream).arrayBuffer());
    assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`);
    const verified = spawnSync('python3', ['-I','-B',path.resolve('scripts/verify-forensic-bundle.py'),archivePath], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout);
    const caseResponse = await caseRoute.GET(new Request('http://isolated.invalid'), { params: Promise.resolve({ id: investigation.id }) });
    assert.equal(caseResponse.status, 200); const caseView = await caseResponse.json();
    await fs.writeFile(path.join(out, 'case-route.json'), JSON.stringify(caseView, null, 2), { flag: 'wx' });
    const closed = await transport.close(); transportClosed = true; assert.equal(GPUPreparationCalls, 0);
    const result = { schema: 'forensics-jpeg-native-integration/v1', sourceManifestSha256, fixtureManifestSha256: hash(manifestBytes),
      caseId: investigation.id, applicationRegistry: available, bridge: transport.initial, settlement: closed, transportSeam: 'stdio replaces only private UDS transport',
      preparationSeam: 'Fixed test host/scratch readiness; no production planner or GPU preparation. Actual parser rlimits/cgroup/Landlock/seccomp remain enforced.',
      records: Object.values(records).map(r => ({ filename: r.name, evidenceId: r.evidence.id, inputSha256: r.evidence.original.sha256,
        experimentId: r.experiment.id, attemptId: r.receipt.attemptId, receiptSha256: r.receipt.receiptSha256, completion: r.receipt.completion,
        reportSha256: r.reportArtifact?.sha256 ?? null, applicability: r.report?.applicability ?? null, jobId: r.jobId,
        commands: r.nativeExecution.commands })), deterministicRepeatedReportSHA256: repeated.reportArtifact.sha256,
      negativeControls: { exactByteCopy: exact, metadataOnly: metadata, differingHistorySameCompressionDeclarations: history,
        actualWorkerSourceSubstitution: { ...substituted.substitution, receiptSha256: substituted.receipt.receiptSha256, completion: substituted.receipt.completion } },
      export: exported, offlineExportVerification: { exitCode: verified.status, stdout: verified.stdout },
      GPUPreparationCalls, GPUJobs: 0, ComfyFreeCalls: 0, productionConnections: 0, productionWrites: false,
      actualRoutesInvokedWithoutHTTPServer: ['GET jpeg report','GET receipt','GET case','POST export'], noPopulationDetectionRateClaimed: true };
    await fs.writeFile(path.join(out, 'RESULT.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  } finally { if (!transportClosed) await transport.close(); }
});
