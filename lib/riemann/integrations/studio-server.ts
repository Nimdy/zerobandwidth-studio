import "server-only";
import { createHash } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";

import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { getProjectReadOnly, listProjectsReadOnly } from "@/lib/projects/store";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { canonicalReceiptJson, type JsonValue } from "@/lib/receipts/types";
import { projectReceiptWithWorkflowPackageQualification, readWorkflowPackageRunQualification } from "@/lib/qualification/workflow-package-run-qualification";
import { RiemannContractError, isSha256, toCount, type ArtifactRef } from "../contracts";
import { BASELINE_PROFILE } from "../limits";
import {
  canonicalSha256,
  findArtifactsByLocator,
  findRequestKey,
  getArtifact,
  getArtifactProvenance,
  insertArtifact,
  insertArtifactProvenance,
  insertRequestKey,
  riemannWrite,
  type ArtifactRecord,
} from "../store-server";
import { artifactLocator, initializeRiemannStorage, isDiskFull, publishContentAddressed, riemannRoots, scratchAvailableBytes, stagingName } from "../storage-server";
import {
  STUDIO_EXCLUDED_KINDS,
  STUDIO_KIND_COPY,
  excludedStudioKind,
  isStudioId,
  parseStudioSource,
  studioSourceString,
  type StudioSourceKind,
  type StudioSourceRef,
} from "./studio-ref";
import { RESOLVE_SCOPE } from "./forensics-server";

/**
 * RIEMANN ⇄ STUDIO: ARCHIVING A STUDIO ARTIFACT (P11-T02/T03). docs/riemann/research/P11-studio-artifacts-2026-12-01.md.
 *
 *  - IDENTITY: a Studio artifact is named by its existing Studio identity (lib/riemann/integrations/studio-ref.ts), and
 *    its bytes are found through its OWNER: the project store's read-only snapshot (`getProjectReadOnly`) for a shot's
 *    still, clip or earlier take and a project's master or song, and the receipts owner for a Run's receipt. No path is
 *    ever accepted; the ComfyRef the owner records is resolved inside ComfyUI's own input/output directory, refusing a
 *    traversal, a symlink, a special file or anything whose real path leaves that directory.
 *  - RESOLVE copies EXACTLY those bytes into the Riemann store (content-addressed, read-only, verified) and records
 *    their Studio source, its SHA-256 and what the owner recorded, as one opaque-source artifact owned by "studio".
 *    The original is only ever opened read-only, without following a link, and must be the same unmodified object
 *    (device, inode, size, mtime, ctime) after the read as before it; otherwise nothing is published.
 *  - NOTHING IN STUDIO CHANGES: no project field, shot, take, adoption or file is written, moved or deleted. A restore
 *    makes a NEW Riemann artifact (restored-file) and is offered as a download; it never writes into a project.
 *  - SEPARATE STORES: the Riemann root may not contain, or sit inside, ComfyUI's input or output directory. Riemann
 *    publishes, cleans attempts and removes staging under its own root, so an overlap could land on a Studio
 *    original; resolve refuses it (`riemann_store_overlaps_studio_media`) before reading anything.
 *
 * A copy is a storage transformation of exact bytes. It does not accept, approve or adopt anything, and it qualifies
 * nothing about the artifact's content.
 */

export const STUDIO_COPY_SCHEMA = "riemann-studio-artifact-copy/v1" as const;
export const STUDIO_COPY_STATEMENT = "An exact copy of the Studio artifact's bytes, read through its Studio owner. The original was neither moved nor changed, and nothing in the project was adopted, accepted or replaced.";
export const STUDIO_RESOLVE_FIELDS = ["owner", "source", "expectedSha256"] as const;

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
  wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac",
  json: "application/json",
};

export interface StudioSourceDescription {
  readonly source: string;
  readonly kind: StudioSourceKind;
  readonly kindLabel: string;
  readonly owner: string;
  readonly label: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly shotId: string | null;
  readonly shotLabel: string | null;
  readonly runId: string | null;
  /** The file name the owner records (never a directory), or `receipt-<runId>.json` for a receipt. */
  readonly fileName: string;
  readonly extension: string | null;
  readonly mediaType: string;
}

type Located =
  | { readonly kind: "file"; readonly description: StudioSourceDescription; readonly ref: ComfyRef }
  | { readonly kind: "bytes"; readonly description: StudioSourceDescription; readonly bytes: Buffer };

