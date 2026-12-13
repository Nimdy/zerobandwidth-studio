import "server-only";
import { createHash } from "node:crypto";
import path from "node:path";
import { execCockpitPython } from "@/lib/server/cockpit-python";

import { TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } from "./prism-tiny-instrument";
export { TINY_DECODER_MANIFEST_SHA256, TINY_DECODER_WEIGHTS_SHA256 } from "./prism-tiny-instrument";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Internal seam only: the existing live-preview owner must first prove the
 * accepted Run, package revision and stage1 guider chain, then readTap must
 * supply the bounded regular file and index hashes. This module grants no
 * Run authority and exposes no HTTP route. No caller may feed arbitrary paths.
 */
export interface VerifiedPrismTinyInput {
  runId: string; promptId: string; callbackIndex: 1 | 2;
  tap: { bytes: Uint8Array; sha256: string; packSha256: string; indexSha256: string };
}
export interface TinyCpuPreview {
  version: 1; kind: "tiny-cpu-approximate"; source: Record<string, unknown>;
  manifestSha256: string; architecture: "taeltx2_3"; weightsSha256: string;
  runtime: { device: "cpu"; dtype: "float32"; python: string; torch: string; machine: string;
    intraOpThreads: 2; interOpThreads: 1; cudaVisibleDevices: ""; requestedNiceness: 10; observedNiceness: number | null };
  latentShape: [1, 128, 16, 17, 30]; decodedShape: [1, 121, 3, 544, 960];
  temporal: "full-causal-sequence-trim-first-7"; seconds: number;
  frames: { frame: number; sha256: string; png: string }[];
}
function header(input: VerifiedPrismTinyInput) {
  if (!uuid.test(input.runId) || input.promptId !== input.runId || ![1, 2].includes(input.callbackIndex)
    || !hash(input.tap.sha256) || !hash(input.tap.packSha256) || !hash(input.tap.indexSha256)
    || input.tap.bytes.byteLength > 16 * 1024 * 1024 - 4097 || sha(input.tap.bytes) !== input.tap.sha256) throw new Error("Verified callback identity or byte bound failed.");
  return { version: 1, kind: "verified-prism-stage1-x0", runId: input.runId, promptId: input.promptId,
    callbackIndex: input.callbackIndex, requestedNiceness: 10, sha256: input.tap.sha256, packSha256: input.tap.packSha256, indexSha256: input.tap.indexSha256 };
}

/** Validate the whole child result before the caller can cache or display it. */
export function parseTinyCpuPreview(value: unknown, input: VerifiedPrismTinyInput): TinyCpuPreview {
  const row = object(value), runtime = object(row?.runtime), source = object(row?.source);
  const expected = header(input);
  if (!row || !source || !runtime || row.version !== 1 || row.kind !== "tiny-cpu-approximate"
    || Object.keys(source).length !== Object.keys(expected).length || !Object.entries(expected).every(([key, entry]) => source[key] === entry)
    || row.manifestSha256 !== TINY_DECODER_MANIFEST_SHA256 || row.weightsSha256 !== TINY_DECODER_WEIGHTS_SHA256 || row.architecture !== "taeltx2_3"
    || runtime.device !== "cpu" || runtime.dtype !== "float32" || runtime.intraOpThreads !== 2 || runtime.interOpThreads !== 1 || runtime.cudaVisibleDevices !== ""
    || runtime.requestedNiceness !== 10 || (runtime.observedNiceness !== null && !Number.isSafeInteger(runtime.observedNiceness))
    || ![runtime.python, runtime.torch, runtime.machine].every(entry => typeof entry === "string" && entry.length > 0 && entry.length <= 128)
    || !equal(row.latentShape, [1, 128, 16, 17, 30]) || !equal(row.decodedShape, [1, 121, 3, 544, 960])
    || row.temporal !== "full-causal-sequence-trim-first-7" || typeof row.seconds !== "number" || !Number.isFinite(row.seconds) || row.seconds < 0
    || !Array.isArray(row.frames) || row.frames.length !== 3) throw new Error("Tiny decoder response has invalid source, model, runtime or temporal provenance.");
  for (const [index, entry] of Array.from(row.frames).entries()) {
    const frame = object(entry);
    if (!frame || frame.frame !== [0, 60, 120][index] || !hash(frame.sha256) || typeof frame.png !== "string"
      || frame.png.length > 2_796_204) throw new Error("Tiny decoder returned invalid frame identities or PNG bytes.");
    const png = Buffer.from(frame.png, "base64");
    if (png.toString("base64") !== frame.png || png.length < 33 || png.length > 2 * 1024 * 1024 || sha(png) !== frame.sha256
      || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || png.readUInt32BE(8) !== 13
      || png.toString("ascii", 12, 16) !== "IHDR" || png.readUInt32BE(16) !== 960 || png.readUInt32BE(20) !== 544) throw new Error("Tiny decoder PNG hash or geometry failed.");
  }
  return structuredClone(row) as unknown as TinyCpuPreview;
}

export async function decodeVerifiedPrismTinyTap(input: VerifiedPrismTinyInput, options: {
  signal?: AbortSignal; instrumentDir?: string; execute?: typeof execCockpitPython;
} = {}): Promise<{ status: "available"; preview: TinyCpuPreview } | { status: "unavailable"; reason: string }> {
  try {
    const directory = options.instrumentDir ?? process.env.COCKPIT_CPU_INSTRUMENTS_DIR;
    if (!directory || !path.isAbsolute(directory)) throw new Error("Tiny CPU decoder is not configured; the RGB depiction remains available.");
    const source = header(input);
    const stdin = Buffer.concat([Buffer.from(JSON.stringify(source) + "\n"), input.tap.bytes]);
    const { stdout } = await (options.execute ?? execCockpitPython)([
      path.join(process.cwd(), "lib", "qa", "prism_tiny_preview.py"), "--decode", "--instrument-dir", directory,
    ], { stdin, timeout: 30_000, maxBuffer: 9 * 1024 * 1024, niceness: 10, signal: options.signal, killSignal: "SIGKILL", cpuOwnership: "prism-preview" });
    return { status: "available", preview: parseTinyCpuPreview(JSON.parse(stdout), input) };
  } catch (error) {
    return { status: "unavailable", reason: error instanceof Error ? error.message : "Tiny CPU decoding is unavailable." };
  }
}
