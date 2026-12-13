import type { LabUpscaleTarget } from "@/lib/lab/lab-windows";

/**
 * THE MASTER: a better encode of a finished clip, and nothing else.
 *
 * Owner, 2026-09-26: "the upscaler should be its own little tool: here is a
 * complete video or a shot, upscale it, no thinking ... I DO NOT CARE ABOUT
 * SPEED, I CARE ABOUT QUALITY". This is the part of that tool that needs no
 * model and no GPU, built first because it is the part that is certain.
 *
 *   - 10-bit: x265 Main 10, or x264 High 10 where this ffmpeg has no 10-bit
 *     x265; preset slow, CRF 12. Tagged BT.709.
 *   - NO motion interpolation and NO sharpening. The export's finishing pass
 *     (minterpolate 24->32, then unsharp) has never been measured against a
 *     plain master and is a plausible source of warping; it is not here.
 *   - Grain 0: grain is a look, and a master adds no look.
 *   - The resize, when the target asks for one, is lanczos with accurate
 *     rounding and full chroma: a resample that invents no detail.
 *   - AUDIO IS COPIED (`-c:a copy`): the source's audio packets, bit for bit
 *     (tests/lab-upscale.test.mjs hashes them on both sides).
 *   - Every frame passes through (`-fps_mode passthrough`): none duplicated,
 *     none dropped.
 *
 * A 10-bit H.264 or HEVC file does not play reliably in a browser, so an 8-bit
 * PROXY is written beside the master for the page to play (x264 High, CRF
 * 12, preset slow, the same audio). The proxy is what a shot may adopt,
 * because a shot's clip is played in the browser; the master is the file.
 *
 * Pure: argument arrays and geometry only, so a test can hold them exactly.
 * lib/lab/lab-media-server.ts runs them.
 */

export const LAB_MASTER_CRF = 12;
export const LAB_MASTER_PRESET = "slow";
export const LAB_PROXY_CRF = 12;

/** The 10-bit encoders the master may use, best first. */
export type LabMasterEncoder = "libx265-main10" | "libx264-high10";

export interface LabEncoderCapabilities {
  readonly libx265TenBit: boolean;
  readonly libx264TenBit: boolean;
}

/** The encoder this ffmpeg can master with, or null (refused by name, never an 8-bit substitute). */
export function labMasterEncoder(capabilities: LabEncoderCapabilities): LabMasterEncoder | null {
  if (capabilities.libx265TenBit) return "libx265-main10";
  if (capabilities.libx264TenBit) return "libx264-high10";
  return null;
}

export interface LabFrameSize {
  readonly width: number;
  readonly height: number;
}

