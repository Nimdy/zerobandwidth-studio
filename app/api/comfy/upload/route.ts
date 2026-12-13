import { NextResponse, type NextRequest } from "next/server";
import { ComfyError, uploadImage } from "@/lib/comfy/client";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

// Match every other image-upload route's cap so a giant PNG can't force a huge
// one-time LoadImage decode (RAM/CPU spike) on the way to becoming an i2v start frame.
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Upload a reference image to ComfyUI (for Image-to-Video shots).
 * Multipart form with an "image" file field. Returns a ComfyRef.
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a picture is up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart form data." },
      { status: 400 },
    );
  }

  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "An image file is required." },
      { status: 400 },
    );
  }
  if (!file.type.startsWith("image/")) {
    return NextResponse.json(
      { error: "Uploaded file must be an image." },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Image too large (max 20MB)." }, { status: 400 });
  }

  try {
    const ref = await uploadImage(file);
    return NextResponse.json({ ref });
  } catch (error) {
    if (error instanceof ComfyError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Uploading an image to ComfyUI failed", error);
    return NextResponse.json({ error: "Upload failed." }, { status: 500 });
  }
}
