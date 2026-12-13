#!/usr/bin/env node
/**
 * THE RIEMANN ZRE PROVIDER: the fixed child program the GPU worker's Riemann executor starts
 * (lib/riemann/process-server.ts), and nothing else. Never run by hand against runtime data.
 *
 * Contract:
 *  - argv is fixed: `--attempt-dir <dir>`. No secret, path list or option travels on argv.
 *  - The job is read from `<attempt-dir>/job.json` (written by the executor before launch).
 *  - The first act is `<attempt-dir>/child.json` = {pid, launchToken}, written atomically; the executor confirms the
 *    launch only when this names the pid it spawned.
 *  - Progress goes to `progress.json`, the outcome to `result.json` (last, atomic). Output bytes go ONLY to the one
 *    name the descriptor gives, created exclusively inside the attempt directory.
 *  - Messages are fixed, safe sentences; raw exception text is never written to result.json.
 *  - SIGTERM aborts at the next chunk boundary and records "cancelled".
 *
 * The container format, codecs and verification are lib/riemann/container (imported, never restated).
 * A descriptor naming `profile: "adaptive-pcm/v1"` packs or decodes that export profile instead
 * (lib/riemann/profiles/adaptive-pcm.ts, docs/riemann/11): the whole file is held in memory, bounded by the job.
 */
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

import { createHash } from "node:crypto";

import { decodeZre, encodeZre } from "../../../lib/riemann/container/index.ts";
import { ADAPTIVE_PCM_PROFILE_ID, decodeAdaptivePcmProfile, encodeAdaptivePcmProfile, profileStreamBound } from "../../../lib/riemann/profiles/adaptive-pcm.ts";
import { KERNEL_ARM_BUILD_PATH } from "../../../lib/riemann/benchmarks/arms.ts";
import { installSampleKernel } from "../../../lib/riemann/benchmarks/sample-transforms.ts";
import { loadNativeSampleKernel } from "../../../lib/riemann/native-samples-server.ts";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");

/**
 * THE NATIVE SAMPLE KERNEL FOR THE adaptive-pcm/v1 PROFILE (P16-T05 / H-CMP-3 supported, 2026-12-01:
 * docs/riemann/research/P16-T05-result-2026-12-01.md). Enabled only here — this profile's encode and decode — and only
 * when the kernel is built at the application's fixed path AND its loader admits it (linux/arm64, ABI 1, the 114-vector
 * conformance self-test against the TypeScript reference). It is an implementation of the reference pipeline, not a
 * format: its bytes are the reference's by contract, a call it declines runs the reference, and the worker still
 * decodes every profile file with the TypeScript reference before anything is published (execution-server
 * decodeProfileHere). When it is absent or refused the reference runs. The receipt names which ran and why. Never on
 * raw/zstd, never in another lane. The executor passes no environment; ZB_RIEMANN_NATIVE_KERNEL is a test seam only.
 */
async function withProfileKernel(fn) {
  const file = process.env.ZB_RIEMANN_NATIVE_KERNEL || path.join(ROOT, KERNEL_ARM_BUILD_PATH);
  const loaded = loadNativeSampleKernel({ path: file });
  if (!loaded.ok) return { result: await fn(), sampleKernel: { implementation: "reference", reason: loaded.reason } };
  const previous = installSampleKernel(loaded.kernel);
  try {
    const result = await fn();
    const { forwardCalls, inverseCalls, declined } = loaded.kernel.stats;
    return { result, sampleKernel: { implementation: "native", kernelId: loaded.kernel.kernelId, sha256: loaded.kernel.sha256,
      calls: String(forwardCalls + inverseCalls), declined: String(declined) } };
  } finally {
    installSampleKernel(previous);
  }
}

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
  process.stderr.write("usage: zre-provider.mjs --attempt-dir <absolute dir>\n");
  process.exit(2);
}
const dir = args[1];
const abort = new AbortController();
process.on("SIGTERM", () => abort.abort());
process.on("SIGINT", () => abort.abort());

async function writeAtomic(name, value) {
  const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
  const handle = await fs.open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, path.join(dir, name));
}

const SAFE_NAME = /^(output\.zre|restored\.bin)$/;
const CODES = new Set(["INTEGRITY_FAILED", "FORMAT_UNSUPPORTED", "DECODE_LIMIT", "SOURCE_CHANGED", "CHUNK_LIMIT", "PROVIDER_UNAVAILABLE", "CODEC_UNSUPPORTED", "SPEC_INVALID", "DISK_FULL"]);

