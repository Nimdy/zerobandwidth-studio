import { NextResponse, type NextRequest } from "next/server";
import { deleteItem, updateItem } from "@/lib/projects/item-store";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH — edit a global item. Body: { type?, name?, description? }. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    type?: string;
    name?: string;
    description?: string;
  } | null;
  const patch: { type?: string; name?: string; description?: string } = {};
  // An empty type would strip the item's role — ignore it rather than error.
  if (typeof body?.type === "string" && body.type.trim())
    patch.type = body.type.trim().slice(0, 40);
  if (typeof body?.name === "string") patch.name = body.name.trim().slice(0, 80);
  if (typeof body?.description === "string")
    patch.description = body.description.trim().slice(0, 2000);
  try {
    return await withLibrarySourceMutationMaintenance(id, "Edit item", async () => {
      const item = await updateItem(id, patch);
      if (!item) {
        return NextResponse.json({ error: "Item not found." }, { status: 404 });
      }
      return NextResponse.json({ item });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/** DELETE — remove a global item (shots/projects referencing it skip it silently). */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try {
    return await withLibraryDestructiveMaintenance(id, "Delete item", async () => {
      const ok = await deleteItem(id);
      if (!ok) {
        return NextResponse.json({ error: "Item not found." }, { status: 404 });
      }
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
