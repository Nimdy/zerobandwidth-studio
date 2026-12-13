import "server-only";
/** Server side of the governed learned-geometry job (#18, DA3-BASE): the input closure resolved only from sealed
 * photo-normalization receipts, the service's own execution admission, the read-only progress tail and the four
 * outputs adopted from one attempt. Everything is read from sealed bytes; nothing is inferred. Confidence is model
 * output, not physical accuracy; scale is relative. */
import { canonicalForensicJson } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes, readVerifiedArtifactHead, verifyArtifact } from "./storage";
import { normalizedPhotoFrame } from "./geometry-inputs";
import {
  LEARNED_GEOMETRY_ADMISSION_SCHEMA, LEARNED_GEOMETRY_ANALYZER, LEARNED_GEOMETRY_ARRAYS_LIMIT, LEARNED_GEOMETRY_CAPS, LEARNED_GEOMETRY_LABELS,
  LEARNED_GEOMETRY_MAX_INPUTS, LEARNED_GEOMETRY_MIN_INPUTS, LEARNED_GEOMETRY_OUTPUT_ROLES, LEARNED_GEOMETRY_OUTPUTS, LEARNED_GEOMETRY_REPORT_LIMIT,
  LEARNED_GEOMETRY_REPORT_SCHEMA, LEARNED_GEOMETRY_ROLE, RECIPE_DA3_BASE, learnedGeometryConfig,
} from "./learned-geometry-parameters";

type Input = ExperimentSpec["inputs"][number];
const fail = (message: string, code = "learned-geometry-integrity"): never => { throw new ForensicError(message, 409, code); };
const refuse = (message: string, code = "learned-geometry-inputs"): never => { throw new ForensicError(message, 409, code); };
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
const SPATIAL_WORKLOAD_PURPOSE = "spatial-workload/v1";
/** learned_geometry_job.SOURCE_NAMES: the exact source closure the service admission binds. */
export const LEARNED_GEOMETRY_SOURCE_NAMES = Object.freeze(["protocol.py", "learned_geometry_policy.py", "learned_geometry_job.py", "learned_geometry_gpu_child.py",
  "learned-geometry-configs.json", "providers/da3_base/import_guard.py", "providers/da3_base/allowlist.json", "providers/da3_base/da3_provider.py",
  "providers/da3_base/da3_network.py", "providers/da3_base/da3-base-lock.json"] as const);
const IDENTITY_KEYS = ["sourceCommit", "sourceArchiveSha256", "weightsRevision", "modelSha256", "modelBytes", "configSha256", "configBytes"] as const;

