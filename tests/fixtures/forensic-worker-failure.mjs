/** Real admission, store, ledger, artifact adoption, validation and sealing through the forensic worker; only
 * the service transport is a fixture and no analyzer runs. Each helper ends with a worker-sealed failed receipt. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import * as storage from "@/lib/forensics/storage";
import * as jobs from "@/lib/projects/gpu-job-store";
import * as worker from "@/lib/forensics/execution-server";
import { FORENSIC_ANALYZER_CAPABILITIES, forensicAnalyzerResources, forensicAnalyzerVersion } from "@/lib/forensics/analyzer-registry";
import { forensicHash } from "@/lib/forensics/canonical";
import { METADATA_CONTEXT_CPU, METADATA_CONTEXT_EXIFTOOL, METADATA_CONTEXT_EXIFTOOL_ARGUMENTS, METADATA_CONTEXT_FFPROBE, METADATA_CONTEXT_MAX_JSON, METADATA_CONTEXT_SOURCE_INVOCATION, metadataContextContainerArguments } from "@/lib/forensics/metadata-context-types";

// What a real broken QuickTime header leaves in ffprobe's retained stderr, plus a host path: neither may reach a receipt.
export const LEAKY_STDERR = "[mov,mp4,m4a,3gp,3g2,mj2 @ 0xaaaa] stream 0, missing mandatory atoms, broken header\n/home/private-host/zb/scratch/source.mov: Invalid data found when processing input\n";
export const QUICKTIME_BYTES = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from("wide"), Buffer.alloc(4088)]);

const application = { buildSha: forensicHash({ commit: "c".repeat(40) }), buildIdentity: { commit: "c".repeat(40) }, hostQualification: { profileId: "dgx-spark" } };
const prepared = { requirementId: "bounded-forensic-cpu-v1", planner: { action: "already-down", waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } };
const registryFor = id => async () => ({ service: { available: true, reason: null }, analyzers: [{ id, available: true, reason: null, revision: { id, version: forensicAnalyzerVersion(id), implementationSha256: "a".repeat(64), environmentSha256: "b".repeat(64) }, resources: forensicAnalyzerResources(id), capabilities: FORENSIC_ANALYZER_CAPABILITIES }] });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

export async function admittedRun(analyzerId, parameters, filename, bytes) {
  const c = store.createForensicCase({ title: "Failed worker receipt control" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: filename, declaredMime: "application/octet-stream", sourceMethod: "upload", ...application }, (async function* () { yield bytes; })());
  const result = await worker.admitForensicExperiment({ caseId: c.id, evidenceId: evidence.id, analyzerId, parameters, idempotencyKey: randomUUID() }, { registry: registryFor(analyzerId), identity: async () => application, wake: () => {} });
  const owner = randomUUID(), generation = jobs.bootWorkerGeneration("forensic-failure-reason-test"), context = { workerName: "forensic-failure-reason-test", owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
  const job = jobs.claimNextGpuJob(context); assert.equal(job.id, result.attempt.jobId);
  return { ...result, caseRecord: c, evidence, job, context, registry: registryFor(analyzerId) };
}
const manifestFor = (spec, attemptId, outputs, execution) => ({ schema: "forensics-result/v1", attemptId, specSha256: spec.specSha256, analyzer: spec.analyzer, inputs: spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal })), outputs, findings: [], limitations: [], execution, completion: "complete" });
/** The service reports success with this manifest; everything after that is the real worker. */
async function settle(run, manifest) {
  const spec = run.experiment, attemptId = run.attempt.id;
  const service = async request => {
    assert.ok(["execute", "status"].includes(request.action));
    return { attemptId, leaseToken: request.leaseToken, specSha256: spec.specSha256, status: request.action === "execute" ? "running" : "succeeded", manifest: request.action === "execute" ? null : manifest };
  };
  await worker.runForensicAnalysisJob(run.job, run.context, { registry: run.registry, service, prepare: async () => prepared, pollMs: 1, sleep: async () => {} });
  return store.getForensicReceipt(attemptId);
}

/** A complete, exactly pinned metadata/container v2 closure whose first parser left a diagnostic on stderr. */
export async function parserDiagnosticFailure(analyzerId = "container") {
  const run = await admittedRun(analyzerId, analyzerId === "container" ? { maxPackets: 256 } : {}, "QuickTime.mov", QUICKTIME_BYTES);
  const spec = run.experiment, attemptId = run.attempt.id, scratch = await storage.createAttemptScratch(attemptId), metadata = analyzerId === "metadata";
  const blobs = { "report.json": Buffer.from("{}"), "command-01.stdout": Buffer.from(metadata ? "[]" : "{}"), "command-01.stderr": Buffer.from(LEAKY_STDERR), ...(metadata ? {} : { "command-02.stdout": Buffer.from("{}"), "command-02.stderr": Buffer.alloc(0) }) };
  for (const [name, bytes] of Object.entries(blobs)) await writeFile(path.join(scratch.outputs, name), bytes, { flag: "wx" });
  const pin = metadata ? { executableSha256: METADATA_CONTEXT_EXIFTOOL.executableSha256, scriptSha256: METADATA_CONTEXT_EXIFTOOL.scriptSha256, versionOutput: METADATA_CONTEXT_EXIFTOOL.versionFirstLine + "\n" } : { executableSha256: METADATA_CONTEXT_FFPROBE.executableSha256, versionOutput: METADATA_CONTEXT_FFPROBE.versionFirstLine + "\n" };
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: { ...METADATA_CONTEXT_CPU },
    commands: (metadata ? [METADATA_CONTEXT_EXIFTOOL_ARGUMENTS] : metadataContextContainerArguments(256)).map((argv, i) => ({ tool: metadata ? "exiftool" : "ffprobe", returnCode: 0, stdout: `command-0${i + 1}.stdout`, stderr: `command-0${i + 1}.stderr`, fileByteCap: METADATA_CONTEXT_MAX_JSON, arguments: argv, sourceInvocation: { ...METADATA_CONTEXT_SOURCE_INVOCATION }, ...pin })) };
  const receipt = await settle(run, manifestFor(spec, attemptId, Object.entries(blobs).map(([basename, bytes]) => ({ basename, role: "analysis-report", sha256: sha(bytes), byteLength: bytes.length })), execution));
  return { run, receipt, attemptId, scratch, blobs };
}

/** The manifest names an output the service never wrote: adoption throws a filesystem error naming the scratch path. */
export async function unwrittenOutputFailure(analyzerId, parameters, filename, bytes) {
  const run = await admittedRun(analyzerId, parameters, filename, bytes);
  const scratch = await storage.createAttemptScratch(run.attempt.id);
  const receipt = await settle(run, manifestFor(run.experiment, run.attempt.id, [{ basename: "never-written.json", role: "analysis-report", sha256: "e".repeat(64), byteLength: 10 }], { fixture: true }));
  return { run, receipt, attemptId: run.attempt.id, scratch };
}
