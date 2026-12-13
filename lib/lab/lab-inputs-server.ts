import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { probeAudioSeconds, refToPath } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { probeLabVideo } from "@/lib/lab/lab-media-server";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * THE LAB'S INPUT STORE: pictures, clips and songs the artist hands the Lab,
 * addressed by their own SHA-256. (Songs since 2026-09-27: the audio-to-video
 * lanes, the Prism's among them, take a start picture and a song.)
 *
 * An upload is copied once to `<ComfyUI output>/lab/inputs/<sha256>.<ext>`
 * and named by that digest everywhere after: a Lab request carries only the
 * digest, and admission stages those exact bytes into the Run's own input
 * lease (`stageWorkflowPackageRunInput`), which re-hashes them. A picture
 * that changed on disk no longer matches its name and is refused rather than
 * used. Nothing here writes a project, a character or a shot.
 *
 * Kept under the output tree so `/api/comfy/view` can show the wells'
 * thumbnails through its existing, traversal-checked route.
 */

export const LAB_INPUT_SUBFOLDER = "lab/inputs";
export const LAB_INPUT_MAX_BYTES = 20 * 1024 * 1024;
/** A clip may be a whole exported film; the Spark has 4 TB. Streamed to disk, never held in memory. */
export const LAB_VIDEO_INPUT_MAX_BYTES = 8 * 1024 * 1024 * 1024;
/** A song, even a long lossless one, streamed to disk like a clip. */
export const LAB_AUDIO_INPUT_MAX_BYTES = 1024 * 1024 * 1024;

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
});
export const LAB_VIDEO_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
});
/** What ComfyUI's LoadAudio decodes (through PyAV), by the type a browser or curl sends. */
export const LAB_AUDIO_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
});
const IMAGE_FILE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];
const VIDEO_FILE_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "m4v"];
const AUDIO_FILE_EXTENSIONS = ["mp3", "wav", "flac", "m4a", "aac", "ogg"];
const KNOWN_EXTENSIONS = [...IMAGE_FILE_EXTENSIONS, ...VIDEO_FILE_EXTENSIONS, ...AUDIO_FILE_EXTENSIONS];
const SHA256 = /^[a-f0-9]{64}$/;

export class LabInputError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabInputError";
    this.status = status;
  }
}

export interface LabInput {
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly mediaKind: "image" | "video" | "audio";
  readonly width: number | null;
  readonly height: number | null;
  readonly ref: ComfyRef;
  /** A song's decoded length in seconds (the measure the project song uses); absent for pictures and clips. */
  readonly seconds?: number;
}

function mediaKindOf(extension: string): "image" | "video" | "audio" {
  if (VIDEO_FILE_EXTENSIONS.includes(extension)) return "video";
  if (AUDIO_FILE_EXTENSIONS.includes(extension)) return "audio";
  return "image";
}

function refFor(sha256: string, extension: string): ComfyRef {
  return { filename: `${sha256}.${extension}`, subfolder: LAB_INPUT_SUBFOLDER, type: "output" };
}

async function dimensions(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  try {
    const meta = await sharp(bytes).metadata();
    if (!meta.width || !meta.height) throw new Error("no dimensions");
    return { width: meta.width, height: meta.height };
  } catch {
    throw new LabInputError("That file could not be read as an image.");
  }
}

/**
 * Store bytes under their own digest. Idempotent: the same bytes land on the
 * same file, and an existing file whose bytes are not its name is an error,
 * never overwritten.
 */
export async function storeLabImageBytes(bytes: Uint8Array, mimeType: string): Promise<LabInput> {
  const extension = IMAGE_EXTENSIONS[mimeType];
  if (!extension) throw new LabInputError("Upload a PNG, JPEG or WebP.");
  if (bytes.byteLength === 0) throw new LabInputError("The file is empty.");
  if (bytes.byteLength > LAB_INPUT_MAX_BYTES) throw new LabInputError("Image too large (max 20 MB).", 413);
  const { width, height } = await dimensions(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const ref = refFor(sha256, extension);
  const destination = refToPath(ref);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    const existing = await identifyLocalArtifact(ref);
    if (existing.sha256 !== sha256) {
      throw new LabInputError(`The stored copy of ${sha256.slice(0, 12)} no longer matches its name; it is left untouched.`, 409);
    }
  } catch (error) {
    if (error instanceof LabInputError) throw error;
    const temporary = path.join(path.dirname(destination), `.${sha256}.${randomUUID()}.tmp`);
    await fs.writeFile(temporary, bytes, { flag: "wx" });
    try {
      await fs.link(temporary, destination).catch((linkError: NodeJS.ErrnoException) => {
        if (linkError.code !== "EEXIST") throw linkError;
      });
    } finally {
      await fs.rm(temporary, { force: true });
    }
    const written = await identifyLocalArtifact(ref);
    if (written.sha256 !== sha256) {
      throw new LabInputError("The stored copy does not match the uploaded bytes.", 500);
    }
  }
  return Object.freeze({ sha256, byteLength: bytes.byteLength, extension, mediaKind: "image", width, height, ref });
}

