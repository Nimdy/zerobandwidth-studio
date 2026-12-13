import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  ADAPTER_FAMILY_LICENCE,
  ADAPTER_LORAS_SUBFOLDER,
  LTX25_22B_TRANSFORMERS,
  adapterLocator,
  adapterTriggerProblem,
  isAdapterEngineFamily,
  type AdapterEngineFamily,
  type AdapterKeyMapBase,
  type AdapterRecord,
} from "@/lib/adapters/adapter-registry";
import { insertAdapter, readAdapter } from "@/lib/adapters/adapter-store";
import { adapterKeyMapCheck, COMFY_LORA_KEYMAP_SOURCE, type AdapterKeyMapReport, type KeyMapTensors } from "@/lib/adapters/lora-keymap";
import { readSafetensorsHeader, SafetensorsHeaderError, type SafetensorsHeader } from "@/lib/adapters/safetensors-header";
import { adapterKeyMapBaseLocators } from "@/lib/comfy/ltx25-lab-adapter-packages";

/**
 * IMPORTING AN ADAPTER: `POST /api/adapters/import` (2026-09-28, #181 Phase 3).
 *
 * The one writer of the adapter registry. Given a LoRA file's path under the
 * trainers directory (where ai-toolkit and ltx-trainer write their
 * checkpoints on the Spark, `~/work/zb-studio/trainers`), it:
 *
 *  1. opens the file without following a link, and reads its safetensors
 *     header with every tensor's byte range checked against the file;
 *  2. hashes the whole file, and refuses it if it changed while being read,
 *     or if the caller named a SHA-256 and this is not it;
 *  3. runs ComfyUI's own LoRA key mapping (lib/adapters/lora-keymap.ts) of the
 *     file against the header of EVERY base transformer an adapter-capable
 *     Lab package loads that is present under the models directory, and
 *     refuses it unless every key loads and fits on every one of them (at
 *     least one must be present: nothing is registered unchecked);
 *  4. copies the bytes to `loras/cockpit/<sha256>.safetensors` under the
 *     models directory (a new single-link read-only file, re-hashed before it
 *     is renamed into place), so the name is the content and nothing is
 *     overwritten in place;
 *  5. inserts the registry row as a `candidate`.
 *
 * The same bytes imported twice with the same subject and trigger answer the
 * existing row; with a different subject or trigger they are refused (the
 * trigger is what the captions taught, so it belongs to the bytes).
 *
 * Nothing here runs on the GPU or imports a trainer: every read is a header or
 * a byte stream.
 */

export class AdapterImportError extends Error {
  readonly code: "invalid-request" | "not-found" | "not-a-safetensors" | "hash-mismatch" | "changed" | "key-map" | "conflict" | "no-base" | "internal";
  readonly status: number;

  constructor(code: AdapterImportError["code"], message: string, status: number) {
    super(message);
    this.name = "AdapterImportError";
    this.code = code;
    this.status = status;
  }
}

function refuse(code: AdapterImportError["code"], message: string, status: number): never {
  throw new AdapterImportError(code, message, status);
}

export interface AdapterImportRequest {
  /** Relative to the trainers directory. */
  readonly path: string;
  readonly subject: string;
  readonly trigger: string;
  readonly engineFamily: AdapterEngineFamily;
  /** The transformer it was trained on. */
  readonly baseSha256: string;
  readonly trainingRunId: string | null;
  readonly checkpointStep: number | null;
  readonly datasetSha256: string | null;
  readonly recipeSha256: string | null;
  /** When given, the file must hash to exactly this. */
  readonly expectedSha256: string | null;
}

export const ADAPTER_IMPORT_KEYS = Object.freeze([
  "path", "subject", "trigger", "engineFamily", "baseSha256",
  "trainingRunId", "checkpointStep", "datasetSha256", "recipeSha256", "expectedSha256",
]);

const SHA256 = /^[a-f0-9]{64}$/;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function optionalSha(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !SHA256.test(value)) refuse("invalid-request", `${label} must be a SHA-256 (64 lowercase hex).`, 400);
  return value;
}

