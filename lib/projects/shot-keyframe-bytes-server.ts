import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import sharp from "sharp";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";
import { assertLtxReferenceStartFrameShape } from "@/lib/projects/ltx-reference-source-server";
import { commitShotKeyframeAdoption, getProject } from "@/lib/projects/store";
import type { ShotKeyframeLabOriginInput } from "@/lib/projects/shot-keyframe-lab-origin";
import type { ComfyRef, Shot } from "@/lib/projects/types";

/**
 * A PICTURE'S BYTES BECOME A SHOT'S OPENING FRAME: the one owner behind the
 * frame drawer's "Upload" (`POST .../keyframe/upload`) and the R&D Lab's
 * "Send to shot" (`POST .../keyframe/from-lab`).
 *
 * The bytes are copied under the project's keyframe root, so a project delete
 * reclaims them, and judged by the clip lane's OWN rules before they are
 * adopted: an image smaller than the latent it would be fed to is refused
 * rather than upscaled into softness, and `assertLtxReferenceStartFrameShape`
 * refuses an off-aspect frame (the node centre-crops silently). Adoption is
 * `commitShotKeyframeAdoption`, exactly what picking a keyframe does, so an
 * uploaded frame, a Lab frame and a rendered one leave the shot in the same
 * state; a Lab send also records its provenance in that same locked write.
 * A refused or unadopted copy is removed again. CPU only.
 */

export type ShotKeyframeBytesExtension = "png" | "jpg" | "webp";

export type ShotKeyframeBytesResult =
  | { readonly outcome: "adopted"; readonly shot: Shot; readonly ref: ComfyRef }
  | { readonly outcome: "missing" }
  | { readonly outcome: "busy" }
  | { readonly outcome: "refused"; readonly error: string; readonly width?: number; readonly height?: number };

export async function adoptShotKeyframeBytes(input: {
  readonly projectId: string;
  readonly shotId: string;
  readonly bytes: Uint8Array;
  readonly extension: ShotKeyframeBytesExtension;
  /** The copy's name is `<stem>_<uuid>.<ext>`: "upload" for the drawer, "lab" for a Lab send. */
  readonly filenameStem: "upload" | "lab";
  readonly labOrigin?: ShotKeyframeLabOriginInput;
}): Promise<ShotKeyframeBytesResult> {
  const { projectId, shotId, bytes, extension } = input;
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId);
  if (!project || !shot) return { outcome: "missing" };

  let width = 0;
  let height = 0;
  try {
    const meta = await sharp(bytes).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    return { outcome: "refused", error: "That file could not be read as an image." };
  }
  const latent = ltxClipDims(
    shot.width,
    shot.height,
    resolveLtxTargetPixels({
      pinnedBudgetId: shot.ltxRenderBudgetId,
      projectBudgetId: project.ltxRenderBudgetId,
    } as Parameters<typeof resolveLtxTargetPixels>[0]),
  );
  if (width * height < latent.width * latent.height) {
    return {
      outcome: "refused",
      error: `That image is ${width}x${height}; this shot renders from a ${latent.width}x${latent.height} start frame, and a smaller one would only be upscaled into softness.`,
      width,
      height,
    };
  }

  const subfolder = `keyframe/projects/${projectId}/shots/${shotId}`;
  const ref: ComfyRef = await saveOutputFile(subfolder, `${input.filenameStem}_${randomUUID()}.${extension}`, bytes);
  const discard = () => fs.rm(refToPath(ref), { force: true }).catch(() => undefined);
  try {
    await assertLtxReferenceStartFrameShape(project, shot, ref);
  } catch (error) {
    await discard();
    return { outcome: "refused", error: error instanceof Error ? error.message : "That frame is the wrong shape for this shot.", width, height };
  }

  const adoption = await commitShotKeyframeAdoption(projectId, shotId, ref, undefined, input.labOrigin ? { labOrigin: input.labOrigin } : {});
  if (adoption.outcome === "missing") {
    await discard();
    return { outcome: "missing" };
  }
  if (adoption.outcome === "busy") {
    await discard();
    return { outcome: "busy" };
  }
  return { outcome: "adopted", shot: adoption.shot!, ref };
}