/**
 * The stored input a digest names, re-hashed now. Null when the store has no
 * such file; an error when a file of that name holds other bytes.
 */
export async function resolveLabInput(sha256: string): Promise<(LabInput & { readonly path: string }) | null> {
  if (!SHA256.test(sha256)) return null;
  for (const extension of KNOWN_EXTENSIONS) {
    const ref = refFor(sha256, extension);
    let identity;
    try {
      identity = await identifyLocalArtifact(ref);
    } catch {
      continue;
    }
    if (identity.sha256 !== sha256) {
      throw new LabInputError(`The stored copy of ${sha256.slice(0, 12)} no longer matches its name.`, 409);
    }
    return Object.freeze({
      sha256,
      byteLength: identity.byteLength,
      extension,
      mediaKind: mediaKindOf(extension),
      width: null,
      height: null,
      ref,
      path: refToPath(ref),
    });
  }
  return null;
}

/**
 * Where a stored input's file is, by name alone: no hash is taken. For a
 * listing that says whether a recorded input is still in the store; anything
 * that USES the bytes goes through `resolveLabInput`, which re-hashes them.
 */
export async function locateLabInput(sha256: string): Promise<{ readonly ref: ComfyRef; readonly extension: string; readonly mediaKind: "image" | "video" | "audio"; readonly byteLength: number } | null> {
  if (!SHA256.test(sha256)) return null;
  for (const extension of KNOWN_EXTENSIONS) {
    const ref = refFor(sha256, extension);
    const stat = await fs.stat(refToPath(ref)).catch(() => null);
    if (stat?.isFile()) return Object.freeze({ ref, extension, mediaKind: mediaKindOf(extension), byteLength: stat.size });
  }
  return null;
}

function imageMimeFor(ref: ComfyRef): string | null {
  const extension = path.extname(ref.filename).slice(1).toLowerCase();
  return extension === "png" ? "image/png" : extension === "jpg" || extension === "jpeg" ? "image/jpeg" : extension === "webp" ? "image/webp" : null;
}

/** Copy a Lab Run's own output into the store, so "use as input" is by digest like an upload. */
export async function storeLabImageFromRef(ref: ComfyRef, expected: { readonly sha256: string }): Promise<LabInput> {
  const extension = path.extname(ref.filename).slice(1).toLowerCase();
  if (VIDEO_FILE_EXTENSIONS.includes(extension)) {
    return storeLabVideoFile(refToPath(ref), extension, { sha256: expected.sha256 });
  }
  const mime = imageMimeFor(ref);
  if (!mime) throw new LabInputError("Only a picture or a clip can be used as a Lab input.");
  const bytes = new Uint8Array(await fs.readFile(refToPath(ref)));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== expected.sha256) {
    throw new LabInputError("That output's bytes no longer match its receipt, so it is not used.", 409);
  }
  return storeLabImageBytes(bytes, mime);
}

/**
 * Copy a shot's current keyframe into the store: the picture as it is on disk
 * now, named by its own digest from here on. Read only; the project, the shot
 * and the keyframe file are never written, and nothing about the shot (its
 * cast, its place, its words) comes with the picture.
 */
export async function storeLabImageFromShotKeyframe(keyframe: ComfyRef): Promise<LabInput> {
  const mime = imageMimeFor(keyframe);
  if (!mime) throw new LabInputError("That keyframe is not a PNG, JPEG or WebP picture.");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await fs.readFile(refToPath(keyframe)));
  } catch {
    throw new LabInputError("That shot's keyframe file is not on disk.", 404);
  }
  return storeLabImageBytes(bytes, mime);
}

async function fileSha256(file: string): Promise<{ sha256: string; byteLength: number }> {
  const hash = createHash("sha256");
  let byteLength = 0;
  await pipeline(createReadStream(file), new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      byteLength += chunk.byteLength;
      done();
    },
  }));
  return { sha256: hash.digest("hex"), byteLength };
}

/** Link (or, across devices, copy) a finished temporary file onto its digest name; an existing name must already hold those bytes. */
async function settleIntoStore(temporary: string, sha256: string, extension: string): Promise<ComfyRef> {
  const ref = refFor(sha256, extension);
  const destination = refToPath(ref);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  try {
    const existing = await identifyLocalArtifact(ref);
    if (existing.sha256 !== sha256) {
      throw new LabInputError(`The stored copy of ${sha256.slice(0, 12)} no longer matches its name; it is left untouched.`, 409);
    }
    return ref;
  } catch (error) {
    if (error instanceof LabInputError) throw error;
  }
  await fs.link(temporary, destination).catch((linkError: NodeJS.ErrnoException) => {
    if (linkError.code !== "EEXIST") throw linkError;
  });
  /* The store's copy must be the ONLY link to its bytes (identifyLocalArtifact refuses a shared inode). */
  await fs.rm(temporary, { force: true });
  const written = await identifyLocalArtifact(ref);
  if (written.sha256 !== sha256) throw new LabInputError("The stored copy does not match the clip's bytes.", 500);
  return ref;
}

