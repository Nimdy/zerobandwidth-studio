import { NextResponse, type NextRequest } from "next/server";
import { ComfyError, uploadImage } from "@/lib/comfy/client";
import { getItem, updateItem } from "@/lib/projects/item-store";
import { badRef } from "@/lib/projects/validate";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} from "@/lib/projects/destructive-admission";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const MAX_BYTES = 20 * 1024 * 1024;

/** POST (multipart, field "image") — attach your own reference to a global item. */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a picture is up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { id } = await params;
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image uploaded." }, { status: 400 });
  }
  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "Uploaded file must be an image." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Image too large (max 20MB)." }, { status: 400 });
  }
  try {
    return await withLibraryDestructiveMaintenance(id, "Upload item reference", async () => {
      if (!(await getItem(id))) {
        return NextResponse.json({ error: "Item not found." }, { status: 404 });
      }
      const ref = await uploadImage(file);
      // Never persist a ComfyUI-returned ref that could escape its io dirs.
      if (badRef(ref)) {
        return NextResponse.json({ error: "ComfyUI returned an invalid image path." }, { status: 502 });
      }
      const updated = await updateItem(id, {
        image: ref,
        promptId: null,
        lastRenderRunId: null,
        imageRunId: null,
        renderError: null,
      });
      if (!updated) {
        return NextResponse.json({ error: "Item not found." }, { status: 404 });
      }
      return NextResponse.json({ item: updated });
    });
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof ComfyError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Uploading an item reference failed", error);
    return NextResponse.json({ error: "Upload failed." }, { status: 500 });
  }
}
