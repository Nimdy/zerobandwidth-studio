import "server-only";

import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import sharp from "sharp";
import { probeClipMediaInfo, refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { readLabRun, type LabReproduction } from "@/lib/lab/lab-store";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * DID REPRODUCE REPRODUCE?
 *
 * Measured, never promised. Two outputs with the same SHA-256 are
 * byte-identical; otherwise, for pictures, both are decoded to 8-bit RGB and
 * the largest and mean absolute channel difference are reported (0 to 255),
 * so the card can say "identical" only when it is, and "within N levels"
 * when it is not. A sampler with ancestral noise, a tiled decode or a new
 * ComfyUI build can each move pixels under an identical recipe; this number
 * is how that shows up instead of being assumed away.
 *
 * CLIPS (2026-09-26). Two clip files are never byte-identical: SaveVideo
 * embeds the submitted graph in the container, and each Run's output prefix
 * is its own. So a clip is compared by what plays: every frame of both is
 * decoded to 8-bit RGB by ffmpeg and compared in lockstep (max and mean
 * channel difference, and how many frames differ at all), and the decoded
 * audio is compared by digest. Streamed, so a 1080p clip never has to fit in
 * memory at once.
 *
 * A pure read: computed each time the reproduction is opened, never written
 * by a GET (AGENTS invariant 6), so it can never go stale either.
 */

const COMPARE_TIMEOUT_MS = 180_000;
/** Pause a decoder that runs this far ahead of the other. */
const MAX_AHEAD_BYTES = 64 * 1024 * 1024;

interface StreamComparison {
  readonly bytesA: number;
  readonly bytesB: number;
  readonly compared: number;
  readonly max: number;
  readonly sum: number;
  readonly differingFrames: number;
}

/** Compare two byte streams in lockstep without holding either in memory. */
function compareStreams(a: Readable, b: Readable, frameBytes: number): Promise<StreamComparison> {
  return new Promise((resolve, reject) => {
    const queues: [Buffer[], Buffer[]] = [[], []];
    const buffered = [0, 0];
    const totals = [0, 0];
    const ended = [false, false];
    let compared = 0;
    let max = 0;
    let sum = 0;
    let differingFrames = 0;
    let frameDiffers = false;
    const streams = [a, b];

    const take = (side: 0 | 1, length: number): Buffer => {
      const out = Buffer.allocUnsafe(length);
      let filled = 0;
      while (filled < length) {
        const head = queues[side][0];
        const need = length - filled;
        if (head.length <= need) {
          head.copy(out, filled);
          filled += head.length;
          queues[side].shift();
        } else {
          head.copy(out, filled, 0, need);
          queues[side][0] = head.subarray(need);
          filled += need;
        }
      }
      buffered[side] -= length;
      return out;
    };

    const drain = () => {
      const length = Math.min(buffered[0], buffered[1]);
      if (length > 0) {
        const left = take(0, length);
        const right = take(1, length);
        for (let index = 0; index < length; index += 1) {
          const difference = Math.abs(left[index] - right[index]);
          if (difference > 0) {
            frameDiffers = true;
            if (difference > max) max = difference;
            sum += difference;
          }
          compared += 1;
          if (compared % frameBytes === 0) {
            if (frameDiffers) differingFrames += 1;
            frameDiffers = false;
          }
        }
      }
      for (const side of [0, 1] as const) {
        if (buffered[side] < MAX_AHEAD_BYTES && streams[side].isPaused()) streams[side].resume();
      }
      if (ended[0] && ended[1]) {
        if (frameDiffers) differingFrames += 1;
        resolve({ bytesA: totals[0], bytesB: totals[1], compared, max, sum, differingFrames });
      }
    };

    for (const side of [0, 1] as const) {
      streams[side].on("data", (chunk: Buffer) => {
        queues[side].push(chunk);
        buffered[side] += chunk.length;
        totals[side] += chunk.length;
        if (buffered[side] >= MAX_AHEAD_BYTES) streams[side].pause();
        drain();
      });
      streams[side].on("end", () => {
        ended[side] = true;
        drain();
      });
      streams[side].on("error", reject);
    }
  });
}

function decodeRgb(bin: string, file: string): { stdout: Readable; done: Promise<void>; kill: () => void } {
  const child = spawn(bin, ["-v", "error", "-i", file, "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8").slice(0, 2_000); });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg could not decode ${file}: ${stderr.trim() || `exit ${code}`}`))));
  });
  return { stdout: child.stdout, done, kill: () => child.kill("SIGKILL") };
}

/**
 * Every decoded frame of two clips, compared in lockstep, and their decoded
 * audio by digest. Exported for its test: this is the one place a Reproduce of
 * a video says what it means.
 */
export async function compareLabClips(parentRef: ComfyRef, childRef: ComfyRef) {
  const [parentInfo, childInfo] = await Promise.all([probeClipMediaInfo(parentRef), probeClipMediaInfo(childRef)]);
  if (parentInfo.width !== childInfo.width || parentInfo.height !== childInfo.height) {
    return { sizes: `${parentInfo.width}x${parentInfo.height} against ${childInfo.width}x${childInfo.height}` } as const;
  }
  const bin = await resolveFfmpeg();
  const frameBytes = parentInfo.width * parentInfo.height * 3;
  const left = decodeRgb(bin, refToPath(parentRef));
  const right = decodeRgb(bin, refToPath(childRef));
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the frame comparison took longer than ${COMPARE_TIMEOUT_MS / 1000} s`)), COMPARE_TIMEOUT_MS);
    });
    const [comparison] = await Promise.race([
      Promise.all([compareStreams(left.stdout, right.stdout, frameBytes), left.done, right.done]),
      timeout,
    ]);
    return {
      comparison,
      frameBytes,
      audioIdentical: parentInfo.audioSha256 === null && childInfo.audioSha256 === null
        ? null
        : parentInfo.audioSha256 === childInfo.audioSha256,
    } as const;
  } finally {
    if (timer) clearTimeout(timer);
    left.kill();
    right.kill();
  }
}

