import "server-only";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { ForensicError, type AnalyzerRevision, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { refusalText } from "@/lib/server/refusal-text";
import { listCaseAudit, listCaseExperiments, listCaseAttempts, listCaseReceipts, getEvidence, readExperimentSpec } from "./store";
import { spatialDatasetFor, findSpatialAncestor } from "./spatial-read-server";
import { parseSpatialParameters, isSpatialAnalyzer } from "./spatial-parameters";
import { resolveSpatialReplay, verifySpatialReplayFiles, readPrivateReplayFile, type ReplayAuthority, type ReplayInput } from "./spatial-replay-server";
import {
  FROZEN_SPATIAL_SOURCE_PATHS, parseSpatialCampaign, parseSpatialQualificationBinding, parseSpatialRepeatabilityPolicy,
  spatialQualificationHash, spatialQualificationSame, type SpatialQualificationBinding, type SpatialCampaign,
} from "./spatial-repeatability";

const defaults = {
  audit: listCaseAudit, experiments: listCaseExperiments, attempts: listCaseAttempts, receipts: listCaseReceipts,
  evidence: getEvidence, spec: readExperimentSpec, dataset: spatialDatasetFor, ancestor: findSpatialAncestor,
  sourceBytes: (name: string) => readFile(path.join(process.cwd(), name)),
  replayFileBytes: readPrivateReplayFile, sourceRoot: process.cwd(),
};
type Dependencies = typeof defaults;
export interface SpatialQualificationInput extends ReplayInput {
  readonly caseId: string; readonly analyzerId: string; readonly qualification: unknown;
  readonly parameters: ForensicJsonObject; readonly analyzer: AnalyzerRevision;
  readonly sourceReceiptIds?: readonly string[]; readonly createdAt?: string; readonly experimentId?: string;
  readonly inputs?: ExperimentSpec["inputs"];
}
function fail(message: string): never { throw new ForensicError(`Spatial qualification: ${message}`, 409, "spatial-qualification"); }
function closed(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) fail("freeze note has missing or unknown fields");
  return value as Record<string, unknown>;
}
function before(a: string, b: string): boolean { return Number.isFinite(Date.parse(a)) && Number.isFinite(Date.parse(b)) && Date.parse(a) < Date.parse(b); }

/** A campaign descendant cannot escape its original policy by omitting the
 * optional field. Unrelated legacy CPU receipts retain their old path. */
export function assertSpatialQualificationInheritance(input: Pick<ReplayInput, "caseId" | "analyzerId" | "sourceReceiptIds" | "inputs"> & { readonly qualification?: unknown }, overrides: Partial<Dependencies> = {}): void {
  if (!["spatial-evaluate", "scene-consistency"].includes(input.analyzerId)) return;
  const receipts = ({ ...defaults, ...overrides }).receipts(input.caseId);
  const sources = input.sourceReceiptIds ? input.sourceReceiptIds.map(id => receipts.find(r => r.id === id)) : receipts.filter(r => r.outputs.some(o => input.inputs?.some(i => i.artifact.id === o.id && i.artifact.sha256 === o.sha256)));
  const bound = sources.filter(r => r?.execution.qualification !== undefined);
  if (bound.length && (!input.qualification || bound.some(r => !spatialQualificationSame(r!.execution.qualification, input.qualification)))) fail("campaign CPU descendant must inherit its original qualification binding");
}

/** Synchronous recheck inside the existing admission write fence. Reads the
 * same immutable ledger as preflight; it does not create a reservation owner. */
