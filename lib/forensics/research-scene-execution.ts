import "server-only";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseAnalyzerRevision, type AnalyzerRevision, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { callForensicService } from "./service-client";
import { forensicAnalyzerCapabilities, forensicAnalyzerResources } from "./analyzer-registry";
import { createAttemptScratch, forensicRoots, hashForensicFile } from "./storage";
import { getResearchScene } from "./research-scene";
import { researchNavigationCamera, validateResearchNavigation } from "./research-scene-navigation";
import type { ResearchCameraPose, ResearchRenderRequest, ResearchRenderState, ResearchScene } from "./research-scene-types";
import { createForensicAnalysisJob, getJob, heartbeatJob, mergeJobResultStrict, ownsActiveJobLease, requestStopJob, updateJobStrict, type JobRecord, type StrictJobWriteFence } from "@/lib/projects/gpu-job-store";
import { reserveHeavyGpuForWorker, type HeavyGpuLease } from "@/lib/projects/gpu-busy";
import { prepareForensicGpuAnalysis, ForensicResourceRefusal, markVramHold, FORENSIC_CPU_HOST_RESERVE_BYTES } from "@/lib/projects/model-residency";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

export const RESEARCH_RENDER_ANALYZER = "research-scene-render";
const PAYLOAD_SCHEMA = "forensic-research-view-job/v1";
const CHECKPOINT = "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30";
const CONFIG = "0c006f10b0b849d74120fa991b312b8dba8500a9265d05cac612aafb1b76c0f6";
const PNG_LIMIT = 32 * 1024 ** 2;
const REPORT_LIMIT = 1024 ** 2;
const RESOURCES = (() => {
  const limits = forensicAnalyzerResources("spatial-render");
  if (!limits.gpu) throw new Error("Registered spatial render resources must use the GPU profile.");
  return limits;
})();
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function researchRenderingEnabled(): boolean { return process.env.FORENSICS_RESEARCH_SCENES === "lego-30k/v1"; }
function assertEnabled(): void {
  if (!researchRenderingEnabled()) throw new ForensicError("Research rendering awaits controlled deployment and explicit enablement.", 503, "research-disabled");
}
export function parseResearchRenderRequest(value: unknown): ResearchRenderRequest {
  const r = forensicRecord(value, ["sessionId", "requestId", "sourceCameraId", "navigation", "width", "height"], "Research view request");
  forensicId(r.sessionId); forensicId(r.requestId);
  if (typeof r.sourceCameraId !== "string" || !/^(train|validation|test):r_(0|[1-9][0-9]{0,2})$/.test(r.sourceCameraId)) throw new ForensicError("Select a registered source camera.");
  if (!Number.isSafeInteger(r.width) || !Number.isSafeInteger(r.height) || (r.width as number) < 64 || (r.height as number) < 64 || (r.width as number) > 800 || (r.height as number) > 800) throw new ForensicError("Research resolution must be between 64 and 800 pixels on each axis.");
  let navigation;
  try { navigation = validateResearchNavigation(r.navigation); }
  catch { throw new ForensicError("Navigation exceeds the declared research limits."); }
  return { sessionId: r.sessionId as string, requestId: r.requestId as string, sourceCameraId: r.sourceCameraId, navigation, width: r.width as number, height: r.height as number };
}

