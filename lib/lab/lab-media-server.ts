import "server-only";

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { enhanceThreads, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import {
  labMasterArgs,
  labMasterEncoder,
  labProxyArgs,
  type LabEncoderCapabilities,
  type LabMasterEncoder,
  type LabMasterGeometry,
} from "@/lib/lab/lab-master";

const execFileP = promisify(execFile);

/**
 * THE CPU HALF OF THE LAB'S TOOLS: probing a clip, deriving a silent track,
 * joining finished windows, and writing a master and its proxy.
 *
 * NOTHING HERE OVERWRITES. Every output is written to a private temporary
 * file and then HARD-LINKED to its name, which fails when the name exists:
 * a source file, an earlier master or an adopted clip can never be replaced
 * by a Lab output (`writeNewFile`). The argument arrays are built by the pure
 * lib/lab/lab-master.ts, so a test holds them exactly. Every long step takes
 * an AbortSignal, so Stop ends an encode rather than waiting it out.
 */

const LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000;

export class LabMediaError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LabMediaError";
  }
}

async function ffmpeg(args: readonly string[], timeoutMs = LONG_TIMEOUT_MS, signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileP(await resolveFfmpeg(), [...args], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, ...(signal ? { signal } : {}) });
  } catch (error) {
    if (signal?.aborted) throw new LabMediaError("Stopped.", { cause: error });
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new LabMediaError(`ffmpeg failed${stderr ? `: ${stderr.split("\n").slice(-3).join(" ")}` : ""}`, { cause: error });
  }
}

async function banner(file: string): Promise<string> {
  try {
    const result = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-i", file], { timeout: 60_000 });
    return result.stderr;
  } catch (error) {
    return (error as { stderr?: string }).stderr ?? "";
  }
}

export interface LabVideoProbe {
  readonly width: number;
  readonly height: number;
  /** Video packets, which for every codec this repo writes is the frame count. */
  readonly frames: number;
  readonly fps: number;
  readonly videoCodec: string;
  readonly pixelFormat: string | null;
  /** Null when the file has no audio stream. */
  readonly audioCodec: string | null;
}

