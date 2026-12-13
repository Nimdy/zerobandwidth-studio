import "server-only";
import { randomUUID, createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { execCockpitPython } from "@/lib/server/cockpit-python";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { createTrainingJob } from "@/lib/projects/gpu-job-store";
import { insertTrainingRunInCurrentTransaction, readTrainingRunForWrite, type TrainingRunRow } from "@/lib/training/training-run-store";
import { trainingRunDir, inspectCheckpoint, writeRunJson } from "@/lib/training/training-run-files";
import { parseExtendTrainingRequest, parseTrainingRestorePair, trainingContinuation, TrainingContinuationError, type TrainingContinuation, type TrainingRestorePair } from "@/lib/training/training-continuation";
export const CONTINUATION_SCRIPT = path.join("scripts", "trainer", "trainer_continuation.py");
export async function inspectTrainingRestorePair(checkpoint: string, optimizer: string): Promise<TrainingRestorePair> {
  const { stdout } = await execCockpitPython([path.join(process.cwd(), CONTINUATION_SCRIPT), "inspect", checkpoint, optimizer], { timeout: 120_000, maxBuffer: 64 * 1024, niceness: 10, killSignal: "SIGKILL" });
  return parseTrainingRestorePair(JSON.parse(stdout));
}
function finalRecorded(run: TrainingRunRow): { sha256: string } {
  const rows = Array.isArray(run.record.checkpoints) ? run.record.checkpoints as Record<string, unknown>[] : [];
  const final = rows.filter(row => row.file === "lora.safetensors");
  if (final.length !== 1 || typeof final[0].sha256 !== "string" || final[0].keysMatchReference !== true) throw new TrainingContinuationError("This Run has no verified final checkpoint to continue.");
  return { sha256: final[0].sha256 };
}
function assertParent(parent: TrainingRunRow): void {
  if (parent.status !== "succeeded" || parent.backendId !== "ai-toolkit" || parent.runDir !== trainingRunDir(parent.runId) || parent.recipe.optimizer !== "adamw") throw new TrainingContinuationError("Only a completed ai-toolkit Run with its retained final checkpoint and optimizer can be extended.");
}
export async function extendTrainingRun(parentRunId: string, body: unknown, inspect = inspectTrainingRestorePair) {
  const input = parseExtendTrainingRequest(body);
  if (currentRuntimePolicy().id !== "dgx-spark") throw new TrainingContinuationError("Training continuation runs only on the DGX Spark.");
  const parent = readTrainingRunForWrite(parentRunId); if (!parent) throw new TrainingContinuationError("No such parent training Run.", 404); assertParent(parent);
  const final = finalRecorded(parent); if (final.sha256 !== input.expectedCheckpointSha256) throw new TrainingContinuationError("The selected final checkpoint changed.");
  const parentBytes = stableJsonSha256(parent);
  const output = path.join(parent.runDir, "output", "lora");
  const pair = await inspect(path.join(output, "lora.safetensors"), path.join(output, "optimizer.pt"));
  if (pair.checkpoint.sha256 !== final.sha256 || pair.checkpoint.step !== parent.recipe.steps || pair.nextStep !== parent.recipe.steps || pair.optimizer.learningRate !== parent.recipe.learningRate || pair.optimizer.weightDecay !== parent.recipe.weightDecay) throw new TrainingContinuationError("The final checkpoint, optimizer or completed target does not match this Run.");
  const configSha256 = createHash("sha256").update(await fs.readFile(path.join(parent.runDir, "config.json"))).digest("hex");
  const preflight = parent.record.preflight as { configSha256?: unknown } | undefined;
  if (preflight?.configSha256 !== configSha256) throw new TrainingContinuationError("The parent trainer config no longer matches its receipt.");
  const recorded = parent.record.optimizer as { sha256?: unknown; byteLength?: unknown } | undefined;
  if (recorded && (recorded.sha256 !== pair.optimizer.sha256 || recorded.byteLength !== pair.optimizer.byteLength)) throw new TrainingContinuationError("The retained optimizer differs from recorded completion.");
  const continuation: TrainingContinuation = { version: 1, kind: "weights-and-optimizer", parentRunId, parentSetDigest: parent.setDigest, parentRecipeDigest: parent.recipeDigest, parentConfigSha256: configSha256, pair, additionalSteps: input.additionalSteps, targetSteps: pair.nextStep + input.additionalSteps, optimizerProvenance: recorded ? "recorded-completion" : "retained-parent-snapshot", rngState: "not-retained", dataOrder: "restarted" };
  const runId = randomUUID(); const recipe = { ...parent.recipe, id: `continuation-${runId}`, version: 1, label: `${parent.recipe.label} · extended`, steps: continuation.targetSteps };
  const recipeDigest = stableJsonSha256(recipe);
  try {
    const job = createTrainingJob({ id: randomUUID(), runId, payload: { operation: "training@1", mode: "extend", runId, setId: parent.setId, setDigest: parent.setDigest, recipeId: recipe.id, recipeVersion: recipe.version, recipeDigest, backendId: parent.backendId, subjectName: parent.subjectName, continuation }, initialize: job => {
      const current = readTrainingRunForWrite(parentRunId);
      if (!current || stableJsonSha256(current) !== parentBytes) throw new TrainingContinuationError("The parent Run changed while continuation was inspected.");
      insertTrainingRunInCurrentTransaction({ runId, setId: parent.setId, setDigest: parent.setDigest, manifest: parent.manifest, recipe, recipeDigest, backendId: parent.backendId, runDir: trainingRunDir(runId), previewPlan: parent.previewPlan, previewPlanDigest: parent.previewPlanDigest, continuation }, job.createdAt);
    } });
    return { run: readTrainingRunForWrite(runId)!, job };
  } catch (error) {
    if (error instanceof Error && error.message === "ACTIVE_JOB_EXISTS") throw new TrainingContinuationError("A training Run is already queued or training; one runs at a time.");
    throw error;
  }
}
/** Resolve only the parent's retained dataset; no replacement from the current Set. */
export function continuationDatasetRoot(run: TrainingRunRow): string | null {
  const c = trainingContinuation(run.record.continuation); if (!c) return null;
  const parent = readTrainingRunForWrite(c.parentRunId);
  if (!parent || parent.setDigest !== c.parentSetDigest || parent.recipeDigest !== c.parentRecipeDigest || stableJsonSha256(parent.manifest) !== stableJsonSha256(run.manifest)) throw new TrainingContinuationError("Continuation no longer names the exact parent dataset.");
  assertParent(parent); return parent.runDir;
}
export async function verifyParentRestore(run: TrainingRunRow): Promise<TrainingRestorePair | null> {
  const c = trainingContinuation(run.record.continuation); if (!c) return null;
  const parentDir = continuationDatasetRoot(run)!;
  const pair = await inspectTrainingRestorePair(path.join(parentDir, "output/lora/lora.safetensors"), path.join(parentDir, "output/lora/optimizer.pt"));
  if (stableJsonSha256(pair) !== stableJsonSha256(c.pair) || run.recipe.steps !== c.targetSteps || run.recipe.learningRate !== pair.optimizer.learningRate || run.recipe.weightDecay !== pair.optimizer.weightDecay) throw new TrainingContinuationError("The retained continuation state changed after admission.");
  return pair;
}
export interface ContinuationExecution {
  readonly bootstrapSha256: string; readonly guardSha256: string; readonly configSha256: string;
  readonly checkpointSha256: string; readonly optimizerSha256: string; readonly nextStep: number; readonly targetSteps: number;
}
export async function materializeContinuationRestore(run: TrainingRunRow, first: boolean, configSha256: string): Promise<{ guardPath: string; execution: ContinuationExecution } | null> {
  const c = trainingContinuation(run.record.continuation); if (!c) return null;
  const out = path.join(run.runDir, "output", "lora");
  if (first) {
    await verifyParentRestore(run); await fs.mkdir(out, { recursive: true }); const parent = trainingRunDir(c.parentRunId);
    for (const file of ["lora.safetensors", "optimizer.pt"]) await fs.copyFile(path.join(parent, "output", "lora", file), path.join(out, file), 1);
  }
  const optimizer = path.join(out, "optimizer.pt");
  const chosen = await verifyChildRestore(run);
  if (first && stableJsonSha256(chosen.pair) !== stableJsonSha256(c.pair)) throw new TrainingContinuationError("Copied continuation bytes differ from the frozen parent snapshot.");
  if (chosen.pair.nextStep < c.pair.nextStep || chosen.pair.nextStep >= c.targetSteps) throw new TrainingContinuationError("Continuation has no remaining updates or its cursor moved backwards.");
  const ck = await inspectCheckpoint(chosen.file, null);
  if (ck.sha256 !== chosen.pair.checkpoint.sha256) throw new TrainingContinuationError("Continuation checkpoint changed during preparation.");
  const script = await fs.readFile(path.join(process.cwd(), CONTINUATION_SCRIPT)); const scriptPath = path.join(run.runDir, "continuation-bootstrap.py");
  if (first) await fs.writeFile(scriptPath, script, { flag: "wx" }); else if (!(await fs.readFile(scriptPath)).equals(script)) throw new TrainingContinuationError("Continuation bootstrap differs from its original pinned code.");
  const guardPath = path.join(run.runDir, "continuation-guard.json");
  await writeRunJson(run.runDir, "continuation-guard.json", { version: 1, configSha256, checkpointPath: chosen.file, optimizerPath: optimizer, pair: chosen.pair, targetSteps: c.targetSteps, learningRate: run.recipe.learningRate, weightDecay: run.recipe.weightDecay, bootstrapSha256: createHash("sha256").update(script).digest("hex") });
  const guardSha256 = createHash("sha256").update(await fs.readFile(guardPath)).digest("hex");
  return { guardPath, execution: { bootstrapSha256: createHash("sha256").update(script).digest("hex"), guardSha256, configSha256, checkpointSha256: chosen.pair.checkpoint.sha256, optimizerSha256: chosen.pair.optimizer.sha256, nextStep: chosen.pair.nextStep, targetSteps: c.targetSteps } };
}
/** Existing config owner still compiles; continuation admits only the declared target/path deltas. */
export async function assertContinuationConfig(run: TrainingRunRow, compiled: Readonly<Record<string, unknown>>): Promise<void> {
  const c = trainingContinuation(run.record.continuation); if (!c) return;
  const bytes = await fs.readFile(path.join(trainingRunDir(c.parentRunId), "config.json"));
  if (createHash("sha256").update(bytes).digest("hex") !== c.parentConfigSha256) throw new TrainingContinuationError("The parent config changed after continuation was frozen.");
  const original = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
  const allowed = structuredClone(original) as { config: { process: { training_folder: string; datasets: { folder_path: string }[]; train: { steps: number }; save: { max_step_saves_to_keep: number } }[] } };
  if (allowed.config.process.length !== 1) throw new TrainingContinuationError("Continuation requires one frozen trainer process.");
  const trainerProcess = allowed.config.process[0]; const parentDir = trainingRunDir(c.parentRunId);
  if (trainerProcess.training_folder !== path.join(parentDir, "output")) throw new TrainingContinuationError("The parent output path is not owned by its Run.");
  trainerProcess.training_folder = path.join(run.runDir, "output");
  for (const dataset of trainerProcess.datasets) {
    const kind = ["stills", "clips"].find(kind => dataset.folder_path === path.join(parentDir, "dataset", kind));
    if (!kind) throw new TrainingContinuationError("The parent dataset path is not owned by its Run.");
    dataset.folder_path = path.join(run.runDir, "dataset", kind);
  }
  allowed.config.process[0].train.steps = c.targetSteps;
  allowed.config.process[0].save.max_step_saves_to_keep = Math.ceil(c.targetSteps / run.recipe.checkpointEvery) + 1;
  if (stableJsonSha256(allowed) !== stableJsonSha256(compiled)) throw new TrainingContinuationError("Continuation would alter the parent's frozen training parameters. Only paths, target steps and target-derived save retention may change.");
}

/** A stopped child may still contain only its inherited final save. Inspect before the guardian. */
export async function verifyChildRestore(run: TrainingRunRow): Promise<{ file: string; pair: TrainingRestorePair }> {
  const c = trainingContinuation(run.record.continuation); if (!c) throw new TrainingContinuationError("This is not a continuation Run.");
  const out = path.join(run.runDir, "output", "lora");
  const { stdout } = await execCockpitPython([path.join(process.cwd(), CONTINUATION_SCRIPT), "select", out], { timeout: 120_000, maxBuffer: 64 * 1024, niceness: 10, killSignal: "SIGKILL" });
  const value = JSON.parse(stdout) as { file?: unknown; pair?: unknown };
  if (typeof value.file !== "string" || !/^lora(?:_\d{9})?\.safetensors$/.test(value.file)) throw new TrainingContinuationError("Invalid selected checkpoint.");
  const pair = parseTrainingRestorePair(value.pair);
  if (pair.nextStep < c.pair.nextStep || pair.nextStep >= c.targetSteps || pair.optimizer.learningRate !== run.recipe.learningRate || pair.optimizer.weightDecay !== run.recipe.weightDecay) throw new TrainingContinuationError("The child continuation cursor or optimizer is invalid.");
  if (pair.nextStep === c.pair.nextStep && stableJsonSha256(pair) !== stableJsonSha256(c.pair)) throw new TrainingContinuationError("The inherited restore pair changed before any new checkpoint.");
  if (pair.nextStep > c.pair.nextStep) {
    const recorded = Array.isArray(run.record.checkpoints) ? run.record.checkpoints as Record<string, unknown>[] : [];
    if (!recorded.some(row => row.file === value.file && row.sha256 === pair.checkpoint.sha256)) throw new TrainingContinuationError("The child checkpoint has no matching retained Run inspection.");
  }
  return { file: path.join(out, value.file), pair };
}
