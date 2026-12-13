import "server-only";

import type { LabLatentCeiling } from "@/lib/lab/lab-modes";
import { labModeOffers } from "@/lib/lab/lab-package-bindings";

/**
 * THE UPSCALE TOOL'S ENGINE ROWS, READ ONE WAY (wave 2, 2026-11-23). The tool's own plan (`lab-upscale-server.ts`)
 * builds its two engine rows from these, and the Director's fixed 4K reply (`operation-catalogue.ts`) says what the
 * tool does from the same rows, so the reply cannot promise a whole-clip 4K copy the tool would refuse: the LTX
 * engine's host offer, its refusal, and whether its window ceiling is measured are this module's, not a retyped copy.
 */

export type LabUpscaleEngineId = "master" | "ltx-pixel-x2";

export interface LabUpscaleEngineOffer {
  readonly id: LabUpscaleEngineId;
  readonly label: string;
  readonly note: string;
  readonly available: boolean;
  readonly refusal: string | null;
  readonly unmeasured: boolean;
}

/** The CPU master for a clip: its label, what it does, and why the tool refuses it on a machine without a 10-bit encoder. */
export const LAB_UPSCALE_MASTER_VIDEO = Object.freeze({
  label: "Master only (CPU)",
  note: "A lanczos resample and a 10-bit master (slow, CRF 12) with an 8-bit proxy; audio copied bit for bit; no interpolation, no sharpening. Invents no detail.",
  encoderRefusal: "This ffmpeg has no 10-bit libx265 or libx264; nothing is written at 8 bits instead.",
});

/** The CPU resample for a still. */
export const LAB_UPSCALE_MASTER_STILL = Object.freeze({
  label: "Resize only (CPU, lanczos PNG)",
  note: "A lanczos resample to a lossless PNG. Invents no detail.",
});

/** The LTX x2 engine's offer on a host: the Lab mode's own offer (`labModeOffers`), whatever the source. */
export function labUpscaleLtxOffer(hardwareProfileId: string) {
  return labModeOffers(hardwareProfileId).find((offer) => offer.mode === "upscale")!.engines.find((engine) => engine.id === "ltx-pixel-x2")!;
}

/** The master row the tool shows for a source: a still always resizes; a clip needs a 10-bit encoder. */
export function labUpscaleMasterEngine(isVideo: boolean, encoder: string | null): LabUpscaleEngineOffer {
  return {
    id: "master",
    label: isVideo ? LAB_UPSCALE_MASTER_VIDEO.label : LAB_UPSCALE_MASTER_STILL.label,
    note: isVideo ? LAB_UPSCALE_MASTER_VIDEO.note : LAB_UPSCALE_MASTER_STILL.note,
    available: !isVideo || encoder !== null,
    refusal: isVideo && encoder === null ? LAB_UPSCALE_MASTER_VIDEO.encoderRefusal : null,
    unmeasured: false,
  };
}

/** The LTX x2 row the tool shows for a source on a host, with its window ceiling. */
export function labUpscaleLtxEngine(isVideo: boolean, hardwareProfileId: string, ceiling: LabLatentCeiling): LabUpscaleEngineOffer {
  const ltx = labUpscaleLtxOffer(hardwareProfileId);
  return {
    id: "ltx-pixel-x2",
    label: "LTX detail x2 (GPU, 10-bit windows)",
    note: `The x2 pixel IC-LoRA regenerates the clip at twice the size: it invents detail, it does not restore it. Then the same master. ${ceiling.note}`,
    available: isVideo && ltx.offeredHere,
    refusal: !isVideo ? "A still has no LTX upscaler; the image model for stills is not installed." : ltx.offeredHere ? null : (ltx.refusal ?? "Not on this machine."),
    unmeasured: ceiling.status === "unmeasured",
  };
}
