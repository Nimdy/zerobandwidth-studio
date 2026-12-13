import { LabShell } from "@/components/rnd/lab/lab-shell";
import { LAB_DEFAULT_TAB, labTabFromQuery } from "@/lib/lab/lab-tabs";
import { modelFactCounts } from "@/lib/rnd/model-fact-counts";
import { labModeOffers } from "@/lib/lab/lab-package-bindings";
import { currentRuntimePolicy, hostLabelForProfileId } from "@/lib/system/hardware/profiles";
import { currentEncodeProfile } from "@/lib/system/hardware/encode-profile";
import { parseVisualizeLink } from "@/lib/lab/viz/viz-link";
import { parseRunsLink } from "@/lib/lab/lab-take-url";
import { parseTrainLink } from "@/lib/training/train-link";
import { RESEARCH_RND_WORKSPACES } from "@/lib/research/lab-extensions";

export const dynamic = "force-dynamic";
export const metadata = { title: "R&D Lab · ZeroBandwidth Studio" };

/**
 * THE R&D LAB (rebuilt as tabs, 2026-09-26).
 *
 * Owner: "an easy text to video, image to video and video to video area where
 * we can just test different [things] ... no char/location/items injects, just
 * pure whatever ... here is an image, make a video, see what happens ... OH I
 * LIKE THAT, how do we reproduce that". And: "I DO NOT CARE ABOUT SPEED, I
 * CARE ABOUT QUALITY".
 *
 * So the page is tools first. Each generating tab binds exactly the words and
 * pictures it is given through the ordinary guarded worker, and every result
 * carries a recipe read back from its receipt. The reference cards that used
 * to be this whole page live under Notebook.
 *
 * The tab is `?tab=`; the host decides which engines a tab offers, so this
 * page is rendered per request rather than once at build.
 */
export default async function RndPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const fromQuery = labTabFromQuery(params.tab);
  const policy = currentRuntimePolicy();
  const offers = labModeOffers(policy.id);
  /* What production's clip lanes save with here, so the Lab's House stays production. */
  const masterEncode = currentEncodeProfile().masterClip;
  /*
   * No taller than the window leaves under the header and the main column's
   * padding (about 10rem): Compare fits its stage to the window, and a fixed
   * 900px floor scrolled a 900px-tall window by the header's height for nothing.
   * The shell draws the page crumb itself, so Compare can leave it out; and
   * Compare, which sizes its own stage, drops this floor (it assumed a
   * one-row header, and scrolled a 960x1080 window by 17px where the header
   * wraps to two).
   */
  return (
    <section className="min-h-[min(900px,calc(100dvh-10rem))] w-full min-w-0 space-y-3 has-[[data-lab-shell=compact]]:min-h-0">
      <LabShell
        initialTab={fromQuery ?? LAB_DEFAULT_TAB}
        fromQuery={fromQuery !== null}
        hostLabel={hostLabelForProfileId(policy.id)}
        hostId={policy.id}
        modelFactCounts={modelFactCounts()}
        offers={offers}
        masterEncode={masterEncode}
        visualize={parseVisualizeLink(params)}
        runs={parseRunsLink(params)}
        train={parseTrainLink(params)}
        research={RESEARCH_RND_WORKSPACES}
      />
    </section>
  );
}
