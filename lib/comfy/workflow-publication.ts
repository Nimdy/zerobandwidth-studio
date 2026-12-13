import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { sha256Hex } from "./template-parity";
import {
  getWorkflowCatalog,
  readWorkflowCatalogSource,
  scanWorkflowCatalog,
  WorkflowCatalogReadError,
  type WorkflowCatalogReadOptions,
} from "./workflow-catalog";
import type {
  WorkflowCatalogArtifact,
  WorkflowCatalogSnapshot,
  WorkflowPublicationResult,
  WorkflowPublicationSnapshot,
  WorkflowPublicationState,
  WorkflowPublicationStatus,
} from "./workflow-catalog-types";

export type WorkflowPublicationErrorCode =
  | "artifact-not-found"
  | "not-publishable"
  | "stale-revision"
  | "library-unavailable"
  | "unsafe-target"
  | "target-drift"
  | "publication-failed";

export class WorkflowPublicationError extends Error {
  readonly code: WorkflowPublicationErrorCode;
  readonly status: number;

  constructor(code: WorkflowPublicationErrorCode, message: string, status: number) {
    super(message);
    this.name = "WorkflowPublicationError";
    this.code = code;
    this.status = status;
  }
}

export interface WorkflowPublicationOptions {
  /** Test/deployment override. The default points at the local ComfyUI user's library. */
  readonly libraryRoot?: string;
  /** Test/recovery override for the immutable source catalog. */
  readonly catalogReadOptions?: WorkflowCatalogReadOptions;
  /** Reuse a catalog scan for a read-only projection. Mutations always rescan. */
  readonly catalog?: WorkflowCatalogSnapshot;
}

interface LibraryRootInspection {
  available: boolean;
  lexicalRoot: string;
  realRoot: string | null;
  message: string;
}

const PUBLICATION_STATES: readonly WorkflowPublicationState[] = [
  "exact",
  "drifted",
  "missing",
  "source-invalid",
  "library-unavailable",
  "unsafe-target",
];

let publicationTail: Promise<void> = Promise.resolve();

// This is a trusted, local single-user filesystem boundary. Static paths,
// lstat/realpath containment and atomic no-overwrite links prevent accidental
// escape and clobbering. Node does not expose openat2/dirfd traversal, so a
// hostile process concurrently replacing checked parent directories is outside
// this boundary's threat model.

/**
 * Pure publication read. This function never creates, repairs, copies, or
 * removes anything in the ComfyUI workflow library.
 */
export async function getWorkflowPublicationSnapshot(
  options: WorkflowPublicationOptions = {},
): Promise<WorkflowPublicationSnapshot> {
  const checkedAt = new Date().toISOString();
  const catalog = options.catalog ?? (await readCatalog(options.catalogReadOptions));
  const library = await inspectLibraryRoot(resolveLibraryRoot(options.libraryRoot));
  const publishableArtifacts = catalog.artifacts.filter(
    (artifact) => artifact.publicationTarget !== null,
  );
  const items = await Promise.all(
    publishableArtifacts.map((artifact) => inspectPublication(artifact, library, checkedAt)),
  );
  items.sort((a, b) => a.targetRelativePath.localeCompare(b.targetRelativePath));

  const byState = Object.fromEntries(
    PUBLICATION_STATES.map((state) => [state, 0]),
  ) as Record<WorkflowPublicationState, number>;
  for (const item of items) byState[item.state] += 1;

  return {
    checkedAt,
    libraryAvailable: library.available,
    items,
    byState,
  };
}

/** Copy one pinned Visual revision exactly. Existing drift is never overwritten. */
export function publishWorkflowArtifact(
  artifactId: string,
  expectedRevisionId: string,
  options: WorkflowPublicationOptions = {},
): Promise<WorkflowPublicationResult> {
  return serializePublication(() =>
    publishWorkflowArtifactUnlocked(artifactId, expectedRevisionId, options),
  );
}

