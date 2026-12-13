import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { FORENSIC_GPU_PROFILE } from "./gpu-profile";
import { listCaseExperiments } from "./store";
import { parseTopologyBinding, topologyTrainingPolicy, TOPOLOGY_TRAINING_POLICY, TOPOLOGY_TRAINING_ATTEMPTS, type TopologyContext } from "./topology-inputs";

export const TOPOLOGY_EXPERIMENT_ID = "e0185d2a-8200-488b-90e1-beb0db32dd56";
export const TOPOLOGY_CASE_ID = "44b2922e-0c56-4b26-b0d5-0c3ad09c5d84";
export const TOPOLOGY_DESIGN = { designId: "f5-topology-fixed4096-one128-event500-20261003", designSha256: "7183180745ad628e548e49c81bf95ee39a604e3868d017a9e346dba6fc49490a", reportSha256: "72585741b63474ff4eb28c074b41fd383ca3dfb6e4db1e3d37d39728d2112a74" } as const;
const ACTIONS = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" } as const;
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function fail(message: string): never { throw new ForensicError(`Topology: ${message}`, 409, "topology-authority"); }
export interface TopologyRegistry { readonly descriptor: ForensicJsonObject & TopologyContext["descriptor"]; readonly freeze: ForensicJsonObject & TopologyContext["freeze"]; readonly admission: ForensicJsonObject }

