import { renderTimelineEditClip } from "./timeline-edit-render";
import { probeTimelineEditSource, verifyTimelineEditBytes } from "./timeline-edit-media";
import "server-only";
import { randomUUID } from "node:crypto";
import { enhanceClipVideo, stitchProject } from "@/lib/comfy/ffmpeg";
import { logActivity } from "@/lib/projects/activity";
import { bridgeClipLandingChange } from "@/lib/continuity/plan";
import { ExportSourceError, projectExportSource, projectExportSourceMatches, type ExportOptions, type ProjectExportSource } from "@/lib/projects/export-source";
import { TimelineEditPlanError } from "@/lib/projects/timeline-edit";
import { getProject, setProjectFinalCut } from "@/lib/projects/store";
import { emitTrace } from "@/lib/trace/runtime";
import type { ComfyRef } from "@/lib/projects/types";

export { ENHANCE_FPS, ENHANCE_FPS_MAX, type ExportOptions } from "@/lib/projects/export-source";

export class ExportError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "ExportError";
    this.status = status;
  }
}

/** Trusted server context; manual callers keep the existing two-argument API. */
export interface BoundProjectExport {
  readonly expectedSource: ProjectExportSource;
  readonly exportId: string;
  /** A disconnected pending request may observe publication, never start another encode. */
  readonly observeOnly?: boolean;
}

/**
 * Assemble a project's rendered clips (+ song when present) into the final MP4.
 * Shared by the export route and the auto-produce batch. Long-running (ffmpeg).
 */
