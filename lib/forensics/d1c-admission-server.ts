import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, type ForensicJsonObject } from "./contracts";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { parseSpatialParameters } from "./spatial-parameters";
import { getForensicReceipt, readExperimentSpec, listCaseReceipts, listCaseExperiments } from "./store";
import { verifyArtifact, readArtifactBytes } from "./storage";
import { callForensicService } from "./service-client";

export const D1C_GATE_PURPOSE = "spatial-d1c-gate/v1";
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function closed(value: unknown, keys: readonly string[], label: string): ForensicJsonObject {
  const row = forensicRecord(value, keys, label); forensicJsonObject(row); return row;
}
function refuse(message: string): never { throw new ForensicError(message, 409, "d1c-scope"); }
function source(value: unknown, maximum: number): ForensicJsonObject {
  const row = closed(value, ["path", "sha256", "byteLength"], "D1c pinned file"); forensicSha(row.sha256);
  if (typeof row.path !== "string" || !row.path.startsWith("/") || row.path.includes("\0") || row.path.length > 4096 || row.path.split("/").some(v => v === "." || v === "..") || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > maximum) refuse("D1c file identity exceeds its closed bounds.");
  return row;
}
export function parseD1cDescriptor(value: unknown): ForensicJsonObject {
  const d = closed(value, ["schema", "phase", "oracle", "bootstrap", "criteria", "buildManifest", "diagnosticExtension", "catalog", "scope", "inputs", "trainingCapsules"], "D1c capsule descriptor");
  if (d.schema !== "forensic-spatial-d1c-capsule/v1" || !["gate", "atomic", "deterministic"].includes(String(d.phase)) || !Array.isArray(d.inputs) || d.inputs.length < 1 || d.inputs.length > 32 || !Array.isArray(d.trainingCapsules) || d.trainingCapsules.length !== (d.phase === "gate" ? 2 : 0)) refuse("D1c descriptor changed its bounded phase or dependencies.");
  const files = ["oracle", "bootstrap", "criteria", "buildManifest", "catalog", "scope"].map(k => source(d[k], 1024 ** 2));
  const native = source(d.diagnosticExtension, 32 * 1024 ** 2), inputs = d.inputs.map(v => source(v, 32 * 1024 ** 2));
  files.push(native, ...inputs, ...d.trainingCapsules.map(v => source(v, 8 * 1024 ** 2)));
  const hashes = inputs.map(v => v.sha256);
  if (new Set(files.map(v => v.path)).size !== files.length || !same(hashes, [...new Set(hashes)].sort()) || inputs.reduce((n, v) => n + (v.byteLength as number), 0) > 128 * 1024 ** 2 || !(native.path as string).endsWith(".so") || !((d.oracle as ForensicJsonObject).path as string).endsWith("/spatial_d1c.py") || !((d.bootstrap as ForensicJsonObject).path as string).endsWith("/spatial_gsplat_probe.py")) refuse("D1c dependencies are duplicated, unordered or expanded.");
  return d;
}
export function parseD1cScope(value: unknown): ForensicJsonObject {
  const s = closed(value, ["schema", "gateCaseId", "trainingCaseId", "campaigns", "training", "renderPolicies", "initialSha256", "maximumTrainingAttemptsPerMode", "maximumRenderAttemptsPerMode"], "D1c experiment scope");
  forensicId(s.gateCaseId); forensicId(s.trainingCaseId); forensicSha(s.initialSha256);
  const campaigns = closed(s.campaigns, ["atomic", "deterministic"], "D1c campaign identities"); forensicId(campaigns.atomic); forensicId(campaigns.deterministic);
  const training = closed(s.training, ["inputs", "parameters"], "D1c frozen training");
  const parameters = closed(training.parameters, ["policy", "trainingSha256", "datasetSha256"], "D1c scientific parameters"); forensicSha(parameters.trainingSha256); forensicSha(parameters.datasetSha256);
  const policy = parseSpatialParameters("gaussian-train", parameters.policy);
  if (!same(policy, { version: "gaussian-train-policy/v1", seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: 0.005, shDegree: 0, densification: "disabled-v1" }) || s.schema !== "forensic-spatial-d1c-scope/v1" || s.gateCaseId === s.trainingCaseId || campaigns.atomic === campaigns.deterministic || s.maximumTrainingAttemptsPerMode !== 3 || s.maximumRenderAttemptsPerMode !== 3 || !Array.isArray(training.inputs) || training.inputs.length !== 8 || !Array.isArray(s.renderPolicies) || s.renderPolicies.length !== 1) refuse("D1c scope differs from the frozen six-run v1 experiment.");
  const seen = new Set<string>();
  for (const [i, value] of training.inputs.entries()) {
    const row = closed(value, ["evidenceId", "sha256", "byteLength", "role", "ordinal", "storage", "artifactId"], "D1c training input");
    forensicId(row.evidenceId); forensicId(row.artifactId); forensicSha(row.sha256);
    if (row.ordinal !== i || !["originals", "derived"].includes(String(row.storage)) || row.role !== (i === 0 ? "spatial-training" : "spatial-train-image") || seen.has(row.sha256 as string) || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > 32 * 1024 ** 2 || i === 0 && row.sha256 !== parameters.trainingSha256) refuse("D1c training inputs changed membership, order or authority.");
    seen.add(row.sha256 as string);
  }
  const render = parseSpatialParameters("spatial-render", s.renderPolicies[0]);
  if (render.mode !== "held-out" || !Array.isArray(render.frameIds) || render.frameIds.length !== 4 || !same(render.background, [0, 0, 0])) refuse("D1c render scope changes the original four held-out views.");
  return s;
}
export function parseD1cCatalog(value: unknown): ForensicJsonObject {
  const c = closed(value, ["schema", "cases"], "D1c prospective gate catalog");
  if (c.schema !== "forensic-spatial-d1c-gate-catalog/v1" || !Array.isArray(c.cases) || c.cases.length !== 23) refuse("D1c requires exactly the 23 frozen generalization cases.");
  const hashes = new Set<string>(), selectors = new Set<string>();
  for (const value of c.cases) {
    const row = closed(value, ["sourceSha256", "request"], "D1c selected case"); forensicSha(row.sourceSha256);
    const request = closed(row.request, ["action", "gpuBudgetBytes", "parameters"], "D1c gate request"); forensicJsonObject(request.parameters);
    if (hashes.has(row.sourceSha256 as string) || request.action !== "spatial-d1c-gate" || request.gpuBudgetBytes !== 8589934592) refuse("D1c gate catalog contains duplicate or expanded requests.");
    const parameters = request.parameters as ForensicJsonObject;
    if (parameters.version !== "forensic-spatial-d1c-gate/v1" || typeof parameters.selector !== "string") refuse("D1c gate request has no exact scientific selector.");
    selectors.add(parameters.selector); hashes.add(row.sourceSha256 as string);
  }
  const expected = ["initial", "500", "1000"].flatMap(state => Array.from({ length: 7 }, (_, i) => `${state}-view-${i}`)).concat(["zero-visible", "cluster-multi-batch"]);
  if (!same([...selectors].sort(), expected.sort())) refuse("D1c gate catalog omitted or repeated a generalization case.");
  return c;
}
export function parseD1cAdmission(value: unknown): ForensicJsonObject {
  const a = closed(value, ["schema", "gateAttemptId", "receiptSha256", "resultManifestSha256", "scope", "scopeSha256", "catalogSha256", "criteriaSha256", "buildManifestSha256", "implementationSha256", "host", "trainingEnvironments", "gates"], "D1c execution admission");
  if (a.schema !== "forensic-spatial-d1c-admission/v1") refuse("Unknown D1c execution admission.");
  forensicId(a.gateAttemptId); for (const key of ["receiptSha256", "resultManifestSha256", "scopeSha256", "catalogSha256", "criteriaSha256", "buildManifestSha256", "implementationSha256"]) forensicSha(a[key]);
  parseD1cScope(a.scope); forensicJsonObject(a.host);
  const environments = closed(a.trainingEnvironments, ["atomic", "deterministic"], "D1c training environments");
  for (const phase of ["atomic", "deterministic"]) {
    const env = closed(environments[phase], ["environmentSha256", "descriptor"], "D1c mode environment"); forensicSha(env.environmentSha256);
    const d = parseD1cDescriptor(env.descriptor);
    if (d.phase !== phase || ["scope", "catalog", "criteria", "buildManifest"].some(k => (d[k] as ForensicJsonObject).sha256 !== a[k + "Sha256"])) refuse("D1c mode environment changes the admitted gate dependencies.");
  }
  if (!Array.isArray(a.gates) || a.gates.length !== 23) refuse("D1c admission lacks the complete generalization gate.");
  const sources = new Set<string>(), attempts = new Set<string>();
  for (const value of a.gates) {
    const row = closed(value, ["sourceSha256", "attemptId", "resultManifestSha256", "gateReportSha256", "requestCanonicalSha256"], "D1c gate basis"); forensicId(row.attemptId);
    for (const key of ["sourceSha256", "resultManifestSha256", "gateReportSha256", "requestCanonicalSha256"]) forensicSha(row[key]);
    if (sources.has(row.sourceSha256 as string) || attempts.has(row.attemptId as string)) refuse("D1c admission repeats a gate source or execution.");
    sources.add(row.sourceSha256 as string); attempts.add(row.attemptId as string);
  }
  if (!attempts.has(a.gateAttemptId as string)) refuse("D1c activation receipt is outside its gate basis.");
  return a;
}
export interface D1cRegistry { readonly descriptor: ForensicJsonObject; readonly scope: ForensicJsonObject; readonly catalog: ForensicJsonObject; readonly admission: ForensicJsonObject | null }
export function parseD1cRegistry(value: unknown): D1cRegistry {
  const r = closed(value, ["descriptor", "scope", "catalog", "admission"], "D1c registry extension");
  const descriptor = parseD1cDescriptor(r.descriptor), scope = parseD1cScope(r.scope), catalog = parseD1cCatalog(r.catalog), admission = r.admission === null ? null : parseD1cAdmission(r.admission);
  if (admission && (!same(admission.scope, scope) || ["scope", "catalog", "criteria", "buildManifest"].some(k => (descriptor[k] as ForensicJsonObject).sha256 !== admission[k + "Sha256"]) || !same((admission.gates as ForensicJsonObject[]).map(v => v.sourceSha256).sort(), (catalog.cases as ForensicJsonObject[]).map(v => v.sourceSha256).sort()))) refuse("D1c registry and execution admission disagree.");
  if (!(descriptor.inputs as ForensicJsonObject[]).some(v => v.sha256 === scope.initialSha256)) refuse("D1c original initialization is outside capsule inputs.");
  if (admission) for (const mode of ["atomic", "deterministic"]) {
    const env = (admission.trainingEnvironments as ForensicJsonObject)[mode] as ForensicJsonObject, d = env.descriptor as ForensicJsonObject;
    if (["oracle", "bootstrap", "criteria", "buildManifest", "diagnosticExtension", "catalog", "scope"].some(k => !same(d[k], descriptor[k])) || !same((d.inputs as ForensicJsonObject[]).map(v => v.sha256), [scope.initialSha256])) refuse("D1c training environment changes the frozen implementation or initialization closure.");
  }
  return { descriptor, scope, catalog, admission };
}
export function assertD1cExecutionScope(d1c: Pick<D1cRegistry, "descriptor" | "scope" | "admission"> & Partial<Pick<D1cRegistry, "catalog">> | undefined, input: { caseId: string; analyzerId: string; inputs: unknown; parameters: unknown; qualification?: unknown; experimentId?: string; sourceReceiptIds?: readonly string[]; environmentSha256: string; implementationSha256: string }): void {
  if (!d1c || !["spatial-runtime-probe", "gaussian-train", "spatial-render"].includes(input.analyzerId)) return;
  const { descriptor, scope, catalog, admission } = d1c;
  if (input.analyzerId === "spatial-runtime-probe") {
    const inputs = input.inputs;
    if (!catalog || descriptor.phase !== "gate" || input.caseId !== scope.gateCaseId || !Array.isArray(inputs) || inputs.length !== 1 || !(catalog.cases as ForensicJsonObject[]).some(v => v.sourceSha256 === inputs[0]?.sha256)) refuse("D1c probe is outside its exact prospective case catalog.");
    return;
  }
  const mode = descriptor.phase;
  if (!admission || !["atomic", "deterministic"].includes(String(mode)) || input.caseId !== scope.trainingCaseId) refuse("D1c scene execution has no complete admitted gate.");
  const qualification = input.qualification as ForensicJsonObject | undefined, campaigns = scope.campaigns as ForensicJsonObject;
  const environment = (admission.trainingEnvironments as ForensicJsonObject)[mode as string] as ForensicJsonObject;
  if (!qualification || qualification.campaignId !== campaigns[mode as string] || !same(environment.descriptor, descriptor) || environment.environmentSha256 !== input.environmentSha256 || admission.implementationSha256 !== input.implementationSha256) refuse("D1c campaign, mode or installed implementation changed.");
  forensicJsonObject(input.parameters);
  const parameters = input.parameters;
  if (input.analyzerId === "gaussian-train") {
    const training = scope.training as ForensicJsonObject;
    if (!same(input.inputs, training.inputs) || !same(parameters, training.parameters)) refuse("D1c training changed frozen v1 inputs or parameters.");
  } else if (!(scope.renderPolicies as ForensicJsonObject[]).some(p => same(p, parameters.policy)) || parameters.datasetSha256 !== ((scope.training as ForensicJsonObject).parameters as ForensicJsonObject).datasetSha256) refuse("D1c rendering changed the frozen held-out policy or dataset.");
  if (input.analyzerId === "spatial-render") assertD1cRenderLineage(input);
}
const lineageDefaults = { receipts: listCaseReceipts, experiments: listCaseExperiments };
/** Bind parent artifact identities, not their contents: identical deterministic
 * states from different repetitions remain three distinct receipt lineages. */
