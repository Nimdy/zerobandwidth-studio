import "server-only";
import { continuationDatasetRoot, verifyParentRestore, materializeContinuationRestore, assertContinuationConfig, verifyChildRestore } from "@/lib/training/training-continuation-server";

import { createHash } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  assertWorkflowModelDependenciesCurrent,
} from "@/lib/comfy/workflow-model-dependencies";
import { WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION } from "@/lib/comfy/workflow-catalog-types";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { readLabRun } from "@/lib/lab/lab-store";
import { isResearchLabRun, researchRunRefusal } from "@/lib/lab/lab-research-runs";
import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import type { TrainingManifestItem, TrainingTakeItemKind } from "@/lib/training/training-contract";
import { ltxBucketPlan, ltxMediaOf } from "@/lib/training/ltx-buckets";
import type { TrainingRecipe } from "@/lib/training/training-recipes";
import {
  REFERENCE_LORA,
  comfyModelsDir,
  type TrainerBackend,
  type TrainerConfig,
  type TrainerInstall,
  type TrainerModelFile,
  type TrainerProvenance,
} from "@/lib/training/trainer-backends";
import { RUN_FILES, checkpointFilesOnDisk, configTemplateSha256, readRunJson, writeRunJson } from "@/lib/training/training-run-files";
import type { TrainingRunRow } from "@/lib/training/training-run-store";

/**
 * A TRAINING RUN'S FOLDER, MADE FROM HASH-BOUND BYTES (issue #181).
 *
 * `preflightTrainingRun` reads and checks everything and writes nothing, so a
 * run that cannot start is refused BEFORE the guardian empties ComfyUI and
 * releases the planner: the trainer install and its pinned commit, the base
 * transformer against its models.tsv pin (re-hashed, cached by file identity
 * like every Run's model manifest), the read-only farm pointing at those same
 * files, the run folder's state, and every train item's source bytes
 * re-hashed against the digest its Lab take's receipt records.
 *
 * THE EMPTY-FOLDER RULE. ai-toolkit resumes from any `<name>*.safetensors`
 * left in its save folder (Phase 1a: BaseSDTrainProcess.py:826-856), so a
 * "fresh" run in a used folder trains nothing and still writes a new file. A
 * start therefore needs a folder that does not exist or is empty; the only way
 * to train in a used one is a RESUME, on purpose: the folder must then be this
 * run's (its run.json names the same run, dataset digest, recipe digest and
 * backend), hold at least one checkpoint, and its dataset must still hash to
 * the manifest.
 *
 * `materializeTrainingRun` then writes the folder (a start) or re-checks it (a
 * resume): each train item's bytes copied and the COPY re-hashed, its caption
 * written as the exact bytes the artist typed, the trainer's config, and the
 * run's identity.
 */

export class TrainingPreflightError extends Error {
  readonly code: string;
  constructor(message: string, code = "training-preflight") {
    super(message);
    this.name = "TrainingPreflightError";
    this.code = code;
  }
}

export interface TrainingBaseEvidence {
  readonly files: readonly {
    readonly role: TrainerModelFile["role"];
    readonly locator: string;
    readonly byteLength: number;
    /** The models.tsv pin, re-hashed now; null for a file models.tsv does not pin (recorded by size only). */
    readonly sha256: string | null;
    readonly verified: "sha256" | "size-only";
  }[];
  readonly modelsTsv: string;
  readonly verifiedAt: string;
}

export interface TrainingPreflight {
  readonly install: TrainerInstall;
  readonly provenance: TrainerProvenance;
  readonly base: TrainingBaseEvidence;
  readonly reference: { readonly path: string; readonly present: boolean };
  readonly trainItems: readonly TrainingManifestItem[];
  readonly stills: readonly TrainingManifestItem[];
  readonly clips: readonly TrainingManifestItem[];
  /** The largest frame bucket the run trains: what the guardian's row reads. */
  readonly frames: number;
  readonly runDir: string;
  readonly mode: "start" | "resume" | "extend";
}

function modelsTsvPath(): string {
  return process.env.ZB_MODELS_TSV?.trim() || path.join(process.cwd(), "scripts", "spark", "models.tsv");
}

