import "server-only";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import binding from "./research-scenes/lego-30k-browser.json" with { type: "json" };
import { zerobandwidthDataPath } from "./archive-paths";
import { ForensicError } from "./contracts";
import { LEGO_CHECKPOINT_SHA256 } from "./research-scene";
import { RECONSTRUCTION_PLY_LIMIT } from "./reconstruction-limits";

/** The LEGO derivative's display bound, and the default for any registered browser PLY. A case reconstruction's splat passes
 * its own bound (scene-source-types.ts SPLAT_MAX_BYTES: the reconstruction job's derived-artifact limit). */
export const BROWSER_ASSET_MAX_BYTES = 80 * 1024 ** 2;
/** The size bound one registered file is checked against: never above the reconstruction job's own derived-artifact limit. */
export type BrowserAssetBound = { maxBytes?: number };
const maxBytesOf = (bound: BrowserAssetBound = {}) => {
  const value = bound.maxBytes ?? BROWSER_ASSET_MAX_BYTES;
  return Number.isSafeInteger(value) && value >= 1 && value <= RECONSTRUCTION_PLY_LIMIT ? value : refuse("Browser research asset bound is outside the admitted range.");
};
const BASENAME = "lego-30k-f32.ply";
const ASSET_PATH = "/api/forensics/research-scenes/lego-30k/browser-asset/model.ply";
/** The retained derivative's folder under the operator's data root; `FORENSICS_RESEARCH_BROWSER_ASSET_ROOT` overrides it in root(). */
export const LEGO_BROWSER_ASSET_ROOT = zerobandwidthDataPath(path.join("forensics-f5-visual-flagship-20261025", "asset"));
/** One registered browser PLY: a plain file name in one exact directory, bound to its SHA-256 and byte length. The LEGO 30K
 * derivative is one; a case reconstruction's trained splat binds the same way, as its content-addressed object (lib/forensics/scene-source-server.ts)
 * and is streamed by the same verified, descriptor-bound reader. No caller path enters a route. */
export type BoundBrowserFile = { basename: string; sha256: string; byteLength: number };
/** A registered file name: letters, digits, dot, dash and underscore, ending .ply; never a path or a dot-segment. */
export const REGISTERED_PLY_BASENAME = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.ply$/;
/** A case's content-addressed object (lib/forensics/storage.ts: derived/<sha[0:2]>/<sha>) is named by its own SHA-256 and by
 * nothing else: a 64-hex name binds only the bytes it names. */
const registeredName = (record: BoundBrowserFile) => REGISTERED_PLY_BASENAME.test(record.basename) || /^[a-f0-9]{64}$/.test(record.basename) && record.basename === record.sha256;
const refuse = (message: string): never => { throw new ForensicError(message, 409, "research-browser-asset-integrity"); };
let transfers = 0;

function root() {
  const configured = process.env.FORENSICS_RESEARCH_BROWSER_ASSET_ROOT ?? LEGO_BROWSER_ASSET_ROOT;
  if (!path.isAbsolute(configured) || path.normalize(configured) !== configured || configured === "/") return refuse("Browser research asset root is not an exact configured directory.");
  return configured;
}

function registered() {
  if (binding.schema !== "forensic-browser-research-asset/v1" || binding.sceneId !== "lego-30k"
      || binding.format !== "graphdeco-ply-f32/v1" || binding.basename !== BASENAME
      || binding.checkpointSha256 !== LEGO_CHECKPOINT_SHA256 || binding.gaussians !== 286285
      || binding.shDegree !== 3 || binding.scientificQualification !== false
      || binding.fields.length !== 62 || Object.values(binding.tensorRoundtrip).some(value => !value.float32BitExact))
    return refuse("Browser asset does not match the registered full-SH3 research derivative.");
  return binding;
}

async function exactPath(directory: string, record: BoundBrowserFile, bound?: BrowserAssetBound) {
  const maxBytes = maxBytesOf(bound);
  if (!path.isAbsolute(directory) || path.normalize(directory) !== directory || typeof record.basename !== "string" || record.basename.length > 128
      || !registeredName(record) || !/^[a-f0-9]{64}$/.test(record.sha256) || !Number.isSafeInteger(record.byteLength)
      || record.byteLength < 1 || record.byteLength > maxBytes) return refuse("Browser research asset exceeds its fixed path or size bound.");
  let current = path.parse(directory).root;
  for (const part of directory.slice(current.length).split("/")) {
    if (!part || part === "." || part === "..") return refuse("Browser research asset path is not canonical.");
    current = path.join(current, part);
    const stat = await lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return refuse("Browser research asset directory links are not admitted.");
  }
  const file = path.join(directory, record.basename), stat = await lstat(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || stat.size !== record.byteLength)
    return refuse("Browser research asset size, file type or link identity differs.");
  return file;
}

