/**
 * THE BRIEF'S TEST SCENES, AS THE ARTIST MEETS THEM (owner, 2026-11-11: "I arrived at Judging Words and did not
 * understand what to enter, why it matters, or how it impacts training").
 *
 * The stored contract is unchanged: a Brief's `judging` cells (lib/training/training-contract.ts), of which the Train
 * sheet draws the first two at both seeds at every save point (components/rnd/lab/train/train-sheet.tsx) and Start
 * freezes them into the run's preview plan (lib/training/training-preview-plan.ts). This module only helps the form:
 *  - how many scenes a run actually draws (TRAINING_PREVIEWED_SCENES);
 *  - example scenes the artist may CHOOSE (each carries the exact trigger because the artist presses it; nothing is
 *    appended to or replaces stored words on its own);
 *  - the guidance a scene gets while it is typed, read from Start's own validator, so the form says what Start would
 *    refuse instead of waiting for Start;
 *  - advice beside that guidance, never a refusal: a person's scene whose words frame them too wide for the face to
 *    read (MEASURED_REFERENCE §8c);
 *  - a seed box read as a seed, never as 0 when it is empty.
 *
 * Client-safe: pure functions.
 */
import { PREVIEW_HOUSE, PREVIEW_SEED_MAX, parsePreviewPlan } from "@/lib/training/training-preview-plan";

/** The scenes a run draws: the Train sheet takes the Brief's first two, each at both seeds. Later stored scenes are kept and unused. */
export const TRAINING_PREVIEWED_SCENES = 2;

export interface TrainingTestSceneExample {
  readonly label: string;
  readonly prompt: string;
}

/*
 * Worlds, light and framing only: never what the subject looks like (a wrong description beats the pictures, AGENTS
 * "NO DESCRIPTION BEATS A WRONG DESCRIPTION"), concrete places the model can draw, and no camera equipment nouns,
 * "a figure", reflections or hands on a surface.
 *
 * Every person example is waist up or chest up, because a test scene is where the artist judges whether the face is
 * the subject's. MEASURED_REFERENCE §8c (DGX Spark, 2026-09-16, one distinctive face): at 1920x1088, with only the
 * framing sentence changed, a full-body framing gave a face 98 px tall (61 px wide in §8c's table) that scored 0.321,
 * below the 0.343 stranger floor, while mid-thigh up (200 px tall) and tighter kept her; its rule is "frame mid-thigh
 * up or tighter (face >= ~150px [wide], ~8% of frame width) for any shot where a face must read". The heights are
 * RIG_DGX_SPARK.md "Identity by face size" and lib/studio/kernel/verdict.ts. The 2026-11-13 Judge takes repeated it
 * (MEASURED_REFERENCE §8cn): the market scene "seen head to toe" put Bandwidth's face at 94-125 px tall, "mushy" to
 * the owner, and the same takes at "waist up" gave 205-232 px at seed 424242 (126-207 px at 77 as she walks in). The
 * market and rooftop examples said "seen head to toe" from 2026-11-11 (ba45394) until then. Waist up still stands the
 * subject in the place (AGENTS: greenscreen is subject distance). The rain window faces the viewer with the glass
 * behind: "at a rain-streaked window" drew her from behind at both seeds on 2026-11-13 (LTX_2_5_REFERENCE §6), and a
 * back view shows no face to judge.
 *
 * And the subject's recorded pronoun once, in the scenery (2026-11-13, docs/LTX_2_5_REFERENCE.md §6 "Measured the
 * same day"). A made-up trigger carries no gender to the text encoder: on the distilled Lab fork the market words
 * drew a MAN from both of Bandwidth's checkpoints at both seeds; the same words plus " of her" drew her look at both,
 * and the no-adapter control with those words drew a different woman. The pronoun says who, never what anyone
 * looks like. With no recorded pronoun an example carries none rather than guessing.
 */
const PERSON_SCENES: readonly ((trigger: string, object: string | null) => TrainingTestSceneExample)[] = [
  (t, o) => ({ label: "rain window", prompt: `${t} stands beside a rain-streaked window in a dim apartment at night, facing the viewer, waist up, the city lights blurred in the glass behind${o ? ` ${o}` : ""}` }),
  (t, o) => ({ label: "market", prompt: `${t} walks through a busy open-air market at midday, waist up, fruit stalls on both sides${o ? ` of ${o}` : ""}` }),
  (t, o) => ({ label: "snow park", prompt: `${t} sits on a wooden bench in a snowy park at dusk, waist up, lamps glowing along the path${o ? ` behind ${o}` : ""}` }),
  (t, o) => ({ label: "rooftop", prompt: `${t} stands on a city rooftop at golden hour, chest up, the skyline behind${o ? ` ${o}` : ""}` }),
  (t, o) => ({ label: "club", prompt: `${t} dances in a crowded club under neon lights and haze, waist up${o ? `, the crowd around ${o}` : ""}` }),
];