export interface ResearchRendererOffer { revision: AnalyzerRevision; resources: typeof RESOURCES; admission: ForensicJsonObject }
export async function researchRendererOffer(overrides: { service?: typeof callForensicService; profileId?: () => string } = {}): Promise<ResearchRendererOffer> {
  assertEnabled();
  if ((overrides.profileId ?? (() => currentRuntimePolicy().id))() !== "dgx-spark") throw new ForensicError("Research rendering is scoped to the DGX Spark.", 409, "research-host");
  const raw = await (overrides.service ?? callForensicService)({ version: 1, action: "registry" });
  const registry = raw as { protocol?: unknown; isolation?: { available?: unknown; implementation?: unknown }; analyzers?: unknown[] };
  if (!registry || registry.protocol !== "forensics-service/v1" || registry.isolation?.available !== true || registry.isolation.implementation !== "landlock-seccomp-cgroup/v1" || !Array.isArray(registry.analyzers)) throw new ForensicError("The canonical forensic service has not proved its isolation.", 503, "research-service");
  const entries = registry.analyzers.filter(a => !!a && typeof a === "object" && (a as Record<string, unknown>).id === RESEARCH_RENDER_ANALYZER);
  if (entries.length !== 1) throw new ForensicError("The canonical service has not enabled the registered research renderer.", 503, "research-not-admitted");
  const a = forensicRecord(entries[0], ["id", "version", "implementationSha256", "environmentSha256", "available", "reason", "resources", "capabilities", "researchSceneAdmission"], "Research renderer declaration");
  if (a.available !== true || a.reason !== null || a.version !== "1") throw new ForensicError("The canonical research renderer requires controlled admission.", 503, "research-not-admitted");
  if (canonicalForensicJson(a.resources) !== canonicalForensicJson(RESOURCES) || canonicalForensicJson(a.capabilities) !== canonicalForensicJson(forensicAnalyzerCapabilities("spatial-render"))) throw new ForensicError("Research GPU resource declaration differs from the existing profile.", 409, "research-budget");
  const admission = forensicRecord(a.researchSceneAdmission, ["schema", "action", "sceneId", "implementationSha256", "environmentSha256", "profile", "host", "sources", "checkpointSha256", "configSha256", "scientificQualification"], "Research execution admission");
  if (admission.schema !== "forensic-research-scene-admission/v1" || admission.action !== RESEARCH_RENDER_ANALYZER || admission.sceneId !== "lego-30k" || admission.scientificQualification !== false
    || admission.checkpointSha256 !== CHECKPOINT || admission.configSha256 !== CONFIG || admission.implementationSha256 !== a.implementationSha256 || admission.environmentSha256 !== a.environmentSha256
    || canonicalForensicJson(admission.profile) !== canonicalForensicJson(RESOURCES.gpuProfile)) throw new ForensicError("Research source-bound execution admission differs.", 409, "research-admission");
  return { revision: parseAnalyzerRevision({ id: a.id, version: a.version, implementationSha256: a.implementationSha256, environmentSha256: a.environmentSha256 }), resources: RESOURCES, admission: admission as ForensicJsonObject };
}