async function publishWorkflowArtifactUnlocked(
  artifactId: string,
  expectedRevisionId: string,
  options: WorkflowPublicationOptions,
): Promise<WorkflowPublicationResult> {
  const catalog = await readCatalog(options.catalogReadOptions);
  const artifact = catalog.artifacts.find((candidate) => candidate.id === artifactId);
  if (!artifact) {
    throw new WorkflowPublicationError(
      "artifact-not-found",
      "Workflow artifact not found.",
      404,
    );
  }
  if (
    artifact.publicationTarget === null ||
    artifact.format !== "ui" ||
    artifact.artifactRole !== "visual-editor" ||
    !artifact.registered ||
    !artifact.revisionVerified ||
    artifact.revisionId === null
  ) {
    throw new WorkflowPublicationError(
      "not-publishable",
      "Only a registered, hash-verified Visual Workflow revision can be published.",
      409,
    );
  }
  if (artifact.revisionId !== expectedRevisionId) {
    throw new WorkflowPublicationError(
      "stale-revision",
      `Publication was pinned to ${expectedRevisionId}, but the catalog now exposes ${artifact.revisionId}. Refresh before publishing.`,
      409,
    );
  }

  let source: Awaited<ReturnType<typeof readWorkflowCatalogSource>>;
  try {
    source = await readWorkflowCatalogSource(artifact.id, options.catalogReadOptions);
  } catch (error) {
    if (error instanceof WorkflowCatalogReadError) {
      throw new WorkflowPublicationError(
        "not-publishable",
        "The pinned source revision changed while publication was being prepared. Refresh before publishing.",
        409,
      );
    }
    throw error;
  }
  if (source.format !== "ui" || source.rawSha256 !== artifact.rawSha256) {
    throw new WorkflowPublicationError(
      "not-publishable",
      "The exact source no longer satisfies the Visual Workflow revision contract.",
      409,
    );
  }

  const library = await inspectLibraryRoot(resolveLibraryRoot(options.libraryRoot));
  if (!library.available || library.realRoot === null) {
    throw new WorkflowPublicationError("library-unavailable", library.message, 503);
  }

  const checkedAt = new Date().toISOString();
  const before = await inspectPublication(artifact, library, checkedAt);
  if (before.state === "exact") {
    return { outcome: "already-exact", publication: before };
  }
  assertMissingPublication(before);

  const target = resolveTarget(library.lexicalRoot, artifact.publicationTarget);
  await ensureSafeParentDirectories(
    library.lexicalRoot,
    library.realRoot,
    path.dirname(target),
  );

  // Recheck after directory creation so an external edit cannot be overwritten.
  const immediatelyBeforeWrite = await inspectPublication(
    artifact,
    library,
    new Date().toISOString(),
  );
  if (immediatelyBeforeWrite.state === "exact") {
    return { outcome: "already-exact", publication: immediatelyBeforeWrite };
  }
  assertMissingPublication(immediatelyBeforeWrite);

  const writeOutcome = await linkExactBytesWithoutOverwrite(target, source.rawBytes);
  const publication = await inspectPublication(artifact, library, new Date().toISOString());
  if (writeOutcome === "target-exists" && publication.state === "drifted") {
    throw new WorkflowPublicationError(
      "target-drift",
      `${publication.targetRelativePath} appeared with different bytes during publishing. It was preserved.`,
      409,
    );
  }
  if (publication.state !== "exact") {
    throw new WorkflowPublicationError(
      "publication-failed",
      `The published file did not verify as the pinned source revision (${publication.message}).`,
      500,
    );
  }
  return {
    outcome: writeOutcome === "linked" ? "published" : "already-exact",
    publication,
  };
}

function assertMissingPublication(publication: WorkflowPublicationStatus): void {
  if (publication.state === "drifted") {
    throw new WorkflowPublicationError(
      "target-drift",
      `${publication.targetRelativePath} already exists with different bytes. It was preserved.`,
      409,
    );
  }
  if (publication.state === "unsafe-target") {
    throw new WorkflowPublicationError("unsafe-target", publication.message, 409);
  }
  if (publication.state === "library-unavailable") {
    throw new WorkflowPublicationError("library-unavailable", publication.message, 503);
  }
  if (publication.state !== "missing") {
    throw new WorkflowPublicationError("not-publishable", publication.message, 409);
  }
}

