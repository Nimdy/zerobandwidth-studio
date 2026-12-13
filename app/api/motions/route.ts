import { NextResponse, type NextRequest } from "next/server";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import type { ComfyRef } from "@/lib/projects/types";
import { boundDrivingVideo, videoFirstFrame, probeClipSeconds, refToPath } from "@/lib/comfy/ffmpeg";
import { saveInputFile, inputPath, removeInputFile } from "@/lib/comfy/comfy-io";
import { listMotions, createMotion } from "@/lib/projects/motion-store";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

// mp4 driving clips dwarf image caps; a long clip means a long DWPose pass later.
const MAX_BYTES = 200 * 1024 * 1024;
// The hard limit the deleted pose-transfer route enforced: DWPose runs per-frame, so a long
// clip overloads the extractor. Reject on ingest so the library only ever holds sane clips.
const MAX_DRIVE_SECONDS = 15;
// Persistent home for bounded library clips + thumbnails (ComfyUI output subdir).
const MOTION_SUBFOLDER = "video/motions";

/** GET — the whole Motion Library (newest first). */
export async function GET(request: NextRequest) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  return NextResponse.json({ motions: await listMotions() });
}

/**
 * POST (multipart: "video", optional "label") — ingest a driving clip ONCE into the
 * reusable library. Save raw → reject if too long → BOUND (downscale/trim/fps) into
 * the persistent output dir → first-frame thumbnail → record, kept so a clip is
 * bounded once rather than on every use. 400 for a missing or non-video upload,
 * one over 200 MB, or a clip longer than 15 s. The library's consumer, LTX Pose
 * Transfer, was deleted (2026-08-21) and no page lists or adds motions; the
 * library and its records remain readable and removable here.
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a clip is up to 200 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const form = await request.formData().catch(() => null);
  const file = form?.get("video");
  const label = typeof form?.get("label") === "string" ? String(form.get("label")).slice(0, 120) : "";
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No video uploaded." }, { status: 400 });
  }
  if (!file.type.startsWith("video/") || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Motion clip must be a video file under 200MB." }, { status: 400 });
  }

  const id = randomUUID();
  const rawName = `motion_${id}_raw.mp4`;
  let rawRef: ComfyRef | null = null;
  // Persistent artifacts written BEFORE the DB record — if recording fails we must
  // unlink them ourselves, else they orphan in the output dir with no way to reach them.
  let video: ComfyRef | null = null;
  let thumb: ComfyRef | null = null;
  try {
    rawRef = await saveInputFile(rawName, new Uint8Array(await file.arrayBuffer()));
    const rawSec = await probeClipSeconds(rawRef).catch(() => 0);
    if (rawSec > MAX_DRIVE_SECONDS + 0.5) {
      return NextResponse.json(
        {
          error: `Motion clip is ${Math.round(rawSec)}s. Keep it under ${MAX_DRIVE_SECONDS}s. Pose transfer only needs a short motion reference; a long one overloads the pose extractor.`,
        },
        { status: 400 },
      );
    }
    video = await boundDrivingVideo(inputPath(rawName), `motion_${id}.mp4`, {
      type: "output",
      subfolder: MOTION_SUBFOLDER,
      maxLongEdge: 832,
      maxSeconds: 10,
      maxFps: 24,
    });
    const durationSec = await probeClipSeconds(video).catch(() => Math.min(rawSec, 10));
    thumb = await videoFirstFrame(refToPath(video), MOTION_SUBFOLDER, `motion_${id}.png`).catch(() => null);
    const motion = await createMotion({ label, video, thumb, durationSec });
    return NextResponse.json({ motion });
  } catch (error) {
    // Recording failed after files were written — clean them up (best-effort).
    for (const ref of [video, thumb]) {
      if (ref) await fs.unlink(refToPath(ref)).catch(() => undefined);
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Saving a motion clip failed", error);
    return NextResponse.json({ error: "Failed to save motion." }, { status: 500 });
  } finally {
    // The raw upload was only staging for probe+bound — never keep it around.
    if (rawRef) await removeInputFile(rawRef).catch(() => undefined);
  }
}
