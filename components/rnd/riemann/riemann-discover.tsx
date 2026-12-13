"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { Notice } from "@/components/ui/workbench";
import { useRiemannAtlas } from "@/components/rnd/riemann/use-riemann-atlas";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { GuideFrame, MATH_FONT, type Go } from "@/components/rnd/riemann/riemann-discover-kit";
import { PredictionsGuide, PrimesGuide, ZerosGuide, ZetaGuide } from "@/components/rnd/riemann/riemann-discover-math";
import { CompressionGuide, RoundTripGuide } from "@/components/rnd/riemann/riemann-discover-data";
import { ClaimsGuide, DesignGuide } from "@/components/rnd/riemann/riemann-discover-claims";
import { KeysGuide } from "@/components/rnd/riemann/riemann-discover-keys";
import { GUIDES, guideOf } from "@/lib/riemann/ui/discover";
import type { RiemannLink } from "@/lib/riemann/ui/links";
import type { CapabilitiesView } from "@/lib/riemann/ui/view-model";

/**
 * DISCOVER (/rnd/riemann, the Lab's default view since 2026-12-02): guided questions for someone with no background in
 * the mathematics, on top of the Lab's existing instruments. A rail of nine questions; the open one (in the address
 * as `?view=discover&guide=…`) reads as an experiment: play with a live sketch, run the real governed computation on
 * this machine, read what was measured, and what that does and does not show. The Advanced workstation and Evidence
 * stay one press away from every guide, and every result opens in the view that holds it in full.
 *
 * Mounting reads (GETs only) what the guides draw from: the computed atlas layers, as the Atlas does. Nothing starts
 * until the reader presses a Run, Make or Upload button.
 */
export function RiemannDiscover({ link, capabilities, lab, go }: { link: RiemannLink; capabilities: CapabilitiesView; lab: RiemannLabState; go: Go }) {
  const guide = guideOf(link.guide);
  const index = GUIDES.findIndex((entry) => entry.id === guide.id);
  const { loadComputed } = lab;
  const computedPhase = lab.computed.phase;
  React.useEffect(() => { if (computedPhase === "idle") void loadComputed(); }, [computedPhase, loadComputed]);
  const atlas = useRiemannAtlas(lab);
  const offline = capabilities.connection !== "ready" && capabilities.connection !== "loading";

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-6">
      <nav aria-label="Questions to explore" className="min-w-0 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)] lg:self-start">
        <p className="mb-2 text-meta leading-relaxed text-muted">Pick a question. Play with it, then run the real computation on this machine and see what it shows, and what it doesn&apos;t.</p>
        <ol className="flex min-w-0 gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {GUIDES.map((entry, i) => {
            const on = entry.id === guide.id;
            return (
              <li key={entry.id} className="shrink-0 lg:shrink">
                <button type="button" aria-current={on ? "step" : undefined} onClick={() => go({ guide: entry.id }, "replace")}
                  className={cn("focusable group flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                    on ? "border-accent/55 bg-gradient-to-r from-accent/10 to-brand-violet/10 text-fg" : "border-transparent text-muted hover:border-line hover:text-fg")}>
                  <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-md border text-sm italic", on ? "border-accent/60 text-accent" : "border-line text-muted group-hover:text-fg")} style={{ fontFamily: MATH_FONT }}>{entry.glyph}</span>
                  <span className="min-w-0">
                    <span className="block text-2xs font-semibold tabular-nums text-muted">{i + 1}</span>
                    <span className="block whitespace-nowrap text-meta font-semibold lg:whitespace-normal">{entry.short}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 hidden space-y-1.5 border-t border-line/60 pt-3 text-meta text-muted lg:block">
          <p>Already know your way around?</p>
          <button type="button" onClick={() => go({ view: "overview" })} className="focusable block rounded-sm text-left text-accent hover:underline">Advanced research workstation →</button>
          <button type="button" onClick={() => go({ view: "evidence" })} className="focusable block rounded-sm text-left text-accent hover:underline">Evidence and lineage →</button>
        </div>
      </nav>
      <div className="min-w-0">
        {offline && <Notice tone="warning" title="This installation's Lab could not be reached" className="mb-3">{capabilities.connectionReason ?? "The capabilities route did not answer."} The live sketches still work; running something needs the Lab.</Notice>}
        {capabilities.connection === "ready" && capabilities.enabled === false && <Notice tone="warning" title="The Riemann Lab is turned off on this installation" className="mb-3">{capabilities.enabledReason ?? "Runs cannot start."} The live sketches still work.</Notice>}
        <GuideFrame guide={guide} index={index} total={GUIDES.length}>
          {guide.id === "primes" && <PrimesGuide lab={lab} capabilities={capabilities} atlas={atlas} go={go} />}
          {guide.id === "zeta" && <ZetaGuide lab={lab} capabilities={capabilities} atlas={atlas} go={go} />}
          {guide.id === "zeros" && <ZerosGuide lab={lab} capabilities={capabilities} atlas={atlas} go={go} />}
          {guide.id === "predictions" && <PredictionsGuide lab={lab} capabilities={capabilities} atlas={atlas} go={go} />}
          {guide.id === "compression" && <CompressionGuide lab={lab} capabilities={capabilities} go={go} />}
          {guide.id === "roundtrip" && <RoundTripGuide lab={lab} capabilities={capabilities} go={go} />}
          {guide.id === "claims" && <ClaimsGuide lab={lab} capabilities={capabilities} go={go} />}
          {guide.id === "keys" && <KeysGuide lab={lab} capabilities={capabilities} go={go} />}
          {guide.id === "design" && <DesignGuide lab={lab} capabilities={capabilities} go={go} />}
        </GuideFrame>
      </div>
    </div>
  );
}