export function assertD1cRenderLineage(input: { caseId: string; inputs: unknown; qualification?: unknown; experimentId?: string; sourceReceiptIds?: readonly string[] }, overrides: Partial<typeof lineageDefaults> = {}): void {
  const deps = { ...lineageDefaults, ...overrides }, qualification = input.qualification as ForensicJsonObject;
  if (!qualification || !Number.isInteger(qualification.repeatIndex) || (qualification.repeatIndex as number) < 0 || (qualification.repeatIndex as number) > 2 || qualification.repeatCount !== 3 || !Array.isArray(input.inputs) || input.inputs.length !== 2) refuse("D1c render repetition or parent input closure changed.");
  const inputs = input.inputs as ForensicJsonObject[];
  if (!same(inputs.map(v => v.role), ["spatial-gaussian-state", "spatial-gaussian-tensors"]) || inputs.some((v,i) => v.ordinal !== i || v.storage !== "derived")) refuse("D1c renderer requires the exact state and tensors from one training receipt.");
  const parents = deps.receipts(input.caseId).filter(r => r.analyzer.id === "gaussian-train" && r.completion === "complete" && r.execution.qualification !== undefined && same(r.execution.qualification, qualification) && inputs.every(v => r.outputs.some(o => o.id === v.artifactId && o.sha256 === v.sha256 && o.byteLength === v.byteLength)));
  if (parents.length !== 1 || input.sourceReceiptIds && !same(input.sourceReceiptIds, [parents[0].id])) refuse("D1c render source receipt differs from its exact campaign repetition.");
  const renders = deps.experiments(input.caseId).filter(s => s.id !== input.experimentId && s.analyzer.id === "spatial-render" && s.qualification?.campaignId === qualification.campaignId);
  if (renders.length >= 3 || renders.some(s => s.qualification?.repeatIndex === qualification.repeatIndex || s.inputs.some(v => inputs.some(i => v.artifact.id === i.artifactId))) || renders.length !== qualification.repeatIndex) refuse("D1c render repetition is already admitted or out of ordinal order.");
}