export async function exportProject(
  projectId: string,
  opts: ExportOptions = {},
  bound?: BoundProjectExport,
): Promise<{ ref: ComfyRef; clipCount: number }> {
  const project = await getProject(projectId);
  if (!project) throw new ExportError("Project not found.", 404);

  if (bound) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(bound.exportId)
      || JSON.stringify(opts) !== JSON.stringify(bound.expectedSource.options)) throw new ExportError("The exact cut and server-reserved export identity are required.", 409);
    const published = project.finalCut;
    const current = projectExportSource(project, opts);
    if (published?.ref.subfolder === `export/${project.slug}/${bound.exportId}`
      && JSON.stringify(current.plan) === JSON.stringify(bound.expectedSource.plan)) {
      await probeTimelineEditSource(published.ref, null);
      return { ref: published.ref, clipCount: published.clipCount };
    }
    if (bound.observeOnly) throw new ExportError("This recorded export has not published this exact cut. It will not encode again during reconnect recovery.", 409);
    if (!projectExportSourceMatches(project, bound.expectedSource)) throw new ExportError("The cut changed after its conversation review. Review the current cut before exporting.", 409);
  }

  let source;
  try { source = projectExportSource(project, opts); }
  catch (error) {
    if (error instanceof ExportSourceError || error instanceof TimelineEditPlanError) throw new ExportError(error.message, 409);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading the cut's export source failed", error);
    throw new ExportError("The cut is not ready to export.", 409);
  }
  const plan = source.plan;
  let clips = plan.clips;
  if (clips.length === 0) {
    throw new ExportError("No rendered clips yet. Animate some shots first.", 400);
  }
  const exportId = bound?.exportId ?? randomUUID();

  if (plan.editMode) {
    const prepared: typeof clips = [];
    for (let i = 0; i < clips.length; i++) {
      const edit = clips[i].edit!;
      const ref = await renderTimelineEditClip(edit, project.slug, exportId, i);
      prepared.push({ ...clips[i], ref });
    }
    clips = prepared;
  }
  const enhanceFps = plan.fps;
  if (plan.enhanced) {
    emitTrace({
      source: "export",
      kind: "export.enhance",
      message: `Finishing pass started · ${clips.length} clips to ${enhanceFps}fps`,
      projectId,
      path: ["next-api", "ffmpeg", "output"],
      meta: { clipCount: clips.length, enhanceFps },
    });
    await logActivity(
      project.id,
      "export",
      `Finishing pass · interpolating ${clips.length} clips to ${enhanceFps}fps`,
    );
    const enhanced: typeof clips = [];
    for (let i = 0; i < clips.length; i += 1) {
      const ref = await enhanceClipVideo(
        clips[i].ref,
        `export/${project.slug}/${exportId}/enhanced`,
        `clip-${i}-${clips[i].ref.filename.replace(/[^a-z0-9._-]/gi, "")}`,
        enhanceFps,
        /* Only the stitch below reads this file: lossless on a DGX Spark opted in with COCKPIT_ENCODE_PROFILE=spark-master. */
        { purpose: "stitch-intermediate" },
      );
      enhanced.push({ ...clips[i], ref });
    }
    clips = enhanced;
  }

  const { ref, timeline } = await stitchProject({
    exportId,
    clips,
    // The project song is authoritative when there is one (`stitchProject`
    // maps it and -shortest cuts the master at the video); without one every
    // clip keeps its own joint audio.
    audio: plan.audio,
    ambienceGain: plan.ambienceGain,
    // The narration, over everything, with the bed ducked under it.
    voiceover: plan.voiceover,
    aspect: plan.aspect,
    fps: plan.fps,
    slug: project.slug,
    crossfade: plan.crossfade,
    ...(plan.editMode ? { exactFrameCut: true } : {}),
  });
  emitTrace({
    source: "export",
    kind: "export.stitch",
    level: "good",
    message: `Stitched final cut · ${timeline.length} clips`,
    projectId,
    path: ["ffmpeg", "output", "store"],
    meta: { clipCount: timeline.length, enhanced: plan.enhanced },
  });
  /*
   * A kept bridge clip whose landing still changed after it was kept ends on a
   * picture the cut no longer holds (`bridgeClipLandingChange`). The master is
   * made as asked, and says which: the render batch and the clips verb take
   * such a shot again, and its readiness names it.
   */
  const exported = new Set(clips.map((clip) => clip.shotId));
  const staleBridges = project.shots.filter((shot) => exported.has(shot.id) && bridgeClipLandingChange(project, shot) !== null);
  if (staleBridges.length > 0) {
    await logActivity(
      project.id,
      "export",
      `⚠ ${staleBridges.length} bridge clip${staleBridges.length === 1 ? " ends" : "s end"} on a still the next shot no longer opens on: ${staleBridges.map((shot) => shot.label).join(", ")}. Render ${staleBridges.length === 1 ? "it" : "them"} again.`,
      "warn",
    );
  }
  if (timeline.length < clips.length) {
    await logActivity(
      project.id,
      "export",
      `⚠ ${clips.length - timeline.length} clip file(s) missing on disk, skipped in the master.`,
      "warn",
    );
  }
  if (plan.editMode) for (const clip of plan.clips) await verifyTimelineEditBytes(clip.edit!);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const adopted = await setProjectFinalCut(project.id, {
    ref,
    enhanced: plan.enhanced,
    // The fps this master was ACTUALLY interpolated to, so the card can stop
    // hard-coding the default.
    ...(plan.enhanced ? { enhancedFps: enhanceFps } : {}),
    clipCount: timeline.length,
    // The frozen seek map: where each shot's clip actually sits in this master.
    timeline: timeline.map((t) => ({
      shotId: clips[t.inputIndex].shotId,
      start: plan.editMode ? t.start : round2(t.start),
      seconds: plan.editMode ? t.seconds : round2(t.seconds),
      ...(plan.editMode ? { edit: plan.clips[t.inputIndex].edit, fps: plan.fps,
        startFrame: Math.round(t.start * plan.fps), frameCount: Math.round(t.seconds * plan.fps) } : {}),
    })),
  }, source);
  if (adopted.outcome !== "saved") {
    throw new ExportError(
      adopted.outcome === "missing"
        ? "The project was deleted while the export was encoding. The completed file was not adopted."
        : "The cut changed while the export was encoding. The completed file was not adopted; export the current cut again.",
      adopted.outcome === "missing" ? 404 : 409,
    );
  }
  await logActivity(
    project.id,
    "export",
    `Final cut exported · ${timeline.length} clips${plan.enhanced ? ` · enhanced ${enhanceFps}fps` : ""} · ${ref.filename}`,
    "good",
  );
  // The published master is what the Director's movie review reads (2026-11-22). The hook decides whether to ask for
  // it (the Spark only, once per source) and never throws; it hashes every source, so it is not awaited here.
  void import("@/lib/director/quality-review-server")
    .then((owner) => owner.queueDirectorQualityReviewAfterExport(project.id, ref))
    .catch((error) => console.error("[export] the master's quality review could not be asked for:", error));
  return { ref, clipCount: timeline.length };
}
