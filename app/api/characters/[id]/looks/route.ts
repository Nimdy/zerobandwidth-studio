import { NextResponse, type NextRequest } from "next/server";
import { addLook, getCharacter } from "@/lib/projects/character-store";
import type { CharacterConfig } from "@/lib/projects/types";
import { characterTextError } from "@/lib/projects/character-text";
import {
  DestructiveMaintenanceBusyError,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST — add a look (wardrobe variant) to a character. Body: { name, description, config? }. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    description?: string;
    config?: CharacterConfig;
  } | null;
  const description = body?.description?.trim();
  if (!description) {
    return NextResponse.json({ error: "Describe or build the look first." }, { status: 400 });
  }
  /* Refused past the limit, never cut to it. */
  const tooLong = characterTextError({ name: body?.name, description }, "look");
  if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 });
  try {
    return await withLibrarySourceMutationMaintenance(id, "Add character look", async () => {
      const character = await getCharacter(id);
      if (!character) {
        return NextResponse.json({ error: "Character not found." }, { status: 404 });
      }
      const updated = await addLook(id, {
        name: typeof body?.name === "string" ? body.name : "",
        description,
        config: body?.config && typeof body.config === "object" ? body.config : undefined,
      });
      return NextResponse.json({ character: updated });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