function viewParameters(scene: ResearchScene, request: ResearchRenderRequest) {
  if (scene.id !== "lego-30k" || scene.checkpoint.sha256 !== CHECKPOINT || scene.configuration.sha256 !== CONFIG || scene.checkpoint.count !== 286285 || scene.checkpoint.shDegree !== 3) throw new ForensicError("The research scene does not match the registered LEGO model.", 409, "research-identity");
  const source = scene.cameras.find(camera => camera.id === request.sourceCameraId);
  if (!source) throw new ForensicError("The selected camera is not registered in this scene.");
  const camera = researchNavigationCamera(source, request.navigation, scene.navigation.center, request.width, request.height);
  return { version: "research-scene-render/v1", sceneId: "lego-30k", checkpointSha256: CHECKPOINT, configSha256: CONFIG,
    sourceCameraId: source.id, cameraMetadataSha256: source.metadataSha256, camera };
}
function isResearchJob(job: JobRecord | null): job is JobRecord {
  return job?.kind === "forensic-analysis" && job.resourceType === "research-scene-view" && job.payload.schema === PAYLOAD_SCHEMA;
}
function authorizedJob(jobId: string, sessionId: string): JobRecord {
  forensicId(jobId); forensicId(sessionId);
  const job = getJob(jobId);
  if (!isResearchJob(job) || job.resourceId !== sessionId) throw new ForensicError("Research view not found in this viewer session.", 404, "research-view-missing");
  return job;
}
export async function admitResearchRender(value: unknown, overrides: {
  scene?: typeof getResearchScene; offer?: typeof researchRendererOffer; wake?: () => void | Promise<void>;
} = {}): Promise<ResearchRenderState> {
  assertEnabled();
  const request = parseResearchRenderRequest(value);
  const existing = getJob(request.requestId);
  if (existing) {
    const job = authorizedJob(request.requestId, request.sessionId);
    if (canonicalForensicJson(job.payload.request) !== canonicalForensicJson(request)) throw new ForensicError("This request identifier belongs to another viewpoint.", 409, "research-request-conflict");
    return researchRenderState(job);
  }
  const scene = await (overrides.scene ?? getResearchScene)();
  if (!scene.navigation.enabled) throw new ForensicError(scene.navigation.reason ?? "Research navigation is not enabled.", 503, "research-disabled");
  const parameters = viewParameters(scene, request), offer = await (overrides.offer ?? researchRendererOffer)();
  const material = { schema: PAYLOAD_SCHEMA, request, sceneBindingSha256: scene.provenance.bindingSha256, analyzer: offer.revision, admission: offer.admission, parameters, resources: offer.resources };
  const payload = { ...material, specSha256: forensicHash(material) };
  try {
    // Existing unique active-forensic resource index atomically permits at most
    // one queued/claimed/running view for this session, including concurrent POSTs.
    createForensicAnalysisJob({ id: request.requestId, attemptId: request.sessionId, resourceType: "research-scene-view", payload, initialize() {} });
  } catch (error) {
    if ((error as { code?: string })?.code?.startsWith("SQLITE_CONSTRAINT")) throw new ForensicError("This viewer already has an active render; wait for its settlement.", 409, "research-session-busy");
    throw error;
  }
  await (overrides.wake ?? (async () => { (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker(); }))();
  return researchRenderState(authorizedJob(request.requestId, request.sessionId));
}

function researchRenderState(job: JobRecord): ResearchRenderState {
  const request = parseResearchRenderRequest(job.payload.request);
  const base = { jobId: job.id, requestId: request.requestId };
  if (job.status === "succeeded") {
    const report = job.result.researchReport as Record<string, unknown> | undefined;
    const image = report?.rgb as { sha256: string; byteLength: number } | undefined;
    if (!image || !report) throw new ForensicError("Completed research view has no verified result.", 409, "research-result-integrity");
    return { ...base, status: "complete", role: "SYNTHESIZED_VIEW", image: { url: `/api/forensics/research-scenes/lego-30k/render/${job.id}/image?sessionId=${request.sessionId}`, sha256: image.sha256, byteLength: image.byteLength, role: "SYNTHESIZED_VIEW" }, camera: report.camera as ResearchCameraPose, renderer: report.renderer as ResearchScene["renderer"] };
  }
  if (job.status === "stopped") return { ...base, status: "cancelled" };
  if (job.status === "failed") return { ...base, status: "failed", error: "The governed research render failed or was refused; inspect its recorded execution." };
  return { ...base, status: "pending" };
}
export function readResearchRender(jobId: string, sessionId: string): ResearchRenderState { return researchRenderState(authorizedJob(jobId, sessionId)); }
export async function cancelResearchRender(jobId: string, sessionId: string): Promise<ResearchRenderState> {
  const job = authorizedJob(jobId, sessionId);
  if (!["succeeded", "failed", "stopped"].includes(job.status)) {
    requestStopJob(job.id);
    (await import("@/lib/projects/render-job-server")).ensureGpuJobWorker();
  }
  // A cancellation request is not terminal settlement. Keep returning pending
  // until the canonical worker has independently accounted for the GPU child.
  return researchRenderState(authorizedJob(jobId, sessionId));
}
async function readBoundFile(file: string, sha256: string, byteLength: number, max: number): Promise<Buffer> {
  forensicSha(sha256);
  if (!Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > max) throw new ForensicError("Research output size exceeds its limit.", 409, "research-output");
  const chunks: Buffer[] = [];
  const actual = await hashForensicFile(file, max, async chunk => { chunks.push(Buffer.from(chunk)); });
  if (actual.sha256 !== sha256 || actual.byteLength !== byteLength) throw new ForensicError("Research output hash or size differs.", 409, "research-output");
  return Buffer.concat(chunks);
}
export async function readResearchRenderImage(jobId: string, sessionId: string): Promise<{ bytes: Buffer; sha256: string }> {
  const job = authorizedJob(jobId, sessionId);
  if (job.status !== "succeeded") throw new ForensicError("Research rendering has not completed.", 409);
  const report = job.result.researchReport as { rgb?: { sha256: string; byteLength: number } };
  if (!report?.rgb) throw new ForensicError("Research view result is unavailable.", 409);
  const bytes = await readBoundFile(path.join(forensicRoots().scratch, job.id, "outputs", "research-view.png"), report.rgb.sha256, report.rgb.byteLength, PNG_LIMIT);
  if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) throw new ForensicError("Research output is not a PNG.", 409);
  return { bytes, sha256: report.rgb.sha256 };
}

