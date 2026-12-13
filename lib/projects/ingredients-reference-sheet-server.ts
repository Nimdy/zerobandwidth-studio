import "server-only";

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import sharp, { type OverlayOptions } from "sharp";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { ltxPackageRetirementReason } from "@/lib/comfy/ltx-package-selection";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { withShotSourceMutationMaintenance } from "./destructive-admission";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "./local-artifact-identity";
import { LTX_RENDER_BUDGETS, resolveLtxRenderBudget } from "./ltx-render-budget";
import { planShotReferenceSheet } from "./shot-reference-sheet-plan";
import { getProjectReadOnly, updateShot } from "./store";
import { badRef } from "./validate";
import type { ComfyRef, IngredientsReferenceSheet, Project, Shot } from "./types";

export const INGREDIENTS_SHEET_MAX_BYTES = 20 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;

export class IngredientsReferenceSheetError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "IngredientsReferenceSheetError";
    this.status = status;
  }
}

export type IngredientsReferenceSheetInput =
  | { kind: "upload"; bytes: Uint8Array }
  | { kind: "panels"; panels: unknown }
  /**
   * Build the sheet from the shot's own cast, the way the adapter card describes
   * one: a face close-up plus a body turnaround per character, on black.
   *
   * This is the path that was missing. `composePanels` below has done this
   * correctly for weeks with no production caller, so the only way to attach a
   * sheet was to hand-upload an image at exactly the output geometry — and
   * nothing checked whose picture it was.
   */
  | { kind: "cast" };

async function currentShot(projectId: string, shotId: string): Promise<{ project: Project; shot: Shot }> {
  const project = await getProjectReadOnly(projectId);
  const shot = project?.shots.find(candidate => candidate.id === shotId);
  if (!project || !shot) throw new IngredientsReferenceSheetError("Shot not found.", 404);
  return { project, shot };
}

function nativeGeometry(project: Project, shot: Shot) {
  const budget = resolveLtxRenderBudget({ pinnedBudgetId: shot.ltxRenderBudgetId, projectBudgetId: project.ltxRenderBudgetId });
  if (budget.id !== "native") {
    throw new IngredientsReferenceSheetError("Choose Native output before preparing a reference sheet.", 409);
  }
  return ltxClipDims(shot.width, shot.height, LTX_RENDER_BUDGETS.native.targetPixels);
}

async function decodeImage(bytes: Uint8Array) {
  if (bytes.byteLength === 0 || bytes.byteLength > INGREDIENTS_SHEET_MAX_BYTES) {
    throw new IngredientsReferenceSheetError("Each reference image must be between 1 byte and 20 MB.");
  }
  try {
    const image = sharp(bytes, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS });
    const metadata = await image.metadata();
    if (!["png", "jpeg", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) !== 1) {
      throw new IngredientsReferenceSheetError("Use a single PNG, JPEG or WebP image.");
    }
    // Metadata alone can read a truncated image. Decode before persisting it.
    await image.clone().raw().toBuffer();
    return metadata;
  } catch (error) {
    if (error instanceof IngredientsReferenceSheetError) throw error;
    throw new IngredientsReferenceSheetError("The reference image could not be decoded safely.");
  }
}

/**
 * ONE ROW UP TO THREE PANELS, TWO ROWS BEYOND — the card's layout is a grid.
 *
 * Up to three panels the geometry is byte-identical to the single-row layout this
 * has always produced, which `tests/ingredients-reference-sheet-server.test.mjs`
 * pins to the pixel (offsets 8/325/642, 528 tall). A second row only appears once
 * a single row would make a face close-up too small to be one.
 *
 * THE COST IS FACE PIXELS, and it is the reason this stops at six. The sheet is
 * composed at the shot's native geometry (960x544 today), so four panels are
 * 472x264 each and six are 310x264. This repo has measured repeatedly that a
 * small face is not blurred but SUBSTITUTED, so every extra panel trades identity
 * detail for coverage. Two characters (a face and a body each) is the case this
 * exists to serve; more than that wants a bigger sheet bucket, not smaller cells.
 */
function panelGrid(count: number, width: number, height: number, margin: number, gap: number, rows: number) {
  const perRow = Math.ceil(count / rows);
  const rowHeight = Math.floor((height - margin * 2 - gap * (rows - 1)) / rows);
  const cells: { left: number; top: number; cellWidth: number; cellHeight: number }[] = [];
  for (let row = 0; row < rows; row++) {
    const items = Math.min(perRow, count - row * perRow);
    if (items <= 0) break;
    const contentWidth = width - margin * 2 - gap * (items - 1);
    for (let column = 0; column < items; column++) {
      const start = Math.floor((contentWidth * column) / items);
      const end = Math.floor((contentWidth * (column + 1)) / items);
      cells.push({
        left: margin + start + gap * column,
        top: margin + row * (rowHeight + gap),
        cellWidth: end - start,
        cellHeight: rowHeight,
      });
    }
  }
  return cells;
}

