import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ForensicError, forensicId, parseArtifactRef, type ArtifactRef, type ArtifactRole } from "./contracts";

export const FORENSIC_MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
export const FORENSIC_UPLOAD_TIMEOUT_MS = 120_000;
export const FORENSIC_MAX_DERIVED_BYTES = 512 * 1024 * 1024;
export const FORENSIC_MAX_READ_BYTES = 16 * 1024 * 1024;
export type OpaqueBody = AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;
export interface FileIdentity { readonly sha256: string; readonly byteLength: number }

/** Configuration is server-owned. No browser path is accepted by any storage operation. */
export function forensicRoots() {
  const root = path.resolve(process.env.COCKPIT_FORENSICS_ROOT?.trim() || path.join(process.cwd(), "data", "forensics"));
  return { root, originals: path.join(root, "originals"), derived: path.join(root, "derived"), scratch: path.join(root, "scratch"), exports: path.join(root, "exports") } as const;
}

/** Walk ancestors as well as the final component; mkdir never follows a pre-existing symlink. */
async function directory(directoryPath: string, create: boolean): Promise<void> {
  const absolute = path.resolve(directoryPath);
  let walked = path.parse(absolute).root;
  for (const segment of absolute.slice(walked.length).split(path.sep).filter(Boolean)) {
    walked = path.join(walked, segment);
    let stat;
    try { stat = await fs.lstat(walked); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || !create) throw error;
      await fs.mkdir(walked, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
      stat = await fs.lstat(walked);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ForensicError("Forensic storage ancestor is not a real directory.", 409, "storage-escape");
  }
  if (await fs.realpath(absolute) !== absolute) throw new ForensicError("Forensic storage root resolves elsewhere.", 409, "storage-escape");
}

export async function initializeForensicStorage(): Promise<void> {
  const roots = forensicRoots();
  for (const dir of [roots.root, roots.originals, roots.derived, roots.scratch, roots.exports]) {
    await directory(dir, true);
    const stat = await fs.lstat(dir);
    if ((stat.mode & 0o077) !== 0) throw new ForensicError("Forensic private directories must be owner-only (0700).", 409, "storage-permissions");
  }
}

async function syncDirectory(dir: string): Promise<void> {
  const handle = await fs.open(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
function sameFile(a: BigIntStats, b: BigIntStats): boolean { return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs; }
function checkFile(stat: BigIntStats, links = 1): void { if (!stat.isFile() || stat.nlink !== BigInt(links)) throw new ForensicError("Forensic object must have its exact permitted link count.", 409, "artifact-integrity"); }

/** Exact descriptor inspection, no parsing and no read-time initialization. */
export async function hashForensicFile(file: string, maxBytes = Number.MAX_SAFE_INTEGER, sink?: (chunk: Buffer) => Promise<void>, expectedLinks = 1): Promise<FileIdentity> {
  await directory(path.dirname(file), false);
  const lexical = await fs.lstat(file, { bigint: true });
  if (lexical.isSymbolicLink()) throw new ForensicError("Forensic symlink refused.", 409, "artifact-integrity");
  checkFile(lexical, expectedLinks);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true }); checkFile(before, expectedLinks);
    if (!sameFile(lexical, before) || before.size > BigInt(maxBytes) || before.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new ForensicError("Forensic object changed or exceeds its byte limit.", 409, "artifact-integrity");
    const digest = createHash("sha256"); const buffer = Buffer.allocUnsafe(1024 * 1024); let position = 0;
    while (position < Number(before.size)) {
      const read = await handle.read(buffer, 0, Math.min(buffer.length, Number(before.size) - position), position);
      if (!read.bytesRead) throw new ForensicError("Forensic object truncated during read.", 409, "artifact-integrity");
      const chunk = buffer.subarray(0, read.bytesRead); digest.update(chunk); if (sink) await sink(chunk); position += read.bytesRead;
    }
    const after = await handle.stat({ bigint: true }); const final = await fs.lstat(file, { bigint: true });
    checkFile(after, expectedLinks); checkFile(final, expectedLinks);
    if (!sameFile(before, after) || !sameFile(after, final) || final.isSymbolicLink()) throw new ForensicError("Forensic object changed during read.", 409, "artifact-integrity");
    await directory(path.dirname(file), false);
    return { sha256: digest.digest("hex"), byteLength: position };
  } finally { await handle.close(); }
}

function objectPath(artifact: ArtifactRef): string {
  const value = parseArtifactRef(artifact);
  return path.join(forensicRoots()[value.storage], value.sha256.slice(0, 2), value.sha256);
}
export async function verifyArtifact(artifact: ArtifactRef): Promise<string> {
  const value = parseArtifactRef(artifact); const file = objectPath(value);
  const identity = await hashForensicFile(file, value.byteLength);
  if (identity.sha256 !== value.sha256 || identity.byteLength !== value.byteLength) throw new ForensicError("Forensic artifact bytes no longer match their sealed identity.", 409, "artifact-integrity");
  return file;
}
/** The first `limit` bytes of an artifact, read while the whole file is hashed against its sealed identity. */
export async function readVerifiedArtifactHead(artifact: ArtifactRef, limit: number): Promise<Buffer> {
  const value = parseArtifactRef(artifact), chunks: Buffer[] = []; let kept = 0;
  const identity = await hashForensicFile(objectPath(value), value.byteLength, async (chunk) => {
    if (kept < limit) { const part = Buffer.from(chunk.subarray(0, limit - kept)); chunks.push(part); kept += part.length; }
  });
  if (identity.sha256 !== value.sha256 || identity.byteLength !== value.byteLength) throw new ForensicError("Forensic artifact bytes no longer match their sealed identity.", 409, "artifact-integrity");
  return Buffer.concat(chunks);
}
export async function readArtifactBytes(artifact: ArtifactRef, maximum = FORENSIC_MAX_READ_BYTES): Promise<Buffer> {
  if (artifact.byteLength > maximum) throw new ForensicError("Artifact exceeds bounded read size.", 413);
  const chunks: Buffer[] = [];
  const observed = await hashForensicFile(objectPath(artifact), maximum, async (chunk) => { chunks.push(Buffer.from(chunk)); });
  if (observed.sha256 !== artifact.sha256 || observed.byteLength !== artifact.byteLength) throw new ForensicError("Forensic artifact integrity differs.", 409, "artifact-integrity");
  return Buffer.concat(chunks);
}

/** Verify and serve through the SAME descriptor. Never verify a path then reopen it. */
export async function openVerifiedForensicFile(file: string, expected: FileIdentity, range?: { start: number; end: number }): Promise<{ stream: ReadableStream<Uint8Array>; byteLength: number }> {
  if (range && (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.end >= expected.byteLength)) throw new ForensicError("Forensic byte range is outside its verified artifact.", 416);
  await directory(path.dirname(file), false);
  const lexical = await fs.lstat(file, { bigint: true }); checkFile(lexical);
  if (lexical.isSymbolicLink()) throw new ForensicError("Forensic symlink refused.", 409);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await handle.close(); } };
  try {
    const before = await handle.stat({ bigint: true }); checkFile(before);
    if (!sameFile(before, lexical) || before.size !== BigInt(expected.byteLength)) throw new ForensicError("Forensic download identity changed.", 409);
    const hash = createHash("sha256"); const buffer = Buffer.allocUnsafe(1024 * 1024); let offset = 0;
    while (offset < expected.byteLength) {
      const read = await handle.read(buffer, 0, Math.min(buffer.length, expected.byteLength - offset), offset);
      if (!read.bytesRead) throw new ForensicError("Forensic download was truncated.", 409);
      hash.update(buffer.subarray(0, read.bytesRead)); offset += read.bytesRead;
    }
    if (hash.digest("hex") !== expected.sha256 || !sameFile(before, await handle.stat({ bigint: true }))) throw new ForensicError("Forensic download integrity failed.", 409);
    offset = range?.start ?? 0;
    const end = range ? range.end + 1 : expected.byteLength;
    return { byteLength: expected.byteLength, stream: new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          if (!sameFile(before, await handle.stat({ bigint: true }))) throw new ForensicError("Forensic bytes changed while downloading.", 409);
          if (offset === end) { await close(); controller.close(); return; }
          const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, end - offset));
          const read = await handle.read(chunk, 0, chunk.length, offset);
          if (!read.bytesRead || !sameFile(before, await handle.stat({ bigint: true }))) throw new ForensicError("Forensic download changed during streaming.", 409);
          offset += read.bytesRead; controller.enqueue(chunk.subarray(0, read.bytesRead));
        } catch (error) { await close(); controller.error(error); }
      },
      async cancel() { await close(); },
    }) };
  } catch (error) { await close(); throw error; }
}
export async function openVerifiedArtifact(artifact: ArtifactRef, range?: { start: number; end: number }): Promise<{ stream: ReadableStream<Uint8Array>; byteLength: number }> {
  return openVerifiedForensicFile(objectPath(parseArtifactRef(artifact)), artifact, range);
}