class Detached extends Error {}
class Unresolved extends Error {}
export interface ResearchRunnerContext extends StrictJobWriteFence { leaseMs: number; heartbeatMs?: number }
export interface ResearchRunnerDependencies {
  service: typeof callForensicService; offer: typeof researchRendererOffer; scene: typeof getResearchScene;
  prepare: typeof prepareForensicGpuAnalysis; reserve: typeof reserveHeavyGpuForWorker;
  sleep(ms: number): Promise<void>; pollMs: number;
}
/** A narrow workload dispatched by the existing durable GPU worker. This is
 * deliberately not a second scheduler or a process-local rendering queue. */
export async function runResearchSceneJob(job: JobRecord, context: ResearchRunnerContext, overrides: Partial<ResearchRunnerDependencies> = {}): Promise<void> {
  const deps: ResearchRunnerDependencies = { service: callForensicService, offer: researchRendererOffer, scene: getResearchScene, prepare: prepareForensicGpuAnalysis, reserve: reserveHeavyGpuForWorker, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), pollMs: 500, ...overrides };
  const fence: StrictJobWriteFence = { workerName: context.workerName, owner: context.owner, generation: context.generation };
  let lost = false, mayRun = job.result.researchLaunch !== undefined, keepLease = false;
  let lease: HeavyGpuLease | null = null;
  const live = () => { if (lost || !ownsActiveJobLease(job.id, fence)) throw new Detached(); };
  const merge = (patch: Record<string, unknown>) => { live(); if (!mergeJobResultStrict(job.id, patch, fence)) throw new Detached(); };
  const finish = (status: "succeeded" | "failed" | "stopped", detail: string) => {
    live(); if (!updateJobStrict(job.id, { status, lastError: status === "succeeded" ? null : detail, finishedAt: new Date().toISOString() }, fence)) throw new Detached();
  };
  const stop = () => Boolean(getJob(job.id)?.stopRequested);
  if (!updateJobStrict(job.id, { status: "running", startedAt: job.startedAt ?? new Date().toISOString() }, fence)) return;
  const timer = setInterval(() => {
    if (!heartbeatJob(job.id, context.workerName, context.owner, context.generation, context.leaseMs)) lost = true;
    if (lease && !lease.renew(Date.now())) lost = true;
  }, context.heartbeatMs ?? 5000); timer.unref?.();
  try {
    if (!isResearchJob(job) || job.payload.schema !== PAYLOAD_SCHEMA) throw new ForensicError("Invalid research job.");
    const payload = forensicRecord(job.payload, ["schema", "request", "sceneBindingSha256", "analyzer", "admission", "parameters", "resources", "specSha256"], "Research job");
    const { specSha256, ...material } = payload;
    if (forensicHash(material) !== specSha256 || canonicalForensicJson(payload.resources) !== canonicalForensicJson(RESOURCES)) throw new ForensicError("Frozen research job identity differs.");
    const request = parseResearchRenderRequest(payload.request);
    if (job.id !== request.requestId || job.resourceId !== request.sessionId) throw new ForensicError("Research job/session identity differs.");
    const analyzer = parseAnalyzerRevision(payload.analyzer);
    if (analyzer.id !== RESEARCH_RENDER_ANALYZER || analyzer.version !== "1") throw new ForensicError("Research job names an unregistered analyzer.");
    while (!lease) {
      live();
      const held = deps.reserve(job.id, "LEGO research scene view", Date.now(), `worker:${job.id}:${context.owner}:${context.generation}`, fence);
      if (held.admitted) lease = held.lease;
      else if (stop() && !mayRun) { finish("stopped", "Cancelled before research service launch."); return; }
      else await deps.sleep(deps.pollMs);
    }
    let token: string;
    const prior = getJob(job.id)?.result.researchLaunch;
    if (prior !== undefined) {
      const launch = forensicRecord(prior, ["attemptId", "leaseToken", "specSha256", "requestedAt"], "Research launch intent");
      if (launch.attemptId !== job.id || launch.specSha256 !== specSha256) throw new Unresolved("Saved research launch identity differs.");
      forensicId(launch.leaseToken); token = launch.leaseToken as string;
    } else {
      assertEnabled();
      if (stop()) { finish("stopped", "Cancelled before research service launch."); return; }
      const scene = await deps.scene(); live();
      if (scene.provenance.bindingSha256 !== payload.sceneBindingSha256 || canonicalForensicJson(viewParameters(scene, request)) !== canonicalForensicJson(payload.parameters)) throw new ForensicError("Research source/view binding changed before execution.");
      const offer = await deps.offer({ service: deps.service }); live();
      if (canonicalForensicJson(offer.revision) !== canonicalForensicJson(analyzer) || canonicalForensicJson(offer.admission) !== canonicalForensicJson(payload.admission)) throw new ForensicError("Installed research renderer/admission differs from the frozen revision.");
      await createAttemptScratch(job.id); live();
      const preparation = await deps.prepare({ jobId: job.id, scratchRoot: forensicRoots().scratch, limits: RESOURCES, assertLive: live }); live();
      merge({ researchPreparation: preparation });
      if (stop()) { finish("stopped", "Cancelled during research preparation."); return; }
      token = randomUUID();
      merge({ researchLaunch: { attemptId: job.id, leaseToken: token, specSha256, requestedAt: new Date().toISOString() } });
      mayRun = true; // Write-ahead identity survives lost ACK, timeout and restart.
      try { await deps.service({ version: 1, action: "execute", attemptId: job.id, leaseToken: token, specSha256, analyzer, inputs: [], parameters: payload.parameters, resources: RESOURCES }); }
      catch { /* Status only follows ambiguous delivery. Never repeat execute. */ }
    }
    let status: Record<string, unknown>;
    for (;;) {
      live();
      if (stop()) { await deps.service({ version: 1, action: "cancel", attemptId: job.id, leaseToken: token }); live(); }
      status = forensicRecord(await deps.service({ version: 1, action: "status", attemptId: job.id, leaseToken: token }), ["attemptId", "leaseToken", "specSha256", "status", "manifest"], "Research service status"); live();
      const unstarted = status.specSha256 === null && status.manifest === null && ["unknown", "cancelled"].includes(String(status.status));
      if (status.attemptId !== job.id || status.leaseToken !== token || status.specSha256 !== specSha256 && !unstarted) throw new Unresolved("Research service launch identity differs.");
      if (status.status === "unknown") throw new Unresolved("Canonical service cannot account for the written-ahead research launch.");
      if (["succeeded", "failed", "cancelled"].includes(String(status.status))) break;
      if (!["running", "launching"].includes(String(status.status)) || status.manifest !== null) throw new Unresolved("Research service status is invalid.");
      await deps.sleep(deps.pollMs);
    }
    if (status.status === "cancelled" && status.specSha256 === null && status.manifest === null) {
      mayRun = false; finish("stopped", "Canonical service confirmed cancellation before launch."); return;
    }
    const manifest = forensicRecord(status.manifest, ["schema", "attemptId", "specSha256", "analyzer", "inputs", "outputs", "findings", "limitations", "execution", "completion"], "Research result manifest");
    if (manifest.schema !== "forensics-result/v1" || manifest.attemptId !== job.id || manifest.specSha256 !== specSha256 || canonicalForensicJson(manifest.analyzer) !== canonicalForensicJson(analyzer) || canonicalForensicJson(manifest.inputs) !== "[]") throw new Unresolved("Research result binding differs.");
    if (!["complete", "failed"].includes(String(manifest.completion)) || canonicalForensicJson(manifest.findings) !== "[]" || !Array.isArray(manifest.limitations) || manifest.limitations.length > 256 || manifest.limitations.some(value => typeof value !== "string" || value.length > 4096)) throw new Unresolved("Research result claims or completion exceed their registered scope.");
    const execution = manifest.execution as ForensicJsonObject;
    // The same settlement validator as ordinary GPU work accounts for every
    // candidate participant and device context before the shared lease releases.
    const { validateForensicGpuRuntime } = await import("./execution-server");
    validateForensicGpuRuntime(execution, { resources: RESOURCES, specSha256: specSha256 as string }, job.id, manifest.completion as "complete" | "partial" | "failed");
    mayRun = false;
    merge({ researchManifest: manifest });
    const recordedError = execution.error as { code?: string } | null;
    if ((status.status === "cancelled") !== (recordedError?.code === "cancelled") || (status.status === "succeeded") !== (manifest.completion === "complete")) throw new ForensicError("Research status contradicts its accounted outcome.");
    if (status.status !== "succeeded" || manifest.completion !== "complete") {
      const scope = execution.isolationProof as { terminalExecution?: { classification?: string } } | null;
      if (scope?.terminalExecution?.classification === "resource-refused") {
        const needFreeBytes = RESOURCES.ramBytes + RESOURCES.gpuProfile.deviceMemoryBudgetBytes + FORENSIC_CPU_HOST_RESERVE_BYTES;
        live(); markVramHold("forensic-gpu-memory-refused", needFreeBytes);
      }
      finish(status.status === "cancelled" ? "stopped" : "failed", "Canonical research rendering failed or was refused; no automatic retry."); return;
    }
    if (canonicalForensicJson(execution.researchSceneAdmission) !== canonicalForensicJson(payload.admission)) throw new ForensicError("Research result admission differs from the frozen authority.");
    const report = await verifyResearchOutputs(manifest, payload.parameters as Record<string, unknown>, analyzer, deps.scene); live();
    merge({ researchReport: report, phase: "settled", qualification: "UNQUALIFIED", uncertainty: "UNKNOWN" });
    finish("succeeded", "Research view verified; no scientific qualification asserted.");
  } catch (error) {
    if (error instanceof Detached || lost || !ownsActiveJobLease(job.id, fence)) { keepLease = mayRun; return; }
    if (mayRun || error instanceof Unresolved) {
      keepLease = true;
      merge({ phase: "research-service-state-unresolved", detail: "Canonical GPU state remains unresolved; reservation retained and no execution retried." }); return;
    }
    finish("failed", error instanceof ForensicResourceRefusal ? error.message : "Research admission, integrity or output validation failed.");
  } finally { clearInterval(timer); if (!keepLease) lease?.release(); }
}

