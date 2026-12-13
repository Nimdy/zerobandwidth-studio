import "server-only";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { probeTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import type { ComfyRef } from "@/lib/projects/types";

const execFileP = promisify(execFile);

/**
 * THE CPU HALF OF A WINDOWED CLIP EFFECT (2026-09-14): cutting a window out of
 * the shot's clip and joining the finished windows back into one clip.
 *
 * Both are exact by frame, not by time. A cut selects decoded frame numbers and
 * encodes them losslessly (x264 qp 0, the clip's own 4:2:0), so the window a Run
 * reads carries the clip's pixels; its audio is the same span. A join crossfades
 * each window into the next across their shared frames and takes the source
 * clip's own audio for the whole length. Each output is decoded afterwards and
 * refused unless it has exactly the frames it should, at the clip's rate.
 *
 * ffmpeg is capped to a few threads, so a cut or a join never starves the
 * machine a render is running on.
 */

const FFMPEG_THREADS = "4";

export interface ClipEffectFrameRate {
  readonly numerator: number;
  readonly denominator: number;
}

function rate(fps: ClipEffectFrameRate): string {
  return `${fps.numerator}/${fps.denominator}`;
}

function seconds(frames: number, fps: ClipEffectFrameRate): string {
  return ((frames * fps.denominator) / fps.numerator).toFixed(6);
}

async function writeAtomically(output: ComfyRef, work: (temporary: string) => Promise<void>): Promise<void> {
  const destination = refToPath(output);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.partial.mp4`);
  try {
    await work(temporary);
    await fs.rename(temporary, destination);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function assertFrames(output: ComfyRef, frames: number, fps: ClipEffectFrameRate, what: string): Promise<void> {
  const probed = await probeTimelineEditSource(output, null);
  if (probed.frameCount !== frames || probed.fpsNumerator * fps.denominator !== fps.numerator * probed.fpsDenominator) {
    throw new Error(`${what} has ${probed.frameCount} frames at ${probed.fpsNumerator}/${probed.fpsDenominator} fps; expected ${frames} at ${rate(fps)}.`);
  }
}

/** Cut frames [startFrame, startFrame + frames) of a clip, with the same span of its audio. */
export async function cutClipEffectWindow(input: {
  readonly source: ComfyRef;
  readonly startFrame: number;
  readonly frames: number;
  readonly fps: ClipEffectFrameRate;
  readonly output: ComfyRef;
}): Promise<void> {
  const last = input.startFrame + input.frames - 1;
  await writeAtomically(input.output, async (temporary) => {
    await execFileP(await resolveFfmpeg(), [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-threads", FFMPEG_THREADS,
      "-i", refToPath(input.source),
      "-map", "0:v:0", "-map", "0:a:0",
      "-vf", `select=between(n\\,${input.startFrame}\\,${last}),setpts=N/FRAME_RATE/TB`,
      "-af", `atrim=start=${seconds(input.startFrame, input.fps)}:end=${seconds(last + 1, input.fps)},asetpts=PTS-STARTPTS`,
      "-frames:v", String(input.frames), "-fps_mode", "cfr", "-r", rate(input.fps),
      "-c:v", "libx264", "-qp", "0", "-preset", "veryfast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
      temporary,
    ], { timeout: 600_000, maxBuffer: 8 * 1024 * 1024 });
  });
  await assertFrames(input.output, input.frames, input.fps, `Window cut ${input.output.filename}`);
}

/** Join finished windows into one clip: a crossfade across each overlap, the source clip's own audio throughout. */
export async function joinClipEffectWindows(input: {
  readonly windows: readonly { readonly video: ComfyRef; readonly startFrame: number; readonly frames: number }[];
  readonly totalFrames: number;
  readonly fps: ClipEffectFrameRate;
  readonly audioSource: ComfyRef;
  readonly output: ComfyRef;
}): Promise<void> {
  const windows = input.windows;
  if (windows.length < 2) throw new Error("A join needs at least two windows.");
  const filters: string[] = windows.map((_, index) =>
    `[${index}:v:0]settb=AVTB,setpts=N/FRAME_RATE/TB,fps=${rate(input.fps)},format=yuv420p[w${index}]`);
  let previous = "w0";
  for (let index = 1; index < windows.length; index += 1) {
    const before = windows[index - 1];
    const overlap = before.startFrame + before.frames - windows[index].startFrame;
    if (overlap < 1) throw new Error(`Window ${index + 1} does not overlap the window before it.`);
    const label = `x${index}`;
    filters.push(`[${previous}][w${index}]xfade=transition=fade:duration=${seconds(overlap, input.fps)}:offset=${seconds(windows[index].startFrame, input.fps)}[${label}]`);
    previous = label;
  }
  await writeAtomically(input.output, async (temporary) => {
    await execFileP(await resolveFfmpeg(), [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-threads", FFMPEG_THREADS,
      ...windows.flatMap((window) => ["-i", refToPath(window.video)]),
      "-i", refToPath(input.audioSource),
      "-filter_complex", filters.join(";"),
      "-map", `[${previous}]`, "-map", `${windows.length}:a:0`,
      "-frames:v", String(input.totalFrames), "-fps_mode", "cfr", "-r", rate(input.fps),
      "-c:v", "libx264", "-crf", "12", "-preset", "medium", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
      temporary,
    ], { timeout: 1_800_000, maxBuffer: 8 * 1024 * 1024 });
  });
  await assertFrames(input.output, input.totalFrames, input.fps, `Joined clip ${input.output.filename}`);
}
