import "server-only";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { forensicHash, type ForensicJsonObject } from "./canonical";
import { ForensicError, type ExperimentSpec, type ExperimentAttempt, type ForensicReceipt, type ForensicAuditEvent, type AnalyzerRevision } from "./contracts";
import { parseSpatialCampaign, spatialQualificationHash, spatialQualificationSame, type SpatialCampaign, type SpatialQualificationBinding } from "./spatial-repeatability";
import { parseSpatialReplayBinding, parseSpatialReplayAmendment, replayRecord, replayCpuRevision, validateSpatialReplayCapsules, type SpatialReplayBinding, type SpatialReplayAmendment, type ReplayReceipt, type ReplayFile } from "./spatial-replay";

type Ledger = {
  audit: (caseId: string) => readonly ForensicAuditEvent[];
  experiments: (caseId: string) => readonly ExperimentSpec[];
  attempts: (caseId: string) => readonly ExperimentAttempt[];
  receipts: (caseId: string) => readonly ForensicReceipt[];
  spec: (id: string) => ExperimentSpec | null | undefined;
};
export interface ReplayInput {
  readonly caseId: string; readonly analyzerId: string; readonly qualificationAmendment?: unknown;
  readonly experimentId?: string; readonly createdAt?: string; readonly analyzer?: AnalyzerRevision;
  readonly parameters?: ForensicJsonObject; readonly inputs?: ExperimentSpec["inputs"]; readonly sourceReceiptIds?: readonly string[];
}
export interface ReplayAuthority {
  readonly reference: SpatialReplayBinding; readonly amendment: SpatialReplayAmendment;
  readonly failedAttemptId: string; readonly revision: AnalyzerRevision;
  readonly eventAt: string;
}
function fail(message: string): never { throw new ForensicError(`Spatial replay: ${message}`, 409, "spatial-qualification"); }
function same(a: unknown, b: unknown): boolean { return a !== undefined && b !== undefined && spatialQualificationSame(a, b); }
function before(a: string, b: string) { return Number.isFinite(Date.parse(a)) && Number.isFinite(Date.parse(b)) && Date.parse(a) < Date.parse(b); }