/** PNG width and height from the signature and IHDR (learned_geometry_policy.png_size). */
export function pngHeadSize(head: Buffer): { width: number; height: number } {
  if (head.length < 24 || !head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || head.toString("latin1", 12, 16) !== "IHDR") return refuse("A learned-geometry input is not a PNG photograph.", "invalid-request");
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/** learned-geometry: [photo-normalization receipt, ...] — each one's sealed display PNG, in the order given. */
export async function resolveLearnedGeometryInputs(caseId: string, sourceReceiptIds: readonly string[], parameters: ForensicJsonObject): Promise<{ inputs: Input[]; parameters: ForensicJsonObject }> {
  const config = learnedGeometryConfig(parameters);
  if (sourceReceiptIds.length < LEARNED_GEOMETRY_MIN_INPUTS || sourceReceiptIds.length > LEARNED_GEOMETRY_MAX_INPUTS || new Set(sourceReceiptIds).size !== sourceReceiptIds.length) refuse(`Choose ${LEARNED_GEOMETRY_MIN_INPUTS} to ${LEARNED_GEOMETRY_MAX_INPUTS} normalized photographs, each once.`);
  if (sourceReceiptIds.length < config.views.min || sourceReceiptIds.length > config.views.max) refuse(`The registered configuration takes ${config.views.min} to ${config.views.max} photographs.`);
  const inputs: Input[] = [];
  let size: { width: number; height: number } | null = null;
  for (const receiptId of sourceReceiptIds) {
    forensicId(receiptId);
    const receipt = getForensicReceipt(receiptId);
    if (!receipt || receipt.caseId !== caseId || receipt.completion !== "complete" || receipt.analyzer.id !== "photo-normalization") return refuse("Select completed photo-normalization receipts in this case.");
    const photo = await normalizedPhotoFrame(receipt);
    const dims = pngHeadSize(await readVerifiedArtifactHead(photo.png.artifact, 24));
    if (size && (dims.width !== size.width || dims.height !== size.height)) refuse("The photographs differ in size; one batch needs one size.", "invalid-request");
    if (dims.width < 1 || dims.height < 1 || dims.width > config.source.maxWidth || dims.height > config.source.maxHeight) refuse(`Photograph is ${dims.width}×${dims.height}; the registered configuration takes at most ${config.source.maxWidth}×${config.source.maxHeight}.`, "invalid-request");
    size = dims;
    if (inputs.some(i => i.artifact.sha256 === photo.png.artifact.sha256)) refuse("A photograph appears twice.", "invalid-request");
    inputs.push({ evidenceId: photo.png.evidenceId, artifact: photo.png.artifact, role: LEARNED_GEOMETRY_ROLE, ordinal: inputs.length });
  }
  for (const item of inputs) await verifyArtifact(item.artifact);
  return { inputs, parameters: { recipeId: RECIPE_DA3_BASE, configId: parameters.configId as string, configSha256: parameters.configSha256 as string } };
}

/** The service's own admission for exactly this implementation and both capsules (server.py admit-learned-geometry).
 * Required on every learned-geometry execution that reached the scene workload; never accepted on another analyzer. */
export function validateLearnedGeometryExecutionAdmission(execution: ForensicJsonObject, spec: Pick<ExperimentSpec, "analyzer" | "resources">): void {
  if (spec.analyzer.id !== LEARNED_GEOMETRY_ANALYZER || execution.workloadPurpose !== SPATIAL_WORKLOAD_PURPOSE || execution.probePurpose !== undefined || !spec.resources.gpu) fail("Learned-geometry purpose is not bound to the registered action.");
  if (Object.keys(execution).some(key => key !== "learnedGeometryAdmission" && (/Admission$/.test(key) || /Descriptor$/.test(key) || /^(d1c|d3|capacity|topology|oracle|gsplat)/.test(key)))) fail("Learned-geometry execution mixed another execution authority.");
  const identity = forensicRecord(execution.da3Identity, [...IDENTITY_KEYS], "DA3-BASE identity");
  for (const key of ["sourceArchiveSha256", "modelSha256", "configSha256"]) forensicSha(identity[key]);
  if (!/^[0-9a-f]{40}$/.test(String(identity.sourceCommit)) || !/^[0-9a-f]{40}$/.test(String(identity.weightsRevision)) || !Number.isSafeInteger(identity.modelBytes) || !Number.isSafeInteger(identity.configBytes)) fail("DA3-BASE identity is malformed.");
  const q = forensicRecord(execution.learnedGeometryAdmission, ["schema", "action", "recipes", "implementationSha256", "environmentSha256", "candidateEnvironmentSha256", "da3Identity", "profile", "resources", "caps", "host", "sources", "registrySha256", "scientificQualification"], "Learned-geometry admission");
  if (q.schema !== LEARNED_GEOMETRY_ADMISSION_SCHEMA || q.action !== LEARNED_GEOMETRY_ANALYZER || !same(q.recipes, [RECIPE_DA3_BASE]) || q.scientificQualification !== false
    || q.implementationSha256 !== spec.analyzer.implementationSha256 || q.environmentSha256 !== spec.analyzer.environmentSha256
    || !same(q.profile, spec.resources.gpu ? spec.resources.gpuProfile : null) || !same(q.resources, spec.resources) || !same(q.caps, LEARNED_GEOMETRY_CAPS)
    || !same(q.da3Identity, identity)) fail("Learned-geometry admission changed implementation, environment, identity, profile, resources or caps.");
  forensicSha(q.candidateEnvironmentSha256);
  if (!q.host || typeof q.host !== "object" || Array.isArray(q.host)) fail("Learned-geometry admission has no host identity.");
  forensicSha(q.registrySha256);
  const sources = forensicRecord(q.sources, [...LEARNED_GEOMETRY_SOURCE_NAMES], "Learned-geometry source closure");
  for (const name of LEARNED_GEOMETRY_SOURCE_NAMES) {
    const row = forensicRecord(sources[name], ["path", "sha256", "byteLength"], "Learned-geometry source"); forensicSha(row.sha256);
    if (typeof row.path !== "string" || !row.path.startsWith("/") || !row.path.endsWith(`/${name}`) || row.path.split("/").includes("..") || !Number.isSafeInteger(row.byteLength) || (row.byteLength as number) < 1 || (row.byteLength as number) > 1024 ** 2) fail("Learned-geometry source is unbounded or misnamed.");
  }
  if ((sources["learned-geometry-configs.json"] as ForensicJsonObject).sha256 !== q.registrySha256) fail("Learned-geometry admission registry differs from its bound source.");
}

const PROGRESS_KEYS = ["phase", "views", "elapsedSeconds", "torchPeakAllocatedBytes", "torchPeakReservedBytes"] as const;
/** The read-only progress tail of a running attempt (learned_geometry_job.progress): bounded, recorded, never a control input. */
export function parseLearnedGeometryProgress(value: unknown): ForensicJsonObject | null {
  if (value === null) return null;
  let r: Record<string, unknown>;
  try { r = forensicRecord(value, PROGRESS_KEYS, "Learned-geometry progress"); } catch { return fail("Learned-geometry progress has missing or unknown fields.", "service-attempt-integrity"); }
  const out: ForensicJsonObject = {};
  for (const key of PROGRESS_KEYS) {
    const v = r[key];
    if (v === null) { out[key] = null; continue; }
    if (key === "phase") { if (typeof v !== "string" || v.length > 64 || /[\u0000-\u001f\u007f]/.test(v)) fail("Learned-geometry progress phase is unbounded.", "service-attempt-integrity"); out[key] = v as string; continue; }
    if (key === "elapsedSeconds") { if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e12) fail("Learned-geometry progress time is not finite.", "service-attempt-integrity"); out[key] = v as number; continue; }
    if (!Number.isSafeInteger(v) || (v as number) < 0) fail("Learned-geometry progress count is invalid.", "service-attempt-integrity");
    out[key] = v as number;
  }
  if (typeof out.views === "number" && out.views > LEARNED_GEOMETRY_MAX_INPUTS) fail("Learned-geometry progress reports more photographs than the closure allows.", "service-attempt-integrity");
  return out;
}

