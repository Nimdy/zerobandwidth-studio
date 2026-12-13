import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { cockpitDbPath } from "@/lib/server/sqlite";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { execCockpitPython } from "@/lib/qa/cockpit-python";
import { itemSourcePath } from "@/lib/training/training-materialize-server";
import { trainingRecipe } from "@/lib/training/training-recipes";
import { readTrainingSet } from "@/lib/training/training-set-store";
import {
  TRAINING_AUDIT_TRANSFORM, parseTrainingSetAudit, parseTrainingSetAuditBatch,
  type TrainingSetAudit, type TrainingSetAuditEnvelope, type TrainingSetAuditItem,
} from "@/lib/training/training-set-audit";

/** Explicit CPU inspection only. No Run folder, ledger job, trainer, or Start guard. */
const SHA = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const REPORT_LIMIT = 4 * 1024 * 1024;
const IMAGE_LIMIT = 20 * 1024 * 1024;
const MAX_ITEMS = 200;
const ACTIVE_KEY = Symbol.for("cockpit.training-set-audit.active");
const globals = globalThis as unknown as { [ACTIVE_KEY]?: boolean };

export class TrainingSetAuditError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 400, code = "training-set-audit") {
    super(message);
    this.name = "TrainingSetAuditError";
    this.status = status;
    this.code = code;
  }
}

export type FrozenTrainingSetAudit =
  | { readonly status: "not-run"; readonly auditSha256: null }
  | { readonly status: "unavailable"; readonly auditSha256: string | null; readonly reason: string }
  | { readonly status: "current" | "stale"; readonly auditSha256: string; readonly report: TrainingSetAudit };

function cacheRoot(): string {
  return path.join(path.dirname(cockpitDbPath()), "training-set-audits");
}
function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}
function requireSetId(setId: string): void {
  if (!UUID.test(setId)) throw new TrainingSetAuditError("No such training set.", 404, "training-set-missing");
}

