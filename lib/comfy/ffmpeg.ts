import "server-only";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import { INPUT_DIR, OUTPUT_DIR } from "./comfy-io";
import { cockpitPythonBin } from "@/lib/server/cockpit-python";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { currentEncodeProfile } from "@/lib/system/hardware/encode-profile";
import { enhanceEncodeArgs, stitchTimeoutMs, stitchVideoEncodeArgs, type EnhancePurpose } from "./encode-args";
import { parseTimelineEdit, timelineEditDurationFrames, timelineEditHandleError, timelineEditHandleFrames, type TimelineEdit } from "@/lib/projects/timeline-edit";
import type { AspectId, ComfyRef } from "@/lib/projects/types";

const execFileP = promisify(execFile);

/**
 * Enhance is a CPU-only motion-compensated interpolation (minterpolate mci) — the
 * heaviest ffmpeg pass in the stack. UNCAPPED it pegs every WSL core for minutes
 * and starves the VM's own scheduler + dev server into an unresponsive freeze
 * (2026-07-07: WSL locked mid-enhance — long-form made it worse by doubling clip
 * length). Cap ffmpeg to ~1/3 of the cores so the box stays RESPONSIVE during the
 * pass — slower enhance, no crash. "Slow is fine" is the explicit tradeoff.
 *
 * THAT FREEZE WAS MEASURED ON WSL, AND THE CAP TRAVELLED TO HARDWARE IT WAS NEVER
 * MEASURED ON. The Spark is native Linux on a 20-core Grace CPU with no VM
 * scheduler to starve, and the rule resolved to SIX of its twenty cores — 30% of
 * the machine on the slowest pass in the stack, for a reason that does not exist
 * there. Measured 2026-09-17: assembling 22 clips took ~20 minutes at six
 * threads, which is the tail of every unattended run.
 *
 * So the protective cap stays exactly where the crash was seen and is widened
 * only on the profile that was actually measured. Four cores are left for the
 * Next server and for ComfyUI's own data loading, because an export can be asked
 * for while the card is busy; this is not "use everything", it is "stop leaving
 * two thirds of a known-idle CPU unused".
 */
export function enhanceThreads(): number {
  const cores = os.cpus().length || 8;
  /* Read here rather than at module load: the profile is resolved from live
   * hardware and a module-level constant would freeze whatever was true first. */
  if (currentRuntimePolicy().id === "dgx-spark") return Math.max(2, cores - 4);
  return Math.max(2, Math.min(8, Math.floor(cores / 3)));
}

/** Delivery canvas per aspect (final render is upscaled/letterboxed to this). */
export const ASPECT_CANVAS: Record<AspectId, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

let cachedFfmpeg: string | null = null;

