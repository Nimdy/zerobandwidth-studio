/** Explicit F8.1 native integration gate; never ordinary npm-test work.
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
const POLICY = { version: 'capture-residual-repeatability/v1', inputKind: 'CONTROLLED_DEMONSTRATION' };
const SCIENCE = 'NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING';

async function bridge(root, capsule, task, serverSource, diagnostics) {
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/capture_residual_stdio_bridge.py'),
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

function reduced(n, d) {
  n = BigInt(n); d = BigInt(d); let a = n < 0n ? -n : n, b = d;
  while (b) [a, b] = [b, a % b]; return { numerator: String(n / a), denominator: String(d / a) };
}
/** Independent direct eight-neighbor expression over the retained gray/Y bytes.
 * Does not call, import or copy the native measurement implementation.
 */
function residualTruth(width, height, left, right) {
  const N = BigInt((width - 2) * (height - 2)); let SA = 0n, SB = 0n, QA = 0n, QB = 0n, QAB = 0n, QD = 0n;
  const neighbors = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const index = y * width + x;
    const a = BigInt(8 * left[index] - neighbors.reduce((sum, offset) => sum + left[index + offset], 0));
    const b = BigInt(8 * right[index] - neighbors.reduce((sum, offset) => sum + right[index + offset], 0));
    SA += a; SB += b; QA += a * a; QB += b * b; QAB += a * b; QD += (a - b) * (a - b);
  }
  const va = N * QA - SA * SA, vb = N * QB - SB * SB;
  const endpoints = raw => ({ zero: raw.subarray(0, width * height).reduce((sum, value) => sum + Number(value === 0), 0), max: raw.subarray(0, width * height).reduce((sum, value) => sum + Number(value === 255), 0) });
  return { N: Number(N), SA: String(SA), SB: String(SB), QA: String(QA), QB: String(QB), QAB: String(QAB), QD: String(QD),
    varianceA: reduced(va, 81n * N * N), varianceB: reduced(vb, 81n * N * N), covariance: reduced(N * QAB - SA * SB, 81n * N * N),
    halfDifferenceEnergy: reduced(N * QD - (SA - SB) ** 2n, 162n * N * N), endpointCountsA: endpoints(left), endpointCountsB: endpoints(right),
    repeatabilityInterpretation: va === 0n || vb === 0n ? 'UNAVAILABLE — ZERO RESIDUAL VARIANCE' : 'UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING' };
}