/** What a clip is, read from ffmpeg: size, frames, codecs and whether it has audio. */
export async function probeLabVideo(file: string): Promise<LabVideoProbe> {
  await fs.access(file).catch(() => { throw new LabMediaError(`The clip is missing: ${path.basename(file)}.`); });
  const text = await banner(file);
  const videoLine = text.split("\n").find((line) => /Stream #.*Video:/.test(line));
  if (!videoLine) throw new LabMediaError("That file has no video stream.");
  const codec = /Video:\s*([a-z0-9_]+)/i.exec(videoLine)?.[1] ?? "unknown";
  const size = /,\s*(\d{2,5})x(\d{2,5})\b/.exec(videoLine);
  if (!size) throw new LabMediaError("The clip's size could not be read.");
  const pixelFormat = /,\s*((?:yuv|yuvj|rgb|bgr|gbr|gray|nv|p0)[a-z0-9]*)/i.exec(videoLine)?.[1] ?? null;
  const fps = Number(/([\d.]+)\s+fps\b/.exec(videoLine)?.[1] ?? /([\d.]+)\s+tbr\b/.exec(videoLine)?.[1] ?? NaN);
  const audioLine = text.split("\n").find((line) => /Stream #.*Audio:/.test(line));
  const audioCodec = audioLine ? (/Audio:\s*([a-z0-9_]+)/i.exec(audioLine)?.[1] ?? "unknown") : null;
  /* One framecrc line per video PACKET, by stream copy: no decode, so a whole film counts in seconds. */
  const counted = await ffmpeg(["-hide_banner", "-nostdin", "-loglevel", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "-"], 10 * 60 * 1000);
  const frames = counted.stdout.split("\n").filter((line) => line.trim() && !line.startsWith("#")).length;
  if (!(frames > 0)) throw new LabMediaError("The clip has no video frames.");
  return { width: Number(size[1]), height: Number(size[2]), frames, fps: Number.isFinite(fps) ? fps : 0, videoCodec: codec, pixelFormat, audioCodec };
}

/** A still's size. */
export async function probeLabImage(file: string): Promise<{ width: number; height: number }> {
  const meta = await sharp(file).metadata();
  if (!meta.width || !meta.height) throw new LabMediaError("That picture's size could not be read.");
  return { width: meta.width, height: meta.height };
}

/**
 * SHA-256 over a file's first audio stream's ENCODED packets (a stream copy
 * into ffmpeg's hash muxer): equal on two files exactly when the audio was
 * carried bit for bit. Null when there is no audio.
 */
export async function encodedAudioSha256(file: string): Promise<string | null> {
  const probe = await banner(file);
  if (!probe.split("\n").some((line) => /Stream #.*Audio:/.test(line))) return null;
  const { stdout } = await ffmpeg(["-hide_banner", "-nostdin", "-loglevel", "error", "-i", file, "-map", "0:a:0", "-c", "copy", "-f", "hash", "-hash", "sha256", "-"], 10 * 60 * 1000);
  const match = /SHA256=([a-f0-9]{64})/i.exec(stdout);
  if (!match) throw new LabMediaError("The audio could not be hashed.");
  return match[1].toLowerCase();
}

let capabilities: Promise<LabEncoderCapabilities> | null = null;

/** Which 10-bit encoders this ffmpeg has, read once from its own help. */
export function labEncoderCapabilities(): Promise<LabEncoderCapabilities> {
  capabilities ??= (async () => {
    const tenBit = async (encoder: string) => {
      try {
        const { stdout } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-h", `encoder=${encoder}`], { timeout: 20_000 });
        const formats = /Supported pixel formats:([^\n]*)/.exec(stdout)?.[1] ?? "";
        return /\byuv420p10le\b/.test(formats);
      } catch {
        return false;
      }
    };
    const [libx265TenBit, libx264TenBit] = await Promise.all([tenBit("libx265"), tenBit("libx264")]);
    return { libx265TenBit, libx264TenBit };
  })().catch((error) => {
    capabilities = null;
    throw error;
  });
  return capabilities;
}

/** The 10-bit encoder the master uses on this machine; refused by name when there is none. */
export async function labMasterEncoderHere(): Promise<LabMasterEncoder> {
  const encoder = labMasterEncoder(await labEncoderCapabilities());
  if (!encoder) throw new LabMediaError("This ffmpeg has neither a 10-bit libx265 nor a 10-bit libx264, so no master can be written; nothing is written at 8 bits in its place.");
  return encoder;
}

/**
 * Write `destination` as a NEW file: `work` writes a private temporary file,
 * which is then hard-linked to the name. A name that exists is refused and
 * left exactly as it was.
 */
export async function writeNewFile(destination: string, work: (temporary: string) => Promise<void>): Promise<void> {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.partial${path.extname(destination)}`);
  try {
    await work(temporary);
    try {
      await fs.link(temporary, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new LabMediaError(`${path.basename(destination)} already exists; a Lab output never replaces a file.`);
      }
      throw error;
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

/**
 * A SILENT SOURCE, ACCEPTED (plan step 10). The IC-LoRA graphs encode the
 * clip's audio beside its pictures, so a clip with no audio track cannot run
 * as it is. This derives a copy whose VIDEO is the source's own packets
 * (`-c:v copy`) with a silent stereo track of exactly the clip's length; the
 * source is untouched and both digests are recorded by the caller.
 */
export const LAB_SILENT_TRACK_RECIPE = "video stream copy + anullsrc stereo 48 kHz, AAC 128k, trimmed to the clip's length";

export async function deriveSilentTrackCopy(input: {
  readonly source: string;
  readonly output: string;
  readonly seconds: number;
  readonly signal?: AbortSignal;
}): Promise<void> {
  await writeNewFile(input.output, async (temporary) => {
    await ffmpeg([
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
      "-i", input.source,
      "-f", "lavfi", "-t", input.seconds.toFixed(6), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-map", "0:v:0", "-map", "1:a:0",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
      temporary,
    ], LONG_TIMEOUT_MS, input.signal);
  });
}

/**
 * THE LAB'S JOIN: finished windows into one clip, a crossfade across each
 * overlap (the production join's, shot-clip-effect-media.ts) and no audio:
 * the source's own audio is copied in afterwards, by the master or the remux.
 *
 * `lossless` (`-qp 0`, the windows' own bit depth) is for the Upscale tool,
 * whose master is the one lossy generation after it. `crf12` (8-bit High) is
 * for Video -> Video, whose result is played in the browser as it is.
 */
export async function joinLabWindows(input: {
  readonly windows: readonly { readonly file: string; readonly startFrame: number; readonly frames: number }[];
  readonly totalFrames: number;
  readonly fps: { readonly numerator: number; readonly denominator: number };
  readonly encode: "lossless" | "crf12";
  readonly tenBit: boolean;
  readonly output: string;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const rate = `${input.fps.numerator}/${input.fps.denominator}`;
  const seconds = (frames: number) => ((frames * input.fps.denominator) / input.fps.numerator).toFixed(6);
  const pixelFormat = input.tenBit && input.encode === "lossless" ? "yuv420p10le" : "yuv420p";
  if (input.windows.length < 2) throw new LabMediaError("A join needs at least two windows.");
  const filters = input.windows.map((_, index) => `[${index}:v:0]settb=AVTB,setpts=N/FRAME_RATE/TB,fps=${rate},format=${pixelFormat}[w${index}]`);
  let previous = "w0";
  for (let index = 1; index < input.windows.length; index += 1) {
    const before = input.windows[index - 1];
    const overlap = before.startFrame + before.frames - input.windows[index].startFrame;
    if (overlap < 1) throw new LabMediaError(`Window ${index + 1} does not overlap the window before it.`);
    filters.push(`[${previous}][w${index}]xfade=transition=fade:duration=${seconds(overlap)}:offset=${seconds(input.windows[index].startFrame)}[x${index}]`);
    previous = `x${index}`;
  }
  await writeNewFile(input.output, async (temporary) => {
    await ffmpeg([
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-threads", String(enhanceThreads()),
      ...input.windows.flatMap((window) => ["-i", window.file]),
      "-filter_complex", filters.join(";"),
      "-map", `[${previous}]`, "-an",
      "-frames:v", String(input.totalFrames), "-fps_mode", "cfr", "-r", rate,
      ...(input.encode === "lossless"
        ? ["-c:v", "libx264", "-qp", "0", "-preset", "veryfast", "-pix_fmt", pixelFormat]
        : ["-c:v", "libx264", "-crf", "12", "-preset", "slow", "-pix_fmt", "yuv420p", "-profile:v", "high"]),
      temporary,
    ], LONG_TIMEOUT_MS, input.signal);
  });
  const joined = await probeLabVideo(input.output);
  if (joined.frames !== input.totalFrames) {
    throw new LabMediaError(`The joined clip has ${joined.frames} frames; ${input.totalFrames} were expected.`);
  }
}

export interface LabMasterWritten {
  readonly argv: readonly string[];
  readonly proxyArgv: readonly string[];
  readonly encoder: LabMasterEncoder;
  readonly master: LabVideoProbe;
  readonly proxy: LabVideoProbe;
  /** Encoded-packet SHA-256 of the audio in source, master and proxy; null where there is none. */
  readonly audio: { readonly source: string | null; readonly master: string | null; readonly proxy: string | null };
}

/**
 * Write the 10-bit master and its 8-bit proxy, then read both back: the
 * master must be 10-bit, both must have the video's frame count and the
 * planned size, and the master's audio packets must be the source's, byte for
 * byte. A master that fails any of these is an error, never a result.
 */
export async function writeLabMaster(input: {
  readonly video: string;
  readonly audioSource: string | null;
  readonly audioCodec: string | null;
  readonly geometry: LabMasterGeometry;
  readonly master: string;
  readonly proxy: string;
  readonly expectedFrames: number;
  readonly signal?: AbortSignal;
}): Promise<LabMasterWritten> {
  const encoder = await labMasterEncoderHere();
  const threads = enhanceThreads();
  /*
   * A CEILING, NOT A MEASUREMENT: slow-preset 10-bit at 4K on the CPU has not
   * been timed on the Spark. Six hours is the floor; a long film is allowed two
   * seconds a frame beyond it, so quality is never cut short by a timer.
   */
  const timeoutMs = Math.max(LONG_TIMEOUT_MS, input.expectedFrames * 2_000);
  /* The temporary file keeps the destination's extension, so ffmpeg picks the same container; the record names the destination. */
  await writeNewFile(input.master, async (temporary) => {
    await ffmpeg(labMasterArgs({ video: input.video, audio: input.audioSource, output: temporary, geometry: input.geometry, encoder, threads }), timeoutMs, input.signal);
  });
  const argv = labMasterArgs({ video: input.video, audio: input.audioSource, output: input.master, geometry: input.geometry, encoder, threads });
  await writeNewFile(input.proxy, async (temporary) => {
    await ffmpeg(labProxyArgs({ master: input.master, output: temporary, audioCodec: input.audioCodec, threads }), timeoutMs, input.signal);
  });
  const proxyArgv = labProxyArgs({ master: input.master, output: input.proxy, audioCodec: input.audioCodec, threads });
  const [master, proxy] = await Promise.all([probeLabVideo(input.master), probeLabVideo(input.proxy)]);
  if (master.pixelFormat !== "yuv420p10le") {
    throw new LabMediaError(`The master came back ${master.pixelFormat ?? "in an unreadable format"}, not 10-bit yuv420p10le.`);
  }
  for (const [label, probe] of [["master", master], ["proxy", proxy]] as const) {
    if (probe.frames !== input.expectedFrames) {
      throw new LabMediaError(`The ${label} has ${probe.frames} frames; ${input.expectedFrames} were expected.`);
    }
    if (probe.width !== input.geometry.output.width || probe.height !== input.geometry.output.height) {
      throw new LabMediaError(`The ${label} is ${probe.width}x${probe.height}; ${input.geometry.output.width}x${input.geometry.output.height} was expected.`);
    }
  }
  const [sourceAudio, masterAudio, proxyAudio] = await Promise.all([
    input.audioSource ? encodedAudioSha256(input.audioSource) : Promise.resolve(null),
    encodedAudioSha256(input.master),
    encodedAudioSha256(input.proxy),
  ]);
  if (sourceAudio !== masterAudio) {
    throw new LabMediaError(sourceAudio === null
      ? "The master carries audio the source did not have."
      : "The master's audio packets are not the source's; the audio must be copied bit for bit.");
  }
  return { argv: Object.freeze(argv), proxyArgv: Object.freeze(proxyArgv), encoder, master, proxy, audio: { source: sourceAudio, master: masterAudio, proxy: proxyAudio } };
}

/** True for a pixel format a browser's <video> mostly cannot play inline: anything past 8 bits (yuv420p10le, p010 ...). */
export function labPixelFormatIsHighBitDepth(pixelFormat: string | null): boolean {
  return pixelFormat !== null && /(?:[a-z]1[0-6](?:le|be)$|^p01[0-6])/i.test(pixelFormat);
}

export interface LabProxyWritten {
  readonly argv: readonly string[];
  readonly proxy: LabVideoProbe;
  /** True when a proxy already at the name (an interrupted earlier write of the same output) was taken instead of written. */
  readonly reused: boolean;
}

/**
 * AN 8-BIT PROXY OF A 10-BIT RESULT, FOR THE PAGE (2026-09-26). A 10-bit
 * H.264 High 10 file is what a first-window-only x2 window and a 10-bit
 * ladder rung write, and most browsers will not play it inline, so the owner
 * could not judge by eye the very result he was asked to judge. This writes
 * the master path's own proxy (`labProxyArgs`: the same frames, x264 High
 * 4:2:0 CRF 12, the audio carried) beside it; the 10-bit file stays the
 * download and the record. Never overwrites: a proxy already at the name is
 * taken only when it is a playable 8-bit clip of the same frame count and
 * size, which only an interrupted write of this same output leaves there.
 */
export async function writeLabProxy(input: {
  readonly source: string;
  readonly output: string;
  readonly signal?: AbortSignal;
}): Promise<LabProxyWritten> {
  const source = await probeLabVideo(input.source);
  const argvFor = (output: string) => labProxyArgs({ master: input.source, output, audioCodec: source.audioCodec, threads: enhanceThreads() });
  const matches = (proxy: LabVideoProbe) => proxy.pixelFormat === "yuv420p" && proxy.frames === source.frames
    && proxy.width === source.width && proxy.height === source.height;
  const existing = await fs.access(input.output).then(() => true, () => false);
  if (existing) {
    const proxy = await probeLabVideo(input.output);
    if (!matches(proxy)) throw new LabMediaError(`${path.basename(input.output)} already exists and is not this clip's proxy; a Lab output never replaces a file.`);
    return { argv: Object.freeze(argvFor(input.output)), proxy, reused: true };
  }
  try {
    await writeNewFile(input.output, async (temporary) => {
      await ffmpeg(argvFor(temporary), Math.max(60 * 60 * 1000, source.frames * 2_000), input.signal);
    });
  } catch (error) {
    /* Written by a second reader of the same result in the meantime: take it if it is the proxy. */
    const raced = await fs.access(input.output).then(() => true, () => false);
    if (!raced) throw error;
    const proxy = await probeLabVideo(input.output);
    if (!matches(proxy)) throw error;
    return { argv: Object.freeze(argvFor(input.output)), proxy, reused: true };
  }
  const proxy = await probeLabVideo(input.output);
  if (!matches(proxy)) {
    throw new LabMediaError(`The proxy came back ${proxy.pixelFormat ?? "unreadable"} ${proxy.width}x${proxy.height} with ${proxy.frames} frames; an 8-bit ${source.width}x${source.height} copy of ${source.frames} frames was expected.`);
  }
  return { argv: Object.freeze(argvFor(input.output)), proxy, reused: false };
}

/**
 * A STILL'S MASTER: lanczos (sharp's lanczos3) to the target geometry and a
 * lossless PNG. It invents no detail; an image model for stills is not
 * installed (see the Upscale tab).
 */
export async function writeLabStillMaster(input: {
  readonly source: string;
  readonly geometry: LabMasterGeometry;
  readonly output: string;
}): Promise<{ readonly width: number; readonly height: number }> {
  await writeNewFile(input.output, async (temporary) => {
    let image = sharp(input.source, { limitInputPixels: false }).rotate();
    if (input.geometry.scale) image = image.resize(input.geometry.scale.width, input.geometry.scale.height, { kernel: "lanczos3", fit: "fill" });
    let buffer = await image.png({ compressionLevel: 9 }).toBuffer();
    if (input.geometry.crop) {
      buffer = await sharp(buffer).extract({ left: input.geometry.crop.x, top: input.geometry.crop.y, width: input.geometry.crop.width, height: input.geometry.crop.height }).png({ compressionLevel: 9 }).toBuffer();
    }
    await fs.writeFile(temporary, buffer, { flag: "wx" });
  });
  const meta = await sharp(input.output).metadata();
  if (meta.width !== input.geometry.output.width || meta.height !== input.geometry.output.height) {
    throw new LabMediaError(`The still came back ${meta.width}x${meta.height}; ${input.geometry.output.width}x${input.geometry.output.height} was expected.`);
  }
  return { width: meta.width!, height: meta.height! };
}

/**
 * VIDEO -> VIDEO'S RESULT: the effect's pictures (a window's output, or the
 * join) with the SOURCE's audio copied beside them, both by stream copy. A
 * silent source's result is silent: the track derived to let the graph run is
 * never carried into it.
 */
export async function remuxLabResult(input: {
  readonly video: string;
  readonly audio: string | null;
  readonly output: string;
  readonly signal?: AbortSignal;
}): Promise<{ readonly argv: readonly string[] }> {
  const argv = (destination: string) => [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-i", input.video,
    ...(input.audio ? ["-i", input.audio] : []),
    "-map", "0:v:0",
    ...(input.audio ? ["-map", "1:a:0", "-c:a", "copy"] : ["-an"]),
    "-c:v", "copy",
    "-movflags", "+faststart",
    destination,
  ];
  await writeNewFile(input.output, async (temporary) => {
    await ffmpeg(argv(temporary), LONG_TIMEOUT_MS, input.signal);
  });
  return { argv: Object.freeze(argv(input.output)) };
}