const LIGHT_SCENES: readonly ((trigger: string) => TrainingTestSceneExample)[] = [
  (t) => ({ label: "forest night", prompt: `${t} drifts between the trees of a dark forest at night, glowing softly` }),
  (t) => ({ label: "city street", prompt: `${t} floats above a wet city street at night, under the street lamps` }),
  (t) => ({ label: "desert dawn", prompt: `${t} hovers over desert dunes at dawn, the sky turning pink` }),
  (t) => ({ label: "cathedral", prompt: `${t} glows in the middle of an empty stone cathedral, light falling from high windows` }),
];

/**
 * Example scenes for a subject, each with the trigger exactly as stored (the artist presses one to copy it into a
 * scene). `objectPronoun` is the subject's recorded object pronoun ("her", "him", "them"), or null when none is recorded.
 */
export function trainingTestSceneExamples(trigger: string, faceless: boolean, objectPronoun: string | null = null): readonly TrainingTestSceneExample[] {
  return faceless ? LIGHT_SCENES.map((make) => Object.freeze(make(trigger))) : PERSON_SCENES.map((make) => Object.freeze(make(trigger, objectPronoun)));
}

/**
 * What Start would say about one previewed scene, read from Start's own validator (`parsePreviewPlan`, as a held-out
 * cell), without its "Cell N:" prefix. An empty scene answers with its own sentence, since an empty box is where every
 * scene starts.
 */
export function trainingTestSceneGuidance(prompt: string, trigger: string): { readonly empty: boolean; readonly problems: readonly string[] } {
  if (!prompt.trim()) return { empty: true, problems: Object.freeze([]) };
  const { refusals } = parsePreviewPlan(
    { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [{ index: 0, prompt, seed: 0, label: "", purpose: "held-out", source: "typed" }] },
    { trigger, trainCaptions: [] },
  );
  return { empty: false, problems: Object.freeze(refusals.filter((refusal) => refusal.cellIndex === 0).map((refusal) => refusal.message.replace(/^Cell 1: /, ""))) };
}

/** Advice about a test scene's words: shown beside Start's refusals, never one of them. */
export interface TrainingTestSceneAdvice {
  /** The words in the scene that asked for it, as typed. */
  readonly phrase: string;
  /** The sentence the Brief shows. */
  readonly words: string;
  /** Where it comes from, for the line's "Source:" title. */
  readonly source: string;
}

/*
 * Framing words that put the whole person in frame, or the person far from the lens. "Similar" is kept to phrases
 * about the subject's distance or whole body: a place "in the distance" is the background, not the subject, and is
 * not matched.
 */
const TOO_WIDE_FOR_A_FACE = /\b(?:(?:from\s+)?head[\s-]+to[\s-]+(?:toe|foot|feet)|full[\s-]+(?:body|length|figure)|whole[\s-]+body|from\s+(?:a|the)\s+distance|from\s+(?:afar|far\s+away)|extreme(?:ly)?[\s-]+wide|(?:extreme[\s-]+)?(?:wide|long)\s+shot|establishing\s+shot)\b/i;

export const TRAINING_TEST_SCENE_FRAMING_SOURCE =
  "MEASURED_REFERENCE §8c (DGX Spark, 2026-09-16): at 1920×1088 a full-body framing gave a face 98 px tall that scored below the stranger floor, and mid-thigh up or tighter (200 px tall and more) kept the same person. The 2026-11-13 Judge takes (MEASURED_REFERENCE §8cn): \"seen head to toe\" gave Bandwidth's face 94–125 px tall, \"mushy\" to the owner; \"waist up\" gave 205–232 px at seed 424242 (126–207 px at 77).";

/**
 * ADVICE, NEVER A REFUSAL (2026-11-13): words asking for a framing too wide for a face to read get one line saying
 * so, with its source. Start's validator is neither consulted nor changed: these words are still accepted exactly as
 * typed. A faceless subject (a being of light) has no face to lose and gets none. `words` is the subject's own
 * object and possessive pronoun.
 */
