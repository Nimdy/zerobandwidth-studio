import type { BenchClockFine } from "@/lib/lab/viz/bench-clock";
import type { DevelopScript } from "@/lib/lab/viz/develop-script";

/**
 * WHAT THE MAKE CLOCK IS ALLOWED TO CALL ITS TIME (pure, client-safe).
 *
 * One place words the MAKE timing, for every surface that shows it: the
 * stage's clock, the rail's label and the stamp on a saved frame or loop. A
 * saved file carries only the canvas and its stamp, never the page's
 * provenance tags, so the stamp has to say for itself what the page says
 * around it (review, 2026-09-27: a Run with no timeline was stamped "timing
 * ... from the Run's receipt, flight record and pixels" and its made-up
 * durations were labelled "of ComfyUI compute").
 *
 *   recorded       node spans from the flight record (or, provisionally, the
 *                  trace table's rows): "of compute";
 *   no timeline    schematic beats. Fitted to the receipt's ComfyUI window
 *                  where it has one (the total is recorded, the division is
 *                  drawn), otherwise every duration is drawn. Never "compute".
 * Steps are "recorded" only when every step of every stage was; otherwise they
 * are "illustrative", spaced evenly inside their sampler's span.
 */

export function clockMinutes(ms: number): string {
  return `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(1).padStart(4, "0")}`;
}

function railSeconds(ms: number): string {
  return ms >= 60_000 ? clockMinutes(ms) : `${(ms / 1000).toFixed(1)} s`;
}

function shownFactor(fine: Pick<BenchClockFine, "compression" | "rate" | "held">): string {
  return fine.held
    ? `shown ×${fine.rate.toFixed(1)}, held (×${fine.compression.toFixed(1)} elsewhere)`
    : `shown ×${fine.compression.toFixed(1)}`;
}

/** The stage's clock readout: where in MAKE (or PLAY) the one clock is, and what kind of time that is. */
export function clockText(fine: BenchClockFine, script: Pick<DevelopScript, "timing" | "schematic">): string {
  if (fine.regime === "play") return `PLAY · frame ${fine.frame + 1} / ${fine.frames} · ${(fine.frame / fine.fps).toFixed(2)} s`;
  const where = `${clockMinutes(fine.computeMs)} / ${clockMinutes(fine.makeTotalMs)}`;
  if (script.timing === "recorded") return `MAKE · ${where} of compute · ${shownFactor(fine)}`;
  const what = script.schematic === "receipt window" ? "schematic beats in the receipt's window" : "schematic, not recorded";
  return `MAKE · ${where} ${what} · ${shownFactor(fine)}`;
}

/** The rail's MAKE label, wide and narrow. */
export function railMakeLabel(script: Pick<DevelopScript, "timing" | "schematic" | "totalMs">, narrow: boolean): string {
  if (script.timing === "recorded") return narrow ? `MAKE ${railSeconds(script.totalMs)}` : `MAKE · ${railSeconds(script.totalMs)} of ComfyUI compute`;
  if (script.schematic === "receipt window") {
    return narrow ? `MAKE ${railSeconds(script.totalMs)} · schematic` : `MAKE · ${railSeconds(script.totalMs)} receipt window · beats schematic, not recorded`;
  }
  return narrow ? "MAKE · schematic" : "MAKE · schematic durations, nothing recorded";
}

export interface StampTiming {
  readonly script: Pick<DevelopScript, "timing" | "stepTiming" | "schematic" | "totalMs">;
  /** The flight record's own one-line label (`flight record · live`, `provisional · expires …`, `no timeline recorded`). */
  readonly flightLabel: string;
}

/** The stamp's sentence about timing: where the beats and the steps came from, or that they were drawn. */
export function timingClause({ script, flightLabel }: StampTiming): string {
  if (script.timing !== "recorded") {
    return script.schematic === "receipt window"
      ? `timing: schematic, nothing recorded (the beats are drawn to fill the receipt's ${(script.totalMs / 1000).toFixed(1)} s ComfyUI window)`
      : "timing: schematic, nothing recorded (every duration is drawn)";
  }
  const source = flightLabel.startsWith("provisional") ? "the trace table's rows (provisional)" : "the flight record";
  const whole = /incomplete/.test(flightLabel) ? ", which is incomplete" : "";
  const steps = script.stepTiming === "recorded" ? "every step at its recorded time" : "steps: illustrative, spaced evenly inside their sampler's span";
  return `timing: node spans from ${source}${whole}; ${steps}`;
}
