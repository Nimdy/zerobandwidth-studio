import { NextResponse, type NextRequest } from "next/server";
import {
  CharacterReferenceMutationError,
  restoreManagedCharacterReference,
} from "@/lib/projects/character-store";
import { isCharacterUploadView } from "@/lib/projects/character-config";
import { badRef } from "@/lib/projects/validate";
import type { ComfyRef } from "@/lib/projects/types";
import {
  DestructiveMaintenanceBusyError,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function optionalComfyRef(value: unknown): value is ComfyRef | null {
  if (value === null) return true;
  if (!value || typeof value !== "object" || badRef(value)) return false;
  const ref = value as Partial<ComfyRef>;
  return (
    typeof ref.filename === "string" &&
    typeof ref.subfolder === "string" &&
    (ref.type === "input" || ref.type === "output")
  );
}

/** Restore archived bytes into a managed slot; Source Artifact never moves. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    view?: unknown;
    versionKey?: unknown;
    expectedCurrent?: unknown;
  } | null;
  if (
    !isCharacterUploadView(body?.view) ||
    typeof body?.versionKey !== "string" ||
    !body.versionKey ||
    !("expectedCurrent" in (body ?? {})) ||
    !optionalComfyRef(body?.expectedCurrent)
  ) {
    return NextResponse.json(
      { error: "view, versionKey, and expectedCurrent are required." },
      { status: 400 },
    );
  }
  const view = body.view;
  const versionKey = body.versionKey;
  const expectedCurrent = body.expectedCurrent;

  try {
    return await withLibrarySourceMutationMaintenance(
      id,
      "Restore character reference",
      async () => {
        const character = await restoreManagedCharacterReference(id, {
          view,
          versionKey,
          expectedCurrent,
        });
        if (!character) {
          return NextResponse.json(
            { error: "Character not found." },
            { status: 404 },
          );
        }
        return NextResponse.json({ character, sourceUnchanged: true });
      },
    );
  } catch (error) {
    if (error instanceof CharacterReferenceMutationError) {
      const status =
        error.code === "version-not-found"
          ? 404
          : error.code === "artifact-unavailable"
            ? 410
            : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