function readDescriptor(raw) {
  const job = JSON.parse(raw);
  const keys = Object.keys(job).sort().join(",");
  if (keys !== "attemptId,codec,input,launchToken,limits,operation,output,schema" && keys !== "attemptId,codec,input,launchToken,limits,operation,output,profile,schema") throw new Error("descriptor shape");
  if (job.profile !== undefined && job.profile !== ADAPTIVE_PCM_PROFILE_ID) throw new Error("descriptor profile");
  if (job.schema !== "riemann-provider-job/v1") throw new Error("descriptor schema");
  if (!["pack", "verify", "restore"].includes(job.operation)) throw new Error("descriptor operation");
  if (typeof job.input?.path !== "string" || !path.isAbsolute(job.input.path) || !/^[0-9a-f]{64}$/.test(job.input.sha256) || !/^(0|[1-9][0-9]*)$/.test(job.input.byteLength)) throw new Error("descriptor input");
  if (job.output !== null && !SAFE_NAME.test(job.output)) throw new Error("descriptor output");
  if (!/^(0|[1-9][0-9]*)$/.test(job.limits?.maxExpandedBytes ?? "")) throw new Error("descriptor limits");
  return job;
}

/** One descriptor, the immutable-object checks, and the bytes actually streamed. */
async function* streamInput(input, onBytes) {
  const before = await fs.lstat(input.path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size !== BigInt(input.byteLength)) {
    throw Object.assign(new Error("input"), { code: "SOURCE_CHANGED" });
  }
  const handle = await fs.open(input.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({ bigint: true });
    if (opened.ino !== before.ino || opened.dev !== before.dev) throw Object.assign(new Error("input"), { code: "SOURCE_CHANGED" });
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      if (abort.signal.aborted) throw Object.assign(new Error("cancelled"), { code: "CANCELLED" });
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      onBytes(bytesRead);
      yield new Uint8Array(buffer.subarray(0, bytesRead));
    }
    const after = await handle.stat({ bigint: true });
    if (after.mtimeNs !== opened.mtimeNs || after.size !== opened.size) throw Object.assign(new Error("input"), { code: "SOURCE_CHANGED" });
  } finally {
    await handle.close();
  }
}

