import { NextResponse } from "next/server";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { ShotReferenceSheetConflictError } from "@/lib/projects/store";
import {
  clearIngredientsReferenceSheet,
  ingredientsSheetRetirementRefusal,
  INGREDIENTS_SHEET_MAX_BYTES,
  IngredientsReferenceSheetError,
  setIngredientsReferenceSheet,
  type IngredientsReferenceSheetInput,
} from "@/lib/projects/ingredients-reference-sheet-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const runtime = "nodejs";
type Context = { params: Promise<{ projectId: string; shotId: string }> };

function failure(error: unknown) {
  if (error instanceof ShotReferenceSheetConflictError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof IngredientsReferenceSheetError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof DestructiveMaintenanceBusyError) {
    return NextResponse.json({ error: error.message, activeShotIds: error.activeShotIds }, { status: 409 });
  }
  console.error("Reference sheet request failed", error);
  return NextResponse.json({ error: "The reference sheet could not be saved. Try again." }, { status: 500 });
}

/**
 * Attaches the reference sheet the `ltx25-ingredients` lane needs as its one
 * required input: multipart `file` (or `image`), at most 20 MB; or JSON
 * `{"from":"cast"}` to build it from the shot's cast, or `{"panels":[…]}` of
 * labelled local image references. Retirement is enforced per shot: a shot
 * pinned to a retired package refuses (410) before the upload is read, without
 * refusing the live Ingredients lane. 409 while this shot's render or a render
 * batch owns it, or when the shot cannot take a sheet; 413 when the upload is
 * too large.
 */
export async function POST(request: Request, context: Context) {
  /* Not behind proxy.ts (a sheet is a multipart picture up to 20 MB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data", "application/json"] });
  if (refused) return refused;
  try {
    const { projectId, shotId } = await context.params;
    /* Refuse a retired package BEFORE consuming the upload or reading panels. */
    const retired = await ingredientsSheetRetirementRefusal(projectId, shotId);
    if (retired) throw new IngredientsReferenceSheetError(retired, 410);
    const length = Number(request.headers.get("content-length"));
    if (Number.isFinite(length) && length > INGREDIENTS_SHEET_MAX_BYTES + 64 * 1024) {
      throw new IngredientsReferenceSheetError("Reference sheet uploads must be at most 20 MB.", 413);
    }
    let input: IngredientsReferenceSheetInput;
    if ((request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
      let form: FormData;
      try { form = await request.formData(); }
      catch { throw new IngredientsReferenceSheetError("The reference sheet upload could not be read."); }
      const file = form.get("file") ?? form.get("image");
      if (!(file instanceof File) || file.size === 0) {
        throw new IngredientsReferenceSheetError("Choose a reference sheet image to upload.");
      }
      if (file.size > INGREDIENTS_SHEET_MAX_BYTES) {
        throw new IngredientsReferenceSheetError("Reference sheet uploads must be at most 20 MB.", 413);
      }
      input = { kind: "upload", bytes: new Uint8Array(await file.arrayBuffer()) };
    } else {
      let body: unknown;
      try { body = await request.json(); }
      catch { throw new IngredientsReferenceSheetError("Send reference panels as JSON or upload an image."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new IngredientsReferenceSheetError("Send an ordered panels array with labels and local image references.");
      }
      const keys = Object.keys(body);
      /* Two exact shapes, never a mixture: {"from":"cast"} builds the sheet from
       * the shot's own cast, {"panels":[…]} supplies them explicitly. Accepting
       * both keys at once would leave it ambiguous which one authored the sheet,
       * and `origin` is recorded from that answer. */
      if (keys.length === 1 && keys[0] === "from" && (body as { from?: unknown }).from === "cast") {
        input = { kind: "cast" };
      } else if (keys.length === 1 && keys[0] === "panels") {
        input = { kind: "panels", panels: (body as { panels?: unknown }).panels };
      } else {
        throw new IngredientsReferenceSheetError("Send either {\"from\":\"cast\"} to build this shot's sheet from its cast, or an ordered panels array with labels and local image references.");
      }
    }
    return NextResponse.json(await setIngredientsReferenceSheet(projectId, shotId, input));
  } catch (error) { return failure(error); }
}

/**
 * Clears the shot's Ingredients reference sheet. The sheet's image file stays on disk.
 * Runs under the shot source-mutation fence: refused (409) while a job for this shot or a render batch
 * for the project is active, or while a render owns the shot.
 * Returns `{ shot, sheet: null }`; 404 when the project or shot is missing.
 */
export async function DELETE(request: Request, context: Context) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json"] });
  if (refused) return refused;
  try {
    const { projectId, shotId } = await context.params;
    return NextResponse.json(await clearIngredientsReferenceSheet(projectId, shotId));
  } catch (error) { return failure(error); }
}
