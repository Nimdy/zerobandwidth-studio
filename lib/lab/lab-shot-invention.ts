/**
 * SURPRISE ME: AN INVENTED TEXT → VIDEO SHOT (owner, 2026-11-14).
 *
 * "we should add a AI generate random prompt but it has to be something amazing or unique and detailed and not some
 * [filler] I want the AI suggestion to really think about something unique."
 *
 * Asked cold for "a random scene" a model returns its own average: one figure, one lamp, wet ground, night, every time
 * (observed 2026-08-31, lib/brain/prompts.ts STYLE_SUBJECT_WORLDS). So the page ROLLS the sparks here, from lists
 * wide enough that two presses rarely share one, and the model's job is the part it is good at: three ideas built on
 * them, the most original one chosen, and that one written as a shot. The three ideas and the choice are part of
 * the answer, so the thinking is recorded with it (lab_text_runs) and shown on the page, not hidden.
 *
 * Then the words are CHECKED against what this repo has measured about how LTX reads a prompt (AGENTS.md):
 * written words and signs come back as captions, camera equipment is drawn, a negation injects the word, a simile's
 * noun is drawn, a "reflection of" someone is a second person, and a made-up trigger carries no gender without its
 * pronoun. The 4B brain breaks some of these in about half its answers (prototyped 2026-11-14: a quoted sign, no
 * framing twice, "waist up" on an empty room), so whatever the check finds goes back to the brain ONCE with only
 * those problems to fix. What is still wrong after that is shown to the artist as advice. The checker never rewrites
 * the words itself, and nothing here is bound: the answer goes into the prompt box, where the artist reads it, edits it
 * and chooses to press Render.
 *
 * Client-safe and pure.
 */

import { promptCarriesTrigger } from "@/lib/adapters/adapter-registry";
import { subjectWords } from "@/lib/training/training-subject";

/** Who is in the invented shot: the chosen adapter's subject, or one rolled here when nobody is chosen. */
export type ShotWho =
  | {
    readonly kind: "adapter";
    readonly trigger: string;
    /** The library character's recorded pronoun, when one is recorded (a made-up trigger carries no gender). */
    readonly pronoun: string | null;
    /** A being with no face (a wisp) gets no human framing. */
    readonly faceless: boolean;
  }
  | { readonly kind: "rolled"; readonly words: string; readonly person: boolean };

export interface ShotSparks {
  readonly who: ShotWho;
  readonly place: string;
  readonly light: string;
  readonly moment: string;
  readonly mood: string;
  readonly move: string;
  readonly durationSeconds: number;
}

/*
 * THE SPARKS. Places are specific and filmable, and none is the default the model reaches for (no neon street, no
 * misty forest, no rooftop at night). Lights, moments and moods are broad enough to sit in most places, and the
 * instruction lets the model bend one that does not fit rather than force it: the first prototype told it to fuse
 * every spark and got paper cranes carrying aquariums through a paper mill.
 */
export const SHOT_PLACES: readonly string[] = Object.freeze([
  "a glassblower's workshop",
  "an ice rink inside an old shopping mall",
  "a fish market before dawn",
  "the lamp room at the top of a lighthouse",
  "a greenhouse with fogged glass",
  "the top deck of a night bus",
  "a 24-hour laundromat",
  "a monastery kitchen",
  "the hold of a cargo ship",
  "the loft of a pipe organ",
  "a chapel flooded ankle-deep",
  "an observatory dome",
  "an old barbershop",
  "a salt flat",
  "a paper mill",
  "the palm house of a botanical garden",
  "a closed-down cinema",
  "a rope bridge in a cloud forest",
  "a mountain hut in a blizzard",
  "a beekeeper's yard",
  "a bowling alley after closing",
  "a tea plantation on a steep slope",
  "a public swimming pool at night",
  "a carpet market",
  "a recording studio's live room",
  "a ferry's car deck",
  "a tailor's fitting room",
  "a hydroponic farm inside a shipping container",
  "a bakery at four in the morning",
  "a train's dining car",
  "a frozen lake dotted with ice-fishing huts",
  "a textile dye works",
  "a car wash",
  "a rooftop pigeon loft",
  "the whale hall of a natural history museum",
  "a night market under strings of bulbs",
  "a ballet rehearsal room",
  "a boxing gym",
  "a vineyard at harvest",
  "a lantern maker's workshop",
  "a dumpling kitchen at the dinner rush",
  "the costume store of a theatre",
  "a planetarium",
  "a cable car crossing a valley",
  "an orchard in blossom",
  "a marble quarry",
  "a hot spring in deep snow",
  "a clock repair shop",
  "a fencing hall",
  "a sawmill",
  "an archive of rolling shelves",
  "a spice warehouse",
  "a florist's cold room",
  "a rice terrace in steady rain",
  "a train platform in deep snow",
]);

