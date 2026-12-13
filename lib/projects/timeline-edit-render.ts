import "server-only";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { enhanceThreads, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { timelineEditEncode } from "@/lib/comfy/encode-args";
import { currentEncodeProfile } from "@/lib/system/hardware/encode-profile";
import { readExactLocalArtifactBytes } from "./local-artifact-identity";
import { verifyTimelineEditSource } from "./timeline-edit-media";
import { parseTimelineEdit, timelineEditDurationFrames, timelineEditRetainedFrames, timelineEditHandleFrames, timelineEditSourceHandleFrames, timelineEditHandleError, type TimelineEdit } from "./timeline-edit";
import type { ComfyRef } from "./types";
const execFileP = promisify(execFile);

/** Materialize source edits before any finishing. The two video branches keep
 * the terminal hold's exact native frame even if downsampling skipped it. */
export function timelineEditVideoFilter(edit: TimelineEdit): string {
  const kept = timelineEditRetainedFrames(edit), fps = edit.outputFps;
  const handle = timelineEditHandleFrames(edit);
  if (handle > 0) {
    const error = timelineEditHandleError(edit);
    if (error) throw new Error(error);
    const body = timelineEditVideoFilter({ ...edit, videoOverlapFrames: 0, audioOverlapFrames: 0 })
      .replace("[0:v:0]", "[body]").replace(/\[outv\]$/, "[bodyout]");
    return `[0:v:0]split=2[pre][body];[pre]trim=start_frame=${edit.inFrame - timelineEditSourceHandleFrames(edit)}:end_frame=${edit.inFrame},setpts=PTS-STARTPTS,` +
      `fps=${fps}:round=up,tpad=stop_mode=clone:stop=1,trim=end_frame=${handle},setpts=N/(${fps}*TB)[preroll];${body};[preroll][bodyout]concat=n=2:v=1:a=0[outv]`;
  }
  const motion = `trim=start_frame=${edit.inFrame}:end_frame=${edit.outFrame},setpts=PTS-STARTPTS,` +
    `fps=${fps}:round=up,tpad=stop_mode=clone:stop=1,trim=end_frame=${kept},setpts=N/(${fps}*TB)`;
  if (edit.holdFrames === 0) return `[0:v:0]${motion}[outv]`;
  const hold = `select=eq(n\\,${edit.outFrame - 1}),loop=loop=-1:size=1:start=0,` +
    `setpts=N/(${fps}*TB),fps=${fps}:round=up,trim=end_frame=${edit.holdFrames},setpts=PTS-STARTPTS`;
  return `[0:v:0]split=2[m][h];[m]${motion}[motion];[h]${hold}[held];[motion][held]concat=n=2:v=1:a=0[outv]`;
}
export async function renderTimelineEditClip(edit: TimelineEdit, slug: string, exportId: string, index: number): Promise<ComfyRef> {
  if (!parseTimelineEdit(edit) || !/^[a-f0-9-]{36}$/i.test(exportId) || !Number.isSafeInteger(index) || index < 0) throw new Error("Invalid edited export input.");
  await verifyTimelineEditSource(edit);
  const exact = await readExactLocalArtifactBytes(edit.source.ref, { sha256: edit.source.sha256, byteLength: edit.source.byteLength });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-edited-export-"));
  try {
    const sourcePath = path.join(temp, "source");
    await fs.writeFile(sourcePath, exact.bytes, { flag: "wx", mode: 0o600 });
    const subfolder = `export/${slug.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "export"}/${exportId}/edited`;
    const destination = path.join(OUTPUT_DIR, subfolder);
    await fs.mkdir(destination, { recursive: true });
    const ref: ComfyRef = { filename: `clip-${index}.mp4`, subfolder, type: "output" };
    const bin = await resolveFfmpeg();
    // The exact private input is probed here only for audio presence; frame
    // authority came from the verified full decode above, never this banner.
    let banner = "";
    try { await execFileP(bin, ["-hide_banner", "-i", sourcePath], { timeout: 10000 }); }
    catch (error) { banner = (error as { stderr?: string }).stderr ?? ""; }
    const hasAudio = /Stream #\d+:\d+.*Audio:/.test(banner);
    const handle = timelineEditHandleFrames(edit), frames = timelineEditDurationFrames(edit) + handle, seconds = frames / edit.outputFps;
    let filter = timelineEditVideoFilter(edit);
    if (hasAudio) {
      const start = edit.inFrame * edit.source.fpsDenominator / edit.source.fpsNumerator - handle / edit.outputFps;
      const end = edit.outFrame * edit.source.fpsDenominator / edit.source.fpsNumerator;
      // Keep a delayed audio stream at its actual position inside the retained
      // interval; resetting its first sample to zero would pull speech forward.
      filter += `;[0:a:0]atrim=start=${start.toFixed(12)}:end=${end.toFixed(12)},asetpts=PTS-${start.toFixed(12)}/TB,` +
        `aresample=48000:first_pts=0,apad,atrim=duration=${seconds.toFixed(12)}[outa]`;
    }
    /* Only the stitch reads this file: veryfast/16 on two threads as before, and LOSSLESS on the
     * host's thread budget only on a DGX Spark opted in with COCKPIT_ENCODE_PROFILE=spark-master
     * (lib/comfy/encode-args.ts). */
    const encode = timelineEditEncode(currentEncodeProfile(), enhanceThreads());
    await execFileP(bin, ["-nostdin", "-n", "-threads", String(encode.threads), "-i", sourcePath, "-filter_complex_threads", String(encode.threads),
      "-filter_complex", filter, "-map", "[outv]", ...(hasAudio ? ["-map", "[outa]", "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
      ...encode.videoArgs,
      "-r", String(edit.outputFps), "-frames:v", String(frames), "-t", seconds.toFixed(12), "-movflags", "+faststart",
      path.join(destination, ref.filename)], { timeout: 600000, maxBuffer: 16 * 1024 * 1024 });
    return ref;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
