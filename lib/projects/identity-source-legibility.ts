import "server-only";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { GATE, inspectKeyframe } from "@/lib/qa/render-gate";
import type { ComfyRef } from "./types";

/**
 * ADVISORY check that an image about to become identity authority is a
 * photograph of a person rather than a DOCUMENT about one.
 *
 * ## Why this exists
 *
 * Every managed reference is GENERATED FROM the bound Source Artifact, so
 * whatever is in that image is what the model reproduces. On 2026-08-19 a
 * character sheet — a typeset poster carrying a name banner, a
 * CHARACTER/AGE/HEIGHT spec block, a four-up turnaround and three detail crops —
 * was bound as a character's identity source. Four Full Body Runs and roughly
 * fifteen GPU minutes later, every output was a faithful reproduction of the
 * WRONG PANEL: hair pulled back from the small turnaround cell instead of the
 * hero portrait, a short dress where the sheet showed a maxi, bare feet where it
 * showed sandals.
 *
 * Nothing objected, and nothing was broken. The artifact was hash-bound, the
 * source snapshot matched, the payload contract passed, the receipt was
 * truthful. Every guard in the lane was answering "are these the bytes we
 * agreed on?" and the failure was one level up: those bytes were the wrong KIND
 * of image, and no code had an opinion about that.
 *
 * ## Why a warning and never a refusal
 *
 * The producer owns what their character looks like. A legitimate portrait can
 * carry incidental text — a slogan on a shirt, a sign behind them — and refusing
 * those would be a worse failure than the one being prevented. This reports; the
 * caller decides. It is also the reason the check is not on upload: putting a
 * sheet in the inventory is harmless, BINDING it as identity is the problem, so
 * the probe sits where that decision is made.
 *
 * ## The threshold
 *
 * `GATE.maxTextArea` (0.003), reused rather than re-invented. Measured on this
 * rig, 2026-08-19:
 *
 *   the offending character sheet   textAreaRatio 0.03464   22 text regions
 *   a clean cropped headshot        textAreaRatio 0.0        0 text regions
 *
 * An order of magnitude above the constant against exactly zero, so the margin
 * is not delicate. Both numbers came from `inspect_keyframe.py` through the
 * venv at `~/cockpit-audio-venv`, which is the same instrument the render gate
 * uses — not a hand-rolled one.
 *
 * NOTE the calibration provenance: 0.003 was calibrated on OUTPUT-side rendered
 * captions, not on input documents. It is a floor that happens to separate these
 * two cases cleanly, not a tuned input-side threshold. Treat a near-threshold
 * reading as unmeasured rather than meaningful.
 */
export interface IdentitySourceLegibility {
  readonly textAreaRatio: number;
  readonly regionCount: number;
  /** The first few strings read out of the image, for a message worth reading. */
  readonly sample: readonly string[];
  readonly warning: string | null;
}

/**
 * Never throws and never blocks a selection.
 *
 * The probe shells out to Python and loads an OCR model, so it can be slow, cold
 * or absent. A selection that the producer explicitly asked for must not fail
 * because an advisory instrument was unavailable — the failure mode of this
 * function is silence, not refusal.
 */
export async function inspectIdentitySourceLegibility(
  ref: ComfyRef,
): Promise<IdentitySourceLegibility | null> {
  let measure;
  try {
    measure = await inspectKeyframe(refToPath(ref));
  } catch {
    return null;
  }
  const regions = measure.textRegions ?? [];
  const ratio = measure.textAreaRatio ?? 0;
  if (ratio <= GATE.maxTextArea) {
    return { textAreaRatio: ratio, regionCount: regions.length, sample: [], warning: null };
  }
  const sample = regions
    .slice()
    .sort((a, b) => b.areaRatio - a.areaRatio)
    .slice(0, 3)
    .map((region) => region.text.trim())
    .filter((text) => text.length > 0);
  return {
    textAreaRatio: ratio,
    regionCount: regions.length,
    sample,
    warning:
      `This image contains readable text${
        sample.length ? ` (${sample.map((text) => `"${text}"`).join(", ")})` : ""
      }, which usually means a character sheet or a contact sheet rather than a single photograph. `
      + "Every reference view is generated from the bound identity source, so the model will copy whatever it finds here, including a panel that is not the face you meant. "
      + "If this is a sheet, crop the portrait out of it and bind that instead.",
  };
}