/** Any registered browser PLY, checked in place (path, link identity, size) before it is offered. The hash is checked again,
 * twice, when the bytes are streamed (verifiedBrowserAssetStream) and once more by the browser before decoding. */
export async function registeredBrowserAssetMetadata(directory: string, record: BoundBrowserFile, bound?: BrowserAssetBound) {
  await exactPath(directory, record, bound);
  return { basename: record.basename, sha256: record.sha256, byteLength: record.byteLength, available: true as const };
}

/** A constant registered derivative only; no caller filesystem path enters a route. */
export async function browserResearchAssetMetadata() {
  const record = registered();
  await registeredBrowserAssetMetadata(root(), record);
  return { ...record, available: true, url: ASSET_PATH,
    role: "INTERACTIVE_RESEARCH_DISPLAY", evidenceReceipt: null,
    integrity: "SHA-256 verified before transfer and independently before browser decoding" };
}

/** Bounded memory: at most two descriptor-bound transfers and 256KiB per chunk.
 * Hash before exposing a response, then hash again while streaming the same fd.
 * A mid-transfer mutation aborts the response; the browser also verifies all
 * bytes before constructing any splats. This is not an arbitrary file server.
 */
export async function verifiedBrowserAssetStream(directory: string, record: BoundBrowserFile, signal?: AbortSignal, bound?: BrowserAssetBound) {
  if (transfers >= 2) throw new ForensicError("Two browser research transfers are already in progress.", 429, "research-browser-asset-busy");
  transfers++;
  let handle: Awaited<ReturnType<typeof open>> | null = null, released = false;
  let abortListener: (() => void) | null = null;
  const release = async () => {
    if (released) return;
    released = true; transfers--;
    if (abortListener) signal?.removeEventListener("abort", abortListener);
    abortListener = null;
    const current = handle; handle = null;
    await current?.close();
  };
  try {
    const file = await exactPath(directory, record, bound);
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const descriptor = handle, before = await descriptor.stat();
    if (!before.isFile() || before.nlink !== 1 || before.size !== record.byteLength) return refuse("Browser research descriptor identity differs.");
    const stable = async () => {
      const after = await descriptor.stat();
      if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size
          || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || after.nlink !== 1)
        return refuse("Browser research asset changed while reading.");
    };
    const hash = createHash("sha256"), buffer = Buffer.alloc(256 * 1024);
    let position = 0;
    while (position < record.byteLength) {
      signal?.throwIfAborted();
      const { bytesRead } = await descriptor.read(buffer, 0, Math.min(buffer.length, record.byteLength - position), position);
      if (!bytesRead) return refuse("Browser research asset ended before its exact bound.");
      hash.update(buffer.subarray(0, bytesRead)); position += bytesRead;
    }
    await stable();
    if (hash.digest("hex") !== record.sha256) return refuse("Browser research asset SHA-256 differs from its source binding.");
    position = 0;
    const streamedHash = createHash("sha256");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        abortListener = () => {
          controller.error(signal?.reason ?? new DOMException("Research asset transfer aborted", "AbortError"));
          void release();
        };
        signal?.addEventListener("abort", abortListener, { once: true });
        if (signal?.aborted) abortListener();
      },
      async pull(controller) {
        try {
          signal?.throwIfAborted();
          if (position === record.byteLength) {
            await stable();
            if (streamedHash.digest("hex") !== record.sha256) return refuse("Browser research asset changed during transfer.");
            await release(); controller.close(); return;
          }
          const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, record.byteLength - position));
          const { bytesRead } = await descriptor.read(chunk, 0, chunk.length, position);
          if (!bytesRead) return refuse("Browser research transfer ended early.");
          position += bytesRead;
          const bytes = chunk.subarray(0, bytesRead); streamedHash.update(bytes); controller.enqueue(bytes);
        } catch (error) { await release(); controller.error(error); }
      },
      async cancel() { await release(); },
    }, { highWaterMark: 1 });
    return stream;
  } catch (error) { await release(); throw error; }
}

export async function readBrowserResearchAsset(signal?: AbortSignal) {
  const record = registered();
  const stream = await verifiedBrowserAssetStream(root(), record, signal);
  return { stream, sha256: record.sha256, byteLength: record.byteLength };
}
