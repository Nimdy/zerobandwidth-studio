import { NextResponse } from "next/server";
import { listLabCharacterReferences } from "@/lib/projects/character-lab-picture-server";

export const dynamic = "force-dynamic";

/**
 * GET: every character's OWN pictures, any of headshot, front, body, side and
 * back (its identity Source Artifact, a reviewed adoption, or the artist's
 * upload, each named by `authority`), and each Look's adopted or uploaded
 * picture (`view: "look"`, with `lookId` and `lookName`), by file and SHA-256
 * (recorded, or read now for an upload), for the R&D Lab's pickers and a
 * Training Set's "Add her Canvas pictures". The route's name predates uploads:
 * it lists more than adoptions. The names are for the picker; no description
 * or config travels. A read of the library. Handing one to the Lab is
 * `POST /api/characters/[id]/lab-input`, which copies its bytes into the Lab's
 * input store after re-hashing them.
 */
export async function GET() {
  return NextResponse.json({ characters: await listLabCharacterReferences() }, { headers: { "cache-control": "no-store" } });
}
