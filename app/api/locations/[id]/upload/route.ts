import { NextResponse, type NextRequest } from "next/server";
import { getLocation, updateLocation } from "@/lib/projects/location-store";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { LocationImageTypeError, locationImageExtension } from "@/lib/projects/location-upload";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} from "@/lib/projects/destructive-admission";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const MAX_BYTES = 20 * 1024 * 1024;

/** POST (multipart, field "image") — attach your own location reference. */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a picture is up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { id } = await params;
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) return NextResponse.json({ error: "No image uploaded." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Image too large (max 20MB)." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  let ext: string;
  try {
    ext = locationImageExtension(file.type, bytes);
  } catch (error) {
    if (error instanceof LocationImageTypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Checking a location image failed", error);
    return NextResponse.json({ error: "Unsupported location image." }, { status: 400 });
  }
  try {
    return await withLibraryDestructiveMaintenance(id, "Upload location reference", async () => {
      if (!(await getLocation(id))) {
        return NextResponse.json({ error: "Location not found." }, { status: 404 });
      }
      const ref = await saveOutputFile(
        `location-library/${id}`,
        `upload-${Date.now()}.${ext}`,
        bytes,
      );
      const updated = await updateLocation(id, {
        image: ref,
        promptId: null,
        lastRenderRunId: null,
        imageRunId: null,
        renderError: null,
      });
      if (!updated) {
        return NextResponse.json({ error: "Location not found." }, { status: 404 });
      }
      return NextResponse.json({ location: updated });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