async function json(artifact: ArtifactRef, maximum: number): Promise<ForensicJsonObject> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(artifact, maximum))); } catch { return fail("A learned-geometry record is not bounded JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("A learned-geometry record is not a JSON object.");
  return value as ForensicJsonObject;
}

/** learned-geometry: the four fixed outputs with their roles and lineage, and the report bound to this exact request:
 * completed in one forward pass with no retry, the import audit allowed, the labels unchanged, and every retained
 * artifact the bytes the report names. Every other retained output is execution evidence (analysis-report) only. */
export async function validateLearnedGeometryOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  learnedGeometryConfig(spec.parameters);
  const rows = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.experimentId === spec.id && outputs.some(o => same(o, d.output)));
  const named = new Map<string, ArtifactRef>();
  for (const name of LEARNED_GEOMETRY_OUTPUTS) {
    const matches = rows.filter(d => d.outputName === name);
    if (matches.length !== 1 || matches[0].output.role !== LEARNED_GEOMETRY_OUTPUT_ROLES[name]) fail(`Learned-geometry output ${name} is missing, repeated or has another role.`);
    if (!same(matches[0].parents, spec.inputs.map(i => i.artifact))) fail(`Learned-geometry output ${name} does not descend from every frozen photograph.`);
    named.set(name, matches[0].output);
  }
  if (rows.some(d => !(LEARNED_GEOMETRY_OUTPUTS as readonly string[]).includes(d.outputName) && d.output.role !== "analysis-report")) fail("A learned-geometry output outside the fixed closure claims a scientific role.");
  if (named.get("learned-geometry-arrays.npz")!.byteLength > LEARNED_GEOMETRY_ARRAYS_LIMIT) fail("The provider arrays exceed their registered bound.");
  const report = await json(named.get("learned-geometry-report.json")!, LEARNED_GEOMETRY_REPORT_LIMIT);
  if (report.schema !== LEARNED_GEOMETRY_REPORT_SCHEMA || !same(report.parameters, spec.parameters) || report.configSha256 !== spec.parameters.configSha256
    || !same(report.frames, spec.inputs.map(i => i.artifact.sha256))) fail("The learned-geometry report is not bound to this request.");
  if (report.termination !== "completed") fail(`Learned geometry did not complete: ${String(report.termination)}.`);
  if ((report.importAudit as ForensicJsonObject | undefined)?.verdict !== "allowed") fail("The DA3 import audit did not allow this run.");
  const runtime = report.runtime as ForensicJsonObject | undefined;
  if (runtime?.forwardPasses !== 1 || runtime?.retries !== 0) fail("The run exceeded one forward pass.");
  if (!same(report.labels, LEARNED_GEOMETRY_LABELS)) fail("Learned-geometry labels differ: confidence must read as model output, not physical accuracy.");
  const recorded = report.outputs as Record<string, ForensicJsonObject> | undefined;
  for (const name of ["reconstruction.json", "artifacts.json", "learned-geometry-arrays.npz"] as const) {
    const artifact = named.get(name)!;
    if (recorded?.[name]?.sha256 !== artifact.sha256 || recorded?.[name]?.byteLength !== artifact.byteLength) fail(`Retained ${name} differs from the report.`);
  }
}
