import type { NextRequest } from "next/server";
import { timelineCommandResponse, previewProjectTimelineEdit, enableProjectTimelineEdit, saveProjectBeatGrid } from "@/lib/projects/timeline-edit-server";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string }> };
/**
 * Previews the frame-exact timeline: every shot's frame cut (saved, or the whole take) at the
 * project's frame rate, in shot order. The takes' bytes are verified.
 * Returns `{ projectId, expected, mode, edits, totalSeconds, previousSeconds }`, `previousSeconds` being
 * the length of the cut as it stands. 404 when missing; 409 when the project has no shots or a shot has
 * no selected clip. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  return timelineCommandResponse(() => previewProjectTimelineEdit(projectId));
}
/**
 * Switches the project to frame-exact timeline editing, saving every shot's frame cut at once.
 * Body: `{ action: "enable", expected, edits: [{ shotId, edit }] }`, as the GET returned them. Each take's
 * bytes are verified before and inside the commit.
 * Returns `{ project }`. 400 on an invalid body; 404 when missing; 409 while this project has active
 * generation work or a shot shows an active render, or when anything changed since `expected`.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params, body = await request.json().catch(() => null);
  return timelineCommandResponse(() => enableProjectTimelineEdit(projectId, body));
}
/**
 * Sets or clears the song's typed beat grid.
 * Body: `{ action: "beats", expectedSong, bpm, offsetSeconds }`, `expectedSong` being the attached
 * song's `{ ref, attachedAt }`; `bpm: null` clears the grid.
 * Returns `{ project }`. 400 on an invalid body; 404 when missing; 409 while this project has active generation work,
 * or when the song changed since `expectedSong`; 422 when `bpm` is outside 20–400 or the first beat is outside the song.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params, body = await request.json().catch(() => null);
  return timelineCommandResponse(() => saveProjectBeatGrid(projectId, body));
}