/** Synchronous authority/ledger check shared by admission fence and prelaunch. */
export function resolveSpatialReplay(input: ReplayInput, binding: SpatialQualificationBinding, deps: Ledger): ReplayAuthority | null {
  if (input.qualificationAmendment === undefined) return null;
  const reference = parseSpatialReplayBinding(input.qualificationAmendment), audit = deps.audit(input.caseId);
  const event = audit.find(e => e.id === reference.eventId);
  if (!event || event.caseId !== input.caseId || event.subjectId !== input.caseId || event.kind !== "human-note" || event.actor !== "local-analyst" || event.details.supersedes !== null || typeof event.details.note !== "string" || audit.filter(e => e.id === event.id).length !== 1 || audit.some(e => e.kind === "supersession" && e.details.supersedes === event.id)) fail("exact unsuperseded amendment note is missing");
  if (!before(event.at, input.createdAt ?? new Date().toISOString())) fail("amendment must precede new admission");
  const note = replayRecord(JSON.parse(event.details.note), ["schema", "amendment", "amendmentSha256"]);
  if (note.schema !== "forensic-spatial-evaluator-replay-freeze/v1") fail("unknown amendment note");
  const amendment = parseSpatialReplayAmendment(note.amendment);
  if (note.amendmentSha256 !== reference.amendmentSha256 || spatialQualificationHash(amendment) !== reference.amendmentSha256 || !same(amendment.campaign, { caseId: input.caseId, campaignId: binding.campaignId, policySha256: binding.policySha256, freezeEventId: binding.freezeEventId, planSha256: binding.planSha256, planEventId: binding.planEventId })) fail("amendment changes original campaign authority");
  const planEvent = audit.find(e => e.id === binding.planEventId);
  if (!planEvent || typeof planEvent.details.note !== "string") fail("original campaign is missing");
  const plan = JSON.parse(planEvent.details.note), campaign = parseSpatialCampaign(plan.campaign);
  if (plan.schema !== "forensic-spatial-campaign-freeze/v1" || plan.planSha256 !== binding.planSha256 || spatialQualificationHash(campaign) !== binding.planSha256 || campaign.id !== binding.campaignId || campaign.caseId !== input.caseId) fail("original plan identity differs");
  const revisions = campaign.analyzers;
  if (revisions.filter(r => r.id !== "spatial-dataset").some(r => r.implementationSha256 !== amendment.cpu.implementationSha256) || revisions.filter(r => ["spatial-evaluate", "scene-consistency"].includes(r.id)).some(r => r.environmentSha256 !== amendment.cpu.beforeEnvironmentSha256)) fail("CPU amendment changes original implementation or baseline environment");
  const specs = deps.experiments(input.caseId), attempts = deps.attempts(input.caseId), receipts = deps.receipts(input.caseId);
  const baseBinding = { ...binding, repeatIndex: 0 };
  function original(ref: ReplayReceipt, analyzerId: string, status: "succeeded" | "failed") {
    const r = receipts.find(r => r.id === ref.receiptId), s = r && deps.spec(r.experimentId), a = attempts.find(a => a.id === ref.receiptId);
    if (!r || !s || !a || r.caseId !== input.caseId || s.caseId !== input.caseId || a.caseId !== input.caseId || a.experimentId !== s.id || r.attemptId !== a.id || r.specSha256 !== s.specSha256 || ref.specSha256 !== s.specSha256 || ref.receiptSha256 !== r.receiptSha256 || s.analyzer.id !== analyzerId || !same(s.analyzer, r.analyzer) || !same(s.analyzer, revisions.find(v => v.id === analyzerId)) || a.status !== status || r.completion !== (status === "succeeded" ? "complete" : "failed") || !same(s.qualification, baseBinding) || !same(r.execution.qualification, baseBinding) || s.qualificationAmendment !== undefined || r.execution.qualificationAmendment !== undefined || !before(r.sealedAt, event!.at) || attempts.filter(a => a.experimentId === s.id).length !== 1) fail("named original receipt/spec/attempt is not exact");
    return { receipt: r, spec: s };
  }
  const train = original(amendment.original.train, "gaussian-train", "succeeded"), render = original(amendment.original.render, "spatial-render", "succeeded"), failed = original(amendment.original.failedEvaluation, "spatial-evaluate", "failed");
  const error = (failed.receipt.execution.service as ForensicJsonObject | undefined)?.error as ForensicJsonObject | undefined;
  if (error?.code !== "parser-failed" || !render.spec.inputs.some(i => train.receipt.outputs.some(o => same(o, i.artifact))) || !failed.spec.inputs.some(i => render.receipt.outputs.some(o => same(o, i.artifact)))) fail("named failure is not the preserved render evaluation");
  if (spatialQualificationHash(failed.spec.inputs) !== amendment.evaluation.inputsSha256 || failed.spec.parametersSha256 !== amendment.evaluation.parametersSha256) fail("original evaluation material differs");
  const campaignSpecs = specs.filter(s => s.qualification?.campaignId === binding.campaignId);
  for (const s of campaignSpecs) {
    if (s.qualificationAmendment !== undefined && (!same(s.qualificationAmendment, reference) || !before(event.at, s.createdAt))) fail("campaign amendment changed or postdates a bound experiment");
    if (before(event.at, s.createdAt) && !same(s.qualificationAmendment, reference)) fail("new campaign stage omitted exact amendment");
  }
  const amended = campaignSpecs.filter(s => same(s.qualificationAmendment, reference));
  for (const s of amended) {
    const expected = ["spatial-evaluate", "scene-consistency"].includes(s.analyzer.id) ? replayCpuRevision(amendment, s.analyzer.id) : revisions.find(r => r.id === s.analyzer.id);
    if (!same(s.analyzer, expected) || attempts.filter(a => a.experimentId === s.id).length !== 1) fail("amended stage revision or attempt count differs");
  }
  const cpuStage = ["spatial-evaluate", "scene-consistency"].includes(input.analyzerId);
  if (input.analyzerId === "spatial-dataset") fail("replay cannot rebuild the sealed dataset");
  const revision = cpuStage ? replayCpuRevision(amendment, input.analyzerId) : revisions.find(r => r.id === input.analyzerId)!;
  if (input.analyzer && !same(input.analyzer, revision)) fail("actual revision differs from CPU-only amendment");
  if (cpuStage && amended.some(s => s.id !== input.experimentId && s.analyzer.id === input.analyzerId && s.qualification!.repeatIndex === binding.repeatIndex)) fail("one evaluation and consistency attempt per repetition; replay already admitted");
  if (input.analyzerId === "spatial-evaluate") {
    if (binding.repeatIndex === 0) {
      if (!input.inputs || spatialQualificationHash(input.inputs) !== amendment.evaluation.inputsSha256 || !input.parameters || forensicHash(input.parameters) !== amendment.evaluation.parametersSha256 || input.sourceReceiptIds && !same(input.sourceReceiptIds, [render.receipt.id])) fail("replay changes exact preserved evaluation inputs/parameters");
    } else {
      const { renderSha256: _oldRender, ...oldParameters } = failed.spec.parameters, { renderSha256: _newRender, ...newParameters } = input.parameters ?? {};
      if (!same(oldParameters, newParameters)) fail("future evaluator changes held-out targets or scientific policy");
    }
  }
  function completed(id: string, index: number) {
    const selected = amended.filter(s => s.analyzer.id === id && s.qualification!.repeatIndex === index);
    if (selected.length !== 1) return null;
    const s = selected[0], a = attempts.find(a => a.experimentId === s.id), r = receipts.find(r => r.experimentId === s.id);
    return a?.status === "succeeded" && r?.completion === "complete" && r.id === a.id && r.specSha256 === s.specSha256 && same(r.execution.qualification, s.qualification) && same(r.execution.qualificationAmendment, reference) ? { spec: s, receipt: r } : null;
  }
  function evaluationComplete(index: number) { const r = completed("spatial-evaluate", index); if (!r) fail("successful repaired evaluation required before successor"); return r; }
  function consistencyComplete(index: number) {
    const e = evaluationComplete(index), c = completed("scene-consistency", index);
    if (!c || !c.spec.inputs.some(i => i.role === "spatial-evaluation" && e.receipt.outputs.some(o => same(o, i.artifact)))) fail("successful corresponding consistency required before next training");
  }
  if (input.analyzerId === "scene-consistency") {
    const e = evaluationComplete(binding.repeatIndex);
    if (!input.inputs?.some(i => i.role === "spatial-evaluation" && e.receipt.outputs.some(o => same(o, i.artifact))) || input.sourceReceiptIds && !same(input.sourceReceiptIds, [e.receipt.id])) fail("consistency does not use the repaired evaluation");
  }
  if (input.analyzerId === "spatial-render" && binding.repeatIndex === 0) consistencyComplete(0);
  if (input.analyzerId === "gaussian-train") {
    if (binding.repeatIndex === 0) fail("preserved training0 cannot be repeated");
    for (let i = 0; i < binding.repeatIndex; i++) consistencyComplete(i);
  } else if (binding.repeatIndex > 0) for (let i = 0; i < binding.repeatIndex; i++) consistencyComplete(i);
  return { reference, amendment, failedAttemptId: failed.receipt.attemptId, revision, eventAt: event.at };
}

