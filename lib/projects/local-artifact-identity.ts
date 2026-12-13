import "server-only";

import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { badRef } from "./validate";
import type { ComfyRef } from "./types";

const SINGLE_LINK_COUNT = BigInt(1);

/** A refusal about a Source Artifact ("Source Artifact is unavailable.", "... no longer match the recorded identity."),
 * written for the artist. Typed so the answer boundaries keep its words; the caught failure rides only in `cause`. */
export class SourceArtifactError extends Error {}

export interface LocalArtifactIdentity {
  sha256: string;
  byteLength: number;
}

export interface ExactLocalArtifactBytes extends LocalArtifactIdentity {
  bytes: Uint8Array;
}

function pathIsWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === ""
    || (!relative.startsWith(`..${path.sep}`)
      && relative !== ".."
      && !path.isAbsolute(relative));
}

function sameOpenedFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameStableFile(left: BigIntStats, right: BigIntStats): boolean {
  return sameOpenedFile(left, right)
    && left.size === right.size
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

async function readOpenedArtifact(
  handle: Awaited<ReturnType<typeof fs.open>>,
  byteLength: number,
  collectBytes: boolean,
): Promise<{ sha256: string; bytes: Buffer | null }> {
  const digest = createHash("sha256");
  const chunks: Buffer[] | null = collectBytes ? [] : null;
  const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, byteLength)));
  let position = 0;
  while (position < byteLength) {
    const bytesToRead = Math.min(buffer.byteLength, byteLength - position);
    const { bytesRead } = await handle.read(
      buffer,
      0,
      bytesToRead,
      position,
    );
    if (bytesRead < 1) {
      throw new SourceArtifactError("Source Artifact changed while it was being identified.");
    }
    const chunk = buffer.subarray(0, bytesRead);
    digest.update(chunk);
    chunks?.push(Buffer.from(chunk));
    position += bytesRead;
  }
  return {
    sha256: digest.digest("hex"),
    bytes: chunks ? Buffer.concat(chunks, byteLength) : null,
  };
}

async function inspectLocalArtifact(
  ref: ComfyRef,
  collectBytes: boolean,
): Promise<{ identity: LocalArtifactIdentity; bytes: Buffer | null }> {
  if (badRef(ref) || (ref.type !== "input" && ref.type !== "output")) {
    throw new SourceArtifactError("Invalid durable ComfyUI artifact reference.");
  }
  const configuredRoot = ref.type === "input" ? INPUT_DIR : OUTPUT_DIR;
  const lexicalCandidate = refToPath(ref);
  let realRoot: string;
  let realCandidate: string;
  let pathStat: BigIntStats;
  try {
    [realRoot, realCandidate, pathStat] = await Promise.all([
      fs.realpath(configuredRoot),
      fs.realpath(lexicalCandidate),
      fs.lstat(lexicalCandidate, { bigint: true }),
    ]);
  } catch (error) {
    throw new SourceArtifactError("Source Artifact is unavailable.", { cause: error });
  }
  if (
    pathStat.isSymbolicLink()
    || !pathStat.isFile()
    || pathStat.nlink !== SINGLE_LINK_COUNT
    || !pathIsWithin(realRoot, realCandidate)
  ) {
    throw new SourceArtifactError(
      "Source Artifact must be a single-link regular non-symlink file inside its configured ComfyUI root.",
    );
  }

  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    handle = await fs.open(
      realCandidate,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    );
    const before = await handle.stat({ bigint: true });
    if (
      !before.isFile()
      || before.nlink !== SINGLE_LINK_COUNT
      || !sameOpenedFile(pathStat, before)
    ) {
      throw new SourceArtifactError("Source Artifact changed before it could be identified.");
    }
    const byteLength = Number(before.size);
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw new SourceArtifactError("Source Artifact byte length is not safely representable.");
    }
    const observed = await readOpenedArtifact(handle, byteLength, collectBytes);
    const [after, finalPathStat, finalRealCandidate] = await Promise.all([
      handle.stat({ bigint: true }),
      fs.lstat(lexicalCandidate, { bigint: true }),
      fs.realpath(lexicalCandidate),
    ]);
    if (
      finalPathStat.isSymbolicLink()
      || !finalPathStat.isFile()
      || finalPathStat.nlink !== SINGLE_LINK_COUNT
      || after.nlink !== SINGLE_LINK_COUNT
      || finalRealCandidate !== realCandidate
      || !pathIsWithin(realRoot, finalRealCandidate)
      || !sameStableFile(before, after)
      || !sameStableFile(after, finalPathStat)
    ) {
      throw new SourceArtifactError("Source Artifact changed while it was being identified.");
    }
    return {
      identity: Object.freeze({
        sha256: observed.sha256,
        byteLength,
      }),
      bytes: observed.bytes,
    };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Hash stable local ComfyUI bytes and fail if they change or escape their root. */
export async function identifyLocalArtifact(
  ref: ComfyRef,
): Promise<LocalArtifactIdentity> {
  return (await inspectLocalArtifact(ref, false)).identity;
}

/**
 * Read stable bytes AND their identity in one pass, through the same root-contained descriptor inspection (P8: the
 * project archive copies files whose digest no record states, and must not read them twice).
 */
export async function readLocalArtifactWithIdentity(
  ref: ComfyRef,
): Promise<ExactLocalArtifactBytes> {
  const observed = await inspectLocalArtifact(ref, true);
  if (!observed.bytes) throw new SourceArtifactError("Source Artifact bytes were not read.");
  return Object.freeze({ ...observed.identity, bytes: new Uint8Array(observed.bytes) });
}

/** Read exact stable bytes through the same root-contained descriptor inspection. */
export async function readExactLocalArtifactBytes(
  ref: ComfyRef,
  expected: LocalArtifactIdentity,
): Promise<ExactLocalArtifactBytes> {
  const observed = await inspectLocalArtifact(ref, true);
  if (
    observed.identity.sha256 !== expected.sha256
    || observed.identity.byteLength !== expected.byteLength
    || !observed.bytes
  ) {
    throw new SourceArtifactError("Source Artifact bytes no longer match the recorded identity.");
  }
  return Object.freeze({
    ...observed.identity,
    bytes: new Uint8Array(observed.bytes),
  });
}