const notFound = (message: string, reason: string) => new RiemannContractError("NOT_FOUND", message, { reason });

function extensionOf(fileName: string): string | null {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName);
  return match ? match[1].toLowerCase() : null;
}

/** A display label: no control characters, no '/' or '\', at most 200 characters. Never a path. */
function displayLabel(text: string): string {
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/[\/\\]/g, "-").replace(/\s+/g, " ").trim();
  return (clean || "Studio artifact").slice(0, 200);
}

function shotName(shot: Shot): string {
  return shot.label?.trim() ? shot.label.trim() : `Shot ${shot.index + 1}`;
}

function describe(ref: StudioSourceRef, fileName: string, project: Project | null, shot: Shot | null): StudioSourceDescription {
  const copy = STUDIO_KIND_COPY[ref.kind];
  const extension = extensionOf(fileName);
  const parts = [copy.label, shot ? shotName(shot) : null, project?.name ?? null, ref.kind === "run-receipt" || ref.kind === "shot-take" ? `Run ${ref.runId!.slice(0, 8)}` : null].filter(Boolean);
  return {
    source: studioSourceString(ref), kind: ref.kind, kindLabel: copy.label, owner: copy.owner, label: displayLabel(parts.join(" · ")),
    projectId: ref.projectId, projectName: project?.name ?? null, shotId: ref.shotId, shotLabel: shot ? shotName(shot) : null, runId: ref.runId,
    fileName, extension, mediaType: (extension && MEDIA_TYPES[extension]) || "application/octet-stream",
  };
}

/** The served receipt text, composed exactly as GET /api/receipts/[runId] composes it; null when that route would not answer 200. */
function servedReceiptBytes(runId: string): Buffer | null {
  const base = readGenerationReceipt(runId);
  if (base.unavailableReason !== null || base.status === "unavailable") return null;
  const receipt = projectReceiptWithWorkflowPackageQualification({ receipt: base, qualification: readWorkflowPackageRunQualification({ runId, receipt: base }) });
  return Buffer.from(canonicalReceiptJson(receipt as unknown as JsonValue), "utf8");
}

/** Find the artifact through its owner. Refusals name the missing record; nothing is written. */
async function locate(ref: StudioSourceRef): Promise<Located> {
  if (ref.kind === "run-receipt") {
    let bytes: Buffer | null;
    try { bytes = servedReceiptBytes(ref.runId!); }
    catch (error) {
      console.error("[riemann-studio] receipt read failed", error);
      throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The Run's receipt could not be read.", { reason: "receipt_unreadable" });
    }
    if (!bytes) throw notFound("No receipt is served for that Run.", "receipt_unavailable");
    return { kind: "bytes", description: describe(ref, `receipt-${ref.runId}.json`, null, null), bytes };
  }
  const project = await getProjectReadOnly(ref.projectId!);
  if (!project) throw notFound("No Studio project has that ID.", "project_missing");
  let shot: Shot | null = null;
  let media: ComfyRef | null | undefined = null;
  if (ref.kind === "project-master") media = project.finalCut?.ref;
  else if (ref.kind === "project-song") media = project.song?.ref;
  else {
    shot = project.shots.find((s) => s.id === ref.shotId) ?? null;
    if (!shot) throw notFound("The project has no shot with that ID.", "shot_missing");
    if (ref.kind === "shot-still") media = shot.keyframe;
    else if (ref.kind === "shot-clip") media = shot.clip;
    else media = (shot.takes ?? []).find((take) => take.clipRunId === ref.runId)?.clip ?? null;
  }
  if (!media || typeof media.filename !== "string" || !media.filename) {
    throw notFound(`The ${STUDIO_KIND_COPY[ref.kind].label.toLowerCase()} is not recorded on this ${shot ? "shot" : "project"}.`, "artifact_not_recorded");
  }
  return { kind: "file", description: describe(ref, media.filename, project, shot), ref: media };
}

const refused = (reason: string, message: string) => new RiemannContractError("SOURCE_CHANGED", message, { reason });