export const SHOT_LIGHTS: readonly string[] = Object.freeze([
  "the first grey light of dawn",
  "low golden sun through a doorway",
  "hard noon sun",
  "the blue hour after sunset",
  "a single bare bulb",
  "warm lamplight",
  "cold moonlight",
  "flickering firelight",
  "fluorescent tubes, one of them flickering",
  "sunlight through coloured glass",
  "flashes from a thunderstorm",
  "flat white overcast daylight",
  "late afternoon sun through dust",
  "candlelight",
  "sunlight through leaves",
  "headlights sweeping past",
]);

export const SHOT_MOMENTS: readonly string[] = Object.freeze([
  "something small falls and everything stops",
  "a gust of wind carries something through the frame",
  "a sound makes the subject turn",
  "lights come on one after another",
  "something hidden is uncovered",
  "an animal arrives",
  "a liquid spills and spreads",
  "a machine starts up",
  "the subject catches something in mid-air",
  "many small things lift off at once",
  "a door swings open",
  "steam bursts out",
  "something breaks",
  "petals, paper or feathers drift down",
  "the subject laughs at something out of frame",
  "the subject finishes a task and looks up",
]);

export const SHOT_MOODS: readonly string[] = Object.freeze([
  "quiet tenderness",
  "held-breath tension",
  "dry humour",
  "eerie calm",
  "awe",
  "melancholy",
  "giddy joy",
  "stubborn defiance",
  "wonder",
  "tired pride after hard work",
]);

/*
 * Only moves that travel toward or away are offered: those are the ones LTX executes (MEASURED_REFERENCE §8ap), and a
 * held framing or a sideways track arrives as a pull-back. Following needs someone to follow.
 */
const MOVE_FOLLOW = "the view follows from behind and to one side";
export const SHOT_MOVES: readonly string[] = Object.freeze([
  "the view pushes in slowly",
  "the view pulls back slowly to reveal more of the place",
  "the view rises slowly as it pulls back",
  MOVE_FOLLOW,
]);

/** Who, when nobody is chosen: deliberately not always one adult, and sometimes nobody (STYLE_SUBJECT_FIGURES). */
export const SHOT_WHO: readonly { readonly words: string; readonly person: boolean }[] = Object.freeze([
  { words: "a very old person whose hands and face do most of the work", person: true },
  { words: "a child absorbed in something", person: true },
  { words: "two people in the middle of an exchange", person: true },
  { words: "a performer in costume, mid-movement", person: true },
  { words: "a person in their thirties, at work", person: true },
  { words: "a craftsperson in the middle of their craft", person: true },
  { words: "a teenager on their own", person: true },
  { words: "a working animal and its handler", person: true },
  { words: "an animal on its own: a dog, a cat, a heron, a goat or a fox", person: false },
  { words: "nobody: the place itself, with traces of someone who has just left", person: false },
].map((entry) => Object.freeze(entry)));

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

/**
 * The move a TRAINED CHARACTER gets (MEASURED_REFERENCE §8co, 2026-11-15): a pull-back "to reveal" left Bandwidth
 * behind, and even "toward her" travelled to the object the words were about; only a shot written about her, with
 * the view pushing in toward her face, kept her in every frame on both seeds. One measured move, not a menu.
 */
