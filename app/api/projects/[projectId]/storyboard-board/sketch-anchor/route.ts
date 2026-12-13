import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { INPUT_DIR } from "@/lib/comfy/comfy-io";
import { getProject, getStoryboardBoard, setStoryboardSketchAnchor } from "@/lib/projects/store";
import { letterboxSketchAnchor } from "@/lib/projects/storyboard-sketch-anchor";
import { storyboardBoardSketchAnchor } from "@/lib/projects/storyboard-board-types";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const MAX_BYTES = 25 * 1024 * 1024;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/* a route file exports only its verbs; the folder name lives here as a plain constant */
const STORYBOARD_SKETCH_ANCHOR_SUBFOLDER = "storyboard-anchors";

/**
 * Uploads the board's sketch anchor, letterboxed on black to the project's aspect.
 * THE ANCHOR: one panel of the artist's own reference sheet, the
 * style authority the reference sketch engine draws from as Image 1. Written
 * once into ComfyUI's input tree under one flat folder, named by its own hash
 * so two uploads of the same bytes are one file, and recorded on the board.
 * Refused while a panel is sketching, exactly as the style contract is,
 * because the anchor's hash is inside every reference sketch's source token.
 * Body: multipart `image`, a PNG, JPEG or WebP of at most 25 MB and at least 200 px a side.
 * Returns 201 `{ board, anchor }`. 400 on a missing, unreadable or too-small image; 404 when the project
 * or board is missing; 409 (with `renderingPanelIds`) while panels are sketching, by which point the
 * file has already been written; 413 over 25 MB.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (an anchor is up to 25 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { projectId } = await params;
  if (!SAFE_ID.test(projectId)) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const board = await getStoryboardBoard(projectId);
  if (!board) return NextResponse.json({ error: "Open the board before uploading an anchor." }, { status: 404 });
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BYTES + 4096) {
    return NextResponse.json({ error: "That image is over 25 MB; a single sheet panel is plenty." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) return NextResponse.json({ error: "Send the sheet panel as the \"image\" field." }, { status: 400 });
  if (file.size === 0 || file.size > MAX_BYTES) return NextResponse.json({ error: "That image is empty or over 25 MB." }, { status: 400 });
  if (!EXT[file.type]) return NextResponse.json({ error: "Upload a PNG, JPEG or WebP." }, { status: 400 });
  const uploaded = new Uint8Array(await file.arrayBuffer());
  let rawWidth = 0;
  let rawHeight = 0;
  try {
    const meta = await sharp(uploaded).metadata();
    rawWidth = meta.width ?? 0;
    rawHeight = meta.height ?? 0;
  } catch {
    return NextResponse.json({ error: "That file could not be read as an image." }, { status: 400 });
  }
  /* 200, not 256: a sheet panel with its number and arrows cropped away is about 550 by 250, and the edit model reads style from that size. */
  if (rawWidth < 200 || rawHeight < 200) return NextResponse.json({ error: "That panel is too small to carry a style; 200 pixels a side at least." }, { status: 400 });
  /* laid on black to the project's aspect, pixels untouched, so the model sees a reference the shape of the frame it fills */
  const project = await getProject(projectId);
  const boxed = await letterboxSketchAnchor(uploaded, { width: project?.width ?? 1920, height: project?.height ?? 1088 });
  const bytes = boxed.bytes;
  const width = boxed.width;
  const height = boxed.height;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const filename = `${projectId}-anchor-${sha256}.png`;
  const folder = path.join(INPUT_DIR, STORYBOARD_SKETCH_ANCHOR_SUBFOLDER);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, filename), bytes);
  const result = await setStoryboardSketchAnchor(projectId, {
    ref: { filename, subfolder: STORYBOARD_SKETCH_ANCHOR_SUBFOLDER, type: "input" },
    sha256,
    byteLength: bytes.byteLength,
    width,
    height,
    label: (file.name || "anchor").slice(0, 120),
    uploadedAt: new Date().toISOString(),
  });
  if (result.outcome === "missing") return NextResponse.json({ error: "Board not found." }, { status: 404 });
  if (result.outcome === "busy") {
    return NextResponse.json({
      error: `The anchor is inside every reference sketch's prompt, so it cannot change while ${result.renderingPanelIds.length} panel(s) are still sketching. Wait for them to finish.`,
      renderingPanelIds: result.renderingPanelIds,
    }, { status: 409 });
  }
  return NextResponse.json({ board: result.board, anchor: storyboardBoardSketchAnchor(result.board) }, { status: 201 });
}

/**
 * Clears the board's sketch anchor. The anchor's file stays in ComfyUI's input tree.
 * Returns `{ board }`; 404 when the board is missing; 409 (with `renderingPanelIds`) while panels are
 * sketching, since the anchor's hash is inside every reference sketch's source token.
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  const result = await setStoryboardSketchAnchor(projectId, null);
  if (result.outcome === "missing") return NextResponse.json({ error: "Board not found." }, { status: 404 });
  if (result.outcome === "busy") {
    return NextResponse.json({
      error: `The anchor cannot be cleared while ${result.renderingPanelIds.length} panel(s) are still sketching. Wait for them to finish.`,
      renderingPanelIds: result.renderingPanelIds,
    }, { status: 409 });
  }
  return NextResponse.json({ board: result.board });
}
