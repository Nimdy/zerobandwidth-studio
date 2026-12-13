import type { NextRequest } from "next/server";
import { timelineCommandResponse, previewShotTimelineEdit, saveShotTimelineEdit } from "@/lib/projects/timeline-edit-server";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string; shotId: string }> };
/**
 * Returns the shot's frame cut of its selected take: the saved one when it still matches the take and
 * frame rate, else a whole-take cut probed from the file. The take's bytes are verified.
 * Returns `{ edit, expected }`, `expected` being what a save must send. 404 when the project or shot is
 * missing; 409 when the shot has no selected clip; 422 when the take cannot be verified. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  return timelineCommandResponse(() => previewShotTimelineEdit(projectId, shotId));
}
/**
 * Saves the shot's frame cut of its selected take (which frames play, and any hold).
 * Body: `{ edit, expected }`, `expected` from the GET. The take's bytes are verified before and inside
 * the commit. Runs under the shot source-mutation fence.
 * Returns `{ project }`. 400 on an invalid edit; 404 when missing; 409 while a job for this shot or a
 * render batch for the project is active, or when the take or cut changed since `expected`.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params, body = await request.json().catch(() => null);
  return timelineCommandResponse(() => saveShotTimelineEdit(projectId, shotId, body));
}
