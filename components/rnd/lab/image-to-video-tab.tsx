"use client";

import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import type { LabInputView } from "@/components/rnd/lab/run-card";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabVideoTab } from "@/components/rnd/lab/video-tab";

/**
 * IMAGE → VIDEO, the tab the R&D Lab opens on (lab plan step 5).
 *
 * Owner: "here is an image, make a video, see what happens". A start picture
 * (dropped, pasted, chosen, or picked from a Lab still or a shot keyframe),
 * optionally an end picture for first-and-last, the words, Render. House runs
 * the production clip lanes UNCHANGED through their own Declared Slots, so a
 * result here is a true control for the shot lane
 * (tests/lab-house-parity.test.mjs); Custom runs the Lab fork whose quality
 * levers are slots (tests/lab-ltx-graph-parity.test.mjs), and Max is House
 * until the owner promotes a rung from a two-seed ladder.
 */
export function LabImageToVideoTab(props: {
  offer: LabModeOffer;
  offers: readonly LabModeOffer[];
  masterEncode?: LabMasterEncode;
  /** [start, end?]: see LabVideoTab's handoff. */
  handoff: readonly (LabInputView | null)[];
  onHandoffConsumed: () => void;
  promptHandoff?: string | null;
  onPromptHandoffConsumed?: () => void;
  onOpenRun: (runId: string) => void;
  onCompare: (a: string, b: string) => void;
  onLadder?: (runId: string) => void;
  onBrowse?: (q: string) => void;
  /** A finished take handed to Video → Video as its clip ("Use in Video → Video" on the stage). */
  onSendClip?: (choice: LabSourceChoice) => void;
}) {
  return <LabVideoTab mode="i2v" {...props} />;
}
