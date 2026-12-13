import "server-only";

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { ComfyRef } from "@/lib/projects/types";
import { readLabRun } from "@/lib/lab/lab-store";
import { isResearchLabRun, researchRunRefusal } from "@/lib/lab/lab-research-runs";
import { probeLabVideo } from "@/lib/lab/lab-media-server";
import { storeLabImageBytes, type LabInput } from "@/lib/lab/lab-inputs-server";
import { recordLabInputOrigin, type LabTakeFrameOrigin } from "@/lib/lab/lab-input-origins-store";

const execFileP = promisify(execFile);

/**
 * "USE THIS FRAME" (2026-09-27): one frame of a Lab take, saved as a Lab
 * input.
 *
 * The study that asked for it (t2v-study, E1) found that an i2v clip keeps its
 * first frame's look for its whole length, and that i2v from a frame LTX drew
 * itself matches t2v. So the frame an artist scrubs to has to arrive as the
 * pixels the take holds, not as a picture of a picture:
 *
 *  - It is decoded by ffmpeg from the TAKE'S OWN FILE (the Run's output, never
 *    the 8-bit proxy the page may be playing), after that file is re-hashed
 *    against the digest its receipt records. A browser canvas capture is not
 *    used: it is the browser's decode, re-encoded, and may shift colour.
 *  - The frame is chosen by INDEX (`select=eq(n,N)`), not by a seek time, so
 *    the frame saved is the Nth decoded frame exactly; its presentation time is
 *    read back from ffmpeg's own `showinfo` and recorded beside the index.
 *  - It is converted to 8-bit RGB once, by ffmpeg, honouring the stream's own
 *    colour tags (a BT.709-tagged take decodes as BT.709; an untagged one takes
 *    ffmpeg's default), with accurate rounding and full chroma interpolation,
 *    at the take's full size. Those RGB bytes are written as a lossless PNG and
 *    read back to prove the PNG holds exactly them.
 *
 * The PNG goes into the content-addressed input store like any upload, and its
 * origin (Run, frame, time, the take's digest, the stream's format, the decoder
 * and the exact conversion) into `lab_input_origins`. Nothing here writes a
 * Run, a receipt, a project or the take.
 */

export class LabTakeFrameError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LabTakeFrameError";
    this.status = status;
  }
}

export interface LabTakeFrameFacts {
  readonly runId: string;
  readonly frames: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly pixelFormat: string | null;
  readonly streamFormat: string | null;
  readonly takeSha256: string;
}

export interface LabTakeFrameDependencies {
  readRun: typeof readLabRun;
  ffmpeg: () => Promise<string>;
  probe: typeof probeLabVideo;
  identify: typeof identifyLocalArtifact;
  store: typeof storeLabImageBytes;
  record: typeof recordLabInputOrigin;
  now: () => Date;
}

