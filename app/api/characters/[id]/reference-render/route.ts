import { NextResponse, type NextRequest } from "next/server";

import {
  CharacterReferenceContractError,
  parseCharacterReferenceRequest,
} from "@/lib/projects/character-reference-workflow-package-contract";
import {
  admitCharacterReference,
  CharacterReferenceAdmissionError,
  projectCharacterReference,
} from "@/lib/projects/character-reference-workflow-package-server";

/**
 * The packaged character reference lane.
 *
 * It was built as a new path beside the legacy `render` route rather than an
 * edit of it; that route has since been deleted (lib/recovery/authority.ts), so
 * this is the one packaged lane for the character's reference views.
 *
 * POST admits and returns 202. GET is a pure projection — the durable worker is
 * the only thing that advances or settles a Run, and ADR-003 keeps a GET from
 * writing anything at all.
 */
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST — admit one exact, receipted character reference Run. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const intent = parseCharacterReferenceRequest(
      await request.json().catch(() => null),
    );
    const projection = await admitCharacterReference({ characterId: id, intent });
    return NextResponse.json(projection, { status: 202 });
  } catch (error) {
    if (error instanceof CharacterReferenceContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof CharacterReferenceAdmissionError) {
      return NextResponse.json(
        { ...(error.projection ?? {}), error: error.message },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Character reference Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit the character reference Run." },
      { status: 500 },
    );
  }
}

/** GET — pure Run projection; only the worker reconciles and settles. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return NextResponse.json(projectCharacterReference(id));
}