export function shotCharacterMove(pronoun: string | null): string {
  return `the view pushes in slowly toward ${subjectWords(pronoun).possessive} face`;
}

/** One roll. `who` is the chosen adapter's subject; with none, who is rolled too. */
export function rollShotSparks(input: { readonly who: ShotWho | null; readonly durationSeconds: number }, random: () => number = Math.random): ShotSparks {
  const who: ShotWho = input.who ?? (() => { const rolled = pick(SHOT_WHO, random); return { kind: "rolled", words: rolled.words, person: rolled.person } as const; })();
  const someoneToFollow = who.kind === "adapter" || who.words !== SHOT_WHO[SHOT_WHO.length - 1].words;
  return Object.freeze({
    who,
    place: pick(SHOT_PLACES, random),
    light: pick(SHOT_LIGHTS, random),
    moment: pick(SHOT_MOMENTS, random),
    mood: pick(SHOT_MOODS, random),
    move: who.kind === "adapter" && !who.faceless ? shotCharacterMove(who.pronoun) : pick(someoneToFollow ? SHOT_MOVES : SHOT_MOVES.filter((move) => move !== MOVE_FOLLOW), random),
    durationSeconds: input.durationSeconds,
  });
}

/** Does the shot have a person in it, who needs framing and a face? */
export function shotHasPerson(who: ShotWho): boolean {
  return who.kind === "adapter" ? !who.faceless : who.person;
}

/** The "Who:" line the brain reads. An adapter's subject is its trigger, with its pronoun, and never described. */
export function shotWhoLine(who: ShotWho): string {
  if (who.kind === "rolled") return who.words;
  const words = subjectWords(who.pronoun);
  if (who.faceless) {
    return `one being with no face, written as the word "${who.trigger}". Write ${who.trigger} as a name, in lowercase exactly as given and with no "the" or "a" before it, as the being in the first sentence, and ${words.subject} after it. Never describe what it looks like: no colour, shape, size or texture.`;
  }
  const noun = words.subject === "she" ? "woman" : words.subject === "he" ? "man" : "person";
  const pronouns = words.subject === "they" ? "they and them" : `${words.subject} and ${words.object}`;
  return `one ${noun}, written as the word "${who.trigger}". Write ${who.trigger} as a name, in lowercase exactly as given and with no "the" or "a" before it, as the person in the first sentence, and ${pronouns} after it. Never describe ${words.possessive} face, hair, skin, body or age. `
    + `The shot is about ${words.object}: in the first sentence ${who.trigger} stands, sits or walks in the place, facing the viewer, and what happens is something ${words.subject} ${words.subject === "they" ? "do" : "does"} with ${words.possessive} face or body, such as a laugh, a turn or a look up, while anything ${words.subject} ${words.subject === "they" ? "hold" : "holds"} stays in ${words.possessive} hand. Name each object once, as what surrounds ${words.object}. The view moves toward ${words.possessive} face and ends on ${words.object}, never away from ${words.object} to reveal the place.`;
}

/** The text the brain is sent: the sparks, one per line. */
export function shotInventionInput(sparks: ShotSparks): string {
  return [
    `Length: ${sparks.durationSeconds} seconds`,
    `Who: ${shotWhoLine(sparks.who)}`,
    `Place: ${sparks.place}`,
    `Light: ${sparks.light}`,
    `Moment: ${sparks.moment}`,
    `Mood: ${sparks.mood}`,
    `Movement of the view: ${sparks.move}`,
  ].join("\n");
}

export interface ShotInvention {
  /** The ideas it weighed, in its order. */
  readonly ideas: readonly string[];
  /** The 1-based number of the idea it chose, when it said. */
  readonly chosen: number | null;
  /** The shot, as one paragraph. */
  readonly prompt: string;
}

const MARK = (label: string) => new RegExp(`^[\\s*#_>-]*${label}\\s*[*_]*\\s*:?[*_]*\\s*`, "im");

