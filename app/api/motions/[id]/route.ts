import { NextResponse, type NextRequest } from "next/server";
import { deleteMotion, renameMotion } from "@/lib/projects/motion-store";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH (JSON: { label }) — rename a library motion. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { label?: unknown } | null;
  const label = typeof body?.label === "string" ? body.label.slice(0, 120) : "";
  if (!label.trim()) {
    return NextResponse.json({ error: "A label is required." }, { status: 400 });
  }
  try {
    return await withLibrarySourceMutationMaintenance(id, "Rename motion", async () => {
      const motion = await renameMotion(id, label);
      if (!motion) return NextResponse.json({ error: "Motion not found." }, { status: 404 });
      return NextResponse.json({ motion });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

/** DELETE — remove a motion and unlink its bounded clip + thumbnail. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try {
    return await withLibraryDestructiveMaintenance(id, "Delete motion", async () => {
      const ok = await deleteMotion(id);
      if (!ok) return NextResponse.json({ error: "Motion not found." }, { status: 404 });
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
