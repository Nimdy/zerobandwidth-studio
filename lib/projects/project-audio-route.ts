import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  DestructiveMaintenanceBusyError,
  withProjectSourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { PROJECT_SONG_MAX_BYTES, type ProjectAudioSlot } from "@/lib/projects/project-song";
import {
  attachProjectSongFromRadio,
  attachProjectSongFromUpload,
  detachProjectSong,
  type ProjectSongAttachOutcome,
} from "@/lib/projects/project-song-server";
import type { Project } from "@/lib/projects/types";

/**
 * ONE SET OF HANDLERS for the two audio slots. `/song` and `/voiceover` are the
 * same route body with a different slot: a multipart upload or a radio-shelf
 * name in, a measured file under the project, the project back. Written once
 * so the two cannot drift -- the second copy of an upload handler is how the
 * size cap, the refusal wording and the maintenance fence come apart.
 */
const TOO_LARGE = `A track must be under ${PROJECT_SONG_MAX_BYTES / (1024 * 1024)}MB.`;

export function respondToAudioSlot(
  result:
    | ProjectSongAttachOutcome
    | { outcome: "detached" | "saved"; project: Project }
    | { outcome: "not-found"; reason: string },
) {
  switch (result.outcome) {
    case "attached":
      return NextResponse.json({ project: result.project }, { status: 201 });
    case "detached":
    case "saved":
      return NextResponse.json({ project: result.project });
    case "not-found":
      return NextResponse.json({ error: result.reason }, { status: 404 });
    case "refused":
      return NextResponse.json({ error: result.reason }, { status: 400 });
  }
}

export function busyOrThrow(error: unknown) {
  if (error instanceof DestructiveMaintenanceBusyError) {
    return NextResponse.json(
      { error: error.message, activeShotIds: error.activeShotIds, activeJobs: error.activeJobs },
      { status: 409 },
    );
  }
  throw error;
}

/**
 * POST — attach the slot's track. Two bodies:
 *
 *   multipart/form-data with an `audio` file   the producer's own file
 *   application/json `{ radio: "<file>" }`      a track from the local radio shelf
 *
 * Copied under the project and MEASURED by ffmpeg before anything is stored;
 * an undecodable file is refused and the copy removed. CPU only.
 */
export async function attachAudioSlot(request: NextRequest, projectId: string, slot: ProjectAudioSlot) {
  const contentType = request.headers.get("content-type") ?? "";
  let run: () => Promise<ProjectSongAttachOutcome>;
  if (contentType.includes("multipart/form-data")) {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > PROJECT_SONG_MAX_BYTES + 64 * 1024) {
      return NextResponse.json({ error: TOO_LARGE }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("audio");
    if (!(file instanceof File)) return NextResponse.json({ error: "No audio uploaded." }, { status: 400 });
    if (file.size > PROJECT_SONG_MAX_BYTES) return NextResponse.json({ error: TOO_LARGE }, { status: 413 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    run = () => attachProjectSongFromUpload(projectId, { name: file.name, bytes }, undefined, slot);
  } else {
    const body = (await request.json().catch(() => null)) as { radio?: unknown } | null;
    if (!body || typeof body !== "object" || typeof body.radio !== "string") {
      return NextResponse.json(
        { error: 'Send a multipart "audio" file, or JSON { radio: "<file on the radio shelf>" }.' },
        { status: 400 },
      );
    }
    const radio = body.radio;
    run = () => attachProjectSongFromRadio(projectId, radio, undefined, slot);
  }
  try {
    return await withProjectSourceMutationMaintenance(
      projectId,
      `Attach the project ${slot}`,
      async () => respondToAudioSlot(await run()),
    );
  } catch (error) {
    return busyOrThrow(error);
  }
}

/** DELETE — detach the slot's track and remove the project's copy of the file. */
export async function detachAudioSlot(projectId: string, slot: ProjectAudioSlot) {
  try {
    return await withProjectSourceMutationMaintenance(
      projectId,
      `Detach the project ${slot}`,
      async () => respondToAudioSlot(await detachProjectSong(projectId, undefined, slot)),
    );
  } catch (error) {
    return busyOrThrow(error);
  }
}
