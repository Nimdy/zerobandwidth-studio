import { NextResponse, type NextRequest } from "next/server";
import { setSceneLook } from "@/lib/projects/store";
import { getCharacter } from "@/lib/projects/character-store";
import { badRef } from "@/lib/projects/validate";
import type { Project } from "@/lib/projects/types";
import {
  DestructiveMaintenanceBusyError,
  withProjectSourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Assign a character look (wardrobe) to one scene (overrides the base
 * character for that scene's shots). Body:
 *   { sceneNumber, characterId, lookId } to set, or
 *   { sceneNumber, lookId: null } to clear.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    sceneNumber?: number;
    characterId?: string;
    lookId?: string | null;
  } | null;
  if (typeof body?.sceneNumber !== "number") {
    return NextResponse.json({ error: "sceneNumber is required." }, { status: 400 });
  }
  const sceneNumber = body.sceneNumber;

  try {
    return await withProjectSourceMutationMaintenance(
      projectId,
      "Assign scene character look",
      async () => {
        let snapshot: NonNullable<Project["sceneLooks"]>[string] | null = null;
        if (body.lookId) {
          if (!body.characterId) {
            return NextResponse.json({ error: "characterId is required to set a look." }, { status: 400 });
          }
          const character = await getCharacter(body.characterId);
          if (!character) {
            return NextResponse.json({ error: "Character not found in library." }, { status: 404 });
          }
          const look = character.looks?.find((l) => l.id === body.lookId);
          if (!look) {
            return NextResponse.json({ error: "Look not found on that character." }, { status: 404 });
          }
          if (badRef(look.image)) {
            return NextResponse.json({ error: "That look's image path is invalid." }, { status: 400 });
          }
          snapshot = {
            characterId: character.id,
            lookId: look.id,
            name: look.name,
            description: look.description,
            image: look.image,
          };
        }

        const project = await setSceneLook(projectId, sceneNumber, snapshot);
        if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
        return NextResponse.json({ project });
      },
    );
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