export interface LabMasterGeometry {
  /** The resample, when the size changes; null keeps the pixels as they are. */
  readonly scale: LabFrameSize | null;
  /** A centred crop after the resample, when one is taken; recorded, never silent. */
  readonly crop: (LabFrameSize & { readonly x: number; readonly y: number }) | null;
  readonly output: LabFrameSize;
  /** One sentence for the card. */
  readonly note: string;
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** The UHD frame in the clip's own orientation. */
function uhdBox(size: LabFrameSize): LabFrameSize {
  if (size.width === size.height) return { width: 2160, height: 2160 };
  return size.width > size.height ? { width: 3840, height: 2160 } : { width: 2160, height: 3840 };
}

/** A crop this small (per side) is taken to land exactly on UHD; anything larger letterboxes nothing and crops nothing. */
export const LAB_MASTER_UHD_CROP_TOLERANCE = 0.015;

function centredCrop(from: LabFrameSize, to: LabFrameSize) {
  return { width: to.width, height: to.height, x: Math.floor((from.width - to.width) / 4) * 2, y: Math.floor((from.height - to.height) / 4) * 2 };
}

/**
 * THE MASTER-ONLY GEOMETRY. 2x doubles both sides. 4K fills the UHD frame of
 * the clip's orientation: a clip within 1.5% of that frame's shape is scaled
 * to cover it and centre-cropped onto it exactly (1920x1088 becomes 3840x2176,
 * cropped to 3840x2160: 8 rows off the top and bottom, recorded); any other
 * shape is scaled to fit inside it and nothing is cropped.
 */
export function labMasterGeometry(source: LabFrameSize, target: LabUpscaleTarget): LabMasterGeometry {
  if (target === "2x") {
    const output = { width: even(source.width * 2), height: even(source.height * 2) };
    return { scale: output, crop: null, output, note: `Lanczos 2x: ${source.width}x${source.height} to ${output.width}x${output.height}.` };
  }
  const box = uhdBox(source);
  const cover = Math.max(box.width / source.width, box.height / source.height);
  const covered = { width: even(source.width * cover), height: even(source.height * cover) };
  const spillW = (covered.width - box.width) / covered.width;
  const spillH = (covered.height - box.height) / covered.height;
  if (spillW <= LAB_MASTER_UHD_CROP_TOLERANCE && spillH <= LAB_MASTER_UHD_CROP_TOLERANCE) {
    const exact = covered.width === box.width && covered.height === box.height;
    return {
      scale: covered,
      crop: exact ? null : centredCrop(covered, box),
      output: box,
      note: exact
        ? `Lanczos to ${box.width}x${box.height}.`
        : `Lanczos to ${covered.width}x${covered.height}, centre-cropped to ${box.width}x${box.height} (${covered.width - box.width} columns and ${covered.height - box.height} rows).`,
    };
  }
  const fit = Math.min(box.width / source.width, box.height / source.height);
  const output = { width: even(source.width * fit), height: even(source.height * fit) };
  return { scale: output, crop: null, output, note: `Lanczos to ${output.width}x${output.height}: the clip's shape is not UHD's, so it fits inside ${box.width}x${box.height} and nothing is cropped.` };
}

/**
 * THE GEOMETRY AFTER A MODEL. The x2 upscaler already produced the size; the
 * master only crops a 4K output's shorter side from 2176 to 2160 (8 rows or
 * columns off each edge), which is recorded. 2x keeps every pixel.
 */
export function labModelOutputGeometry(output: LabFrameSize, target: LabUpscaleTarget): LabMasterGeometry {
  const short = Math.min(output.width, output.height);
  if (target !== "4k" || short <= 2160) {
    return { scale: null, crop: null, output, note: `The model's own ${output.width}x${output.height}, uncropped.` };
  }
  const to = output.width >= output.height ? { width: output.width, height: 2160 } : { width: 2160, height: output.height };
  return {
    scale: null,
    crop: centredCrop(output, to),
    output: to,
    note: `The model's ${output.width}x${output.height}, centre-cropped to ${to.width}x${to.height} (${short - 2160} ${output.width >= output.height ? "rows" : "columns"}).`,
  };
}

/** The -vf chain for a geometry, ending in the pixel format the encoder writes. */
export function labGeometryFilter(geometry: LabMasterGeometry, pixelFormat: "yuv420p10le" | "yuv420p"): string {
  const steps: string[] = [];
  if (geometry.scale) steps.push(`scale=${geometry.scale.width}:${geometry.scale.height}:flags=lanczos+accurate_rnd+full_chroma_int`);
  if (geometry.crop) steps.push(`crop=${geometry.crop.width}:${geometry.crop.height}:${geometry.crop.x}:${geometry.crop.y}`);
  steps.push(`format=${pixelFormat}`);
  return steps.join(",");
}

/** Audio codecs an MP4 carries by stream copy; anything else is mastered into a MOV, which carries PCM too. */
const MP4_AUDIO = new Set(["aac", "mp3", "alac", "ac3", "eac3", "opus", "flac"]);

export function labMasterContainer(audioCodec: string | null): "mp4" | "mov" {
  return audioCodec === null || MP4_AUDIO.has(audioCodec) ? "mp4" : "mov";
}

const BT709 = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"] as const;

/*
 * THREADS ARE PER ENCODER. x264 takes `-threads`. x265 must NOT: ffmpeg hands
 * `-threads` to x265 as FRAME threads, which x265 caps below 16, and the
 * Spark's budget (20 cores less 4) is exactly 16 — the encoder refuses to
 * open (measured on this repo's ffmpeg 7.0.2, 2026-09-26). x265 takes its
 * thread POOL size instead and chooses its own frame threads.
 */
function encoderArgs(encoder: LabMasterEncoder, threads: number): string[] {
  return encoder === "libx265-main10"
    ? ["-c:v", "libx265", "-preset", LAB_MASTER_PRESET, "-crf", String(LAB_MASTER_CRF), "-pix_fmt", "yuv420p10le", "-profile:v", "main10", "-tag:v", "hvc1", "-x265-params", `log-level=error:pools=${threads}`]
    : ["-c:v", "libx264", "-threads", String(threads), "-preset", LAB_MASTER_PRESET, "-crf", String(LAB_MASTER_CRF), "-pix_fmt", "yuv420p10le", "-profile:v", "high10"];
}

export interface LabMasterArgsInput {
  /** The pictures: the source itself, or a model's output. */
  readonly video: string;
  /** Where the audio comes from, copied: the source; null when the source has none. */
  readonly audio: string | null;
  readonly output: string;
  readonly geometry: LabMasterGeometry;
  readonly encoder: LabMasterEncoder;
  readonly threads: number;
}

/**
 * The master's whole ffmpeg argv. The audio input is always a separate `-i`
 * even when it is the same file as the video, so the argv reads the same for
 * "master only" and for "master after a model", and the copy is by stream.
 */
export function labMasterArgs(input: LabMasterArgsInput): string[] {
  return [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-i", input.video,
    ...(input.audio ? ["-i", input.audio] : []),
    "-map", "0:v:0",
    ...(input.audio ? ["-map", "1:a:0", "-c:a", "copy"] : ["-an"]),
    "-vf", labGeometryFilter(input.geometry, "yuv420p10le"),
    "-fps_mode", "passthrough",
    ...encoderArgs(input.encoder, input.threads),
    ...BT709,
    "-movflags", "+faststart",
    input.output,
  ];
}

export interface LabProxyArgsInput {
  readonly master: string;
  readonly output: string;
  /** The source's audio codec: copied into the proxy when an MP4 carries it, otherwise AAC. */
  readonly audioCodec: string | null;
  readonly threads: number;
}

/** The 8-bit proxy of a master: the same frames, x264 High 4:2:0, CRF 12, for the browser. */
export function labProxyArgs(input: LabProxyArgsInput): string[] {
  return [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-i", input.master,
    "-map", "0:v:0",
    ...(input.audioCodec === null ? ["-an"] : ["-map", "0:a:0", ...(MP4_AUDIO.has(input.audioCodec) ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "320k"])]),
    "-vf", "format=yuv420p",
    "-fps_mode", "passthrough",
    "-threads", String(input.threads),
    "-c:v", "libx264", "-preset", LAB_MASTER_PRESET, "-crf", String(LAB_PROXY_CRF), "-pix_fmt", "yuv420p", "-profile:v", "high",
    ...BT709,
    "-movflags", "+faststart",
    input.output,
  ];
}
