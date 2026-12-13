import "server-only";
import { createHash } from "node:crypto";
import type { Project, Shot } from "./types";
import type { TimelineEditMode } from "./timeline-edit";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function shotTimelineEditExpected(shot: Shot, mode?: TimelineEditMode): string {
  return digest({mode:mode ?? null,clip:shot.clip,clipRunId:shot.clipRunId ?? null,edit:shot.clipEdit ?? null});
}
export function projectTimelineEditExpected(project: Project): string {
  return digest({mode:project.timelineEditMode ?? null,fps:project.fps,shots:[...project.shots].sort((a,b)=>a.index-b.index).map(s=>({
    id:s.id,take:shotTimelineEditExpected(s,project.timelineEditMode),duration:s.durationSeconds,audioStart:s.audioStart,audioEnd:s.audioEnd
  }))});
}