/** Reads IDEAS / CHOSEN / PROMPT out of the answer; null when there is no PROMPT to use. */
export function parseShotInvention(output: string): ShotInvention | null {
  const promptMark = MARK("PROMPT").exec(output);
  if (!promptMark) return null;
  const prompt = output.slice(promptMark.index + promptMark[0].length)
    .replace(/[*_`]+/g, "")
    .split(/\n+/).map((line) => line.trim()).filter(Boolean).join(" ")
    .replace(/^["“']+|["”']+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!prompt) return null;
  const head = output.slice(0, promptMark.index);
  const chosenMark = MARK("CHOSEN").exec(head);
  const ideasMark = MARK("IDEAS").exec(head);
  const ideasText = ideasMark ? head.slice(ideasMark.index + ideasMark[0].length, chosenMark && chosenMark.index > ideasMark.index ? chosenMark.index : undefined) : "";
  const ideas = ideasText.split(/\n+/).map((line) => line.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").replace(/[*_`]+/g, "").trim()).filter(Boolean);
  const chosenNumber = chosenMark ? /\d+/.exec(head.slice(chosenMark.index + chosenMark[0].length).split("\n")[0] ?? "") : null;
  return Object.freeze({
    ideas: Object.freeze(ideas),
    chosen: chosenNumber ? Number(chosenNumber[0]) : null,
    prompt,
  });
}

/** One thing the checker found: the words that asked for it, what to tell the artist, and what to ask the brain to fix. */
export interface ShotPromptProblem {
  readonly rule: "framing" | "trigger" | "subject" | "text" | "camera" | "simile" | "negation" | "double" | "praise" | "length";
  readonly phrase: string;
  /** Shown to the artist, beside the words, when it survives the fix. */
  readonly words: string;
  /** One line of the fix request. */
  readonly fix: string;
}

/** Most words a shot may run to; LTX's own guide keeps a prompt within 200 (docs/LTX_2_5_REFERENCE.md §7). */
export const SHOT_MAX_WORDS = 170;

