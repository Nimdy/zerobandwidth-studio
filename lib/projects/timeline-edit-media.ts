import "server-only";

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "./local-artifact-identity";
import { parseTimelineEdit, parseTimelineEditSource, type TimelineEdit, type TimelineEditSource } from "./timeline-edit";
import type { ComfyRef } from "./types";

const execFileP = promisify(execFile);
/** A take the timeline cannot measure or verify; its message is written for the artist (P0 #18). */
export class TimelineEditMediaError extends Error {
  constructor(message: string, options?: ErrorOptions) { super(message, options); this.name = "TimelineEditMediaError"; }
}
function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}
function decodedFrameMetadata(stderr: string): Pick<TimelineEditSource, "frameCount" | "fpsNumerator" | "fpsDenominator"> {
  const configs = [...stderr.matchAll(/config in time_base:\s*(\d+)\/(\d+), frame_rate:\s*(\d+)\/(\d+)/g)];
  if (!configs.length || configs.some(value => value.slice(1).join("/") !== configs[0].slice(1).join("/"))) {
    throw new TimelineEditMediaError("The timeline source has no stable decoded video time base.");
  }
  const [timeNumerator, timeDenominator, fpsNumerator, fpsDenominator] = configs[0].slice(1).map(Number);
  if (![timeNumerator, timeDenominator, fpsNumerator, fpsDenominator].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TimelineEditMediaError("The timeline source has no valid decoded frame rate.");
  }
  const frames = [...stderr.matchAll(/\bn:\s*(\d+)\s+pts:\s*(-?\d+)\s+pts_time:/g)];
  if (!frames.length) throw new TimelineEditMediaError("The timeline source contains no decoded video frames.");
  const origin = BigInt(frames[0][2]);
  // The closed edit source records frame rate/count, with frame zero at media
  // time zero. Offset timestamps require normalization before that model fits.
  if (origin !== BigInt(0)) throw new TimelineEditMediaError("The timeline source starts at a nonzero timestamp. Normalize the video to start at zero before using frame edits.");
  const denominator = BigInt(timeNumerator) * BigInt(fpsNumerator);
  for (const [index, frame] of frames.entries()) {
    if (Number(frame[1]) !== index) throw new TimelineEditMediaError("The timeline source changed frame sequence while decoding.");
    const actual = (BigInt(frame[2]) - origin) * denominator;
    const expected = BigInt(index) * BigInt(fpsDenominator) * BigInt(timeDenominator);
    const difference = actual >= expected ? actual - expected : expected - actual;
    // A CFR timestamp may be rounded to its container tick (e.g. Matroska).
    // Anything beyond half a tick is an actual timing change, not CFR rounding.
    if (difference * BigInt(2) > denominator) throw new TimelineEditMediaError("Variable-frame-rate video is not supported by timeline frame edits.");
  }
  const divisor = gcd(fpsNumerator, fpsDenominator);
  return { frameCount: frames.length, fpsNumerator: fpsNumerator / divisor, fpsDenominator: fpsDenominator / divisor };
}

/** Decode an exact private copy, so a source-path swap cannot substitute the probed bytes. */
export async function probeTimelineEditSource(ref: ComfyRef, clipRunId: string | null | undefined): Promise<TimelineEditSource> {
  const identity = await identifyLocalArtifact(ref);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-timeline-probe-"));
  try {
    const file = path.join(directory, "source-media");
    const exact = await readExactLocalArtifactBytes(ref, identity);
    await fs.writeFile(file, exact.bytes, { flag: "wx", mode: 0o600 });
    let stderr: string;
    try {
      ({ stderr } = await execFileP(await resolveFfmpeg(), [
        // Preserve input timestamps: default ffmpeg rebasing would hide an
        // unsupported source origin before showinfo can verify it.
        "-hide_banner", "-nostdin", "-loglevel", "info", "-xerror", "-err_detect", "explode", "-copyts", "-threads", "2", "-i", file,
        "-map", "0:v:0", "-vf", "showinfo", "-filter_threads", "1", "-an", "-sn", "-dn", "-vsync", "0", "-threads", "2", "-f", "null", "-",
      ], { timeout: 120000, maxBuffer: 16 * 1024 * 1024 }));
    } catch (cause) {
      throw new TimelineEditMediaError("The timeline source video could not be fully decoded.", { cause });
    }
    const metadata = decodedFrameMetadata(stderr);
    const after = await identifyLocalArtifact(ref);
    if (after.sha256 !== identity.sha256 || after.byteLength !== identity.byteLength) {
      throw new TimelineEditMediaError("The selected take changed while timeline metadata was being verified.");
    }
    const source = parseTimelineEditSource({ ref, clipRunId: clipRunId ?? null, ...identity, ...metadata });
    if (!source) throw new TimelineEditMediaError("The selected take has invalid timeline source metadata.");
    return source;
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

/** Save/export revalidates both media bytes and decoded timing, never browser assertions. */
export async function verifyTimelineEditSource(edit: TimelineEdit): Promise<void> {
  const parsed = parseTimelineEdit(edit);
  if (!parsed) throw new TimelineEditMediaError("The timeline edit is invalid.");
  const observed = await probeTimelineEditSource(parsed.source.ref, parsed.source.clipRunId);
  const expected = parsed.source;
  if (observed.sha256 !== expected.sha256 || observed.byteLength !== expected.byteLength
    || observed.frameCount !== expected.frameCount || observed.fpsNumerator !== expected.fpsNumerator
    || observed.fpsDenominator !== expected.fpsDenominator) {
    throw new TimelineEditMediaError("The selected take no longer matches its verified timeline source.");
  }
}

/** Short locked recheck after full decoding outside the JSON store lock. */
export async function verifyTimelineEditBytes(edit: TimelineEdit): Promise<void> {
  const observed = await identifyLocalArtifact(edit.source.ref);
  if (observed.sha256 !== edit.source.sha256 || observed.byteLength !== edit.source.byteLength) {
    throw new TimelineEditMediaError("The selected take bytes changed after timeline verification.");
  }
}
