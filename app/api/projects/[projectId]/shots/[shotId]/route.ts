import { NextResponse, type NextRequest } from "next/server";
import { CastPolicyError } from "@/lib/projects/cast-policy";
import { deleteShot, getProject, LtxPackageHardwareError, ShotVoiceLineLaneError, StillEngineHardwareError, updateShot } from "@/lib/projects/store";
import { pickShotEdit } from "@/lib/projects/contracts";
import { validateShotPatch } from "@/lib/projects/validate";
import {
  DestructiveMaintenanceBusyError,
  withShotDestructiveMaintenance,
  withShotSourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { CharacterSourceAuthorityError } from "@/lib/projects/character-source-server";
import { directorOwnedShotFields } from "@/lib/projects/planning/director-motion";
import { storyboardPanelArtistEdited } from "@/lib/projects/planning/compose-panel";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * Edit a shot's CONFIG fields. Render bookkeeping (status/stage/keyframe/clip/
 * output/promptId/error) is stripped here — it transitions only via the render/
 * status routes or the approve/keyframe command routes, so a browser can't
 * fabricate an impossible render state.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  const patch = pickShotEdit(body); // drop any render-state fields
  const invalid = validateShotPatch(patch);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400 });
  }
  /*
   * A DIRECTOR SHOT'S MOTION, LENGTH AND LANE ARE THE PLAN'S (design §7.7, S29). The
   * build writes them from the panel's plan and the refresh holds the shot to
   * it, so a direct write here would read stale on every refresh, be flipped
   * back by it, and stale the clip through the snapshot drift check. Refused
   * by name; a panel whose words a person edited is theirs again and takes it.
   */
  const current = await getProject(projectId);
  const shotNow = current?.shots.find((candidate) => candidate.id === shotId);
  if (current && shotNow) {
    const owned = directorOwnedShotFields({
      shot: shotNow,
      panels: current.storyboardBoard?.panels ?? [],
      patch,
      artistEdited: storyboardPanelArtistEdited,
    });
    if (owned.length > 0) {
      return NextResponse.json(
        {
          error: `This shot's ${owned.join(" and ")} ${owned.length === 1 ? "is" : "are"} planned by the Director from its board panel. `
            + "Change the panel's plan (or edit the panel's words, which makes it yours) and refresh the shots from the board.",
          directorOwned: owned,
        },
        { status: 409 },
      );
    }
  }
  try {
    return await withShotSourceMutationMaintenance(
      projectId,
      shotId,
      "Edit shot configuration",
      async () => {
        const shot = await updateShot(projectId, shotId, patch);
        if (!shot) {
          return NextResponse.json({ error: "Shot not found." }, { status: 404 });
        }
        /*
         * The PROJECT comes back too, because a shot patch can change
         * project-level state and the client cannot know that from the shot.
         *
         * Casting a character freezes a descriptor into `project.castDescriptors`
         * — name, description, and the hash-bound source artifact
         * (`store.ts:3881-3906`). This route returned only `{ shot }`, so the
         * client kept a stale project and the cast chip rendered its fallback
         * name, "Unbound cast", beside a "snapshot source unbound" badge, for a
         * character that was correctly cast and correctly hash-bound. The data
         * was right and only the screen was wrong, which is the worst way to be
         * wrong: it reads as a broken binding.
         *
         * Returned on every shot patch rather than only on a cast, because a
         * rule about WHICH patches touch project state is one more thing to keep
         * in sync with the store — and the store is where that coupling lives.
         */
        const project = await getProject(projectId);
        return NextResponse.json({ shot, ...(project ? { project } : {}) });
      },
    );
  } catch (error) {
    if (error instanceof CastPolicyError) {
      /*
       * The piece declared it holds no people, or a second cast member was
       * requested for one shot. `assertProjectAllowsCast` writes a message that
       * names the conflict AND a way forward, so it is projected verbatim.
       *
       * Added 2026-08-21 after a live probe: the guard fired correctly and the
       * cast was NOT applied, but with no arm here the error reached Next's
       * default handler and the producer got a bare HTTP 500 with an empty
       * body. A refusal a producer cannot read is indistinguishable from a bug.
       */
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof CharacterSourceAuthorityError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof LtxPackageHardwareError || error instanceof StillEngineHardwareError || error instanceof ShotVoiceLineLaneError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        { error: error.message, activeShotIds: error.activeShotIds },
        { status: 409 },
      );
    }
    throw error;
  }
}

/**
 * Deletes one shot from the project record. Its media files are not removed.
 * Runs under the shot destructive-maintenance fence: refused (409, with `activeShotIds`) while a job for
 * this shot or a render batch for the project is active, an effect render on it is running, the shared
 * heavy-work slot is held, ComfyUI's queue is not empty, or the shot still shows an active render.
 * Returns `{ ok: true }`; 404 when the project or shot is missing.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  try {
    return await withShotDestructiveMaintenance(
      projectId,
      shotId,
      "Delete shot",
      async () => {
        const deletion = await deleteShot(projectId, shotId);
        if (deletion.outcome === "busy") {
          return NextResponse.json(
            { error: "Stop the active render before deleting this shot." },
            { status: 409 },
          );
        }
        if (deletion.outcome === "not-found") {
          return NextResponse.json({ error: "Shot not found." }, { status: 404 });
        }
        return NextResponse.json({ ok: true });
      },
    );
  } catch (error) {
    if (error instanceof CastPolicyError) {
      /*
       * The piece declared it holds no people, or a second cast member was
       * requested for one shot. `assertProjectAllowsCast` writes a message that
       * names the conflict AND a way forward, so it is projected verbatim.
       *
       * Added 2026-08-21 after a live probe: the guard fired correctly and the
       * cast was NOT applied, but with no arm here the error reached Next's
       * default handler and the producer got a bare HTTP 500 with an empty
       * body. A refusal a producer cannot read is indistinguishable from a bug.
       */
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        { error: error.message, activeShotIds: error.activeShotIds },
        { status: 409 },
      );
    }
    throw error;
  }
}
