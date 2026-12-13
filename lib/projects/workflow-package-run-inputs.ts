import "server-only";

import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { INPUT_DIR } from "@/lib/comfy/comfy-io";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  planWorkflowPackageRunInputLocator,
  WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  isWorkflowPackageRunInputPath,
} from "@/lib/comfy/workflow-run-input-namespace";
import type { ComfyRef } from "@/lib/projects/types";
import {
  verifyGenerationReceiptEventRecord,
  type GenerationReceiptEventRecord,
} from "@/lib/receipts/integrity";
import type { GenerationReceiptEvent } from "@/lib/receipts/types";
import { cockpitDb } from "@/lib/server/sqlite";

const SHA256 = /^[a-f0-9]{64}$/;
const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MEDIA_KIND = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RUN_INPUT_FILENAME = /^(.+)-([0-9]+)-([a-f0-9]{64})\.([a-z0-9]{1,12})$/;
const TERMINAL_JOB_STATES = new Set(["succeeded", "failed", "stopped"]);
const POSITIVE_TERMINAL_FAILURE_KINDS = new Set([
  "execution-failed",
  "submitted-mismatch",
  "executed-mismatch",
]);

export type WorkflowPackageRunInputState =
  | "ready"
  | "retained"
  | "deleting"
  | "deleted"
  | "quarantined";

export interface WorkflowPackageRunInputIdentity {
  readonly runId: string;
  readonly role: string;
  readonly ordinal: number;
}

export interface WorkflowPackageRunInputPrepared
  extends WorkflowPackageRunInputIdentity {
  readonly mediaKind: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly filename: string;
  readonly subfolder: string;
  readonly relativePath: string;
  readonly locator: ComfyRef;
}

export interface WorkflowPackageRunInputRecord
  extends WorkflowPackageRunInputPrepared {
  readonly receiptEventId: string;
  readonly state: WorkflowPackageRunInputState;
  readonly createdAt: string;
  readonly readyAt: string;
  readonly retainedAt: string | null;
  readonly terminalHistoryEventId: string | null;
  readonly terminalHistoryAt: string | null;
  readonly deletingAt: string | null;
  readonly deletedAt: string | null;
  readonly quarantinedAt: string | null;
  readonly quarantineReason: string | null;
  readonly updatedAt: string;
}

export interface DiscardUnregisteredWorkflowPackageRunInputResult {
  readonly outcome: "discarded" | "durable-owner-exists";
}

interface WorkflowPackageRunInputRow {
  run_id: string;
  role: string;
  ordinal: number;
  media_kind: string;
  receipt_event_id: string;
  artifact_sha256: string;
  byte_length: number;
  extension: string;
  filename: string;
  subfolder: string;
  relative_path: string;
  state: WorkflowPackageRunInputState;
  created_at: string;
  ready_at: string;
  retained_at: string | null;
  terminal_history_event_id: string | null;
  terminal_history_at: string | null;
  deleting_at: string | null;
  deleted_at: string | null;
  quarantined_at: string | null;
  quarantine_reason: string | null;
  updated_at: string;
}

interface ExactFileIdentity {
  sha256: string;
  byteLength: number;
  dev: number;
  ino: number;
}

export interface WorkflowPackageRunInputCleanupResult {
  readonly outcome:
    | "deleted"
    | "already-deleted"
    | "not-eligible"
    | "quarantined";
  readonly input: WorkflowPackageRunInputRecord;
}

export interface WorkflowPackageRunInputReconcileSummary {
  readonly examined: number;
  readonly verified: number;
  readonly deleted: number;
  readonly quarantined: number;
  readonly notEligible: number;
  readonly errors: readonly string[];
}

function requiredRunId(value: string): string {
  if (typeof value !== "string" || !CANONICAL_UUID_V4.test(value)) {
    throw new Error("Workflow Package Run input runId must be a canonical lowercase UUID v4.");
  }
  return value;
}

function requiredMediaKind(value: string): string {
  if (typeof value !== "string" || !MEDIA_KIND.test(value)) {
    throw new Error("Workflow Package Run input mediaKind must be a lowercase kebab-case id.");
  }
  return value;
}

function requiredRole(value: string): string {
  if (typeof value !== "string" || !ROLE.test(value)) {
    throw new Error("Workflow Package Run input role must be a lowercase kebab-case id.");
  }
  return value;
}

function requiredOrdinal(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Workflow Package Run input ordinal must be a non-negative safe integer.");
  }
  return value;
}

function requiredSha256(value: string): string {
  if (typeof value !== "string" || !SHA256.test(value)) {
    throw new Error("Workflow Package Run input SHA-256 must be lowercase and complete.");
  }
  return value;
}

function requiredByteLength(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Workflow Package Run input byte length must be a positive safe integer.");
  }
  return value;
}

function recordedAt(value?: string): string {
  if (value === undefined) return new Date().toISOString();
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error("Workflow Package Run input timestamp must be ISO-compatible text.");
  }
  return value;
}

function normalizedIdentity(
  input: WorkflowPackageRunInputIdentity,
): WorkflowPackageRunInputIdentity {
  return {
    runId: requiredRunId(input.runId),
    role: requiredRole(input.role),
    ordinal: requiredOrdinal(input.ordinal),
  };
}

export { isWorkflowPackageRunInputPath };

export function workflowPackageRunInputAbsolutePath(input: {
  readonly runId: string;
  readonly role: string;
  readonly ordinal: number;
  readonly sha256: string;
  readonly extension: string;
}): string {
  const plan = planWorkflowPackageRunInputLocator(input);
  return path.join(INPUT_DIR, ...plan.relativePath.split("/"));
}

function requireRealDirectory(
  stat: { isDirectory(): boolean; isSymbolicLink(): boolean },
  label: string,
): void {
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`${label} must be a real directory, not a symbolic link or non-directory.`);
  }
}

async function assertRunDirectoryContained(runId: string): Promise<string> {
  const namespaceDirectory = path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE);
  const runDirectory = path.join(namespaceDirectory, requiredRunId(runId));
  const [inputStat, namespaceStat, runStat] = await Promise.all([
    fs.lstat(INPUT_DIR),
    fs.lstat(namespaceDirectory),
    fs.lstat(runDirectory),
  ]);
  requireRealDirectory(inputStat, "ComfyUI input root");
  requireRealDirectory(namespaceStat, "Workflow Package Run-input namespace");
  requireRealDirectory(runStat, "Workflow Package Run-input directory");
  const [inputReal, namespaceReal, runReal] = await Promise.all([
    fs.realpath(INPUT_DIR),
    fs.realpath(namespaceDirectory),
    fs.realpath(runDirectory),
  ]);
  if (
    namespaceReal !== path.join(inputReal, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE)
    || runReal !== path.join(namespaceReal, runId)
  ) {
    throw new Error(
      "Workflow Package Run-input directory resolves outside its configured namespace.",
    );
  }
  return runDirectory;
}

function assertRunDirectoryContainedSync(runId: string): string {
  const namespaceDirectory = path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE);
  const runDirectory = path.join(namespaceDirectory, requiredRunId(runId));
  requireRealDirectory(lstatSync(INPUT_DIR), "ComfyUI input root");
  requireRealDirectory(
    lstatSync(namespaceDirectory),
    "Workflow Package Run-input namespace",
  );
  requireRealDirectory(
    lstatSync(runDirectory),
    "Workflow Package Run-input directory",
  );
  const inputReal = realpathSync(INPUT_DIR);
  const namespaceReal = realpathSync(namespaceDirectory);
  const runReal = realpathSync(runDirectory);
  if (
    namespaceReal !== path.join(inputReal, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE)
    || runReal !== path.join(namespaceReal, runId)
  ) {
    throw new Error(
      "Workflow Package Run-input directory resolves outside its configured namespace.",
    );
  }
  return runDirectory;
}

async function ensureRegularDirectory(directory: string, label: string): Promise<void> {
  try {
    const stat = await fs.lstat(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`${label} must be a real directory, not a symbolic link or non-directory.`);
    }
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    await fs.mkdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const created = await fs.lstat(directory);
  if (created.isSymbolicLink() || !created.isDirectory()) {
    throw new Error(`${label} must be a real directory, not a symbolic link or non-directory.`);
  }
}

async function ensureRunDirectory(runId: string): Promise<string> {
  await fs.mkdir(path.dirname(INPUT_DIR), { recursive: true });
  try {
    await ensureRegularDirectory(INPUT_DIR, "ComfyUI input root");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await fs.mkdir(INPUT_DIR, { recursive: true });
    await ensureRegularDirectory(INPUT_DIR, "ComfyUI input root");
  }
  const namespaceDirectory = path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE);
  await ensureRegularDirectory(namespaceDirectory, "Workflow Package Run-input namespace");
  const runDirectory = path.join(namespaceDirectory, runId);
  await ensureRegularDirectory(runDirectory, "Workflow Package Run-input directory");
  await assertRunDirectoryContained(runId);
  return runDirectory;
}

function bindingFilename(role: string, ordinal: number): string {
  return `.${role}-${ordinal}.binding.json`;
}