const DEFAULTS: LabTakeFrameDependencies = {
  readRun: readLabRun,
  ffmpeg: resolveFfmpeg,
  probe: probeLabVideo,
  identify: identifyLocalArtifact,
  store: storeLabImageBytes,
  record: recordLabInputOrigin,
  now: () => new Date(),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The conversion flags: accurate rounding and chroma interpolated at full resolution. */
export const LAB_TAKE_FRAME_SWS_FLAGS = "accurate_rnd+full_chroma_int";
const DECODE_TIMEOUT_MS = 5 * 60 * 1000;

/** ffmpeg's decode arguments after `-i <take>`: the exact conversion a saved frame records. */
export function labTakeFrameDecodeArgs(frame: number): readonly string[] {
  if (!Number.isSafeInteger(frame) || frame < 0) throw new LabTakeFrameError("A frame is a whole number from 0.");
  return [
    "-map", "0:v:0", "-an", "-sn", "-dn",
    "-vf", `select=eq(n\\,${frame}),showinfo`,
    "-fps_mode", "passthrough", "-frames:v", "1",
    "-sws_flags", LAB_TAKE_FRAME_SWS_FLAGS,
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ];
}

/** The stream's pixel format with its colour tags, as ffmpeg's banner prints it. */
export function labStreamFormatFromBanner(banner: string): string | null {
  const videoLine = banner.split("\n").find((line) => /Stream #.*Video:/.test(line));
  if (!videoLine) return null;
  return /,\s*((?:yuv|yuvj|rgb|bgr|gbr|gray|nv|p0)[a-z0-9]*(?:\([^)]*\))?)/i.exec(videoLine)?.[1] ?? null;
}

/** The presentation time showinfo printed for the one frame the select passed, or null. */
export function labShowinfoPtsSeconds(stderr: string): number | null {
  const line = stderr.split("\n").find((entry) => /Parsed_showinfo/.test(entry) && /pts_time:/.test(entry));
  const value = line ? Number(/pts_time:\s*(-?[0-9.]+(?:e[-+]?\d+)?)/i.exec(line)?.[1]) : NaN;
  return Number.isFinite(value) ? value : null;
}

interface ResolvedTake {
  readonly runId: string;
  readonly ref: ComfyRef;
  readonly path: string;
  readonly sha256: string;
}

async function resolveTake(runId: string, d: LabTakeFrameDependencies): Promise<ResolvedTake> {
  if (typeof runId !== "string" || !UUID.test(runId)) throw new LabTakeFrameError("A take is named by its Lab Run id.");
  const run = d.readRun(runId);
  if (!run) throw new LabTakeFrameError("No such Lab Run.", 404);
  if (isResearchLabRun(run)) throw new LabTakeFrameError(researchRunRefusal("a saved frame"), 409);
  if (run.status !== "succeeded" || !run.output) throw new LabTakeFrameError("That Lab Run has no finished take.", 409);
  if (run.output.mediaKind !== "video") throw new LabTakeFrameError("That Lab Run made a picture, not a take; use the picture itself.", 409);
  const ref: ComfyRef = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" };
  const identity = await d.identify(ref).catch(() => null);
  if (!identity) throw new LabTakeFrameError("That take's file is not on disk.", 409);
  if (identity.sha256 !== run.output.sha256) {
    throw new LabTakeFrameError("That take's file no longer matches its receipt, so no frame is taken from it.", 409);
  }
  return { runId, ref, path: refToPath(ref), sha256: identity.sha256 };
}

async function bannerOf(bin: string, file: string): Promise<string> {
  try {
    const result = await execFileP(bin, ["-hide_banner", "-nostdin", "-i", file], { timeout: 60_000 });
    return result.stderr;
  } catch (error) {
    return (error as { stderr?: string }).stderr ?? "";
  }
}

async function decoderLine(bin: string): Promise<string> {
  return execFileP(bin, ["-hide_banner", "-version"], { timeout: 30_000 })
    .then((result) => result.stdout.split("\n")[0]?.trim() || "unknown")
    .catch(() => "unknown");
}

/** What the scrubber needs: how many frames, at what rate and size. A read: nothing is written. */
export async function labTakeFrameFacts(runId: string, overrides: Partial<LabTakeFrameDependencies> = {}): Promise<LabTakeFrameFacts> {
  const d = { ...DEFAULTS, ...overrides };
  const take = await resolveTake(runId, d);
  const probe = await d.probe(take.path);
  const banner = await bannerOf(await d.ffmpeg(), take.path);
  return Object.freeze({
    runId,
    frames: probe.frames,
    fps: probe.fps,
    width: probe.width,
    height: probe.height,
    pixelFormat: probe.pixelFormat,
    streamFormat: labStreamFormatFromBanner(banner),
    takeSha256: take.sha256,
  });
}

/** Frame `frame` of the take's own file as raw RGB at its full size, by the exact conversion a saved frame records. */
async function decodeFrameRgb(bin: string, file: string, frame: number, probe: { readonly width: number; readonly height: number }): Promise<{ stdout: Buffer; stderr: Buffer }> {
  const args = labTakeFrameDecodeArgs(frame);
  let decoded: { stdout: Buffer; stderr: Buffer };
  try {
    decoded = await execFileP(bin, ["-hide_banner", "-nostdin", "-loglevel", "info", "-i", file, ...args], {
      encoding: "buffer",
      maxBuffer: 512 * 1024 * 1024,
      timeout: DECODE_TIMEOUT_MS,
    }) as unknown as { stdout: Buffer; stderr: Buffer };
  } catch (error) {
    const stderr = (error as { stderr?: Buffer | string }).stderr?.toString().trim();
    throw new LabTakeFrameError(`ffmpeg could not decode frame ${frame}${stderr ? `: ${stderr.split("\n").slice(-2).join(" ")}` : ""}`, 502);
  }
  const expected = probe.width * probe.height * 3;
  if (decoded.stdout.byteLength !== expected) {
    throw new LabTakeFrameError(
      decoded.stdout.byteLength === 0
        ? `ffmpeg decoded no frame ${frame} from that take.`
        : `ffmpeg decoded ${decoded.stdout.byteLength} bytes for frame ${frame}, not the ${expected} a ${probe.width}×${probe.height} RGB frame holds.`,
      502,
    );
  }
  return decoded;
}

/**
 * A frame to LOOK AT, not to keep (2026-11-12, Train's caption writer): frame `frame` of a finished
 * take, decoded the same way a saved frame is, as a PNG in memory. Nothing is stored or recorded; the
 * same refusals as saving (not a finished take, a file that no longer matches its receipt, no such frame).
 */
export async function labTakeFramePng(runId: string, frame: unknown, overrides: Partial<LabTakeFrameDependencies> = {}): Promise<Buffer> {
  const d = { ...DEFAULTS, ...overrides };
  if (typeof frame !== "number" || !Number.isSafeInteger(frame) || frame < 0) {
    throw new LabTakeFrameError("frame is the frame's index: a whole number from 0.");
  }
  const take = await resolveTake(runId, d);
  const probe = await d.probe(take.path);
  if (frame >= probe.frames) {
    throw new LabTakeFrameError(`That take has ${probe.frames} frames (0 to ${probe.frames - 1}); there is no frame ${frame}.`);
  }
  const decoded = await decodeFrameRgb(await d.ffmpeg(), take.path, frame, probe);
  return sharp(decoded.stdout, { raw: { width: probe.width, height: probe.height, channels: 3 } }).png().toBuffer();
}

/** A finished take's own file, re-hashed against its receipt, for a reader that samples it (nothing is written). */
export async function labTakeFileForLooking(runId: string, overrides: Partial<LabTakeFrameDependencies> = {}): Promise<string> {
  return (await resolveTake(runId, { ...DEFAULTS, ...overrides })).path;
}

export interface LabSavedTakeFrame {
  readonly input: LabInput;
  readonly origin: LabTakeFrameOrigin;
}

/**
 * Decode frame `frame` of the take and store it as a Lab input with its
 * origin. Refused, with nothing stored, when the take is not a finished Lab
 * take, when its file no longer matches its receipt (before or after the
 * decode), when the frame is not in the take, or when the PNG would not hold
 * the decoded bytes exactly.
 */
export async function saveLabTakeFrame(runId: string, frame: unknown, overrides: Partial<LabTakeFrameDependencies> = {}): Promise<LabSavedTakeFrame> {
  const d = { ...DEFAULTS, ...overrides };
  if (typeof frame !== "number" || !Number.isSafeInteger(frame) || frame < 0) {
    throw new LabTakeFrameError("frame is the frame's index: a whole number from 0.");
  }
  const take = await resolveTake(runId, d);
  const probe = await d.probe(take.path);
  if (frame >= probe.frames) {
    throw new LabTakeFrameError(`That take has ${probe.frames} frames (0 to ${probe.frames - 1}); there is no frame ${frame}.`);
  }
  const bin = await d.ffmpeg();
  const banner = await bannerOf(bin, take.path);
  const args = labTakeFrameDecodeArgs(frame);
  const decoded = await decodeFrameRgb(bin, take.path, frame, probe);
  const png = await sharp(decoded.stdout, { raw: { width: probe.width, height: probe.height, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer();
  const readBack = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  if (
    readBack.info.width !== probe.width || readBack.info.height !== probe.height || readBack.info.channels !== 3
    || !readBack.data.equals(decoded.stdout)
  ) {
    throw new LabTakeFrameError("The PNG did not hold the decoded frame exactly, so nothing was stored.", 500);
  }
  /* The take must still be the bytes its receipt names now that it has been read. */
  const after = await d.identify(take.ref).catch(() => null);
  if (!after || after.sha256 !== take.sha256) {
    throw new LabTakeFrameError("The take's file changed while the frame was decoded, so nothing was stored.", 409);
  }
  const input = await d.store(new Uint8Array(png), "image/png");
  const origin: LabTakeFrameOrigin = Object.freeze({
    kind: "take-frame",
    runId: take.runId,
    frame,
    frames: probe.frames,
    ptsSeconds: labShowinfoPtsSeconds(decoded.stderr.toString("utf8")),
    fps: probe.fps,
    takeSha256: take.sha256,
    width: probe.width,
    height: probe.height,
    streamFormat: labStreamFormatFromBanner(banner),
    decoder: await decoderLine(bin),
    conversion: `ffmpeg ${args.join(" ")}; PNG written by sharp from those RGB bytes and read back equal`,
  });
  d.record(input.sha256, origin, d.now().toISOString());
  return Object.freeze({ input, origin });
}