const CHECKS: readonly { readonly rule: ShotPromptProblem["rule"]; readonly pattern: RegExp; readonly words: (phrase: string) => string; readonly fix: (phrase: string) => string }[] = [
  {
    rule: "text",
    pattern: /["“][^"”]{1,60}["”]|\b(?:signs?|signboards?|labels?|logos?|captions?|posters?|banners?|billboards?|headlines?|lettering|inscriptions?|subtitles?|(?:that|which)\s+(?:reads|says))\b/i,
    words: (phrase) => `"${phrase}": written words and signs come back as captions or lettering in the frame.`,
    fix: (phrase) => `It names written words or a sign ("${phrase}"). Remove it, or replace it with an object that carries no writing.`,
  },
  {
    rule: "camera",
    pattern: /\b(?:cameras?|lens(?:es)?|tripods?|dolly|dollies|drones?|gimbals?|steadicam)\b/i,
    words: (phrase) => `"${phrase}": camera equipment named in a prompt gets drawn into the shot. "The view" says the same.`,
    fix: (phrase) => `It names camera equipment ("${phrase}"). Call it "the view" instead.`,
  },
  {
    rule: "simile",
    pattern: /\blike\s+(?:a|an|the|some)\b|\bas\s+(?:if|though)\b/i,
    words: (phrase) => `"${phrase}": a comparison's noun gets drawn as well as the thing it describes.`,
    fix: (phrase) => `It uses a comparison ("${phrase}"). Say literally what is seen instead.`,
  },
  {
    rule: "negation",
    pattern: /\b(?:no|not|never|without|nothing|none|nobody|neither|nor)\b|\b\w+n['’]t\b/i,
    words: (phrase) => `"${phrase}": a negation puts the word it negates into the shot. Say what is there instead.`,
    fix: (phrase) => `It uses a negation ("${phrase}"). Say what is there instead of what is absent.`,
  },
  {
    rule: "double",
    pattern: /\b(?:(?:her|his|their|its)\s+(?:reflection|silhouette|mirror image|double|twin)|reflection\s+of|silhouette\s+of|mirror\s+image)\b/i,
    words: (phrase) => `"${phrase}": a reflection, silhouette or mirror image of someone is drawn as a second person.`,
    fix: (phrase) => `It describes a copy of someone ("${phrase}"). Remove it.`,
  },
  {
    rule: "praise",
    pattern: /\b(?:cinematic|stunning|breathtaking|ethereal|epic|masterpiece|award[-\s]winning|hyper[-\s]?realistic|[48]k)\b/i,
    words: (phrase) => `"${phrase}": a praise word describes nothing the model can draw.`,
    fix: (phrase) => `It uses a praise word ("${phrase}"). Remove it.`,
  },
];

const FRAMING_OPENER = /^seen\s+from\s+the\s+(?:waist|chest)\s+up\b/i;

/**
 * What the measured rules say about these words. `trigger` is the chosen adapter's trigger (exact case, as Render
 * checks it); `person` asks for the framing a face needs. An empty list is a clean answer.
 */
export function shotPromptProblems(prompt: string, context: { readonly trigger: string | null; readonly person: boolean; readonly pronoun?: string | null }): readonly ShotPromptProblem[] {
  const problems: ShotPromptProblem[] = [];
  const text = prompt.trim();
  if (context.person && !FRAMING_OPENER.test(text)) {
    const opening = text.split(/\s+/).slice(0, 4).join(" ");
    problems.push({
      rule: "framing",
      phrase: opening,
      words: "It does not open with how much of the person is seen. Waist up or chest up stands them in the place with the face readable; a full figure's face comes back small and soft (MEASURED_REFERENCE §8c, §8ak).",
      fix: "It must open with \"Seen from the waist up,\" or \"Seen from the chest up,\" followed by the main action.",
    });
  }
  if (context.trigger && !promptCarriesTrigger(text, context.trigger)) {
    problems.push({
      rule: "trigger",
      phrase: context.trigger,
      words: `It does not contain "${context.trigger}" exactly as typed, so Render will refuse it: the adapter answers to that word only.`,
      fix: `It must contain the word ${context.trigger} in lowercase exactly as given, as the person, never as the first word of a sentence.`,
    });
  }
  const article = context.trigger ? new RegExp(`\\b(?:the|a|an)\\s+${context.trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "iu").exec(text) : null;
  if (article) {
    problems.push({
      rule: "trigger",
      phrase: article[0],
      words: `"${article[0]}": with an article the trigger reads as a thing rather than as the person.`,
      fix: `Write ${context.trigger} as a name, with no "the" or "a" before it.`,
    });
  }
  if (context.trigger && context.person && promptCarriesTrigger(text, context.trigger)) problems.push(...characterProblems(text, context.trigger, context.pronoun ?? null));
  for (const check of CHECKS) {
    const match = check.pattern.exec(text);
    if (match) problems.push({ rule: check.rule, phrase: match[0], words: check.words(match[0]), fix: check.fix(match[0]) });
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words > SHOT_MAX_WORDS) {
    problems.push({
      rule: "length",
      phrase: `${words} words`,
      words: `${words} words: LTX's own guide keeps a prompt within 200, and a long one loses its later sentences.`,
      fix: `It is ${words} words long. Shorten it to under 150 words by cutting detail, keeping the action, the place and the movement of the view.`,
    });
  }
  return Object.freeze(problems.map((problem) => Object.freeze(problem)));
}

/** A body verb: the character is standing, sitting or moving in the place, not only doing something with their hands. */
const STANCE = /\b(?:stand(?:s|ing)?|sit(?:s|ting)?|seated|walk(?:s|ing)?|lean(?:s|ing)?|kneel(?:s|ing)?|crouch(?:es|ing)?|step(?:s|ping)?|turn(?:s|ing)?|run(?:s|ning)?|lie(?:s)?|lying|danc(?:es|ing)|climb(?:s|ing)?|wait(?:s|ing)?|strid(?:es|ing)|pac(?:es|ing)|hurr(?:ies|ying)|wander(?:s|ing)?|perch(?:es|ing)?|spin(?:s|ning)?|twirl(?:s|ing)?|sway(?:s|ing)?|rock(?:s|ing)?)\b/i;
const REVEAL = /\b(?:reveal(?:s|ing)?|pull(?:s|ing)?\s+(?:back|away|out)|draw(?:s|ing)?\s+back|widen(?:s|ing)?|away\s+from)\b/i;