/** models.tsv's pins, by locator (`<ComfyUI models subdirectory>/<file name>`). */
export function modelPins(text: string): ReadonlyMap<string, { readonly sha256: string; readonly byteLength: number }> {
  const pins = new Map<string, { sha256: string; byteLength: number }>();
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [, inRepo, folder, sha256, bytes] = line.split("\t");
    if (!inRepo || !folder || !/^[0-9a-f]{64}$/.test(sha256 ?? "") || !/^\d+$/.test(bytes ?? "")) continue;
    pins.set(`${folder}/${path.posix.basename(inRepo)}`, { sha256, byteLength: Number(bytes) });
  }
  return pins;
}

async function sha256OfFile(file: string): Promise<{ sha256: string; byteLength: number }> {
  const hash = createHash("sha256");
  let byteLength = 0;
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      byteLength += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest("hex"), byteLength };
}

async function verifyBase(backend: TrainerBackend, install: TrainerInstall, recipe: TrainingRecipe): Promise<TrainingBaseEvidence> {
  const tsv = modelsTsvPath();
  let pins: ReadonlyMap<string, { sha256: string; byteLength: number }>;
  try {
    pins = modelPins(readFileSync(tsv, "utf8"));
  } catch {
    throw new TrainingPreflightError(`The model pins could not be read from ${tsv}.`, "training-base");
  }
  const root = comfyModelsDir();
  const files: TrainingBaseEvidence["files"][number][] = [];
  for (const file of backend.modelFiles(install, recipe)) {
    const real = path.join(root, file.locator);
    const [farmReal, comfyReal] = await Promise.all([fs.realpath(file.farmPath).catch(() => null), fs.realpath(real).catch(() => null)]);
    if (!comfyReal) throw new TrainingPreflightError(`${file.locator} is not in ComfyUI's models (${root}).`, "training-base");
    if (farmReal !== comfyReal) {
      throw new TrainingPreflightError(
        `The trainer's farm entry ${file.farmPath} does not resolve to ComfyUI's ${file.locator}; the trainer would read a file nothing pinned.`,
        "training-base",
      );
    }
    const pin = pins.get(file.locator);
    if (pin) {
      const artifact = { role: file.role, locator: file.locator, byteLength: pin.byteLength, sha256: pin.sha256, uses: [{ nodeId: "trainer", classType: backend.id, input: file.role }] };
      const content = { version: WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION, artifacts: [artifact] };
      try {
        await assertWorkflowModelDependenciesCurrent({ ...content, manifestSha256: stableJsonSha256(content) }, { modelsDir: root });
      } catch (error) {
        throw new TrainingPreflightError(
          `${file.locator} is not the pinned file (models.tsv ${pin.sha256.slice(0, 12)}, ${pin.byteLength} bytes): ${error instanceof Error ? error.message : String(error)}`,
          "training-base",
        );
      }
      files.push({ role: file.role, locator: file.locator, byteLength: pin.byteLength, sha256: pin.sha256, verified: "sha256" });
    } else {
      const stat = await fs.stat(real);
      files.push({ role: file.role, locator: file.locator, byteLength: stat.size, sha256: null, verified: "size-only" });
    }
  }
  if (!files.some((file) => file.role === "ltx-transformer" && file.verified === "sha256")) {
    throw new TrainingPreflightError("The base transformer has no models.tsv pin, so what the adapter is trained on could not be bound by SHA-256.", "training-base");
  }
  return Object.freeze({ files: Object.freeze(files), modelsTsv: tsv, verifiedAt: new Date().toISOString() });
}