export function assertSpatialCampaignAdmissionAvailable(input: ReplayInput & { readonly qualification: unknown }, overrides: Partial<Dependencies> = {}): void {
  const deps = { ...defaults, ...overrides };
  const binding = parseSpatialQualificationBinding(input.qualification);
  const specs = deps.experiments(input.caseId).filter(s => s.qualification?.campaignId === binding.campaignId);
  if (specs.some(s => s.qualification!.policySha256 !== binding.policySha256 || s.qualification!.planSha256 !== binding.planSha256 || s.qualification!.freezeEventId !== binding.freezeEventId || s.qualification!.planEventId !== binding.planEventId)) fail("campaign identity changed at admission");
  if (deps.audit(input.caseId).some(e => e.kind === "supersession" && [binding.freezeEventId, binding.planEventId].includes(e.details.supersedes as string))) fail("frozen qualification note was superseded");
  const replay = resolveSpatialReplay(input, binding, deps);
  assertCampaignLedger(input, binding, specs, deps.attempts(input.caseId), replay);
}
function assertCampaignLedger(input: Pick<SpatialQualificationInput, "analyzerId" | "experimentId">, binding: SpatialQualificationBinding, campaignSpecs: readonly ExperimentSpec[], attempts: ReturnType<Dependencies["attempts"]>, replay: ReplayAuthority | null = null): void {
  const trainings = campaignSpecs.filter(s => s.analyzer.id === "gaussian-train");
  if (trainings.length > 3 || new Set(trainings.map(s => s.qualification!.repeatIndex)).size !== trainings.length) fail("campaign exceeds three distinct training repetitions");
  if (trainings.some(s => attempts.filter(a => a.experimentId === s.id).length !== 1)) fail("training experiment must have exactly one attempt");
  if (attempts.some(a => a.id !== replay?.failedAttemptId && campaignSpecs.some(s => s.id === a.experimentId) && ["failed", "refused", "cancelled", "interrupted"].includes(a.status))) fail("campaign has a stopped attempt; no successor is authorized");
  if (input.analyzerId === "gaussian-train") {
    const other = trainings.filter(s => s.id !== input.experimentId);
    if (other.length >= 3 || other.some(s => s.qualification!.repeatIndex === binding.repeatIndex)) fail("training repetition is already admitted");
    if (other.some(s => !attempts.some(a => a.experimentId === s.id && a.status === "succeeded"))) fail("previous training is not complete");
    if (binding.repeatIndex !== other.length) fail("training repeats must be admitted once in ordinal order");
  }
}