/** The ComfyRef's file inside its own ComfyUI directory, or a named refusal. Never follows a link out of it. */
async function studioFile(ref: ComfyRef): Promise<string> {
  if (ref.type !== "output" && ref.type !== "input") throw refused("unsupported_location", "Only a file in ComfyUI's output or input directory can be resolved.");
  const segments = (ref.subfolder || "").split(/[\\/]+/).filter(Boolean);
  if (segments.some((s) => s === ".." || s === ".") || /[\\/]/.test(ref.filename) || ref.filename === ".." || ref.filename === ".") {
    throw refused("path_traversal", "The recorded file name leaves its directory; it was not read.");
  }
  const base = ref.type === "input" ? INPUT_DIR : OUTPUT_DIR;
  let realBase: string;
  let realParent: string;
  try {
    realBase = await fs.realpath(base);
    realParent = await fs.realpath(path.join(base, ...segments));
  } catch {
    throw notFound("The recorded file is not on disk.", "file_missing");
  }
  const rel = path.relative(realBase, realParent);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw refused("path_traversal", "The recorded file's directory leaves ComfyUI's directory; it was not read.");
  return path.join(realParent, ref.filename);
}

function sameObject(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

export interface StudioReadHooks {
  /** Tests only: called after the last chunk is read, before the after-read identity check. */
  readonly afterRead?: (file: string) => Promise<void> | void;
}

/**
 * Read the original read-only, without following a link, hashing exactly the bytes read; `sink` receives them. The
 * object must be a regular file within the input bound, and the same unmodified object after the read as before.
 */
async function readStudioBytes(located: Located, sink: ((chunk: Uint8Array) => Promise<void>) | null, hooks: StudioReadHooks): Promise<{ sha256: string; byteLength: bigint }> {
  if (located.kind === "bytes") {
    if (sink) await sink(new Uint8Array(located.bytes));
    return { sha256: createHash("sha256").update(located.bytes).digest("hex"), byteLength: BigInt(located.bytes.byteLength) };
  }
  const file = await studioFile(located.ref);
  const before = await fs.lstat(file, { bigint: true }).catch(() => null);
  if (!before) throw notFound("The recorded file is not on disk.", "file_missing");
  if (!before.isFile() || before.isSymbolicLink()) throw refused("not_regular_file", "The recorded file is not a regular file.");
  if (before.size > BASELINE_PROFILE.maxExpandedBytes) throw new RiemannContractError("PAYLOAD_LIMIT", "The artifact exceeds the 4 GiB bound a Riemann input may have.", { reason: "artifact_exceeds_bound" });
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ELOOP") throw refused("not_regular_file", "The recorded file is not a regular file.");
    throw notFound("The recorded file could not be opened.", "file_missing");
  });
  const hash = createHash("sha256");
  let total = BigInt(0);
  try {
    const opened = await handle.stat({ bigint: true });
    if (!sameObject(before, opened)) throw refused("changed_while_opened", "The Studio file changed while it was opened; nothing was copied.");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      total += BigInt(bytesRead);
      if (total > before.size) throw refused("changed_while_read", "The Studio file grew while it was read; nothing was copied.");
      if (sink) await sink(new Uint8Array(chunk));
    }
    if (hooks.afterRead) await hooks.afterRead(file);
    const after = await handle.stat({ bigint: true });
    const relinked = await fs.lstat(file, { bigint: true }).catch(() => null);
    if (!relinked || !sameObject(opened, after) || !sameObject(after, relinked) || total !== after.size) {
      throw refused("changed_while_read", "The Studio file changed while it was read; nothing was copied.");
    }
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest("hex"), byteLength: total };
}

/**
 * SEPARATE STORES: the Riemann root and ComfyUI's input/output directories may not contain one another. Riemann
 * publishes, cleans attempts and removes staging only under its own root; with an overlap one of those could land on a
 * Studio original, so resolve refuses before reading anything.
 */
export async function assertSeparateStores(): Promise<void> {
  // Checked BEFORE the Riemann directories are created, so a refused configuration creates nothing among Studio media.
  // A directory that does not exist yet is resolved through its nearest existing ancestor (links included).
  const real = async (dir: string): Promise<string> => {
    const absolute = path.resolve(dir);
    try { return await fs.realpath(absolute); }
    catch {
      const parent = path.dirname(absolute);
      return parent === absolute ? absolute : path.join(await real(parent), path.basename(absolute));
    }
  };
  const riemann = await real(riemannRoots().root);
  const inside = (outer: string, inner: string) => { const rel = path.relative(outer, inner); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };
  for (const media of [OUTPUT_DIR, INPUT_DIR]) {
    const dir = await real(media);
    if (inside(dir, riemann) || inside(riemann, dir)) {
      throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The Riemann store overlaps Studio's media directory, so archiving could touch a Studio original. Point COCKPIT_RIEMANN_ROOT outside ComfyUI's input and output directories.", { reason: "riemann_store_overlaps_studio_media" });
    }
  }
}

