import { NextResponse, type NextRequest } from "next/server.js";
import {
  deleteStyle,
  getStyle,
  styleProofIsStale,
  updateStyle,
} from "@/lib/projects/style-store";
import { StyleInputError } from "@/lib/projects/style-input";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

interface Ctx { params: Promise<{ id: string }> }

/**
 * Returns one style library entry with its proof freshness (`proofStale`).
 * Returns `{ style }`; 404 when missing. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const style = await getStyle(id);
  if (!style) return NextResponse.json({ error: "Style not found." }, { status: 404 });
  return NextResponse.json({ style: { ...style, proofStale: styleProofIsStale(style) } });
}

/**
 * Edits a style library entry. Nothing renders.
 * Body: any of `name`, `tags`, `styleTags`, `note`, `motionBias`, `kind` ("style", "shot" or "artist")
 * and `behaviour` (the judgement recorded after looking at a render); other keys are ignored.
 * Runs under the library source-mutation fence, like an item, location or character edit: refused (409) while any
 * job in the job ledger is active, since a render may be reading this style.
 * Returns `{ style }` with `proofStale`; 400 on invalid input; 404 when missing.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  try {
    return await withLibrarySourceMutationMaintenance(id, "Edit style", async () => {
      const style = await updateStyle(id, body);
      if (!style) return NextResponse.json({ error: "Style not found." }, { status: 404 });
      return NextResponse.json({ style: { ...style, proofStale: styleProofIsStale(style) } });
    });
  } catch (error) {
    if (error instanceof StyleInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/**
 * Deletes a style library entry, builtin or not. Only the menu entry goes: generated files and
 * historical Runs remain.
 * Runs under the library destructive-maintenance fence: refused (409) while any generation job or
 * effect render is active, the shared heavy-work slot is held, or ComfyUI's queue is not empty.
 * Returns `{ ok: true }`; 404 when missing.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  /*
   * A builtin seed deletes like any other entry. It is the producer's library,
   * and a seed they never want offered is noise -- the app can reseed if they
   * ask for it, which is a different action from silently refusing this one.
   */
  try {
    return await withLibraryDestructiveMaintenance(id, "Delete style", async () => {
      const removed = await deleteStyle(id);
      if (!removed) return NextResponse.json({ error: "Style not found." }, { status: 404 });
      // Only remove the menu entry. Generated files and historical Runs remain.
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
