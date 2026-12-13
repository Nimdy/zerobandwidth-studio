import { NextResponse, type NextRequest } from "next/server";
import { adoptShotKeyframeBytes, type ShotKeyframeBytesExtension } from "@/lib/projects/shot-keyframe-bytes-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

// Match every other image-upload route's cap so a giant PNG cannot force a
// huge one-time decode on the way to becoming an i2v start frame.
const MAX_BYTES = 20 * 1024 * 1024;
const EXTENSIONS: Record<string, ShotKeyframeBytesExtension> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/**
 * POST multipart `image` — the producer's own opening frame for a shot
 * (the frame drawer's "Upload").
 *
 * The file is copied under the project's keyframe root, so a project delete
 * reclaims it, and then judged by the clip lane's OWN rules before it is
 * adopted: `assertLtxReferenceStartFrameShape` refuses an off-aspect frame
 * (the node center-crops silently, and a 16:9 latent takes 54.7% of a portrait's
 * height; refusing beats reframing behind the producer's back), and an image
 * smaller than the latent it would be fed to is refused rather than upscaled
 * into softness. Adoption is `commitShotKeyframeAdoption`, exactly what
 * picking a keyframe does, so an uploaded frame and a rendered one leave the
 * shot in the same state. CPU only: no ComfyUI prompt, no GPU slot, no receipt.
 *
 * The copy, the two checks and the adoption are `adoptShotKeyframeBytes`
 * (lib/projects/shot-keyframe-bytes-server.ts), which the R&D Lab's "Send to
 * shot" shares, so the two ways onto a shot cannot drift apart.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a frame is up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { projectId, shotId } = await params;
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "Image too large (max 20MB)." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) return NextResponse.json({ error: "An image file is required." }, { status: 400 });
  const ext = EXTENSIONS[file.type];
  if (!ext) return NextResponse.json({ error: "Upload a PNG, JPEG or WebP." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Image too large (max 20MB)." }, { status: 413 });

  const result = await adoptShotKeyframeBytes({
    projectId,
    shotId,
    bytes: new Uint8Array(await file.arrayBuffer()),
    extension: ext,
    filenameStem: "upload",
  });
  if (result.outcome === "missing") return NextResponse.json({ error: "Shot not found." }, { status: 404 });
  if (result.outcome === "busy") {
    return NextResponse.json(
      { error: "Wait for the current render to finish before changing the keyframe." },
      { status: 409 },
    );
  }
  if (result.outcome === "refused") {
    return NextResponse.json(
      { error: result.error, ...(result.width !== undefined ? { width: result.width, height: result.height } : {}) },
      { status: 400 },
    );
  }
  return NextResponse.json({ shot: result.shot }, { status: 201 });
}