async function inspectPublication(
  artifact: WorkflowCatalogArtifact,
  library: LibraryRootInspection,
  checkedAt: string,
): Promise<WorkflowPublicationStatus> {
  const targetRelativePath = artifact.publicationTarget ?? "";
  const pinnedRevisionId =
    artifact.registered && artifact.expectedRawSha256 !== null
      ? `${artifact.id}@sha256:${artifact.expectedRawSha256}`
      : null;
  const base = {
    artifactId: artifact.id,
    revisionId: artifact.revisionVerified ? artifact.revisionId : pinnedRevisionId,
    targetRelativePath,
    expectedRawSha256: artifact.expectedRawSha256,
    checkedAt,
  };

  if (
    artifact.publicationTarget === null ||
    artifact.format !== "ui" ||
    artifact.artifactRole !== "visual-editor" ||
    !artifact.registered ||
    !artifact.revisionVerified ||
    artifact.rawSha256 === null
  ) {
    return {
      ...base,
      state: "source-invalid",
      observedRawSha256: null,
      message: "The catalog source is not a registered, hash-verified Visual Workflow revision.",
    };
  }
  if (!isSafeRelativeJsonPath(artifact.publicationTarget)) {
    return {
      ...base,
      state: "unsafe-target",
      observedRawSha256: null,
      message: "The catalog publication target is not a safe relative JSON path.",
    };
  }
  if (!library.available || library.realRoot === null) {
    return {
      ...base,
      state: "library-unavailable",
      observedRawSha256: null,
      message: library.message,
    };
  }

  const target = resolveTarget(library.lexicalRoot, artifact.publicationTarget);
  const safety = await inspectExistingTargetPath(library, target);
  if (safety.kind === "missing") {
    return {
      ...base,
      state: "missing",
      observedRawSha256: null,
      message: "This exact Visual Workflow revision is not present in the ComfyUI library.",
    };
  }
  if (safety.kind === "unsafe") {
    return {
      ...base,
      state: "unsafe-target",
      observedRawSha256: null,
      message: safety.message,
    };
  }

  let raw: Uint8Array;
  try {
    raw = await fs.readFile(target);
    const realTarget = await fs.realpath(target);
    if (!isPathInside(library.realRoot, realTarget)) {
      return {
        ...base,
        state: "unsafe-target",
        observedRawSha256: null,
        message: "The ComfyUI publication target resolves outside the configured library.",
      };
    }
  } catch (error) {
    if (isMissingError(error)) {
      return {
        ...base,
        state: "missing",
        observedRawSha256: null,
        message: "This exact Visual Workflow revision is not present in the ComfyUI library.",
      };
    }
    return {
      ...base,
      state: "unsafe-target",
      observedRawSha256: null,
      message: "Could not safely read the ComfyUI publication target.",
    };
  }

  const observedRawSha256 = sha256Hex(raw);
  if (observedRawSha256 === artifact.rawSha256) {
    return {
      ...base,
      state: "exact",
      observedRawSha256,
      message: "The ComfyUI library contains this exact Visual Workflow revision.",
    };
  }
  return {
    ...base,
    state: "drifted",
    observedRawSha256,
    message: "A file exists at this library path, but its raw bytes differ from the catalog revision.",
  };
}

async function inspectLibraryRoot(lexicalRoot: string): Promise<LibraryRootInspection> {
  try {
    const stat = await fs.lstat(lexicalRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return {
        available: false,
        lexicalRoot,
        realRoot: null,
        message: "The configured ComfyUI workflow library is not a regular directory.",
      };
    }
    return {
      available: true,
      lexicalRoot,
      realRoot: await fs.realpath(lexicalRoot),
      message: "ComfyUI workflow library is available.",
    };
  } catch {
    return {
      available: false,
      lexicalRoot,
      realRoot: null,
      message: "The configured ComfyUI workflow library is unavailable.",
    };
  }
}

async function inspectExistingTargetPath(
  library: LibraryRootInspection,
  target: string,
): Promise<{ kind: "file" } | { kind: "missing" } | { kind: "unsafe"; message: string }> {
  if (library.realRoot === null) {
    return { kind: "unsafe", message: "The ComfyUI workflow library is unavailable." };
  }
  const relative = path.relative(library.lexicalRoot, target);
  const segments = relative.split(path.sep);
  let current = library.lexicalRoot;

  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (isMissingError(error)) return { kind: "missing" };
      return { kind: "unsafe", message: "Could not safely inspect the publication path." };
    }
    if (stat.isSymbolicLink()) {
      return { kind: "unsafe", message: "A ComfyUI publication path component is a symbolic link." };
    }
    const isTarget = index === segments.length - 1;
    if (isTarget && !stat.isFile()) {
      return { kind: "unsafe", message: "The ComfyUI publication target is not a regular file." };
    }
    if (!isTarget && !stat.isDirectory()) {
      return { kind: "unsafe", message: "A ComfyUI publication parent is not a directory." };
    }
  }
  return { kind: "file" };
}

