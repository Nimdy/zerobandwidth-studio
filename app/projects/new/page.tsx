import type { Metadata } from "next";
import { NewPiece } from "@/components/studio/new-piece";
import { studioCapability } from "@/lib/studio/kernel/capability";
import { LTX_TWO_STAGE_BF16_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";

/**
 * START A PIECE — phase 01, the surface the rebuild was asked to begin with.
 *
 * The capability contract is resolved on the server and handed down, so the form
 * cannot offer a frame size or a take length the rig does not actually support.
 * When a lane is paused or a geometry changes, this page follows without being
 * edited.
 *
 * LAID OUT WIDE AND SHORT, DESKTOP FIRST (2026-08-29). It was a 768px column
 * centred in a 1900px window, so two thirds of the screen was empty while the
 * Advanced tab ran off the bottom and had to be scrolled -- and a form you
 * scroll is a form where half the decisions are invisible while you make the
 * other half. The owner: "I should[n't] have to scroll cause [it causes]
 * confusion and we do not care about mobile on this."
 *
 * So: one wide container in the app's own content column. Since the studio home's redesign (2026-11-16: "it must
 * feel like the start of something") the page's header is NewPiece's own, in the home's language, beside the switch
 * between starting with the Director and every control by hand; it still reads "Start a piece" at the title size
 * every page shares.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Start a piece · ZeroBandwidth Studio",
  description: "Pick what you are making, give it a name, and tell the Director what it is about.",
};

export default function NewPiecePage() {
  const capability = studioCapability();
  /* BF16 weights are asked only where this machine runs them (owner, 2026-12-09). */
  const modelWeightsOffered = workflowPackageRunsOn(LTX_TWO_STAGE_BF16_PACKAGE_ID, currentRuntimePolicy().id);
  return <NewPiece capability={capability} modelWeightsOffered={modelWeightsOffered} />;
}