/** Locate ffmpeg: the portable imageio-ffmpeg in the cockpit's interpreter first, else `ffmpeg` on PATH. */
export async function resolveFfmpeg(): Promise<string> {
  if (cachedFfmpeg) return cachedFfmpeg;
  const py = cockpitPythonBin();
  try {
    const { stdout } = await execFileP(
      py,
      ["-c", "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],
      { timeout: 10_000 },
    );
    const p = stdout.trim();
    if (p) {
      cachedFfmpeg = p;
      return p;
    }
  } catch {
    /* fall through to PATH */
  }
  cachedFfmpeg = "ffmpeg";
  return cachedFfmpeg;
}

/**
 * What a route says when `ffmpegAvailable()` is false. It names the interpreter
 * `resolveFfmpeg()` actually asked (COCKPIT_PYTHON, else the default), never a
 * fixed development path, and the other way out: ffmpeg on the server's PATH.
 */
export function ffmpegUnavailableMessage(interpreter = cockpitPythonBin()): string {
  return (
    "FFmpeg isn't available. Install ffmpeg on this server's PATH, or add imageio-ffmpeg to the " +
    `studio's Python interpreter: ${interpreter} -m pip install imageio-ffmpeg`
  );
}

export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await execFileP(await resolveFfmpeg(), ["-version"], { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

function safeSeg(s: string): string {
  return s.split(/[\\/]+/).filter((seg) => seg && seg !== ".." && seg !== ".").join("/");
}

/** Resolve a ComfyRef to an absolute path inside its io dir (traversal-safe). */
export function refToPath(ref: ComfyRef): string {
  const base = ref.type === "input" ? INPUT_DIR : OUTPUT_DIR;
  const sub = safeSeg(ref.subfolder || "");
  const file = ref.filename.split(/[\\/]+/).pop() || ref.filename;
  return path.join(base, sub, file);
}

/**
 * Extract a clip's LAST frame into ComfyUI's input dir so the next chained
 * segment can start exactly where this one ended (continuous takes instead of
 * pose-reset seams). Returns the bare input filename LoadImage resolves.
 */
export async function extractLastFrameToInput(
  clip: ComfyRef,
  inputFilename: string,
): Promise<string> {
  const bin = await resolveFfmpeg();
  const src = refToPath(clip);
  const file = inputFilename.split(/[\\/]+/).pop() || inputFilename;
  const dest = path.join(INPUT_DIR, file);
  await fs.mkdir(INPUT_DIR, { recursive: true });
  // -sseof -0.3 seeks near the end, -update 1 keeps overwriting so the final
  // write IS the last decoded frame (robust across fps/duration metadata).
  await execFileP(
    bin,
    ["-y", "-sseof", "-0.3", "-i", src, "-vsync", "0", "-q:v", "2", "-update", "1", dest],
    { timeout: 60_000 },
  );
  await fs.access(dest);
  return file;
}

/**
 * A PROBE THAT WAS CUT OFF MEASURED NOTHING (2026-11-19). The decoded-duration probe read the last `time=` ffmpeg
 * printed whether or not ffmpeg got to the end, so a decode stopped at its 120 s timeout returned however far it had
 * got, as if that were the clip's length. Nothing could tell it from a real measurement, and a remembered duration
 * would have kept it. A run that ffmpeg did not finish by itself is now this error, never a number.
 */
export class MediaProbeIncompleteError extends Error {
  readonly code = "media-probe-incomplete";
  constructor(message: string) {
    super(message);
    this.name = "MediaProbeIncompleteError";
  }
}

interface FfmpegStderr {
  readonly stderr: string;
  /** ffmpeg's own exit code. A bare `-i` banner always exits 1, and so does a `-map 0:v:0` of a file with no video. */
  readonly exitCode: number;
}

/**
 * Run ffmpeg for what it prints on stderr. An exit code, zero or not, is ffmpeg's answer (an unopenable file exits
 * 243 or 254, a `-map 0:v:0` of a file with no video exits 1). Being stopped is not: the timeout (Node sends SIGTERM,
 * which ffmpeg traps and exits 255 itself, so `killed` is the reliable mark), any other signal (an OOM kill), a signal
 * from anyone else (ffmpeg 7.0.2 on the Spark exits 255 printing "Exiting normally, received signal 15." after a
 * `time=` of however far it got, measured 2026-11-19), an overflowing output buffer or a failed spawn each leave
 * stderr cut off at an arbitrary point. Those throw MediaProbeIncompleteError.
 */
async function ffmpegStderr(bin: string, args: readonly string[], file: string, timeout: number): Promise<FfmpegStderr> {
  try {
    const result = await execFileP(bin, [...args], { timeout });
    return { stderr: result.stderr, exitCode: 0 };
  } catch (error) {
    const failure = error as FfmpegFailure;
    const stopped = ffmpegStopped(failure, timeout);
    if (stopped !== null) throw new MediaProbeIncompleteError(`ffmpeg did not finish reading ${file}: ${stopped}. Nothing was measured.`);
    return { stderr: failure.stderr ?? "", exitCode: failure.code as number };
  }
}
interface FfmpegFailure { readonly code?: unknown; readonly killed?: boolean; readonly signal?: string | null; readonly stderr?: string }
/**
 * Why ffmpeg did not finish by itself, or null when it exited with its own answer. Three marks: Node stopped it
 * (`killed`); it has no exit code at all (a signal ended it, its output overflowed, or it never started); or it exited
 * 255 saying it received a signal.
 */
function ffmpegStopped(failure: FfmpegFailure, timeout: number): string | null {
  if (failure.killed) return `stopped at its ${timeout >= 1000 ? `${Math.round(timeout / 1000)} s` : `${timeout} ms`} limit`;
  if (typeof failure.code !== "number") {
    return failure.signal ? `killed by ${failure.signal}`
      : failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "stopped when its output passed the buffer limit"
      : `could not run (${String(failure.code ?? "no exit code")})`;
  }
  return failure.code === 255 && /received signal|system signals/i.test(failure.stderr ?? "") ? "stopped by a signal" : null;
}

interface DecodedVideoSeconds {
  readonly seconds: number;
  /** The decode ran to the end of the stream and exited 0. */
  readonly clean: boolean;
}

/**
 * Decoded duration of a clip's VIDEO stream — 0 when it has none. The
 * container Duration banner is max(video, audio), so a lipsync mp4 with a
 * full audio slice can hide arbitrarily truncated video from it; decoding
 * the video stream to null is the only honest measure (fast: h264 at these
 * sizes decodes at hundreds of fps). Throws MediaProbeIncompleteError when
 * the decode did not finish (see ffmpegStderr).
 */
async function probeVideoSec(bin: string, file: string, timeout = 120_000): Promise<DecodedVideoSeconds> {
  const run = await ffmpegStderr(bin, ["-hide_banner", "-i", file, "-map", "0:v:0", "-f", "null", "-"], file, timeout);
  let last: RegExpExecArray | null = null;
  const re = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/g;
  for (let m = re.exec(run.stderr); m; m = re.exec(run.stderr)) last = m;
  return { seconds: last ? +last[1] * 3600 + +last[2] * 60 + parseFloat(last[3]) : 0, clean: run.exitCode === 0 };
}

/**
 * Decoded VIDEO duration (seconds) of a rendered clip — 0 when it has none.
 * Rejects with MediaProbeIncompleteError when the decode did not finish.
 */
export async function probeClipSeconds(ref: ComfyRef): Promise<number> {
  const bin = await resolveFfmpeg();
  return (await probeVideoSec(bin, refToPath(ref))).seconds;
}

/** Decoded duration of an AUDIO file (maps the audio stream — probeVideoSec maps 0:v and returns 0 for wav/mp3). */
export async function probeAudioSeconds(absPath: string): Promise<number> {
  const bin = await resolveFfmpeg();
  /* A decode that was stopped answered with however far it got (2026-11-20, the same defect #171 fixed for video):
     a song or a voice sample would have been recorded at that length. It now throws MediaProbeIncompleteError. */
  const run = await ffmpegStderr(bin, ["-hide_banner", "-i", absPath, "-map", "0:a:0", "-f", "null", "-"], absPath, 120_000);
  let last: RegExpExecArray | null = null;
  const re = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/g;
  for (let m = re.exec(run.stderr); m; m = re.exec(run.stderr)) last = m;
  return last ? +last[1] * 3600 + +last[2] * 60 + parseFloat(last[3]) : 0;
}

/**
 * Duration + dimensions in one probe — for validating two clips align (e.g. a
 * tracked mask vs its source). STRICT: an unreadable/undecodable file is an
 * explicit error — probeVideoDims falls back to default dims on a parse miss,
 * and a validator must never mistake that fallback for a measurement (a clip
 * deleted mid-request once surfaced as a phantom "960x544 vs 960x512" mismatch).
 */
export async function probeClipInfo(ref: ComfyRef): Promise<ClipInfo> {
  return (await measureClipInfo(ref)).info;
}

export interface ClipInfo {
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
}

/**
 * probeClipInfo, saying whether the reading is COMPLETE: the decode exited 0 at the end of the stream and the banner
 * probe ran to its own end. Only a complete reading is a fact about the bytes that may be remembered under their hash
 * (lib/qa/decoded-clip-info.ts). A decode that did not finish rejects, as it does from probeClipInfo. The decode is
 * stopped after `decodeTimeoutMs` (120 s, as every caller has always had).
 */
export async function measureClipInfo(ref: ComfyRef, options: { readonly decodeTimeoutMs?: number } = {}): Promise<{ readonly info: ClipInfo; readonly complete: boolean }> {
  const bin = await resolveFfmpeg();
  const p = refToPath(ref);
  await fs.access(p).catch(() => {
    throw new Error(`clip is missing or unreadable: ${p}`);
  });
  const [decoded, dims] = await Promise.all([probeVideoSec(bin, p, options.decodeTimeoutMs), probeVideoDims(bin, p)]);
  if (!(decoded.seconds > 0)) throw new Error(`clip has no decodable video: ${p}`);
  return { info: { seconds: decoded.seconds, width: dims.w, height: dims.h }, complete: decoded.clean && dims.complete };
}

export interface ClipMediaInfo {
  seconds: number;
  width: number;
  height: number;
  fps: number;
  /** SHA-256 of decoded signed 16-bit PCM, null when the clip has no audio. */
  audioSha256: string | null;
}

async function mediaBanner(bin: string, file: string): Promise<string> {
  try {
    const result = await execFileP(bin, ["-hide_banner", "-i", file], { timeout: 30_000 });
    return result.stderr;
  } catch (error) {
    return (error as { stderr?: string })?.stderr ?? "";
  }
}

async function decodedAudioSha256(
  bin: string,
  file: string,
  hasAudio: boolean,
): Promise<string | null> {
  if (!hasAudio) return null;
  const result = await execFileP(
    bin,
    [
      "-v", "error", "-i", file,
      "-map", "0:a:0", "-vn", "-c:a", "pcm_s16le",
      "-f", "hash", "-hash", "sha256", "-",
    ],
    { timeout: 120_000 },
  );
  const match = /SHA256=([a-f0-9]{64})/i.exec(result.stdout);
  if (!match) throw new Error(`could not hash decoded audio: ${file}`);
  return match[1].toLowerCase();
}

/** Strict media facts used to validate a deterministic derivative. */
export async function probeClipMediaInfo(ref: ComfyRef): Promise<ClipMediaInfo> {
  const bin = await resolveFfmpeg();
  const file = refToPath(ref);
  await fs.access(file).catch(() => {
    throw new Error(`clip is missing or unreadable: ${file}`);
  });
  const banner = await mediaBanner(bin, file);
  const videoLine = banner.split("\n").find((line) => /Stream #.*Video:/.test(line));
  if (!videoLine) throw new Error(`clip has no declared video stream: ${file}`);
  const dimensions = /\b(\d{2,5})x(\d{2,5})\b/.exec(videoLine);
  const fpsMatch = /\b(\d+(?:\.\d+)?)\s+fps\b/.exec(videoLine);
  if (!dimensions || !fpsMatch) {
    throw new Error(`clip video metadata is not measurable: ${file}`);
  }
  const { seconds } = await probeVideoSec(bin, file);
  if (!(seconds > 0)) throw new Error(`clip has no decodable video: ${file}`);
  const hasAudio = banner.split("\n").some((line) => /Stream #.*Audio:/.test(line));
  return {
    seconds,
    width: Number(dimensions[1]),
    height: Number(dimensions[2]),
    fps: Number(fpsMatch[1]),
    audioSha256: await decodedAudioSha256(bin, file, hasAudio),
  };
}

/**
 * Parse the video stream's WxH from ffmpeg's -i stderr. Lenient, as it always was: a probe cut off or unparsed still
 * answers (960x544 on a miss). `complete` says whether the banner probe ran to its own end, so that only a whole
 * banner's answer is ever remembered.
 */
async function probeVideoDims(bin: string, file: string): Promise<{ w: number; h: number; complete: boolean }> {
  const timeout = 30_000;
  let stderr = "", complete = true;
  try {
    const r = await execFileP(bin, ["-hide_banner", "-i", file], { timeout });
    stderr = r.stderr;
  } catch (e) {
    const failure = (e ?? {}) as FfmpegFailure;
    stderr = failure.stderr ?? "";
    complete = ffmpegStopped(failure, timeout) === null;
  }
  const m = /,\s*(\d{2,5})x(\d{2,5})\b/.exec(stderr) ?? /\b(\d{2,5})x(\d{2,5})\b/.exec(stderr);
  return m ? { w: +m[1], h: +m[2], complete } : { w: 960, h: 544, complete };
}

/**
 * Build a MASK VIDEO from a single drawn mask PNG: loop it to the source clip's
 * duration + dimensions so it aligns frame-for-frame (the inpaint IC-LoRA reads a
 * per-frame mask video). White = region to regenerate. Writes into ComfyUI input.
 */
/**
 * Bound an uploaded DRIVING video before it hits DWPose: downscale (longer edge ≤
 * maxLongEdge), trim (≤ maxSeconds), cap fps, drop audio — and thread-cap ffmpeg.
 * A raw upload can be 2.5K × 47s (~1400 frames); DWPose on CPU chewing that
 * saturates CPU+RAM and freezes WSL (2026-07-07). This keeps the pose pass sane
 * regardless of what the user drops in. Writes into ComfyUI's input dir.
 */
export async function boundDrivingVideo(
  srcPath: string,
  outName: string,
  opts: {
    maxLongEdge?: number;
    maxSeconds?: number;
    maxFps?: number;
    /** Where to write: "input" (default, for an immediate render) or "output"
     *  (persistent — the Motion Library keeps its bounded clips there). */
    type?: "input" | "output";
    subfolder?: string;
  } = {},
): Promise<ComfyRef> {
  const bin = await resolveFfmpeg();
  const maxEdge = opts.maxLongEdge ?? 832;
  const maxSec = opts.maxSeconds ?? 8;
  const fps = opts.maxFps ?? 24;
  const type = opts.type ?? "input";
  const sub = opts.subfolder ? safeSeg(opts.subfolder) : "";
  const file = outName.split(/[\\/]+/).pop() || outName;
  const destDir = path.join(type === "output" ? OUTPUT_DIR : INPUT_DIR, sub);
  const dest = path.join(destDir, file);
  await fs.mkdir(destDir, { recursive: true });
  try {
    await execFileP(
      bin,
      [
        "-y", "-loglevel", "error",
        "-t", String(maxSec), // trim FIRST (fast) so we never decode the whole clip
        "-i", srcPath,
        // fit within maxEdge×maxEdge keeping aspect, then round to even dims
        "-vf", `scale=${maxEdge}:${maxEdge}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=${fps}`,
        "-an",
        "-threads", String(enhanceThreads()),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
        dest,
      ],
      { timeout: 5 * 60_000 },
    );
    await fs.access(dest);
  } catch (err) {
    // A crashed/timed-out encode can leave a partial file — never return a ref to it.
    await fs.rm(dest, { force: true }).catch(() => undefined);
    throw err;
  }
  return { filename: file, subfolder: sub, type };
}

/** First-frame PNG thumbnail (≤360px wide) into the output dir — for library cards. */
export async function videoFirstFrame(
  srcPath: string,
  subfolder: string,
  outName: string,
): Promise<ComfyRef> {
  const bin = await resolveFfmpeg();
  const sub = safeSeg(subfolder);
  const destDir = path.join(OUTPUT_DIR, sub);
  await fs.mkdir(destDir, { recursive: true });
  const dest = path.join(destDir, outName);
  try {
    await execFileP(
      bin,
      ["-y", "-loglevel", "error", "-i", srcPath, "-frames:v", "1", "-vf", "scale=360:-2", dest],
      { timeout: 60_000 },
    );
  } catch (err) {
    await fs.rm(dest, { force: true }).catch(() => undefined);
    throw err;
  }
  return { filename: outName, subfolder: sub, type: "output" };
}

/**
 * FULL-RESOLUTION first frame of a clip into the output dir, as an OUTPUT-typed ref.
 * Unlike videoFirstFrame (which downscales to a ≤360px card thumbnail), this keeps
 * native resolution because the result becomes a real keyframe still — animated by
 * the LTX i2v clip stage, promoted to input via promoteToInput (which reads the
 * OUTPUT dir), used as a poster, and scored by QA. Seeks a hair past 0 (LTX frame 0
 * is occasionally the weakest frame). Used by the "ingredients" keyframe engine to
 * bridge its mp4 output into the PNG keyframe every other engine emits.
 */
export async function extractFirstFrameToOutput(
  clip: ComfyRef,
  subfolder: string,
  outName: string,
): Promise<ComfyRef> {
  const bin = await resolveFfmpeg();
  const sub = safeSeg(subfolder);
  const destDir = path.join(OUTPUT_DIR, sub);
  await fs.mkdir(destDir, { recursive: true });
  const dest = path.join(destDir, outName);
  try {
    await execFileP(
      bin,
      ["-y", "-loglevel", "error", "-ss", "0.05", "-i", refToPath(clip), "-frames:v", "1", "-q:v", "2", dest],
      { timeout: 60_000 },
    );
  } catch (err) {
    await fs.rm(dest, { force: true }).catch(() => undefined);
    throw err;
  }
  return { filename: outName, subfolder: sub, type: "output" };
}

/**
 * Finishing pass for one clip: MOTION-INTERPOLATE to `targetFps` (true
 * in-between frames via mci — the difference between "AI clip" and "footage")
 * plus a light unsharp. Runs at the clip's NATIVE lean resolution on purpose:
 * interpolation cost scales with pixels, so enhancing before the 1080p stitch
 * canvas is ~20-40x cheaper than after. Audio passes through untouched.
 *
 * `purpose` decides the encode, not the interpolation: Motion Polish's preview
 * keeps CRF 17 everywhere (it is played in the browser and its recipe revision
 * names crf17), while the export's own pass is lossless on a DGX Spark opted
 * in with COCKPIT_ENCODE_PROFILE=spark-master, because only the stitch reads
 * it (lib/comfy/encode-args.ts).
 */
export async function enhanceClipVideo(
  src: ComfyRef,
  destSubfolder: string,
  destFilename: string,
  targetFps: number,
  opts: { signal?: AbortSignal; purpose?: EnhancePurpose } = {},
): Promise<ComfyRef> {
  const bin = await resolveFfmpeg();
  const sub = safeSeg(destSubfolder);
  const file = destFilename.split(/[\\/]+/).pop() || destFilename;
  const destDir = path.join(OUTPUT_DIR, sub);
  const dest = path.join(destDir, file);
  await fs.mkdir(destDir, { recursive: true });
  const fps = Math.min(60, Math.max(8, Math.round(targetFps)));
  try {
    await execFileP(
      bin,
      [
        "-y",
        // Cap the filter + encoder threads so this CPU grind can't monopolize
        // the box and freeze WSL (see ENHANCE_THREADS). Global -filter_threads
        // bounds minterpolate; -threads bounds the x264 encode.
        "-filter_threads", String(enhanceThreads()),
        "-i", refToPath(src),
        "-vf",
        `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,unsharp=5:5:0.4`,
        ...enhanceEncodeArgs(currentEncodeProfile(), opts.purpose ?? "motion-polish", enhanceThreads()),
        dest,
      ],
      { timeout: 600_000, signal: opts.signal },
    );
  } catch (e) {
    // Aborted or crashed mid-encode — don't leave a truncated MP4 behind.
    await fs.unlink(dest).catch(() => {});
    throw e;
  }
  await fs.access(dest);
  return { filename: file, subfolder: sub, type: "output" };
}

async function probeStitchSource(
  bin: string,
  file: string,
): Promise<{ native: number; hasAudio: boolean; width: number; height: number }> {
  const banner = await mediaBanner(bin, file);
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(banner);
  /*
   * The PIXEL SIZE, which the stitch never asked for and needed. Without it the
   * filter can only fit-and-pad, so a 1920x1088 render -- this product's only
   * canvas -- was pillarboxed into a 1920x1080 delivery. See `fitFilter`.
   */
  const size = /Video:.*?[,\s](\d{2,5})x(\d{2,5})[,\s]/.exec(banner);
  return {
    native: duration
      ? +duration[1] * 3600 + +duration[2] * 60 + parseFloat(duration[3])
      : 0,
    hasAudio: /Stream #\d+:\d+(?:\[[^\]]+\])?(?:\([^)]*\))?: Audio:/.test(banner),
    width: size ? Number(size[1]) : 0,
    height: size ? Number(size[2]) : 0,
  };
}

/**
 * How one clip is fitted to the delivery canvas: COVER when the two aspects are
 * effectively the same, CONTAIN when they genuinely differ.
 *
 * EVERY EXPORT CAME OUT PILLARBOXED. The product renders one canvas, 1920x1088,
 * because 1080 is not reachable on the /32 grid (1080/32 = 33.75). Delivery is
 * 1920x1080. Those are different ratios -- 1.7647 against 1.7778 -- so
 * `force_original_aspect_ratio=decrease` fitted the frame INSIDE the canvas and
 * padded it: measured on a real export, the leftmost 6 and rightmost 8 columns
 * were black while column 6 read 722 of 765. The picture was also shrunk to
 * ~1906 wide to make room for bars nobody asked for.
 *
 * Padding stays for real aspect differences -- a portrait clip in a 16:9
 * delivery must letterbox, not be cropped to pieces. What changed is that a
 * difference INSIDE the quantisation residual is treated as the same aspect and
 * covered instead, which loses 8 rows of a 1088-row frame (0.7%) and gains a
 * full-bleed picture.
 *
 * The threshold is 2%: far above the /32 residual any canvas can produce, far
 * below the smallest real difference (16:9 against 4:3 is 33%).
 */
export function fitFilter(
  source: { width: number; height: number },
  canvas: { w: number; h: number },
): string {
  const known = source.width > 0 && source.height > 0;
  const sourceAspect = known ? source.width / source.height : 0;
  const canvasAspect = canvas.w / canvas.h;
  const sameAspect = known
    && Math.abs(sourceAspect - canvasAspect) / canvasAspect < 0.02;
  return sameAspect
    ? `scale=${canvas.w}:${canvas.h}:force_original_aspect_ratio=increase,`
      + `crop=${canvas.w}:${canvas.h},setsar=1`
    : `scale=${canvas.w}:${canvas.h}:force_original_aspect_ratio=decrease,`
      + `pad=${canvas.w}:${canvas.h}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
}

/**
 * The least playable media a slip may leave. Half a second is two frames short
 * of a renderable LTX take at 24fps, so a slip that hits this clamp is already
 * asking for a shot that does not exist.
 */
const MIN_SLIP_REMAINDER = 0.5;

function stitchClipSeconds(clip: { target: number | null; native: number }): number {
  const { target, native } = clip;
  return target && target > 0.1 && native > 0.1 && Math.abs(target - native) > 0.15
    ? target
    : native > 0.1
      ? native
      : (target ?? 2);
}

function atempoFilters(tempo: number): string[] {
  if (!Number.isFinite(tempo) || tempo <= 0) return [];
  const filters: string[] = [];
  let remaining = tempo;
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  while (remaining > 2) {
    filters.push("atempo=2");
    remaining /= 2;
  }
  if (Math.abs(remaining - 1) > 0.001) {
    filters.push(`atempo=${remaining.toFixed(6)}`);
  }
  return filters;
}

export interface StitchClip {
  /** Verified exact source edit used to prepare this clip, including incoming handles. */
  edit?: TimelineEdit;
  ref: ComfyRef;
  /** Target seconds on the timeline (scene slot). null = keep native length. */
  seconds: number | null;
  /**
   * SLIP: play this clip from `startSeconds` in, instead of from its first frame.
   *
   * The owner's request, 2026-09-22: "shot two drifts a bit and doesn't lock
   * until 4 seconds into the shot ... so we adjust shot 2 ... and the cut would
   * happen right at the end of shot 1 and where we overlap shot 2". A generated
   * take often needs a moment to settle, and the settled part is the part worth
   * cutting to.
   *
   * It moves WHICH FRAMES PLAY, never where the shot sits on the timeline or
   * how long it lasts. The slot is untouched, so a cut planned onto a beat
   * stays on that beat — which is the whole point of separating the two.
   */
  startSeconds?: number;
  /**
   * PER-JOIN SOFT CUT: dissolve INTO this clip from the previous one, in
   * seconds. Absent or 0 is a hard cut, which is the default and stays
   * byte-identical to before this existed.
   *
   * THE CLIP MUST CARRY THE HANDLE. A dissolve overlaps two clips, so `xfade`
   * returns `a + b - d` and the film SHORTENS — which drags every later cut
   * earlier and off the beat. With the beat cut planning to ~12 ms that is the
   * whole value of the feature gone. So the contract here is that a clip whose
   * `transitionInSeconds` is d has been RENDERED d seconds longer than its
   * slot, and the dissolve is placed to END exactly on the planned cut. The
   * film then runs the exact sum of the slots and every cut stays where the
   * planner put it.
   */
  transitionInSeconds?: number;
  /**
   * With a project song present, keep this clip's own joint audio and mix it
   * under the song (`StitchInput.ambienceGain`). Ignored without a song, where
   * every clip's audio is already the master's.
   */
  keepAudio?: boolean;
  /**
   * This clip SPEAKS ITS LINE (MEASURED_REFERENCE §8ck): its audio is the line
   * the audio-to-video lane rendered against. With a project song it is mixed
   * OVER the song with the song ducked under it, the way a narration is, and
   * never under it as ambience. Without a song it is simply the clip's audio,
   * as every clip's is.
   */
  speaks?: boolean;
}

export interface StitchInput {
  /** Server-owned export identity, shared with its finishing intermediates. */
  exportId?: string;
  clips: StitchClip[]; // in playback order
  /** Already-normalized verified frame edits: preserve exact durations, refuse missing media, pad short audio beds. */
  exactFrameCut?: boolean;
  audio: ComfyRef | null; // project song
  /**
   * Linear gain for the kept clips' audio under the song, 0..1. Absent or 0
   * means song only. Only read when `audio` is present and at least one clip
   * with audio asked to keep it.
   */
  ambienceGain?: number;
  /**
   * The narration. Mixed OVER whatever bed the rules above produce -- the song
   * (with or without ambience under it), or the clips' own audio when there is
   * no song -- with the bed ducked under the voice by sidechain. Alone, it is
   * simply the master's audio.
   */
  voiceover?: ComfyRef | null;
  aspect: AspectId;
  fps: number;
  slug: string;
  /** Crossfade duration between clips (seconds). 0 = hard cuts. */
  crossfade?: number;
}

export interface StitchResult {
  ref: ComfyRef;
  /**
   * Where each USED input clip landed on the master — indexes refer to
   * input.clips, skipped (missing-file) clips are absent, and start/seconds
   * mirror the exact setpts/xfade math below. This is the seek map the UI
   * persists so timeline clicks can hit the frozen master precisely even
   * after shots are reordered or re-rendered.
   */
  timeline: { inputIndex: number; start: number; seconds: number }[];
}

/**
 * Assemble the clips into one MP4: each clip is normalized to the aspect canvas
 * and (when a scene slot is given) time-stretched to fill that slot, so the cut
 * spans the whole song. A project song is authoritative when present; otherwise
 * the clips' own audio is normalized and assembled with the same timing. Returns
 * the output ref plus the on-master timeline of the clips it actually used.
 */
export async function stitchProject(input: StitchInput): Promise<StitchResult> {
  const bin = await resolveFfmpeg();
  const canvas = ASPECT_CANVAS[input.aspect] ?? ASPECT_CANVAS["16:9"];
  const fps = Math.min(60, Math.max(1, Math.round(input.fps) || 24));

  // Keep clips that exist; probe each for its native duration.
  const clips: {
    path: string;
    target: number | null;
    /** Playable length AFTER the slip — what every timing decision below uses. */
    native: number;
    /** Seconds discarded from the head of the source. */
    start: number;
    /** Dissolve INTO this clip from the previous one; 0 is a hard cut. */
    transitionIn: number;
    /* Pixel size, so `fitFilter` can cover instead of pillarbox when the clip's
     * aspect already matches the delivery canvas. */
    width: number;
    height: number;
    hasAudio: boolean;
    keepAudio: boolean;
    speaks: boolean;
    srcIndex: number;
    edit?: TimelineEdit;
  }[] = [];
  for (let i = 0; i < input.clips.length; i++) {
    const c = input.clips[i];
    const p = refToPath(c.ref);
    try {
      await fs.access(p);
    } catch {
      if (input.exactFrameCut) throw new Error("A verified edited clip is missing. Export was not adopted.");
      continue; // skip missing
    }
    const probed = await probeStitchSource(bin, p);
    const { hasAudio, width, height } = probed;
    const edit = input.exactFrameCut && c.edit ? parseTimelineEdit(c.edit) : null;
    if (input.exactFrameCut && c.edit && (!edit || edit.outputFps !== fps)) throw new Error("Invalid exact edited clip.");
    if (edit) {
      const handleError = timelineEditHandleError(edit, i ? Math.round(input.clips[i - 1].seconds! * fps) : 0);
      if (handleError) throw new Error(handleError);
      const expectedFrames = timelineEditDurationFrames(edit) + timelineEditHandleFrames(edit);
      if (c.seconds !== timelineEditDurationFrames(edit) / fps || Math.round(probed.native * fps) !== expectedFrames) {
        throw new Error("The prepared edited clip does not contain its exact retained frames and handles.");
      }
    }
    const full = input.exactFrameCut && c.seconds != null ? c.seconds + (edit ? timelineEditHandleFrames(edit) / fps : 0) : probed.native;
    /*
     * A slip is clamped against the media it slips into, here rather than at
     * the edge, because this is the only place the clip's real length is known.
     * A value that would leave nothing to play is reduced until it leaves
     * MIN_SLIP_REMAINDER; it is never allowed to empty the shot.
     */
    const slip = Math.max(0, Math.min(c.startSeconds ?? 0, Math.max(0, full - MIN_SLIP_REMAINDER)));
    const native = full - slip;
    clips.push({ path: p, target: c.seconds, native, start: slip,
                 transitionIn: Math.max(0, c.transitionInSeconds ?? 0),
                 hasAudio, width, height, keepAudio: c.keepAudio === true, speaks: c.speaks === true, srcIndex: i, ...(edit ? { edit } : {}) });
  }
  if (clips.length === 0) throw new Error("No rendered clips to stitch.");

  const slug = input.slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export";
  // A final-cut ref is recorded media. Re-exporting must never overwrite the
  // bytes that an earlier cut (including an approved one) still names.
  const exportId = input.exportId ?? randomUUID();
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(exportId)) {
    throw new Error("Invalid export identity.");
  }
  const outSub = `export/${slug}/${exportId}`;
  const outDir = path.join(OUTPUT_DIR, outSub);
  await fs.mkdir(outDir, { recursive: true });
  const outName = `${slug}-${input.aspect.replace(":", "x")}.mp4`;
  const outPath = path.join(outDir, outName);

  const args: string[] = ["-y"];
  for (const c of clips) args.push("-i", c.path);

  let audioIdx = -1;
  if (input.audio) {
    const ap = refToPath(input.audio);
    try {
      await fs.access(ap);
      args.push("-i", ap);
      audioIdx = clips.length; // audio is the last input
    } catch {
      if (input.exactFrameCut) throw new Error("The project song is missing. Export was not adopted.");
      /* missing song falls back to the rendered clips' joint audio below */
    }
  }

  let voiceIdx = -1;
  if (input.voiceover) {
    const vp = refToPath(input.voiceover);
    try {
      await fs.access(vp);
      args.push("-i", vp);
      voiceIdx = clips.length + (audioIdx >= 0 ? 1 : 0); // after the song, when there is one
    } catch {
      if (input.exactFrameCut) throw new Error("The project voiceover is missing. Export was not adopted.");
      /* a missing voiceover file is simply no voiceover */
    }
  }

  // A real project song remains authoritative when present. Without one,
  // preserve the jointly generated soundtrack from the rendered clips. If at
  // least one clip has audio, silent clips receive a matching silence segment
  // so the final timeline cannot collapse or lose all audio at concat.
  //
  // WITH a song, a clip that OPTED IN keeps its own audio too (#18): the clip
  // chain is assembled exactly as in the no-song case, with every clip that
  // did not opt in rendered as silence, then mixed under the song at
  // `ambienceGain` and ducked by the song. Never without the opt-in.
  const ambienceGain = Math.min(1, Math.max(0, input.ambienceGain ?? 0));
  /*
   * THE LINES (§8ck). With a song, a clip that speaks its line is assembled on
   * its OWN chain -- every other clip silence there -- and that chain goes over
   * the bed as a voice, below. A speaking clip is kept out of the ambience
   * chain so its words are never also mixed under the song. Without a song
   * nothing here changes: every clip's audio is already the master's, words
   * included. Nothing speaks, nothing is built, and the graph is byte-identical.
   */
  const speakChain = audioIdx >= 0 && clips.some((clip) => clip.hasAudio && clip.speaks);
  const mixAmbience = audioIdx >= 0 && ambienceGain > 0 && clips.some((clip) => clip.hasAudio && clip.keepAudio && !(speakChain && clip.speaks));
  const useClipAudio = (audioIdx < 0 && clips.some((clip) => clip.hasAudio)) || mixAmbience;
  const clipAudioKept = (clip: { hasAudio: boolean; keepAudio: boolean; speaks: boolean }) =>
    clip.hasAudio && (audioIdx < 0 || (clip.keepAudio && !(speakChain && clip.speaks)));

  const { w, h } = canvas;
  const filters: string[] = [];
  /*
   * A CUT PLANNED TO THE SONG IS TILED TO IT, FRAME BY FRAME.
   *
   * The clip lane renders 8n+1 frames, rounding DOWN, so a one-bar slot of
   * 2.0689 s comes back as 49 frames, 2.0417 s: 0.027 s short, under the
   * 0.15 s stretch threshold below, so it passed through at its native length
   * and the shortfall accumulated. Love Has a Shape (81 cuts on the bar) would
   * have ended 2.17 s early, every cut after the first sliding off its beat
   * (2026-09-25). With a song driving the cut, hard joins only, no clip audio
   * mixed and every clip carrying its slot, each clip is held on its last
   * frame or trimmed to EXACTLY the frames between its planned cut and the
   * next, both rounded on the frame grid, so no cut is ever more than half a
   * frame from the music and nothing accumulates. Held frames and trimmed
   * frames are whole frames; nothing is resampled.
   */
  const crossfadeSeconds = Math.max(0, input.crossfade ?? 0);
  const tiledFrames = !input.exactFrameCut && audioIdx >= 0 && !useClipAudio && crossfadeSeconds === 0
    && clips.every((clip) => (clip.transitionIn ?? 0) <= 0 && clip.target !== null && clip.target > 0.1)
    ? (() => {
      let cursor = 0;
      return clips.map((clip) => {
        const from = Math.round(cursor * fps);
        cursor += clip.target!;
        return Math.max(1, Math.round(cursor * fps) - from);
      });
    })()
    : null;
  const exactSeconds = input.exactFrameCut ? clips.reduce((sum, c) => sum + (c.target ?? c.native), 0) : null;
  const exactPad = exactSeconds !== null ? `,apad,atrim=duration=${exactSeconds.toFixed(9)}` : "";
  for (let i = 0; i < clips.length; i++) {
    const { target, native } = clips[i];
    /* The slip comes FIRST, so every filter after it — the fit, the slot
     * stretch, the frame rate — sees the frames that will actually play. */
    const edit = clips[i].edit;
    const handleFrames = edit ? timelineEditHandleFrames(edit) : 0;
    const pictureLead = edit?.videoOverlapFrames ?? 0;
    const audioLead = edit?.audioOverlapFrames ?? 0;
    const exactTrim = input.exactFrameCut ? `trim=start_frame=${handleFrames - pictureLead}:end_frame=${handleFrames + Math.round((target ?? native) * fps)},setpts=PTS-STARTPTS,` : "";
    const slip = clips[i].start > 0
      ? `trim=start=${clips[i].start.toFixed(6)},setpts=PTS-STARTPTS,`
      : "";
    let vf = `[${i}:v]${exactTrim}${slip}${fitFilter(clips[i], { w, h })}`;
    /**
     * Stretch/compress to the scene slot so the montage tiles the full song.
     *
     * This was the LTX 2.3 workaround: the graph rendered a fixed-length take
     * regardless of the slot, so almost every clip was resampled here to fit.
     * On 2.5 the take length is a declared slot and the audio-derived planners
     * now carry the true span, so a correctly planned clip should arrive at its
     * slot length and pass straight through.
     *
     * The tolerance stays because it is still load-bearing for the honest cases:
     * the graph rounds to its own 8n+1 frame count (a 6s request renders 6.04s),
     * and a producer may deliberately set a take shorter or longer than its
     * musical slot. Stretching by ~0.7% is invisible; the 0.15s threshold is what
     * keeps that from becoming a resample on every clip.
     *
     * If this fires on MOST clips again, that is a signal the planners have gone
     * back to inventing durations — not a reason to widen the tolerance.
     */
    /*
     * The length this clip SHOULD be is its slot plus the handle its dissolve
     * will eat. Comparing against the slot alone would see the handle as an
     * overrun and SQUASH IT AWAY with setpts — the clip would be compressed to
     * its slot, the dissolve would then consume real content, and the whole
     * point of rendering it longer would be silently undone. With no dissolve
     * `expected === target` and this is byte-identical to before.
     */
    const expected = (target ?? 0) + clips[i].transitionIn;
    if (!input.exactFrameCut && expected > 0.1 && native > 0.1 && Math.abs(expected - native) > 0.15) {
      vf += `,setpts=${(expected / native).toFixed(5)}*PTS`;
    }
    vf += `,fps=${fps}`;
    if (tiledFrames) vf += `,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${tiledFrames[i]},setpts=PTS-STARTPTS`;
    vf += `,format=yuv420p[v${i}]`;
    filters.push(vf);

    /* One clip's audio on one chain: its own sound fitted to its slot, or silence of that length. */
    const clipAudioSegment = (audible: boolean, label: string): string => {
      const seconds = input.exactFrameCut ? (target ?? native) + audioLead / fps : stitchClipSeconds(clips[i]);
      const duration = seconds.toFixed(5);
      if (audible) {
        const tempo =
          !input.exactFrameCut && clips[i].native > 0.1 && Math.abs(seconds - clips[i].native) > 0.15
            ? clips[i].native / seconds
            : 1;
        const tempoChain = atempoFilters(tempo);
        const audioSlip = input.exactFrameCut
          ? `atrim=start=${((handleFrames - audioLead) / fps).toFixed(9)},asetpts=PTS-STARTPTS,`
          : clips[i].start > 0
          ? `atrim=start=${clips[i].start.toFixed(6)},asetpts=PTS-STARTPTS,`
          : "";
        return `[${i}:a]${audioSlip}aresample=48000,` +
          `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo` +
          `${tempoChain.length ? `,${tempoChain.join(",")}` : ""},` +
          `apad,atrim=duration=${duration},asetpts=PTS-STARTPTS[${label}]`;
      }
      return `anullsrc=r=48000:cl=stereo,atrim=duration=${duration},` +
        `asetpts=PTS-STARTPTS[${label}]`;
    };
    if (useClipAudio) filters.push(clipAudioSegment(clipAudioKept(clips[i]), `a${i}`));
    if (speakChain) filters.push(clipAudioSegment(clips[i].hasAudio && clips[i].speaks, `s${i}`));
  }
  /* Each join's dissolve length (0 is a cut), recorded by whichever chain below builds the picture, so the lines join exactly as the clips do. */
  const audioJoins: number[] = clips.map(() => 0);
  const timeline: StitchResult["timeline"] = [];
  const D = Math.max(0, input.crossfade ?? 0);
  const perJoin = clips.map((c) => Math.max(0, c.transitionIn ?? 0));
  const anyPerJoin = perJoin.some((d) => d > 0);

  const exactOverlaps = input.exactFrameCut && clips.some(clip => clip.edit && timelineEditHandleFrames(clip.edit) > 0);
  if (exactOverlaps && clips.length > 1) {
    let previousVideo = "v0", previousAudio = "a0";
    let cursor = clips[0].target!;
    timeline.push({ inputIndex: clips[0].srcIndex, start: 0, seconds: cursor });
    for (let i = 1; i < clips.length; i++) {
      const videoSeconds = (clips[i].edit?.videoOverlapFrames ?? 0) / fps;
      const audioSeconds = (clips[i].edit?.audioOverlapFrames ?? 0) / fps;
      const out = i === clips.length - 1 ? "outv" : `ev${i}`;
      filters.push(videoSeconds > 0
        ? `[${previousVideo}][v${i}]xfade=transition=fade:duration=${videoSeconds.toFixed(9)}:offset=${(cursor - videoSeconds).toFixed(9)}[${out}]`
        : `[${previousVideo}][v${i}]concat=n=2:v=1:a=0[${out}]`);
      previousVideo = out;
      audioJoins[i] = audioSeconds;
      if (useClipAudio) {
        const outA = i === clips.length - 1 ? "outa" : `ea${i}`;
        filters.push(audioSeconds > 0
          ? `[${previousAudio}][a${i}]acrossfade=d=${audioSeconds.toFixed(9)}:c1=tri:c2=tri[${outA}]`
          : `[${previousAudio}][a${i}]concat=n=2:v=0:a=1[${outA}]`);
        previousAudio = outA;
      }
      const slot = clips[i].target!;
      timeline.push({ inputIndex: clips[i].srcIndex, start: cursor, seconds: slot });
      cursor += slot;
    }
  } else if (anyPerJoin && clips.length > 1) {
    /*
     * MIXED CHAIN: each join is a dissolve or a cut, chosen per shot.
     *
     * Built pairwise so the two kinds can alternate — `xfade` for a dissolve, a
     * two-input `concat` for a cut — which a single N-way concat cannot express
     * and a single uniform crossfade cannot either.
     *
     * The offsets are what keep the beat. A clip with a dissolve of d was
     * rendered d longer than its slot, so it enters at `cursor - d` and its
     * dissolve ENDS at `cursor`, which is the planned cut. The running output
     * length after it is `cursor + slot`, exactly as if the join had been hard.
     */
    let prev = "v0";
    let prevAudio = "a0";
    let cursor = stitchClipSeconds(clips[0]);
    timeline.push({ inputIndex: clips[0].srcIndex, start: 0, seconds: cursor });
    for (let i = 1; i < clips.length; i++) {
      const slot = stitchClipSeconds(clips[i]);
      /* A dissolve cannot be longer than the handle actually rendered, nor than
       * half of either neighbour's slot, or it eats content it was never given. */
      const d = Math.min(perJoin[i], Math.max(0, clips[i].native - slot), slot * 0.5, cursor * 0.5);
      const out = i === clips.length - 1 ? "outv" : `j${i}`;
      if (d > 0.001) {
        filters.push(
          `[${prev}][v${i}]xfade=transition=fade:duration=${d.toFixed(3)}:offset=${(cursor - d).toFixed(3)}[${out}]`,
        );
      } else {
        filters.push(`[${prev}][v${i}]concat=n=2:v=1:a=0[${out}]`);
      }
      timeline.push({ inputIndex: clips[i].srcIndex, start: cursor, seconds: slot });
      prev = out;
      cursor += slot;
      audioJoins[i] = d > 0.001 ? d : 0;
      if (useClipAudio) {
        const outA = i === clips.length - 1 ? "outa" : `ja${i}`;
        filters.push(
          d > 0.001
            ? `[${prevAudio}][a${i}]acrossfade=d=${d.toFixed(3)}:c1=tri:c2=tri[${outA}]`
            : `[${prevAudio}][a${i}]concat=n=2:v=0:a=1[${outA}]`,
        );
        prevAudio = outA;
      }
    }
  } else if (D > 0 && clips.length > 1) {

    // Crossfade chain. Each clip's on-timeline duration is its slot (target) or
    // native length; xfade offset accumulates, and the fade must fit each clip.
    const dur = clips.map((c) => (c.target && c.target > 0.1 ? c.target : c.native) || 2);
    const d = Math.min(D, ...dur.map((x) => x * 0.5));
    timeline.push({ inputIndex: clips[0].srcIndex, start: 0, seconds: dur[0] });
    let prev = "v0";
    let acc = dur[0];
    for (let i = 1; i < clips.length; i++) {
      const off = Math.max(0, acc - d);
      timeline.push({ inputIndex: clips[i].srcIndex, start: off, seconds: dur[i] });
      const out = i === clips.length - 1 ? "outv" : `x${i}`;
      filters.push(
        `[${prev}][v${i}]xfade=transition=fade:duration=${d.toFixed(3)}:offset=${off.toFixed(3)}[${out}]`,
      );
      prev = out;
      acc = acc + dur[i] - d;
    }
    for (let i = 1; i < clips.length; i++) audioJoins[i] = d;
    if (useClipAudio) {
      let prevAudio = "a0";
      for (let i = 1; i < clips.length; i++) {
        const out = i === clips.length - 1 ? "outa" : `ax${i}`;
        filters.push(
          `[${prevAudio}][a${i}]acrossfade=d=${d.toFixed(3)}:c1=tri:c2=tri[${out}]`,
        );
        prevAudio = out;
      }
    }
  } else {
    // Butt joins: each clip occupies its setpts target when the stretch fired,
    // else its native length (probe-fail: best guess).
    let cursor = 0;
    let frames = 0;
    for (const [i, { target, native, srcIndex }] of clips.entries()) {
      if (tiledFrames) {
        timeline.push({ inputIndex: srcIndex, start: frames / fps, seconds: tiledFrames[i] / fps });
        frames += tiledFrames[i];
        continue;
      }
      const seconds = input.exactFrameCut ? target ?? native : stitchClipSeconds({ target, native });
      timeline.push({ inputIndex: srcIndex, start: cursor, seconds });
      cursor += seconds;
    }
    const concatIns = clips
      .map((_, i) => `[v${i}]${useClipAudio ? `[a${i}]` : ""}`)
      .join("");
    filters.push(
      useClipAudio
        ? `${concatIns}concat=n=${clips.length}:v=1:a=1[outv][outa]`
        : `${concatIns}concat=n=${clips.length}:v=1:a=0[outv]`,
    );
  }

  if (speakChain) {
    /* The lines' chain, joined cut for cut and dissolve for dissolve with the picture. */
    if (clips.length === 1) filters.push("[s0]anull[outs]");
    else {
      let prevLine = "s0";
      for (let i = 1; i < clips.length; i++) {
        const out = i === clips.length - 1 ? "outs" : `js${i}`;
        filters.push(
          audioJoins[i] > 0.001
            ? `[${prevLine}][s${i}]acrossfade=d=${audioJoins[i].toFixed(input.exactFrameCut ? 9 : 3)}:c1=tri:c2=tri[${out}]`
            : `[${prevLine}][s${i}]concat=n=2:v=0:a=1[${out}]`,
        );
        prevLine = out;
      }
    }
  }

  if (mixAmbience) {
    /*
     * The song is the bed and the sidechain key; the kept clip audio is
     * levelled, then compressed by the song so it sits UNDER it rather than
     * fighting it, then summed without normalisation (which would pull the
     * song down whenever ambience is present). `duration=first` ends the mix
     * with the song; -shortest below ends the master with the video.
     */
    filters.push(
      `[${audioIdx}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo${exactPad},asplit=2[songbed][songkey]`,
      `[outa]volume=${ambienceGain.toFixed(3)}[amb]`,
      `[amb][songkey]sidechaincompress=threshold=0.05:ratio=4:attack=25:release=350[ambducked]`,
      `[songbed][ambducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mix]`,
    );
  }
  /*
   * THE VOICE OVER THE BED. The bed is whatever the rules above produced; the
   * voice is split into the signal and the sidechain key, the bed is
   * compressed by the key so it drops under the words and comes back after
   * them, and the two are summed without normalisation. `duration=longest`
   * because a narration may outrun a short song; -shortest below still ends
   * the master with the video. With no bed at all the voice is the audio.
   */
  const AUDIO_FORMAT = "aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo" + exactPad;
  let audioMap: string[] = [];
  if (speakChain) {
    /*
     * THE LINES OVER THE BED, exactly as the narration goes over it: the song
     * (with any ambience already under it) is compressed by the words and
     * comes back after them. A narration and the lines are one voice bus when
     * both exist, summed without normalisation, so neither pulls the other down.
     */
    const bed = mixAmbience ? "[mix]" : "[songraw]";
    if (bed === "[songraw]") filters.push(`[${audioIdx}:a]${AUDIO_FORMAT}[songraw]`);
    let voice = "[outs]";
    if (voiceIdx >= 0) {
      filters.push(
        `[${voiceIdx}:a]${AUDIO_FORMAT}[narration]`,
        "[outs][narration]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[voicebus]",
      );
      voice = "[voicebus]";
    }
    filters.push(
      `${voice}asplit=2[voice][voicekey]`,
      `${bed}[voicekey]sidechaincompress=threshold=0.05:ratio=6:attack=15:release=400[bedducked]`,
      "[bedducked][voice]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[final]",
    );
    audioMap = ["-map", "[final]", "-shortest"];
  } else if (voiceIdx >= 0) {
    const bed = mixAmbience ? "[mix]" : audioIdx >= 0 ? "[songraw]" : useClipAudio ? "[outa]" : null;
    if (bed === "[songraw]") filters.push(`[${audioIdx}:a]${AUDIO_FORMAT}[songraw]`);
    if (bed) {
      filters.push(
        `[${voiceIdx}:a]${AUDIO_FORMAT},asplit=2[voice][voicekey]`,
        `${bed}[voicekey]sidechaincompress=threshold=0.05:ratio=6:attack=15:release=400[bedducked]`,
        `[bedducked][voice]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[final]`,
      );
    } else {
      filters.push(`[${voiceIdx}:a]${AUDIO_FORMAT}[final]`);
    }
    audioMap = ["-map", "[final]", "-shortest"];
  } else if (mixAmbience) audioMap = ["-map", "[mix]", "-shortest"];
  else if (audioIdx >= 0) {
    if (input.exactFrameCut) { filters.push(`[${audioIdx}:a]${AUDIO_FORMAT}[exactbed]`); audioMap = ["-map", "[exactbed]"]; }
    else audioMap = ["-map", `${audioIdx}:a`, "-shortest"];
  }
  else if (useClipAudio) audioMap = ["-map", "[outa]"];
  args.push("-filter_complex_threads", String(enhanceThreads()), "-filter_complex", filters.join(";"), "-map", "[outv]", ...audioMap);
  if (exactSeconds !== null) args.push("-t", exactSeconds.toFixed(9));
  /* veryfast/18 as before; slower/16 only on a DGX Spark opted in with COCKPIT_ENCODE_PROFILE=spark-master (lib/system/hardware/encode-profile.ts). */
  const encode = currentEncodeProfile();
  args.push(...stitchVideoEncodeArgs(encode, enhanceThreads()));
  if (audioIdx >= 0 || useClipAudio || voiceIdx >= 0) args.push("-c:a", "aac", "-b:a", "192k");
  args.push("-movflags", "+faststart", outPath);

  const plannedSeconds = exactSeconds ?? timeline.reduce((end, entry) => Math.max(end, entry.start + entry.seconds), 0);
  await execFileP(bin, args, { timeout: stitchTimeoutMs(encode, plannedSeconds * fps), maxBuffer: 1 << 24 });

  return { ref: { filename: outName, subfolder: outSub, type: "output" }, timeline };
}

/* ── The storyboard animatic as an mp4 (#77, second pass) ─────────────────── */

export interface AnimaticFrame {
  /** The panel's settled art, or null for a blank card. */
  ref: ComfyRef | null;
  /** How long the panel is held. */
  seconds: number;
  /** The art's pixel size when known, so the fit can cover rather than pillarbox. */
  width?: number;
  height?: number;
}

export interface AnimaticInput {
  frames: AnimaticFrame[];
  /** The project song, or null for a silent animatic. */
  audio: ComfyRef | null;
  width: number;
  height: number;
  fps: number;
  slug: string;
}

export interface AnimaticResult {
  ref: ComfyRef;
  /** The planned length: the sum of the holds. */
  seconds: number;
  /** Panels rendered as a blank card because they had no art, or the art file was missing. */
  blankFrames: number;
}

/** The blank card's colour: the panel's own dark ground, so an unsketched hold reads as a hold, not an error. */
const ANIMATIC_BLANK_COLOR = "0x14181d";

/**
 * The ffmpeg invocation for an animatic, built without touching the disk so a
 * test can read it. One input per frame -- a looped still for a sketch, a
 * `color` source for a blank -- each fitted to the canvas and concatenated;
 * the song, when there is one, is the last input. The output is cut to the
 * SUM OF THE HOLDS with `-t`, not to the song: the animatic's whole purpose is
 * showing where the cut runs past or short of the music, and `-shortest`
 * would hide exactly that.
 */
export function animaticFfmpegArgs(
  input: Omit<AnimaticInput, "slug">,
  paths: { frames: (string | null)[]; audio: string | null; out: string },
): string[] {
  const fps = Math.min(60, Math.max(1, Math.round(input.fps) || 24));
  const canvas = { w: input.width, h: input.height };
  const args: string[] = ["-y"];
  const filters: string[] = [];
  let total = 0;
  input.frames.forEach((frame, i) => {
    const seconds = Math.max(0.1, frame.seconds).toFixed(3);
    total += Number(seconds);
    const file = paths.frames[i];
    if (file) {
      args.push("-loop", "1", "-framerate", String(fps), "-t", seconds, "-i", file);
      const fit = fitFilter({ width: frame.width ?? 0, height: frame.height ?? 0 }, canvas);
      filters.push(`[${i}:v]${fit},fps=${fps},format=yuv420p[v${i}]`);
    } else {
      args.push("-f", "lavfi", "-t", seconds, "-i", `color=c=${ANIMATIC_BLANK_COLOR}:s=${canvas.w}x${canvas.h}:r=${fps}`);
      filters.push(`[${i}:v]format=yuv420p[v${i}]`);
    }
  });
  let audioIdx = -1;
  if (paths.audio) {
    audioIdx = input.frames.length;
    args.push("-i", paths.audio);
  }
  const chain = input.frames.map((_, i) => `[v${i}]`).join("");
  filters.push(`${chain}concat=n=${input.frames.length}:v=1:a=0[outv]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[outv]");
  if (audioIdx >= 0) args.push("-map", `${audioIdx}:a`, "-c:a", "aac", "-b:a", "192k");
  args.push(
    "-t", total.toFixed(3),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-r", String(fps), "-movflags", "+faststart",
    "-threads", String(Math.max(2, Math.min(8, os.cpus().length - 2))),
    paths.out,
  );
  return args;
}

/**
 * Render the board as an mp4: each panel's sketch held for its hold, the
 * project song underneath. CPU only; a 100-panel board encodes in well under a
 * minute at the panel raster. A sketch whose file is missing on disk becomes a
 * blank card and is counted, rather than failing the whole export.
 */
export async function renderAnimatic(input: AnimaticInput): Promise<AnimaticResult> {
  if (input.frames.length === 0) throw new Error("There are no panels to play.");
  const bin = await resolveFfmpeg();
  const framePaths: (string | null)[] = [];
  let blankFrames = 0;
  for (const frame of input.frames) {
    const p = frame.ref ? refToPath(frame.ref) : null;
    const present = p ? await fs.access(p).then(() => true, () => false) : false;
    if (!present) blankFrames += 1;
    framePaths.push(present ? p : null);
  }
  let audioPath: string | null = null;
  if (input.audio) {
    const ap = refToPath(input.audio);
    audioPath = await fs.access(ap).then(() => ap, () => null);
  }
  const slug = input.slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export";
  const outSub = `export/${slug}`;
  const outDir = path.join(OUTPUT_DIR, "export", slug);
  await fs.mkdir(outDir, { recursive: true });
  const outName = `animatic-${slug}.mp4`;
  const outPath = path.join(outDir, outName);

  const args = animaticFfmpegArgs(input, { frames: framePaths, audio: audioPath, out: outPath });
  await execFileP(bin, args, { timeout: 15 * 60_000, maxBuffer: 16 * 1024 * 1024 });
  const seconds = input.frames.reduce((sum, frame) => sum + Math.max(0.1, frame.seconds), 0);
  return {
    ref: { filename: outName, subfolder: outSub, type: "output" },
    seconds: Math.round(seconds * 1000) / 1000,
    blankFrames,
  };
}
