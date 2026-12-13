import { growGuideSteps } from "@/lib/training/training-grow-guide";
import type { SubjectWords } from "@/lib/training/training-subject";

/**
 * THE STARTER PACK (owner, 2026-11-12: "a full pack that covers these ... and would work for any char"; "the user must
 * have a headshot and fullbody and side and back view already in the canvas ... if not they need to create them first").
 *
 * Image → Video takes from the subject's OWN Canvas pictures, one press for the lot, each an ordinary Lab Run at House
 * (lib/lab/lab-house-video-request.ts) through the one admission and worker. This module is only the plan: which takes,
 * from which picture, in which words. Client-safe and pure.
 *
 * The words say what the subject DOES, never what it looks like (AGENTS: NO DESCRIPTION BEATS A WRONG DESCRIPTION), name
 * no camera equipment, and turn the subject toward the viewer only from a picture that already shows its face, or with
 * its full body as the end picture: a take that starts on its back invents the face it turns to (owner, 2026-11-12:
 * Lab d2931056 and 45867dce drew another woman; c33ccd23, 4bf6c77a and 3fa12907, ending on her full body, kept her).
 *
 * Every take is the plain Canvas ground, one world: the Training Studio flags a world over a quarter of the set, so the
 * pack is the angles and the range, never the whole set.
 */

/** The pictures a pack starts from: every one must be in the Canvas first. */
export const STARTER_PACK_VIEWS = Object.freeze(["headshot", "body", "side", "back"] as const);
export type StarterPackView = (typeof STARTER_PACK_VIEWS)[number];

export const STARTER_PACK_VIEW_LABEL: Readonly<Record<StarterPackView, string>> = Object.freeze({ headshot: "Headshot", body: "Full body", side: "Side", back: "Back" });

export type StarterPackGroup = "angles" | "expressions" | "movement" | "outfits";

export const STARTER_PACK_GROUP_LABEL: Readonly<Record<StarterPackGroup, string>> = Object.freeze({
  angles: "Angles",
  expressions: "Expressions",
  movement: "Movement",
  outfits: "Outfits",
});

export interface StarterPackPicture {
  readonly view: StarterPackView | "look";
  /** A look's id, when `view` is "look". */
  readonly lookId?: string;
}

export interface StarterPackTake {
  /** Stable within a pack: the take's tag on its Run, and what varies in its caption. */
  readonly id: string;
  readonly group: StarterPackGroup;
  readonly label: string;
  readonly start: StarterPackPicture;
  readonly end: StarterPackPicture | null;
  readonly words: string;
  /** What to look at before adding its frames. */
  readonly check: string | null;
}

/** The pictures this subject is missing for a pack, in the order the Canvas lists them. */
export function starterPackMissingViews(views: Readonly<Partial<Record<string, unknown>>> | null | undefined): readonly StarterPackView[] {
  return Object.freeze(STARTER_PACK_VIEWS.filter((view) => !views?.[view]));
}

/** At most this many looks get a turnaround of their own. */
export const STARTER_PACK_MAX_LOOKS = 3;