/** Parse an import body. Unknown keys are refused by name. */
export function parseAdapterImportRequest(value: unknown): AdapterImportRequest {
  if (value === null || typeof value !== "object" || Array.isArray(value)) refuse("invalid-request", "The import request must be a JSON object.", 400);
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).filter((key) => !ADAPTER_IMPORT_KEYS.includes(key));
  if (unknown.length > 0) refuse("invalid-request", `An adapter import has no field for ${unknown.join(", ")}.`, 400);
  if (typeof body.path !== "string" || body.path.length === 0) refuse("invalid-request", "path must name the file, relative to the trainers directory.", 400);
  if (typeof body.subject !== "string" || body.subject.trim().length === 0 || body.subject.length > 80 || body.subject !== body.subject.trim()) {
    refuse("invalid-request", "subject must name who or what the adapter is of (1 to 80 characters, no surrounding space).", 400);
  }
  const triggerProblem = adapterTriggerProblem(body.trigger);
  if (triggerProblem) refuse("invalid-request", triggerProblem, 400);
  if (!isAdapterEngineFamily(body.engineFamily)) refuse("invalid-request", `engineFamily must be one of: ltx25-22b.`, 400);
  if (typeof body.baseSha256 !== "string" || !Object.hasOwn(LTX25_22B_TRANSFORMERS, body.baseSha256)) {
    refuse("invalid-request", `baseSha256 must be the SHA-256 of an LTX 2.5 22B transformer the cockpit pins (${Object.values(LTX25_22B_TRANSFORMERS).map((locator) => path.posix.basename(locator)).join(", ")}).`, 400);
  }
  const trainingRunId = body.trainingRunId === undefined || body.trainingRunId === null ? null : body.trainingRunId;
  if (trainingRunId !== null && (typeof trainingRunId !== "string" || !RUN_ID.test(trainingRunId))) refuse("invalid-request", "trainingRunId must be a short run name.", 400);
  const checkpointStep = body.checkpointStep === undefined || body.checkpointStep === null ? null : body.checkpointStep;
  if (checkpointStep !== null && (!Number.isSafeInteger(checkpointStep) || (checkpointStep as number) < 0)) refuse("invalid-request", "checkpointStep must be a whole number of steps.", 400);
  return Object.freeze({
    path: body.path,
    subject: body.subject as string,
    trigger: body.trigger as string,
    engineFamily: body.engineFamily,
    baseSha256: body.baseSha256,
    trainingRunId: trainingRunId as string | null,
    checkpointStep: checkpointStep as number | null,
    datasetSha256: optionalSha(body.datasetSha256, "datasetSha256"),
    recipeSha256: optionalSha(body.recipeSha256, "recipeSha256"),
    expectedSha256: optionalSha(body.expectedSha256, "expectedSha256"),
  });
}

/** The trainers directory on this machine (`COCKPIT_TRAINERS_DIR`; the Spark's `~/work/zb-studio/trainers`). */
export function adapterTrainersDir(): string {
  return path.resolve(process.env.COCKPIT_TRAINERS_DIR?.trim() || path.join(os.homedir(), "work", "zb-studio", "trainers"));
}

/** ComfyUI's models directory, as the worker's model verifier resolves it. */
export function adapterModelsDir(): string {
  return path.resolve(process.env.COMFY_MODELS_DIR ?? path.join(os.homedir(), "ComfyUI", "models"));
}

function inside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function signature(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

type Handle = Awaited<ReturnType<typeof fs.open>>;

async function hashHandle(handle: Handle, byteLength: number): Promise<string> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
  let position = 0;
  while (position < byteLength) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.byteLength, byteLength - position), position);
    if (bytesRead === 0) refuse("changed", "The file ended before its own size while it was being hashed.", 409);
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hash.digest("hex");
}

function tensorsOf(header: SafetensorsHeader): KeyMapTensors {
  return new Map([...header.tensors].map(([name, tensor]) => [name, { dtype: tensor.dtype, shape: tensor.shape }]));
}

/**
 * The points in an import between which the source file can change under it
 * (a trainer still writing, or overwriting a checkpoint of the same size):
 * after its header is read, after it is hashed, and after every check passed,
 * just before its bytes are copied. The first two are caught by comparing the
 * file's stat before the header read with its stat after the hash; the last
 * by re-hashing the bytes as they are copied.
 */
export type AdapterImportStage = "header-read" | "hashed" | "before-copy";

/** The dependencies a test replaces; production uses the real clock and the real directories. */
export interface AdapterImportDependencies {
  trainersDir(): string;
  modelsDir(): string;
  now(): Date;
  /** Called as the import passes each stage; production does nothing here, and a test changes the file. */
  reached(stage: AdapterImportStage): void | Promise<void>;
}

const DEFAULTS: AdapterImportDependencies = {
  trainersDir: adapterTrainersDir,
  modelsDir: adapterModelsDir,
  now: () => new Date(),
  reached: () => undefined,
};