export function trainingTestSceneFramingAdvice(
  prompt: string,
  faceless: boolean,
  words: { readonly object: string; readonly possessive: string } = { object: "them", possessive: "their" },
): TrainingTestSceneAdvice | null {
  if (faceless) return null;
  const match = TOO_WIDE_FOR_A_FACE.exec(prompt);
  if (!match) return null;
  const phrase = match[0];
  return Object.freeze({
    phrase,
    words: `"${phrase}" frames ${words.object} too wide for ${words.possessive} face to read, and a face that small can come back as someone else's. Waist up or chest up keeps the face. Start still accepts these words.`,
    source: TRAINING_TEST_SCENE_FRAMING_SOURCE,
  });
}

/** A seed box's value as a seed, or null: an empty or non-numeric box is not seed 0. */
export function trainingSeedFromText(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const seed = Number(trimmed);
  return Number.isSafeInteger(seed) && seed <= PREVIEW_SEED_MAX ? seed : null;
}

/**
 * The Lab Prompt presets the Training Studio's "Suggest scenes" uses (lib/lab/prompt-presets.ts): v2 for a person
 * (waist up or tighter, the face visible, one calm open-eyed scene; owner, 2026-11-13), and its own preset for a
 * faceless being, which has no face to frame.
 */
export const TRAINING_SCENE_SUGGESTION_PRESET = Object.freeze({ id: "suggest-test-scenes", version: 2 });
export const TRAINING_SCENE_SUGGESTION_PRESET_FACELESS = Object.freeze({ id: "suggest-test-scenes-being", version: 1 });

export function trainingSceneSuggestionPreset(faceless: boolean): { readonly id: string; readonly version: number } {
  return faceless ? TRAINING_SCENE_SUGGESTION_PRESET_FACELESS : TRAINING_SCENE_SUGGESTION_PRESET;
}

/**
 * What "Suggest scenes" tells the CPU brain, built only from the set's own records: the subject's name, form and
 * trigger, and the places, light and framing its pictures are TAGGED with (never captions or descriptions, which can
 * carry appearance). Nothing here is bound to a render; the answer only fills suggestion cards.
 */
export function trainingSceneSuggestionInput(input: {
  readonly name: string;
  readonly form: string | null;
  readonly trigger: string;
  readonly items: readonly { readonly role: string; readonly tags?: { readonly worldLabel?: string; readonly light?: readonly string[]; readonly framing?: { readonly value: string } } | null }[];
  readonly scenes: readonly string[];
}): string {
  const kept = input.items.filter((item) => item.role !== "dropped");
  const unique = (values: readonly (string | null | undefined)[]) => [...new Set(values.map((value) => (value ?? "").trim()).filter(Boolean))];
  const worlds = unique(kept.map((item) => item.tags?.worldLabel));
  const light = unique(kept.flatMap((item) => item.tags?.light ?? []));
  const framing = unique(kept.map((item) => item.tags?.framing?.value));
  return [
    `Character: ${input.name}${input.form ? ` (${input.form})` : ""}`,
    `Trigger word: ${input.trigger}`,
    `Places already in the training set: ${worlds.length ? worlds.join("; ") : "none tagged yet"}`,
    `Light already in the training set: ${light.length ? light.join("; ") : "none tagged yet"}`,
    `Framing already in the training set: ${framing.length ? framing.join("; ") : "none tagged yet"}`,
    `Current test scenes (offer different ones): ${input.scenes.filter((scene) => scene.trim()).join(" | ") || "none yet"}`,
  ].join("\n");
}

/**
 * The scenes in the brain's answer that Start would accept as they stand: one per line, list markers removed, each
 * carrying the trigger and passing Start's own checks. For a person, a line framed too wide for the face to read
 * (the same words `trainingTestSceneFramingAdvice` advises against) is dropped too: a suggestion is the brain's
 * words, so it is filtered, while words the artist types are only advised. A faceless being's lines are not.
 * At most five; anything else is dropped, never repaired.
 */
export function trainingSceneSuggestions(output: string, trigger: string, faceless = false): readonly string[] {
  const lines = output.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^"(.*)"$/, "$1").trim()).filter(Boolean);
  const accepted = lines.filter((line) => {
    const guidance = trainingTestSceneGuidance(line, trigger);
    return !guidance.empty && guidance.problems.length === 0 && trainingTestSceneFramingAdvice(line, faceless) === null;
  });
  return Object.freeze([...new Set(accepted)].slice(0, 5));
}
