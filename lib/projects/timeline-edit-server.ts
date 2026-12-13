import "server-only";
import { NextResponse } from "next/server";
import { getProject, commitShotTimelineEdit, commitProjectTimelineEdits, commitProjectBeatGrid } from "./store";
import { projectTimelineEditExpected, shotTimelineEditExpected } from "./timeline-edit-authority";
import { shotSongSlices } from "./project-song";
import { createWholeTakeTimelineEdit, parseTimelineEdit, planEditedTimeline, timelineEditMatchesTake, type TimelineEdit } from "./timeline-edit";
import { probeTimelineEditSource, verifyTimelineEditSource, verifyTimelineEditBytes } from "./timeline-edit-media";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance, withShotSourceMutationMaintenance } from "./destructive-admission";
import type { Project, Shot } from "./types";
import { refusalText } from "@/lib/server/refusal-text";

class TimelineCommandError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
async function requireProject(id: string): Promise<Project> {
  const project = await getProject(id);
  if (!project) throw new TimelineCommandError("Project not found.", 404);
  return project;
}
function requireShot(project: Project, id: string): Shot {
  const shot = project.shots.find(s => s.id === id);
  if (!shot) throw new TimelineCommandError("Shot not found.", 404);
  return shot;
}
function frameRate(project: Project): number {
  return project.timelineEditMode?.fps ?? Math.max(1, Math.min(60, Math.round(project.fps) || 24));
}
async function verifiedEdit(shot: Shot, fps: number) {
  if (!shot.clip) throw new TimelineCommandError(`“${shot.label}” needs a selected clip before editing the cut.`, 409);
  const existing = parseTimelineEdit(shot.clipEdit);
  if (existing && existing.outputFps === fps && timelineEditMatchesTake(existing, shot.clip, shot.clipRunId)) {
    await verifyTimelineEditSource(existing);
    return existing;
  }
  return createWholeTakeTimelineEdit(await probeTimelineEditSource(shot.clip, shot.clipRunId), fps);
}
function committed(result: Awaited<ReturnType<typeof commitShotTimelineEdit>>) {
  if (result.outcome === "saved") return NextResponse.json({ project: result.project });
  throw new TimelineCommandError(result.outcome === "missing" ? "Project or shot not found." : result.outcome === "busy"
    ? "Wait for this shot's active work to finish." : "The selected take or cut changed. Reload the edit before saving.", result.outcome === "missing" ? 404 : 409);
}
function bodyRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TimelineCommandError("Invalid timeline command.", 400);
  return value as Record<string, unknown>;
}
export async function timelineCommandResponse(run: () => Promise<Response>): Promise<Response> {
  try { return await run(); }
  catch (error) {
    const status = error instanceof TimelineCommandError ? error.status : error instanceof DestructiveMaintenanceBusyError ? 409 : 422;
    /* A refusal from the timeline's owners keeps its words (TimelineEditMediaError, TimelineEditPlanError, ...); an
       unexpected failure's text can name host paths, so it goes to the server log (P0 #18). */
    return NextResponse.json({ error: refusalText(error, "Timeline command failed.", "A timeline edit command failed") }, { status });
  }
}
export async function previewProjectTimelineEdit(projectId: string): Promise<Response> {
  const project = await requireProject(projectId);
  const expected = projectTimelineEditExpected(project);
  const mode = { version: 1 as const, fps: frameRate(project) };
  const ordered = [...project.shots].sort((a,b) => a.index-b.index);
  if (!ordered.length) throw new TimelineCommandError("Add and animate a shot before editing the cut.", 409);
  const edits: { shotId: string; edit: TimelineEdit }[] = [];
  for (const shot of ordered) edits.push({ shotId: shot.id, edit: await verifiedEdit(shot, mode.fps) });
  const plan = planEditedTimeline(ordered.map((shot, i) => ({ ...shot, clipEdit: edits[i].edit })), mode);
  /* The same running-cursor rule the timeline draws, and now the same code:
   * `shotSongSlices` is where it lives, so the render lane cuts to the seconds
   * this preview reports. */
  const previousSeconds = shotSongSlices(ordered).at(-1)?.end ?? 0;
  return NextResponse.json({ projectId, expected, mode, edits, totalSeconds: plan.at(-1)!.endFrame / mode.fps, previousSeconds });
}
export async function enableProjectTimelineEdit(projectId: string, value: unknown): Promise<Response> {
  const body = bodyRecord(value);
  if (body.action !== "enable" || typeof body.expected !== "string" || !Array.isArray(body.edits)) throw new TimelineCommandError("Invalid timeline conversion.", 400);
  const edits = body.edits.map(value => { const row = bodyRecord(value), edit = parseTimelineEdit(row.edit);
    if (typeof row.shotId !== "string" || !edit) throw new TimelineCommandError("Invalid take selection.", 400);
    return { shotId: row.shotId, edit };
  });
  return withProjectTimelineMutationMaintenance(projectId, async () => {
    const project = await requireProject(projectId);
    for (const row of edits) await verifyTimelineEditSource(row.edit);
    return committed(await commitProjectTimelineEdits(projectId, body.expected as string, edits, { version: 1, fps: frameRate(project) },
      async () => { for (const row of edits) await verifyTimelineEditBytes(row.edit); }));
  });
}
export async function previewShotTimelineEdit(projectId: string, shotId: string): Promise<Response> {
  const project = await requireProject(projectId), shot = requireShot(project, shotId);
  return NextResponse.json({ edit: await verifiedEdit(shot, frameRate(project)), expected: shotTimelineEditExpected(shot, project.timelineEditMode) });
}
export async function saveShotTimelineEdit(projectId: string, shotId: string, value: unknown): Promise<Response> {
  const body = bodyRecord(value), edit = parseTimelineEdit(body.edit);
  if (!edit || typeof body.expected !== "string") throw new TimelineCommandError("Invalid timeline edit.", 400);
  return withShotSourceMutationMaintenance(projectId, shotId, "Edit selected take frames", async () => {
    const current = await requireProject(projectId), shot = requireShot(current, shotId);
    if (shotTimelineEditExpected(shot, current.timelineEditMode) !== body.expected) throw new TimelineCommandError("The selected take or edit changed. Reload before saving.", 409);
    await verifyTimelineEditSource(edit);
    return committed(await commitShotTimelineEdit(projectId, shotId, body.expected as string, edit, () => verifyTimelineEditBytes(edit)));
  });
}
export async function saveProjectBeatGrid(projectId: string, value: unknown): Promise<Response> {
  const body = bodyRecord(value);
  if (body.action !== "beats" || !body.expectedSong || (body.bpm !== null && typeof body.bpm !== "number")
    || body.bpm !== null && typeof body.offsetSeconds !== "number") throw new TimelineCommandError("Enter a tempo and first beat position.", 400);
  /* The typed grid is one of the beats `projectBeatTimes` hands a queued Scene Builder shot plan, so it waits for this
   * project's admitted work, as the conversion above and the beat cut do. */
  return withProjectTimelineMutationMaintenance(projectId, async () => committed(await commitProjectBeatGrid(projectId,
    body.expectedSong as Parameters<typeof commitProjectBeatGrid>[1],
    body.bpm === null ? null : { version: 1, bpm: body.bpm as number, offsetSeconds: body.offsetSeconds as number })));
}