async function resolveSource(relative: string, trainersDir: string): Promise<string> {
  if (relative !== relative.trim() || relative.includes("\\") || path.posix.isAbsolute(relative) || path.posix.normalize(relative) !== relative
    || relative.split("/").some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    refuse("invalid-request", "path must be a plain relative path under the trainers directory.", 400);
  }
  if (!relative.endsWith(".safetensors")) refuse("invalid-request", "An adapter is a .safetensors file.", 400);
  let root: string;
  try {
    root = await fs.realpath(trainersDir);
  } catch {
    refuse("not-found", `The trainers directory ${trainersDir} is not on this machine.`, 404);
  }
  const lexical = path.resolve(root, ...relative.split("/"));
  if (!inside(root, lexical)) refuse("invalid-request", "path escapes the trainers directory.", 400);
  let stat;
  try {
    stat = await fs.lstat(lexical);
  } catch {
    refuse("not-found", `No file ${relative} under the trainers directory.`, 404);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) refuse("invalid-request", `${relative} is not a regular file (a link is not followed).`, 400);
  const real = await fs.realpath(lexical);
  if (!inside(root, real)) refuse("invalid-request", "path resolves outside the trainers directory.", 400);
  return real;
}

interface KeyMapOutcome {
  readonly bases: readonly AdapterKeyMapBase[];
  /** The first base's reading of the LoRA's pairs (every base present agreed that every key loads). */
  readonly first: AdapterKeyMapReport;
}

/** Run the key-map check against every base this family's adapter-capable packages load that is present here. */
async function keyMapBases(engineFamily: AdapterEngineFamily, lora: KeyMapTensors, modelsDir: string): Promise<KeyMapOutcome> {
  const results: AdapterKeyMapBase[] = [];
  let first: AdapterKeyMapReport | null = null;
  const absent: string[] = [];
  for (const base of adapterKeyMapBaseLocators(engineFamily)) {
    const absolute = path.resolve(modelsDir, ...base.locator.split("/"));
    let handle: Handle;
    try {
      handle = await fs.open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch {
      absent.push(base.locator);
      continue;
    }
    let header: SafetensorsHeader;
    try {
      const stat = await handle.stat();
      /* The header read must be the pinned file's: a file of another size at that name is not the transformer the forks load. */
      if (stat.size !== base.byteLength) {
        refuse("key-map", `The file at ${base.locator} is ${stat.size} bytes; the forks' manifest pins ${base.byteLength} there, so its header is not the transformer's and the key-map check cannot run on it.`, 409);
      }
      header = await readSafetensorsHeader(handle, stat.size);
    } catch (error) {
      if (error instanceof AdapterImportError) throw error;
      refuse("key-map", `The base ${base.locator} has no readable safetensors header, so the key-map check cannot run: ${error instanceof Error ? error.message : String(error)}`, 409);
    } finally {
      await handle.close();
    }
    const report = adapterKeyMapCheck(lora, tensorsOf(header));
    if (report.refusal) refuse("key-map", `Against ${base.locator}: ${report.refusal}`, 422);
    first ??= report;
    results.push(Object.freeze({
      pinnedSha256: base.sha256,
      locator: base.locator,
      byteLength: base.byteLength,
      headerLength: header.headerLength,
      loraKeys: report.loraKeys,
      loadedKeys: report.loadedKeys,
      notLoaded: report.notLoaded.length,
      targets: report.targets,
    }));
  }
  if (!first) {
    refuse("no-base", `None of the transformers this adapter would run on is under the models directory (${absent.join(", ")}), so its keys cannot be checked; nothing is registered unchecked.`, 409);
  }
  return { bases: Object.freeze(results), first };
}

/** Copy the opened source to its content-addressed locator, verified, never overwriting other bytes. */
async function placeContentAddressed(source: Handle, byteLength: number, sha256: string, modelsDir: string): Promise<void> {
  const folder = path.join(modelsDir, "loras", ADAPTER_LORAS_SUBFOLDER);
  const target = path.join(modelsDir, ...adapterLocator(sha256).split("/"));
  await fs.mkdir(folder, { recursive: true });
  const existing = await fs.lstat(target).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile() || existing.nlink !== 1 || existing.size !== byteLength) {
      refuse("conflict", `${adapterLocator(sha256)} already exists and is not a single-link copy of these ${byteLength} bytes; it is left untouched for a person to look at.`, 409);
    }
    const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (await hashHandle(handle, byteLength) !== sha256) {
        refuse("conflict", `${adapterLocator(sha256)} already exists and does not hash to its own name; it is left untouched for a person to look at.`, 409);
      }
    } finally {
      await handle.close();
    }
    return;
  }
  const partial = path.join(folder, `.${sha256}.${randomUUID()}.partial`);
  const out = await fs.open(partial, "wx", 0o644);
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
    let position = 0;
    while (position < byteLength) {
      const { bytesRead } = await source.read(buffer, 0, Math.min(buffer.byteLength, byteLength - position), position);
      if (bytesRead === 0) refuse("changed", "The file shrank while it was being copied.", 409);
      hash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await out.write(buffer, written, bytesRead - written, position + written);
        written += bytesWritten;
      }
      position += bytesRead;
    }
    await out.sync();
    await out.close();
    if (hash.digest("hex") !== sha256) refuse("changed", "The bytes copied are not the bytes hashed; the file changed while it was being imported.", 409);
    await fs.chmod(partial, 0o444);
    await fs.rename(partial, target);
  } catch (error) {
    await out.close().catch(() => undefined);
    await fs.rm(partial, { force: true }).catch(() => undefined);
    throw error;
  }
}