export async function createAttemptScratch(attemptId: string): Promise<{ directory: string; outputs: string }> {
  forensicId(attemptId); await initializeForensicStorage();
  const dir = path.join(forensicRoots().scratch, attemptId); const outputs = path.join(dir, "outputs");
  await directory(outputs, true);
  return { directory: dir, outputs };
}
export function acquisitionStagingPath(id: string): string { forensicId(id); return path.join(forensicRoots().scratch, "acquisitions", `${id}.part`); }

async function* chunks(body: OpaqueBody, timeoutMs: number): AsyncIterable<Uint8Array> {
  const reader = Symbol.asyncIterator in body ? null : (body as ReadableStream<Uint8Array>).getReader();
  const iterator = reader ? null : (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
  const deadline = performance.now() + timeoutMs;
  try {
    while (true) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new ForensicError("Evidence upload exceeded its time limit.", 408, "upload-timeout");
      let timer: ReturnType<typeof setTimeout> | undefined;
      let next: ReadableStreamReadResult<Uint8Array> | IteratorResult<Uint8Array>;
      try {
        next = await Promise.race([
          reader ? reader.read() : iterator!.next(),
          new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new ForensicError("Evidence upload exceeded its time limit.", 408, "upload-timeout")), remaining); }),
        ]);
      } finally { if (timer) clearTimeout(timer); }
      if (next.done) break;
      yield next.value;
    }
  } finally {
    // Hostile stream cleanup may itself never resolve; it cannot extend admission's deadline.
    if (reader) { void reader.cancel().catch(() => undefined); try { reader.releaseLock(); } catch { /* cancellation owns the pending read */ } }
    else if (iterator?.return) void Promise.resolve(iterator.return()).catch(() => undefined);
  }
}

