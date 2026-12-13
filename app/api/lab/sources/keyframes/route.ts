import { NextResponse } from "next/server";
import { listProjectsReadOnly } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

const MAX_PROJECTS = 40;

/**
 * GET: the shot keyframes the Lab can start a clip from, newest project
 * first. A read with no migration and no write (listProjectsReadOnly).
 *
 * Only what a picker needs travels: the project's name, each shot's label and
 * its keyframe file. No prompt, cast, place, look or Director note of the
 * shot comes with it, because the Lab binds only pixels from here: choosing
 * one POSTs `{ fromShot }` to /api/lab/inputs, which copies the picture into
 * the Lab's content-addressed store by its own SHA-256.
 *
 * Its own path, beside the tools' `GET /api/lab/sources` (clips, exports and
 * Lab outputs, lib/lab/lab-sources-server.ts): the two Lab branches each built
 * a sources route on 2026-09-26, and this listing keeps its narrower promise
 * (pixels and labels only) rather than riding inside the tools' wider one.
 */
export async function GET() {
  const projects = await listProjectsReadOnly();
  const listed = projects
    .map((project) => ({
      projectId: project.id,
      name: project.name,
      shots: project.shots
        .filter((shot) => shot.keyframe && typeof shot.keyframe.filename === "string" && shot.keyframe.filename.length > 0)
        .map((shot) => ({
          shotId: shot.id,
          label: shot.label,
          keyframe: { filename: shot.keyframe!.filename, subfolder: shot.keyframe!.subfolder ?? "", type: shot.keyframe!.type ?? "output" },
        })),
    }))
    .filter((project) => project.shots.length > 0)
    .slice(0, MAX_PROJECTS);
  return NextResponse.json({ projects: listed }, { headers: { "cache-control": "no-store" } });
}
