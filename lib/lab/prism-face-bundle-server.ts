import "server-only";
import sharp from "sharp";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { cockpitDbPath } from "@/lib/server/sqlite";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { assertPrismFaceObservation, prismFaceRecordSha256, type PrismFaceRecord, type PrismFaceObservation } from "@/lib/receipts/prism-face-observation";
import type { JsonValue } from "@/lib/receipts/types";
const LIMIT = 9 * 1024 * 1024, CACHE_LIMIT = 512 * 1024 * 1024, MAX_FILES = 256;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const uuid = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const hash = (value: string) => /^[a-f0-9]{64}$/.test(value);
export class PrismFaceBundleValidationError extends Error {
}
export interface PrismFaceBundle {
  observation: PrismFaceObservation;
  images: {
    frame: 0 | 60 | 120;
    sha256: string;
    png: string;
  }[];
}
export function prismFaceCacheDirectory() { return path.join(path.dirname(cockpitDbPath()), "prism-face-observations"); }
function cursorName(runId: string, token: string) { if (!uuid(runId) || !uuid(token))
  throw new Error("Invalid observation cursor."); return `${runId}-${token}.cursor.json`; }
/** Nonblocking descriptor owner: no FIFO, symlink, unbounded file, or replace-during-read. */
async function readBounded(file: string, limit = LIMIT): Promise<Buffer> {
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await fd.stat();
    if (!before.isFile() || before.size < 1 || before.size > limit)
      throw new Error("Observation cache is not a bounded regular file.");
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const row = await fd.read(bytes, offset, bytes.length - offset, offset);
      if (!row.bytesRead)
        throw new Error("Observation cache ended early.");
      offset += row.bytesRead;
    }
    const after = await fd.stat();
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
      throw new Error("Observation cache changed during its read.");
    return bytes;
  }
  finally {
    await fd.close();
  }
}
function parseBundle(bytes: Buffer, manifestSha256: string): PrismFaceBundle {
  if (bytes.length > LIMIT)
    throw new PrismFaceBundleValidationError("Observation bundle exceeds its bound.");
  const raw = JSON.parse(bytes.toString("utf8")) as PrismFaceBundle;
  if (!raw || Object.keys(raw).sort().join() !== "images,observation")
    throw new PrismFaceBundleValidationError("Invalid observation bundle.");
  assertPrismFaceObservation(raw.observation, raw.observation?.authority?.runId);
  const bundle = raw.observation.bundle;
  if (!bundle || bundle.manifestSha256 !== manifestSha256 || !Array.isArray(raw.images) || raw.images.length !== 3)
    throw new PrismFaceBundleValidationError("Observation bundle manifest differs.");
  for (const [index, image] of Array.from(raw.images).entries()) {
    if (!image || Object.keys(image).sort().join() !== "frame,png,sha256" || image.frame !== [0, 60, 120][index] || typeof image.png !== "string" || image.png.length > 2796204)
      throw new PrismFaceBundleValidationError("Invalid observation PNG entry.");
    const data = Buffer.from(image.png, "base64"), expected = bundle.manifest.images[index];
    if (data.toString("base64") !== image.png || data.length !== expected.byteLength || image.frame !== expected.frame || image.sha256 !== expected.sha256 || sha(data) !== expected.sha256 || data.length < 33 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || data.readUInt32BE(8) !== 13 || data.toString("ascii", 12, 16) !== "IHDR" || data.readUInt32BE(16) !== 960 || data.readUInt32BE(20) !== 544)
      throw new PrismFaceBundleValidationError("Observation PNG bytes or geometry differ from its frozen manifest.");
  }
  return raw;
}
async function verifyPixels(bundle: PrismFaceBundle): Promise<PrismFaceBundle> {
  for (const [index, image] of bundle.images.entries()) {
    const { data, info } = await sharp(Buffer.from(image.png, "base64"), { limitInputPixels: 960 * 544, failOn: "error" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== 960 || info.height !== 544 || info.channels !== 3)
      throw new PrismFaceBundleValidationError("Observation PNG decoded geometry differs.");
    const fact = bundle.observation.faces?.frames[index];
    if (fact && sha(data) !== fact.rgbSha256)
      throw new PrismFaceBundleValidationError("Observation face RGB identity differs from its exact PNG pixels.");
  }
  return bundle;
}
async function room(directory: string, extra: number) {
  // Admission only, no eviction or read-side mutation. A full cache preserves receipt facts without pictures.
  let count = 0, total = 0;
  const dir = await fs.opendir(directory);
  try {
    for await (const item of dir) {
      if (++count > MAX_FILES)
        throw new Error("Early observation cache is full.");
      const stat = await fs.lstat(path.join(directory, item.name));
      if (!stat.isFile() || stat.isSymbolicLink())
        throw new Error("Unexpected observation cache entry.");
      total += stat.size;
      if (total + extra > CACHE_LIMIT)
        throw new Error("Early observation cache is full.");
    }
  }
  finally {
    await dir.close().catch(() => { });
  }
  if (count + 2 > MAX_FILES)
    throw new Error("Early observation cache is full.");
}
async function publish(file: string, bytes: Buffer, assertLive: () => void) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  let handle;
  let linked = false;
  try {
    assertLive();
    handle = await fs.open(temporary, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    assertLive();
    try {
      await fs.link(temporary, file);
      linked = true;
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST")
        throw error;
      const prior = await readBounded(file, Math.max(LIMIT, bytes.length));
      if (!prior.equals(bytes))
        throw new Error("Immutable observation cache identity already has different bytes.");
    }
    try { assertLive(); }
    catch(error) {
      // Roll back only the new hard link from this invocation, never an existing immutable file.
      if(linked) {
        const own=await fs.lstat(temporary).catch(()=>null),visible=await fs.lstat(file).catch(()=>null);
        if(own&&visible&&own.dev===visible.dev&&own.ino===visible.ino)await fs.unlink(file).catch(()=>{});
      }
      throw error;
    }
  }
  finally {
    await handle?.close().catch(() => { });
    await fs.unlink(temporary).catch(() => { });
  }
}
/** Only the strict worker owner writes. Python returns bytes through bounded stdout. */
export async function publishPrismFaceBundle(record: PrismFaceRecord, images: PrismFaceBundle["images"], assertLive: () => void, directory = prismFaceCacheDirectory()): Promise<PrismFaceObservation> {
  const frozen = structuredClone(record);
  if (!frozen.tiny || images.length !== 3)
    throw new Error("No exact decoded PNGs for this observation.");
  const manifest = { version: 1 as const, recordSha256: prismFaceRecordSha256(frozen), images: images.map((image, index) => ({ frame: image.frame, sha256: image.sha256, byteLength: frozen.tiny!.frames[index].byteLength })) };
  const observation: PrismFaceObservation = { ...frozen, bundle: { manifestSha256: stableJsonSha256(manifest as unknown as JsonValue), manifest } };
  const bytes = Buffer.from(JSON.stringify({ observation, images }));
  try {
    await verifyPixels(parseBundle(bytes, observation.bundle!.manifestSha256));
  }
  catch (error) {
    if (error instanceof PrismFaceBundleValidationError) throw error;
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Validating a Prism face bundle failed", error);
    throw new PrismFaceBundleValidationError("Observation pixels or provenance are invalid.");
  }
  assertLive();
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  assertLive();
  await room(directory, bytes.length + 1024);
  assertLive();
  const name = `${record.authority.runId}-${observation.bundle!.manifestSha256}.bundle.json`;
  await publish(path.join(directory, name), bytes, assertLive);
  // Deterministic attempt cursor is published last. Reclaim reads this exact token, never scans plausible files.
  const cursor = Buffer.from(JSON.stringify({ version: 1, runId: record.authority.runId, attemptToken: record.attempt.token, manifestSha256: observation.bundle!.manifestSha256 }));
  await publish(path.join(directory, cursorName(record.authority.runId, record.attempt.token)), cursor, assertLive);
  return observation;
}
export async function readPrismFaceBundle(manifestSha256: string, directory = prismFaceCacheDirectory()): Promise<PrismFaceBundle | null> {
  if (!hash(manifestSha256))
    throw new Error("Invalid observation manifest SHA.");
  try {
    const candidates = await boundedNames(directory);
    const names = candidates.filter(name => name.endsWith(`-${manifestSha256}.bundle.json`));
    if (!names.length)
      return null;
    if (names.length !== 1)
      throw new Error("Ambiguous observation bundle ownership.");
    const bundle = await verifyPixels(parseBundle(await readBounded(path.join(directory, names[0])), manifestSha256));
    if (names[0] !== `${bundle.observation.authority.runId}-${manifestSha256}.bundle.json`)
      throw new Error("Observation bundle filename belongs to another Run.");
    return bundle;
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return null;
    throw error;
  }
}
export async function recoverPrismFaceBundle(runId: string, attemptToken: string, directory = prismFaceCacheDirectory()): Promise<PrismFaceBundle | null> {
  try {
    const raw = JSON.parse((await readBounded(path.join(directory, cursorName(runId, attemptToken)), 1024)).toString("utf8"));
    if (!raw || Object.keys(raw).sort().join() !== "attemptToken,manifestSha256,runId,version" || raw.version !== 1 || raw.runId !== runId || raw.attemptToken !== attemptToken || !hash(raw.manifestSha256))
      throw new Error("Observation cursor identity differs.");
    const bundle = await readPrismFaceBundle(raw.manifestSha256, directory);
    if (bundle && (bundle.observation.authority.runId !== runId || bundle.observation.attempt.token !== attemptToken))
      throw new Error("Observation bundle belongs to another attempt.");
    return bundle;
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return null;
    throw error;
  }
}
/** Bounded listing shared by exact cache reads and the existing locked Lab purge. */
async function boundedNames(directory: string): Promise<string[]> {
  const names: string[] = [];
  let dir;
  try {
    dir = await fs.opendir(directory);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return names;
    throw error;
  }
  try {
    for await (const item of dir) {
      if (names.length >= MAX_FILES)
        throw new Error("Observation cache directory exceeds its bound.");
      names.push(item.name);
    }
  }
  finally {
    await dir.close().catch(() => { });
  }
  return names;
}
/** Immutable owned pictures only. Foreign/malformed files stay; receipts and checkpoint facts stay. */
export async function prismFacePurgeFiles(runId: string, directory = prismFaceCacheDirectory()): Promise<{
  file: string;
  bytes: number;
}[]> {
  if (!uuid(runId))
    throw new Error("Invalid observation purge Run.");
  const result: {
    file: string;
    bytes: number;
  }[] = [];
  for (const name of await boundedNames(directory)) {
    if (!name.startsWith(`${runId}-`))
      continue;
    const file = path.join(directory, name);
    try {
      if (name.endsWith(".bundle.json")) {
        const digest = name.slice(runId.length + 1, -".bundle.json".length);
        if (!hash(digest))
          continue;
        const bytes = await readBounded(file), bundle = parseBundle(bytes, digest);
        if (bundle.observation.authority.runId !== runId)
          continue;
        result.push({ file, bytes: bytes.length });
      }
      else if (name.endsWith(".cursor.json")) {
        const token = name.slice(runId.length + 1, -".cursor.json".length);
        if (!uuid(token))
          continue;
        const bytes = await readBounded(file, 1024), value = JSON.parse(bytes.toString("utf8"));
        if (!value || Object.keys(value).sort().join() !== "attemptToken,manifestSha256,runId,version" || value.version !== 1 || value.runId !== runId || value.attemptToken !== token || !hash(value.manifestSha256))
          continue;
        result.push({ file, bytes: bytes.length });
      }
    }
    catch { /* A file whose bytes do not prove this Run's ownership is never deleted. */ }
  }
  return result;
}
