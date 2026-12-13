import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { FORENSIC_GPU_PROFILE } from "./gpu-profile";
import { listCaseExperiments } from "./store";
import { parseOracleInitBinding, oracleInitTrainingPolicy, ORACLE_INIT_TRAINING_POLICY, ORACLE_INIT_TRAINING_ATTEMPTS, ORACLE_INIT_PREFLIGHT_ATTEMPTS, type OracleInitContext } from "./oracle-init-inputs";

export const ORACLE_INIT_EXPERIMENT_ID = "f3267cb4-740b-4190-bd7c-922ffd1bf7f2";
export const ORACLE_INIT_CASE_ID = "44b2922e-0c56-4b26-b0d5-0c3ad09c5d84";
export const ORACLE_INIT_DESIGN = { designId: "f5-oracle-init-train-ray-centers-only-20261003", designSha256: "49cccf988126b42682785d2c51bff3fafdaa2199b2e044bce837bb17aecec807", reportSha256: "c6796801ff7fbd1c3e23c225a31c05ecdfb911fe3230ef0090657674ae955e0b" } as const;
export const ORACLE_INIT_GENERATION_ID = "bb27e33b-b727-4397-8bc6-a09b068bf8f9";
// Historical siblings remain readable. Only the exact installed registry selects
// an execution generation; membership here is not an active-generation pointer.
export const ORACLE_INIT_GENERATION_IDS = [ORACLE_INIT_GENERATION_ID, "2ce86922-8fbf-431d-83ef-14138d9b08da", "eae3a1dc-5998-402d-ba67-1b7d3d381fd4"] as const;
export const ORACLE_INIT_AUTHORITY = "ORACLE_SYNTHETIC_DIAGNOSTIC";
export const ORACLE_INIT_LABEL = "ORACLE / PRIVILEGED DIAGNOSTIC";
export const ORACLE_INIT_GEOMETRY = { sha256: "04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e", byteLength: 1495 } as const;
export const ORACLE_INIT_CRITERIA_SHA256 = "afc398be6c89f0a4baed5d9d646414528db4be041ca1d025f1ccfd5c48e4d4d7";
const ACTIONS = { preflight: "oracle-init-validate", train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" } as const;
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function fail(message: string): never { throw new ForensicError(`OracleInit: ${message}`, 409, "oracle-init-authority"); }
export interface OracleInitRegistry { readonly descriptor: ForensicJsonObject & OracleInitContext["descriptor"]; readonly freeze: ForensicJsonObject & OracleInitContext["freeze"]; readonly admission: ForensicJsonObject }

function source(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["path", "sha256", "byteLength"], "OracleInit pinned source"); forensicSha(r.sha256);
  if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.length > 4096 || r.path.includes("\0") || r.path.split("/").some(p => p === "." || p === "..") || !Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 1 || (r.byteLength as number) > 64 * 1024 ** 2) fail("source must be an exact bounded file");
  return r as ForensicJsonObject;
}
export function parseOracleInitDescriptor(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "oracle", "bootstrap", "freeze", "trainingProjection", "stageProjection", "geometryProjection", "diagnosticExtension", "inputs"], "OracleInit capsule");
  if (r.schema !== "forensic-spatial-oracle-init-capsule/v1") fail("unknown capsule");
  for (const key of ["oracle", "bootstrap", "freeze", "trainingProjection", "stageProjection", "geometryProjection", "diagnosticExtension"]) source(r[key]);
  if (!Array.isArray(r.inputs) || r.inputs.length > 64) fail("helper closure exceeds bound");
  const files = [...["oracle", "bootstrap", "freeze", "trainingProjection", "stageProjection", "geometryProjection", "diagnosticExtension"].map(k => source(r[k])), ...r.inputs.map(source)];
  if (new Set(files.map(f => f.path)).size !== files.length) fail("duplicate capsule file");
  return structuredClone(r) as ForensicJsonObject;
}
export function parseOracleInitGeometryAuthority(value: unknown): ForensicJsonObject {
  const g = forensicRecord(value, ["authorityType", "qualificationId", "fixtureId", "sceneSha256", "projectionSha256", "projectionByteLength"], "Oracle geometry authority");
  if (g.authorityType !== ORACLE_INIT_AUTHORITY || g.qualificationId !== "controlled-arc-d2/20261002" || g.fixtureId !== "7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118" || g.sceneSha256 !== "6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5") fail("geometry requires the exact qualified controlled-synthetic fixture");
  forensicSha(g.projectionSha256);
  if (g.projectionSha256 !== ORACLE_INIT_GEOMETRY.sha256 || g.projectionByteLength !== ORACLE_INIT_GEOMETRY.byteLength) fail("geometry projection differs from the independently derived qualified source");
  if (!Number.isSafeInteger(g.projectionByteLength) || (g.projectionByteLength as number) < 1 || (g.projectionByteLength as number) > 1024 ** 2) fail("geometry projection exceeds its closed bound");
  return structuredClone(g) as ForensicJsonObject;
}
export function parseOracleInitFreeze(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "executionGenerationId", "caseId", "cameraAuthority", "geometryAuthority", "design", "preflightAttempts", "trainingAttempts", "training", "renderPolicies", "renderViews", "evaluationTargets", "evaluationPolicy", "consistencyPolicy", "criteria", "science", "buildManifest", "sourcePins"], "OracleInit freeze");
  if (r.schema !== "forensic-spatial-oracle-init-freeze/v1" || r.experimentId !== ORACLE_INIT_EXPERIMENT_ID || r.caseId !== ORACLE_INIT_CASE_ID || !ORACLE_INIT_GENERATION_IDS.some(id => id === r.executionGenerationId)) fail("freeze is outside the approved experiment");
  const camera = forensicRecord(r.cameraAuthority, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"], "OracleInit camera authority");
  if (!same(camera, { authorityType: "GENERATOR_GROUND_TRUTH", admissionId: "543f5fff-0f88-4cee-a19d-52333e1272b3", admissionSha256: "88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde", datasetId: "3f7e6c25-f007-4dec-a0b4-9f8e5139c32b", datasetSha256: "cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d" })) fail("camera admission or corrected dataset changed");
  parseOracleInitGeometryAuthority(r.geometryAuthority);
  if (!same(r.preflightAttempts, ORACLE_INIT_PREFLIGHT_ATTEMPTS)) fail("two exact CPU preflights required");
  if (!same(r.design, ORACLE_INIT_DESIGN) || !same(r.trainingAttempts, ORACLE_INIT_TRAINING_ATTEMPTS)) fail("sealed design or three independent attempts changed");
  const training = forensicRecord(r.training, ["inputs", "parameters"], "OracleInit training freeze"), parameters = forensicRecord(training.parameters, ["policy", "trainingSha256", "datasetSha256"], "OracleInit training parameters");
  if (!same(parameters.policy, ORACLE_INIT_TRAINING_POLICY) || parameters.datasetSha256 !== camera.datasetSha256) fail("frozen numerical recipe changed");
  forensicSha(parameters.trainingSha256);
  if (!Array.isArray(training.inputs) || training.inputs.length !== 7) fail("training requires exactly seven derived images");
  training.inputs.forEach((entry, ordinal) => {
    const item = forensicRecord(entry, ["evidenceId", "sha256", "byteLength", "role", "ordinal", "storage", "artifactId"], "OracleInit training image");
    forensicId(item.evidenceId); forensicId(item.artifactId); forensicSha(item.sha256);
    if (item.role !== "spatial-train-image" || item.storage !== "derived" || item.ordinal !== ordinal || !Number.isSafeInteger(item.byteLength) || (item.byteLength as number) < 1 || (item.byteLength as number) > 4 * 1024 ** 2) fail("training image grant changed");
  });
  if (!Array.isArray(r.renderPolicies) || r.renderPolicies.length !== 2) fail("two frozen render policies required");
  const views = forensicRecord(r.renderViews, ["held-out", "validation"], "OracleInit render views"), targets = forensicRecord(r.evaluationTargets, ["held-out", "validation"], "OracleInit evaluation targets");
  for (const [mode, count] of [["held-out", 4], ["validation", 1]] as const) {
    if (!Array.isArray(views[mode]) || views[mode].length !== count || !Array.isArray(targets[mode]) || targets[mode].length !== count) fail("validation or held-out membership changed");
    const policy = r.renderPolicies.find(p => p && typeof p === "object" && !Array.isArray(p) && p.mode === mode);
    if (!policy || !same(policy, { version: "spatial-render-policy/v1", mode, frameIds: (views[mode] as ForensicJsonObject[]).map(v => v.frameId), camera: null, background: [0, 0, 0] })) fail("render policy and exact camera membership disagree");
  }
  if (!same(r.evaluationPolicy, { version: "spatial-evaluation-policy/v1", metrics: "rgb-unit-range-v1", regionGrid: 4 }) || !same(r.consistencyPolicy, { version: "scene-consistency-policy/v1", thresholds: "descriptive-v1" })) fail("evaluation policy changed");
  forensicJsonObject(r.criteria); forensicJsonObject(r.science); forensicJsonObject(r.buildManifest); forensicJsonObject(r.sourcePins);
  const executionBinding = r.buildManifest.executionBinding; forensicJsonObject(executionBinding);
  if (executionBinding.schema !== "forensic-spatial-oracle-init-execution-binding/v1" || executionBinding.scientificExperimentId !== r.experimentId || executionBinding.executionGenerationId !== r.executionGenerationId) fail("build execution binding differs from the frozen experiment or generation");
  forensicSha(executionBinding.implementationSha256);
  if (forensicHash(r.criteria) !== ORACLE_INIT_CRITERIA_SHA256) fail("prospectively approved diagnostic criteria changed");
  Object.values(r.sourcePins).forEach(forensicSha);
  return structuredClone(r) as ForensicJsonObject;
}
export function parseOracleInitAdmission(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "executionGenerationId", "freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256", "host", "profile", "oracleAuthority", "diagnosticLabel", "scientificQualification", "productionInitializationEligible"], "OracleInit execution authority");
  if (r.schema !== "forensic-spatial-oracle-init-admission/v1" || r.experimentId !== ORACLE_INIT_EXPERIMENT_ID || r.scientificQualification !== false || r.productionInitializationEligible !== false || r.oracleAuthority !== ORACLE_INIT_AUTHORITY || r.diagnosticLabel !== ORACLE_INIT_LABEL || !ORACLE_INIT_GENERATION_IDS.some(id => id === r.executionGenerationId) || !same(r.profile, FORENSIC_GPU_PROFILE)) fail("admission scope changed");
  for (const key of ["freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256"]) forensicSha(r[key]);
  const host = forensicRecord(r.host, ["kernel", "driverVersionSha256", "devices", "controllerToolsSha256"], "OracleInit host");
  if (typeof host.kernel !== "string" || !host.kernel.length || host.kernel.length > 256) fail("host identity missing");
  forensicSha(host.driverVersionSha256);
  Object.values(forensicRecord(host.controllerToolsSha256, ["busctl", "systemctl", "nvidia-smi"], "OracleInit controller tools")).forEach(forensicSha);
  if (!Array.isArray(host.devices) || host.devices.length !== 3) fail("device identity missing");
  host.devices.forEach((v, i) => { const d = forensicRecord(v, ["path", "major", "minor"], "OracleInit device"); if (d.path !== ["/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm"][i] || !Number.isSafeInteger(d.major) || !Number.isSafeInteger(d.minor) || (d.major as number) < 0 || (d.minor as number) < 0) fail("device changed"); });
  return structuredClone(r) as ForensicJsonObject;
}
export function parseOracleInitRegistry(value: unknown): OracleInitRegistry {
  const r = forensicRecord(value, ["descriptor", "freeze", "admission"], "OracleInit registry"), descriptor = parseOracleInitDescriptor(r.descriptor), freeze = parseOracleInitFreeze(r.freeze), admission = parseOracleInitAdmission(r.admission);
  if (admission.freezeSha256 !== (descriptor.freeze as ForensicJsonObject).sha256 || admission.freezeSha256 !== forensicHash(freeze) || (descriptor.trainingProjection as ForensicJsonObject).sha256 !== ((freeze.training as ForensicJsonObject).parameters as ForensicJsonObject).trainingSha256) fail("capsule, freeze and admission identities disagree");
  const native = descriptor.diagnosticExtension as ForensicJsonObject, science = freeze.science as ForensicJsonObject, build = freeze.buildManifest as ForensicJsonObject;
  if (admission.experimentId !== freeze.experimentId || admission.executionGenerationId !== freeze.executionGenerationId || admission.implementationSha256 !== (build.executionBinding as ForensicJsonObject).implementationSha256) fail("admission, freeze and build execution identities disagree");
  if (native.sha256 !== "46aba6ecbbf45dcea4aea119bde48b11036f9438bb348f4e39dfe4c84fec3629" || native.sha256 !== science.oracleInitDiagnosticSha256 || native.sha256 !== (build.diagnosticExtension as ForensicJsonObject)?.sha256) fail("diagnostic native identity differs from the frozen science or build");
  const geometry = freeze.geometryAuthority as ForensicJsonObject, projection = descriptor.geometryProjection as ForensicJsonObject;
  if (geometry.projectionSha256 !== projection.sha256 || geometry.projectionByteLength !== projection.byteLength || (descriptor.bootstrap as ForensicJsonObject).sha256 !== "d5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5") fail("geometry projection or retained numerical child identity differs");
  return { descriptor, freeze, admission } as OracleInitRegistry;
}
type ScopeInput = { caseId: string; analyzerId: string; inputs: readonly unknown[]; parameters: ForensicJsonObject; qualification?: unknown; qualificationAmendment?: unknown; environmentSha256: string; implementationSha256: string };
export function assertOracleInitExecutionScope(registry: OracleInitRegistry | undefined, input: ScopeInput): void {
  const raw = input.parameters.oracleInit;
  if (raw === undefined) { if (registry && Object.values(ACTIONS).includes(input.analyzerId as typeof ACTIONS[keyof typeof ACTIONS])) fail("this installed scope requires its OracleInit admission"); return; }
  if (!registry || input.parameters.topology !== undefined || input.parameters.d3 !== undefined || input.parameters.capacity !== undefined || Object.keys(input.parameters).some(k => k.startsWith("d1c")) || input.qualification !== undefined || input.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  const r = parseOracleInitRegistry(registry), b = parseOracleInitBinding(raw), f = r.freeze, a = r.admission;
  if (input.caseId !== f.caseId || b.experimentId !== f.experimentId || b.freezeSha256 !== a.freezeSha256 || ACTIONS[b.stage] !== input.analyzerId || input.implementationSha256 !== a.implementationSha256 || input.environmentSha256 !== a[["train", "render"].includes(b.stage) ? "environmentSha256" : "cpuEnvironmentSha256"]) fail("execution changed scope, implementation or environment");
  if (b.stage === "train" || b.stage === "preflight") {
    const t = f.training;
    const { oracleInit: _oracleInit, ...parameters } = input.parameters;
    if (!same(parameters, { ...t.parameters, policy: oracleInitTrainingPolicy() }) || !same(input.inputs, t.inputs)) fail("training inputs or recipe changed");
  } else if (b.stage === "render") {
    const p = input.parameters.policy as ForensicJsonObject, policies = f.renderPolicies as ForensicJsonObject[];
    if (!policies.some(v => same(v, p)) || !same(input.parameters.views, f.renderViews[String(p.mode) as "held-out" | "validation"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("render changed frozen cameras or dataset");
  } else if (!same(input.parameters.policy, f[b.stage === "evaluate" ? "evaluationPolicy" : "consistencyPolicy"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("evaluation changed frozen policy or dataset");
}
function stageKey(parameters: ForensicJsonObject): string {
  const b = parseOracleInitBinding(parameters.oracleInit), p = parameters.policy as ForensicJsonObject;
  const targets = parameters.targets as ForensicJsonObject[] | undefined;
  return [b.experimentId, b.freezeSha256, b.stage, b.arm, b.repeatIndex, "checkpoint" in b ? b.checkpoint : "", b.stage === "render" ? p.mode : b.stage === "evaluate" ? targets?.map(t => t.frameId).join(",") : ""].join("/");
}
export function assertOracleInitAdmissionAvailable(caseId: string, parameters: ForensicJsonObject, experimentId?: string, experiments: readonly ExperimentSpec[] = listCaseExperiments(caseId)): void {
  const key = stageKey(parameters);
  if (experiments.some(e => e.id !== experimentId && e.parameters.oracleInit !== undefined && stageKey(e.parameters) === key)) fail("this frozen stage already has an admitted attempt; no automatic retry");
}
/** ONE execution → ONE authoritative admission → ONE matching consumer. */
export function validateOracleInitExecutionAuthority(execution: ForensicJsonObject, spec: ExperimentSpec, wireInputs: readonly unknown[]): OracleInitRegistry | null {
  const present = Object.keys(execution).some(k => k.startsWith("oracleInit"));
  if (spec.parameters.oracleInit === undefined) { if (present) fail("OracleInit authority on a non-OracleInit experiment"); return null; }
  if (!present || Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k.startsWith("capacity") || k.startsWith("topology") || k === "sceneExecutionAdmission") || spec.qualification !== undefined || spec.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  if (Object.keys(execution).filter(k => k.startsWith("oracleInit")).sort().join() !== ["oracleInitAdmission", "oracleInitBinding", "oracleInitDescriptor", "oracleInitFreeze"].join()) fail("authority envelope fields differ");
  const r = parseOracleInitRegistry({ descriptor: execution.oracleInitDescriptor, freeze: execution.oracleInitFreeze, admission: execution.oracleInitAdmission });
  if (!same(execution.oracleInitBinding, spec.parameters.oracleInit) || spec.resources.gpu && !same(r.admission.host, execution.gpuHost)) fail("execution binding or host differs");
  assertOracleInitExecutionScope(r, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs, parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
  return r;
}

/** The reduced child authority excludes the controller freeze and every
 * held-out camera/target. CPU witnesses are bound to actual adopted receipts. */
export async function validateOracleInitWorkload(value: unknown, execution: ForensicJsonObject, spec: ExperimentSpec): Promise<void> {
  const context = parseOracleInitRegistry({ descriptor: execution.oracleInitDescriptor, freeze: execution.oracleInitFreeze, admission: execution.oracleInitAdmission });
  const binding = parseOracleInitBinding(spec.parameters.oracleInit), w = forensicRecord(value, ["descriptor", "admission", "binding", "controllerDescriptorSha256", "preflight"], "Oracle initializer child authority");
  const { schema: _schema, freeze, geometryProjection, ...shared } = context.descriptor;
  const expectedDescriptor = { ...shared, schema: "forensic-spatial-oracle-init-candidate/v1", freezeSha256: freeze.sha256, geometryProjection: binding.stage === "train" && binding.arm === "oracle" ? geometryProjection : null };
  if (!same(w.descriptor, expectedDescriptor) || !same(w.admission, context.admission) || !same(w.binding, binding) || w.controllerDescriptorSha256 !== forensicHash(context.descriptor)) fail("candidate exposed a controller-only source or changed its exact reduced authority");
  if (binding.stage === "train" && binding.arm === "oracle") {
    const { oracleInitPreflightEvidence } = await import("./oracle-init-inputs");
    if (!same(w.preflight, await oracleInitPreflightEvidence(spec.caseId, context))) fail("oracle initialization does not bind both exact adopted CPU witnesses");
  } else if (w.preflight !== null) fail("CPU initializer dependency was attached outside oracle training");
}
