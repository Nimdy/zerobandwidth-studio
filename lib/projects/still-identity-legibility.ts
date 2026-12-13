import "server-only";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { inspectKeyframe, type KeyframeMeasure } from "@/lib/qa/render-gate";
import {
  IDENTITY_FACE_SIZE_EVIDENCE,
  type IdentityFaceSizeEvidence,
} from "@/lib/studio/kernel/verdict";
import type { ComfyRef } from "./types";

/**
 * ADVISORY check that a rendered still has enough face to carry its character
 * into the clip that will be built on it.
 *
 * ## Why this exists
 *
 * A clip cannot recover identity its keyframe threw away. MEASURED 2026-09-16:
 * a still whose face was too small rendered a generic face rather than the
 * character, and the 5-second clip built from it animated that stranger
 * faithfully for its whole length — her face grew from 69px to 127px across the
 * take and identity stayed pinned at ~0.30, because the video model held
 * temporal consistency with a frame 0 that had already lost her. The converse
 * held just as tightly: keyframes at 0.560 and 0.490 transferred to frame 0 at
 * 0.546 and 0.483.
 *
 * So the keyframe is both the ceiling and the floor, and the cheapest moment to
 * catch a doomed shot is the instant the still lands — before a producer spends
 * five GPU minutes animating a face that was never theirs. That is what this
 * reports, and the reason it sits here rather than on the clip lane.
 *
 * ## Why a warning and never a refusal
 *
 * The artist owns framing. A full-body wide is the RIGHT shot for establishing a
 * space, for blocking, for a silhouette — it is simply not a shot to expect a
 * face from, and refusing it would substitute a measurement for a directing
 * decision. This reports; the artist decides.
 *
 * It also must never reach the render gate's `verdict: "fail"`, which drives
 * auto-retake with a fresh seed. Framing comes from the instruction, not the
 * seed, so a retake of a wide shot is another wide shot: that guard would burn
 * GPU forever and never converge.
 *
 * ## The thresholds are PER RIG, and that is not a detail
 *
 * `IDENTITY_FACE_SIZE_EVIDENCE` is keyed by hardware profile because the two
 * rigs measured incompatible numbers: the 5090 scored 0.7181 at a 101px face and
 * the Spark scored 0.321 at 98px. A single global threshold would have fired on
 * the 5090 reading and called a 0.718 face a stranger, which is exactly the kind
 * of confident wrongness an advisory must never produce.
 *
 * A rig with no measured evidence says NOTHING. Silence is correct there: this
 * cannot borrow another rig's numbers, because face size is one of five
 * variables and the other four differ between any two measurements (see the
 * kernel constant's own note). Between a rig's two numbers is genuinely
 * UNMEASURED and is reported as such — a confident-sounding midpoint would be
 * invention wearing a constant's clothes.
 *
 * NOTE the detector: `inspect_keyframe.py` finds FRONTAL faces by design. A
 * deliberate back view or a strong profile reads as no face, which is why that
 * case is reported as unknown rather than as a failure.
 */

export type StillIdentityLegibilityLevel =
  /** Measured at or above the size where the character was preserved. */
  | "preserved"
  /** Between the measured-lost and measured-preserved sizes. */
  | "unmeasured"
  /** At or below the size measured to render a generic face instead. */
  | "lost"
  /** No frontal face: a back view or profile, or nobody in frame. */
  | "no-frontal-face"
  /** The shot casts nobody, so no character can be lost. */
  | "no-cast"
  /** This rig has measured nothing, so this refuses to borrow another's numbers. */
  | "unmeasured-rig";

export interface StillIdentityLegibility {
  readonly level: StillIdentityLegibilityLevel;
  /** Face height in pixels — the unit that survives a geometry change. */
  readonly faceHeightPixels: number | null;
  readonly faceHeightRatio: number | null;
  readonly frameHeight: number | null;
  /** Null when there is nothing worth saying. */
  readonly warning: string | null;
}

