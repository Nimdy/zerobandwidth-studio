import { NextResponse, type NextRequest } from "next/server";
import { LabCharacterReferenceError, storeLabCharacterReference } from "@/lib/projects/character-lab-picture-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST `{ view, lookId?, expectedSha256? }`: hand one of this character's OWN pictures
 * (headshot, front, body, side or back: its identity source, a reviewed
 * adoption, or the artist's upload; or `view: "look"` with its `lookId`, a
 * Look's adopted or uploaded picture) to the R&D Lab ("Put a character in"). Any other key is 400. Its bytes are re-hashed against the
 * SHA-256 its record holds (an upload has none, so against the listing's),
 * and against `expectedSha256` when sent (the digest the picker showed),
 * copied into the Lab's content-addressed input store, and the copy's origin
 * (character, view, why it counts as theirs) is recorded; the answer is the
 * Lab input, by digest. The library is read, never written; nothing about the
 * character but the picture reaches the Lab. CPU only.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const body = (await request.json().catch(() => null)) as { view?: unknown; expectedSha256?: unknown; lookId?: unknown } | null;
    const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : null;
    if (!keys || !keys.includes("view") || keys.some((key) => key !== "view" && key !== "expectedSha256" && key !== "lookId")) {
      return NextResponse.json({ error: "Send { view } (headshot, front, body, side or back, or \"look\" with its lookId), and optionally the expectedSha256 the picker showed, and nothing else." }, { status: 400 });
    }
    const copied = await storeLabCharacterReference(id, body!.view, {
      ...(body!.expectedSha256 === undefined ? {} : { expectedSha256: body!.expectedSha256 }),
      ...(body!.lookId === undefined ? {} : { lookId: body!.lookId }),
    });
    return NextResponse.json({ input: copied.input, origin: copied.origin });
  } catch (error) {
    if (error instanceof LabCharacterReferenceError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Handing a character picture to the Lab failed", error);
    return NextResponse.json({ error: "The picture could not be handed to the Lab." }, { status: 500 });
  }
}
