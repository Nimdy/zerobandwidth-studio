import type { BenchModel } from "@/lib/lab/viz/bench-model";
import type { DevelopState, DevelopTiming } from "@/lib/lab/viz/develop-script";
import type { StagePlan } from "@/lib/lab/viz/stage-plan";
import type { StageView } from "@/lib/lab/viz/stage-scene";

/**
 * THE STAGE'S READOUT LINE (pure, client-safe): what the develop is doing at
 * this moment, in words, over the picture and on every frame of a saved loop.
 *
 * A sampler step is named by its OWN two ladder values, "σ 0.975 → 0.909375":
 * the σ the model is evaluated at and the σ it steps the latent to. Nothing
 * between them is a σ the Run held, so none is printed (review, 2026-09-27:
 * an interpolated "σ 0.9975" was shown under a "receipt" tag). A stage's
 * first step on a recorded timeline starts with its sampler's span, which
 * holds the model load, and says so. Written in its own case: a CSS
 * uppercase would turn σ into Σ, a different letter.
 */

function thousands(value: number): string {
  return value.toLocaleString("en-US");
}

/** A ladder value as the receipt writes it: 1.0 and 0.0 keep their decimal, the rest as recorded. */
export function sigmaText(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

export interface StageReadoutContext {
  readonly model: BenchModel;
  readonly plan: Pick<StagePlan, "grid" | "parentPositions">;
  readonly stepTiming: DevelopTiming;
  readonly view: StageView;
}

export function stageReadout(state: DevelopState | null, context: StageReadoutContext): string {
  if (!state?.beat) {
    return context.view === "develop"
      ? "PLAY · the film on the block's front face, its time running back along the top and side"
      : context.view === "block"
        ? "PLAY · the take as a block of space and time: drag to turn it"
        : "PLAY · the take, as the file holds it";
  }
  const span = state.activeSpan;
  const node = span ? ` · node ${span.nodeId} ${span.classType ?? ""}`.trimEnd() : "";
  if (state.beat.id === "stage" && state.step !== null) {
    const stage = context.model.stages.find((entry) => entry.index === state.stage);
    const steps = stage?.steps ?? "?";
    let text = state.sigmaKnown && state.sigmaFrom !== null && state.sigmaTo !== null
      ? `STAGE ${state.stage} · step ${state.step} of ${steps} · σ ${sigmaText(state.sigmaFrom)} → ${sigmaText(state.sigmaTo)}`
      : `STAGE ${state.stage} · step ${state.step} of ${steps} · σ computed in-graph, not recorded`;
    if (state.stage && state.stage > 1 && state.step === 1 && stage?.ladder.kind === "literal") text += ` · re-noised to ${sigmaText(stage.ladder.sigmas[0])}`;
    if (state.slab0Mask !== null) text += ` · slab 0 mask ${Number(state.slab0Mask.toFixed(3))}`;
    if (state.stepIncludesLoad) text += " · includes the model load; ComfyUI does not report where it ends";
    if (context.stepTiming === "illustrative timing") text += " · step timing illustrative";
    else if (context.stepTiming === "no timeline recorded") text += " · timing schematic";
    return text;
  }
  if (state.beat.id === "upsample") {
    const drawn = context.plan.grid.width * context.plan.grid.height * context.plan.grid.latentFrames;
    return `LATENT UPSAMPLER · every point splits 2x2${context.plan.parentPositions ? ` · ${thousands(context.plan.parentPositions)} → ${thousands(drawn)}` : ""}${node}`;
  }
  if (state.beat.id === "decode") return `DECODE · the take's own colours arrive${node}`;
  if (state.beat.id === "save") return `SAVE · the block folds into the film${node}`;
  return `SETUP · weights, the prompt, the image${node}`;
}