async function ensureSafeParentDirectories(
  lexicalRoot: string,
  realRoot: string,
  targetParent: string,
): Promise<void> {
  const relative = path.relative(lexicalRoot, targetParent);
  if (relative === "" || relative === ".") return;
  if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new WorkflowPublicationError("unsafe-target", "Publication parent leaves the library.", 409);
  }

  let current = lexicalRoot;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      await fs.mkdir(current, { mode: 0o755 });
    } catch (error) {
      if (!isExistsError(error)) {
        throw new WorkflowPublicationError(
          "publication-failed",
          "Could not create the ComfyUI publication directory.",
          500,
        );
      }
    }

    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new WorkflowPublicationError(
        "unsafe-target",
        "A ComfyUI publication parent is not a regular directory.",
        409,
      );
    }
    const realCurrent = await fs.realpath(current);
    if (!isPathInside(realRoot, realCurrent)) {
      throw new WorkflowPublicationError(
        "unsafe-target",
        "A ComfyUI publication parent resolves outside the configured library.",
        409,
      );
    }
  }
}

async function linkExactBytesWithoutOverwrite(
  target: string,
  rawBytes: Uint8Array,
): Promise<"linked" | "target-exists"> {
  const parent = path.dirname(target);
  const temp = path.join(parent, `.${path.basename(target)}.${randomUUID()}.zb-publish-tmp`);
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(temp, "wx", 0o600);
    await handle.writeFile(rawBytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.chmod(temp, 0o644);
    await fs.link(temp, target);
    await syncDirectory(parent);
    return "linked";
  } catch (error) {
    if (isExistsError(error)) {
      return "target-exists";
    }
    if (error instanceof WorkflowPublicationError) throw error;
    throw new WorkflowPublicationError(
      "publication-failed",
      "Could not publish exact workflow bytes.",
      500,
    );
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    await fs.unlink(temp).catch(() => undefined);
  }
}

async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(directory, "r");
    await handle.sync();
  } catch {
    // The exact file is already linked. Directory fsync is best-effort on local platforms.
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

function serializePublication<T>(work: () => Promise<T>): Promise<T> {
  const run = publicationTail.then(work, work);
  publicationTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readCatalog(
  options: WorkflowCatalogReadOptions | undefined,
): Promise<WorkflowCatalogSnapshot> {
  return options ? scanWorkflowCatalog(options) : getWorkflowCatalog();
}

function resolveLibraryRoot(override: string | undefined): string {
  if (override) return path.resolve(override);
  const explicit = process.env.COMFY_WORKFLOWS_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  const comfyRoot = process.env.COMFY_DIR?.trim() || path.join(os.homedir(), "ComfyUI");
  return path.resolve(comfyRoot, "user", "default", "workflows");
}

function resolveTarget(libraryRoot: string, relativePath: string): string {
  const target = path.resolve(libraryRoot, ...relativePath.split("/"));
  if (!isPathInside(libraryRoot, target)) {
    throw new WorkflowPublicationError(
      "unsafe-target",
      "The catalog publication target leaves the ComfyUI workflow library.",
      409,
    );
  }
  return target;
}

function isSafeRelativeJsonPath(relativePath: string): boolean {
  if (typeof relativePath !== "string" || relativePath.length === 0) return false;
  if (relativePath.includes("\\") || path.posix.isAbsolute(relativePath)) return false;
  if (!relativePath.endsWith(".json") || path.posix.normalize(relativePath) !== relativePath) {
    return false;
  }
  return relativePath
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function isMissingError(error: unknown): boolean {
  return isNodeError(error) && error.code === "ENOENT";
}

function isExistsError(error: unknown): boolean {
  return isNodeError(error) && error.code === "EEXIST";
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
