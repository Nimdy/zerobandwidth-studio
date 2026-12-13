/** Explicit bounded F7.3 native CPU verification; never ordinary npm-test work.
 * The private state starts as an exact copy of accepted F7.2 receipts/artifacts.
 * No acquisition, original decode, seeking or F7.2 execution is permitted.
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
  const child = spawn('python3', ['-B', path.resolve('forensics-server/tests/continuity_stdio_bridge.py'),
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

const CASE = 'd217dc01-9e42-41f2-b4da-f64b3684bb54';
const PARENTS = {
  cfr: 'da16be14-0349-40b2-8fe0-745c384e3ede',
  missing: '8572cf8c-1cf7-4a5b-ae9b-febc4cc34032',
  boundary: 'c4c739e6-a679-447c-bde4-bbfc782f1018',
};
const POLICY = { version: 'visual-continuity/v1' };
const MUTATIONS = ['source', 'parent-report', 'native', 'method', 'ordering'];

function reduced(n, d) {
  n = BigInt(n); d = BigInt(d); let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  return { numerator: String(n / a), denominator: String(d / a) };
}
function componentTruth(format, width, height, left, right) {
  let layout;
  if (format === 'gray') layout = [{ component: 'gray', width, height, offset: 0, stride: 1 }];
  else if (/^yuvj?420p$/.test(format)) {
    const w = Math.ceil(width / 2), h = Math.ceil(height / 2), n = w * h;
    layout = [{ component:'Y',width,height,offset:0,stride:1 },
      { component:'U',width:w,height:h,offset:width*height,stride:1 },
      { component:'V',width:w,height:h,offset:width*height+n,stride:1 }];
  } else assert.fail(`This finite actual-parent control did not authorize ${format}`);
  return layout.map(row => {
    const sampleCount = row.width * row.height; let changedSampleCount = 0, sum = 0n, maximumAbsoluteDifference = 0;
    for (let i = 0; i < sampleCount; i++) {
      const value = Math.abs(left[row.offset+i*row.stride] - right[row.offset+i*row.stride]);
      if (value) changedSampleCount++;
      sum += BigInt(value); maximumAbsoluteDifference = Math.max(maximumAbsoluteDifference, value);
    }
    return { component:row.component,width:row.width,height:row.height,sampleCount,changedSampleCount,
      sumAbsoluteDifference:String(sum),maximumAbsoluteDifference,
      changedSampleFraction:reduced(changedSampleCount,sampleCount),meanAbsoluteDifference:reduced(sum,sampleCount) };
  });
}

test('retained F7.2 native frames produce exact F7.3 measurements, binding refusals, cancellation and verifiable export without decoding', { timeout:300_000 }, async () => {
  const task = process.env.ZB_CONTINUITY_NATIVE_TASK_ROOT, capsule = process.env.ZB_CONTINUITY_NATIVE_CAPSULE;
  const sourceManifestSha256 = process.env.ZB_CONTINUITY_NATIVE_SOURCE_MANIFEST_SHA256;
  const serverSource = process.env.ZB_CONTINUITY_NATIVE_SERVER_ROOT;
  assert.equal(process.env.ZB_CPU_DEVICE_FENCE,'landlock-device-tools/v2');
  assert.ok(task && path.isAbsolute(task) && capsule?.startsWith(`${task}/`) && serverSource?.startsWith(`${task}/`));
  assert.match(sourceManifestSha256 ?? '',/^[a-f0-9]{64}$/);
  assert.ok(process.env.COCKPIT_DB_PATH?.startsWith(`${task}/`) && process.env.COCKPIT_FORENSICS_ROOT?.startsWith(`${task}/`));
  const out = path.join(task,'evidence','native-continuity'); await fs.mkdir(out,{ mode:0o700 });
  const store = await import('@/lib/forensics/store'), storage = await import('@/lib/forensics/storage');
  const jobs = await import('@/lib/projects/gpu-job-store'), worker = await import('@/lib/forensics/execution-server');
  const registryModule = await import('@/lib/forensics/analyzer-registry');
  const { forensicHash, canonicalForensicJson } = await import('@/lib/forensics/canonical');
  const { readVideoInspection } = await import('@/lib/forensics/video-inspection-read-server');
  const { readVisualContinuity } = await import('@/lib/forensics/visual-continuity-read-server');
  const continuityRoute = await import('@/app/api/forensics/visual-continuity/[receiptId]/route');
  const exportRoute = await import('@/app/api/forensics/exports/route'), exporter = await import('@/lib/forensics/export');
  const { cockpitDb } = await import('@/lib/server/sqlite');
  await storage.initializeForensicStorage();
  const parentViews = {};
  for (const [alias,id] of Object.entries(PARENTS)) {
    parentViews[alias] = await readVideoInspection(id,CASE);
    assert.equal(parentViews[alias].receipt.completion,'complete');
  }
  assert.equal(parentViews.cfr.receipt.receiptSha256,'db454f4cd0a78d08f385c17ee1b276ca9728fa6e1caf3964b0c69c4665d0ddc2');
  function oldAuthority() {
    const db = cockpitDb(), tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'forensic_%' ORDER BY name").all().map(row=>row.name);
    return new Map(tables.map(table=>[table,db.prepare(`SELECT * FROM ${table}`).all().map(row=>canonicalForensicJson(row))]));
  }
  const before = oldAuthority();
  const transport = await bridge(storage.forensicRoots().root,capsule,task,serverSource,out);
  let closed = null, primaryFailure = null, GPUPreparationCalls = 0, executions = 0;
  const calls = [], results = [], refusals = [];
  const applicationIdentity = { scope:'isolated-retained-native-continuity-source-test/v1',sourceManifestSha256 };
  const application = { buildSha:forensicHash(applicationIdentity),buildIdentity:applicationIdentity,
    hostQualification:{profileId:'dgx-spark',scope:'Private CPU-only retained F7.2 artifacts; no original decode.'} };
  const registry = () => registryModule.listForensicAnalyzers({service:request=>transport.call(request),profileId:()=> 'dgx-spark'});
  const readiness = async () => ({ requirementId:'bounded-forensic-cpu-v1',planner:{action:'already-down',waitedMs:0},
    host:{availableBytes:20*1024**3,requiredBytes:10*1024**3,reservedBytes:8*1024**3},
    scratch:{availableBytes:4*1024**3,requiredBytes:1280*1024**2,reservedBytes:1024**3} });
  try {
    assert.equal(transport.initial.decoderToolsAvailable,false);
    assert.deepEqual(transport.initial.toolNames,['visual_continuity']);
    assert.ok(Object.values(transport.initial.isolationProof.checks).every(value=>value===true));
    const available = await registry();
    assert.equal(available.service.available,true);
    assert.equal(available.analyzers.find(row=>row.id==='visual-continuity')?.available,true);
    assert.equal(available.analyzers.find(row=>row.id==='video-inspection')?.available,false);
    for (const input of [
      {label:'cross-case',caseId:store.listForensicCases().find(row=>row.id!==CASE)?.id,sourceReceiptIds:[PARENTS.cfr]},
      {label:'wrong-receipt',caseId:CASE,sourceReceiptIds:[randomUUID()]},
      {label:'multiple-receipts',caseId:CASE,sourceReceiptIds:[PARENTS.cfr,PARENTS.missing]},
      {label:'failed-parent',caseId:CASE,sourceReceiptIds:['c8ce0c20-ff59-4eca-b21e-1e6ee13e3529']},
    ]) {
      const jobsBefore=cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count;
      assert.ok(input.caseId);let refused = null;
      try { await worker.admitForensicExperiment({caseId:input.caseId,sourceReceiptIds:input.sourceReceiptIds,analyzerId:'visual-continuity',parameters:POLICY,idempotencyKey:randomUUID()}, {registry,identity:async()=>application,wake:()=>{}}); }
      catch(error) { refused={message:error.message,code:error.code??null}; }
      assert.ok(refused,`The closed input resolver must refuse ${input.label}`);
      assert.equal(cockpitDb().prepare('SELECT count(*) AS count FROM cockpit_jobs').get().count,jobsBefore);
      refusals.push({label:input.label,...refused,admittedJobs:0});
    }
    async function measure(alias, { mutation = null, cancel = false } = {}) {
      const parent = parentViews[alias];assert.ok(parent);
      const admission = await worker.admitForensicExperiment({caseId:CASE,sourceReceiptIds:[parent.receipt.id],analyzerId:'visual-continuity',parameters:POLICY,idempotencyKey:randomUUID()}, {registry,identity:async()=>application,wake:()=>{}});
      assert.equal(admission.experiment.parameters.parent.receiptId,parent.receipt.id);
      assert.equal(admission.experiment.parameters.parent.receiptSha256,parent.receipt.receiptSha256);
      assert.ok(admission.experiment.inputs.every(input=>input.artifact.storage==='derived'));
      const workerName='continuity-native-cpu-verification',owner=randomUUID(),generation=jobs.bootWorkerGeneration(workerName);
      const context={workerName,owner,generation,leaseMs:60_000,heartbeatMs:5000};
      const job=jobs.claimNextGpuJob(context);assert.equal(job?.id,admission.attempt.jobId);
      let nativeExecution=null, substitution=null, cancellation=null;
      if(cancel) await fs.writeFile(path.join(storage.forensicRoots().root,'cancel-barrier-attempt.json'),JSON.stringify({attemptId:admission.attempt.id}),{flag:'wx'});
      const service = async request => {
        if(request.action==='execute') { executions++;assert.ok(executions<=9,'Only the frozen nine native jobs are authorized');assert.equal(request.analyzer.id,'visual-continuity');assert.equal(request.resources.gpu,false); }
        calls.push({action:request.action,attemptId:request.attemptId??null});
        const response=await transport.call(request);
        if(response.manifest?.execution) nativeExecution=response.manifest.execution;
        if(cancel && request.action==='execute') {
          const proofPath=path.join(storage.forensicRoots().root,'cancel-barrier-process.json'),deadline=Date.now()+5000;
          while(Date.now()<deadline) {
            try {
              const proof=JSON.parse(await fs.readFile(proofPath,'utf8'));
              assert.equal(proof.attemptId,admission.attempt.id);assert.equal(proof.checkpointPersistedBeforeBarrier,true);
              assert.equal(proof.nativeGateReleasePending,true);assert.ok(proof.process?.pid>0);
              const journal=JSON.parse(await fs.readFile(path.join(storage.forensicRoots().root,'service-state',`${admission.attempt.id}.json`),'utf8'));
              assert.deepEqual(journal.process,proof.process);assert.equal(journal.status,'running');
              jobs.requestStopJob(job.id);cancellation={actualNativeProcess:proof.process,ordinaryWorkerStopRequested:true,privateGateBarrier:proof};break;
            } catch(error) { if(error.code!=='ENOENT') throw error; }
            await delay(2);
          }
          assert.ok(cancellation,'Cancellation must reach the actual persisted child identity');
        }
        if(!mutation || substitution || request.action!=='status' || response.status!=='succeeded')return response;
        const reportPath=path.join(storage.forensicRoots().scratch,admission.attempt.id,'outputs','report.json');
        const original=await fs.readFile(reportPath),report=JSON.parse(original),changed=[];
        if(mutation==='source') {
          report.parent.sourceArtifact.sha256='0'.repeat(64);report.parent.sourceArtifact.objectKey='0'.repeat(64);report.inspection.input.sha256='0'.repeat(64);changed.push('parent source artifact and retained inspection source identity');
        } else if(mutation==='parent-report') {
          report.parent.reportArtifact.sha256='0'.repeat(64);report.parent.reportArtifact.objectKey='0'.repeat(64);changed.push('exact parent report artifact identity');
        } else if(mutation==='native') {
          report.pairs[0].fromNativeSha256='0'.repeat(64);changed.push('first pair native identity');
        } else if(mutation==='method') {
          report.methodSourceSha256='0'.repeat(64);changed.push('owned method source identity');
        } else if(mutation==='ordering') {
          [report.pairs[0],report.pairs[1]]=[report.pairs[1],report.pairs[0]];changed.push('adjacent native pair order');
        } else assert.fail('No other mutation is authorized');
        const altered=Buffer.from(canonicalForensicJson(report));
        await fs.writeFile(path.join(out,`${mutation}-original-native-report.json`),original,{flag:'wx'});
        await fs.writeFile(reportPath,altered);
        const result=structuredClone(response),row=result.manifest.outputs.find(output=>output.basename==='report.json');assert.ok(row);
        row.sha256=hash(altered);row.byteLength=altered.length;
        substitution={changed,originalReportSHA256:hash(original),untrustedManifestHashesUpdated:true,oldParentArtifactsMutated:false};
        return result;
      };
      await worker.runForensicAnalysisJob(job,context,{registry,service,prepare:readiness,
        prepareGpu:async()=>{GPUPreparationCalls++;throw new Error('No GPU preparation authority');},pollMs:100,sleep:delay});
      const attempt=store.getAttempt(admission.attempt.id),receipt=store.getForensicReceipt(admission.attempt.id),settledJob=jobs.getJob(job.id);
      assert.ok(attempt);assert.ok(nativeExecution);
      assert.equal(nativeExecution.resources.gpu,false);assert.equal(nativeExecution.isolation,'landlock-seccomp-cgroup/v1');assert.equal(nativeExecution.network,'denied');
      assert.ok(nativeExecution.commands.length<=1);assert.ok(nativeExecution.commands.every(command=>command.tool==='visual_continuity'));
      if(cancel) {
        assert.ok(cancellation);assert.equal(attempt.status,'cancelled');assert.equal(settledJob.status,'stopped');
        assert.equal(nativeExecution.error.code,'cancelled');
        await fs.unlink(path.join(storage.forensicRoots().root,'cancel-barrier-attempt.json'));
      } else if(mutation) {
        assert.ok(substitution);assert.equal(attempt.status,'failed');assert.equal(receipt?.completion,'failed');
        assert.match(settledJob.lastError,/no unverified output was sealed/);
      } else {
        assert.equal(receipt?.completion,'complete',JSON.stringify(receipt?.execution));assert.equal(attempt.status,'succeeded');assert.equal(settledJob.status,'succeeded');
        assert.equal(nativeExecution.error,null);assert.equal(nativeExecution.commands.length,1);
        const command=nativeExecution.commands[0];assert.equal(command.returnCode,0);assert.ok(command.maxResidentBytes>0);
        assert.equal(command.scriptSha256,transport.initial.methodSourceSha256);
        for(const flag of ['-I','-B','-S'])assert.ok(command.arguments.includes(flag));
        const view=await readVisualContinuity(receipt.id,CASE),report=view.report;assert.ok(report);
        assert.deepEqual(view.parent,parent);assert.equal(report.methodSourceSha256,command.scriptSha256);
        assert.deepEqual(report.inspection,parent.report);assert.equal(report.parent.receiptId,parent.receipt.id);assert.equal(report.parent.receiptSha256,parent.receipt.receiptSha256);
        assert.equal(report.parent.specSha256,parent.specification.specSha256);assert.deepEqual(report.parent.sourceArtifact,parent.evidence.original);
        assert.equal(report.pairs.length,7);assert.deepEqual(report.pairCoverage,{selectedFrameCount:8,adjacentPairCount:7,measuredPairCount:7,outsideInterval:'uninspected',bridging:'none'});
        assert.ok(Object.values(report.inferences).every(value=>value==='UNKNOWN'));
        const derivations=store.listCaseDerivations(CASE).filter(row=>row.attemptId===parent.receipt.attemptId);
        const raw=await Promise.all(parent.report.frames.map(frame=>storage.readArtifactBytes(derivations.find(row=>row.outputName===frame.basename).output)));
        for(const [i,pair] of report.pairs.entries()) {
          assert.equal(pair.fromOrdinal,parent.report.frames[i].outputOrdinal);assert.equal(pair.toOrdinal,pair.fromOrdinal+1);
          assert.equal(pair.fromNativeSha256,hash(raw[i]));assert.equal(pair.toNativeSha256,hash(raw[i+1]));
          assert.deepEqual(pair.components,componentTruth(parent.report.nativeLayout.nativePixelFormat,parent.report.nativeLayout.width,parent.report.nativeLayout.height,raw[i],raw[i+1]));
        }
        if(alias==='missing')assert.ok(report.inspection.frames.every(frame=>frame.rawPts===null&&frame.presentationTime===null&&frame.sourceRelativeTime===null&&frame.timestampStatus==='UNKNOWN'));
        const publicResponse=await continuityRoute.GET(new Request(`http://isolated.invalid/api/forensics/visual-continuity/${receipt.id}?caseId=${CASE}`),{params:Promise.resolve({receiptId:receipt.id})});
        assert.equal(publicResponse.status,200);assert.deepEqual(await publicResponse.json(),view);
        await fs.writeFile(path.join(out,`${alias}.json`),JSON.stringify({admission,receipt,view,nativeExecution},null,2),{flag:'wx'});
      }
      const summary={alias,mutation,cancel,attemptId:attempt.id,jobId:job.id,status:attempt.status,receiptId:receipt?.id??null,receiptSHA256:receipt?.receiptSha256??null,nativeExecution,substitution,cancellation};
      results.push(summary);
      if(mutation||cancel)await fs.writeFile(path.join(out,`${mutation??'cancelled'}.json`),JSON.stringify({admission,receipt,attempt,...summary},null,2),{flag:'wx'});
      return receipt;
    }
    const canonical=await measure('cfr');await measure('missing');await measure('boundary');
    for(const mutation of MUTATIONS)await measure('cfr',{mutation});
    await measure('cfr',{cancel:true});
    assert.equal(executions,9);
    const response=await exportRoute.POST(new Request('http://isolated.invalid/api/forensics/exports',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({receiptId:canonical.id,includeOriginals:true})}));
    assert.equal(response.status,201);const exported=await response.json(),bundle=await exporter.readExportBundle(exported.exportId);
    const archive=Buffer.from(await new Response(bundle.stream).arrayBuffer());assert.equal(hash(archive),exported.record.sha256);
    const archivePath=path.join(storage.forensicRoots().exports,`${exported.exportId}.tar`);
    const verified=spawnSync('python3',['-I','-B',path.resolve('scripts/verify-forensic-bundle.py'),archivePath,'--expected-sha256',exported.record.sha256],{encoding:'utf8',timeout:20_000});
    assert.equal(verified.status,0,verified.stderr||verified.stdout);const offline=JSON.parse(verified.stdout);assert.equal(offline.status,'verified');assert.deepEqual(offline.originalsOmitted,[]);
    const after=oldAuthority();let oldRows=0;
    for(const [table,rows] of before) {
      const current=new Set(after.get(table));
      for(const bytes of rows){assert.ok(current.has(bytes),`A historical ${table} row changed or disappeared`);oldRows++;}
    }
    for(const [alias,id] of Object.entries(PARENTS))assert.deepEqual(await readVideoInspection(id,CASE),parentViews[alias]);
    assert.equal(GPUPreparationCalls,0);assert.equal(transport.firstFailure,null);
    closed=await transport.close();assert.equal(closed.terminalRecords,9);assert.equal(closed.allExecutionsSettled,true);assert.deepEqual(closed.privateCancellationBarrierAttemptIds,[results.find(row=>row.cancel).attemptId]);
    const result={schema:'forensics-visual-continuity-native-integration/v1',status:'PASSED',sourceManifestSha256,caseId:CASE,bridge:transport.initial,settlement:closed,
      parentReceiptIds:PARENTS,refusals,records:results,requests:transport.requestCount,requestCap:512,executions,oldRowsVerifiedExact:oldRows,oldParentsAndArtifactsUnchanged:true,
      transportSeam:'Stdio replaces private UDS transport only; a single declared checkpoint barrier makes cancellation deterministic before the ordinary child gate releases.',
      preparationSeam:'Fixed private readiness; actual worker, Service, Inventory, protocol, Runner and child fences execute.',
      export:exported,offlineExportVerification:{exitCode:verified.status,...offline},newAcquisitions:0,newVideoDecodes:0,GPUJobs:0,ComfyFreeCalls:0,productionConnections:0};
    await fs.writeFile(path.join(out,'RESULT.json'),JSON.stringify(result,null,2),{flag:'wx'});
  } catch(error) {
    primaryFailure=error;await fs.writeFile(path.join(out,'FAILURE.json'),JSON.stringify({...transport.errorDetails(error),executions,calls,results,firstTransportFailure:transport.firstFailure},null,2),{flag:'wx'});throw error;
  } finally {
    if(!closed)try {await transport.close();}catch(error){if(!primaryFailure)throw error;}
  }
});