/** Panels the composer will lay out. Six is the ceiling; see `panelGrid`. */
export const MAX_COMPOSED_PANELS = 6;

/**
 * THE ROW COUNT THAT LEAVES THE PICTURES BIGGEST, given what the pictures are.
 *
 * Panels are letterboxed into their cell, so the layout that "looks" tidiest can
 * waste most of the sheet. Four PORTRAIT panels are the case that matters here:
 * in a 2x2 each 472x264 cell fits a 0.74-aspect source at 196x264, but in one row
 * of four each 234x528 cell fits it at 234x316 -- a third more pixels per panel,
 * and on this product face pixels are what decide whether a face is reproduced or
 * SUBSTITUTED. For landscape sources the answer flips, which is why this measures
 * rather than assumes.
 *
 * Forced to one row at three or fewer: that geometry is pinned to the pixel by
 * `tests/ingredients-reference-sheet-server.test.mjs` and predates this, so it
 * stays exactly as it was rather than becoming aspect-dependent.
 */
function bestRowCount(
  sources: readonly { readonly width: number; readonly height: number }[],
  width: number,
  height: number,
  margin: number,
  gap: number,
): number {
  if (sources.length <= 3) return 1;
  let best = { rows: 1, area: -1 };
  for (const rows of [1, 2]) {
    const cells = panelGrid(sources.length, width, height, margin, gap, rows);
    let area = 0;
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index], cell = cells[index];
      if (!cell || !source.width || !source.height) continue;
      const scale = Math.min(cell.cellWidth / source.width, cell.cellHeight / source.height);
      area += source.width * scale * source.height * scale;
    }
    if (area > best.area) best = { rows, area };
  }
  return best.rows;
}

async function composePanels(value: unknown, width: number, height: number) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_COMPOSED_PANELS) {
    throw new IngredientsReferenceSheetError(`Choose one to ${MAX_COMPOSED_PANELS} reference panels in their display order.`);
  }
  const panels: { label: string; ref: ComfyRef; sha256: string }[] = [];
  const composites: OverlayOptions[] = [];
  const margin = 8, gap = 8;
  /* Read and verify every panel BEFORE choosing the layout: the row count depends
   * on the sources' aspect (see `bestRowCount`), and a panel that turns out to be
   * unreadable must refuse without a sheet having been composed around it. */
  const decoded: { bytes: Uint8Array; width: number; height: number }[] = [];
  for (let index = 0; index < value.length; index++) {
    const panel = value[index];
    if (!panel || typeof panel !== "object" || Array.isArray(panel)
      || Object.keys(panel).some(key => key !== "label" && key !== "ref")
      || typeof panel.label !== "string" || !panel.label.trim() || panel.label.length > 200
      || !panel.ref || typeof panel.ref !== "object" || Array.isArray(panel.ref)
      || typeof panel.ref.subfolder !== "string" || badRef(panel.ref)
      || (panel.ref.type !== "input" && panel.ref.type !== "output")) {
      throw new IngredientsReferenceSheetError("Each panel needs a label and a valid local image reference.");
    }
    let exact;
    try {
      const identity = await identifyLocalArtifact(panel.ref);
      if (identity.byteLength === 0 || identity.byteLength > INGREDIENTS_SHEET_MAX_BYTES) {
        throw new IngredientsReferenceSheetError("Each reference image must be between 1 byte and 20 MB.");
      }
      exact = await readExactLocalArtifactBytes(panel.ref, identity);
    } catch (error) {
      if (error instanceof IngredientsReferenceSheetError) throw error;
      throw new IngredientsReferenceSheetError(`Reference panel ${index + 1} is unavailable or changed. Choose its image again.`);
    }
    const metadata = await decodeImage(exact.bytes);
    /* `.rotate()` below applies EXIF orientation, which swaps the axes for a
     * quarter-turn, so the layout must measure the picture as it will be drawn. */
    const upright = (metadata.orientation ?? 1) >= 5;
    decoded.push({
      bytes: exact.bytes,
      width: (upright ? metadata.height : metadata.width) ?? 0,
      height: (upright ? metadata.width : metadata.height) ?? 0,
    });
    panels.push({ label: panel.label, ref: panel.ref, sha256: exact.sha256 });
  }
  const cells = panelGrid(value.length, width, height, margin, gap, bestRowCount(decoded, width, height, margin, gap));
  for (let index = 0; index < decoded.length; index++) {
    const cell = cells[index];
    const input = await sharp(decoded[index].bytes, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS })
      .rotate().resize(cell.cellWidth, cell.cellHeight, { fit: "contain", background: "black" })
      .flatten({ background: "black" }).png().toBuffer();
    composites.push({ input, left: cell.left, top: cell.top });
  }
  const bytes = await sharp({ create: { width, height, channels: 3, background: "black" } })
    .composite(composites).png().toBuffer();
  return { bytes, panels };
}

