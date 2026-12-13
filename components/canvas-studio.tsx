"use client";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CharacterLibrary } from "@/components/character-library";
import { LocationLibrary } from "@/components/location-library";
import { ItemLibrary } from "@/components/item-library";
import { IngredientsGallery } from "@/components/ingredients-gallery";
import Link from "next/link";
import { getCapabilities } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { optionTone, PAGE_TITLE } from "@/components/ui/primitives";
import { Icon, type IconName } from "@/components/ui/icon";
import type { Character, DesignAsset, Location } from "@/lib/projects/types";
import type { CharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-recipe";
import { CANVAS_TABS } from "@/lib/projects/resource-kinds";

// DERIVED from the resource-kind registry, not restated here. The studio used to
// hardcode this list beside three hardcoded library panels, so adding a kind meant
// editing the shell. The tab set is now a projection of the kinds themselves —
// the first real instance of `CANVAS_V2_DESIGN.md` §3d. The panels are still
// per-kind components; that is step 4.
const TABS = CANVAS_TABS;
// The Renders tab is capability-gated (LTX Ingredients), so it lives outside the
// base TABS and is appended only when the model is installed.
const RENDERS_TAB = { id: "renders", label: "Renders", emoji: "🎞" } as const;
type TabId = (typeof TABS)[number]["id"] | typeof RENDERS_TAB.id;
/** Each library's glyph on its tab, from the header's own icon set (the registry's emoji stay the registry's). */
const TAB_ICON: Record<TabId, IconName> = { characters: "user", items: "box", locations: "pin", renders: "film" };
type CountedTab = Exclude<TabId, "renders">;

/**
 * The Canvas Studio: one home for every reusable asset. Formerly three separate
 * nav pages (Characters / Locations) plus a per-project Canvas tab — now a single
 * tabbed studio over the global libraries. All three panels stay mounted (hidden,
 * not unmounted) so switching tabs preserves each library's edits + in-flight
 * render polls. The active tab is reflected in `?tab=` so the old /characters and
 * /locations URLs can deep-link straight in.
 */
export function CanvasStudio({
  characters,
  items,
  locations,
  managedReferenceEngine,
  lookRefusal,
  kleinPlates,
}: {
  characters: Character[];
  items: DesignAsset[];
  locations: Location[];
  /** The engine this machine draws managed character views with, from the server (2026-09-28). */
  managedReferenceEngine?: CharacterManagedReferenceEngine;
  /** Why this machine cannot draw a character look, or null, from the server (2026-09-28). */
  lookRefusal?: string | null;
  /** Whether this machine draws location plates and item references with klein base (the DGX Spark, 2026-09-28). */
  kleinPlates?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  /*
   * HOW MANY EACH LIBRARY HOLDS, on its tab (2026-11-17). The server's lists seed it, and each library reports its
   * own count as it creates and deletes, so a tab never shows a number its library has moved past. Reporting only.
   */
  const [counts, setCounts] = useState<Record<CountedTab, number>>(() => ({
    characters: characters.length,
    items: items.length,
    locations: locations.length,
  }));
  const [reportCount] = useState(() => {
    const report = (tab: CountedTab) => (count: number) =>
      setCounts((current) => (current[tab] === count ? current : { ...current, [tab]: count }));
    return { characters: report("characters"), items: report("items"), locations: report("locations") };
  });

  // Capability-gated LTX payoff: the composer + Renders tab only appear when the
  // IC-LoRA is installed. Absent → the studio is exactly the normal asset library.
  const [ltxReady, setLtxReady] = useState(false);
  useEffect(() => {
    getCapabilities()
      .then((c) => setLtxReady(c.ltxIngredients))
      .catch(() => setLtxReady(false));
  }, []);

  /*
   * A stale `?compose=<characterId>` bookmark is stripped, unconditionally.
   *
   * The link that produced it ("Use in a scene" on a character card) was deleted
   * on 2026-08-21, and the composer it opened was deleted on 2026-08-23. The
   * branch here used to be conditional on INGREDIENTS_RENDERING_ENABLED, which
   * has been a hardcoded false throughout - so the strip was already the only
   * reachable arm. It is now written as the only arm.
   */
  const composeParam = params.get("compose");
  useEffect(() => {
    if (!composeParam) return;
    router.replace("/canvas?tab=characters", { scroll: false });
  }, [composeParam, router]);

  const tabs = ltxReady ? [...TABS, RENDERS_TAB] : TABS;
  const raw = params.get("tab");
  const active: TabId = tabs.some((t) => t.id === raw) ? (raw as TabId) : "characters";
  const setTab = (id: TabId) => router.replace(`/canvas?tab=${id}`, { scroll: false });

  return (
    <div data-canvas-studio className="space-y-6 max-sm:-mx-1">
      {/*
        THE CANVAS STUDIO'S HEADER (owner, 2026-11-17: "canvas studio needs a updated vibe of the branding as well").
        The studio home's language: the crumb as an eyebrow, the title with its gradient word, one plain sentence of
        what the page is for, and the libraries it holds as a lit segmented control on the header's glass, each with
        its count. The tabs are the same buttons, with the same action and the same aria-current.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_22rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">Canvas Studio</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Your <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">cast</span>{" "}&amp; world
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            The people, places and things your films reuse. <span className="text-fg">Make them once; every film can call on them.</span>
          </p>
        </div>
        {/* On a phone the tabs are a grid two wide, so no library's name is cut to fit. */}
        <nav aria-label="Canvas libraries" className="zb-hdr-chip grid w-full min-w-0 grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-1 rounded-2xl p-1 sm:flex sm:w-auto">
          {tabs.map((t) => {
            const on = active === t.id;
            const count = t.id === "renders" ? null : counts[t.id];
            return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={on ? "page" : undefined}
              className={cn(
                "focusable flex min-w-0 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors sm:px-4",
                optionTone(on),
                on && "shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-accent)_40%,transparent),0_0_24px_-8px_var(--color-accent)]",
              )}
            >
              <Icon name={TAB_ICON[t.id]} size={15} className="shrink-0" />
              <span className="truncate">{t.label}</span>
              {count !== null && (
                <span className={cn("shrink-0 font-mono text-2xs tabular-nums", on ? "text-accent/80" : "text-muted/70")}>{count}</span>
              )}
            </button>
            );
          })}
        </nav>
      </header>
      {/*
        "🧬 Compose with LTX 2.5" was removed on 2026-08-23 with the composer it
        opened. Both sat behind INGREDIENTS_RENDERING_ENABLED, a hardcoded
        false, so neither could ever appear: 316 lines of panel that could not
        mount, behind a button that could not render.

        The reference-sheet lane itself is very much alive - it is what a cast
        Shot renders on, and it was validated end to end on 2026-08-23 at
        identity_anchor 0.724. What died here is the LEGACY Canvas composer,
        which patched a deleted 2.3 template and predates that lane entirely.
        */}

      <div className={active === "characters" ? "" : "hidden"}>
        <CharacterLibrary initial={characters} managedReferenceEngine={managedReferenceEngine} lookRefusal={lookRefusal} onCount={reportCount.characters} />
      </div>
      <div className={active === "items" ? "" : "hidden"}>
        <ItemLibrary initial={items} kleinPlates={kleinPlates} onCount={reportCount.items} />
      </div>
      <div className={active === "locations" ? "" : "hidden"}>
        <LocationLibrary initial={locations} kleinPlates={kleinPlates} onCount={reportCount.locations} />
      </div>
      {ltxReady && active === "renders" && <IngredientsGallery />}
    </div>
  );
}
