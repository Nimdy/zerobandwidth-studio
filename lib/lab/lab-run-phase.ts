/**
 * WHAT A RUNNING TAKE IS DOING, IN WORDS (owner, 2026-12-06, on a 20 s take showing only "RUNNING · 8M 48S" while the
 * header said "rendering 100% · node #1111": "everywhere else we have rolling feedback on what is happening so the user
 * doesnt think its broken"). ComfyUI's relay names only the node that runs and, for some nodes, a step count; the Run's
 * own graph names each node's class. This reads the two together: the part of the work, which drawing pass of how many,
 * and a percentage only while the node that counted it is the one running (a finished pass's 100% is not the decode's).
 * It describes; the Run's durable status stays the authority for whether it is running.
 */

export interface LabRunPhaseInput {
  /** The node running now, as the relay says (`executing`), or null before the first. */
  readonly node: string | null;
  /** The node the last step count came from (`progress`). */
  readonly progressNode: string | null;
  readonly value: number | null;
  readonly max: number | null;
  /** The Run's graph: each node id's class. Empty while it is unread. */
  readonly classes: ReadonlyMap<string, string>;
}

export interface LabRunPhase {
  readonly words: string;
  /** Of the part running now; null when it counts no steps. */
  readonly percent: number | null;
}

const SAMPLER = /Sampler(?!Select)|^KSampler$/;
const byId = (a: string, b: string) => (Number(a) - Number(b)) || a.localeCompare(b);

/** The graph's drawing passes, in the order they run (by node id, as every package numbers its stages). */
export function labRunPasses(classes: ReadonlyMap<string, string>): readonly string[] {
  return [...classes].filter(([, type]) => SAMPLER.test(type) && !/Select/.test(type)).map(([id]) => id).sort(byId);
}

function partWords(type: string): string | null {
  if (/^LoadImage/.test(type)) return "Reading your picture";
  if (/Loader|^Load/.test(type)) return "Loading the models";
  if (/TextEncode/.test(type)) return "Reading your words";
  if (/Upsampler|Upscale/.test(type)) return "Making it larger";
  if (/Audio.*Decode|AudioVAEDecode/.test(type)) return "Making its sound";
  if (/Decode/.test(type)) return "Turning it into frames";
  if (/^Save|CreateVideo|VideoCombine/.test(type)) return "Saving it";
  return null;
}

export function labRunPhase(input: LabRunPhaseInput): LabRunPhase {
  const type = input.node ? input.classes.get(input.node) ?? null : null;
  const counted = input.node !== null && input.node === input.progressNode && input.value !== null && !!input.max;
  const percent = counted ? Math.min(100, Math.round((input.value! / input.max!) * 100)) : null;
  if (input.node === null) return { words: "Getting ready", percent: null };
  if (type && SAMPLER.test(type)) {
    const passes = labRunPasses(input.classes), at = passes.indexOf(input.node);
    return { words: passes.length > 1 && at >= 0 ? `Drawing, pass ${at + 1} of ${passes.length}` : "Drawing", percent };
  }
  return { words: (type && partWords(type)) ?? "Working on the next part", percent };
}