export async function verifyResearchOutputs(manifest: Record<string, unknown>, parameters: Record<string, unknown>, analyzer: AnalyzerRevision, sceneReader = getResearchScene): Promise<Record<string, unknown>> {
  if (!Array.isArray(manifest.outputs) || manifest.outputs.length < 2 || manifest.outputs.length > 32) throw new ForensicError("Research output manifest exceeds its registered bound.");
  const outputs = new Map<string, { sha256: string; byteLength: number }>();
  const auditNames = ["research-request.json", "command-01.stdout", "command-01.stderr", "spatial-observations.jsonl", "candidate-resources.jsonl", "candidate-bootstrap.stdout", "candidate-bootstrap.stderr", "candidate-helper.stdout", "candidate-helper.stderr", "candidate-connect-syscalls.strace", "candidate-trace.stdout", "candidate-trace.stderr", "candidate-stdio-origin.json", "candidate-analyzer-config.json", "candidate-terminal-status.json", "spatial-workload-binding.json", "spatial-workload-proof.json", "candidate-runtime.json"];
  const attemptId = manifest.attemptId as string; forensicId(attemptId);
  const directory = path.join(forensicRoots().scratch, attemptId, "outputs");
  let total = 0;
  for (const item of manifest.outputs) {
    const o = forensicRecord(item, ["basename", "role", "sha256", "byteLength"], "Research output");
    const roles: Record<string, string> = { "research-view.png": "research-synthesized-view", "research-view.json": "research-view-report" };
    if (typeof o.basename !== "string" || (Object.hasOwn(roles, o.basename) ? o.role !== roles[o.basename] : !auditNames.includes(o.basename) || o.role !== "analysis-report") || outputs.has(o.basename)) throw new ForensicError("Research output name or role is unregistered.");
    forensicSha(o.sha256);
    if (!Number.isSafeInteger(o.byteLength) || (o.byteLength as number) < 0 || (o.byteLength as number) > 32 * 1024 ** 2) throw new ForensicError("Research output size is invalid.");
    total += o.byteLength as number;
    if (total > RESOURCES.scratchBytes) throw new ForensicError("Research outputs exceed the existing scratch reservation.");
    if (auditNames.includes(o.basename)) {
      const identity = await hashForensicFile(path.join(directory, o.basename), 32 * 1024 ** 2);
      if (identity.sha256 !== o.sha256 || identity.byteLength !== o.byteLength) throw new ForensicError("Retained canonical execution evidence changed.");
    }
    outputs.set(o.basename, { sha256: o.sha256 as string, byteLength: o.byteLength as number });
  }
  const json = outputs.get("research-view.json"), image = outputs.get("research-view.png");
  if (!json || !image) throw new ForensicError("Research rendering requires exactly one synthesized image and its report.");
  const bytes = await readBoundFile(path.join(directory, "research-view.png"), image.sha256, image.byteLength, PNG_LIMIT);
  if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) throw new ForensicError("Research result is not a PNG.");
  const camera = parameters.camera as ResearchCameraPose;
  if (bytes.length < 24 || bytes.readUInt32BE(16) !== camera.width || bytes.readUInt32BE(20) !== camera.height) throw new ForensicError("Research PNG dimensions differ from the admitted camera.");
  const report = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readBoundFile(path.join(directory, "research-view.json"), json.sha256, json.byteLength, REPORT_LIMIT))) as Record<string, unknown>;
  const model = report.checkpoint as Record<string, unknown>, rgb = report.rgb as Record<string, unknown>, renderer = report.renderer as Record<string, unknown>;
  if (report.schema !== "forensic-research-view/v1" || report.sceneId !== "lego-30k" || model?.sha256 !== CHECKPOINT || model.gaussians !== 286285 || model.shDegree !== 3 || model.step !== 30000 || report.configSha256 !== CONFIG
    || report.sourceCameraId !== parameters.sourceCameraId || report.cameraMetadataSha256 !== parameters.cameraMetadataSha256 || canonicalForensicJson(report.camera) !== canonicalForensicJson(camera)
    || report.role !== "SYNTHESIZED_VIEW" || report.sourceRole !== "SYNTHETIC_SOURCE" || report.modelRole !== "RESEARCH_RECONSTRUCTION" || report.qualification !== "UNQUALIFIED" || report.uncertainty !== "UNKNOWN"
    || rgb?.basename !== "research-view.png" || rgb.sha256 !== image.sha256 || rgb.byteLength !== image.byteLength || renderer?.shDegree !== 3 || renderer.gsplatVersion !== "1.6.0") throw new ForensicError("Research render report differs from its admitted evidence/camera roles.");
  forensicSha(renderer.sourceSha256);
  const scene = await sceneReader();
  if (renderer.id !== scene.renderer.id || renderer.sourceSha256 !== scene.renderer.sourceSha256 || model.byteLength !== scene.checkpoint.byteLength) throw new ForensicError("Research renderer or checkpoint byte identity differs.");
  const runtime = report.runtime as Record<string, unknown>;
  if (!runtime || runtime.deviceMemoryBudgetBytes !== 8 * 1024 ** 3 || [runtime.maxMemoryAllocatedBytes, runtime.maxMemoryReservedBytes].some(value => !Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 8 * 1024 ** 3)) throw new ForensicError("Research allocator evidence exceeds the existing GPU budget.");
  const execution = manifest.execution as Record<string, unknown>, admission = execution.researchSceneAdmission as Record<string, unknown>;
  if (!admission || admission.implementationSha256 !== analyzer.implementationSha256 || admission.environmentSha256 !== analyzer.environmentSha256) throw new ForensicError("Research execution admission differs from the frozen renderer.");
  return report;
}