async function clipDimensions(file: string): Promise<{ width: number | null; height: number | null }> {
  try {
    const probe = await probeLabVideo(file);
    return { width: probe.width, height: probe.height };
  } catch {
    throw new LabInputError("That file could not be read as a video.");
  }
}

/**
 * Store a clip already on disk (a shot's clip, an export, a Lab output) under
 * its own digest. The source is read, never moved or changed; `expected`
 * refuses a file whose bytes are not the ones its record names.
 */
export async function storeLabVideoFile(
  file: string,
  extension: string,
  expected: { readonly sha256: string } | null = null,
): Promise<LabInput> {
  if (!VIDEO_FILE_EXTENSIONS.includes(extension)) throw new LabInputError("Upload an MP4, MOV, MKV, WebM or M4V clip.");
  const staging = path.join(refToPath({ filename: "x", subfolder: LAB_INPUT_SUBFOLDER, type: "output" }), "..", `.${randomUUID()}.${extension}.tmp`);
  await fs.mkdir(path.dirname(staging), { recursive: true });
  try {
    await fs.copyFile(file, staging);
    const identity = await fileSha256(staging);
    if (expected && identity.sha256 !== expected.sha256) {
      throw new LabInputError("That clip's bytes no longer match its record, so it is not used.", 409);
    }
    if (identity.byteLength === 0) throw new LabInputError("The clip is empty.");
    const { width, height } = await clipDimensions(staging);
    const ref = await settleIntoStore(staging, identity.sha256, extension);
    return Object.freeze({ sha256: identity.sha256, byteLength: identity.byteLength, extension, mediaKind: "video", width, height, ref });
  } finally {
    await fs.rm(staging, { force: true });
  }
}

/**
 * Store an uploaded clip STREAMED to disk while it is hashed, so a whole film
 * never sits in memory. Refused past `LAB_VIDEO_INPUT_MAX_BYTES`.
 */
export async function storeLabVideoStream(body: ReadableStream<Uint8Array>, mimeType: string): Promise<LabInput> {
  const extension = LAB_VIDEO_EXTENSIONS[mimeType];
  if (!extension) throw new LabInputError("Upload an MP4, MOV, MKV, WebM or M4V clip.");
  const staging = path.join(refToPath({ filename: "x", subfolder: LAB_INPUT_SUBFOLDER, type: "output" }), "..", `.${randomUUID()}.${extension}.tmp`);
  await fs.mkdir(path.dirname(staging), { recursive: true });
  const hash = createHash("sha256");
  let byteLength = 0;
  try {
    await pipeline(
      Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          byteLength += chunk.byteLength;
          if (byteLength > LAB_VIDEO_INPUT_MAX_BYTES) {
            done(new LabInputError("Clip too large (max 8 GB).", 413));
            return;
          }
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(staging, { flags: "wx" }),
    );
    if (byteLength === 0) throw new LabInputError("The file is empty.");
    const sha256 = hash.digest("hex");
    const { width, height } = await clipDimensions(staging);
    const ref = await settleIntoStore(staging, sha256, extension);
    return Object.freeze({ sha256, byteLength, extension, mediaKind: "video", width, height, ref });
  } finally {
    await fs.rm(staging, { force: true });
  }
}

/**
 * Store an uploaded SONG streamed to disk while it is hashed, refused past
 * `LAB_AUDIO_INPUT_MAX_BYTES`, and kept only when ffmpeg decodes it to some
 * audio (its decoded length is returned, measured as the project song's is).
 */
export async function storeLabAudioStream(
  body: ReadableStream<Uint8Array>,
  mimeType: string,
  measureSeconds: (file: string) => Promise<number> = probeAudioSeconds,
): Promise<LabInput> {
  const extension = LAB_AUDIO_EXTENSIONS[mimeType];
  if (!extension) throw new LabInputError("Upload an MP3, WAV, FLAC, M4A, AAC or OGG song.");
  const staging = path.join(refToPath({ filename: "x", subfolder: LAB_INPUT_SUBFOLDER, type: "output" }), "..", `.${randomUUID()}.${extension}.tmp`);
  await fs.mkdir(path.dirname(staging), { recursive: true });
  const hash = createHash("sha256");
  let byteLength = 0;
  try {
    await pipeline(
      Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          byteLength += chunk.byteLength;
          if (byteLength > LAB_AUDIO_INPUT_MAX_BYTES) {
            done(new LabInputError("Song too large (max 1 GB).", 413));
            return;
          }
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(staging, { flags: "wx" }),
    );
    if (byteLength === 0) throw new LabInputError("The file is empty.");
    const sha256 = hash.digest("hex");
    let seconds = 0;
    try {
      seconds = await measureSeconds(staging);
    } catch {
      seconds = 0;
    }
    if (!(seconds > 0)) throw new LabInputError("That file could not be decoded as audio.");
    const ref = await settleIntoStore(staging, sha256, extension);
    return Object.freeze({ sha256, byteLength, extension, mediaKind: "audio", width: null, height: null, ref, seconds });
  } finally {
    await fs.rm(staging, { force: true });
  }
}