export async function readPrivateReplayFile(name: string): Promise<Buffer> {
  const fd = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const a = await fd.stat();
    if (!a.isFile() || a.uid !== process.getuid?.() || a.nlink !== 1 || a.mode & 0o077 || a.size > 8 * 1024 ** 2) fail("capsule evidence must be private bounded regular bytes");
    const bytes = await fd.readFile(), b = await fd.stat();
    if (bytes.length !== a.size || ["dev", "ino", "size", "mtimeMs", "ctimeMs"].some(k => a[k as keyof typeof a] !== b[k as keyof typeof b])) fail("capsule evidence changed while reading");
    return bytes;
  } finally { await fd.close(); }
}
export async function verifySpatialReplayFiles(authority: ReplayAuthority, deps: { sourceBytes: (name: string) => Promise<Buffer>; replayFileBytes: (name: string) => Promise<Buffer>; sourceRoot: string }): Promise<void> {
  const a = authority.amendment;
  async function bytes(record: ReplayFile, supplied: Promise<Buffer>) {
    const raw = await supplied;
    if (raw.length !== record.byteLength || createHash("sha256").update(raw).digest("hex") !== record.sha256) fail("adapter/capsule byte identity changed");
    return raw;
  }
  const old = JSON.parse((await bytes(a.cpu.beforeCapsule, deps.replayFileBytes(a.cpu.beforeCapsule.path))).toString("utf8")), next = JSON.parse((await bytes(a.cpu.afterCapsule, deps.replayFileBytes(a.cpu.afterCapsule.path))).toString("utf8"));
  if (forensicHash(old) !== a.cpu.beforeEnvironmentSha256 || forensicHash(next) !== a.cpu.afterEnvironmentSha256) fail("CPU environment digest differs from exact capsule");
  validateSpatialReplayCapsules(old, next, a);
  for (const source of a.cpu.adapterSources) {
    if (path.join(deps.sourceRoot, source.repoPath) !== source.path) fail("adapter source path differs from deployed checkout");
    await bytes(source, deps.sourceBytes(source.repoPath));
  }
}