/** Reads existing immutable authorities. The caller owns admission/lease fences. */
export async function resolveSpatialQualification(input: SpatialQualificationInput, overrides: Partial<Dependencies> = {}): Promise<SpatialQualificationBinding> {
  try { return await resolve(input, { ...defaults, ...overrides }); }
  catch (error) {
    if (error instanceof ForensicError) throw error;
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return fail(refusalText(error, "its recorded sources could not be read", "Resolving a spatial qualification failed"));
  }
}
async function resolve(input: SpatialQualificationInput, deps: Dependencies): Promise<SpatialQualificationBinding> {
  const binding = parseSpatialQualificationBinding(input.qualification);
  if (!isSpatialAnalyzer(input.analyzerId) || input.analyzer.id !== input.analyzerId) fail("binding is limited to the closed spatial stages");
  const events = deps.audit(input.caseId);
  function note(eventId: string) {
    const matches = events.filter(e => e.id === eventId);
    if (matches.length !== 1 || matches[0].caseId !== input.caseId || matches[0].kind !== "human-note" || matches[0].actor !== "local-analyst" || matches[0].subjectId !== input.caseId || matches[0].details.supersedes !== null || typeof matches[0].details.note !== "string") fail("exact prospective human-note authority is missing");
    if (events.some(e => e.kind === "supersession" && e.details.supersedes === eventId)) fail("frozen qualification note was superseded");
    return { event: matches[0], value: JSON.parse(matches[0].details.note as string) as unknown };
  }
  const pn = note(binding.freezeEventId), cn = note(binding.planEventId);
  const policyNote = closed(pn.value, ["schema", "policy", "policySha256"]);
  if (policyNote.schema !== "forensic-spatial-policy-freeze/v1") fail("wrong policy note schema");
  const policy = parseSpatialRepeatabilityPolicy(policyNote.policy);
  if (policyNote.policySha256 !== binding.policySha256 || spatialQualificationHash(policy) !== binding.policySha256) fail("policy note hash differs");
  const campaignNote = closed(cn.value, ["schema", "campaign", "planSha256"]);
  if (campaignNote.schema !== "forensic-spatial-campaign-freeze/v1") fail("wrong campaign note schema");
  const campaign = parseSpatialCampaign(campaignNote.campaign);
  if (campaignNote.planSha256 !== binding.planSha256 || spatialQualificationHash(campaign) !== binding.planSha256 || campaign.id !== binding.campaignId || campaign.caseId !== input.caseId || campaign.policySha256 !== binding.policySha256) fail("campaign note hash or identity differs");
  const at = input.createdAt ?? new Date().toISOString();
  if (!before(pn.event.at, at) || !before(cn.event.at, at) || Date.parse(pn.event.at) > Date.parse(cn.event.at)) fail("policy and campaign must precede admission");
  const all = deps.experiments(input.caseId), attempts = deps.attempts(input.caseId);
  const campaignSpecs = all.filter(s => s.qualification?.campaignId === binding.campaignId);
  for (const s of campaignSpecs) {
    if (s.qualification!.policySha256 !== binding.policySha256 || s.qualification!.planSha256 !== binding.planSha256 || s.qualification!.freezeEventId !== binding.freezeEventId || s.qualification!.planEventId !== binding.planEventId || !before(pn.event.at, s.createdAt) || !before(cn.event.at, s.createdAt)) fail("campaign identity changed after admission");
  }
  const replay = resolveSpatialReplay(input, binding, deps);
  assertCampaignLedger(input, binding, campaignSpecs, attempts, replay);
  if (replay) await verifySpatialReplayFiles(replay, deps);
  const revision = replay?.revision ?? campaign.analyzers.find(a => a.id === input.analyzerId);
  if (!spatialQualificationSame(revision, input.analyzer)) fail("analyzer implementation/environment differs from frozen campaign");
  for (const name of FROZEN_SPATIAL_SOURCE_PATHS) {
    const bytes = await deps.sourceBytes(name);
    if (createHash("sha256").update(bytes).digest("hex") !== campaign.scientificSources[name]) fail(`frozen scientific/resource source changed: ${name}`);
  }
  const datasetReceipt = deps.receipts(input.caseId).find(r => r.id === campaign.dataset.receiptId);
  if (!datasetReceipt || datasetReceipt.analyzer.id !== "spatial-dataset" || datasetReceipt.completion !== "complete" || datasetReceipt.receiptSha256 !== campaign.dataset.receiptSha256) fail("sealed dataset receipt differs");
  const context = await deps.dataset(datasetReceipt);
  const d = campaign.dataset;
  if (context.receipt.id !== d.receiptId || context.datasetArtifact.sha256 !== d.datasetSha256 || context.trainingArtifact.sha256 !== d.trainingSha256 || context.dataset.sourceGeometrySha256 !== d.geometrySha256 || spatialQualificationHash(context.dataset.policy) !== d.splitSha256 || spatialQualificationHash(context.dataset.frames.map(f => ({ frameId: f.frameId, camera: f.camera }))) !== d.cameraSha256 || spatialQualificationHash(context.dataset.frames.map(f => ({ frameId: f.frameId, sourceIdentity: f.sourceIdentity }))) !== d.frameIdentitiesSha256) fail("dataset, split, cameras or F3 identities changed");
  const sourceIds = [...new Set(context.dataset.frames.map(f => f.sourceIdentity.sourceEvidenceId))].sort();
  const declared = [...d.sourceEvidence].sort((a, b) => a.id.localeCompare(b.id));
  if (!spatialQualificationSame(sourceIds, declared.map(e => e.id)) || declared.some(e => { const actual = deps.evidence(e.id); return !actual || actual.caseId !== input.caseId || actual.original.sha256 !== e.sha256; })) fail("F1 evidence identity changed");
  validatePolicy(input, campaign, context.dataset.policy as unknown as ForensicJsonObject);
  if (input.analyzerId === "gaussian-train" && (input.parameters.datasetSha256 !== d.datasetSha256 || input.parameters.trainingSha256 !== d.trainingSha256)) fail("training manifest differs from sealed dataset");
  if (input.analyzerId === "gaussian-train" && (input.sourceReceiptIds && !spatialQualificationSame(input.sourceReceiptIds, [d.receiptId]) || input.inputs && !input.inputs.some(i => i.role === "spatial-training" && i.artifact.id === context.trainingArtifact.id && i.artifact.sha256 === d.trainingSha256))) fail("training uses a different dataset receipt/artifact identity");
  if (input.analyzerId === "spatial-dataset" && input.parameters.geometrySha256 !== d.geometrySha256) fail("dataset source geometry differs");
  if (!["spatial-dataset", "gaussian-train"].includes(input.analyzerId)) {
    if (input.parameters.datasetSha256 !== d.datasetSha256) fail("descendant changes dataset");
    const expected = ({ "spatial-render": "gaussian-train", "spatial-evaluate": "spatial-render", "scene-consistency": "spatial-evaluate" } as Readonly<Record<string, string>>)[input.analyzerId];
    const receipts = deps.receipts(input.caseId);
    const sources = input.sourceReceiptIds ? input.sourceReceiptIds.map(id => receipts.find(r => r.id === id)) : receipts.filter(r => r.analyzer.id === expected && r.outputs.some(o => input.inputs?.some(i => i.artifact.id === o.id && i.artifact.sha256 === o.sha256)));
    if (!sources.length || sources.some(r => !r || r.analyzer.id !== expected || r.completion !== "complete")) fail("qualified upstream receipt missing");
    for (const source of sources) {
      const train = deps.ancestor(source!, "gaussian-train"), spec = deps.spec(train.experimentId);
      if (!spec?.qualification || !spatialQualificationSame(spec.qualification, binding) || !spatialQualificationSame(train.execution.qualification, binding)) fail("descendant is outside the exact repetition receipt lineage");
    }
  }
  return binding;
}
function validatePolicy(input: SpatialQualificationInput, campaign: SpatialCampaign, datasetPolicy: ForensicJsonObject): void {
  if (!isSpatialAnalyzer(input.analyzerId)) fail("unregistered stage");
  const policy = parseSpatialParameters(input.analyzerId, input.parameters.policy);
  const expected = input.analyzerId === "spatial-dataset" ? datasetPolicy : input.analyzerId === "gaussian-train" ? campaign.trainingPolicy : input.analyzerId === "spatial-evaluate" ? campaign.evaluationPolicy : campaign.consistencyPolicy;
  if (input.analyzerId === "spatial-render") {
    if (!campaign.renderPolicies.some(p => spatialQualificationSame(policy, parseSpatialParameters("spatial-render", p)))) fail("render camera/policy is not explicitly frozen");
  } else if (!spatialQualificationSame(policy, expected)) fail("scientific stage policy changed");
}

export async function assertSpatialQualification(spec: ExperimentSpec, overrides: Partial<Dependencies> = {}): Promise<void> {
  assertSpatialQualificationInheritance({ caseId: spec.caseId, analyzerId: spec.analyzer.id, qualification: spec.qualification, inputs: spec.inputs }, overrides);
  if (!spec.qualification) { if (["gaussian-train", "spatial-render"].includes(spec.analyzer.id)) fail("new train/render requires prospective qualification binding"); return; }
  await resolveSpatialQualification({ caseId: spec.caseId, analyzerId: spec.analyzer.id, qualification: spec.qualification, qualificationAmendment: spec.qualificationAmendment, parameters: spec.parameters, analyzer: spec.analyzer, createdAt: spec.createdAt, experimentId: spec.id, inputs: spec.inputs }, overrides);
}
