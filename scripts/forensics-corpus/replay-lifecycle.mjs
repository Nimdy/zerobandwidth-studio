/**
 * Reference-corpus lifecycle in disposable Cockpit state, with real native analyzer outputs adopted by
 * Cockpit's own worker. Run in the reviewed CPU fence, with tests/setup.mjs, NODE_TEST_CONTEXT and explicit
 * COCKPIT_DB_PATH / COCKPIT_FORENSICS_ROOT naming the disposable state; never against production.
 *
 *   admit  create a case, acquire the plan's corpus files, admit every plan run through
 *          admitForensicExperiment (the native registry the harness recorded supplies the pins), and write
 *          the exact wire requests for instrument_run.py --requests
 *   adopt  claim each job and run runForensicAnalysisJob. Its service dependency returns the harness's
 *          result for that exact specification: outputs are placed where the service writes them, and
 *          adoption, the per-analyzer output validators and receipt sealing are Cockpit's own.
 *
 * What this does not exercise: the native service process, its socket protocol and lease handling, and
 * the host planner (the worker's prepare step is supplied, as in tests/forensic-worker.test.mjs).
 */
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

const [command, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.map((v, i, a) => v.startsWith("--") ? [v.slice(2), a[i + 1]] : null).filter(Boolean));
for (const name of ["COCKPIT_DB_PATH", "COCKPIT_FORENSICS_ROOT", "NODE_TEST_CONTEXT"])
  if (!process.env[name]) throw new Error(`${name} must name the disposable state`);

const store = await import("@/lib/forensics/store");
const storage = await import("@/lib/forensics/storage");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/forensics/execution-server");
const { FORENSIC_ANALYZER_CAPABILITIES, forensicAnalyzerResources } = await import("@/lib/forensics/analyzer-registry");
const { forensicHash } = await import("@/lib/forensics/canonical");

const json = async file => JSON.parse(await readFile(file, "utf8"));
const application = { buildIdentity: { purpose: "reference-corpus replayed lifecycle", build: args.build ?? "unrecorded" }, hostQualification: { profileId: "dgx-spark" } };
application.buildSha = forensicHash(application.buildIdentity);

/** The native registry recorded by the harness, in the shape admission and the worker read. */
async function registryFrom(file) {
  const native = (await json(file)).registry;
  const analyzers = native.analyzers.map(e => ({ id: e.id, available: e.available, reason: e.reason,
    revision: { id: e.id, version: e.version, implementationSha256: e.implementationSha256, environmentSha256: e.environmentSha256 },
    resources: forensicAnalyzerResources(e.id), capabilities: FORENSIC_ANALYZER_CAPABILITIES }));
  return async () => ({ service: { available: native.isolation.available, reason: native.isolation.reason }, analyzers });
}

async function admit() {
  const manifest = new Map((await json(args.manifest)).entries.map(e => [e.id, e])), plan = await json(args.plan);
  const registry = await registryFrom(args.registry);
  const c = store.createForensicCase({ title: "Reference corpus · real analyzer outputs adopted by Cockpit", description: "Disposable isolated state. Independently sourced reference media and derived controls; native analyzer outputs from the qualification path, adopted by Cockpit's worker." });
  const evidence = new Map(), requests = [], refused = [];
  for (const run of plan.runs) {
    const entry = manifest.get(run.entry);
    if (!evidence.has(entry.id)) {
      const item = await store.acquireEvidence({ caseId: c.id, originalFilename: path.basename(entry.file), declaredMime: entry.kind, sourceMethod: "upload", ...application }, createReadStream(path.join(args.root, entry.file)));
      if (item.original.sha256 !== entry.sha256) throw new Error(`${entry.id} acquired with a different identity`);
      evidence.set(entry.id, item);
    }
    const item = evidence.get(entry.id);
    try {
      const { experiment, attempt } = await worker.admitForensicExperiment({ caseId: c.id, evidenceId: item.id, analyzerId: run.analyzer, parameters: run.parameters ?? plan.defaults[run.analyzer], idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });
      const sha = item.original.sha256;
      requests.push({ key: attempt.id, entry: entry.id, question: run.question, specSha256: experiment.specSha256,
        request: { analyzer: { id: experiment.analyzer.id, version: experiment.analyzer.version }, resources: experiment.resources, parameters: experiment.parameters,
          inputs: experiment.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal })) },
        sourcePath: path.join(process.env.COCKPIT_FORENSICS_ROOT, "originals", sha.slice(0, 2), sha) });
    } catch (error) {
      refused.push({ entry: entry.id, analyzer: run.analyzer, question: run.question, status: error.status ?? null, code: error.code ?? null, message: String(error.message) });
    }
  }
  await writeFile(args.out, JSON.stringify({ caseId: c.id, evidence: Object.fromEntries([...evidence].map(([k, v]) => [k, v.id])), requests, refusedAtAdmission: refused }, null, 1) + "\n");
  console.log(JSON.stringify({ caseId: c.id, evidence: evidence.size, admitted: requests.length, refusedAtAdmission: refused.length }));
}

