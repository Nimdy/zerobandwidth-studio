import { NextResponse, type NextRequest } from "next/server";
import {
  getCharacter,
  updateCharacter,
} from "@/lib/projects/character-store";
import { decodeCharacterPose } from "@/lib/projects/pose-presets";
import { characterTextError } from "@/lib/projects/character-text";
import { parseCharacterCastForm } from "@/lib/projects/character-cast-form";
import { retireCharacterSource } from "@/lib/projects/legacy-character-retirement-server";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Returns one library character as `{ character }`. 404 for an unknown character. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const character = await getCharacter(id);
  if (!character) {
    return NextResponse.json({ error: "Character not found." }, { status: 404 });
  }
  return NextResponse.json({ character });
}

/**
 * Edits a library character.
 * Body (each field optional): `name`, `description`, `config`, `castForm` (null clears it) and `pose` (null clears
 * it; anything else must decode to a valid skeleton).
 * 400 for text over its limit, a malformed `castForm` or an invalid `pose`; 404 for an unknown character; 409
 * while any job in the job ledger is active, since a render may be binding this character's bytes.
 * Writes the character and moves its revision (`updatedAt`) only when a field changed: a PATCH that leaves every field
 * as it was writes nothing and keeps the revision, so pending Director commands and candidate proofs stay current.
 * Returns `{ character }`.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    description?: string;
    config?: import("@/lib/projects/types").CharacterConfig;
    pose?: unknown;
    castForm?: unknown;
  } | null;
  const patch: {
    name?: string;
    description?: string;
    config?: import("@/lib/projects/types").CharacterConfig;
    pose?: import("@/lib/projects/types").CharacterPose;
    castForm?: import("@/lib/projects/types").CharacterCastFormV1 | null;
  } = {};
  /*
   * REFUSED, NOT CUT. This sliced the description to 2,000 characters
   * and the name to 80 and answered 200, so a longer paste saved its start
   * and said nothing.
   */
  const tooLong = characterTextError({ name: body?.name, description: body?.description });
  if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 });
  if (typeof body?.name === "string") patch.name = body.name.trim();
  if (typeof body?.description === "string")
    patch.description = body.description.trim();
  if (body?.config && typeof body.config === "object") patch.config = body.config;
  /*
   * WHAT THE CHARACTER IS, FOR CASTING (2026-09-24): the Director's look pass
   * casts by form, and only a form the artist recorded here. Refused whole
   * when malformed, never cut; null clears it.
   */
  if (body?.castForm !== undefined) {
    const castForm = parseCharacterCastForm(body.castForm);
    if (!castForm.ok) return NextResponse.json({ error: castForm.error }, { status: 400 });
    patch.castForm = castForm.value;
  }
  if (body?.pose !== undefined) {
    // null clears the pose; anything else must decode to a valid skeleton so a
    // bad client can't persist joints the render path would choke on.
    if (body.pose === null) {
      patch.pose = undefined;
    } else {
      const pose = decodeCharacterPose(body.pose);
      if (!pose) {
        return NextResponse.json({ error: "Invalid pose payload." }, { status: 400 });
      }
      patch.pose = pose;
    }
  }
  try {
    return await withLibrarySourceMutationMaintenance(id, "Edit character", async () => {
      const character = await updateCharacter(id, patch);
      if (!character) {
        return NextResponse.json({ error: "Character not found." }, { status: 404 });
      }
      return NextResponse.json({ character });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/**
 * Deletes a library character that nothing holds.
 * 409 when it is cast in a project, owns voice takes, or has retained managed-reference evidence (the answer names
 * which, with `projectIds`, `voiceIds` and `managedReferenceEvidence`); 409 while any job is active or ComfyUI's
 * queue is busy or unreadable; 404 for an unknown character.
 * Holds the shared heavy-GPU maintenance slot while it runs. Removes the record and, unless retained evidence
 * still describes them, its library files. Returns `{ ok: true, swept }` (`swept` is always zeros now).
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try {
    return await withLibraryDestructiveMaintenance(id, "Delete character", async () => {
      const result = await retireCharacterSource(id);
      if (result.outcome === "blocked") {
        /*
         * Name what is ACTUALLY holding this character.
         *
         * The message used to list all three causes every time -- "frozen
         * project snapshots, voice assets, or immutable managed-reference
         * evidence" -- so a producer blocked by one of them was told to go
         * looking through the other two. It read as a wall rather than a task,
         * and the instruction it gave ("remove every project assignment and
         * voice take first") was simply wrong whenever the blocker was
         * evidence, which cannot be removed at all.
         */
        const reasons: string[] = [];
        if (result.projectIds.length > 0) {
          reasons.push(
            `it is cast in ${result.projectIds.length} project${result.projectIds.length === 1 ? "" : "s"}: remove those assignments first`,
          );
        }
        if (result.voiceIds.length > 0) {
          reasons.push(
            `it owns ${result.voiceIds.length} voice take${result.voiceIds.length === 1 ? "" : "s"}: delete those first`,
          );
        }
        for (const { kind, count } of result.managedReferenceEvidence) {
          reasons.push(
            `${count} ${kind} record${count === 1 ? "" : "s"} of work that was actually done, which is retained and cannot be deleted`,
          );
        }
        return NextResponse.json(
          {
            error: `This character cannot be deleted: ${reasons.join("; ")}.`,
            projectIds: result.projectIds,
            voiceIds: result.voiceIds,
            managedReferenceEvidence: result.managedReferenceEvidence,
          },
          { status: 409 },
        );
      }
      if (result.outcome === "not-found") {
        return NextResponse.json({ error: "Character not found." }, { status: 404 });
      }
      return NextResponse.json({ ok: true, swept: result.swept });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
