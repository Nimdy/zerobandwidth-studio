"use client";

import type { MutableRefObject } from "react";
import { cn } from "@/lib/utils";
import type { PrismLoader } from "@/lib/lab/viz/prism-loader";
import {
  prismArmStanding,
  prismReadout,
  prismStageName,
  prismStepAt,
  type PrismIndex,
  type PrismSelection,
  type PrismStepRef,
} from "@/lib/lab/viz/prism-view";
import type { VizStageApi } from "@/components/rnd/lab/viz/viz-stage";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { PrismStage } from "@/components/rnd/lab/viz/prism-stage";
import { PrismFrameStrip, PrismRampLegend, PrismStepScrubber } from "@/components/rnd/lab/viz/prism-controls";
import { usePrismData } from "@/components/rnd/lab/viz/use-prism-data";

/**
 * THE PRISM LAYER IN THE STAGE COLUMN (Visualize v2 #1, the take view's
 * Prism view): the picture on v1's stage, its readout, the standing its
 * tensors carry, the hard-cut step scrubber, the latent-frame strip and the
 * ramp's legend. Every row is an item of the held column (its root is
 * display: contents at stage-fit, as the Block's stage is), so the picture's
 * fit box is the one row that gives and nothing here scrolls or resizes it.
 */

const STANDING_TONE = { observational: "text-good", "unverified-observation": "text-warm", "never-observational": "text-danger" } as const;

export function PrismStageColumn({
  index,
  selection,
  loader,
  aspect,
  apiRef,
  onSelect,
}: {
  index: PrismIndex;
  selection: PrismSelection;
  loader: PrismLoader;
  aspect: number;
  apiRef: MutableRefObject<VizStageApi | null>;
  onSelect: (next: PrismSelection | ((current: PrismSelection) => PrismSelection)) => void;
}) {
  const data = usePrismData(index, selection, loader);
  const step = prismStepAt(index, selection);
  const arm = selection.arm.toUpperCase();
  const standing = index.standing.video;
  /* The arm's lane stands on its own: an arm the gate never exercised is never observational, whatever the real pass's standing. */
  const armStanding = prismArmStanding(index, selection.arm);
  /* Drawn in the canvas, never as a row that comes and goes: a row of the held column takes its height from the picture. */
  const caveat = selection.latentFrame === 0 ? "Latent frame 0 is the take's frame 0 alone: the fixed map draws it in other colours than the rest, so compare frame 0 with frame 0." : null;
  const status = data.error
    ? `The Prism could not read this step: ${data.error}`
    : `reading ${step ? `${prismStageName(step.stage)} step ${step.step + 1}` : "the step"}…`;
  const readout = prismReadout(index, selection);
  return (
    <div data-prism-layer className="flex flex-col gap-2 stage-fit:contents">
      <PrismStage
        planes={data.planes}
        aspect={aspect}
        status={status}
        apiRef={apiRef}
        readout={readout}
        labels={{
          caveat,
          real: `REAL guess · ${index.labels.depiction}`,
          arm: `${arm} guess · ${index.labels.depiction}`,
          map: `‖${selection.arm} − real‖ per token`,
          overlay: `the change over the real guess`,
        }}
      />
      {/*
        Three lines of one line each where the stage is held (stage-fit:truncate, the whole sentence in the title and
        in the panel beside): the standing of the real pass, the chosen arm's own, and what every lane is. Wrapped,
        an arm's longer label took a line from the picture each time the arm changed (1280x720: 401.5 to 374.1 px).
      */}
      <div data-prism-standing-line={armStanding.standing} className="space-y-0.5 text-2xs">
        <p title={standing.reason} className={cn("[overflow-wrap:anywhere] stage-fit:truncate", STANDING_TONE[standing.standing])}>
          <span className="font-semibold">These tensors: the real pass</span> {standing.label}
        </p>
        <p title={armStanding.reason} className={cn("[overflow-wrap:anywhere] stage-fit:truncate", STANDING_TONE[armStanding.standing])}>
          <span className="font-semibold">{arm}</span> {armStanding.label} · {index.arms.find((entry) => entry.arm === selection.arm)?.tag ?? "unknown arm"}
        </p>
        <p title={`${index.labels.oneStep} · ${index.labels.seed}`} className="text-muted [overflow-wrap:anywhere] stage-fit:truncate">
          {index.labels.oneStep} · {index.labels.seed}
        </p>
      </div>
      <PrismStepScrubber index={index} selection={selection} onSelect={(next: PrismStepRef) => onSelect((current) => ({ ...current, stage: next.stage, step: next.step, latentFrame: Math.min(current.latentFrame, Math.max(0, (index.stages.find((entry) => entry.stage === next.stage)?.grid?.frames ?? 1) - 1)) }))} />
      <PrismFrameStrip index={index} selection={selection} onSelect={(latentFrame) => onSelect((current) => ({ ...current, latentFrame }))} />
      <PrismRampLegend ramp={data.ramp} scale={data.scale} arm={selection.arm} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
        <span className="flex items-center gap-1"><ProvenanceTag kind="tap" detail="the real and the arm's predictions at this step, read only when their bytes re-hash to the receipt; the map and both pictures are derived from exactly those files" />maps, guesses</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="tap" detail="each step's σ as cockpit-taps recorded it in the tap stream (float32, shown to six significant figures)" />σ per step</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="depiction" detail={`${index.labels.depiction}: ComfyUI's LTXAV latent2rgb preview table, a fixed linear map of the 128 channels, drawn one cell per token`} />the two guesses</span>
      </div>
    </div>
  );
}