function refFrom(source: unknown): StudioSourceRef {
  const ref = parseStudioSource(source);
  if (ref) return ref;
  const excluded = excludedStudioKind(source);
  if (excluded) throw new RiemannContractError("FORMAT_UNSUPPORTED", STUDIO_EXCLUDED_KINDS[excluded], { reason: "kind_excluded", kind: excluded });
  throw new RiemannContractError("SPEC_INVALID", "source must name a supported Studio artifact (studio:<kind>:<ids>), never a path.", { reason: "source_invalid" });
}

/** The copies already made of this source with these exact bytes (one is reused instead of copying again). */
function existingCopy(source: string, sha256: string): ArtifactRecord | null {
  for (const artifact of findArtifactsByLocator("opaque-source", "studio", artifactLocator(sha256))) {
    if (getArtifactProvenance(artifact.artifactId)?.provenance.source === source) return artifact;
  }
  return null;
}

export interface StudioSourceView extends StudioSourceDescription {
  readonly sha256: string;
  readonly byteLength: string;
  /** The Riemann artifact already holding these exact bytes from this source, if one exists. */
  readonly resolvedArtifactId: string | null;
}

/** Describe one Studio artifact and hash its bytes now (read only). */
export async function describeStudioSource(source: unknown): Promise<StudioSourceView> {
  const ref = refFrom(source);
  const located = await locate(ref);
  const identity = await readStudioBytes(located, null, {});
  const prior = existingCopy(located.description.source, identity.sha256);
  return { ...located.description, sha256: identity.sha256, byteLength: toCount(identity.byteLength), resolvedArtifactId: prior?.artifactId ?? null };
}

export interface StudioListing {
  readonly projects?: { projectId: string; name: string; shotCount: number; updatedAt: string | null }[];
  readonly project?: { projectId: string; name: string };
  readonly sources?: { source: string; kind: StudioSourceKind; kindLabel: string; label: string; fileName: string; byteLength: string | null; available: boolean; reason: string | null }[];
  readonly excluded: { kind: string; reason: string }[];
}

async function sizeOf(ref: ComfyRef): Promise<{ byteLength: string | null; available: boolean; reason: string | null }> {
  try {
    const file = await studioFile(ref);
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink()) return { byteLength: null, available: false, reason: "Not a regular file." };
    if (stat.size > BASELINE_PROFILE.maxExpandedBytes) return { byteLength: toCount(stat.size), available: false, reason: "Larger than the 4 GiB input bound." };
    return { byteLength: toCount(stat.size), available: true, reason: null };
  } catch (error) {
    return { byteLength: null, available: false, reason: error instanceof RiemannContractError && error.details.reason === "path_traversal" ? "Its recorded name leaves its directory." : "The file is not on disk." };
  }
}

/**
 * The read-only picker listing: with no project, the projects; with one, every supported artifact it records (sizes
 * from lstat, nothing hashed), plus the receipts of the Runs that drew its current stills and clips.
 */