function pixels(measure: Pick<KeyframeMeasure, "faceHeightRatio" | "height">): number {
  return Math.round(measure.faceHeightRatio * measure.height);
}

/**
 * Pure policy — testable without a filesystem, a GPU or Python.
 *
 * `castCount` is how many characters the shot casts. A shot with no cast has no
 * identity to lose, and saying anything about its framing would be noise.
 */
export function judgeStillIdentityLegibility(
  measure: Pick<KeyframeMeasure, "faceHeightRatio" | "height">,
  castCount: number,
  hardwareProfileId: string | null | undefined,
): StillIdentityLegibility {
  const frameHeight = measure.height;
  const evidence: IdentityFaceSizeEvidence | undefined = hardwareProfileId
    ? IDENTITY_FACE_SIZE_EVIDENCE[hardwareProfileId]
    : undefined;
  if (!evidence) {
    return {
      level: "unmeasured-rig",
      faceHeightPixels: null,
      faceHeightRatio: null,
      frameHeight,
      warning: null,
    };
  }
  if (castCount <= 0) {
    return {
      level: "no-cast",
      faceHeightPixels: null,
      faceHeightRatio: null,
      frameHeight,
      warning: null,
    };
  }
  if (!(measure.faceHeightRatio > 0)) {
    return {
      level: "no-frontal-face",
      faceHeightPixels: null,
      faceHeightRatio: measure.faceHeightRatio,
      frameHeight,
      warning:
        "No frontal face was found in this still, so nothing here can say whether the character survived it. "
        + "That is expected for a deliberate back view or a strong profile. If this shot was meant to show a face, "
        + "look at it before building a clip on it: a clip cannot recover identity its first frame does not have.",
    };
  }
  const faceHeightPixels = pixels(measure);
  const common =
    `Face is ${faceHeightPixels}px tall (${(measure.faceHeightRatio * 100).toFixed(0)}% of a ${frameHeight}px frame).`;
  const consequence =
    " A clip cannot recover identity its keyframe threw away — the first frame is the ceiling for the whole take.";

  if (faceHeightPixels >= evidence.preservedAtOrAbove) {
    return {
      level: "preserved",
      faceHeightPixels,
      faceHeightRatio: measure.faceHeightRatio,
      frameHeight,
      warning: null,
    };
  }
  if (faceHeightPixels <= evidence.lostAtOrBelow) {
    return {
      level: "lost",
      faceHeightPixels,
      faceHeightRatio: measure.faceHeightRatio,
      frameHeight,
      warning:
        `${common} At this size a still was MEASURED to render a generic face rather than the character — `
        + `scoring below the two-different-people floor against the character's own reference. `
        + `Frame tighter (about ${evidence.preservedAtOrAbove}px of face, ${evidence.provenance}) if this character needs to read. `
        + `A wide shot is still the right choice for a space, for blocking or for a silhouette.${consequence}`,
    };
  }
  return {
    level: "unmeasured",
    faceHeightPixels,
    faceHeightRatio: measure.faceHeightRatio,
    frameHeight,
    warning:
      `${common} That is between the sizes this rig has measured: identity was lost at `
      + `${evidence.lostAtOrBelow}px and held at ${evidence.preservedAtOrAbove}px (${evidence.provenance}), and nothing has measured in between. `
      + `Check the face by eye before building a clip on it.${consequence}`,
  };
}

/**
 * Never throws and never blocks anything.
 *
 * The probe shells out to Python and loads models, so it can be slow, cold or
 * absent. A still the artist already has must not become un-usable because an
 * advisory instrument was unavailable — the failure mode here is silence.
 */
export async function inspectStillIdentityLegibility(
  ref: ComfyRef,
  castCount: number,
  hardwareProfileId: string | null | undefined,
): Promise<StillIdentityLegibility | null> {
  let measure;
  try {
    measure = await inspectKeyframe(refToPath(ref));
  } catch {
    return null;
  }
  return judgeStillIdentityLegibility(measure, castCount, hardwareProfileId);
}