function bindingPath(
  runDirectory: string,
  prepared: Pick<WorkflowPackageRunInputPrepared, "role" | "ordinal">,
): string {
  return path.join(runDirectory, bindingFilename(prepared.role, prepared.ordinal));
}

function bindingJson(prepared: Pick<
  WorkflowPackageRunInputPrepared,
  "runId" | "role" | "ordinal" | "mediaKind" | "sha256" | "byteLength" | "extension" | "filename"
>): string {
  return JSON.stringify({
    schemaVersion: 1,
    runId: prepared.runId,
    role: prepared.role,
    ordinal: prepared.ordinal,
    mediaKind: prepared.mediaKind,
    sha256: prepared.sha256,
    byteLength: prepared.byteLength,
    extension: prepared.extension,
    filename: prepared.filename,
  });
}

async function readRegularFileNoFollow(
  file: string,
  label: string,
  makeReadonly = false,
): Promise<Buffer> {
  const fileLstat = await fs.lstat(file);
  requireSingleRegularFile(fileLstat, label);
  const handle = await fs.open(
    file,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
  );
  try {
    const before = await handle.stat();
    requireSingleRegularFile(before, label);
    if (before.dev !== fileLstat.dev || before.ino !== fileLstat.ino) {
      throw new Error(`${label} changed before it was opened.`);
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    requireSingleRegularFile(after, label);
    const current = await fs.lstat(file);
    requireSingleRegularFile(current, label);
    if (
      !sameOpenFile(before, after)
      || current.dev !== after.dev
      || current.ino !== after.ino
    ) {
      throw new Error(`${label} changed while being read.`);
    }
    if (makeReadonly && (after.mode & 0o777) !== 0o444) await handle.chmod(0o444);
    return bytes;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function readRegularFileNoFollowSync(file: string, label: string): Buffer {
  const fileLstat = lstatSync(file);
  requireSingleRegularFile(fileLstat, label);
  const descriptor = openSync(
    file,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
  );
  try {
    const before = fstatSync(descriptor);
    requireSingleRegularFile(before, label);
    if (before.dev !== fileLstat.dev || before.ino !== fileLstat.ino) {
      throw new Error(`${label} changed before it was opened.`);
    }
    const chunks: Buffer[] = [];
    const buffer = Buffer.allocUnsafe(4096);
    let position = 0;
    while (true) {
      const bytesRead = readSync(descriptor, buffer, 0, buffer.byteLength, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = fstatSync(descriptor);
    requireSingleRegularFile(after, label);
    const current = lstatSync(file);
    requireSingleRegularFile(current, label);
    if (
      !sameOpenFile(before, after)
      || current.dev !== after.dev
      || current.ino !== after.ino
    ) {
      throw new Error(`${label} changed while being read.`);
    }
    return Buffer.concat(chunks);
  } finally {
    closeSync(descriptor);
  }
}

function requireSingleRegularFile(
  stat: {
    dev: number;
    ino: number;
    nlink: number;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  },
  label: string,
): void {
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`${label} is not a regular file or is a symbolic link.`);
  }
  if (stat.nlink !== 1) {
    throw new Error(`${label} must have one link and no hardlink aliases.`);
  }
}

async function assertBindingClaimExact(
  runDirectory: string,
  prepared: WorkflowPackageRunInputPrepared,
): Promise<void> {
  const contained = await assertRunDirectoryContained(prepared.runId);
  if (path.resolve(runDirectory) !== path.resolve(contained)) {
    throw new Error("Workflow Package Run input binding path is outside its Run directory.");
  }
  const actual = await readRegularFileNoFollow(
    bindingPath(runDirectory, prepared),
    "Workflow Package Run input binding claim",
    true,
  );
  if (!actual.equals(Buffer.from(bindingJson(prepared)))) {
    throw new Error("Workflow Package Run input binding claim differs from immutable identity.");
  }
}

function assertBindingClaimExactSync(
  runDirectory: string,
  prepared: WorkflowPackageRunInputPrepared,
): void {
  const contained = assertRunDirectoryContainedSync(prepared.runId);
  if (path.resolve(runDirectory) !== path.resolve(contained)) {
    throw new Error("Workflow Package Run input binding path is outside its Run directory.");
  }
  const actual = readRegularFileNoFollowSync(
    bindingPath(runDirectory, prepared),
    "Workflow Package Run input binding claim",
  );
  if (!actual.equals(Buffer.from(bindingJson(prepared)))) {
    throw new Error("Workflow Package Run input binding claim differs from immutable identity.");
  }
}

async function assertNoCompetingBindingFile(
  runDirectory: string,
  prepared: Pick<
    WorkflowPackageRunInputPrepared,
    "runId" | "role" | "ordinal" | "filename"
  >,
): Promise<void> {
  const contained = await assertRunDirectoryContained(prepared.runId);
  if (path.resolve(runDirectory) !== path.resolve(contained)) {
    throw new Error("Workflow Package Run input binding path is outside its Run directory.");
  }
  const competing = (await fs.readdir(runDirectory)).find(
    (name) => {
      if (name === prepared.filename) return false;
      const match = RUN_INPUT_FILENAME.exec(name);
      return match !== null
        && match[1] === prepared.role
        && Number(match[2]) === prepared.ordinal;
    },
  );
  if (competing) {
    throw new Error(
      `Workflow Package Run input binding already owns ${prepared.role}/${prepared.ordinal}; immutable binding conflict.`,
    );
  }
}

async function bindingClaimHasPublishingTemporary(
  runDirectory: string,
  prepared: Pick<WorkflowPackageRunInputPrepared, "role" | "ordinal">,
  claimPath: string,
): Promise<boolean> {
  let claim: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    claim = await fs.lstat(claimPath);
  } catch {
    return false;
  }
  const prefix = `.${prepared.role}-${prepared.ordinal}.`;
  const candidates = (await fs.readdir(runDirectory)).filter(
    (name) => name.startsWith(prefix) && name.endsWith(".binding.tmp"),
  );
  for (const name of candidates) {
    try {
      const candidate = await fs.lstat(path.join(runDirectory, name));
      if (candidate.dev === claim.dev && candidate.ino === claim.ino) return true;
    } catch {
      // A successful publisher removes its private temporary immediately.
    }
  }
  return false;
}

async function readSettledBindingClaim(
  runDirectory: string,
  prepared: Pick<WorkflowPackageRunInputPrepared, "role" | "ordinal">,
  claimPath: string,
): Promise<Buffer> {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    try {
      return await readRegularFileNoFollow(
        claimPath,
        "Workflow Package Run input binding claim",
        true,
      );
    } catch (error) {
      if (
        attempt === 31
        || !(error instanceof Error)
        || (
          !error.message.includes("must have one link")
          && !error.message.includes("changed while being read")
        )
      ) {
        throw error;
      }
      const publishing = await bindingClaimHasPublishingTemporary(
        runDirectory,
        prepared,
        claimPath,
      );
      if (!publishing) {
        let settled: Awaited<ReturnType<typeof fs.lstat>>;
        try {
          settled = await fs.lstat(claimPath);
        } catch {
          throw error;
        }
        if (settled.isSymbolicLink() || !settled.isFile() || settled.nlink !== 1) throw error;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
  }
  throw new Error("Workflow Package Run input binding publication did not settle.");
}

async function publishBindingClaim(
  runDirectory: string,
  prepared: WorkflowPackageRunInputPrepared,
  publishArtifact: () => Promise<void>,
): Promise<void> {
  const contained = await assertRunDirectoryContained(prepared.runId);
  if (path.resolve(runDirectory) !== path.resolve(contained)) {
    throw new Error("Workflow Package Run input binding path is outside its Run directory.");
  }
  const claimPath = bindingPath(runDirectory, prepared);
  const expected = Buffer.from(bindingJson(prepared));
  const temporary = path.join(
    runDirectory,
    `.${prepared.role}-${prepared.ordinal}.${randomUUID()}.binding.tmp`,
  );
  let temporaryHandle: Awaited<ReturnType<typeof fs.open>> | null = null;
  let publishedClaim: { dev: number; ino: number } | null = null;
  try {
    temporaryHandle = await fs.open(
      temporary,
      fsConstants.O_WRONLY
        | fsConstants.O_CREAT
        | fsConstants.O_EXCL
        | fsConstants.O_NOFOLLOW
        | fsConstants.O_NONBLOCK,
      0o600,
    );
    const temporaryBefore = await temporaryHandle.stat();
    requireSingleRegularFile(
      temporaryBefore,
      "Workflow Package Run input binding temporary",
    );
    await temporaryHandle.writeFile(expected);
    await temporaryHandle.sync();
    await temporaryHandle.chmod(0o444);
    const temporaryAfter = await temporaryHandle.stat();
    requireSingleRegularFile(
      temporaryAfter,
      "Workflow Package Run input binding temporary",
    );
    const currentTemporary = await fs.lstat(temporary);
    requireSingleRegularFile(
      currentTemporary,
      "Workflow Package Run input binding temporary",
    );
    if (
      temporaryAfter.dev !== temporaryBefore.dev
      || temporaryAfter.ino !== temporaryBefore.ino
      || temporaryAfter.size !== expected.byteLength
      || currentTemporary.dev !== temporaryAfter.dev
      || currentTemporary.ino !== temporaryAfter.ino
    ) {
      throw new Error("Workflow Package Run input binding temporary changed while writing.");
    }
    await temporaryHandle.close();
    temporaryHandle = null;
    try {
      await fs.link(temporary, claimPath);
      publishedClaim = { dev: temporaryAfter.dev, ino: temporaryAfter.ino };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await readSettledBindingClaim(
        runDirectory,
        prepared,
        claimPath,
      );
      if (!existing.equals(expected)) {
        throw new Error(
          `Workflow Package Run input binding already owns ${prepared.role}/${prepared.ordinal}; immutable binding conflict.`,
        );
      }
    }
    // Keep our private hardlink until the artifact has published. The existing
    // settled-claim reader makes concurrent publishers wait, so an unsuccessful
    // publisher can remove its own claim without deleting a peer's authority.
    await publishArtifact();
  } catch (error) {
    if (publishedClaim) {
      await discardFailedPublishingClaim(runDirectory, prepared, publishedClaim).catch(() => undefined);
    }
    throw error;
  } finally {
    await temporaryHandle?.close().catch(() => undefined);
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

/**
 * Roll back only this publisher's exact, still-private claim. An existing
 * artifact, a durable owner, a reused/replaced claim or changed bytes transfers
 * cleanup authority elsewhere; none may be deleted by a failed staging call.
 */
async function discardFailedPublishingClaim(
  runDirectory: string,
  prepared: WorkflowPackageRunInputPrepared,
  published: { dev: number; ino: number },
): Promise<void> {
  const contained = await assertRunDirectoryContained(prepared.runId);
  if (path.resolve(runDirectory) !== path.resolve(contained)) return;
  const db = cockpitDb();
  const durableOwner = () => !!db.prepare("SELECT 1 AS present FROM cockpit_jobs WHERE id = ? LIMIT 1").get(prepared.runId)
    || !!db.prepare("SELECT 1 AS present FROM workflow_package_run_inputs WHERE run_id = ? LIMIT 1").get(prepared.runId);
  const destinationAbsent = async () => {
    try { await fs.lstat(path.join(runDirectory, prepared.filename)); return false; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return true; throw error; }
  };
  if (durableOwner() || !await destinationAbsent()) return;
  const claimPath = bindingPath(runDirectory, prepared);
  const owns = (stat: Awaited<ReturnType<typeof fs.lstat>>) => stat.isFile() && !stat.isSymbolicLink()
    && stat.nlink === 2 && stat.dev === published.dev && stat.ino === published.ino;
  const current = await fs.lstat(claimPath);
  if (!owns(current)) return;
  const handle = await fs.open(claimPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!owns(before) || before.size !== Buffer.byteLength(bindingJson(prepared))) return;
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!owns(after) || !sameOpenFile(before, after) || !bytes.equals(Buffer.from(bindingJson(prepared)))) return;
    if (durableOwner() || !await destinationAbsent() || !owns(await fs.lstat(claimPath))) return;
    await fs.unlink(claimPath);
  } finally { await handle.close().catch(() => undefined); }
}

function sameOpenFile(before: Awaited<ReturnType<Awaited<ReturnType<typeof fs.open>>["stat"]>>, after: Awaited<ReturnType<Awaited<ReturnType<typeof fs.open>>["stat"]>>): boolean {
  return before.dev === after.dev
    && before.ino === after.ino
    && before.nlink === after.nlink
    && before.size === after.size
    && before.mtimeMs === after.mtimeMs
    && before.ctimeMs === after.ctimeMs;
}

async function copyExactSourceToTemporary(input: {
  sourcePath: string;
  temporaryPath: string;
  expectedSha256: string;
  expectedByteLength: number;
}): Promise<void> {
  const sourceLstat = await fs.lstat(input.sourcePath);
  requireSingleRegularFile(sourceLstat, "Workflow Package Run input source");
  const source = await fs.open(
    input.sourcePath,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
  );
  let destination: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    const before = await source.stat();
    requireSingleRegularFile(before, "Workflow Package Run input source");
    if (before.dev !== sourceLstat.dev || before.ino !== sourceLstat.ino) {
      throw new Error("Workflow Package Run input source changed before it was opened.");
    }
    destination = await fs.open(
      input.temporaryPath,
      fsConstants.O_WRONLY
        | fsConstants.O_CREAT
        | fsConstants.O_EXCL
        | fsConstants.O_NOFOLLOW
        | fsConstants.O_NONBLOCK,
      0o600,
    );
    const destinationBefore = await destination.stat();
    requireSingleRegularFile(
      destinationBefore,
      "Workflow Package Run input staging destination",
    );
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let sourcePosition = 0;
    let destinationPosition = 0;
    while (true) {
      const { bytesRead } = await source.read(
        buffer,
        0,
        buffer.byteLength,
        sourcePosition,
      );
      if (bytesRead === 0) break;
      sourcePosition += bytesRead;
      digest.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        const result = await destination.write(
          buffer,
          written,
          bytesRead - written,
          destinationPosition,
        );
        if (result.bytesWritten < 1) {
          throw new Error("Workflow Package Run input staging made no write progress.");
        }
        written += result.bytesWritten;
        destinationPosition += result.bytesWritten;
      }
    }
    const after = await source.stat();
    requireSingleRegularFile(after, "Workflow Package Run input source");
    const currentSource = await fs.lstat(input.sourcePath);
    requireSingleRegularFile(currentSource, "Workflow Package Run input source");
    const actualSha256 = digest.digest("hex");
    if (
      !sameOpenFile(before, after)
      || currentSource.dev !== after.dev
      || currentSource.ino !== after.ino
      || destinationPosition !== input.expectedByteLength
      || actualSha256 !== input.expectedSha256
    ) {
      throw new Error("Workflow Package Run input source identity differs from expected bytes.");
    }
    await destination.sync();
    await destination.chmod(0o444);
    const destinationAfter = await destination.stat();
    requireSingleRegularFile(
      destinationAfter,
      "Workflow Package Run input staging destination",
    );
    const currentDestination = await fs.lstat(input.temporaryPath);
    requireSingleRegularFile(
      currentDestination,
      "Workflow Package Run input staging destination",
    );
    if (
      destinationAfter.dev !== destinationBefore.dev
      || destinationAfter.ino !== destinationBefore.ino
      || destinationAfter.size !== input.expectedByteLength
      || currentDestination.dev !== destinationAfter.dev
      || currentDestination.ino !== destinationAfter.ino
    ) {
      throw new Error("Workflow Package Run input staging destination changed while copying.");
    }
  } finally {
    await destination?.close().catch(() => undefined);
    await source.close().catch(() => undefined);
  }
}

async function identifyExactRegularFile(
  file: string,
  makeReadonly = false,
): Promise<ExactFileIdentity> {
  const label = "Workflow Package Run input destination";
  const fileLstat = await fs.lstat(file);
  requireSingleRegularFile(fileLstat, label);
  const handle = await fs.open(
    file,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
  );
  try {
    const before = await handle.stat();
    requireSingleRegularFile(before, label);
    if (before.dev !== fileLstat.dev || before.ino !== fileLstat.ino) {
      throw new Error("Workflow Package Run input destination changed before it was opened.");
    }
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      digest.update(buffer.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    requireSingleRegularFile(after, label);
    const current = await fs.lstat(file);
    requireSingleRegularFile(current, label);
    if (
      !sameOpenFile(before, after)
      || current.dev !== after.dev
      || current.ino !== after.ino
    ) {
      throw new Error("Workflow Package Run input changed during verification.");
    }
    if (makeReadonly && (after.mode & 0o777) !== 0o444) await handle.chmod(0o444);
    return {
      sha256: digest.digest("hex"),
      byteLength: position,
      dev: after.dev,
      ino: after.ino,
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function identifyExactRegularFileSync(file: string): ExactFileIdentity {
  const label = "Workflow Package Run input destination";
  const fileLstat = lstatSync(file);
  requireSingleRegularFile(fileLstat, label);
  const descriptor = openSync(
    file,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
  );
  try {
    const before = fstatSync(descriptor);
    requireSingleRegularFile(before, label);
    if (before.dev !== fileLstat.dev || before.ino !== fileLstat.ino) {
      throw new Error("Workflow Package Run input destination changed before it was opened.");
    }
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const bytesRead = readSync(descriptor, buffer, 0, buffer.byteLength, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      digest.update(buffer.subarray(0, bytesRead));
    }
    const after = fstatSync(descriptor);
    requireSingleRegularFile(after, label);
    const current = lstatSync(file);
    requireSingleRegularFile(current, label);
    if (
      !sameOpenFile(before, after)
      || current.dev !== after.dev
      || current.ino !== after.ino
    ) {
      throw new Error("Workflow Package Run input changed during verification.");
    }
    return {
      sha256: digest.digest("hex"),
      byteLength: position,
      dev: after.dev,
      ino: after.ino,
    };
  } finally {
    closeSync(descriptor);
  }
}

function exactIdentity(
  actual: Pick<ExactFileIdentity, "sha256" | "byteLength">,
  expected: Pick<WorkflowPackageRunInputPrepared, "sha256" | "byteLength">,
): boolean {
  return actual.sha256 === expected.sha256
    && actual.byteLength === expected.byteLength;
}

function assertReplayableLifecycle(input: WorkflowPackageRunInputIdentity): void {
  const existing = readWorkflowPackageRunInput(input);
  if (
    existing?.state === "deleting"
    || existing?.state === "deleted"
    || existing?.state === "quarantined"
  ) {
    throw new Error(
      `Workflow Package Run input cannot be replayed from ${existing.state}.`,
    );
  }
}

/**
 * Freeze one expected source into a Run-owned path. The final hard-link publish
 * is exclusive and same-directory; a replay succeeds only for identical bytes.
 */
export async function stageWorkflowPackageRunInput(input: {
  readonly runId: string;
  readonly role: string;
  readonly ordinal: number;
  readonly mediaKind: string;
  readonly sourcePath: string;
  readonly extension: string;
  readonly expectedSource: {
    readonly sha256: string;
    readonly byteLength: number;
  };
}): Promise<WorkflowPackageRunInputPrepared> {
  const sourcePath = typeof input.sourcePath === "string" && input.sourcePath.length > 0
    ? input.sourcePath
    : (() => { throw new Error("Workflow Package Run input sourcePath is required."); })();
  const plan = planWorkflowPackageRunInputLocator({
    runId: input.runId,
    role: input.role,
    ordinal: input.ordinal,
    sha256: input.expectedSource.sha256,
    extension: input.extension,
  });
  const byteLength = requiredByteLength(input.expectedSource.byteLength);
  const mediaKind = requiredMediaKind(input.mediaKind);
  const prepared: WorkflowPackageRunInputPrepared = {
    runId: plan.runId,
    role: plan.role,
    ordinal: plan.ordinal,
    mediaKind,
    sha256: plan.sha256,
    byteLength,
    extension: plan.extension,
    filename: plan.filename,
    subfolder: plan.subfolder,
    relativePath: plan.relativePath,
    locator: plan.locator,
  };
  assertReplayableLifecycle(plan);
  const runDirectory = await ensureRunDirectory(plan.runId);
  const destinationPath = path.join(runDirectory, plan.filename);
  const temporaryPath = path.join(
    runDirectory,
    `.${plan.filename}.${randomUUID()}.tmp`,
  );
  try {
    await copyExactSourceToTemporary({
      sourcePath,
      temporaryPath,
      expectedSha256: plan.sha256,
      expectedByteLength: byteLength,
    });
    await assertNoCompetingBindingFile(runDirectory, prepared);
    await publishBindingClaim(runDirectory, prepared, async () => {
      try {
        await assertNoCompetingBindingFile(runDirectory, prepared);
        try {
          await fs.link(temporaryPath, destinationPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          await assertRunDirectoryContained(plan.runId);
          const existing = await identifyExactRegularFile(destinationPath, true);
          if (!exactIdentity(existing, { sha256: plan.sha256, byteLength })) {
            throw new Error(
              "Workflow Package Run input destination already exists with different bytes; exact replay required.",
            );
          }
        }
      } finally {
        // Peers may proceed once the claim settles. Release the artifact's
        // private link first so an exact replay observes a single regular file.
        await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    });
    await assertBindingClaimExact(runDirectory, prepared);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
  await assertRunDirectoryContained(plan.runId);
  const published = await identifyExactRegularFile(destinationPath, true);
  if (!exactIdentity(published, { sha256: plan.sha256, byteLength })) {
    throw new Error("Workflow Package Run input destination identity differs after publish.");
  }
  return prepared;
}

/**
 * Remove a staged input only when admission never established any durable Run
 * or input row. This is intentionally narrower than terminal cleanup: once a
 * Run exists, the receipt/input reconciler exclusively owns deletion.
 */
export async function discardUnregisteredWorkflowPackageRunInput(
  value: WorkflowPackageRunInputPrepared,
): Promise<DiscardUnregisteredWorkflowPackageRunInputResult> {
  return discardUnregisteredWorkflowPackageRunInputBundle([value]);
}

/** Discard an exact unpublished input set, including every role sharing its Run directory. */
export async function discardUnregisteredWorkflowPackageRunInputBundle(
  values: readonly WorkflowPackageRunInputPrepared[],
): Promise<DiscardUnregisteredWorkflowPackageRunInputResult> {
  if (!Array.isArray(values) || values.length === 0) throw new Error("Unregistered input cleanup requires a nonempty bundle.");
  const prepared = values.map(validatePrepared);
  const runId = prepared[0].runId;
  if (prepared.some(member => member.runId !== runId)
    || new Set(prepared.map(member => `${member.role}:${member.ordinal}`)).size !== prepared.length) {
    throw new Error("Unregistered input cleanup requires one Run and distinct exact bindings.");
  }
  const db = cockpitDb();
  const durableOwner = () => !!db.prepare("SELECT 1 AS present FROM cockpit_jobs WHERE id = ? LIMIT 1").get(runId)
    || !!db.prepare("SELECT 1 AS present FROM workflow_package_run_inputs WHERE run_id = ? LIMIT 1").get(runId);
  if (durableOwner()) return Object.freeze({ outcome: "durable-owner-exists" });
  const runDirectory = await assertRunDirectoryContained(runId);
  const expectedNames = new Set<string>();
  for (const member of prepared) {
    await assertBindingClaimExact(runDirectory, member);
    await assertNoCompetingBindingFile(runDirectory, member);
    const identity = await identifyExactRegularFile(path.join(runDirectory, member.filename), true);
    if (!exactIdentity(identity, member)) throw new Error("Unregistered Workflow Package Run input bytes differ from the staged identity.");
    expectedNames.add(member.filename);
    expectedNames.add(bindingFilename(member.role, member.ordinal));
  }
  const names = await fs.readdir(runDirectory);
  if (names.length !== expectedNames.size || names.some(name => !expectedNames.has(name))) {
    throw new Error("Unregistered Workflow Package Run input directory contains unexpected files.");
  }
  // No deletion belongs to this helper after a durable admission or input registration.
  if (durableOwner()) return Object.freeze({ outcome: "durable-owner-exists" });
  for (const member of prepared) {
    await fs.unlink(path.join(runDirectory, member.filename));
    await fs.unlink(bindingPath(runDirectory, member));
  }
  await fs.rmdir(runDirectory);
  return Object.freeze({ outcome: "discarded" });
}

function rowToRecord(row: WorkflowPackageRunInputRow): WorkflowPackageRunInputRecord {
  const plan = planWorkflowPackageRunInputLocator({
    runId: row.run_id,
    role: row.role,
    ordinal: row.ordinal,
    sha256: row.artifact_sha256,
    extension: row.extension,
  });
  if (
    row.filename !== plan.filename
    || row.subfolder !== plan.subfolder
    || row.relative_path !== plan.relativePath
  ) {
    throw new Error("Workflow Package Run input stored path identity is corrupt.");
  }
  return {
    runId: plan.runId,
    role: plan.role,
    ordinal: plan.ordinal,
    mediaKind: row.media_kind,
    receiptEventId: row.receipt_event_id,
    sha256: plan.sha256,
    byteLength: row.byte_length,
    extension: plan.extension,
    filename: plan.filename,
    subfolder: plan.subfolder,
    relativePath: plan.relativePath,
    locator: plan.locator,
    state: row.state,
    createdAt: row.created_at,
    readyAt: row.ready_at,
    retainedAt: row.retained_at,
    terminalHistoryEventId: row.terminal_history_event_id,
    terminalHistoryAt: row.terminal_history_at,
    deletingAt: row.deleting_at,
    deletedAt: row.deleted_at,
    quarantinedAt: row.quarantined_at,
    quarantineReason: row.quarantine_reason,
    updatedAt: row.updated_at,
  };
}

function exactPrepared(
  actual: WorkflowPackageRunInputRecord,
  prepared: WorkflowPackageRunInputPrepared,
  receiptEventId: string,
): boolean {
  return actual.runId === prepared.runId
    && actual.role === prepared.role
    && actual.ordinal === prepared.ordinal
    && actual.mediaKind === prepared.mediaKind
    && actual.receiptEventId === receiptEventId
    && actual.sha256 === prepared.sha256
    && actual.byteLength === prepared.byteLength
    && actual.extension === prepared.extension
    && actual.filename === prepared.filename
    && actual.subfolder === prepared.subfolder
    && actual.relativePath === prepared.relativePath;
}

function validatePrepared(
  value: WorkflowPackageRunInputPrepared,
): WorkflowPackageRunInputPrepared {
  const plan = planWorkflowPackageRunInputLocator(value);
  const byteLength = requiredByteLength(value.byteLength);
  const mediaKind = requiredMediaKind(value.mediaKind);
  if (
    value.filename !== plan.filename
    || value.subfolder !== plan.subfolder
    || value.relativePath !== plan.relativePath
    || value.locator?.type !== "input"
    || value.locator.filename !== plan.locator.filename
    || value.locator.subfolder !== plan.locator.subfolder
  ) {
    throw new Error("Prepared Workflow Package Run input path identity is malformed.");
  }
  return {
    ...value,
    runId: plan.runId,
    role: plan.role,
    ordinal: plan.ordinal,
    sha256: plan.sha256,
    extension: plan.extension,
    filename: plan.filename,
    subfolder: plan.subfolder,
    relativePath: plan.relativePath,
    locator: plan.locator,
    mediaKind,
    byteLength,
  };
}

function readReceiptEvent(eventId: string): {
  event_id: string;
  event_key: string;
  run_id: string;
  link: string;
  state: string;
  payload_json: string;
} | null {
  if (!SHA256.test(eventId)) {
    throw new Error("Workflow Package Run input receipt event id must be a SHA-256.");
  }
  return (cockpitDb().prepare(
    `SELECT event_id, event_key, run_id, link, state, payload_json
     FROM generation_receipt_events WHERE event_id = ?`,
  ).get(eventId) as {
    event_id: string;
    event_key: string;
    run_id: string;
    link: string;
    state: string;
    payload_json: string;
  } | undefined) ?? null;
}

function readInitialInputReceiptEvent(runId: string): ReturnType<typeof readReceiptEvent> {
  return (cockpitDb().prepare(
    `SELECT event_id, event_key, run_id, link, state, payload_json
     FROM generation_receipt_events
     WHERE run_id = ? AND event_key = 'initial:input-artifact'
       AND link = 'input-artifact'`,
  ).get(runId) as NonNullable<ReturnType<typeof readReceiptEvent>> | undefined) ?? null;
}

function parsedReceiptPayload(
  event: NonNullable<ReturnType<typeof readReceiptEvent>>,
): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(event.payload_json) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function receiptMatchesPrepared(
  event: NonNullable<ReturnType<typeof readReceiptEvent>>,
  prepared: WorkflowPackageRunInputPrepared,
): boolean {
  const plan = planWorkflowPackageRunInputLocator(prepared);
  const payload = parsedReceiptPayload(event);
  if (!payload) return false;
  const canonicalEvent = event.event_key === "initial:input-artifact"
    || event.event_key === `artifact:${plan.bindingId}:present`;
  if (!canonicalEvent) return false;
  if (event.event_key !== "initial:input-artifact") {
    const initial = readInitialInputReceiptEvent(prepared.runId);
    const initialPayload = initial ? parsedReceiptPayload(initial) : null;
    if (
      !initial
      || initial.state !== "present"
      || initialPayload?.contractVersion !== 2
      || typeof initialPayload.bindingId !== "string"
      || initialPayload.bindingId === plan.bindingId
    ) {
      return false;
    }
  }
  const locator = payload.locator;
  return event.run_id === prepared.runId
    && event.link === "input-artifact"
    && event.state === "present"
    && payload.role === prepared.role
    && payload.ordinal === prepared.ordinal
    && payload.bindingId === plan.bindingId
    && payload.mediaKind === prepared.mediaKind
    && payload.artifactId === `sha256:${prepared.sha256}`
    && payload.sha256 === prepared.sha256
    && payload.byteLength === prepared.byteLength
    && locator !== null
    && typeof locator === "object"
    && !Array.isArray(locator)
    && (locator as Record<string, unknown>).type === "input"
    && (locator as Record<string, unknown>).filename === prepared.filename
    && (locator as Record<string, unknown>).subfolder === prepared.subfolder;
}

/**
 * Register from the caller's existing admission transaction, after the exact
 * present input-artifact receipt event has been appended. This function never
 * begins or commits a transaction of its own.
 */
export function registerWorkflowPackageRunInputInCurrentTransaction(input: {
  readonly prepared: WorkflowPackageRunInputPrepared;
  readonly receiptEventId: string;
  readonly recordedAt?: string;
}): WorkflowPackageRunInputRecord {
  const prepared = validatePrepared(input.prepared);
  const receiptEventId = requiredSha256(input.receiptEventId);
  const event = readReceiptEvent(receiptEventId);
  if (!event || !receiptMatchesPrepared(event, prepared)) {
    throw new Error(
      "Workflow Package Run input requires matching present input-artifact receipt evidence.",
    );
  }
  const existing = readWorkflowPackageRunInput(prepared);
  if (
    existing?.state === "deleting"
    || existing?.state === "deleted"
    || existing?.state === "quarantined"
  ) {
    throw new Error(
      `Workflow Package Run input cannot be replayed from ${existing.state}.`,
    );
  }
  let published: ExactFileIdentity;
  try {
    assertBindingClaimExactSync(
      path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE, prepared.runId),
      prepared,
    );
    published = identifyExactRegularFileSync(
      path.join(INPUT_DIR, ...prepared.relativePath.split("/")),
    );
  } catch (error) {
    throw new Error("Prepared Workflow Package Run input is not present as a regular file.", {
      cause: error,
    });
  }
  if (!exactIdentity(published, prepared)) {
    throw new Error("Prepared Workflow Package Run input bytes do not match its receipt evidence.");
  }
  if (existing) {
    if (!exactPrepared(existing, prepared, receiptEventId)) {
      throw new Error("Workflow Package Run input registration idempotency conflict.");
    }
    return existing;
  }
  const at = recordedAt(input.recordedAt);
  cockpitDb().prepare(
    `INSERT INTO workflow_package_run_inputs (
       run_id, role, ordinal, receipt_event_id, artifact_sha256, byte_length,
       extension, filename, subfolder, relative_path, state, created_at,
       ready_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`,
  ).run(
    prepared.runId,
    prepared.role,
    prepared.ordinal,
    receiptEventId,
    prepared.sha256,
    prepared.byteLength,
    prepared.extension,
    prepared.filename,
    prepared.subfolder,
    prepared.relativePath,
    at,
    at,
    at,
  );
  const registered = readWorkflowPackageRunInput(prepared);
  if (!registered) throw new Error("Workflow Package Run input registration was not persisted.");
  return registered;
}

/**
 * Register one exact cardinality-one input set under a composing SAVEPOINT.
 * The receipt result may contain all nine initial events; only canonical
 * present input bindings participate. Any member failure rolls every new row
 * back while leaving the caller-owned admission transaction in control.
 */
export function registerWorkflowPackageRunInputBundleInCurrentTransaction(input: {
  readonly prepared: readonly WorkflowPackageRunInputPrepared[];
  readonly receiptEvents: readonly GenerationReceiptEvent[];
  readonly recordedAt?: string;
}): WorkflowPackageRunInputRecord[] {
  if (!Array.isArray(input.prepared) || input.prepared.length === 0) {
    throw new Error("Workflow Package Run input registration bundle must not be empty.");
  }
  if (!Array.isArray(input.receiptEvents)) {
    throw new Error("Workflow Package Run input registration requires receipt events.");
  }
  const prepared = input.prepared.map(validatePrepared);
  if (prepared.some((member) => member.ordinal !== 0)) {
    throw new Error(
      "Workflow Package Run input registration bundle supports only ordinal zero.",
    );
  }
  prepared.sort((left, right) => (
    left.role < right.role ? -1 : left.role > right.role ? 1 : 0
  ));
  if (new Set(prepared.map((member) => member.role)).size !== prepared.length) {
    throw new Error("Workflow Package Run input registration bundle has duplicate roles.");
  }

  const bindingEvents = new Map<string, GenerationReceiptEvent>();
  for (const event of input.receiptEvents) {
    if (event.link !== "input-artifact" || event.state !== "present") continue;
    const payload = event.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Workflow Package Run input registration receipt payload is malformed.");
    }
    const role = payload.role;
    const ordinal = payload.ordinal;
    const bindingId = payload.bindingId;
    if (
      payload.contractVersion !== 2
      || typeof role !== "string"
      || ordinal !== 0
      || bindingId !== `input:${role}:0`
      || bindingEvents.has(bindingId)
    ) {
      throw new Error(
        "Workflow Package Run input registration receipt bindings are not one exact cardinality-one set.",
      );
    }
    bindingEvents.set(bindingId, event);
  }
  if (bindingEvents.size !== prepared.length) {
    throw new Error(
      "Workflow Package Run input registration receipt set differs from its prepared set.",
    );
  }
  const registrations = prepared.map((member) => {
    const event = bindingEvents.get(`input:${member.role}:0`);
    if (!event) {
      throw new Error(
        `Workflow Package Run input registration is missing receipt role ${member.role}.`,
      );
    }
    return { member, event };
  });

  const db = cockpitDb();
  db.exec("SAVEPOINT register_workflow_package_run_input_bundle");
  try {
    const records = registrations.map(({ member, event }) =>
      registerWorkflowPackageRunInputInCurrentTransaction({
        prepared: member,
        receiptEventId: event.eventId,
        recordedAt: input.recordedAt,
      })
    );
    db.exec("RELEASE SAVEPOINT register_workflow_package_run_input_bundle");
    return records;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT register_workflow_package_run_input_bundle");
    db.exec("RELEASE SAVEPOINT register_workflow_package_run_input_bundle");
    throw error;
  }
}

export function readWorkflowPackageRunInput(
  input: WorkflowPackageRunInputIdentity,
): WorkflowPackageRunInputRecord | null {
  const identity = normalizedIdentity(input);
  const row = cockpitDb().prepare(
    `SELECT input.*, json_extract(receipt.payload_json, '$.mediaKind') AS media_kind
     FROM workflow_package_run_inputs AS input
     JOIN generation_receipt_events AS receipt
       ON receipt.event_id = input.receipt_event_id
     WHERE input.run_id = ? AND input.role = ? AND input.ordinal = ?`,
  ).get(identity.runId, identity.role, identity.ordinal) as
    | WorkflowPackageRunInputRow
    | undefined;
  return row ? rowToRecord(row) : null;
}

export function readWorkflowPackageRunInputs(
  runId?: string,
): WorkflowPackageRunInputRecord[] {
  const rows = runId === undefined
    ? cockpitDb().prepare(
        `SELECT input.*, json_extract(receipt.payload_json, '$.mediaKind') AS media_kind
         FROM workflow_package_run_inputs AS input
         JOIN generation_receipt_events AS receipt
           ON receipt.event_id = input.receipt_event_id
         ORDER BY input.created_at, input.run_id, input.role, input.ordinal`,
      ).all()
    : cockpitDb().prepare(
        `SELECT input.*, json_extract(receipt.payload_json, '$.mediaKind') AS media_kind
         FROM workflow_package_run_inputs AS input
         JOIN generation_receipt_events AS receipt
           ON receipt.event_id = input.receipt_event_id
         WHERE input.run_id = ? ORDER BY input.role, input.ordinal`,
      ).all(requiredRunId(runId));
  return (rows as WorkflowPackageRunInputRow[]).map(rowToRecord);
}

export function isWorkflowPackageRunInputReady(
  input: Pick<WorkflowPackageRunInputRecord, "state">,
): boolean {
  return input.state === "ready" || input.state === "retained";
}

function requiredRecord(
  input: WorkflowPackageRunInputIdentity,
): WorkflowPackageRunInputRecord {
  const record = readWorkflowPackageRunInput(input);
  if (!record) throw new Error("Workflow Package Run input is not registered.");
  return record;
}

function recordPath(record: WorkflowPackageRunInputRecord): string {
  const expected = planWorkflowPackageRunInputLocator(record);
  if (
    record.filename !== expected.filename
    || record.subfolder !== expected.subfolder
    || record.relativePath !== expected.relativePath
    || !isWorkflowPackageRunInputPath(record.relativePath)
  ) {
    throw new Error("Workflow Package Run input stored path identity is corrupt.");
  }
  return path.join(INPUT_DIR, ...record.relativePath.split("/"));
}

function quarantine(
  record: WorkflowPackageRunInputRecord,
  reason: string,
  at = new Date().toISOString(),
): WorkflowPackageRunInputRecord {
  if (record.state === "quarantined") return record;
  if (record.state === "deleted") {
    throw new Error("A deleted Workflow Package Run input cannot be quarantined.");
  }
  cockpitDb().prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'quarantined', quarantined_at = ?, quarantine_reason = ?, updated_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = ?
       AND state IN ('ready', 'retained', 'deleting')`,
  ).run(at, reason, at, record.runId, record.role, record.ordinal);
  return requiredRecord(record);
}

/** Verify current path bytes; any positive mismatch is preserved and quarantined. */
export async function verifyWorkflowPackageRunInput(
  input: WorkflowPackageRunInputIdentity,
): Promise<WorkflowPackageRunInputRecord> {
  const record = requiredRecord(input);
  if (!isWorkflowPackageRunInputReady(record)) {
    throw new Error(`Workflow Package Run input is not ready (${record.state}).`);
  }
  try {
    await assertBindingClaimExact(
      path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE, record.runId),
      record,
    );
    const actual = await identifyExactRegularFile(recordPath(record), true);
    if (!exactIdentity(actual, record)) {
      throw new Error("Workflow Package Run input identity differs from its receipt-bound bytes.");
    }
    return record;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    quarantine(record, reason);
    throw new Error(`Workflow Package Run input quarantined: ${reason}`, { cause: error });
  }
}

/** Monotonic ready -> retained transition, intended immediately before submit. */
export function retainWorkflowPackageRunInput(
  input: WorkflowPackageRunInputIdentity & { readonly retainedAt?: string },
): WorkflowPackageRunInputRecord {
  const record = requiredRecord(input);
  if (record.state === "retained") return record;
  if (record.state !== "ready") {
    throw new Error(`Workflow Package Run input cannot be retained from ${record.state}.`);
  }
  const at = recordedAt(input.retainedAt);
  cockpitDb().prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'retained', retained_at = ?, updated_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = ? AND state = 'ready'`,
  ).run(at, at, record.runId, record.role, record.ordinal);
  return requiredRecord(input);
}

function verifiedLinkEvents(
  runId: string,
  link: "submitted-graph" | "executed-graph",
  runtimeOnly: boolean,
): GenerationReceiptEvent[] | null {
  const rows = cockpitDb().prepare(
    `SELECT sequence, schema_version, event_id, event_key, run_id,
            evidence_epoch, link, state, payload_sha256, payload_json, recorded_at
     FROM generation_receipt_events
     WHERE run_id = ? AND link = ?
       AND (${runtimeOnly ? "substr(event_key, 1, 8) != 'initial:'" : "event_key = 'initial:submitted-graph'"})
     ORDER BY sequence`,
  ).all(runId, link) as GenerationReceiptEventRecord[];
  try {
    return rows.map((row) => verifyGenerationReceiptEventRecord(row, runId));
  } catch {
    return null;
  }
}

function graphIdentityFromPayload(
  payload: Record<string, unknown>,
  hashKey: "candidateGraphSha256" | "graphSha256",
  graphKey: "candidateGraph" | "graph",
): { sha256: string; graph: Record<string, unknown> } | null {
  const sha256 = payload[hashKey];
  const graph = payload[graphKey];
  if (
    typeof sha256 !== "string"
    || !SHA256.test(sha256)
    || !graph
    || typeof graph !== "object"
    || Array.isArray(graph)
    || Object.keys(graph).length === 0
  ) return null;
  try {
    if (stableJsonSha256(graph) !== sha256) return null;
  } catch {
    return null;
  }
  return { sha256, graph: graph as Record<string, unknown> };
}

function eventPayloadObject(event: GenerationReceiptEvent): Record<string, unknown> | null {
  return event.payload
    && typeof event.payload === "object"
    && !Array.isArray(event.payload)
    ? event.payload as Record<string, unknown>
    : null;
}

/**
 * Cleanup authority is the exact receipt chain, not one plausible terminal row.
 * Both terminal states require one accepted submission; a pre-acceptance
 * rejection is handled only by the separate submission-rejected intent path.
 */
function exactTerminalHistoryEvidence(input: {
  runId: string;
  receiptEventId: string;
  promptId: string | null | undefined;
}): boolean {
  if (typeof input.promptId !== "string" || input.promptId.trim().length === 0) return false;
  const initial = verifiedLinkEvents(input.runId, "submitted-graph", false);
  const submitted = verifiedLinkEvents(input.runId, "submitted-graph", true);
  const executed = verifiedLinkEvents(input.runId, "executed-graph", true);
  if (
    initial?.length !== 1
    || submitted?.length !== 1
    || executed?.length !== 1
  ) return false;
  const candidateEvent = initial[0];
  const acceptedEvent = submitted[0];
  const terminalEvent = executed[0];
  if (
    candidateEvent.eventKey !== "initial:submitted-graph"
    || candidateEvent.state !== "not-run"
    || acceptedEvent.eventKey !== "submitted-graph:accepted"
    || acceptedEvent.state !== "present"
    || acceptedEvent.evidenceEpoch !== candidateEvent.evidenceEpoch
    || terminalEvent.evidenceEpoch !== candidateEvent.evidenceEpoch
    || candidateEvent.sequence >= acceptedEvent.sequence
    || acceptedEvent.sequence >= terminalEvent.sequence
    || terminalEvent.eventId !== input.receiptEventId
    || terminalEvent.eventKey !== "executed-graph:terminal"
    || (terminalEvent.state !== "present" && terminalEvent.state !== "failed")
  ) return false;
  const candidatePayload = eventPayloadObject(candidateEvent);
  const acceptedPayload = eventPayloadObject(acceptedEvent);
  const terminalPayload = eventPayloadObject(terminalEvent);
  if (
    candidatePayload?.contractVersion !== 1
    || acceptedPayload?.contractVersion !== 1
    || terminalPayload?.contractVersion !== 1
    || acceptedPayload.promptId !== input.promptId
    || terminalPayload.promptId !== input.promptId
  ) return false;
  const candidateGraph = graphIdentityFromPayload(
    candidatePayload,
    "candidateGraphSha256",
    "candidateGraph",
  );
  const acceptedGraph = graphIdentityFromPayload(
    acceptedPayload,
    "graphSha256",
    "graph",
  );
  if (!candidateGraph || !acceptedGraph || candidateGraph.sha256 !== acceptedGraph.sha256) {
    return false;
  }
  if (terminalEvent.state === "present") {
    const terminalGraph = graphIdentityFromPayload(
      terminalPayload,
      "graphSha256",
      "graph",
    );
    return terminalGraph !== null && terminalGraph.sha256 === acceptedGraph.sha256;
  }
  return POSITIVE_TERMINAL_FAILURE_KINDS.has(String(terminalPayload.failureKind))
    && typeof terminalPayload.reason === "string"
    && terminalPayload.reason.trim().length > 0;
}

/** Bind exact terminal executed-history receipt evidence; no observation is inferred. */
export function recordWorkflowPackageRunInputTerminalHistory(
  input: WorkflowPackageRunInputIdentity & {
    readonly receiptEventId: string;
    readonly recordedAt?: string;
  },
): WorkflowPackageRunInputRecord {
  const record = requiredRecord(input);
  const receiptEventId = requiredSha256(input.receiptEventId);
  if (record.terminalHistoryEventId !== null) {
    if (record.terminalHistoryEventId !== receiptEventId) {
      throw new Error("Workflow Package Run input terminal-history idempotency conflict.");
    }
    return record;
  }
  const retainedForSubmission = record.state === "retained"
    || (record.state === "quarantined" && record.retainedAt !== null);
  if (!retainedForSubmission) {
    throw new Error(
      "Workflow Package Run input must have been retained before terminal history is recorded.",
    );
  }
  const run = cockpitDb().prepare(
    "SELECT prompt_id FROM cockpit_jobs WHERE id = ? AND kind = 'workflow-package'",
  ).get(record.runId) as { prompt_id?: string | null } | undefined;
  if (!exactTerminalHistoryEvidence({
    runId: record.runId,
    receiptEventId,
    promptId: run?.prompt_id,
  })) {
    throw new Error(
      "Workflow Package Run input terminal history requires exact positive terminal executed-graph receipt evidence.",
    );
  }
  const at = recordedAt(input.recordedAt);
  cockpitDb().prepare(
    `UPDATE workflow_package_run_inputs
     SET terminal_history_event_id = ?, terminal_history_at = ?, updated_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = ?
       AND (
         state = 'retained'
         OR (state = 'quarantined' AND retained_at IS NOT NULL)
       )
       AND terminal_history_event_id IS NULL`,
  ).run(receiptEventId, at, at, record.runId, record.role, record.ordinal);
  return requiredRecord(input);
}

function terminalHistoryMatchesCurrentRun(
  record: WorkflowPackageRunInputRecord,
  promptId: string | null | undefined,
): boolean {
  return record.terminalHistoryEventId !== null
    && exactTerminalHistoryEvidence({
      runId: record.runId,
      receiptEventId: record.terminalHistoryEventId,
      promptId,
    });
}

function cleanupEligible(record: WorkflowPackageRunInputRecord): boolean {
  const run = cockpitDb().prepare(
    `SELECT status, prompt_id, result_json
     FROM cockpit_jobs WHERE id = ? AND kind = 'workflow-package'`,
  ).get(record.runId) as {
    status?: string;
    prompt_id?: string | null;
    result_json?: string;
  } | undefined;
  if (!run || !TERMINAL_JOB_STATES.has(run.status ?? "")) return false;
  if (record.retainedAt !== null) {
    if (terminalHistoryMatchesCurrentRun(record, run.prompt_id)) return true;
    if (
      record.terminalHistoryEventId === null
      && exactSubmissionRejectedEvidence(record.runId, run)
    ) return true;
    return false;
  }
  return run.prompt_id === null && record.terminalHistoryEventId === null;
}

function exactSubmissionRejectedEvidence(
  runId: string,
  run: { status?: string; prompt_id?: string | null; result_json?: string },
): boolean {
  if (run.status !== "failed" || run.prompt_id !== runId || typeof run.result_json !== "string") {
    return false;
  }
  let result: Record<string, unknown>;
  try {
    const parsed = JSON.parse(run.result_json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    result = parsed as Record<string, unknown>;
  } catch {
    return false;
  }
  const submission = result.workflowPackageSubmission;
  const intent = result.workflowPackageTerminalIntent;
  if (
    !submission
    || typeof submission !== "object"
    || Array.isArray(submission)
    || !intent
    || typeof intent !== "object"
    || Array.isArray(intent)
  ) return false;
  const submitted = submission as Record<string, unknown>;
  const terminal = intent as Record<string, unknown>;
  if (
    submitted.contractVersion !== 1
    || submitted.phase !== "submitting"
    || submitted.promptId !== run.prompt_id
    || typeof submitted.candidateGraphSha256 !== "string"
    || !SHA256.test(submitted.candidateGraphSha256)
    || !submitted.candidateGraph
    || typeof submitted.candidateGraph !== "object"
    || Array.isArray(submitted.candidateGraph)
    || terminal.contractVersion !== 1
    || terminal.status !== "failed"
    || terminal.kind !== "submission-rejected"
    || typeof terminal.reason !== "string"
    || terminal.reason.trim().length === 0
    || typeof terminal.recordedAt !== "string"
    || terminal.recordedAt.trim().length === 0
  ) return false;
  if (stableJsonSha256(submitted.candidateGraph) !== submitted.candidateGraphSha256) {
    return false;
  }
  const initialCandidate = cockpitDb().prepare(
    `SELECT payload_json
     FROM generation_receipt_events
     WHERE run_id = ? AND event_key = 'initial:submitted-graph'
       AND link = 'submitted-graph' AND state = 'not-run'`,
  ).get(runId) as { payload_json?: string } | undefined;
  let initialPayload: Record<string, unknown> | null = null;
  try {
    const parsed = initialCandidate?.payload_json
      ? JSON.parse(initialCandidate.payload_json) as unknown
      : null;
    initialPayload = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    initialPayload = null;
  }
  if (
    initialPayload?.candidateGraphSha256 !== submitted.candidateGraphSha256
    || !initialPayload.candidateGraph
    || typeof initialPayload.candidateGraph !== "object"
    || Array.isArray(initialPayload.candidateGraph)
    || stableJsonSha256(initialPayload.candidateGraph) !== submitted.candidateGraphSha256
  ) return false;
  return !cockpitDb().prepare(
    `SELECT 1 FROM generation_receipt_events
     WHERE run_id = ?
       AND (
         (link = 'executed-graph' AND state IN ('present', 'failed'))
         OR (link = 'submitted-graph' AND substr(event_key, 1, 8) != 'initial:')
       )
     LIMIT 1`,
  ).get(runId);
}

function markDeleting(
  record: WorkflowPackageRunInputRecord,
  at: string,
): WorkflowPackageRunInputRecord {
  if (record.state === "deleting") return record;
  cockpitDb().prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'deleting', deleting_at = ?, updated_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = ?
       AND state IN ('ready', 'retained')`,
  ).run(at, at, record.runId, record.role, record.ordinal);
  return requiredRecord(record);
}

function markDeleted(
  record: WorkflowPackageRunInputRecord,
  at: string,
): WorkflowPackageRunInputRecord {
  cockpitDb().prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'deleted', deleted_at = ?, updated_at = ?
     WHERE run_id = ? AND role = ? AND ordinal = ? AND state = 'deleting'`,
  ).run(at, at, record.runId, record.role, record.ordinal);
  return requiredRecord(record);
}

function missingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function deletionTombstoneName(record: WorkflowPackageRunInputRecord, id = randomUUID()): string {
  return `.${record.filename}.${id}.deleting`;
}

async function deletionTombstones(
  record: WorkflowPackageRunInputRecord,
  file: string,
): Promise<string[]> {
  const runDirectory = await assertRunDirectoryContained(record.runId);
  if (path.resolve(path.dirname(file)) !== path.resolve(runDirectory)) {
    throw new Error("Workflow Package Run input deletion path is outside its Run directory.");
  }
  let names: string[];
  try {
    names = await fs.readdir(path.dirname(file));
  } catch (error) {
    if (missingFile(error)) return [];
    throw error;
  }
  const prefix = `.${record.filename}.`;
  const suffix = ".deleting";
  return names
    .filter((name) => {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) return false;
      const id = name.slice(prefix.length, -suffix.length);
      return CANONICAL_UUID_V4.test(id);
    })
    .map((name) => path.join(path.dirname(file), name));
}

async function pathEntryExists(file: string): Promise<boolean> {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if (missingFile(error)) return false;
    throw error;
  }
}

async function settleDeletionTombstone(input: {
  record: WorkflowPackageRunInputRecord;
  file: string;
  tombstone: string;
  expectedOpenIdentity?: ExactFileIdentity;
  at: string;
}): Promise<WorkflowPackageRunInputCleanupResult> {
  try {
    const runDirectory = await assertRunDirectoryContained(input.record.runId);
    if (
      path.resolve(path.dirname(input.file)) !== path.resolve(runDirectory)
      || path.resolve(path.dirname(input.tombstone)) !== path.resolve(runDirectory)
    ) {
      throw new Error("Workflow Package Run input deletion path is outside its Run directory.");
    }
  } catch (error) {
    const record = quarantine(
      input.record,
      error instanceof Error ? error.message : String(error),
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  let moved: ExactFileIdentity;
  try {
    moved = await identifyExactRegularFile(input.tombstone);
  } catch (error) {
    const record = quarantine(
      input.record,
      error instanceof Error ? error.message : String(error),
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  if (
    !exactIdentity(moved, input.record)
    || (
      input.expectedOpenIdentity !== undefined
      && (
        moved.dev !== input.expectedOpenIdentity.dev
        || moved.ino !== input.expectedOpenIdentity.ino
      )
    )
  ) {
    const record = quarantine(
      input.record,
      "Workflow Package Run input changed while moving to its deletion tombstone.",
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  if (await pathEntryExists(input.file)) {
    const record = quarantine(
      input.record,
      "Workflow Package Run input path was replaced during deletion.",
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  const current = await fs.lstat(input.tombstone);
  if (
    current.isSymbolicLink()
    || !current.isFile()
    || current.dev !== moved.dev
    || current.ino !== moved.ino
  ) {
    const record = quarantine(
      input.record,
      "Workflow Package Run input deletion tombstone changed before removal.",
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  try {
    const runDirectory = await assertRunDirectoryContained(input.record.runId);
    if (path.resolve(path.dirname(input.tombstone)) !== path.resolve(runDirectory)) {
      throw new Error("Workflow Package Run input deletion path is outside its Run directory.");
    }
    await fs.unlink(input.tombstone).catch((error: unknown) => {
      if (!missingFile(error)) throw error;
    });
  } catch (error) {
    const record = quarantine(
      input.record,
      error instanceof Error ? error.message : String(error),
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  let bytesReappeared: boolean;
  try {
    bytesReappeared = await pathEntryExists(input.file)
      || (await deletionTombstones(input.record, input.file)).length > 0;
  } catch (error) {
    const record = quarantine(
      input.record,
      error instanceof Error ? error.message : String(error),
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  if (bytesReappeared) {
    const record = quarantine(
      input.record,
      "Workflow Package Run input bytes reappeared while deletion was settling.",
      input.at,
    );
    return { outcome: "quarantined", input: record };
  }
  const record = markDeleted(input.record, input.at);
  return record.state === "deleted"
    ? { outcome: "deleted", input: record }
    : { outcome: "quarantined", input: record };
}

/** Delete only an eligible exact file. Mismatches are quarantined, never erased. */
export async function cleanupEligibleWorkflowPackageRunInput(
  input: WorkflowPackageRunInputIdentity & { readonly recordedAt?: string },
): Promise<WorkflowPackageRunInputCleanupResult> {
  let record = requiredRecord(input);
  if (record.state === "deleted") return { outcome: "already-deleted", input: record };
  if (record.state === "quarantined") return { outcome: "quarantined", input: record };
  if (!cleanupEligible(record)) return { outcome: "not-eligible", input: record };
  const at = recordedAt(input.recordedAt);
  record = markDeleting(record, at);
  if (record.state === "deleted") return { outcome: "already-deleted", input: record };
  if (record.state === "quarantined") return { outcome: "quarantined", input: record };
  if (record.state !== "deleting") return { outcome: "not-eligible", input: record };
  const file = recordPath(record);
  let tombstones: string[];
  try {
    tombstones = await deletionTombstones(record, file);
  } catch (error) {
    record = quarantine(record, error instanceof Error ? error.message : String(error), at);
    return { outcome: "quarantined", input: record };
  }
  try {
    await assertBindingClaimExact(
      path.join(INPUT_DIR, WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE, record.runId),
      record,
    );
  } catch (error) {
    if (missingFile(error)) {
      if (!(await pathEntryExists(file)) && tombstones.length === 0) {
        record = markDeleted(record, at);
        return record.state === "deleted"
          ? { outcome: "deleted", input: record }
          : { outcome: "quarantined", input: record };
      }
    }
    record = quarantine(record, error instanceof Error ? error.message : String(error), at);
    return { outcome: "quarantined", input: record };
  }
  if (tombstones.length > 0) {
    if (tombstones.length !== 1 || await pathEntryExists(file)) {
      record = quarantine(
        record,
        "Workflow Package Run input has conflicting deletion paths.",
        at,
      );
      return { outcome: "quarantined", input: record };
    }
    return settleDeletionTombstone({ record, file, tombstone: tombstones[0], at });
  }
  let opened: ExactFileIdentity;
  try {
    opened = await identifyExactRegularFile(file);
  } catch (error) {
    if (missingFile(error)) {
      try {
        tombstones = await deletionTombstones(record, file);
      } catch (containmentError) {
        record = quarantine(
          record,
          containmentError instanceof Error
            ? containmentError.message
            : String(containmentError),
          at,
        );
        return { outcome: "quarantined", input: record };
      }
      if (tombstones.length === 1) {
        return settleDeletionTombstone({ record, file, tombstone: tombstones[0], at });
      }
      if (tombstones.length === 0) {
        record = markDeleted(record, at);
        return record.state === "deleted"
          ? { outcome: "deleted", input: record }
          : { outcome: "quarantined", input: record };
      }
      record = quarantine(
        record,
        "Workflow Package Run input has multiple interrupted deletion tombstones.",
        at,
      );
      return { outcome: "quarantined", input: record };
    }
    record = quarantine(record, error instanceof Error ? error.message : String(error), at);
    return { outcome: "quarantined", input: record };
  }
  if (!exactIdentity(opened, record)) {
    record = quarantine(
      record,
      "Workflow Package Run input identity differs during cleanup.",
      at,
    );
    return { outcome: "quarantined", input: record };
  }
  try {
    const runDirectory = await assertRunDirectoryContained(record.runId);
    if (path.resolve(path.dirname(file)) !== path.resolve(runDirectory)) {
      throw new Error("Workflow Package Run input deletion path is outside its Run directory.");
    }
  } catch (error) {
    record = quarantine(record, error instanceof Error ? error.message : String(error), at);
    return { outcome: "quarantined", input: record };
  }
  const tombstone = path.join(path.dirname(file), deletionTombstoneName(record));
  try {
    await fs.rename(file, tombstone);
  } catch (error) {
    if (!missingFile(error)) throw error;
    try {
      tombstones = await deletionTombstones(record, file);
    } catch (containmentError) {
      record = quarantine(
        record,
        containmentError instanceof Error
          ? containmentError.message
          : String(containmentError),
        at,
      );
      return { outcome: "quarantined", input: record };
    }
    if (tombstones.length === 1 && !(await pathEntryExists(file))) {
      return settleDeletionTombstone({ record, file, tombstone: tombstones[0], at });
    }
    if (tombstones.length === 0 && !(await pathEntryExists(file))) {
      record = markDeleted(record, at);
      return record.state === "deleted"
        ? { outcome: "deleted", input: record }
        : { outcome: "quarantined", input: record };
    }
    record = quarantine(
      record,
      "Workflow Package Run input path changed before its deletion rename.",
      at,
    );
    return { outcome: "quarantined", input: record };
  }
  return settleDeletionTombstone({
    record,
    file,
    tombstone,
    expectedOpenIdentity: opened,
    at,
  });
}

/**
 * Crash reconciliation is deliberately database-led. It never sweeps unknown
 * namespace files and never removes a path unless its immutable row is eligible.
 */
export async function reconcileWorkflowPackageRunInputs(input?: {
  readonly runId?: string;
  readonly recordedAt?: string;
}): Promise<WorkflowPackageRunInputReconcileSummary> {
  const records = readWorkflowPackageRunInputs(input?.runId).filter(
    (record) => record.state === "ready"
      || record.state === "retained"
      || record.state === "deleting",
  );
  let verified = 0;
  let deleted = 0;
  let quarantined = 0;
  let notEligible = 0;
  const errors: string[] = [];
  for (const original of records) {
    try {
      if (original.state !== "deleting" && !cleanupEligible(original)) {
        await verifyWorkflowPackageRunInput(original);
        verified += 1;
        notEligible += 1;
        continue;
      }
      const result = await cleanupEligibleWorkflowPackageRunInput({
        ...original,
        recordedAt: input?.recordedAt,
      });
      if (result.outcome === "deleted" || result.outcome === "already-deleted") deleted += 1;
      else if (result.outcome === "quarantined") quarantined += 1;
      else notEligible += 1;
    } catch (error) {
      const latest = readWorkflowPackageRunInput(original);
      if (latest?.state === "quarantined") quarantined += 1;
      else errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return {
    examined: records.length,
    verified,
    deleted,
    quarantined,
    notEligible,
    errors,
  };
}