/**
 * Is this shot's OWN pinned package retired? Read-only, and cheap on purpose.
 *
 * A retired package must refuse BEFORE the route consumes a multipart upload or
 * reads a panels body — refusing after parsing would waste a 20 MB read and is
 * what `tests/ingredients-reference-sheet-route.test.mjs` pins. The same reason
 * is enforced again inside `setIngredientsReferenceSheet` so non-route callers
 * cannot bypass it; this is the early half of one policy, not a second one.
 */
export async function ingredientsSheetRetirementRefusal(
  projectId: string,
  shotId: string,
): Promise<string | null> {
  const project = await getProjectReadOnly(projectId);
  const shot = project?.shots.find((entry) => entry.id === shotId);
  return shot ? ltxPackageRetirementReason(shot.ltxPackageId) : null;
}

/** The current input is independent of earlier stills, clips and Run evidence.
 * Each save has a new locator; replacing or clearing it never removes old media.
 */
export async function setIngredientsReferenceSheet(
  projectId: string,
  shotId: string,
  input: IngredientsReferenceSheetInput,
): Promise<{ shot: Shot; sheet: IngredientsReferenceSheet }> {
  return withShotSourceMutationMaintenance(projectId, shotId, "Prepare reference sheet", async () => {
    const { project, shot } = await currentShot(projectId, shotId);
    /*
     * Retirement is scoped to THE SHOT'S OWN pinned package.
     *
     * The 2026-09-08 retirement of reference-only Ingredients was applied by
     * gutting this lane's POST handler, which took no arguments and refused
     * every sheet for every package. That left `ltx25-ingredients` — never
     * retired — menu-selectable, recipe-backed and receipt-readable while no
     * sheet could be attached to it, so it could not execute at all. The check
     * lives here rather than in the route so every caller is covered by the one
     * owner, and so refusing a retired package cannot take a live lane with it.
     */
    const retired = ltxPackageRetirementReason(shot.ltxPackageId);
    if (retired) throw new IngredientsReferenceSheetError(retired, 410);
    const { width, height } = nativeGeometry(project, shot);
    let builtFromCast: readonly string[] | undefined;
    if (input.kind === "cast") {
      const plan = planShotReferenceSheet(project, shot);
      if (!plan.ok) throw new IngredientsReferenceSheetError(plan.reason, 409);
      builtFromCast = plan.castMemberIds;
      input = { kind: "panels", panels: plan.panels.map(({ label, ref }) => ({ label, ref })) };
    }
    const prepared = input.kind === "panels"
      ? await composePanels(input.panels, width, height)
      : { bytes: input.bytes, panels: undefined };
    const { bytes } = prepared;
    const metadata = await decodeImage(bytes);
    if (metadata.width !== width || metadata.height !== height || (metadata.orientation ?? 1) !== 1) {
      throw new IngredientsReferenceSheetError(`Upload a reference sheet at exactly ${width}×${height}, with no orientation transform.`);
    }
    const ref: ComfyRef = {
      filename: `${randomUUID()}.${metadata.format === "jpeg" ? "jpg" : metadata.format}`,
      subfolder: `keyframe/projects/${projectId}/shots/${shotId}/ingredients-reference-sheets`,
      type: "output",
    };
    const sheet: IngredientsReferenceSheet = {
      version: 1, ref, sha256: createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.byteLength, width, height,
      ...(prepared.panels ? { panels: prepared.panels } : {}),
      origin: builtFromCast ? "cast" : "upload",
      ...(builtFromCast ? { castMemberIds: builtFromCast } : {}),
    };
    try {
      await saveOutputFile(ref.subfolder, ref.filename, bytes);
      return await withShotSourceMutationMaintenance(projectId, shotId, "Save reference sheet", async () => {
        const latest = await currentShot(projectId, shotId);
        const current = nativeGeometry(latest.project, latest.shot);
        if (current.width !== width || current.height !== height) {
          throw new IngredientsReferenceSheetError("Shot dimensions changed while preparing the reference sheet. Try again.", 409);
        }
        const saved = await updateShot(projectId, shotId, { ingredientsReferenceSheet: sheet });
        if (!saved) throw new IngredientsReferenceSheetError("Shot not found.", 404);
        return { shot: saved, sheet };
      });
    } catch (error) {
      // Only this request's fresh UUID is owned here. Previous sheets, the
      // uploaded source references and historical Run inputs remain untouched.
      await fs.rm(refToPath(ref), { force: true }).catch(() => undefined);
      throw error;
    }
  });
}

export async function clearIngredientsReferenceSheet(projectId: string, shotId: string): Promise<{ shot: Shot; sheet: null }> {
  return withShotSourceMutationMaintenance(projectId, shotId, "Clear reference sheet", async () => {
    await currentShot(projectId, shotId);
    const shot = await updateShot(projectId, shotId, { ingredientsReferenceSheet: null });
    if (!shot) throw new IngredientsReferenceSheetError("Shot not found.", 404);
    return { shot, sheet: null };
  });
}