/** The bytes a manifest item names, re-hashed now from where the Lab keeps them, or a refusal. */
export async function itemSourcePath(item: TrainingManifestItem): Promise<string> {
  if (item.kind === "take-frame" || item.kind === "character-view") {
    const input = await resolveLabInput(item.source.inputSha256 ?? "").catch(() => null);
    if (!input || input.sha256 !== item.bytesSha256) {
      const what = item.kind === "character-view" ? `copy of the Canvas ${item.source.view} picture` : "saved frame";
      throw new TrainingPreflightError(`Item ${item.position}'s ${what} (${item.bytesSha256.slice(0, 12)}) is not in the Lab's input store any more, or no longer holds those bytes.`, "training-dataset");
    }
    return input.path;
  }
  const run = readLabRun(item.source.runId);
  if (isResearchLabRun(run)) throw new TrainingPreflightError(`Item ${item.position}: ${researchRunRefusal("training material")}`, "training-dataset");
  const output = run?.output;
  if (!run || !output || output.sha256 !== item.source.takeSha256 || output.sha256 !== item.bytesSha256) {
    throw new TrainingPreflightError(`Item ${item.position}'s Lab take ${item.source.runId.slice(0, 8)} no longer names the bytes the set holds.`, "training-dataset");
  }
  const identity = await identifyLocalArtifact(output.ref).catch(() => null);
  if (!identity || identity.sha256 !== item.bytesSha256) {
    throw new TrainingPreflightError(`Item ${item.position}'s take file (Lab Run ${item.source.runId.slice(0, 8)}) no longer matches its receipt.`, "training-dataset");
  }
  return refToPath(output.ref);
}