test('actual F6 JPEG/native parents feed one closed F8.1 residual method, guarded displays, refusals, cancellation and verifiable export', { timeout: 300_000 }, async () => {
  const task = process.env.ZB_CAPTURE_RESIDUAL_NATIVE_TASK_ROOT, capsule = process.env.ZB_CAPTURE_RESIDUAL_NATIVE_CAPSULE;
  const serverSource = process.env.ZB_CAPTURE_RESIDUAL_NATIVE_SERVER_ROOT, sourceManifestSha256 = process.env.ZB_CAPTURE_RESIDUAL_NATIVE_SOURCE_MANIFEST_SHA256;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE, 'landlock-device-tools/v2'); assert.equal(process.env.ZB_CPU_TEST_MODE, '1');
  assert.ok(task && path.isAbsolute(task) && capsule?.startsWith(`${task}/`) && serverSource?.startsWith(`${task}/`));
  assert.match(sourceManifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`) && process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const evidenceName = process.env.ZB_CAPTURE_RESIDUAL_NATIVE_EVIDENCE_NAME ?? 'native-capture-residual'; assert.match(evidenceName, /^[A-Za-z0-9_-]{1,64}$/);
  const out = path.join(task, 'evidence', evidenceName); await fs.mkdir(out, { mode: 0o700 });
  const store = await import('@/lib/forensics/store'), storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store'), worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { readJpegInspection } = await import('@/lib/forensics/jpeg-read-server'), { readPixelInspection } = await import('@/lib/forensics/pixel-read-server');
  const { readCaptureResidual } = await import('@/lib/forensics/capture-residual-read-server');
  const reportRoute = await import('@/app/api/forensics/capture-residual/[receiptId]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route'), exporter = await import('@/lib/forensics/export');
  const { cockpitDb } = await import('@/lib/server/sqlite');
  await storage.initializeForensicStorage();
  function oldAuthority() {
    const db = cockpitDb(), tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'forensic_%' ORDER BY name").all().map(row => row.name);
    return new Map(tables.map(table => [table, db.prepare(`SELECT * FROM ${table}`).all().map(row => canonicalForensicJson(row))]));
  }
  const before = oldAuthority(), transport = await bridge(storage.forensicRoots().root, capsule, task, serverSource, out);
  let closed = null, primaryFailure = null, GPUPreparationCalls = 0, executions = 0;
  const results = [], refusals = [], calls = [], parentViews = {}, acquisitionRecords = [];
  const applicationIdentity = { scope: 'isolated-native-capture-residual-engineering-controls/v1', sourceManifestSha256 };
  const application = { buildSha: forensicHash(applicationIdentity), buildIdentity: applicationIdentity,
    hostQualification: { profileId: 'dgx-spark', scope: 'Private controlled JPEG fixtures; not independently captured physical-camera references.' } };
  const registry = () => registryModule.listForensicAnalyzers({ service: request => transport.call(request), profileId: () => 'dgx-spark' });
  const readiness = async () => ({ requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 },
    host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 },
    scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } });
  const investigation = store.createForensicCase({ title: 'F8.1 controlled residual integration', description: 'Existing synthetic JPEG corpus and documented transforms; no physical capture/device labels or scientific qualification.' });
  async function execute(analyzerId, evidence, label, { sourceReceiptIds, mutation = null, cancel = false } = {}) {
    const parameters = analyzerId === 'jpeg-structure' ? { version: 'jpeg-structure/v1' } : analyzerId === 'pixel-domain' ? { version: 'pixel-domain/v1', streamIndex: 0, frameOrdinals: [0] } : POLICY;
    const input = analyzerId === 'capture-residual' ? { sourceReceiptIds } : { evidenceId: evidence.id };
    const admission = await worker.admitForensicExperiment({ caseId: investigation.id, analyzerId, ...input, parameters, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });
    const workerName = 'capture-residual-native-cpu-gate', generation = jobs.bootWorkerGeneration(workerName), context = { workerName, owner: randomUUID(), generation, leaseMs: 60_000, heartbeatMs: 5000 };
    const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, admission.attempt.jobId);
    let nativeExecution = null, substitution = null, cancellation = null;
    if (cancel) await fs.writeFile(path.join(storage.forensicRoots().root, 'cancel-barrier-attempt.json'), JSON.stringify({ attemptId: admission.attempt.id }), { flag: 'wx' });
    const service = async request => {
      calls.push({ action: request.action, attemptId: request.attemptId ?? null });
      if (request.action === 'execute') { executions++; assert.equal(request.resources.gpu, false); assert.equal(request.analyzer.id, analyzerId); }
      const actual = await transport.call(request);
      if (request.action === 'status' && actual.manifest?.execution) nativeExecution = actual.manifest.execution;
      if (cancel && request.action === 'execute' && !cancellation) {
        const deadline = Date.now() + 5000, proofPath = path.join(storage.forensicRoots().root, 'cancel-barrier-process.json');
        while (Date.now() < deadline) {
          try {
            const proof = JSON.parse(await fs.readFile(proofPath, 'utf8')); assert.equal(proof.attemptId, admission.attempt.id); assert.equal(proof.checkpointPersistedBeforeBarrier, true); assert.equal(proof.nativeGateReleasePending, true); assert.ok(proof.process?.pid > 0);
            const journal = JSON.parse(await fs.readFile(path.join(storage.forensicRoots().root, 'service-state', `${admission.attempt.id}.json`), 'utf8'));
            assert.deepEqual(journal.process, proof.process); assert.equal(journal.status, 'running');
            jobs.requestStopJob(job.id); cancellation = { actualNativeProcess: proof.process, ordinaryWorkerStopRequested: true, privateGateBarrier: proof }; break;
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
          await delay(2);
        }
        assert.ok(cancellation, 'Cancellation must reach the actual persisted native child');
      }
      if (!mutation || substitution || request.action !== 'status' || actual.status !== 'succeeded') return actual;
      const directory = path.join(storage.forensicRoots().scratch, admission.attempt.id, 'outputs'), reportPath = path.join(directory, 'report.json');
      const original = await fs.readFile(reportPath), report = JSON.parse(original), changed = [];
      if (mutation === 'parent') { report.sources[0].pixel.receiptSha256 = '0'.repeat(64); changed.push('exact parent receipt seal'); }
      else if (mutation === 'native') { report.sources[0].nativeArtifact.id = randomUUID(); changed.push('exact retained native artifact identity'); }
      else if (mutation === 'formula') { report.measurements.covariance.numerator = String(BigInt(report.measurements.covariance.numerator) + 1n); changed.push('exact covariance rational'); }
      else assert.fail('No other substitution is declared');
      const altered = Buffer.from(canonicalForensicJson(report)), response = structuredClone(actual);
      await fs.writeFile(path.join(out, `${mutation}-original-native-report.json`), original, { flag: 'wx' });
      for (const basename of ['report.json', 'command-01.stdout']) {
        await fs.writeFile(path.join(directory, basename), altered);
        const artifact = response.manifest.outputs.find(row => row.basename === basename); assert.ok(artifact); artifact.sha256 = hash(altered); artifact.byteLength = altered.length;
      }
      substitution = { changed, originalReportSHA256: hash(original), untrustedReportAndStdoutManifestHashesUpdated: true, oldParentArtifactsMutated: false };
      return response;
    };
    await worker.runForensicAnalysisJob(job, context, { registry, service, prepare: readiness,
      prepareGpu: async () => { GPUPreparationCalls++; throw new Error('No GPU preparation authority'); }, pollMs: 100, sleep: delay });
    const attempt = store.getAttempt(admission.attempt.id), receipt = store.getForensicReceipt(admission.attempt.id), settled = jobs.getJob(job.id);
    assert.ok(attempt); assert.ok(nativeExecution); assert.equal(nativeExecution.isolation, 'landlock-seccomp-cgroup/v1'); assert.equal(nativeExecution.network, 'denied'); assert.equal(nativeExecution.resources.gpu, false);
    if (cancel) {
      assert.ok(cancellation); assert.equal(attempt.status, 'cancelled'); assert.equal(settled.status, 'stopped'); assert.equal(nativeExecution.error.code, 'cancelled');
      await fs.unlink(path.join(storage.forensicRoots().root, 'cancel-barrier-attempt.json'));
    } else if (mutation) {
      assert.ok(substitution); assert.equal(attempt.status, 'failed'); assert.equal(receipt?.completion, 'failed'); assert.match(settled.lastError, /no unverified output was sealed/);
    } else {
      assert.equal(receipt?.completion, 'complete', JSON.stringify(receipt?.execution)); assert.equal(attempt.status, 'succeeded'); assert.equal(settled.status, 'succeeded'); assert.equal(nativeExecution.error, null);
      assert.ok(nativeExecution.commands.every(c => c.returnCode === 0 && c.maxResidentBytes > 0));
      assert.deepEqual(nativeExecution.commands.map(c => c.tool), analyzerId === 'jpeg-structure' ? ['jpeg_structure'] : analyzerId === 'pixel-domain' ? ['ffprobe', 'ffmpeg', 'pixel_domain'] : ['capture_residual', 'ffmpeg', 'ffmpeg']);
      if (analyzerId === 'capture-residual') {
        const first = nativeExecution.commands[0]; assert.equal(first.scriptSha256, transport.initial.methodSourceSha256); for (const flag of ['-I', '-B', '-S']) assert.ok(first.arguments.includes(flag));
      }
    }
    const result = { label, analyzerId, experimentId: admission.experiment.id, attemptId: attempt.id, jobId: job.id, status: attempt.status, receiptId: receipt?.id ?? null, receiptSHA256: receipt?.receiptSha256 ?? null, nativeExecution, substitution, cancellation };
    results.push(result); await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify({ admission, receipt, attempt, ...result }, null, 2), { flag: 'wx' });
    return { receipt, admission, result };
  }
  try {
    assert.ok(Object.values(transport.initial.isolationProof.checks).every(v => v === true));
    const available = await registry(); assert.equal(available.service.available, true);
    for (const id of ['jpeg-structure', 'pixel-domain', 'capture-residual']) assert.equal(available.analyzers.find(a => a.id === id)?.available, true);
    const directory = path.resolve('tests/fixtures/forensics/jpeg-structure'), manifestBytes = await fs.readFile(path.join(directory, 'manifest.json')), manifest = JSON.parse(manifestBytes);
    const filenames = { a: 'original-q50.jpg', b: 'quality90.jpg', identical: 'identical-copy.jpg', resized: 'resized-32x24-q50.jpg' };
    for (const [alias, name] of Object.entries(filenames)) {
      const declared = manifest.fixtures.find(f => f.basename === name), bytes = await fs.readFile(path.join(directory, name)); assert.ok(declared); assert.equal(hash(bytes), declared.sha256); assert.equal(bytes.length, declared.byteLength);
      const evidence = await store.acquireEvidence({ caseId: investigation.id, originalFilename: name, declaredMime: 'image/jpeg', sourceMethod: 'upload', buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield bytes; })());
      assert.equal(evidence.original.sha256, declared.sha256); acquisitionRecords.push({ alias, evidence, fixture: declared });
      const jpeg = await execute('jpeg-structure', evidence, `${alias}-jpeg`), pixel = await execute('pixel-domain', evidence, `${alias}-pixel`);
      const j = await readJpegInspection(jpeg.receipt.id, investigation.id), p = await readPixelInspection(pixel.receipt.id, investigation.id);
      assert.equal(j.report.applicability, 'APPLICABLE'); assert.equal(j.report.trailingBytes, 0); assert.equal(p.report.applicability, 'APPLICABLE'); assert.ok(['gray', 'Y'].includes(p.report.analysisPlane.component)); assert.equal(p.report.nativeFrame.decoderBuild, transport.initial.decoderBuildSha256);
      parentViews[alias] = { jpeg: j, pixel: p }; await storage.verifyArtifact(evidence.original);
    }
    const parentIds = (left, right) => [left.jpeg.receipt.id, left.pixel.receipt.id, right.jpeg.receipt.id, right.pixel.receipt.id];
    const otherCase = store.createForensicCase({ title: 'F8.1 isolated cross-case refusal', description: 'No source or scientific outcome; tests exact case-bound parent admission.' });
    for (const input of [
      { label: 'cross-case', caseId: otherCase.id, sourceReceiptIds: parentIds(parentViews.a, parentViews.b) },
      { label: 'wrong-receipt', caseId: investigation.id, sourceReceiptIds: [randomUUID(), parentViews.a.pixel.receipt.id, parentViews.b.jpeg.receipt.id, parentViews.b.pixel.receipt.id] },
      { label: 'cross-source-parents', caseId: investigation.id, sourceReceiptIds: [parentViews.a.jpeg.receipt.id, parentViews.b.pixel.receipt.id, parentViews.b.jpeg.receipt.id, parentViews.a.pixel.receipt.id] },
      { label: 'duplicate-source', caseId: investigation.id, sourceReceiptIds: parentIds(parentViews.a, parentViews.a) },
      { label: 'mismatched-native-grid', caseId: investigation.id, sourceReceiptIds: parentIds(parentViews.a, parentViews.resized) },
    ]) {
      const jobsBefore = cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count; let refusal = null;
      try { await worker.admitForensicExperiment({ caseId: input.caseId, sourceReceiptIds: input.sourceReceiptIds, analyzerId: 'capture-residual', parameters: POLICY, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} }); }
      catch (error) { refusal = { message: error.message, code: error.code ?? null }; }
      assert.ok(refusal, `Closed F8.1 admission must refuse ${input.label}`); assert.equal(cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count, jobsBefore);
      refusals.push({ ...input, ...refusal, admittedJobs: 0 });
    }
    let canonical = null;
    for (const [label, left, right] of [['known-recompression', parentViews.a, parentViews.b], ['identical-controlled-bytes', parentViews.a, parentViews.identical], ['reverse-ordered-pair', parentViews.b, parentViews.a]]) {
      const { receipt } = await execute('capture-residual', null, label, { sourceReceiptIds: parentIds(left, right) });
      const view = await readCaptureResidual(receipt.id, investigation.id), report = view.report; assert.ok(report); assert.equal(report.scientificStatus, SCIENCE); assert.equal(report.inputKind, 'CONTROLLED_DEMONSTRATION'); assert.ok(Object.values(report.inferences).every(v => v === 'UNKNOWN'));
      assert.deepEqual(view.sources, [left, right]); assert.equal(view.previews.length, 2);
      const raw = await Promise.all(report.sources.map(s => storage.readArtifactBytes(s.nativeArtifact)));
      for (const [i, s] of report.sources.entries()) { assert.equal(hash(raw[i]), s.pixelReport.nativeFrame.outputSha256); assert.equal(hash(raw[i].subarray(0, report.domain.width * report.domain.height)), s.pixelReport.analysisPlane.sha256); }
      assert.deepEqual(report.measurements, residualTruth(report.domain.width, report.domain.height, raw[0], raw[1]));
      assert.deepEqual(report.coverage, { fullSampleCount: report.domain.width * report.domain.height, measuredSampleCount: (report.domain.width - 2) * (report.domain.height - 2), unavailableBorderSampleCount: report.domain.width * report.domain.height - (report.domain.width - 2) * (report.domain.height - 2), border: 'unavailable-one-pixel;no-padding', outsideRaster: 'uninspected' });
      for (const [i, preview] of view.previews.entries()) { const bytes = await storage.readArtifactBytes(preview.artifact); assert.equal(hash(bytes), preview.artifact.sha256); assert.equal(preview.sourceNativeSha256, report.sources[i].nativeArtifact.sha256); assert.equal(preview.displayOnly, true); assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]); }
      if (label === 'identical-controlled-bytes') { assert.notEqual(left.pixel.evidence.id, right.pixel.evidence.id); assert.equal(left.pixel.evidence.original.sha256, right.pixel.evidence.original.sha256); assert.equal(report.measurements.QD, '0'); assert.deepEqual(report.measurements.halfDifferenceEnergy, { numerator: '0', denominator: '1' }); }
      const response = await reportRoute.GET(new Request(`http://isolated.invalid/api/forensics/capture-residual/${receipt.id}?caseId=${investigation.id}`), { params: Promise.resolve({ receiptId: receipt.id }) }); assert.equal(response.status, 200); assert.deepEqual(await response.json(), view);
      await fs.writeFile(path.join(out, `${label}-readback.json`), JSON.stringify(view, null, 2), { flag: 'wx' });
      if (!canonical) canonical = receipt;
    }
    for (const mutation of ['parent', 'native', 'formula']) await execute('capture-residual', null, `${mutation}-substitution`, { sourceReceiptIds: parentIds(parentViews.a, parentViews.b), mutation });
    await execute('capture-residual', null, 'cancelled-persisted-child', { sourceReceiptIds: parentIds(parentViews.a, parentViews.b), cancel: true });
    assert.equal(executions, 15);
    const response = await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receiptId: canonical.id, includeOriginals: true }) }));
    assert.equal(response.status, 201); const exported = await response.json(), bundle = await exporter.readExportBundle(exported.exportId), archive = Buffer.from(await new Response(bundle.stream).arrayBuffer()); assert.equal(hash(archive), exported.record.sha256); assert.equal(archive.length, exported.record.byteLength);
    const archivePath = path.join(storage.forensicRoots().exports, `${exported.exportId}.tar`), verified = spawnSync('python3', ['-I', '-B', path.resolve('scripts/verify-forensic-bundle.py'), archivePath, '--expected-sha256', exported.record.sha256], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout); const offline = JSON.parse(verified.stdout); assert.equal(offline.status, 'verified'); assert.deepEqual(offline.originalsOmitted, []);
    const after = oldAuthority(); let oldRows = 0;
    for (const [table, rows] of before) { const current = new Set(after.get(table)); for (const bytes of rows) { assert.ok(current.has(bytes), `Historical ${table} row changed or disappeared`); oldRows++; } }
    for (const source of Object.values(parentViews)) {
      assert.deepEqual(await readJpegInspection(source.jpeg.receipt.id, investigation.id), source.jpeg); assert.deepEqual(await readPixelInspection(source.pixel.receipt.id, investigation.id), source.pixel);
      for (const parent of [source.jpeg, source.pixel]) for (const artifact of [parent.evidence.original, ...parent.receipt.outputs]) await storage.verifyArtifact(artifact);
    }
    assert.equal(GPUPreparationCalls, 0); assert.equal(transport.firstFailure, null);
    closed = await transport.close(); assert.equal(closed.terminalRecords, transport.initial.existingTerminalRecords + 15); assert.equal(closed.allExecutionsSettled, true); assert.deepEqual(closed.privateCancellationBarrierAttemptIds, [results.find(r => r.cancellation).attemptId]);
    const result = { schema: 'forensics-capture-residual-native-integration/v1', status: 'PASSED', sourceManifestSha256, fixtureManifestSha256: hash(manifestBytes), caseId: investigation.id, bridge: transport.initial, settlement: closed, acquisitions: acquisitionRecords, records: results, refusals, executions,
      requests: transport.requestCount, requestCap: 512, oldRowsVerifiedExact: oldRows, oldParentsAndArtifactsUnchanged: true,
      transportSeam: 'Stdio replaces private UDS only. One declared persisted-child checkpoint barrier makes ordinary cancellation deterministic without changing child grants or recipe.',
      preparationSeam: 'Fixed private readiness; no production planner operation. Actual admission, worker, Service, Inventory, Runner and kernel child fences execute.',
      scientificStatus: SCIENCE, inputKind: 'CONTROLLED_DEMONSTRATION', physicalCameraCaptures: 0, scientificQualification: false,
      export: exported, offlineExportVerification: { exitCode: verified.status, ...offline },
      actualRoutesInvokedWithoutHTTPServer: ['GET capture residual', 'POST export'], GPUJobs: 0, GPUPreparationCalls, ComfyFreeCalls: 0, productionConnections: 0, productionWrites: false };
    await fs.writeFile(path.join(out, 'RESULT.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  } catch (error) {
    primaryFailure = error; await fs.writeFile(path.join(out, 'FAILURE.json'), JSON.stringify({ ...transport.errorDetails(error), executions, calls, results, refusals, firstTransportFailure: transport.firstFailure }, null, 2), { flag: 'wx' }); throw error;
  } finally { if (!closed) try { await transport.close(); } catch (error) { if (!primaryFailure) throw error; } }
});
