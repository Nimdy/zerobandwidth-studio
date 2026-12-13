"use client";

import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabVideoTab } from "@/components/rnd/lab/video-tab";

/**
 * TEXT → VIDEO (lab plan step 6): "here is a prompt, make a video".
 *
 * The same workbench as Image → Video without the picture wells. It runs the
 * Lab's text-to-video fork, which is the vendor's own switch on the two-stage
 * graph (an empty picture, both image-conditioning nodes bypassed), checked
 * node by node against the image fork in tests/lab-ltx-graph-parity.test.mjs.
 * Production has no text-to-video lane, so House here is production's values
 * on the fork, and the page says so.
 */
export function LabTextToVideoTab(props: {
  offer: LabModeOffer;
  offers: readonly LabModeOffer[];
  masterEncode?: LabMasterEncode;
  promptHandoff?: string | null;
  onPromptHandoffConsumed?: () => void;
  /** A seed handed over with the words (Train's Before column), put in the Seed box for the artist's Render. */
  seedHandoff?: number | null;
  onSeedHandoffConsumed?: () => void;
  adapterHandoff?: LabAdapterHandoff | null;
  onAdapterHandoffConsumed?: () => void;
  onOpenRun: (runId: string) => void;
  onCompare: (a: string, b: string) => void;
  onLadder?: (runId: string) => void;
  onBrowse?: (q: string) => void;
  /** A finished take handed to Video → Video as its clip ("Use in Video → Video" on the stage). */
  onSendClip?: (choice: LabSourceChoice) => void;
}) {
  return <LabVideoTab mode="t2v" {...props} />;
}
