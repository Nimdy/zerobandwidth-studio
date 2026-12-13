import { NextResponse, type NextRequest } from "next/server";
import { rm } from "node:fs/promises";
import {
  CharacterReferenceMutationError,
  getCharacter,
  replaceManagedCharacterReference,
} from "@/lib/projects/character-store";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { inspectCharacterSourceQuality } from "@/lib/projects/character-source-quality";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  CHARACTER_UPLOAD_VIEWS,
  isCharacterUploadView,
} from "@/lib/projects/character-config";
import {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} from "@/lib/projects/destructive-admission";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const MAX_BYTES = 20 * 1024 * 1024;
const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/**
 * POST (multipart) — attach your own reference image. Field "image" is the file;
 * required field "view" slots it into declared replaceable inventory. Front
 * Headshot and Front Full-Body are the two setup baselines. An uploaded FRONT
 * also updates the legacy primary projection,
 * but upload never grants Source Artifact authority; selection is a separate
 * explicit command. Other dormant overhaul slots remain evidence-only.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a picture is up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { id } = await params;
  // Reject oversized bodies before formData() buffers the whole body into memory.
  const len = Number(request.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_BYTES + 8192) {
    return NextResponse.json(
      { error: "Image too large (max 20MB)." },
      { status: 413 },
    );
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image uploaded." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "Image too large (max 20MB)." },
      { status: 400 },
    );
  }
  if (!EXT[file.type]) {
    return NextResponse.json(
      { error: "Use a PNG, JPEG, or WebP image." },
      { status: 400 },
    );
  }
  const rawView = form?.get("view");
  if (!isCharacterUploadView(rawView)) {
    return NextResponse.json(
      {
        error: `Invalid character view. Expected one of: ${CHARACTER_UPLOAD_VIEWS.join(", ")}.`,
      },
      { status: 400 },
    );
  }
  const view = rawView;
  const ext = EXT[file.type] ?? "png";
  const bytes = new Uint8Array(await file.arrayBuffer());

  /*
   * REFUSE A SOURCE TOO SMALL TO CARRY A FACE, before it becomes the thing every
   * render conditions on.
   *
   * Measured 2026-08-26: a 0.61 MP anchor scored below a 0.89 MP one on the same
   * lane, in the same frame, under the same light, every time. The reference
   * packages declare no width/height -- `FluxKontextImageScale` snaps the input
   * to a ~1.05 MP Kontext bucket -- so a small upload is enlarged before the
   * model sees it, and the invented detail is exactly what identity needs.
   *
   * Checked here rather than in the client because the client is not the guard:
   * this endpoint is reachable directly, and a Source Artifact is permanent
   * evidence that later renders are hashed against.
   */
  const quality = await inspectCharacterSourceQuality(bytes);
  if (quality.blocker) {
    return NextResponse.json(
      { error: quality.blocker, width: quality.width, height: quality.height },
      { status: 400 },
    );
  }
  try {
    return await withLibraryDestructiveMaintenance(
      id,
      "Upload character reference",
      async () => {
        const character = await getCharacter(id);
        if (!character) {
          return NextResponse.json(
            { error: "Character not found." },
            { status: 404 },
          );
        }
        const ref = await saveOutputFile(
          `character-library/${id}`,
          `upload-${view}-${Date.now()}.${ext}`,
          bytes,
        );
        let result;
        try {
          result = await replaceManagedCharacterReference(id, {
            view,
            ref,
            expectedCurrent: character.views?.[view] ?? null,
          });
        } catch (error) {
          await rm(refToPath(ref), { force: true }).catch(() => undefined);
          throw error;
        }
        if (!result) {
          await rm(refToPath(ref), { force: true }).catch(() => undefined);
          return NextResponse.json(
            { error: "Character not found." },
            { status: 404 },
          );
        }
        if (!result.changed) {
          await rm(refToPath(ref), { force: true }).catch(() => undefined);
        }
        return NextResponse.json({
          character: result.character,
          changed: result.changed,
          sourceSelected: false,
          /*
           * The upload SUCCEEDED and there is still something to say. Carried on
           * the success response, not raised as an error: a producer who sees a
           * failure re-uploads the same file, and this one was accepted.
           */
          ...(quality.advisory ? { advisory: quality.advisory } : {}),
          sourcePixels: quality.pixels,
        });
      },
    );
  } catch (error) {
    if (error instanceof CharacterReferenceMutationError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