export async function measureReproduction(childRunId: string, now: () => Date = () => new Date()): Promise<LabReproduction | null> {
  const child = readLabRun(childRunId);
  if (!child || child.relation !== "retry-of" || !child.parentRunId) return null;
  const parent = readLabRun(child.parentRunId);
  if (!parent || child.status !== "succeeded" || parent.status !== "succeeded" || !child.output || !parent.output) return null;
  const measuredAt = now().toISOString();
  const unmeasured = (note: string): LabReproduction => ({
    of: parent.runId,
    byteIdentical: false,
    maxChannelDifference: null,
    meanChannelDifference: null,
    note,
    measuredAt,
  });
  if (child.output.sha256 === parent.output.sha256) {
    return {
      of: parent.runId,
      byteIdentical: true,
      maxChannelDifference: 0,
      meanChannelDifference: 0,
      note: "Byte-identical output: the same SHA-256.",
      measuredAt,
    };
  }
  if (child.output.mediaKind !== parent.output.mediaKind) {
    return unmeasured(`One output is a ${parent.output.mediaKind} and the other a ${child.output.mediaKind}.`);
  }
  if (child.output.mediaKind === "video") {
    try {
      const measured = await compareLabClips(parent.output.ref, child.output.ref);
      if ("sizes" in measured) return unmeasured(`Different sizes: ${measured.sizes}.`);
      const { comparison, frameBytes, audioIdentical } = measured;
      const framesA = Math.floor(comparison.bytesA / frameBytes);
      const framesB = Math.floor(comparison.bytesB / frameBytes);
      const mean = comparison.compared ? comparison.sum / comparison.compared : 0;
      const audio = audioIdentical === null ? "" : audioIdentical ? " The decoded audio is identical." : " The decoded audio differs.";
      const frames = framesA === framesB ? `${framesA} frames` : `${framesA} frames against ${framesB}`;
      return {
        of: parent.runId,
        byteIdentical: false,
        maxChannelDifference: comparison.max,
        meanChannelDifference: Number(mean.toFixed(4)),
        framesCompared: Math.min(framesA, framesB),
        differingFrames: comparison.differingFrames,
        audioIdentical,
        note: (comparison.max === 0 && framesA === framesB
          ? `Pixel-identical: every one of ${frames} decodes to the same pixels (the files differ only in their container, which embeds each Run's own graph).`
          : `Pixels differ in ${comparison.differingFrames} of ${frames}: at most ${comparison.max} of 255 levels in one channel, ${mean.toFixed(3)} on average.`) + audio,
        measuredAt,
      };
    } catch (error) {
      return unmeasured(`The clips could not be decoded for comparison: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (child.output.mediaKind !== "image") {
    return unmeasured(`Different bytes; there is no pixel comparison for a ${child.output.mediaKind}.`);
  }
  try {
    const [a, b] = await Promise.all([parent.output.ref, child.output.ref].map((ref) =>
      sharp(refToPath(ref)).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true })));
    if (a.info.width !== b.info.width || a.info.height !== b.info.height || a.info.channels !== b.info.channels) {
      return unmeasured(`Different sizes: ${a.info.width}x${a.info.height} against ${b.info.width}x${b.info.height}.`);
    }
    let max = 0;
    let sum = 0;
    for (let index = 0; index < a.data.length; index += 1) {
      const difference = Math.abs(a.data[index] - b.data[index]);
      if (difference > max) max = difference;
      sum += difference;
    }
    const mean = a.data.length ? sum / a.data.length : 0;
    return {
      of: parent.runId,
      byteIdentical: false,
      maxChannelDifference: max,
      meanChannelDifference: Number(mean.toFixed(4)),
      note: max === 0
        ? "Pixel-identical, with different file bytes (container or metadata)."
        : `Pixels differ: at most ${max} of 255 levels in one channel, ${mean.toFixed(3)} on average.`,
      measuredAt,
    };
  } catch (error) {
    return unmeasured(`The outputs could not be decoded for comparison: ${error instanceof Error ? error.message : String(error)}`);
  }
}
