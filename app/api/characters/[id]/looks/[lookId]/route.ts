import { NextResponse, type NextRequest } from "next/server";
import { removeLook, updateLook } from "@/lib/projects/character-store";
import type { CharacterConfig } from "@/lib/projects/types";
import { characterTextError } from "@/lib/projects/character-text";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; lookId: string }> };

/** PATCH — edit a look. Body: { name?, description?, config? }. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id, lookId } = await params;
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    description?: string;
    config?: CharacterConfig;
  } | null;
  const patch: { name?: string; description?: string; config?: CharacterConfig } = {};
  /* Refused past the limit, never cut to it. */
  const tooLong = characterTextError({ name: body?.name, description: body?.description }, "look");
  if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 });
  if (typeof body?.name === "string") patch.name = body.name.trim();
  if (typeof body?.description === "string")
    patch.description = body.description.trim();
  if (body?.config && typeof body.config === "object") patch.config = body.config;
  try {
    return await withLibrarySourceMutationMaintenance(
      `${id}:${lookId}`,
      "Edit character look",
      async () => {
        const character = await updateLook(id, lookId, patch);
        if (!character) {
          return NextResponse.json({ error: "Character or look not found." }, { status: 404 });
        }
        return NextResponse.json({ character });
      },
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/** DELETE — remove a look. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id, lookId } = await params;
  try {
    return await withLibraryDestructiveMaintenance(
      `${id}:${lookId}`,
      "Delete character look",
      async () => {
        const character = await removeLook(id, lookId);
        if (!character) {
          return NextResponse.json({ error: "Character not found." }, { status: 404 });
        }
        return NextResponse.json({ character });
      },
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
