/**
 * HOW TO GROW A SET (owner 2026-09-29: "how do I grow her set... do I use the canvas look plans... or do
 * we do the r&d image area... idk"). Client-safe and pure: the Set stop's guide reads these steps.
 *
 * Every step names where its method comes from and WHO it was measured on, the way the Brief's "what it
 * cannot do" does, and never prints another subject's bar as this one's (training-subject.ts). A kind
 * nothing was measured on says "unmeasured for this kind". A step only opens a tab or a sheet and hands
 * starting words the artist can read and change there; nothing renders, trains or adds from here.
 */
import type { SubjectWords } from "@/lib/training/training-subject";

export type GrowGuideAction = "canvas" | "i2v" | "t2v" | "image" | "takes";

export interface GrowGuideStep {
  readonly title: string;
  readonly body: string;
  /** Where the method is recorded and on whom, or "unmeasured for this kind". */
  readonly source: string;
  readonly action: GrowGuideAction;
  readonly actionLabel: string;
  /** Starting words for the tab's box: the artist's to read and change there, never sent from here. */
  readonly words?: string;
}

/** "she stands" / "they stand". */
function verb(words: SubjectWords, singular: string, plural: string): string {
  return words.subject === "they" ? plural : singular;
}

/** The steps for one subject, in order: her own pictures, her from every side, her in worlds, then the takes. */
export function growGuideSteps(embodiment: string | null | undefined, words: SubjectWords, name: string): readonly GrowGuideStep[] {
  const { subject, object, possessive, Possessive } = words;
  const lightBeing = embodiment === "light-being";
  const human = embodiment === "human";
  const measured = (what: string, onWhom: string) => (human || lightBeing ? `${what} (measured on ${onWhom})` : "unmeasured for this kind");

  const own: GrowGuideStep = {
    title: `1 · ${name}'s own pictures`,
    body: lightBeing
      ? `The Side and Back you drew or uploaded in the Canvas Studio are the only views of ${object} without human legs: the models draw legs on a light-being's back from words alone. Add them first, and name the plain ground in each caption so it does not become part of ${object}.`
      : `${Possessive} pictures from the Canvas Studio (your uploads, ${possessive} identity source, reviewed views). Name the plain ground in each caption so it does not become part of ${object}. A generated Side or Back is that model's guess in its own look: prefer your own, or ${possessive} turn in Image → Video below.`,
    source: lightBeing ? measured("MEASURED_REFERENCE §8cg: a Canvas Back drew human legs; the positive plume words removed them 2 of 2", "the two wisps") : measured("MEASURED_REFERENCE §8ci: generated side and back views are a guess in that model's look", "Bandwidth"),
    action: "canvas",
    actionLabel: `Choose from ${possessive} Canvas pictures…`,
  };

  const turn: GrowGuideStep = lightBeing
    ? {
      title: `2 · ${name}'s pictures, moving`,
      body: `In Image → Video, pick ${possessive} Side, Back or Full Body in the start well (or pick: a character) and let LTX move ${object} a little, so the frames are in LTX's own look from the angles you drew. Do not turn ${object} all the way round: from behind, a turn split ${possessive} plume into leg-shaped columns. Save frames up to the profile only.`,
      source: "MEASURED_REFERENCE §8cg: an LTX turnaround kept the material and drew legs of light from behind (measured on Bandwidth Wisp); the small move itself is unmeasured",
      action: "i2v",
      actionLabel: "Open Image → Video with these words",
      words: `${Possessive} strands of light ripple slowly as the view drifts a little way around ${object}.`,
    }
    : {
      title: `2 · ${name} from every side`,
      body: `In Image → Video, pick ${possessive} Full Body in the start well (or pick: a character) and let the view arc all the way round: one 5-second take gives every angle in LTX's own look. Then add frames at least 25 apart (front, three-quarter, profile, back). "Left" and "right" turned ${object} the same way, so it gives one profile.`,
      source: measured("MEASURED_REFERENCE §8ci: all four takes went the whole way round and she stayed her", "Bandwidth"),
      action: "i2v",
      actionLabel: "Open Image → Video with these words",
      words: `The view arcs slowly to the left around ${object} as ${subject} ${verb(words, "stands", "stand")} still on the plain floor, past ${possessive} side, until it is behind ${object}, looking at ${possessive} back.`,
    };

  const world: GrowGuideStep = {
    title: "3 · A world",
    body: `Make a place in Text → Video with no one in it, in your own words: a room, a street, a light. Name the world's light. Vary them: whatever is the same in every picture becomes part of ${object}, so no one world should hold more than a quarter of the set.`,
    source: human || lightBeing ? "Training Studio coverage (a world over 25% is flagged); the 30-40 item target is vendor guidance, not measured here" : "unmeasured for this kind",
    action: "t2v",
    actionLabel: "Open Text → Video",
  };

  const putIn: GrowGuideStep = {
    title: `4 · ${name} in that world`,
    body: lightBeing
      ? `In the Image tab, open Put a character in: a CLOSE or medium frame of the world as image 1 and ${possessive} picture as image 2, the preset's "person" kept. Wide frames added a second, giant ${name} beside the man and gave ${object} legs. Then move the still in Image → Video and add its frames.`
      : `In the Image tab, open Put a character in: a frame of the world as image 1 and ${possessive} picture as image 2, and name the world's light in the words. Then move the still in Image → Video and add its frames. Waist up or closer: a full figure's face is too small to teach ${possessive} face.`,
    source: lightBeing
      ? "MEASURED_REFERENCE §8cg: close edit-ins worked 4 of 4; wide added a giant wisp 6 of 8 and legs 4 of 4 (measured on the wisps)"
      : measured("MEASURED_REFERENCE §8ch: naming the world's light fixed most of the pasted look on night scenes; outfit and small faces remained. §8c: a full-body face came back as a stranger at 1920×1088. §8cn: the 2026-11-13 set was 16 of 30 full figures, its faces 82-109 px at the training size", "Bandwidth"),
    action: "image",
    actionLabel: "Open the Image tab",
  };

  const takes: GrowGuideStep = {
    title: "5 · Add the takes",
    body: `Add from takes, then look at every one: drop anything that is not ${object}${human ? ", and check the hands" : ""}. Each caption is the trigger and what varies (the world, the light, the framing, what ${subject} ${verb(words, "does", "do")} and ${verb(words, "wears", "wear")}), never ${possessive} face, hair or body.`,
    source: human || lightBeing ? "#181 rules: captions carry the trigger and what varies; the artist picks every item" : "unmeasured for this kind",
    action: "takes",
    actionLabel: "Choose takes to add…",
  };

  return Object.freeze([own, turn, world, putIn, takes].map((step) => Object.freeze(step)));
}