/** The takes for one subject. A light-being is moved only a little and never turned from behind (MEASURED_REFERENCE §8cg). */
export function starterPackTakes(input: {
  readonly name: string;
  readonly embodiment: string | null | undefined;
  readonly words: SubjectWords;
  readonly looks?: readonly { readonly id: string; readonly name: string; readonly hasPicture: boolean }[];
}): readonly StarterPackTake[] {
  const { words } = input;
  const { subject, object, possessive } = words;
  const plural = subject === "they";
  const Subject = `${subject[0].toUpperCase()}${subject.slice(1)}`;
  const verb = (singular: string, many: string) => (plural ? many : singular);
  const turnaround = growGuideSteps(input.embodiment, words, input.name)[1]?.words ?? "";
  const take = (entry: Omit<StarterPackTake, "end" | "check"> & { readonly end?: StarterPackPicture | null; readonly check?: string | null }): StarterPackTake =>
    Object.freeze({ ...entry, end: entry.end ?? null, check: entry.check ?? null });

  if (input.embodiment === "light-being") {
    return Object.freeze([
      take({ id: "body-moving", group: "angles", label: "Full body, moving", start: { view: "body" }, words: turnaround }),
      take({ id: "side-moving", group: "angles", label: "Side, moving", start: { view: "side" }, words: `${words.Possessive} strands of light ripple slowly as ${subject} ${verb("drifts", "drift")} a little closer to the viewer.` }),
      take({ id: "close-glow", group: "expressions", label: "Brightening", start: { view: "headshot" }, words: `${words.Possessive} glow brightens slowly, then settles again.` }),
    ]);
  }

  const looks = (input.looks ?? []).filter((look) => look.hasPicture).slice(0, STARTER_PACK_MAX_LOOKS);
  return Object.freeze([
    take({ id: "turnaround", group: "angles", label: "Turnaround", start: { view: "body" }, words: turnaround, check: "Add frames at least 25 apart: front, three-quarter, profile, back." }),
    take({ id: "back-to-front", group: "angles", label: "Facing away, then turning", start: { view: "back" }, end: { view: "body" }, words: `${Subject} ${verb("stands", "stand")} with ${possessive} back to the viewer, then slowly ${verb("turns", "turn")} around to face the viewer, ${possessive} face clearly seen.` }),
    take({ id: "side-to-front", group: "angles", label: "From the side, turning", start: { view: "side" }, words: `${Subject} ${verb("stands", "stand")} in profile, then ${verb("turns", "turn")} ${possessive} head and shoulders to face the viewer.` }),
    take({ id: "laughing", group: "expressions", label: "Laughing", start: { view: "headshot" }, words: `${Subject} ${verb("laughs", "laugh")} at something just off to the side, then ${verb("looks", "look")} back at the viewer, still smiling.` }),
    take({ id: "talking", group: "expressions", label: "Talking", start: { view: "headshot" }, words: `${Subject} ${verb("talks", "talk")} to someone just out of view, nodding and smiling as ${subject} ${verb("speaks", "speak")}.` }),
    take({ id: "surprised", group: "expressions", label: "Surprised, then smiling", start: { view: "headshot" }, words: `${Subject} ${verb("looks", "look")} surprised for a moment, then ${verb("breaks", "break")} into a warm smile.` }),
    take({ id: "over-shoulder", group: "movement", label: "Looking back over the shoulder", start: { view: "body" }, words: `${Subject} ${verb("turns", "turn")} away, then ${verb("looks", "look")} back over ${possessive} shoulder at the viewer.` }),
    take({ id: "arms", group: "movement", label: "Stretching", start: { view: "body" }, words: `${Subject} ${verb("raises", "raise")} both arms above ${possessive} head in a slow stretch, then ${verb("lowers", "lower")} them to ${possessive} sides.`, check: "Check the hands at full size: drop any frame with a wrong hand." }),
    take({ id: "walking", group: "movement", label: "Walking toward the viewer", start: { view: "body" }, words: `${Subject} ${verb("walks", "walk")} slowly toward the viewer.` }),
    ...looks.map((look, index) => take({ id: `look-${index + 1}`, group: "outfits", label: `Turnaround in ${look.name}`, start: { view: "look", lookId: look.id }, words: turnaround, check: `Captions name the outfit, so ${subject} ${verb("is", "are")} not tied to one.` })),
  ]);
}

/** The tag every take of this subject's packs carries (a Lab curation tag: up to 40 characters, no spaces). */
export function starterPackTag(subjectId: string): string {
  return `pack-${subjectId.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`;
}

/** A take's curation tags: the pack's, and the take's own (what varies, for its caption). */
export function starterPackTags(subjectId: string, take: StarterPackTake): readonly string[] {
  return Object.freeze(["starter-pack", starterPackTag(subjectId), take.id]);
}

/** The take browser's query for this subject's pack takes (lib/lab/lab-take-query.ts). */
export function starterPackQuery(subjectId: string): string {
  return `tag:${starterPackTag(subjectId)}`;
}
