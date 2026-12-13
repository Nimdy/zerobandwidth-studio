import type { LabBench } from "@/lib/lab/viz/bench-types";
import { NOT_RECORDED } from "@/lib/lab/viz/bench-line";
import { timingClause, type StampTiming } from "@/lib/lab/viz/timing-words";

/**
 * THE STAMP ON A SAVED FRAME OR LOOP (pure, client-safe).
 *
 * A picture that leaves the Cockpit carries what it is: the Run, the output's
 * digest, the executed graph's digest, the model manifest's digest, the
 * ComfyUI that ran it and the moment of the one clock, and the sentence that
 * says which parts are drawn rather than measured. The file holds only the
 * canvas and this stamp (the page's provenance tags do not travel with it),
 * so the stamp says for itself where the TIMING came from: a flight record, a
 * provisional trace projection, or nothing at all (schematic), and whether
 * the steps were recorded or spaced for illustration. A loop says how much
 * compute its shown seconds cover. Every frame of a loop also carries the
 * stage's own readout line (the beat, the step, σ), drawn under the picture.
 * Nothing is posted; the viewer downloads the file.
 */

export interface StampOptions extends StampTiming {
  /** Save loop: the shown seconds recorded, and the clock's MAKE compression when the loop starts in MAKE. */
  readonly loop?: { readonly seconds: number; readonly regime: "make" | "play"; readonly compression: number } | null;
}

export function stampLines(bench: LabBench, moment: string, view: string, options: StampOptions): string[] {
  const short = (value: string | null | undefined) => (value ? value.slice(0, 16) : NOT_RECORDED);
  const loop = options.loop ?? null;
  const span = !loop
    ? ""
    : loop.regime === "make"
      ? ` + ${loop.seconds} s shown at ×${loop.compression.toFixed(1)} (about ${Math.round(loop.seconds * loop.compression)} s of MAKE; slower through a held moment, the film at its own rate)`
      : ` + ${loop.seconds} s of the film at its own rate`;
  return [
    `ZeroBandwidth R&D Lab · Visualize · Run ${bench.runId} · ${bench.mode} · ${moment}${span} · ${view}`,
    `output sha256 ${short(bench.output?.sha256)} · graph sha256 ${short(bench.model.graphSha256)} · manifest sha256 ${short(bench.manifest.sha256)} · ComfyUI ${bench.telemetry.engine?.comfyuiVersion ?? NOT_RECORDED}`,
    `${capitalise(timingClause(options))}. Counts, σ ladders and seeds from the receipt; colours measured from the take's pixels; the points' wander, the camera and any held moment are a depiction.`,
  ];
}

function capitalise(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

export function stampFileName(bench: LabBench, moment: string, extension: "png" | "webm" | "mp4"): string {
  return `lab-${bench.runId.slice(0, 8)}-${moment.replace(/[^a-z0-9.]+/gi, "-")}.${extension}`;
}
