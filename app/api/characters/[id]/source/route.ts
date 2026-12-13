import { NextResponse, type NextRequest } from "next/server";
import {
  CharacterReferenceMutationError,
  selectCharacterSourceArtifact,
} from "@/lib/projects/character-store";
import { isCharacterSourceView } from "@/lib/projects/character-source";
import { badRef } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";
import {
  DestructiveMaintenanceBusyError,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { inspectIdentitySourceLegibility } from "@/lib/projects/identity-source-legibility";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function comfyRef(value: unknown): value is ComfyRef {
  if (!value || typeof value !== "object" || badRef(value)) return false;
  const ref = value as Partial<ComfyRef>;
  return (
    typeof ref.filename === "string" &&
    typeof ref.subfolder === "string" &&
    (ref.type === "input" || ref.type === "output")
  );
}

/** Explicitly select and hash a current front, headshot or full-body reference as Source Artifact. */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    view?: unknown;
    expectedRef?: unknown;
    expectedSourceSha256?: unknown;
  } | null;
  if (!isCharacterSourceView(body?.view) || !comfyRef(body?.expectedRef)) {
    return NextResponse.json(
      { error: "A current front, headshot or full-body reference is required." },
      { status: 400 },
    );
  }
  if (
    body?.expectedSourceSha256 !== null &&
    (typeof body?.expectedSourceSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(body.expectedSourceSha256))
  ) {
    return NextResponse.json(
      { error: "expectedSourceSha256 must be the current digest or null." },
      { status: 400 },
    );
  }
  const view = body.view;
  const expectedRef = body.expectedRef;
  const expectedSourceSha256 = body.expectedSourceSha256;

  try {
    return await withLibrarySourceMutationMaintenance(
      id,
      "Select character Source Artifact",
      async () => {
        const character = await selectCharacterSourceArtifact(id, {
          view,
          expectedRef,
          expectedSourceSha256,
        });
        if (!character) {
          return NextResponse.json(
            { error: "Character not found." },
            { status: 404 },
          );
        }
        /*
         * ADVISORY, and deliberately AFTER the write.
         *
         * The producer asked for this selection and gets it. The probe only
         * tells them what they just bound, because the failure it catches is
         * invisible to every other guard in the lane: a character SHEET is a
         * perfectly valid hash-bound artifact, and binding one sends every
         * generated reference chasing the wrong panel (observed 2026-08-19,
         * four Runs and ~15 GPU minutes). It never blocks and never throws.
         */
        const legibility = character.sourceArtifact?.ref
          ? await inspectIdentitySourceLegibility(character.sourceArtifact.ref)
          : null;
        return NextResponse.json({
          character,
          source: character.sourceArtifact,
          ...(legibility?.warning ? { warning: legibility.warning } : {}),
        });
      },
    );
  } catch (error) {
    if (
      error instanceof DestructiveMaintenanceBusyError ||
      error instanceof CharacterReferenceMutationError
    ) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    /* The failure's own text can name host paths; it goes to the server log, not the answer. */
    console.error("Selecting the character Source Artifact failed", error);
    return NextResponse.json(
      {
        error:
          "Failed to identify the Source Artifact. Check that the reference's file is still in place, then select it again.",
      },
      { status: 422 },
    );
  }
}