export async function receiveOpaqueBytes(id: string, body: OpaqueBody, maximum = FORENSIC_MAX_UPLOAD_BYTES, timeoutMs = FORENSIC_UPLOAD_TIMEOUT_MS): Promise<FileIdentity> {
  if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum > FORENSIC_MAX_UPLOAD_BYTES) throw new ForensicError("Upload limit is outside qualified bounds.");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > FORENSIC_UPLOAD_TIMEOUT_MS) throw new ForensicError("Upload timeout is outside qualified bounds.");
  await initializeForensicStorage(); const file = acquisitionStagingPath(id); await directory(path.dirname(file), true);
  const handle = await fs.open(file, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  const hash = createHash("sha256"); let byteLength = 0;
  try {
    for await (const chunk of chunks(body, timeoutMs)) {
      if (!(chunk instanceof Uint8Array)) throw new ForensicError("Upload stream must contain bytes.");
      byteLength += chunk.byteLength;
      if (byteLength > maximum) throw new ForensicError(`Evidence exceeds the ${maximum}-byte acquisition limit.`, 413, "upload-limit");
      hash.update(chunk);
      let offset = 0;
      while (offset < chunk.length) { const written = await handle.write(chunk, offset, chunk.length - offset); if (!written.bytesWritten) throw new Error("Evidence write made no progress."); offset += written.bytesWritten; }
    }
    await handle.sync();
  } finally { await handle.close(); }
  await syncDirectory(path.dirname(file));
  return { sha256: hash.digest("hex"), byteLength };
}