async function folderEntries(folder: string): Promise<string[] | null> {
  try {
    return await fs.readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export interface TrainingRunIdentity {
  readonly version: 1;
  readonly runId: string;
  readonly setDigest: string;
  readonly recipeId: string;
  readonly recipeDigest: string;
  readonly backendId: string;
  readonly createdAt: string;
}

/**
 * Everything checked, nothing written. Throws `TrainingPreflightError` with a
 * sentence the Run fails with; the guardian has not run yet, so a refusal here
 * has emptied nothing and released nothing.
 */
export async function preflightTrainingRun(run: TrainingRunRow, backend: TrainerBackend, root: string, mode: "start" | "resume" | "extend"): Promise<TrainingPreflight> {
  if (backend.status !== "built") throw new TrainingPreflightError(backend.notBuiltReason ?? `${backend.label} is not built.`, "training-backend");
  const install = backend.install(root);
  const missing = await backend.missing(install);
  if (missing.length) throw new TrainingPreflightError(`The trainer is not installed here: ${missing.join(" ")}`, "training-backend");
  const provenance = await backend.provenance(install);
  if (provenance.commit !== provenance.pinnedCommit) {
    throw new TrainingPreflightError(
      `${backend.label.split(" ·")[0]} is at ${provenance.commit ?? "an unreadable commit"}, not the pinned ${provenance.pinnedCommit.slice(0, 7)} that G0 measured on this machine.`,
      "training-backend",
    );
  }
  const trainItems = run.manifest.items.filter((item) => item.role === "train");
  if (trainItems.length === 0) throw new TrainingPreflightError("The set has no train items.", "training-dataset");
  const stills = trainItems.filter((item) => item.kind !== "take-clip");
  const clips = trainItems.filter((item): item is Extract<TrainingManifestItem, { kind: TrainingTakeItemKind }> => item.kind === "take-clip");
  if (clips.length && !run.recipe.clipFrames) {
    throw new TrainingPreflightError(`${run.recipe.label} trains stills only, and the set holds ${clips.length} clip item(s) marked train (item ${clips[0].position} first). Mark them held out or pick a clips recipe.`, "training-dataset");
  }
  for (const clip of clips) {
    if (typeof clip.source.frames !== "number" || clip.source.frames < (run.recipe.clipFrames ?? 0)) {
      throw new TrainingPreflightError(`Item ${clip.position} is ${clip.source.frames ?? "an unknown number of"} frames, shorter than the ${run.recipe.clipFrames} a clip trains at in ${run.recipe.label}.`, "training-dataset");
    }
  }
  if (run.recipe.backend === "ltx-trainer") {
    // The vendor crops every item to its nearest bucket; refuse what the fitted buckets would still cut (lib/training/ltx-buckets.ts).
    const fitted = ltxBucketPlan(trainItems.map(ltxMediaOf), { still: run.recipe.stillFrames, clip: run.recipe.clipFrames });
    if (fitted.refusals.length) throw new TrainingPreflightError(fitted.refusals.map((refusal) => refusal.message).join(" "), fitted.refusals[0].code);
  }
  const base = await verifyBase(backend, install, run.recipe);
  const reference = path.join(comfyModelsDir(), REFERENCE_LORA.locator);
  const referencePresent = await fs.access(reference).then(() => true, () => false);

  const entries = await folderEntries(run.runDir);
  if (mode !== "resume") {
    if (entries && entries.length > 0) {
      throw new TrainingPreflightError(
        `The run folder ${run.runDir} is not empty. ai-toolkit resumes from any checkpoint left in its save folder, so a fresh start there would train nothing and still write a file. Start a new run, or resume this one on purpose.`,
        "training-folder",
      );
    }
    const parentRoot = continuationDatasetRoot(run);
    if (parentRoot) { await verifyMaterializedDataset(parentRoot, trainItems); await verifyParentRestore(run); }
    else for (const item of trainItems) await itemSourcePath(item);
  } else {
    if (!entries) throw new TrainingPreflightError(`There is no run folder at ${run.runDir} to resume from.`, "training-folder");
    const identity = await readRunJson(run.runDir, RUN_FILES.identity);
    if (
      !identity || identity.runId !== run.runId || identity.setDigest !== run.setDigest
      || identity.recipeDigest !== run.recipeDigest || identity.backendId !== run.backendId
    ) {
      throw new TrainingPreflightError(`The folder ${run.runDir} is not this run's (its run.json names another run, dataset, recipe or trainer), so nothing is resumed from it.`, "training-folder");
    }
    const config = backend.config({ install, recipe: run.recipe, runDir: run.runDir, stillsDir: null, clipsDir: null, previewPlan: run.previewPlan });
    const checkpoints = (await checkpointFilesOnDisk(config.checkpointDir, config.checkpointPrefix))
      .filter((file) => Boolean(run.record.continuation) || path.basename(file) !== `${config.checkpointPrefix}.safetensors`);
    if (checkpoints.length === 0) {
      throw new TrainingPreflightError("This run saved no checkpoint to resume from; start a new run instead.", "training-folder");
    }
    await verifyMaterializedDataset(run.runDir, trainItems);
    if (run.record.continuation) await verifyChildRestore(run);
  }
  const frames = clips.length && run.recipe.clipFrames ? run.recipe.clipFrames : run.recipe.stillFrames;
  return Object.freeze({
    install, provenance, base, reference: Object.freeze({ path: reference, present: referencePresent }),
    trainItems: Object.freeze(trainItems), stills: Object.freeze(stills), clips: Object.freeze(clips), frames,
    runDir: run.runDir, mode,
  });
}

function datasetName(item: TrainingManifestItem): string {
  return `${String(item.position).padStart(3, "0")}-${item.bytesSha256.slice(0, 12)}.${item.extension}`;
}

function datasetFolder(runDir: string, item: TrainingManifestItem): string {
  return path.join(runDir, "dataset", item.kind === "take-clip" ? "clips" : "stills");
}

async function verifyMaterializedDataset(runDir: string, items: readonly TrainingManifestItem[]): Promise<void> {
  for (const item of items) {
    const file = path.join(datasetFolder(runDir, item), datasetName(item));
    const identity = await sha256OfFile(file).catch(() => null);
    if (!identity || identity.sha256 !== item.bytesSha256) {
      throw new TrainingPreflightError(`The run folder's copy of item ${item.position} no longer holds the bytes the run was started on, so it is not resumed.`, "training-dataset");
    }
    const caption = await fs.readFile(`${file.slice(0, -path.extname(file).length)}.txt`, "utf8").catch(() => null);
    if (caption !== item.caption) {
      throw new TrainingPreflightError(`The run folder's caption for item ${item.position} is not the one the run was started with.`, "training-dataset");
    }
  }
}

export interface MaterializedTrainingRun {
  readonly runDir: string;
  readonly config: TrainerConfig;
  readonly configPath: string;
  readonly configSha256: string;
  /** The config with this run's id put back as "{runId}": what the dry compile's digest equals. */
  readonly configTemplateSha256: string;
  readonly continuationRestore?: { guardPath: string; execution: import("@/lib/training/training-continuation-server").ContinuationExecution } | null;
  readonly dataset: readonly { readonly position: number; readonly file: string; readonly sha256: string; readonly caption: string }[];
}

/**
 * Write the run folder (a start: dataset copies re-hashed, captions, config,
 * identity) or re-check it (a resume: the same dataset and config, the
 * checkpoints ai-toolkit resumes from left where they are).
 */
export async function materializeTrainingRun(run: TrainingRunRow, backend: TrainerBackend, preflight: TrainingPreflight): Promise<MaterializedTrainingRun> {
  const runDir = run.runDir;
  const stillsDir = preflight.stills.length ? path.join(runDir, "dataset", "stills") : null;
  const clipsDir = preflight.clips.length ? path.join(runDir, "dataset", "clips") : null;
  const dataset: MaterializedTrainingRun["dataset"][number][] = [];
  if (preflight.mode !== "resume") {
    const entries = await folderEntries(runDir);
    if (entries && entries.length > 0) throw new TrainingPreflightError(`The run folder ${runDir} stopped being empty before the dataset was written.`, "training-folder");
    await fs.mkdir(runDir, { recursive: true });
    for (const folder of [stillsDir, clipsDir, path.join(runDir, "output")]) if (folder) await fs.mkdir(folder, { recursive: true });
    for (const item of preflight.trainItems) {
      const parentRoot = continuationDatasetRoot(run);
      const source = parentRoot ? path.join(datasetFolder(parentRoot, item), datasetName(item)) : await itemSourcePath(item);
      const target = path.join(datasetFolder(runDir, item), datasetName(item));
      await fs.copyFile(source, target, 1 /* COPYFILE_EXCL */);
      const copied = await sha256OfFile(target);
      if (copied.sha256 !== item.bytesSha256) {
        throw new TrainingPreflightError(`The copy of item ${item.position} does not hash to the bytes the set holds, so nothing was trained on it.`, "training-dataset");
      }
      await fs.writeFile(`${target.slice(0, -path.extname(target).length)}.txt`, item.caption, { flag: "wx" });
      dataset.push({ position: item.position, file: path.relative(runDir, target), sha256: copied.sha256, caption: item.caption });
    }
    const identity: TrainingRunIdentity = {
      version: 1, runId: run.runId, setDigest: run.setDigest, recipeId: run.recipeId, recipeDigest: run.recipeDigest,
      backendId: run.backendId, createdAt: new Date().toISOString(),
    };
    await writeRunJson(runDir, RUN_FILES.identity, identity);
  } else {
    await verifyMaterializedDataset(runDir, preflight.trainItems);
    for (const item of preflight.trainItems) {
      dataset.push({ position: item.position, file: path.join("dataset", item.kind === "take-clip" ? "clips" : "stills", datasetName(item)), sha256: item.bytesSha256, caption: item.caption });
    }
  }
  const config = backend.config({ install: preflight.install, recipe: run.recipe, runDir, stillsDir, clipsDir, previewPlan: run.previewPlan, media: preflight.trainItems.map(ltxMediaOf) });
  await assertContinuationConfig(run, config.json);
  const configPath = path.join(runDir, config.fileName);
  const configText = JSON.stringify(config.json, null, 1);
  if (preflight.mode === "resume") {
    const existing = await fs.readFile(configPath, "utf8").catch(() => null);
    if (existing !== configText) {
      throw new TrainingPreflightError("The run folder's trainer config is not the one this run would write, so nothing is resumed from it.", "training-folder");
    }
  } else {
    await fs.writeFile(configPath, configText, { flag: "wx" });
  }
  const continuationRestore = await materializeContinuationRestore(run, preflight.mode !== "resume", createHash("sha256").update(configText).digest("hex"));
  return Object.freeze({
    continuationRestore,
    runDir,
    config,
    configPath,
    configSha256: createHash("sha256").update(configText).digest("hex"),
    configTemplateSha256: configTemplateSha256(configText, run.runId),
    dataset: Object.freeze(dataset),
  });
}
