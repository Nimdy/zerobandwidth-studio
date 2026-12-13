import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { FORENSIC_GPU_PROFILE } from "./gpu-profile";
import { listCaseExperiments } from "./store";
import { parseCapacityBinding, capacityTrainingPolicy, CAPACITY_TRAINING_POLICY, CAPACITY_LEVELS, CAPACITY_TRAINING_ATTEMPTS, type CapacityContext } from "./capacity-inputs";

export const CAPACITY_EXPERIMENT_ID = "cd714d1d-4cbc-4bb0-a942-dad09b445c21";
export const CAPACITY_CASE_ID = "44b2922e-0c56-4b26-b0d5-0c3ad09c5d84";
const ACTIONS = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" } as const;
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function fail(message: string): never { throw new ForensicError(`Capacity: ${message}`, 409, "capacity-authority"); }
export interface CapacityRegistry { readonly descriptor: ForensicJsonObject & CapacityContext["descriptor"]; readonly freeze: ForensicJsonObject & CapacityContext["freeze"]; readonly admission: ForensicJsonObject }

function source(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["path", "sha256", "byteLength"], "Capacity pinned source"); forensicSha(r.sha256);
  if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.length > 4096 || r.path.includes("\0") || r.path.split("/").some(p => p === "." || p === "..") || !Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 1 || (r.byteLength as number) > 64 * 1024 ** 2) fail("source must be an exact bounded file");
  return r as ForensicJsonObject;
}
export function parseCapacityDescriptor(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension", "inputs"], "Capacity capsule");
  if (r.schema !== "forensic-spatial-capacity-capsule/v1") fail("unknown capsule");
  for (const key of ["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"]) source(r[key]);
  if (!Array.isArray(r.inputs) || r.inputs.length > 64) fail("helper closure exceeds bound");
  const files = [...["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"].map(k => source(r[k])), ...r.inputs.map(source)];
  if (new Set(files.map(f => f.path)).size !== files.length) fail("duplicate capsule file");
  return structuredClone(r) as ForensicJsonObject;
}
export function parseCapacityFreeze(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "caseId", "cameraAuthority", "capacityLevels", "trainingAttempts", "training", "renderPolicies", "renderViews", "evaluationTargets", "evaluationPolicy", "consistencyPolicy", "criteria", "science", "buildManifest", "sourcePins"], "Capacity freeze");
  if (r.schema !== "forensic-spatial-capacity-freeze/v1" || r.experimentId !== CAPACITY_EXPERIMENT_ID || r.caseId !== CAPACITY_CASE_ID) fail("freeze is outside the approved experiment");
  const camera = forensicRecord(r.cameraAuthority, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"], "Capacity camera authority");
  if (!same(camera, { authorityType: "GENERATOR_GROUND_TRUTH", admissionId: "543f5fff-0f88-4cee-a19d-52333e1272b3", admissionSha256: "88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde", datasetId: "3f7e6c25-f007-4dec-a0b4-9f8e5139c32b", datasetSha256: "cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d" })) fail("camera admission or corrected dataset changed");
  if (!same(r.capacityLevels, CAPACITY_LEVELS) || !same(r.trainingAttempts, CAPACITY_TRAINING_ATTEMPTS)) fail("capacity arms or independent reset attempts changed");
  const training = forensicRecord(r.training, ["inputs", "parameters"], "Capacity training freeze"), parameters = forensicRecord(training.parameters, ["policy", "trainingSha256", "datasetSha256"], "Capacity training parameters");
  if (!same(parameters.policy, CAPACITY_TRAINING_POLICY) || parameters.datasetSha256 !== camera.datasetSha256) fail("frozen numerical recipe changed");
  forensicSha(parameters.trainingSha256);
  if (!Array.isArray(training.inputs) || training.inputs.length !== 7) fail("training requires exactly seven derived images");
  training.inputs.forEach((entry, ordinal) => {
    const item = forensicRecord(entry, ["evidenceId", "sha256", "byteLength", "role", "ordinal", "storage", "artifactId"], "Capacity training image");
    forensicId(item.evidenceId); forensicId(item.artifactId); forensicSha(item.sha256);
    if (item.role !== "spatial-train-image" || item.storage !== "derived" || item.ordinal !== ordinal || !Number.isSafeInteger(item.byteLength) || (item.byteLength as number) < 1 || (item.byteLength as number) > 4 * 1024 ** 2) fail("training image grant changed");
  });
  if (!Array.isArray(r.renderPolicies) || r.renderPolicies.length !== 2) fail("two frozen render policies required");
  const views = forensicRecord(r.renderViews, ["held-out", "validation"], "Capacity render views"), targets = forensicRecord(r.evaluationTargets, ["held-out", "validation"], "Capacity evaluation targets");
  for (const [mode, count] of [["held-out", 4], ["validation", 1]] as const) {
    if (!Array.isArray(views[mode]) || views[mode].length !== count || !Array.isArray(targets[mode]) || targets[mode].length !== count) fail("validation or held-out membership changed");
    const policy = r.renderPolicies.find(p => p && typeof p === "object" && !Array.isArray(p) && p.mode === mode);
    if (!policy || !same(policy, { version: "spatial-render-policy/v1", mode, frameIds: (views[mode] as ForensicJsonObject[]).map(v => v.frameId), camera: null, background: [0, 0, 0] })) fail("render policy and exact camera membership disagree");
  }
  if (!same(r.evaluationPolicy, { version: "spatial-evaluation-policy/v1", metrics: "rgb-unit-range-v1", regionGrid: 4 }) || !same(r.consistencyPolicy, { version: "scene-consistency-policy/v1", thresholds: "descriptive-v1" })) fail("evaluation policy changed");
  forensicJsonObject(r.criteria); forensicJsonObject(r.science); forensicJsonObject(r.buildManifest); forensicJsonObject(r.sourcePins);
  Object.values(r.sourcePins).forEach(forensicSha);
  return structuredClone(r) as ForensicJsonObject;
}
export function parseCapacityAdmission(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256", "host", "profile", "scientificQualification"], "Capacity execution authority");
  if (r.schema !== "forensic-spatial-capacity-admission/v1" || r.experimentId !== CAPACITY_EXPERIMENT_ID || r.scientificQualification !== false || !same(r.profile, FORENSIC_GPU_PROFILE)) fail("admission scope changed");
  for (const key of ["freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256"]) forensicSha(r[key]);
  const host = forensicRecord(r.host, ["kernel", "driverVersionSha256", "devices", "controllerToolsSha256"], "Capacity host");
  if (typeof host.kernel !== "string" || !host.kernel.length || host.kernel.length > 256) fail("host identity missing");
  forensicSha(host.driverVersionSha256);
  Object.values(forensicRecord(host.controllerToolsSha256, ["busctl", "systemctl", "nvidia-smi"], "Capacity controller tools")).forEach(forensicSha);
  if (!Array.isArray(host.devices) || host.devices.length !== 3) fail("device identity missing");
  host.devices.forEach((v, i) => { const d = forensicRecord(v, ["path", "major", "minor"], "Capacity device"); if (d.path !== ["/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm"][i] || !Number.isSafeInteger(d.major) || !Number.isSafeInteger(d.minor) || (d.major as number) < 0 || (d.minor as number) < 0) fail("device changed"); });
  return structuredClone(r) as ForensicJsonObject;
}
export function parseCapacityRegistry(value: unknown): CapacityRegistry {
  const r = forensicRecord(value, ["descriptor", "freeze", "admission"], "Capacity registry"), descriptor = parseCapacityDescriptor(r.descriptor), freeze = parseCapacityFreeze(r.freeze), admission = parseCapacityAdmission(r.admission);
  if (admission.freezeSha256 !== (descriptor.freeze as ForensicJsonObject).sha256 || admission.freezeSha256 !== forensicHash(freeze) || (descriptor.trainingProjection as ForensicJsonObject).sha256 !== ((freeze.training as ForensicJsonObject).parameters as ForensicJsonObject).trainingSha256) fail("capsule, freeze and admission identities disagree");
  const native = descriptor.diagnosticExtension as ForensicJsonObject, science = freeze.science as ForensicJsonObject, build = freeze.buildManifest as ForensicJsonObject;
  if (native.sha256 !== science.capacityDiagnosticSha256 || native.sha256 !== (build.diagnosticExtension as ForensicJsonObject)?.sha256) fail("diagnostic native identity differs from the frozen science or build");
  return { descriptor, freeze, admission } as CapacityRegistry;
}
type ScopeInput = { caseId: string; analyzerId: string; inputs: readonly unknown[]; parameters: ForensicJsonObject; qualification?: unknown; qualificationAmendment?: unknown; environmentSha256: string; implementationSha256: string };
export function assertCapacityExecutionScope(registry: CapacityRegistry | undefined, input: ScopeInput): void {
  const raw = input.parameters.capacity;
  if (raw === undefined) { if (registry && Object.values(ACTIONS).includes(input.analyzerId as typeof ACTIONS[keyof typeof ACTIONS])) fail("this installed scope requires its Capacity admission"); return; }
  if (!registry || input.parameters.d3 !== undefined || Object.keys(input.parameters).some(k => k.startsWith("d1c")) || input.qualification !== undefined || input.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  const r = parseCapacityRegistry(registry), b = parseCapacityBinding(raw), f = r.freeze, a = r.admission;
  if (input.caseId !== f.caseId || b.experimentId !== f.experimentId || b.freezeSha256 !== a.freezeSha256 || ACTIONS[b.stage] !== input.analyzerId || input.implementationSha256 !== a.implementationSha256 || input.environmentSha256 !== a[["train", "render"].includes(b.stage) ? "environmentSha256" : "cpuEnvironmentSha256"]) fail("execution changed scope, implementation or environment");
  if (b.stage === "train") {
    const t = f.training;
    const { capacity: _capacity, ...parameters } = input.parameters;
    if (!same(parameters, { ...t.parameters, policy: capacityTrainingPolicy(b.gaussianCount) }) || !same(input.inputs, t.inputs)) fail("training inputs or recipe changed");
  } else if (b.stage === "render") {
    const p = input.parameters.policy as ForensicJsonObject, policies = f.renderPolicies as ForensicJsonObject[];
    if (!policies.some(v => same(v, p)) || !same(input.parameters.views, f.renderViews[String(p.mode) as "held-out" | "validation"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("render changed frozen cameras or dataset");
  } else if (!same(input.parameters.policy, f[b.stage === "evaluate" ? "evaluationPolicy" : "consistencyPolicy"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("evaluation changed frozen policy or dataset");
}
function stageKey(parameters: ForensicJsonObject): string {
  const b = parseCapacityBinding(parameters.capacity), p = parameters.policy as ForensicJsonObject;
  const targets = parameters.targets as ForensicJsonObject[] | undefined;
  return [b.experimentId, b.freezeSha256, b.stage, b.gaussianCount, b.repeatIndex, "checkpoint" in b ? b.checkpoint : "", b.stage === "render" ? p.mode : b.stage === "evaluate" ? targets?.map(t => t.frameId).join(",") : ""].join("/");
}
export function assertCapacityAdmissionAvailable(caseId: string, parameters: ForensicJsonObject, experimentId?: string, experiments: readonly ExperimentSpec[] = listCaseExperiments(caseId)): void {
  const key = stageKey(parameters);
  if (experiments.some(e => e.id !== experimentId && e.parameters.capacity !== undefined && stageKey(e.parameters) === key)) fail("this frozen stage already has an admitted attempt; no automatic retry");
}
/** ONE execution → ONE authoritative admission → ONE matching consumer. */
export function validateCapacityExecutionAuthority(execution: ForensicJsonObject, spec: ExperimentSpec, wireInputs: readonly unknown[]): CapacityRegistry | null {
  const present = Object.keys(execution).some(k => k.startsWith("capacity"));
  if (spec.parameters.capacity === undefined) { if (present) fail("Capacity authority on a non-Capacity experiment"); return null; }
  if (!present || Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k === "sceneExecutionAdmission") || spec.qualification !== undefined || spec.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  if (Object.keys(execution).filter(k => k.startsWith("capacity")).sort().join() !== ["capacityAdmission", "capacityBinding", "capacityDescriptor", "capacityFreeze"].join()) fail("authority envelope fields differ");
  const r = parseCapacityRegistry({ descriptor: execution.capacityDescriptor, freeze: execution.capacityFreeze, admission: execution.capacityAdmission });
  if (!same(execution.capacityBinding, spec.parameters.capacity) || spec.resources.gpu && !same(r.admission.host, execution.gpuHost)) fail("execution binding or host differs");
  assertCapacityExecutionScope(r, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs, parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
  return r;
}
