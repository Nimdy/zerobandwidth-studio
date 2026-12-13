import "server-only";

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { promisify } from "node:util";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";

/**
 * THE DECODED-PLANES DIGEST (Visualize v2 plan C4, 2026-09-27).
 *
 * Two Lab clips are never byte-identical: SaveVideo writes each Run's own
 * graph into the container's metadata, and each Run saves under its own
 * prefix. So "did these two takes come out the same?" cannot be a file SHA.
 * This is what it is instead: ffmpeg decodes the first video stream to
 * rawvideo in the DECODER'S OWN pixel format (no `-pix_fmt`, so the rawvideo
 * encoder, which accepts every format, takes the decoder's output as it is:
 * no conversion, no rounding), one frame per decoded frame
 * (`-fps_mode passthrough`, nothing duplicated or dropped), and the bytes are
 * hashed as they stream. Equal digests mean the same decoded planes, frame for
 * frame; that is what "the same pixels" means in the Prism's parity gate.
 *
 * The first audio stream, when there is one, is decoded the same way, to
 * packed PCM in the decoder's own sample format (AAC decodes to planar float,
 * written as packed f32le: a reorder, not a conversion). H.264 decoding is
 * bit-exact by specification; AAC decoding is floating point, so two audio
 * digests are comparable only when the same decoder build made them, which is
 * why the decoder's version line is recorded beside them. And the container
 * decides how much encoder priming is trimmed: the same AAC packets decode to
 * 512 more stereo frames from Matroska than from MP4, whose edit list trims
 * them (tests/lab-decoded-planes.test.mjs), so audio digests compare takes
 * written by the same muxer. Every Lab take is SaveVideo's MP4.
 *
 * Pure measurement: it reads the file and writes nothing.
 */

const execFileP = promisify(execFile);
const DECODE_TIMEOUT_MS = 10 * 60 * 1000;

export interface DecodedPlanesDigest {
  readonly sha256: string;
  readonly bytes: number;
  /** The decoder's output format as ffmpeg names it, read from its stream banner. */
  readonly pixelFormat: string | null;
  readonly width: number;
  readonly height: number;
  /** Bytes per decoded frame in that format, or null for a format this table does not know. */
  readonly frameBytes: number | null;
  /** bytes / frameBytes when it divides exactly, else null. */
  readonly frames: number | null;
}

export interface DecodedAudioDigest {
  readonly sha256: string;
  readonly bytes: number;
  readonly sampleFormat: string;
  readonly pcm: string;
}

export interface DecodedMediaDigest {
  readonly video: DecodedPlanesDigest;
  readonly audio: DecodedAudioDigest | null;
  /** ffmpeg's own first version line: the decoder these digests are relative to. */
  readonly decoder: string;
}

export class DecodedPlanesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecodedPlanesError";
  }
}

/** Packed PCM that holds a decoder's samples without conversion. */
const PCM_FOR_SAMPLE_FORMAT: Readonly<Record<string, { readonly codec: string; readonly format: string }>> = Object.freeze({
  flt: { codec: "pcm_f32le", format: "f32le" },
  fltp: { codec: "pcm_f32le", format: "f32le" },
  dbl: { codec: "pcm_f64le", format: "f64le" },
  dblp: { codec: "pcm_f64le", format: "f64le" },
  s16: { codec: "pcm_s16le", format: "s16le" },
  s16p: { codec: "pcm_s16le", format: "s16le" },
  s32: { codec: "pcm_s32le", format: "s32le" },
  s32p: { codec: "pcm_s32le", format: "s32le" },
  u8: { codec: "pcm_u8", format: "u8" },
  u8p: { codec: "pcm_u8", format: "u8" },
});

/** Bytes per frame of a planar/packed pixel format, for the formats LTX and the Lab write. */
export function decodedFrameBytes(pixelFormat: string | null, width: number, height: number): number | null {
  if (!pixelFormat) return null;
  const cw = Math.ceil(width / 2);
  const ch = Math.ceil(height / 2);
  switch (pixelFormat) {
    case "yuv420p":
    case "yuvj420p":
      return width * height + 2 * cw * ch;
    case "yuv420p10le":
    case "yuv420p12le":
      return 2 * (width * height + 2 * cw * ch);
    case "yuv422p":
    case "yuvj422p":
      return width * height + 2 * cw * height;
    case "yuv422p10le":
      return 2 * (width * height + 2 * cw * height);
    case "yuv444p":
    case "yuvj444p":
    case "rgb24":
    case "bgr24":
    case "gbrp":
      return 3 * width * height;
    case "yuv444p10le":
    case "gbrp10le":
      return 6 * width * height;
    case "gray":
      return width * height;
    default:
      return null;
  }
}

interface StreamFacts {
  readonly width: number;
  readonly height: number;
  readonly pixelFormat: string | null;
  readonly audioSampleFormat: string | null;
  readonly hasAudio: boolean;
}

