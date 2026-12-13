import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { FORENSIC_GPU_PROFILE } from "./gpu-profile";
import { listCaseExperiments } from "./store";
import { parseD3Binding, type D3Context } from "./d3-inputs";

export const D3_EXPERIMENT_ID = "a6520bec-2d88-4067-aa09-968771ac30a9";
export const D3_CASE_ID = "44b2922e-0c56-4b26-b0d5-0c3ad09c5d84";
const ACTIONS = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" } as const;
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function fail(message: string): never { throw new ForensicError(`D3: ${message}`, 409, "d3-authority"); }
export interface D3Registry { readonly descriptor: ForensicJsonObject & D3Context["descriptor"]; readonly freeze: ForensicJsonObject & D3Context["freeze"]; readonly admission: ForensicJsonObject }

function source(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["path", "sha256", "byteLength"], "D3 pinned source"); forensicSha(r.sha256);
  if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.length > 4096 || r.path.includes("\0") || r.path.split("/").some(p => p === "." || p === "..") || !Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 1 || (r.byteLength as number) > 64 * 1024 ** 2) fail("source must be an exact bounded file");
  return r as ForensicJsonObject;
}
export function parseD3Descriptor(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension", "inputs"], "D3 capsule");
  if (r.schema !== "forensic-spatial-d3-capsule/v1") fail("unknown capsule");
  for (const key of ["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"]) source(r[key]);
  if (!Array.isArray(r.inputs) || r.inputs.length > 64) fail("helper closure exceeds bound");
  const files = [...["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"].map(k => source(r[k])), ...r.inputs.map(source)];
  if (new Set(files.map(f => f.path)).size !== files.length) fail("duplicate capsule file");
  return structuredClone(r) as ForensicJsonObject;
}
export function parseD3Freeze(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "caseId", "cameraAuthority", "training", "renderPolicies", "renderViews", "evaluationTargets", "evaluationPolicy", "consistencyPolicy", "criteria", "science", "buildManifest", "sourcePins"], "D3 freeze");
  if (r.schema !== "forensic-spatial-d3-freeze/v1" || r.experimentId !== D3_EXPERIMENT_ID || r.caseId !== D3_CASE_ID) fail("freeze is outside the approved experiment");
  const camera = forensicRecord(r.cameraAuthority, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"], "D3 camera authority");
  if (!same(camera, { authorityType: "GENERATOR_GROUND_TRUTH", admissionId: "543f5fff-0f88-4cee-a19d-52333e1272b3", admissionSha256: "88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde", datasetId: "3f7e6c25-f007-4dec-a0b4-9f8e5139c32b", datasetSha256: "cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d" })) fail("camera admission or corrected dataset changed");
  const training = forensicRecord(r.training, ["inputs", "parameters"], "D3 training freeze"), parameters = forensicRecord(training.parameters, ["policy", "trainingSha256", "datasetSha256"], "D3 training parameters");
  if (!same(parameters.policy, { version: "gaussian-train-policy/v1", seed: 7, iterations: 2000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: 0.005, shDegree: 0, densification: "disabled-v1" }) || parameters.datasetSha256 !== camera.datasetSha256) fail("frozen numerical recipe changed");
  forensicSha(parameters.trainingSha256);
  if (!Array.isArray(training.inputs) || training.inputs.length !== 7) fail("training requires exactly seven derived images");
  training.inputs.forEach((entry, ordinal) => {
    const item = forensicRecord(entry, ["evidenceId", "sha256", "byteLength", "role", "ordinal", "storage", "artifactId"], "D3 training image");
    forensicId(item.evidenceId); forensicId(item.artifactId); forensicSha(item.sha256);
    if (item.role !== "spatial-train-image" || item.storage !== "derived" || item.ordinal !== ordinal || !Number.isSafeInteger(item.byteLength) || (item.byteLength as number) < 1 || (item.byteLength as number) > 4 * 1024 ** 2) fail("training image grant changed");
  });
  if (!Array.isArray(r.renderPolicies) || r.renderPolicies.length !== 2) fail("two frozen render policies required");
  const views = forensicRecord(r.renderViews, ["held-out", "validation"], "D3 render views"), targets = forensicRecord(r.evaluationTargets, ["held-out", "validation"], "D3 evaluation targets");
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
export function parseD3Admission(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256", "host", "profile", "scientificQualification"], "D3 execution authority");
  if (r.schema !== "forensic-spatial-d3-admission/v1" || r.experimentId !== D3_EXPERIMENT_ID || r.scientificQualification !== false || !same(r.profile, FORENSIC_GPU_PROFILE)) fail("admission scope changed");
  for (const key of ["freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256"]) forensicSha(r[key]);
  const host = forensicRecord(r.host, ["kernel", "driverVersionSha256", "devices", "controllerToolsSha256"], "D3 host");
  if (typeof host.kernel !== "string" || !host.kernel.length || host.kernel.length > 256) fail("host identity missing");
  forensicSha(host.driverVersionSha256);
  Object.values(forensicRecord(host.controllerToolsSha256, ["busctl", "systemctl", "nvidia-smi"], "D3 controller tools")).forEach(forensicSha);
  if (!Array.isArray(host.devices) || host.devices.length !== 3) fail("device identity missing");
  host.devices.forEach((v, i) => { const d = forensicRecord(v, ["path", "major", "minor"], "D3 device"); if (d.path !== ["/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm"][i] || !Number.isSafeInteger(d.major) || !Number.isSafeInteger(d.minor) || (d.major as number) < 0 || (d.minor as number) < 0) fail("device changed"); });
  return structuredClone(r) as ForensicJsonObject;
}
export function parseD3Registry(value: unknown): D3Registry {
  const r = forensicRecord(value, ["descriptor", "freeze", "admission"], "D3 registry"), descriptor = parseD3Descriptor(r.descriptor), freeze = parseD3Freeze(r.freeze), admission = parseD3Admission(r.admission);
  if (admission.freezeSha256 !== (descriptor.freeze as ForensicJsonObject).sha256 || admission.freezeSha256 !== forensicHash(freeze) || (descriptor.trainingProjection as ForensicJsonObject).sha256 !== ((freeze.training as ForensicJsonObject).parameters as ForensicJsonObject).trainingSha256) fail("capsule, freeze and admission identities disagree");
  return { descriptor, freeze, admission } as D3Registry;
}
type ScopeInput = { caseId: string; analyzerId: string; inputs: readonly unknown[]; parameters: ForensicJsonObject; qualification?: unknown; qualificationAmendment?: unknown; environmentSha256: string; implementationSha256: string };
export function assertD3ExecutionScope(registry: D3Registry | undefined, input: ScopeInput): void {
  const raw = input.parameters.d3;
  if (raw === undefined) { if (registry && Object.values(ACTIONS).includes(input.analyzerId as typeof ACTIONS[keyof typeof ACTIONS])) fail("this installed scope requires its D3 admission"); return; }
  if (!registry || input.qualification !== undefined || input.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  const r = parseD3Registry(registry), b = parseD3Binding(raw), f = r.freeze, a = r.admission;
  if (input.caseId !== f.caseId || b.experimentId !== f.experimentId || b.freezeSha256 !== a.freezeSha256 || ACTIONS[b.stage] !== input.analyzerId || input.implementationSha256 !== a.implementationSha256 || input.environmentSha256 !== a[["train", "render"].includes(b.stage) ? "environmentSha256" : "cpuEnvironmentSha256"]) fail("execution changed scope, implementation or environment");
  if (b.stage === "train") {
    const t = f.training;
    const { d3: _d3, ...parameters } = input.parameters;
    if (!same(parameters, t.parameters) || !same(input.inputs, t.inputs)) fail("training inputs or recipe changed");
  } else if (b.stage === "render") {
    const p = input.parameters.policy as ForensicJsonObject, policies = f.renderPolicies as ForensicJsonObject[];
    if (!policies.some(v => same(v, p)) || !same(input.parameters.views, f.renderViews[String(p.mode) as "held-out" | "validation"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("render changed frozen cameras or dataset");
  } else if (!same(input.parameters.policy, f[b.stage === "evaluate" ? "evaluationPolicy" : "consistencyPolicy"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("evaluation changed frozen policy or dataset");
}
function stageKey(parameters: ForensicJsonObject): string {
  const b = parseD3Binding(parameters.d3), p = parameters.policy as ForensicJsonObject;
  const targets = parameters.targets as ForensicJsonObject[] | undefined;
  return [b.experimentId, b.freezeSha256, b.stage, b.repeatIndex, "checkpoint" in b ? b.checkpoint : "", b.stage === "render" ? p.mode : b.stage === "evaluate" ? targets?.map(t => t.frameId).join(",") : ""].join("/");
}
export function assertD3AdmissionAvailable(caseId: string, parameters: ForensicJsonObject, experimentId?: string, experiments: readonly ExperimentSpec[] = listCaseExperiments(caseId)): void {
  const key = stageKey(parameters);
  if (experiments.some(e => e.id !== experimentId && e.parameters.d3 !== undefined && stageKey(e.parameters) === key)) fail("this frozen stage already has an admitted attempt; no automatic retry");
}
/** ONE execution → ONE authoritative admission → ONE matching consumer. */
export function validateD3ExecutionAuthority(execution: ForensicJsonObject, spec: ExperimentSpec, wireInputs: readonly unknown[]): D3Registry | null {
  const present = Object.keys(execution).some(k => k.startsWith("d3"));
  if (spec.parameters.d3 === undefined) { if (present) fail("D3 authority on a non-D3 experiment"); return null; }
  if (!present || Object.keys(execution).some(k => k.startsWith("d1c") || k === "sceneExecutionAdmission") || spec.qualification !== undefined || spec.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  if (Object.keys(execution).filter(k => k.startsWith("d3")).sort().join() !== ["d3Admission", "d3Binding", "d3Descriptor", "d3Freeze"].join()) fail("authority envelope fields differ");
  const r = parseD3Registry({ descriptor: execution.d3Descriptor, freeze: execution.d3Freeze, admission: execution.d3Admission });
  if (!same(execution.d3Binding, spec.parameters.d3) || spec.resources.gpu && !same(r.admission.host, execution.gpuHost)) fail("execution binding or host differs");
  assertD3ExecutionScope(r, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs, parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
  return r;
}