const METADATA_CUT = 400;

export interface AdapterImportResult {
  readonly adapter: AdapterRecord;
  readonly alreadyRegistered: boolean;
}

export async function importAdapter(
  request: AdapterImportRequest,
  overrides: Partial<AdapterImportDependencies> = {},
): Promise<AdapterImportResult> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const sourcePath = await resolveSource(request.path, dependencies.trainersDir());
  const handle = await fs.open(sourcePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) refuse("invalid-request", `${request.path} is not a regular file.`, 400);
    const byteLength = Number(before.size);
    let header: SafetensorsHeader;
    try {
      header = await readSafetensorsHeader(handle, byteLength, { checkData: true });
    } catch (error) {
      if (error instanceof SafetensorsHeaderError) refuse("not-a-safetensors", `${request.path} is not a well-formed safetensors file: ${error.message}`, 422);
      throw error;
    }
    if (header.tensors.size === 0) refuse("not-a-safetensors", `${request.path} holds no tensors.`, 422);
    await dependencies.reached("header-read");
    const sha256 = await hashHandle(handle, byteLength);
    await dependencies.reached("hashed");
    const after = await handle.stat({ bigint: true });
    if (signature(before) !== signature(after)) refuse("changed", `${request.path} changed while it was being read; nothing was registered.`, 409);
    if (request.expectedSha256 && request.expectedSha256 !== sha256) {
      refuse("hash-mismatch", `${request.path} hashes to ${sha256}, not the ${request.expectedSha256} the request names; nothing was registered.`, 409);
    }

    const existing = readAdapter(sha256);
    if (existing) {
      if (existing.subject !== request.subject || existing.trigger !== request.trigger || existing.engineFamily !== request.engineFamily || existing.baseSha256 !== request.baseSha256) {
        refuse(
          "conflict",
          `These bytes are already registered as ${existing.subject}'s adapter (trigger "${existing.trigger}", trained on ${existing.baseSha256.slice(0, 12)}); an adapter's subject, trigger and base belong to its bytes.`,
          409,
        );
      }
      return { adapter: existing, alreadyRegistered: true };
    }

    const lora = tensorsOf(header);
    const modelsDir = dependencies.modelsDir();
    const { bases, first: facts } = await keyMapBases(request.engineFamily, lora, modelsDir);
    await dependencies.reached("before-copy");
    await placeContentAddressed(handle, byteLength, sha256, modelsDir);
    const at = dependencies.now().toISOString();
    const record: AdapterRecord = Object.freeze({
      sha256,
      byteLength,
      locator: adapterLocator(sha256),
      subject: request.subject,
      engineFamily: request.engineFamily,
      baseSha256: request.baseSha256,
      trigger: request.trigger,
      licence: ADAPTER_FAMILY_LICENCE[request.engineFamily],
      state: "candidate" as const,
      stateReason: "imported",
      stateChangedAt: at,
      provenance: Object.freeze({
        path: request.path,
        trainingRunId: request.trainingRunId,
        checkpointStep: request.checkpointStep,
        datasetSha256: request.datasetSha256,
        recipeSha256: request.recipeSha256,
      }),
      header: Object.freeze({
        headerLength: header.headerLength,
        tensors: header.tensors.size,
        ranks: facts.ranks,
        dtypes: facts.dtypes,
        targets: facts.targets,
        audioTargets: facts.audioTargets,
        metadata: Object.freeze(Object.fromEntries(Object.entries(header.metadata).map(([key, text]) => [key, text.length > METADATA_CUT ? `${text.slice(0, METADATA_CUT)}…` : text]))),
      }),
      keyMap: Object.freeze({ source: COMFY_LORA_KEYMAP_SOURCE, bases }),
      importedAt: at,
    });
    try {
      insertAdapter(record);
    } catch (error) {
      const raced = readAdapter(sha256);
      if (raced) return { adapter: raced, alreadyRegistered: true };
      refuse("internal", `The adapter's bytes are in place but its registry row could not be written: ${error instanceof Error ? error.message : String(error)}`, 500);
    }
    return { adapter: readAdapter(sha256) ?? record, alreadyRegistered: false };
  } finally {
    await handle.close();
  }
}
