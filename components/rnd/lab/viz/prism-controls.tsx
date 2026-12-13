"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { optionTone } from "@/components/ui/primitives";
import {
  prismArmStep,
  prismLatentFrameText,
  prismSigmaText,
  prismStageName,
  prismSteps,
  type PrismIndex,
  type PrismRamp,
  type PrismSelection,
  type PrismStepRef,
} from "@/lib/lab/viz/prism-view";

/**
 * THE PRISM'S STEP SCRUBBER AND ITS LATENT FRAMES, under the picture.
 *
 * The scrubber is a radio group of the take's real steps, stage 1's then
 * stage 2's, each named by its number and the σ the model ran at: choosing
 * one is a HARD CUT to that step's tensors (nothing between two steps is
 * drawn, and no σ between two recorded ones is printed). One tab stop; the
 * arrows move the step, as the view radios move the view.
 *
 * The frame strip is the chosen arm's change per latent frame at this step
 * (the route's per-latent-frame relative L2), one bar per latent frame on
 * one scale for the whole take; pressing a bar paints that latent frame.
 */

export function PrismStepScrubber({ index, selection, onSelect }: { index: PrismIndex; selection: PrismSelection; onSelect: (step: PrismStepRef) => void }) {
  const steps = prismSteps(index);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const here = Math.max(0, steps.findIndex((entry) => entry.stage === selection.stage && entry.step === selection.step));
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? Math.min(steps.length - 1, here + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? Math.max(0, here - 1)
        : event.key === "Home" ? 0
          : event.key === "End" ? steps.length - 1
            : -1;
    if (next < 0) return;
    event.preventDefault();
    onSelect(steps[next]);
    refs.current[next]?.focus();
  };
  const stages = index.stages.map((stage) => ({ stage, steps: steps.filter((entry) => entry.stage === stage.stage) }));
  return (
    <div role="radiogroup" aria-label="Prism step: stage 1's steps, then stage 2's; each a hard cut to that step's tensors" onKeyDown={onKeyDown} className="flex flex-wrap items-end gap-x-2 gap-y-1">
      {stages.map(({ stage, steps: own }) => (
        <div key={stage.stage} className="flex min-w-0 flex-wrap items-end gap-0.5">
          <span className="mr-0.5 self-center font-mono text-3xs uppercase tracking-wider text-muted">{prismStageName(stage.stage).replace("stage ", "S")}</span>
          {own.map((entry) => (
            <button
              key={`${entry.stage}:${entry.step}`}
              ref={(node) => { refs.current[entry.index] = node; }}
              type="button"
              role="radio"
              aria-checked={entry.index === here}
              tabIndex={entry.index === here ? 0 : -1}
              title={`${prismStageName(entry.stage)} step ${entry.step + 1} of ${entry.stageSteps}: σ ${prismSigmaText(entry.sigma)} → ${prismSigmaText(entry.sigmaNext)}, as the tap recorded it`}
              onClick={() => onSelect(entry)}
              className={cn("focusable flex min-w-[2.6rem] flex-col items-center rounded border border-line px-1 py-0.5 font-mono leading-tight", optionTone(entry.index === here))}
            >
              <span className="text-meta font-semibold">{entry.step + 1}</span>
              <span className="text-3xs">σ {prismSigmaText(entry.sigma)}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The largest per-latent-frame value of one arm across the take: the strip's one scale. */
function frameScale(index: PrismIndex, arm: string): number {
  let top = 0;
  for (const stage of index.stages) for (const step of stage.steps) for (const value of step.arms[arm]?.perLatentFrame ?? []) if (typeof value === "number" && value > top) top = value;
  return top > 0 ? top : 1;
}

export function PrismFrameStrip({ index, selection, onSelect }: { index: PrismIndex; selection: PrismSelection; onSelect: (latentFrame: number) => void }) {
  const values = prismArmStep(index, selection)?.perLatentFrame ?? [];
  const top = frameScale(index, selection.arm);
  return (
    <div role="group" aria-label={`Latent frames: ${selection.arm}'s change per latent frame at this step; press one to paint it`} className="space-y-0.5">
      <div className="flex h-10 items-end gap-px">
        {values.map((value, frame) => {
          const height = typeof value === "number" ? Math.max(2, Math.round((value / top) * 36)) : 0;
          const chosen = frame === selection.latentFrame;
          return (
            <button
              key={frame}
              type="button"
              aria-pressed={chosen}
              aria-label={`latent frame ${frame} (${prismLatentFrameText(frame)}): ${typeof value === "number" ? value.toFixed(3) : "not recorded"}`}
              title={`latent frame ${frame} (${prismLatentFrameText(frame)}): ‖${selection.arm} − real‖/‖real‖ ${typeof value === "number" ? value.toFixed(4) : "not recorded"}`}
              onClick={() => onSelect(frame)}
              className={cn("focusable flex h-full min-w-0 flex-1 items-end rounded-sm", chosen ? "bg-accent/15 ring-1 ring-fg/70" : "hover:bg-line/40")}
            >
              <span className={cn("block w-full rounded-t-sm", chosen ? "bg-fg" : "bg-accent/80")} style={{ height }} />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between font-mono text-3xs text-muted">
        <span>latent frame 0 (frame 0 alone)</span>
        <span>per latent frame · one scale for the take, top {top.toFixed(3)}</span>
        <span>{Math.max(0, values.length - 1)}</span>
      </div>
    </div>
  );
}

/** The ramp's legend: 0 to the arm's scale, one hue, clipped above. */
export function PrismRampLegend({ ramp, scale, arm }: { ramp: PrismRamp; scale: number; arm: string }) {
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${ramp(t).join(",")}) ${t * 100}%`).join(", ");
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-3xs text-muted">
      {/* The arm is named in the picture and the readout: here a longer name would wrap the row and take a line from the picture. */}
      <span title={`‖${arm} − real‖ per token / median ‖real‖ token`}>‖arm − real‖ per token / median ‖real‖ token</span>
      <span className="flex items-center gap-1">
        0
        <span aria-hidden="true" className="inline-block h-2 w-24 rounded-sm border border-line" style={{ background: `linear-gradient(to right, ${stops})` }} />
        {scale.toFixed(3)}
      </span>
      <span>the same scale at every step; a token above it is drawn at the top</span>
    </div>
  );
}