export async function listStudioSources(projectId: string | null): Promise<StudioListing> {
  const excluded = Object.entries(STUDIO_EXCLUDED_KINDS).map(([kind, reason]) => ({ kind, reason }));
  if (projectId === null) {
    const projects = await listProjectsReadOnly();
    return { projects: projects.map((p) => ({ projectId: p.id, name: p.name, shotCount: p.shots.length, updatedAt: p.updatedAt ?? null })), excluded };
  }
  if (!isStudioId(projectId)) throw new RiemannContractError("INVALID_ID", "projectId must be a Studio record ID.");
  const project = await getProjectReadOnly(projectId);
  if (!project) throw notFound("No Studio project has that ID.", "project_missing");
  const sources: NonNullable<StudioListing["sources"]> = [];
  const add = async (ref: StudioSourceRef, media: ComfyRef | null | undefined, shot: Shot | null) => {
    if (!media?.filename) return;
    const d = describe(ref, media.filename, project, shot);
    sources.push({ source: d.source, kind: d.kind, kindLabel: d.kindLabel, label: d.label, fileName: d.fileName, ...(await sizeOf(media)) });
  };
  const receipts = new Set<string>();
  for (const shot of [...project.shots].sort((a, b) => a.index - b.index)) {
    await add({ kind: "shot-still", projectId, shotId: shot.id, runId: null }, shot.keyframe, shot);
    await add({ kind: "shot-clip", projectId, shotId: shot.id, runId: null }, shot.clip, shot);
    for (const take of shot.takes ?? []) {
      if (take.clipRunId && isStudioId(take.clipRunId)) await add({ kind: "shot-take", projectId, shotId: shot.id, runId: take.clipRunId }, take.clip, shot);
    }
    for (const runId of [shot.keyframeRunId, shot.clipRunId]) if (runId && isStudioId(runId)) receipts.add(runId);
  }
  await add({ kind: "project-master", projectId, shotId: null, runId: null }, project.finalCut?.ref, null);
  await add({ kind: "project-song", projectId, shotId: null, runId: null }, project.song?.ref, null);
  for (const runId of receipts) {
    const d = describe({ kind: "run-receipt", projectId: null, shotId: null, runId }, `receipt-${runId}.json`, null, null);
    sources.push({ source: d.source, kind: d.kind, kindLabel: d.kindLabel, label: d.label, fileName: d.fileName, byteLength: null, available: true, reason: null });
  }
  // A record whose IDs fall outside the reference grammar cannot be named, so it is not offered.
  return { project: { projectId, name: project.name }, sources: sources.filter((s) => parseStudioSource(s.source) !== null), excluded };
}

export interface StudioResolveResult {
  readonly artifact: ArtifactRef;
  readonly source: StudioSourceView & { readonly copied: boolean };
  readonly registered: boolean;
}

/**
 * Resolve one Studio artifact into an immutable Riemann input: validation, the owner's record and the caller's digest
 * are checked before anything is written; the bytes are copied into a private staging file while they are hashed,
 * must equal expectedSha256, and are published content-addressed; then one artifact row, its provenance and the
 * request key commit together. The same source with the same bytes resolves to the same artifact.
 */