const admissionDefaults = { receipt: getForensicReceipt, spec: readExperimentSpec, verify: verifyArtifact, read: readArtifactBytes, service: callForensicService };
/** Explicit activation consumes all 23 sealed gate observations. It launches no
 * work and cannot rewrite the receipts or original scientific qualification. */
export async function admitD1cExecution(input: { receiptIds: readonly string[] }, overrides: Partial<typeof admissionDefaults> = {}) {
  if (!Array.isArray(input.receiptIds) || input.receiptIds.length !== 23 || new Set(input.receiptIds).size !== 23) refuse("Select the 23 distinct completed D1c gate receipts.");
  input.receiptIds.forEach(forensicId);
  const deps = { ...admissionDefaults, ...overrides };
  const registry = await deps.service({ version: 1, action: "registry" }); forensicJsonObject(registry);
  const active = parseD1cRegistry(registry.d1c);
  if (active.descriptor.phase !== "gate") refuse("D1c activation requires the frozen generalization-gate capsule.");
  const { parseForensicResultManifest, validateD1cGateProof } = await import("./execution-server");
  const catalog = new Map((active.catalog.cases as ForensicJsonObject[]).map(v => [v.sourceSha256 as string, v.request]));
  const bases: ForensicJsonObject[] = [], receipts: { id: string; sha256: string }[] = [];
  let final: { attemptId: string; leaseToken: string; receiptSha256: string; resultManifestSha256: string } | undefined;
  for (const receiptId of input.receiptIds) {
    const receipt = deps.receipt(receiptId), spec = receipt && deps.spec(receipt.experimentId);
    if (!receipt || !spec || receipt.id !== receiptId || receipt.caseId !== active.scope.gateCaseId || receipt.analyzer.id !== "spatial-runtime-probe" || receipt.completion !== "complete" || receipt.execution.gpuProbePurpose !== D1C_GATE_PURPOSE || receipt.specSha256 !== spec.specSha256 || !same(receipt.analyzer, spec.analyzer) || receipt.environmentSha256 !== spec.analyzer.environmentSha256) refuse("A D1c gate receipt is missing, failed or bound to another execution.");
    const launch = closed(receipt.execution.launch, ["attemptId", "leaseToken", "specSha256", "requestedAt"], "D1c gate launch"); forensicId(launch.leaseToken); forensicSha(receipt.execution.resultManifestSha256);
    if (launch.attemptId !== receiptId || launch.specSha256 !== spec.specSha256) refuse("D1c gate launch identity changed.");
    const status = closed(await deps.service({ version: 1, action: "status", attemptId: receiptId, leaseToken: launch.leaseToken }), ["attemptId", "leaseToken", "specSha256", "status", "manifest"], "D1c gate terminal status");
    if (status.attemptId !== receiptId || status.leaseToken !== launch.leaseToken || status.specSha256 !== spec.specSha256 || status.status !== "succeeded") refuse("D1c gate lacks matching successful service evidence.");
    const manifest = parseForensicResultManifest(status.manifest, spec, receiptId);
    if (manifest.completion !== "complete" || forensicHash(manifest) !== receipt.execution.resultManifestSha256 || !same(manifest.execution, receipt.execution.service) || manifest.outputs.length !== receipt.outputs.length) refuse("D1c gate manifest changed after receipt sealing.");
    for (const row of manifest.outputs) {
      const artifact = receipt.outputs.find(v => v.sha256 === row.sha256 && v.byteLength === row.byteLength);
      if (!artifact) refuse("D1c gate output was not adopted by its receipt.");
      await deps.verify(artifact);
    }
    const declared = manifest.outputs.find(v => v.basename === "gpu-probe.json"), artifact = declared && receipt.outputs.find(v => v.sha256 === declared.sha256 && v.byteLength === declared.byteLength);
    if (!artifact) refuse("D1c gate receipt omits its scientific proof.");
    const proof: unknown = JSON.parse((await deps.read(artifact, 1024 ** 2)).toString("utf8")); forensicJsonObject(proof);
    await validateD1cGateProof(proof, manifest.execution, receipt.outputs, manifest);
    const measured = proof.d1c as ForensicJsonObject, selection = measured.selection as ForensicJsonObject;
    if (measured.gatePassed !== true || !same(measured.descriptor, active.descriptor) || !same(measured.scope, active.scope) || !catalog.has(selection.sourceSha256 as string) || !same(catalog.get(selection.sourceSha256 as string), selection.request) || bases.some(v => v.sourceSha256 === selection.sourceSha256)) refuse("D1c gate is failed, repeated or outside the prospective catalog.");
    const scientific = (measured.outputs as ForensicJsonObject[])[0];
    bases.push({ sourceSha256: selection.sourceSha256, attemptId: receiptId, resultManifestSha256: receipt.execution.resultManifestSha256, gateReportSha256: scientific.sha256, requestCanonicalSha256: forensicHash(selection.request) });
    receipts.push({ id: receiptId, sha256: receipt.receiptSha256 });
    final = { attemptId: receiptId, leaseToken: launch.leaseToken as string, receiptSha256: receipt.receiptSha256, resultManifestSha256: receipt.execution.resultManifestSha256 as string };
  }
  const reply = closed(await deps.service({ version: 1, action: "qualify", ...final! }), ["qualified", "d1cExecutionAdmitted", "admission"], "D1c activation acknowledgement");
  const admission = parseD1cAdmission(reply.admission), sorted = (rows: ForensicJsonObject[]) => rows.slice().sort((a, b) => String(a.sourceSha256).localeCompare(String(b.sourceSha256)));
  if (reply.qualified !== false || reply.d1cExecutionAdmitted !== true || admission.gateAttemptId !== final!.attemptId || admission.receiptSha256 !== final!.receiptSha256 || admission.resultManifestSha256 !== final!.resultManifestSha256 || admission.implementationSha256 !== deps.receipt(final!.attemptId)!.analyzer.implementationSha256 || !same(admission.host, (deps.receipt(final!.attemptId)!.execution.service as ForensicJsonObject).gpuHost) || !same(admission.scope, active.scope) || !same(sorted(admission.gates as ForensicJsonObject[]), sorted(bases)) || ["scope", "catalog", "criteria", "buildManifest"].some(k => admission[k + "Sha256"] !== (active.descriptor[k] as ForensicJsonObject).sha256)) refuse("D1c activation acknowledgement changes its exact gate basis.");
  const after = await deps.service({ version: 1, action: "registry" }); forensicJsonObject(after);
  if (!same(parseD1cRegistry(after.d1c).admission, admission) || receipts.some(r => deps.receipt(r.id)?.receiptSha256 !== r.sha256)) refuse("D1c activation changed historical receipts or failed its durable admission check.");
  return reply;
}