async function adopt() {
  const registry = await registryFrom(args.registry);
  const results = new Map((await json(args.results)).runs.map(r => [r.key, r]));
  const prepared = { requirementId: "bounded-forensic-cpu-v1", planner: { action: "already-down", waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } };
  const workerName = "reference-corpus-replay", generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner: randomUUID(), generation, leaseMs: 120_000, heartbeatMs: 5000 };
  const outcome = [];
  for (;;) {
    const job = jobs.claimNextGpuJob(context);
    if (!job) break;
    let token = null;
    const service = async request => {
      const r = results.get(request.attemptId);
      if (!r) throw new Error(`no native result for attempt ${request.attemptId}`);
      token ??= request.leaseToken;
      if (request.action === "execute") {
        const scratch = await storage.createAttemptScratch(request.attemptId);
        for (const name of await readdir(r.outputsDirectory)) await copyFile(path.join(r.outputsDirectory, name), path.join(scratch.outputs, name));
        return { attemptId: request.attemptId, leaseToken: token, specSha256: request.specSha256, status: "running", manifest: null };
      }
      const spec = store.getExperimentSpec(store.getAttempt(request.attemptId).experimentId);
      const manifest = { schema: "forensics-result/v1", attemptId: request.attemptId, specSha256: spec.specSha256, analyzer: spec.analyzer,
        inputs: spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal })),
        outputs: r.outputs, findings: r.findings, limitations: r.limitations, execution: r.execution, completion: r.completion === "complete" ? "complete" : "failed" };
      return { attemptId: request.attemptId, leaseToken: token, specSha256: spec.specSha256, status: manifest.completion === "complete" ? "succeeded" : "failed", manifest };
    };
    try {
      await worker.runForensicAnalysisJob(job, context, { registry, service, prepare: async () => prepared, pollMs: 1, sleep: async () => {} });
    } catch (error) {
      outcome.push({ job: job.id, error: String(error.message) });
    }
  }
  const detail = store.getCaseDetail(args.case);
  const receipts = detail.receipts.map(r => ({ id: r.id, analyzer: r.analyzer.id, completion: r.completion, findings: r.findings.length, outputs: r.outputs.length, receiptSha256: r.receiptSha256 }));
  const attempts = detail.attempts.map(a => ({ id: a.id, status: a.status }));
  await writeFile(args.out, JSON.stringify({ caseId: args.case, receipts, attempts, workerErrors: outcome }, null, 1) + "\n");
  console.log(JSON.stringify({ receipts: receipts.length, complete: receipts.filter(r => r.completion === "complete").length, failed: receipts.filter(r => r.completion !== "complete").length,
    attempts: Object.fromEntries(Object.entries(Object.groupBy(attempts, a => a.status)).map(([k, v]) => [k, v.length])), workerErrors: outcome.length }));
}

if (command === "admit") await admit();
else if (command === "adopt") await adopt();
else throw new Error("usage: replay-lifecycle.mjs admit|adopt --option value ...");