export async function resolveStudioInput(body: Record<string, unknown>, idempotencyKey: string, hooks: StudioReadHooks = {}): Promise<StudioResolveResult> {
  if (body.exportId !== undefined) throw new RiemannContractError("SPEC_INVALID", "exportId belongs to owner forensics; a Studio artifact is named by source.", { reason: "field_not_for_owner" });
  const ref = refFrom(body.source);
  if (!isSha256(body.expectedSha256)) throw new RiemannContractError("SPEC_INVALID", "expectedSha256 must be lowercase SHA-256 hex (read it from GET /api/riemann/inputs/studio?source=…).");
  const source = studioSourceString(ref);
  const expectedSha256 = body.expectedSha256;
  const requestSha256 = canonicalSha256({ owner: "studio", source, expectedSha256 });
  const prior = findRequestKey(RESOLVE_SCOPE, idempotencyKey);
  if (prior && prior.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already resolved a different request.");
  if (process.env.ZB_RIEMANN_ENABLED === "0") throw new RiemannContractError("HOST_UNQUALIFIED", "ZB_RIEMANN_ENABLED=0 turns the Riemann Lab off on this host.");
  await assertSeparateStores();

  const located = await locate(ref);
  const description = located.description;
  const declared = located.kind === "bytes" ? BigInt(located.bytes.byteLength)
    : await fs.lstat(await studioFile(located.ref), { bigint: true }).then((stat) => stat.size, () => BigInt(0));
  const free = BigInt(await scratchAvailableBytes());
  // The staging copy plus its published object must fit with the scratch reserve (the upload rule).
  if (free < declared * BigInt(2) + BigInt(1024) ** BigInt(3)) throw new RiemannContractError("UPLOAD_CAPACITY", "Scratch space cannot hold this copy and its published object with the protected reserve.");

  const roots = await initializeRiemannStorage();
  const staging = stagingName(roots.inputs, "studio");
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(staging, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const out = handle;
    const identity = await readStudioBytes(located, async (chunk) => {
      let offset = 0;
      while (offset < chunk.byteLength) offset += (await out.write(chunk, offset, chunk.byteLength - offset)).bytesWritten;
    }, hooks);
    await handle.sync();
    await handle.close();
    handle = null;
    if (identity.sha256 !== expectedSha256) {
      throw new RiemannContractError("SOURCE_CHANGED", "The Studio artifact's bytes no longer hash to expectedSha256; describe it again before resolving.", { reason: "digest_mismatch" });
    }
    // The same source with the same bytes reuses its copy (the original was just re-read and re-hashed).
    const existing = existingCopy(source, identity.sha256);
    if (existing) {
      await fs.unlink(staging).catch(() => undefined);
      return riemannWrite(() => finish(existing, false));
    }
    const locator = await publishContentAddressed(staging, { sha256: identity.sha256, byteLength: identity.byteLength });
    return riemannWrite(() => {
      const again = existingCopy(source, identity.sha256);
      if (again) return finish(again, false);
      const artifact = insertArtifact({ sha256: identity.sha256, byteLength: identity.byteLength, kind: "opaque-source", owner: "studio", locator });
      insertArtifactProvenance(artifact.artifactId, description.label, {
        kind: "studio_artifact_copy", schema: STUDIO_COPY_SCHEMA, owner: "studio", source,
        studioKind: description.kind, studioOwner: description.owner,
        projectId: description.projectId, projectName: description.projectName, shotId: description.shotId, shotLabel: description.shotLabel, runId: description.runId,
        fileName: description.fileName, extension: description.extension, mediaType: description.mediaType,
        sourceSha256: identity.sha256, byteLength: toCount(identity.byteLength), resolvedAt: new Date().toISOString(),
        copied: true, statement: STUDIO_COPY_STATEMENT,
        ...(description.kind === "run-receipt" ? { snapshot: "The receipt text exactly as GET /api/receipts/[runId] served it when it was resolved; a later read may differ if its projection changes." } : {}),
      });
      return finish(artifact, true);
    });
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await fs.unlink(staging).catch(() => undefined);
    if (!(error instanceof RiemannContractError) && isDiskFull(error)) throw new RiemannContractError("DISK_FULL", "Scratch space ran out while copying the Studio artifact; nothing was published.", { reason: "copy_no_space" });
    throw error;
  }

  /** Inside the write transaction: the key (checked again for a race) and the answer. */
  function finish(artifact: ArtifactRecord, registered: boolean): StudioResolveResult {
    const raced = findRequestKey(RESOLVE_SCOPE, idempotencyKey);
    if (raced && raced.requestSha256 !== requestSha256) throw new RiemannContractError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key already resolved a different request.");
    if (!raced) insertRequestKey(RESOLVE_SCOPE, idempotencyKey, requestSha256, artifact.artifactId);
    return {
      artifact: { artifactId: artifact.artifactId, sha256: artifact.sha256, byteLength: artifact.byteLength, kind: artifact.kind, owner: artifact.owner },
      source: { ...description, sha256: artifact.sha256, byteLength: artifact.byteLength, resolvedArtifactId: artifact.artifactId, copied: true },
      registered,
    };
  }
}

/** The Studio copy provenance of an artifact, or null. Used by restore receipts and the download name. */
export function studioCopyOf(artifactId: string): { source: string; fileName: string; extension: string | null; sourceSha256: string } | null {
  const record = getArtifactProvenance(artifactId)?.provenance;
  if (!record || record.schema !== STUDIO_COPY_SCHEMA || typeof record.source !== "string" || typeof record.sourceSha256 !== "string") return null;
  const extension = typeof record.extension === "string" && /^[a-z0-9]{1,8}$/.test(record.extension) ? record.extension : null;
  return { source: record.source, fileName: typeof record.fileName === "string" ? record.fileName : "", extension, sourceSha256: record.sourceSha256 };
}

/**
 * The original's extension for a download of a Studio copy, or of a restored file whose bytes EQUAL a Studio copy it
 * descends from (restored-file → container → … → copy, at most four links). Null for anything else, so a restored
 * file that differs from its source is never named as if it were the original.
 */
export function studioDownloadExtension(artifact: Pick<ArtifactRecord, "artifactId" | "sha256" | "kind" | "parents">): string | null {
  let current: Pick<ArtifactRecord, "artifactId" | "parents"> | null = artifact;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const copy = studioCopyOf(current.artifactId);
    if (copy) return copy.sourceSha256 === artifact.sha256 ? copy.extension : null;
    current = current.parents.length === 1 ? getArtifact(current.parents[0]) : null;
  }
  return null;
}
