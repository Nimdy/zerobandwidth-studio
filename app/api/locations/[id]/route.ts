import { NextResponse, type NextRequest } from "next/server";
import {
  deleteLocation,
  getLocation,
  LocationPlaceError,
  updateLocation,
} from "@/lib/projects/location-store";
import { deleteLocationFiles } from "@/lib/comfy/storage";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import {
  LocationInputError,
  parseLocationPatchInput,
} from "@/lib/projects/location-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Returns one Location (a world or a place) from the library.
 * Returns `{ location }`; 404 when no Location has this id. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const location = await getLocation(id);
  if (!location) return NextResponse.json({ error: "Location not found." }, { status: 404 });
  return NextResponse.json({ location });
}

/**
 * Edits a Location's name, description, config or world look.
 * Body: any of `name`, `description`, `config` (place, timeOfDay, weather, lighting, mood, palette,
 * elements) and `worldLook` (null or blank clears it); any other field is refused, so a place's world
 * cannot be changed here.
 * Returns `{ location }`. 400 on invalid input, or a world look sent for a place (set it on its world);
 * 404 when missing; 409 while any generation job is active anywhere (library source-mutation fence).
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  let patch;
  try {
    patch = parseLocationPatchInput(await request.json().catch(() => null));
  } catch (error) {
    if (error instanceof LocationInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
  try {
    return await withLibrarySourceMutationMaintenance(id, "Edit location", async () => {
      const location = await updateLocation(id, patch);
      if (!location) return NextResponse.json({ error: "Location not found." }, { status: 404 });
      return NextResponse.json({ location });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    /* A look set on a place is refused by name: it belongs to the place's world. */
    if (error instanceof LocationPlaceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}

/**
 * Deletes a Location and its media folder (`location-library/<id>` under ComfyUI's output).
 * Runs under the library destructive-maintenance fence: refused (409) while any generation job or
 * effect render is active, the shared heavy-work slot is held, or ComfyUI's queue is not empty.
 * Returns `{ ok: true }`; 404 when missing; 409 when the Location is a world that still holds places
 * (delete its places first).
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  try {
    return await withLibraryDestructiveMaintenance(id, "Delete location", async () => {
      const ok = await deleteLocation(id);
      if (!ok) return NextResponse.json({ error: "Location not found." }, { status: 404 });
      // Keep maintenance ownership through disk cleanup so a newly admitted
      // render cannot recreate files while this delete is still reclaiming them.
      await deleteLocationFiles(id).catch(() => {});
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    /* A world that still holds places is refused by name; its places are deleted first. */
    if (error instanceof LocationPlaceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
