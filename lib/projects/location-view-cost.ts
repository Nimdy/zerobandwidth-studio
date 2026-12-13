/**
 * WHAT A PRESS THAT DRAWS A LOCATION'S VIEWS COSTS, IN THE ARTIST'S WORDS (owner, 2026-11-18: "yeah it takes time make
 * sure they know"). Every view is one still on the GPU, one Lab Run, and a still of a place takes about two minutes
 * on the Spark; the button says how many and about how long before it is pressed. An estimate, said as one: "about".
 * The words are the general press cost's (`render-cost.ts`), which a shot's still and clip presses share with their own
 * measured times. Pure and client-safe.
 */
import { aboutTime, queuePlace, renderCount } from "@/lib/projects/render-cost";

/** About how long one still of a location's view takes on the GPU, in seconds. */
export const LOCATION_VIEW_SECONDS = 120;

/** "about 2 min" for one still, "about 8 min" for four. */
export function locationViewTime(count: number): string {
  return aboutTime(Math.max(1, count) * LOCATION_VIEW_SECONDS);
}

/** "4 stills" / "1 still". */
export function locationViewStills(count: number): string {
  return renderCount("still", count);
}

/** The cost a draw button carries: "GPU · 4 stills · about 6 min". */
export function locationViewCost(count: number): string {
  return `GPU · ${locationViewStills(count)} · ${locationViewTime(count)}`;
}

/** "next", "2nd", "3rd", "4th"... in line. */
export function locationQueuePlace(position: number): string {
  return queuePlace(position);
}
