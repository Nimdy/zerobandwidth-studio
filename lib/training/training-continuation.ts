/** Explicit child-Run lineage. Random state and data order are not restored by ai-toolkit. */
export interface TrainingRestorePair {
  readonly version: 1;
  readonly checkpoint: { readonly sha256: string; readonly byteLength: number; readonly step: number; readonly epoch: number | null; readonly parameterCount: number };
  readonly optimizer: { readonly sha256: string; readonly byteLength: number; readonly step: number; readonly parameterCount: number; readonly learningRate: number; readonly weightDecay: number; readonly betas: readonly number[]; readonly eps: number; readonly amsgrad: boolean };
  readonly nextStep: number;
}
export interface TrainingContinuation {
  readonly version: 1;
  readonly kind: "weights-and-optimizer";
  readonly parentRunId: string;
  readonly parentSetDigest: string;
  readonly parentRecipeDigest: string;
  readonly parentConfigSha256: string;
  readonly pair: TrainingRestorePair;
  readonly additionalSteps: number;
  readonly targetSteps: number;
  readonly optimizerProvenance: "retained-parent-snapshot" | "recorded-completion";
  readonly rngState: "not-retained";
  readonly dataOrder: "restarted";
}
export class TrainingContinuationError extends Error {
  readonly code = "training-continuation";
  readonly status: number;
  constructor(message: string, status = 409) { super(message); this.name = "TrainingContinuationError"; this.status = status; }
}
const SHA = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TrainingContinuationError("Continuation requires an object.", 400);
  return value as Record<string, unknown>;
}
function exact(row: Record<string, unknown>, names: string[]): void {
  if (Object.keys(row).sort().join("|") !== [...names].sort().join("|")) throw new TrainingContinuationError("Unexpected continuation fields.", 400);
}
function positive(v: unknown): v is number { return typeof v === "number" && Number.isSafeInteger(v) && v > 0; }
export function parseExtendTrainingRequest(value: unknown): { additionalSteps: number; expectedCheckpointSha256: string } {
  const row = obj(value); exact(row, ["additionalSteps", "expectedCheckpointSha256"]);
  if (!positive(row.additionalSteps) || row.additionalSteps > 100_000 || typeof row.expectedCheckpointSha256 !== "string" || !SHA.test(row.expectedCheckpointSha256)) throw new TrainingContinuationError("Choose 1–100,000 additional steps and the recorded final checkpoint.", 400);
  return { additionalSteps: row.additionalSteps, expectedCheckpointSha256: row.expectedCheckpointSha256 };
}
export function parseTrainingRestorePair(value: unknown): TrainingRestorePair {
  const row = obj(value); exact(row, ["version", "checkpoint", "optimizer", "nextStep"]);
  const c = obj(row.checkpoint); const o = obj(row.optimizer);
  exact(c, ["sha256", "byteLength", "step", "epoch", "parameterCount"]);
  exact(o, ["sha256", "byteLength", "step", "parameterCount", "learningRate", "weightDecay", "betas", "eps", "amsgrad"]);
  if (row.version !== 1 || !positive(row.nextStep) || !positive(c.step) || !positive(o.step) || o.step !== row.nextStep || ![c.step, (c.step as number) + 1].includes(o.step)
    || !positive(c.byteLength) || !positive(o.byteLength) || !positive(c.parameterCount) || c.parameterCount !== o.parameterCount
    || ![c.sha256, o.sha256].every(s => typeof s === "string" && SHA.test(s)) || !(c.epoch === null || typeof c.epoch === "number" && Number.isSafeInteger(c.epoch) && c.epoch >= 0)
    || typeof o.learningRate !== "number" || !Number.isFinite(o.learningRate) || o.learningRate <= 0 || typeof o.weightDecay !== "number" || !Number.isFinite(o.weightDecay) || o.weightDecay < 0
    || !Array.isArray(o.betas) || o.betas.length !== 2 || o.betas[0] !== 0.9 || o.betas[1] !== 0.999 || o.eps !== 0.000001 || o.amsgrad !== false) throw new TrainingContinuationError("The checkpoint and AdamW state are inconsistent or unsupported.");
  return structuredClone(row) as unknown as TrainingRestorePair;
}
export function trainingContinuation(value: unknown): TrainingContinuation | null {
  if (value === undefined) return null;
  const row = obj(value); exact(row, ["version", "kind", "parentRunId", "parentSetDigest", "parentRecipeDigest", "parentConfigSha256", "pair", "additionalSteps", "targetSteps", "optimizerProvenance", "rngState", "dataOrder"]);
  const pair = parseTrainingRestorePair(row.pair);
  if (row.version !== 1 || row.kind !== "weights-and-optimizer" || typeof row.parentRunId !== "string" || !UUID.test(row.parentRunId)
    || ![row.parentSetDigest, row.parentRecipeDigest, row.parentConfigSha256].every(s => typeof s === "string" && SHA.test(s)) || !positive(row.additionalSteps) || !positive(row.targetSteps)
    || row.targetSteps !== pair.nextStep + row.additionalSteps || row.rngState !== "not-retained" || row.dataOrder !== "restarted"
    || !["retained-parent-snapshot", "recorded-completion"].includes(String(row.optimizerProvenance))) throw new TrainingContinuationError("The frozen continuation lineage is invalid.");
  return structuredClone(row) as unknown as TrainingContinuation;
}
