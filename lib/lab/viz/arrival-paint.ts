import { ARRIVAL_NEVER, ARRIVAL_OUTSIDE, type FilmArrivalPair, type FilmArrivalReference } from "@/lib/film/arrival-model";

/**
 * PAINTING THE ARRIVAL MAP (client-safe, pure).
 *
 * The map's samples are the frame each pixel of the edit arrived. At a
 * playhead frame, a pixel that has arrived takes the colour of WHEN it arrived
 * (the ramp runs from the take's first frame to its last), a pixel of the
 * edit still on its way is the pending tone, a pixel that never arrived is
 * hatched, and a pixel outside the edit stays grey. The colours say when,
 * never what colour the pixel was: that is the clip's job beside it.
 */

export interface ArrivalTones {
  /** 256 RGBA entries, early to late. */
  readonly ramp: Uint8ClampedArray;
  readonly pending: readonly [number, number, number];
  readonly outside: readonly [number, number, number];
  readonly hatchA: readonly [number, number, number];
  readonly hatchB: readonly [number, number, number];
}

/** Paint `out` (RGBA, width x height) for the playhead at `frame` of a take of `frames` frames. */
export function paintArrival(samples: Uint16Array, width: number, frames: number, frame: number, tones: ArrivalTones, out: Uint8ClampedArray): void {
  const last = Math.max(1, frames - 1);
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    const at = index * 4;
    let colour: readonly [number, number, number];
    if (value === ARRIVAL_OUTSIDE) colour = tones.outside;
    else if (value === ARRIVAL_NEVER) {
      const x = index % width;
      const y = (index - x) / width;
      colour = ((x + y) >> 2) % 2 === 0 ? tones.hatchA : tones.hatchB;
    } else if (value <= frame) {
      const step = Math.min(255, Math.max(0, Math.round((value / last) * 255))) * 4;
      out[at] = tones.ramp[step];
      out[at + 1] = tones.ramp[step + 1];
      out[at + 2] = tones.ramp[step + 2];
      out[at + 3] = 255;
      continue;
    } else colour = tones.pending;
    out[at] = colour[0];
    out[at + 1] = colour[1];
    out[at + 2] = colour[2];
    out[at + 3] = 255;
  }
}

/** The share of the edit's pixels that have arrived by `frame` (the NEVER ones count against it). */
export function arrivedShare(samples: Uint16Array, frame: number): number | null {
  let inside = 0;
  let arrived = 0;
  for (const value of samples) {
    if (value === ARRIVAL_OUTSIDE) continue;
    inside += 1;
    if (value !== ARRIVAL_NEVER && value <= frame) arrived += 1;
  }
  return inside ? arrived / inside : null;
}

/* ------------------------------------------------------------- the plane -- */

/** The plane's fixed axes: the mix across, what is neither up (clamped to the box, and said so where drawn). */
export const ARRIVAL_PLANE = { alphaMin: -0.1, alphaMax: 1.1, restMax: 0.9 } as const;

export function planePoint(alpha: number, rest: number, width: number, height: number): { x: number; y: number; clamped: boolean } {
  const a = Math.max(ARRIVAL_PLANE.alphaMin, Math.min(ARRIVAL_PLANE.alphaMax, alpha));
  const r = Math.max(0, Math.min(ARRIVAL_PLANE.restMax, rest));
  return {
    x: ((a - ARRIVAL_PLANE.alphaMin) / (ARRIVAL_PLANE.alphaMax - ARRIVAL_PLANE.alphaMin)) * width,
    y: height - (r / ARRIVAL_PLANE.restMax) * height,
    clamped: a !== alpha || r !== rest,
  };
}

/** An SVG path through a trail's frames; a cut (a step of `cutJump` or more) is drawn as a jump, not a stroke through the middle. */
export function planePath(trail: FilmArrivalPair["trail"], width: number, height: number, cutJump = 0.5): string {
  let d = "";
  for (let index = 0; index < trail.alpha.length; index += 1) {
    const { x, y } = planePoint(trail.alpha[index], trail.rest[index], width, height);
    const jumped = index > 0 && Math.abs(trail.alpha[index] - trail.alpha[index - 1]) >= cutJump;
    d += `${index === 0 || jumped ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)} `;
  }
  return d.trim();
}

/** The one-frame steps of a trail big enough to be a cut: drawn as a dashed jump, never as a stroke of frames. */
export function planeJumps(trail: FilmArrivalPair["trail"], width: number, height: number, cutJump = 0.5): { x1: number; y1: number; x2: number; y2: number; frame: number }[] {
  const jumps: { x1: number; y1: number; x2: number; y2: number; frame: number }[] = [];
  for (let index = 1; index < trail.alpha.length; index += 1) {
    if (Math.abs(trail.alpha[index] - trail.alpha[index - 1]) < cutJump) continue;
    const from = planePoint(trail.alpha[index - 1], trail.rest[index - 1], width, height);
    const to = planePoint(trail.alpha[index], trail.rest[index], width, height);
    jumps.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, frame: index });
  }
  return jumps;
}

export type PlaneTrailKind = "cut" | "dissolve" | "continuous";

export interface PlaneTrail {
  readonly id: string;
  readonly label: string;
  /** What the legend calls it, when shorter than its label. */
  readonly short?: string;
  readonly trail: FilmArrivalPair["trail"];
  /** subject: the bridge opened; film: every set piece of the film; reference: a known answer. */
  readonly role: "subject" | "film" | "reference";
  readonly kind?: PlaneTrailKind;
  /** Its map was refused (the camera moved): the trail is drawn dashed. */
  readonly refused?: boolean;
}

/** The owner's known answers as plane trails, against one pair of ends; a reference not measured on this host has none. */
export function referenceTrails(references: readonly FilmArrivalReference[], pair: "ends" | "stills"): PlaneTrail[] {
  return references.flatMap((reference) => (reference.trails
    ? [{ id: `ref-${reference.runId}`, short: `known ${reference.kind}, ${reference.shot}`, label: `Known answer, ${reference.shot}: ${reference.answer}${reference.cameraMoved ? " (its camera moved: its map is refused, its trail drawn for the cut)" : ""}`, trail: reference.trails[pair], role: "reference" as const, kind: reference.kind, refused: reference.cameraMoved }]
    : []));
}
