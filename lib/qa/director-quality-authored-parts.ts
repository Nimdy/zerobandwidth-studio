/**
 * THE PLAN OF A LONG FILM IS READ IN ORDERED PARTS (#256, 2026-12-04). The movie review checks the story's requirements
 * against the planned words of every Shot. That check sent the whole sequence in each request, so a 40-Shot Film never
 * fitted the critic's context: take 7's eight story-coverage passes were all "not invoked". Nothing is cut to make it fit
 * now. The sequence is read in parts that keep every word of their Shots:
 *
 * - each part starts with the Shot the part before it ended on, so every cut between neighbours is inside some part;
 * - each part carries the plan's own short facts (scene, title, who is in it) of the Shots before it;
 * - every requirement is put to every part. "No Shot shows this" is never asked of a part, which holds only some of the
 *   Shots: the review concludes it from all the parts (director-quality-review-server.ts);
 * - a last pass reads the order of the whole plan and its ending.
 *
 * A sequence that fits whole in a few passes is still read whole, as before. This module only plans; it calls nothing.
 */
export interface AuthoredShot {
  /** The Shot, or `board-panel:<id>` for a Board panel no Shot was built from. */
  readonly shotId: string;
  /** "S1" is the first in the sequence. */
  readonly ref: string;
  readonly scene: number | null;
  readonly title: string;
  readonly who: readonly string[];
  readonly words: Readonly<Record<string, string>>;
}
export interface AuthoredRequirement {
  /** "R1" is the first story requirement. */
  readonly ref: string;
  readonly category: string;
  readonly asks: string;
  readonly quote: string | null;
}
export interface AuthoredPart {
  readonly shots: readonly AuthoredShot[];
  readonly requirements: readonly AuthoredRequirement[];
  /** The first requirement group also judges the joins; a later group only looks for its own requirements. */
  readonly judge: boolean;
  /** Null: these Shots' own words do not fit one request, so the part cannot be read. */
  readonly text: string | null;
}

/** Passes that read the whole sequence, each with some of the requirements. Past this the sequence is read in parts. */
export const WHOLE_SEQUENCE_PASSES = 6;
/** Every story-coverage pass of one review, the last one included. What lies beyond it is reported as not reviewed. */
export const AUTHORED_PASS_LIMIT = 24;
/** A part holds at most this many Shots, so the reader answers for each of them. */
export const AUTHORED_PART_SHOTS = 8;
/** A part carries the recorded facts of this many Shots before it. */
export const EARLIER_SHOTS = 12;
const REQUIREMENT_GROUPS = 6;

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** One planned Shot in a few recorded facts; a long title is shortened here and read whole in the Shot's own part. */
export function authoredShotLine(shot: AuthoredShot): string {
  const title = shot.title.length > 90 ? `${shot.title.slice(0, 87)}...` : shot.title;
  return [shot.ref, shot.scene === null ? "" : `scene ${shot.scene}`, title, shot.who.length ? `with ${shot.who.join(", ")}` : ""].filter(Boolean).join(" · ");
}
const shotWords = (shot: AuthoredShot) => ({ shot: shot.ref, ...(shot.scene === null ? {} : { scene: shot.scene }), title: shot.title, ...shot.words });
const asked = (requirement: AuthoredRequirement) => ({ ref: requirement.ref, category: requirement.category, asks: requirement.asks, ...(requirement.quote ? { quote: requirement.quote } : {}) });

function partText(all: readonly AuthoredShot[], from: number, to: number, requirements: readonly AuthoredRequirement[], judge: boolean): string {
  return JSON.stringify({
    task: `Read these planned Shots in order. In depicts, answer for every Shot: which requirements do that Shot's own words show happening? Use an empty list when none. The film's other Shots are read in other passes, so never report a requirement as missing.${judge
      ? " In findings, report only how the words of neighbouring Shots join: a person, clothing, object or place that changes with no planned step between, an action skipped or started again, a jump in time or place that no words carry. Name those Shots in shotIds. Report nothing when the words join."
      : " Leave findings empty."}`,
    position: `Shots ${from + 1} to ${to + 1} of ${all.length}${from ? "" : "; the film starts here"}${to === all.length - 1 ? "; the film ends here" : ""}.`,
    earlier: all.slice(Math.max(0, from - EARLIER_SHOTS), from).map(authoredShotLine),
    requirements: requirements.map(asked),
    shots: all.slice(from, to + 1).map(shotWords),
  });
}

function layout(all: readonly AuthoredShot[], groups: readonly (readonly AuthoredRequirement[])[], budget: number): AuthoredPart[] {
  return groups.flatMap((requirements, group) => {
    const parts: AuthoredPart[] = [], judge = group === 0;
    const fits = (from: number, to: number) => bytes(partText(all, from, to, requirements, judge)) <= budget;
    const add = (from: number, to: number, readable: boolean) => parts.push({ shots: all.slice(from, to + 1), requirements, judge, text: readable ? partText(all, from, to, requirements, judge) : null });
    for (let from = 0, read = -1; from < all.length;) {
      let to = from;
      while (to + 1 < all.length && to + 1 - from < AUTHORED_PART_SHOTS && fits(from, to + 1)) to++;
      if (to > from) {
        add(from, to, true);
        read = to;
        // The next part starts on this part's last Shot, so the cut after it is read there.
        from = to === all.length - 1 ? all.length : to;
        continue;
      }
      // This Shot and the next do not fit together: each is read alone where it can be, and their join is left unread.
      if (from > read) add(from, from, fits(from, from));
      if (from + 1 < all.length) add(from, from + 1, false);
      from++;
    }
    return parts;
  });
}

/** Every part of the sequence for every requirement, in order, in the fewest passes the budget allows. */
export function planAuthoredParts(all: readonly AuthoredShot[], requirements: readonly AuthoredRequirement[], budget: number): AuthoredPart[] {
  let best: AuthoredPart[] | null = null;
  for (let count = 1; count <= Math.min(REQUIREMENT_GROUPS, Math.max(1, requirements.length)); count++) {
    const size = Math.ceil(requirements.length / count) || 1;
    const groups = Array.from({ length: count }, (_, index) => requirements.slice(index * size, (index + 1) * size)).filter((group, index) => group.length || !index);
    const parts = layout(all, groups, budget), unread = (rows: readonly AuthoredPart[]) => rows.filter(part => part.text === null).length;
    if (!best || unread(parts) < unread(best) || unread(parts) === unread(best) && parts.length < best.length) best = parts;
  }
  return best ?? [];
}

/** The last pass: the order of the whole plan and its ending. Null when even its short form does not fit. */
export function authoredWholeText(all: readonly AuthoredShot[], requirements: readonly (AuthoredRequirement & { readonly shots: readonly string[] })[], budget: number): string | null {
  // Every part has read the requirements' own quotes; here they are context, and the first thing to leave out.
  for (const quoted of [true, false]) {
    const text = JSON.stringify({
      task: "This is the order of the whole planned film. Each requirement lists the Shots whose words show it; an empty list is already reported, so do not report it again. In findings, report only a beat the plan shows in an order the story does not allow, or an ending whose words do not carry the story's final payoff. Name the Shots in shotIds. Report nothing when the order and the ending hold.",
      plan: all.map(authoredShotLine),
      requirements: requirements.map(requirement => ({ ...asked(quoted ? requirement : { ...requirement, quote: null }), shots: requirement.shots })),
      ending: all.slice(-2).map(shotWords),
    });
    if (bytes(text) <= budget) return text;
  }
  return null;
}