/** Stream facts from ffmpeg's own banner (the Spark has ffmpeg, not ffprobe). */
export function parseStreamBanner(banner: string): StreamFacts {
  const lines = banner.split("\n");
  const videoLine = lines.find((line) => /Stream #.*Video:/.test(line));
  if (!videoLine) throw new DecodedPlanesError("The file has no video stream.");
  const size = /,\s*(\d{2,5})x(\d{2,5})\b/.exec(videoLine);
  if (!size) throw new DecodedPlanesError("The video stream's size could not be read.");
  const pixelFormat = /,\s*((?:yuv|yuvj|rgb|bgr|gbr|gray|nv|p0)[a-z0-9]*)/i.exec(videoLine)?.[1] ?? null;
  const audioLine = lines.find((line) => /Stream #.*Audio:/.test(line)) ?? null;
  const audioSampleFormat = audioLine ? (/,\s*\d+ Hz,\s*[^,]+,\s*([a-z0-9]+)/i.exec(audioLine)?.[1] ?? null) : null;
  return { width: Number(size[1]), height: Number(size[2]), pixelFormat, audioSampleFormat, hasAudio: audioLine !== null };
}

async function banner(bin: string, file: string): Promise<string> {
  try {
    const result = await execFileP(bin, ["-hide_banner", "-nostdin", "-i", file], { timeout: 60_000 });
    return result.stderr;
  } catch (error) {
    /* ffmpeg with no output file exits 1 after printing the banner; that is the normal case. */
    const stderr = (error as { stderr?: string }).stderr;
    if (typeof stderr === "string" && stderr.length > 0) return stderr;
    /* ffmpeg's own failure names its command line and the file's host path; it goes to the server log (P0 #18). */
    console.error("ffmpeg could not read a file for its decoded planes", error);
    throw new DecodedPlanesError("ffmpeg could not read the file.");
  }
}

/** Stream one ffmpeg decode's stdout through SHA-256. */
function hashDecode(bin: string, args: readonly string[]): Promise<{ sha256: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    const hash = createHash("sha256");
    let bytes = 0;
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new DecodedPlanesError(`the decode took longer than ${DECODE_TIMEOUT_MS / 1000} s`));
    }, DECODE_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      bytes += chunk.length;
    });
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 4000) stderr += chunk.toString("utf8"); });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new DecodedPlanesError(`ffmpeg could not decode the file${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-2).join(" ")}` : ` (exit ${code})`}`));
        return;
      }
      if (bytes === 0) {
        reject(new DecodedPlanesError("the decode produced no bytes"));
        return;
      }
      resolve({ sha256: hash.digest("hex"), bytes });
    });
  });
}

export interface DecodedMediaDependencies {
  ffmpeg: () => Promise<string>;
}

const DEFAULTS: DecodedMediaDependencies = { ffmpeg: resolveFfmpeg };

/** The decoded-planes digest of a clip's first video stream, and of its first audio stream when it has one. */
export async function decodedMediaDigest(file: string, overrides: Partial<DecodedMediaDependencies> = {}): Promise<DecodedMediaDigest> {
  const d = { ...DEFAULTS, ...overrides };
  await fs.access(file).catch(() => { throw new DecodedPlanesError("The clip is not on disk."); });
  const bin = await d.ffmpeg();
  const facts = parseStreamBanner(await banner(bin, file));
  const version = await execFileP(bin, ["-hide_banner", "-version"], { timeout: 30_000 })
    .then((result) => result.stdout.split("\n")[0]?.trim() || "unknown")
    .catch(() => "unknown");
  const video = await hashDecode(bin, [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-i", file,
    "-map", "0:v:0", "-an", "-sn", "-dn",
    "-fps_mode", "passthrough", "-c:v", "rawvideo", "-f", "rawvideo", "-",
  ]);
  const frameBytes = decodedFrameBytes(facts.pixelFormat, facts.width, facts.height);
  const frames = frameBytes && video.bytes % frameBytes === 0 ? video.bytes / frameBytes : null;
  let audio: DecodedAudioDigest | null = null;
  if (facts.hasAudio) {
    const pcm = facts.audioSampleFormat ? PCM_FOR_SAMPLE_FORMAT[facts.audioSampleFormat] : undefined;
    if (!pcm) {
      throw new DecodedPlanesError(`The audio stream's sample format (${facts.audioSampleFormat ?? "unreadable"}) has no lossless packed PCM here.`);
    }
    const decoded = await hashDecode(bin, [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-i", file,
      "-map", "0:a:0", "-vn", "-sn", "-dn",
      "-c:a", pcm.codec, "-f", pcm.format, "-",
    ]);
    audio = Object.freeze({ ...decoded, sampleFormat: facts.audioSampleFormat!, pcm: pcm.codec });
  }
  return Object.freeze({
    video: Object.freeze({ ...video, pixelFormat: facts.pixelFormat, width: facts.width, height: facts.height, frameBytes, frames }),
    audio,
    decoder: version,
  });
}