/** Content-addressed install: never replace an existing name; durable before its DB availability. */
export async function installOriginal(id: string, identity: FileIdentity, onBoundary?: (boundary: "linked") => void | Promise<void>): Promise<ArtifactRef> {
  const artifact = parseArtifactRef({ id, ...identity, role: "encoded-original", storage: "originals", objectKey: identity.sha256 });
  const stage = acquisitionStagingPath(id); const target = objectPath(artifact); await initializeForensicStorage(); await directory(path.dirname(target), true);
  // A crash after link but before unlink leaves exactly these TWO names. Never relax
  // the normal reader: only the installer may reconcile a proven same-inode pair.
  try {
    const targetStat = await fs.lstat(target, { bigint: true });
    if (targetStat.nlink === BigInt(2)) {
      const stageStat = await fs.lstat(stage, { bigint: true });
      if (stageStat.isSymbolicLink() || targetStat.isSymbolicLink() || !sameFile(stageStat, targetStat)) throw new ForensicError("Interrupted original installation has conflicting links.", 409, "artifact-integrity");
      const observed = await hashForensicFile(target, identity.byteLength, undefined, 2);
      if (observed.sha256 !== identity.sha256 || observed.byteLength !== identity.byteLength) throw new ForensicError("Interrupted original installation bytes changed.", 409, "artifact-integrity");
      await fs.unlink(stage); await syncDirectory(path.dirname(stage)); await syncDirectory(path.dirname(target));
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  try {
    await verifyArtifact(artifact);
    await fs.unlink(stage).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
    return artifact;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const current = await hashForensicFile(stage, identity.byteLength);
  if (current.sha256 !== identity.sha256 || current.byteLength !== identity.byteLength) throw new ForensicError("Completed acquisition staging bytes changed.", 409, "artifact-integrity");
  await fs.chmod(stage, 0o440);
  try { await fs.link(stage, target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  await onBoundary?.("linked");
  await fs.unlink(stage);
  await syncDirectory(path.dirname(target)); await syncDirectory(path.dirname(stage));
  await verifyArtifact(artifact);
  return artifact;
}

export async function installDerivedOutput(attemptId: string, basename: string, role: Exclude<ArtifactRole, "encoded-original">, maximum = FORENSIC_MAX_DERIVED_BYTES): Promise<ArtifactRef> {
  forensicId(attemptId);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(basename) || basename.includes("..")) throw new ForensicError("Analyzer output must name one safe basename.");
  if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum > FORENSIC_MAX_DERIVED_BYTES) throw new ForensicError("Derived byte limit is outside qualified bounds.");
  await initializeForensicStorage();
  const source = path.join(forensicRoots().scratch, attemptId, "outputs", basename);
  const temporary = path.join(forensicRoots().derived, `.${randomUUID()}.part`);
  const handle = await fs.open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  let identity: FileIdentity;
  try {
    identity = await hashForensicFile(source, maximum, async (chunk) => {
      let offset = 0; while (offset < chunk.length) { const result = await handle.write(chunk, offset, chunk.length - offset); if (!result.bytesWritten) throw new Error("Derived write made no progress."); offset += result.bytesWritten; }
    });
    await handle.sync(); await handle.chmod(0o440);
  } catch (error) { await handle.close(); await fs.unlink(temporary).catch(() => undefined); throw error; }
  await handle.close();
  const artifact = parseArtifactRef({ id: randomUUID(), ...identity, role, storage: "derived", objectKey: identity.sha256 });
  const target = objectPath(artifact); await directory(path.dirname(target), true);
  try { await fs.link(temporary, target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; } finally { await fs.unlink(temporary); }
  await syncDirectory(path.dirname(target)); await verifyArtifact(artifact);
  return artifact;
}

/** Content-addressed derived object from exact bytes. Identity is the caller UUID plus the SHA-256; existing same-hash names are reused. */
export async function installDerivedObject(id: string, bytes: Uint8Array, role: Exclude<ArtifactRole, "encoded-original">, maximum = FORENSIC_MAX_DERIVED_BYTES): Promise<ArtifactRef> {
  forensicId(id);
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > FORENSIC_MAX_DERIVED_BYTES) throw new ForensicError("Derived byte limit is outside qualified bounds.");
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maximum) throw new ForensicError("Derived object bytes are empty or exceed their bound.", 413, "artifact-integrity");
  await initializeForensicStorage();
  const identity: FileIdentity = { sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.byteLength };
  const artifact = parseArtifactRef({ id, ...identity, role, storage: "derived", objectKey: identity.sha256 });
  const target = objectPath(artifact); await directory(path.dirname(target), true);
  try {
    await verifyArtifact(artifact);
    return artifact;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const temporary = path.join(forensicRoots().derived, `.${randomUUID()}.part`);
  const handle = await fs.open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    const payload = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    while (offset < payload.length) {
      const written = await handle.write(payload, offset, payload.length - offset);
      if (!written.bytesWritten) throw new Error("Derived object write made no progress.");
      offset += written.bytesWritten;
    }
    await handle.sync(); await handle.chmod(0o440);
  } catch (error) { await handle.close(); await fs.unlink(temporary).catch(() => undefined); throw error; }
  await handle.close();
  try { await fs.link(temporary, target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; } finally { await fs.unlink(temporary); }
  await syncDirectory(path.dirname(target)); await verifyArtifact(artifact);
  return artifact;
}

/** Archive writers use only generated UUID names; callers never choose destinations. */
export async function createExportFile(id: string) {
  forensicId(id); await initializeForensicStorage();
  const file = path.join(forensicRoots().exports, `${id}.tar`);
  const handle = await fs.open(file, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  return { file, handle, syncParent: () => syncDirectory(forensicRoots().exports) };
}