async function main() {
  const job = readDescriptor(await fs.readFile(path.join(dir, "job.json"), "utf8"));
  // The confirmation the executor waits for: this pid, this launch.
  await writeAtomic("child.json", { pid: process.pid, launchToken: job.launchToken });

  let processed = 0;
  let lastProgress = 0;
  const progress = (n) => {
    processed += n;
    const t = Date.now();
    if (t - lastProgress >= 500) {
      lastProgress = t;
      void writeAtomic("progress.json", { processedBytes: String(processed), at: new Date(t).toISOString() }).catch(() => undefined);
    }
  };

  let out = null;
  let written = 0n;
  let unsynced = 0;
  const outPath = job.output ? path.join(dir, job.output) : null;
  if (outPath) out = await fs.open(outPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  // BOUNDED DIRTY PAGES (P11-T04, 2026-12-01). The scope's MemoryMax counts this child's page cache as well as its heap,
  // and dirty pages cannot be reclaimed until they are written back. A 21.5 GB restore under the 512 MiB cap was
  // OOM-killed at 15 GB with a ~150 MiB heap (journal: "killed by the OOM killer"). Every SYNC_BYTES the output is
  // flushed (fdatasync), so the dirty set stays far below the cap and the rest of its cache is reclaimable.
  const SYNC_BYTES = 64 * 1024 * 1024;
  const sink = async (bytes) => {
    if (!out) return;
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesWritten } = await out.write(bytes, offset, bytes.length - offset, null);
      offset += bytesWritten;
    }
    written += BigInt(bytes.length);
    unsynced += bytes.length;
    if (unsynced >= SYNC_BYTES) { await out.datasync(); unsynced = 0; }
  };
  const started = process.hrtime.bigint();
  /** The whole input (a profile works on the file in memory), with the same immutable-object checks as streaming. */
  const wholeInput = async () => {
    const parts = [];
    for await (const piece of streamInput(job.input, progress)) parts.push(Buffer.from(piece));
    const bytes = Buffer.concat(parts);
    if (bytes.length !== Number(job.input.byteLength)) throw Object.assign(new Error("input"), { code: "SOURCE_CHANGED" });
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  };
  try {
    let summary;
    if (job.profile && job.operation === "pack") {
      const bytes = await wholeInput();
      if (createHash("sha256").update(bytes).digest("hex") !== job.input.sha256) throw Object.assign(new Error("input"), { code: "SOURCE_CHANGED" });
      const t0 = process.hrtime.bigint();
      const { result, sampleKernel } = await withProfileKernel(() => encodeAdaptivePcmProfile(bytes, { chunkTarget: Number(job.codec.chunkRawBytes) }));
      const compressNanoseconds = process.hrtime.bigint() - t0;
      await sink(result.artifact);
      summary = { kind: "pack", profileId: job.profile, originalBytes: String(bytes.length), originalSha256: job.input.sha256,
        candidate: result.candidate, streamBytes: String(result.streamBytes), streamSha256: result.streamSha256, totalBytes: String(result.artifact.length),
        compressNanoseconds: String(compressNanoseconds), sampleKernel };
    } else if (job.profile) {
      const bytes = await wholeInput();
      const { result, sampleKernel } = await withProfileKernel(() => decodeAdaptivePcmProfile(bytes, { maxStreamBytes: profileStreamBound(BigInt(job.limits.maxExpandedBytes)) }));
      if (BigInt(result.restored.length) > BigInt(job.limits.maxExpandedBytes)) throw Object.assign(new Error("limit"), { code: "DECODE_LIMIT" });
      if (out) await sink(result.restored);
      summary = { kind: job.operation, profileId: job.profile, originalBytes: String(result.restored.length), originalSha256: result.restoredSha256,
        candidate: result.candidate, streamBytes: String(result.streamBytes), chunkCount: String(result.chunkCount), totalBytes: String(bytes.length), sampleKernel };
    } else if (job.operation === "pack") {
      const result = await encodeZre(streamInput(job.input, progress), {
        codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes),
        originalBytes: BigInt(job.input.byteLength), originalSha256: job.input.sha256, signal: abort.signal,
      }, sink);
      summary = { kind: "pack", originalBytes: String(result.originalBytes), originalSha256: result.originalSha256, chunkCount: String(result.chunkCount),
        zstdChunks: result.zstdChunks, rawFallbackChunks: result.rawFallbackChunks, rawChunks: result.rawChunks, totalBytes: String(result.totalBytes),
        compressNanoseconds: String(result.compressNanoseconds) };
    } else {
      const result = await decodeZre(streamInput(job.input, progress), {
        limits: { maxOriginalBytes: BigInt(job.limits.maxExpandedBytes) }, sink: out ? sink : undefined, signal: abort.signal,
      });
      summary = { kind: job.operation, originalBytes: String(result.originalBytes), originalSha256: result.originalSha256, chunkCount: String(result.chunkCount),
        totalBytes: String(result.totalBytes) };
    }
    if (out) { await out.sync(); await out.close(); out = null; }
    const elapsed = process.hrtime.bigint() - started;
    await writeAtomic("result.json", {
      status: "succeeded", launchToken: job.launchToken, operation: job.operation,
      output: outPath ? { name: job.output, byteLength: String(written) } : null,
      summary, elapsedNanoseconds: String(elapsed), peakRssBytes: String(process.resourceUsage().maxRSS * 1024),
    });
  } catch (error) {
    if (out) { await out.close().catch(() => undefined); out = null; }
    const cancelled = abort.signal.aborted || error?.code === "CANCELLED" || error?.name === "AbortError";
    const enospc = error?.code === "ENOSPC" || error?.code === "EFBIG";
    const code = cancelled ? "CANCELLED" : enospc ? "DISK_FULL" : CODES.has(error?.code) ? error.code : "INTEGRITY_FAILED";
    await writeAtomic("result.json", {
      status: cancelled ? "cancelled" : "failed", launchToken: job.launchToken, operation: job.operation, code,
      reason: typeof error?.details?.reason === "string" ? error.details.reason : null,
      peakRssBytes: String(process.resourceUsage().maxRSS * 1024),
    });
  }
}

main().catch(async () => {
  await writeAtomic("result.json", { status: "failed", launchToken: null, code: "SPEC_INVALID", reason: "descriptor" }).catch(() => undefined);
  process.exitCode = 1;
});