/**
 * A TRAINED CHARACTER HAS TO BE THE SHOT'S SUBJECT (MEASURED_REFERENCE §8co, 2026-11-15). Surprise me wrote
 * "bndwdth rests a worn brass key on a ticking clock face … the view pulls back slowly to reveal a shelf": no
 * pronoun, no body, and a move away from her, and the take was a clock with nobody in it. So, when the shot's person is
 * an adapter's trigger: the words call them by their pronoun; the sentence that names the trigger first gives them a
 * stance (standing, sitting, walking); and every sentence about the view moves toward them and names them, never away
 * to reveal the place. A made-up trigger is not a person by itself.
 */
function characterProblems(text: string, trigger: string, pronoun: string | null): ShotPromptProblem[] {
  const words = subjectWords(pronoun);
  const problems: ShotPromptProblem[] = [];
  const said = new RegExp(`\\b(?:${[words.subject, words.object, words.possessive].join("|")})\\b`, "i");
  const named = new RegExp(`(?:${trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|\\b(?:${[words.subject, words.object, words.possessive].join("|")})\\b)`, "i");
  const sentences = text.split(/(?<=[.!?])\s+/);
  if (!said.test(text.replace(new RegExp(trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), ""))) {
    problems.push({
      rule: "subject",
      phrase: trigger,
      words: `It never calls ${trigger} ${words.subject} or ${words.object}. A made-up trigger is not a person by itself: say who ${trigger} is with ${words.possessive} pronoun.`,
      fix: `After the first sentence, call ${trigger} ${words.subject} and ${words.object}.`,
    });
  }
  const first = sentences.find((sentence) => sentence.includes(trigger)) ?? "";
  if (!STANCE.test(first)) {
    problems.push({
      rule: "subject",
      phrase: first.split(/\s+/).slice(0, 8).join(" "),
      words: `${trigger} has no stance in the sentence that introduces ${words.object}: with only a hand on an object, the model draws the object and leaves ${words.object} out.`,
      fix: `In that sentence, have ${trigger} stand, sit or walk in the place, facing the viewer, before anything ${words.subject} ${words.subject === "they" ? "do" : "does"} with ${words.possessive} hands.`,
    });
  }
  const view = sentences.filter((sentence) => /\bthe view\b/i.test(sentence));
  const away = view.find((sentence) => REVEAL.test(sentence) || !named.test(sentence));
  if (away) {
    const phrase = REVEAL.exec(away)?.[0] ?? away.split(/\s+/).slice(0, 6).join(" ");
    problems.push({
      rule: "subject",
      phrase,
      words: `"${phrase}": the view goes somewhere other than ${trigger}, and in five seconds it leaves ${words.object} behind and ends on the place.`,
      fix: `Make the view push in slowly toward ${words.possessive} face and end on ${words.object}; name each object once, as what surrounds ${words.object}.`,
    });
  }
  return problems;
}

/** The fix call's answer as one paragraph, or null when it is empty. It may echo "Prompt:" back. */
export function parseShotRepair(output: string | null | undefined): string | null {
  const text = (output ?? "")
    .replace(/[*_`]+/g, "")
    .replace(/^\s*prompt\s*:\s*/i, "")
    .split(/\n+/).map((line) => line.trim()).filter(Boolean)
    .filter((line) => !/^problems?\b.*:/i.test(line) && !/^-\s/.test(line))
    .join(" ")
    .replace(/^["“']+|["”']+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** The text the fix call is sent: the prompt and only its problems. */
export function shotRepairInput(prompt: string, problems: readonly ShotPromptProblem[]): string {
  return [`Prompt: ${prompt}`, "", "Problems to fix:", ...problems.map((problem) => `- ${problem.fix}`)].join("\n");
}
