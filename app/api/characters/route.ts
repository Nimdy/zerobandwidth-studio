import { NextResponse, type NextRequest } from "next/server";
import { createCharacter, listCharacters } from "@/lib/projects/character-store";
import { characterTextError } from "@/lib/projects/character-text";
import type { CharacterConfig } from "@/lib/projects/types";

export const dynamic = "force-dynamic";

/**
 * Lists every library character, most recently updated first, as `{ characters }`. Writes nothing.
 */
export async function GET() {
  return NextResponse.json({ characters: await listCharacters() });
}

/**
 * Creates a library character.
 * Body: optional `name`, `description` and `config`. Both texts may be empty, because create-from-photo attaches
 * the picture in a later call; an empty name is stored as "Untitled character".
 * 400 when the name or description is over its limit (nothing is cut). Returns `{ character }`.
 * Writes the character library; selects no Source Artifact and queues no work.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    description?: string;
    config?: CharacterConfig;
  } | null;
  const name = (body?.name ?? "").trim();
  const description = body?.description?.trim() ?? "";
  /* Refused past the limit with the limit named, the same rule the edit route applies. */
  const tooLong = characterTextError({ name, description });
  if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 });
  // Neither name NOR description is required: create-from-photo attaches the photo in a
  // SEPARATE call right after this, so at create time both are legitimately empty — the
  // uploaded front remains managed inventory until the user explicitly selects and hashes
  // a Source Artifact. Auto-describe can then fill the fields from that selected source. An
  // empty name defaults to "Untitled character" in the store. (Blocking here was a dead-end
  // for the UI's photo-only flow.)
  const character = await createCharacter({ name, description, config: body?.config });
  return NextResponse.json({ character });
}