/** Bounded regular files only; even a symlink with matching bytes is not a cache artifact. */
async function readCacheFile(relative: string, limit: number): Promise<Buffer> {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).some((part) => !part || part === "." || part === "..")) {
    throw new TrainingSetAuditError("The audit cache path is invalid.", 409, "training-audit-conflict");
  }
  const root = path.resolve(cacheRoot());
  const target = path.join(root, relative);
  const [realRoot, realTarget] = await Promise.all([fs.realpath(root), fs.realpath(target)]);
  if (realRoot !== root || realTarget !== target) throw new TrainingSetAuditError("The audit cache contains a redirected path.", 409, "training-audit-conflict");
  const named = await fs.lstat(target, { bigint: true });
  if (!named.isFile() || named.nlink !== BigInt(1) || named.size > BigInt(limit)) throw new TrainingSetAuditError("The audit cache file is invalid or too large.", 409, "training-audit-conflict");
  const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.ino !== named.ino || before.dev !== named.dev || before.nlink !== BigInt(1) || before.size > BigInt(limit)) throw new TrainingSetAuditError("The audit cache file is invalid or too large.", 409, "training-audit-conflict");
    // At most the initial bounded length plus one sentinel byte, even if a writer grows it.
    const buffer = Buffer.alloc(Number(before.size) + 1);
    let used = 0;
    while (used < buffer.length) {
      const next = await handle.read(buffer, used, buffer.length - used, used);
      if (next.bytesRead === 0) break;
      used += next.bytesRead;
    }
    const bytes = buffer.subarray(0, used);
    const after = await handle.stat({ bigint: true });
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || BigInt(bytes.length) !== after.size) {
      throw new TrainingSetAuditError("The audit cache file changed while being read.", 409, "training-audit-conflict");
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

async function readReport(setId: string, sha256: string): Promise<TrainingSetAudit> {
  requireSetId(setId);
  if (!SHA.test(sha256)) throw new TrainingSetAuditError("An audit is named by its SHA-256.", 400, "training-audit-sha");
  let bytes: Buffer;
  try { bytes = await readCacheFile(`${sha256}/audit.json`, REPORT_LIMIT); }
  catch (error) {
    if (missing(error)) throw new TrainingSetAuditError("That saved inspection is no longer available.", 404, "training-audit-missing");
    throw error;
  }
  if (digest(bytes) !== sha256) throw new TrainingSetAuditError("The saved inspection no longer matches its SHA-256.", 409, "training-audit-conflict");
  let audit: TrainingSetAudit;
  try { audit = parseTrainingSetAudit(JSON.parse(bytes.toString("utf8"))); }
  catch { throw new TrainingSetAuditError("The saved inspection has an invalid report.", 409, "training-audit-conflict"); }
  if (audit.setId !== setId) throw new TrainingSetAuditError("That inspection belongs to a different set.", 404, "training-audit-missing");
  return audit;
}

/** Current recipe evidence is a read projection, never part of the immutable cached report. */
function auditEnvelope(audit: TrainingSetAudit | null, auditSha256: string | null): TrainingSetAuditEnvelope {
  const currentRecipe = audit ? trainingRecipe(audit.recipeId) : null;
  return { audit, auditSha256, currentRecipeDigest: currentRecipe ? stableJsonSha256(currentRecipe) : null };
}

/** Latest is a tiny atomic per-set pointer. GET does not mkdir, inspect sources, or run Python. */
export async function readTrainingSetAudit(setId: string, requestedSha?: string | null): Promise<TrainingSetAuditEnvelope> {
  requireSetId(setId);
  if (requestedSha !== undefined && requestedSha !== null) {
    return auditEnvelope(await readReport(setId, requestedSha), requestedSha);
  }
  if (!readTrainingSet(setId)) throw new TrainingSetAuditError("No such training set.", 404, "training-set-missing");
  let bytes: Buffer;
  try { bytes = await readCacheFile(`latest/${setId}.json`, 1024); }
  catch (error) {
    if (missing(error)) return auditEnvelope(null, null);
    throw error;
  }
  let pointer: { setId?: unknown; auditSha256?: unknown };
  try { pointer = JSON.parse(bytes.toString("utf8")); }
  catch { throw new TrainingSetAuditError("The latest inspection pointer is unreadable.", 409, "training-audit-conflict"); }
  if (pointer?.setId !== setId || typeof pointer.auditSha256 !== "string" || !SHA.test(pointer.auditSha256)) {
    throw new TrainingSetAuditError("The latest inspection pointer is invalid.", 409, "training-audit-conflict");
  }
  return auditEnvelope(await readReport(setId, pointer.auditSha256), pointer.auditSha256);
}

/** Freeze what the artist saw; absence, drift or a lost cache never refuses Start. */
export async function readFrozenTrainingSetAudit(requestedSha: unknown, setId: string, setDigest: string, recipeDigest: string): Promise<FrozenTrainingSetAudit> {
  if (requestedSha === undefined || requestedSha === null) return { status: "not-run", auditSha256: null };
  if (typeof requestedSha !== "string" || !SHA.test(requestedSha)) return { status: "unavailable", auditSha256: null, reason: "The selected inspection digest is invalid." };
  try {
    const report = await readReport(setId, requestedSha);
    return {
      status: report.setDigest === setDigest && report.recipeDigest === recipeDigest ? "current" : "stale",
      auditSha256: requestedSha, report,
    };
  } catch (error) {
    return { status: "unavailable", auditSha256: requestedSha, reason: error instanceof Error ? error.message : "The selected inspection could not be read." };
  }
}

async function artifactBytes(folder: string, item: TrainingSetAuditItem): Promise<Buffer> {
  const artifact = item.artifact;
  if (!artifact || !/^[a-zA-Z0-9_-]+\.png$/.test(artifact.file)) throw new TrainingSetAuditError("No trainer-size picture was produced for this item.", 404, "training-audit-image-missing");
  const bytes = await readCacheFile(`${folder}/${artifact.file}`, IMAGE_LIMIT);
  if (bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256 || bytes.length < 33
    || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || bytes.toString("ascii", 12, 16) !== "IHDR"
    || bytes.readUInt32BE(16) !== artifact.width || bytes.readUInt32BE(20) !== artifact.height) {
    throw new TrainingSetAuditError("The trainer-size picture no longer matches its inspection.", 409, "training-audit-conflict");
  }
  return bytes;
}

export async function readTrainingSetAuditImage(setId: string, sha256: string, itemId: string): Promise<{ bytes: Buffer; sha256: string }> {
  const audit = await readReport(setId, sha256);
  if (!UUID.test(itemId)) throw new TrainingSetAuditError("No such inspected item.", 404, "training-audit-image-missing");
  const item = audit.items.find((entry) => entry.itemId === itemId);
  if (!item?.artifact) throw new TrainingSetAuditError("No trainer-size picture was produced for this item.", 404, "training-audit-image-missing");
  try { return { bytes: await artifactBytes(sha256, item), sha256: item.artifact.sha256 }; }
  catch (error) {
    if (missing(error)) throw new TrainingSetAuditError("That trainer-size picture is no longer available.", 404, "training-audit-image-missing");
    throw error;
  }
}

async function createCacheDirectory(directory: string): Promise<void> {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (await fs.realpath(directory) !== path.resolve(directory)) throw new TrainingSetAuditError("The audit cache directory is redirected.", 409, "training-audit-conflict");
}

export async function inspectTrainingSetFromRequest(setId: string, body: unknown): Promise<TrainingSetAuditEnvelope> {
  requireSetId(setId);
  const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  if (Object.keys(input).some((key) => key !== "recipeId" && key !== "expectedSetDigest")) throw new TrainingSetAuditError("Inspect accepts a recipe and the set digest only.");
  const recipe = trainingRecipe(input.recipeId);
  if (!recipe) throw new TrainingSetAuditError("Pick a known training recipe before inspecting the set.");
  if (recipe.backend !== "ai-toolkit" || recipe.resolution === null) {
    throw new TrainingSetAuditError(`Inspect shows what ai-toolkit's bucket crop does to each item. ${recipe.label} trains with Lightricks' trainer, whose crop the inspector does not reproduce yet, so inspect with an ai-toolkit recipe.`, 400, "training-audit-recipe");
  }
  const set = readTrainingSet(setId);
  if (!set) throw new TrainingSetAuditError("No such training set.", 404, "training-set-missing");
  if (input.expectedSetDigest !== set.digest) throw new TrainingSetAuditError("The set changed since it was shown. Reload it before inspecting.", 409, "training-audit-stale");
  if (!set.items.length || set.items.length > MAX_ITEMS) throw new TrainingSetAuditError(`Inspect accepts 1–${MAX_ITEMS} items at a time.`);
  if (globals[ACTIVE_KEY]) throw new TrainingSetAuditError("Another set inspection is still running. Try Inspect again after it finishes.", 409, "training-audit-busy");
  globals[ACTIVE_KEY] = true;
  let stage: string | null = null;
  try {
    // Reuse the trainer's source owner, including Lab receipt/input-store hashes.
    const items: Array<Pick<TrainingSetAuditItem, "itemId" | "position" | "kind" | "role" | "bytesSha256"> & { path: string }> = [];
    const sourceFailures = new Map<string, TrainingSetAuditItem>();
    for (const item of set.items) {
      let sourcePath: string;
      try { sourcePath = await itemSourcePath(item); }
      catch {
        sourceFailures.set(item.itemId, {
          itemId: item.itemId, position: item.position, kind: item.kind, role: item.role,
          bytesSha256: item.bytesSha256, status: "source-conflict", sourceSize: null,
          bucket: null, resize: null, crop: null, artifact: null, faces: [],
          reason: "The source owner could not verify the item’s recorded bytes. Its file is missing, changed, or no longer matches its receipt.",
        });
        continue;
      }
      items.push({ itemId: item.itemId, position: item.position, kind: item.kind, role: item.role, bytesSha256: item.bytesSha256, path: sourcePath });
    }
    const worker = path.join(process.cwd(), "lib", "qa", "training_set_audit.py");
    const workerSha256 = digest(await fs.readFile(worker));
    const root = cacheRoot();
    await createCacheDirectory(root);
    stage = await fs.mkdtemp(path.join(root, ".pending-"));
    const requestPath = path.join(stage, "request.json");
    await fs.writeFile(requestPath, JSON.stringify({ version: 1, resolution: recipe.resolution, divisibility: 32, outputDir: stage, items }), { flag: "wx", mode: 0o600 });
    let stdout: string;
    try {
      ({ stdout } = await execCockpitPython([worker, requestPath], { niceness: 10, timeout: 300_000, maxBuffer: REPORT_LIMIT }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new TrainingSetAuditError(`Set inspection could not finish on the CPU: ${message.slice(0, 800)}`, 503, "training-audit-unavailable");
    }
    if (digest(await fs.readFile(worker)) !== workerSha256) throw new TrainingSetAuditError("The inspection script changed while running; inspect again.", 409, "training-audit-conflict");
    let batch: ReturnType<typeof parseTrainingSetAuditBatch>;
    try { batch = parseTrainingSetAuditBatch(JSON.parse(stdout)); }
    catch { throw new TrainingSetAuditError("The CPU inspector returned an invalid report.", 502, "training-audit-output"); }
    // Faces are not measured since 2026-12-06 (InsightFace removed, §8dz): a new report never claims a face instrument.
    if (batch.instrument.status !== "not-requested" || batch.items.some((item) => item.status === "measured" || item.status === "no-face")) {
      throw new TrainingSetAuditError("The CPU inspector reported face measurements, which the Studio no longer makes.", 502, "training-audit-output");
    }
    if (batch.transform.resolution !== recipe.resolution || batch.transform.divisibility !== 32
      || batch.transform.id !== TRAINING_AUDIT_TRANSFORM.id
      || batch.transform.trainerCommit !== TRAINING_AUDIT_TRANSFORM.trainerCommit
      || batch.transform.bucketScriptSha256 !== TRAINING_AUDIT_TRANSFORM.bucketScriptSha256) {
      throw new TrainingSetAuditError("The CPU inspector used a different trainer transform than this recipe's pinned audit.", 502, "training-audit-output");
    }
    if (batch.items.length !== items.length || batch.items.some((item, index) => {
      const expected = items[index];
      return item.itemId !== expected.itemId || item.position !== expected.position || item.kind !== expected.kind || item.role !== expected.role || item.bytesSha256 !== expected.bytesSha256;
    })) throw new TrainingSetAuditError("The CPU inspector did not report the exact ordered items requested.", 502, "training-audit-output");
    const measured = new Map(batch.items.map((item) => [item.itemId, item]));
    batch = parseTrainingSetAuditBatch({
      ...batch, status: sourceFailures.size ? "partial" : batch.status,
      items: set.items.map((item) => sourceFailures.get(item.itemId) ?? measured.get(item.itemId)),
    });
    if (readTrainingSet(setId)?.digest !== set.digest) throw new TrainingSetAuditError("The set changed during inspection. Inspect the current set again.", 409, "training-audit-stale");
    const usedFiles = new Set<string>();
    for (const item of batch.items) {
      if (!item.artifact) continue;
      if (usedFiles.has(item.artifact.file)) throw new TrainingSetAuditError("The CPU inspector reused an image path.", 502, "training-audit-output");
      usedFiles.add(item.artifact.file);
      await artifactBytes(path.basename(stage), item);
    }
    await fs.unlink(requestPath); // absolute source paths never enter the published report/cache.
    const audit = parseTrainingSetAudit({ ...batch, setId, setDigest: set.digest, recipeId: recipe.id, recipeDigest: stableJsonSha256(recipe), createdAt: new Date().toISOString(), workerSha256 });
    const bytes = Buffer.from(`${JSON.stringify(audit)}\n`);
    if (bytes.length > REPORT_LIMIT) throw new TrainingSetAuditError("The inspection report is too large.", 502, "training-audit-output");
    const auditSha256 = digest(bytes);
    await fs.writeFile(path.join(stage, "audit.json"), bytes, { flag: "wx", mode: 0o600 });
    // The report includes its timestamp, so each explicit inspection has its own immutable identity.
    // rename refuses an existing nonempty directory rather than replacing an old inspection.
    await fs.rename(stage, path.join(root, auditSha256));
    stage = null;
    const latest = path.join(root, "latest");
    await createCacheDirectory(latest);
    const pointer = path.join(latest, `.${setId}-${randomUUID()}.json`);
    try {
      await fs.writeFile(pointer, JSON.stringify({ setId, auditSha256 }), { flag: "wx", mode: 0o600 });
      await fs.rename(pointer, path.join(latest, `${setId}.json`));
    } finally { await fs.unlink(pointer).catch(() => undefined); }
    return auditEnvelope(audit, auditSha256);
  } finally {
    if (stage) await fs.rm(stage, { recursive: true, force: true });
    globals[ACTIVE_KEY] = false;
  }
}

export function trainingSetAuditErrorResponse(error: unknown): { status: number; body: { error: string; code: string } } {
  if (error instanceof TrainingSetAuditError) return { status: error.status, body: { error: error.message, code: error.code } };
  return { status: 500, body: { error: "The set inspection could not be read or saved.", code: "training-set-audit" } };
}