function source(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["path", "sha256", "byteLength"], "Topology pinned source"); forensicSha(r.sha256);
  if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.length > 4096 || r.path.includes("\0") || r.path.split("/").some(p => p === "." || p === "..") || !Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 1 || (r.byteLength as number) > 64 * 1024 ** 2) fail("source must be an exact bounded file");
  return r as ForensicJsonObject;
}
export function parseTopologyDescriptor(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension", "inputs"], "Topology capsule");
  if (r.schema !== "forensic-spatial-topology-capsule/v1") fail("unknown capsule");
  for (const key of ["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"]) source(r[key]);
  if (!Array.isArray(r.inputs) || r.inputs.length > 64) fail("helper closure exceeds bound");
  const files = [...["oracle", "bootstrap", "freeze", "trainingProjection", "diagnosticExtension"].map(k => source(r[k])), ...r.inputs.map(source)];
  if (new Set(files.map(f => f.path)).size !== files.length) fail("duplicate capsule file");
  return structuredClone(r) as ForensicJsonObject;
}
export function parseTopologyFreeze(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "caseId", "cameraAuthority", "design", "trainingAttempts", "training", "renderPolicies", "renderViews", "evaluationTargets", "evaluationPolicy", "consistencyPolicy", "criteria", "science", "buildManifest", "sourcePins"], "Topology freeze");
  if (r.schema !== "forensic-spatial-topology-freeze/v1" || r.experimentId !== TOPOLOGY_EXPERIMENT_ID || r.caseId !== TOPOLOGY_CASE_ID) fail("freeze is outside the approved experiment");
  const camera = forensicRecord(r.cameraAuthority, ["authorityType", "admissionId", "admissionSha256", "datasetId", "datasetSha256"], "Topology camera authority");
  if (!same(camera, { authorityType: "GENERATOR_GROUND_TRUTH", admissionId: "543f5fff-0f88-4cee-a19d-52333e1272b3", admissionSha256: "88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde", datasetId: "3f7e6c25-f007-4dec-a0b4-9f8e5139c32b", datasetSha256: "cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d" })) fail("camera admission or corrected dataset changed");
  if (!same(r.design, TOPOLOGY_DESIGN) || !same(r.trainingAttempts, TOPOLOGY_TRAINING_ATTEMPTS)) fail("sealed design or three independent attempts changed");
  const training = forensicRecord(r.training, ["inputs", "parameters"], "Topology training freeze"), parameters = forensicRecord(training.parameters, ["policy", "trainingSha256", "datasetSha256"], "Topology training parameters");
  if (!same(parameters.policy, TOPOLOGY_TRAINING_POLICY) || parameters.datasetSha256 !== camera.datasetSha256) fail("frozen numerical recipe changed");
  forensicSha(parameters.trainingSha256);
  if (!Array.isArray(training.inputs) || training.inputs.length !== 7) fail("training requires exactly seven derived images");
  training.inputs.forEach((entry, ordinal) => {
    const item = forensicRecord(entry, ["evidenceId", "sha256", "byteLength", "role", "ordinal", "storage", "artifactId"], "Topology training image");
    forensicId(item.evidenceId); forensicId(item.artifactId); forensicSha(item.sha256);
    if (item.role !== "spatial-train-image" || item.storage !== "derived" || item.ordinal !== ordinal || !Number.isSafeInteger(item.byteLength) || (item.byteLength as number) < 1 || (item.byteLength as number) > 4 * 1024 ** 2) fail("training image grant changed");
  });
  if (!Array.isArray(r.renderPolicies) || r.renderPolicies.length !== 2) fail("two frozen render policies required");
  const views = forensicRecord(r.renderViews, ["held-out", "validation"], "Topology render views"), targets = forensicRecord(r.evaluationTargets, ["held-out", "validation"], "Topology evaluation targets");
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
export function parseTopologyAdmission(value: unknown): ForensicJsonObject {
  const r = forensicRecord(value, ["schema", "experimentId", "freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256", "host", "profile", "scientificQualification"], "Topology execution authority");
  if (r.schema !== "forensic-spatial-topology-admission/v1" || r.experimentId !== TOPOLOGY_EXPERIMENT_ID || r.scientificQualification !== false || !same(r.profile, FORENSIC_GPU_PROFILE)) fail("admission scope changed");
  for (const key of ["freezeSha256", "implementationSha256", "environmentSha256", "cpuEnvironmentSha256"]) forensicSha(r[key]);
  const host = forensicRecord(r.host, ["kernel", "driverVersionSha256", "devices", "controllerToolsSha256"], "Topology host");
  if (typeof host.kernel !== "string" || !host.kernel.length || host.kernel.length > 256) fail("host identity missing");
  forensicSha(host.driverVersionSha256);
  Object.values(forensicRecord(host.controllerToolsSha256, ["busctl", "systemctl", "nvidia-smi"], "Topology controller tools")).forEach(forensicSha);
  if (!Array.isArray(host.devices) || host.devices.length !== 3) fail("device identity missing");
  host.devices.forEach((v, i) => { const d = forensicRecord(v, ["path", "major", "minor"], "Topology device"); if (d.path !== ["/dev/nvidia0", "/dev/nvidiactl", "/dev/nvidia-uvm"][i] || !Number.isSafeInteger(d.major) || !Number.isSafeInteger(d.minor) || (d.major as number) < 0 || (d.minor as number) < 0) fail("device changed"); });
  return structuredClone(r) as ForensicJsonObject;
}
export function parseTopologyRegistry(value: unknown): TopologyRegistry {
  const r = forensicRecord(value, ["descriptor", "freeze", "admission"], "Topology registry"), descriptor = parseTopologyDescriptor(r.descriptor), freeze = parseTopologyFreeze(r.freeze), admission = parseTopologyAdmission(r.admission);
  if (admission.freezeSha256 !== (descriptor.freeze as ForensicJsonObject).sha256 || admission.freezeSha256 !== forensicHash(freeze) || (descriptor.trainingProjection as ForensicJsonObject).sha256 !== ((freeze.training as ForensicJsonObject).parameters as ForensicJsonObject).trainingSha256) fail("capsule, freeze and admission identities disagree");
  const native = descriptor.diagnosticExtension as ForensicJsonObject, science = freeze.science as ForensicJsonObject, build = freeze.buildManifest as ForensicJsonObject;
  if (native.sha256 !== science.topologyDiagnosticSha256 || native.sha256 !== (build.diagnosticExtension as ForensicJsonObject)?.sha256) fail("diagnostic native identity differs from the frozen science or build");
  return { descriptor, freeze, admission } as TopologyRegistry;
}
type ScopeInput = { caseId: string; analyzerId: string; inputs: readonly unknown[]; parameters: ForensicJsonObject; qualification?: unknown; qualificationAmendment?: unknown; environmentSha256: string; implementationSha256: string };
export function assertTopologyExecutionScope(registry: TopologyRegistry | undefined, input: ScopeInput): void {
  const raw = input.parameters.topology;
  if (raw === undefined) { if (registry && Object.values(ACTIONS).includes(input.analyzerId as typeof ACTIONS[keyof typeof ACTIONS])) fail("this installed scope requires its Topology admission"); return; }
  if (!registry || input.parameters.d3 !== undefined || input.parameters.capacity !== undefined || Object.keys(input.parameters).some(k => k.startsWith("d1c")) || input.qualification !== undefined || input.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  const r = parseTopologyRegistry(registry), b = parseTopologyBinding(raw), f = r.freeze, a = r.admission;
  if (input.caseId !== f.caseId || b.experimentId !== f.experimentId || b.freezeSha256 !== a.freezeSha256 || ACTIONS[b.stage] !== input.analyzerId || input.implementationSha256 !== a.implementationSha256 || input.environmentSha256 !== a[["train", "render"].includes(b.stage) ? "environmentSha256" : "cpuEnvironmentSha256"]) fail("execution changed scope, implementation or environment");
  if (b.stage === "train") {
    const t = f.training;
    const { topology: _topology, ...parameters } = input.parameters;
    if (!same(parameters, { ...t.parameters, policy: topologyTrainingPolicy() }) || !same(input.inputs, t.inputs)) fail("training inputs or recipe changed");
  } else if (b.stage === "render") {
    const p = input.parameters.policy as ForensicJsonObject, policies = f.renderPolicies as ForensicJsonObject[];
    if (!policies.some(v => same(v, p)) || !same(input.parameters.views, f.renderViews[String(p.mode) as "held-out" | "validation"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("render changed frozen cameras or dataset");
  } else if (!same(input.parameters.policy, f[b.stage === "evaluate" ? "evaluationPolicy" : "consistencyPolicy"]) || input.parameters.datasetSha256 !== f.cameraAuthority.datasetSha256) fail("evaluation changed frozen policy or dataset");
}
function stageKey(parameters: ForensicJsonObject): string {
  const b = parseTopologyBinding(parameters.topology), p = parameters.policy as ForensicJsonObject;
  const targets = parameters.targets as ForensicJsonObject[] | undefined;
  return [b.experimentId, b.freezeSha256, b.stage, b.arm, b.repeatIndex, "checkpoint" in b ? b.checkpoint : "", b.stage === "render" ? p.mode : b.stage === "evaluate" ? targets?.map(t => t.frameId).join(",") : ""].join("/");
}
export function assertTopologyAdmissionAvailable(caseId: string, parameters: ForensicJsonObject, experimentId?: string, experiments: readonly ExperimentSpec[] = listCaseExperiments(caseId)): void {
  const key = stageKey(parameters);
  if (experiments.some(e => e.id !== experimentId && e.parameters.topology !== undefined && stageKey(e.parameters) === key)) fail("this frozen stage already has an admitted attempt; no automatic retry");
}
/** ONE execution → ONE authoritative admission → ONE matching consumer. */
export function validateTopologyExecutionAuthority(execution: ForensicJsonObject, spec: ExperimentSpec, wireInputs: readonly unknown[]): TopologyRegistry | null {
  const present = Object.keys(execution).some(k => k.startsWith("topology"));
  if (spec.parameters.topology === undefined) { if (present) fail("Topology authority on a non-Topology experiment"); return null; }
  if (!present || Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k.startsWith("capacity") || k === "sceneExecutionAdmission") || spec.qualification !== undefined || spec.qualificationAmendment !== undefined) fail("missing or mixed execution authority");
  if (Object.keys(execution).filter(k => k.startsWith("topology")).sort().join() !== ["topologyAdmission", "topologyBinding", "topologyDescriptor", "topologyFreeze"].join()) fail("authority envelope fields differ");
  const r = parseTopologyRegistry({ descriptor: execution.topologyDescriptor, freeze: execution.topologyFreeze, admission: execution.topologyAdmission });
  if (!same(execution.topologyBinding, spec.parameters.topology) || spec.resources.gpu && !same(r.admission.host, execution.gpuHost)) fail("execution binding or host differs");
  assertTopologyExecutionScope(r, { caseId: spec.caseId, analyzerId: spec.analyzer.id, inputs: wireInputs, parameters: spec.parameters, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, environmentSha256: spec.analyzer.environmentSha256, implementationSha256: spec.analyzer.implementationSha256 });
  return r;
}
