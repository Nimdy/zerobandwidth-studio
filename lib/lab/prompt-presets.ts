/**
 * THE PROMPT TAB'S INSTRUCTIONS: what the CPU brains are asked, in full.
 *
 * Owner, 2026-09-26: "prompt to prompt ... here is an image, make a video ...
 * OH I LIKE THAT, how do we reproduce that". The Prompt tab turns a picture or
 * a clip into words, or rewrites the artist's own words, and ONLY EVER FILLS A
 * BOX: its answer is pasted into another tab's prompt, where the artist edits
 * it and presses Render. No Lab admission reads an answer
 * (tests/lab-prompt.test.mjs holds that line).
 *
 * These are NOT the /api/brain/suggest kinds, which speak the Cockpit's own
 * dialect (characters, locations, the house look). A Lab instruction names no
 * character, no place, no style and no Director; it asks for what is in the
 * words or the pictures and nothing else. Each is shown in full on the page,
 * editable before it is sent, and recorded with its SHA-256 beside the answer.
 * A change to a preset's words is a new VERSION, so an answer always says
 * which words produced it.
 *
 * The wording follows what this repo has measured (AGENTS.md): no camera
 * equipment nouns, no labels or lists (they become captions), state things
 * positively, and describe only what is visible.
 *
 * Client-safe: plain data.
 */

export type LabTextTask = "rewrite" | "describe-image" | "describe-clip";
export type LabTextEngine = "chat" | "planner" | "vlm";

export interface LabPromptPreset {
  readonly id: string;
  readonly version: number;
  readonly task: LabTextTask;
  readonly label: string;
  /** What it is for, in one line. */
  readonly note: string;
  /** The instruction the model receives, verbatim, before the artist edits it. */
  readonly instruction: string;
  readonly temperature: number;
  readonly maxTokens: number;
}

export const LAB_TEXT_TASKS: readonly { readonly id: LabTextTask; readonly label: string; readonly engines: readonly LabTextEngine[] }[] = Object.freeze([
  Object.freeze({ id: "rewrite", label: "Rewrite my words", engines: Object.freeze(["chat", "planner"] as const) }),
  Object.freeze({ id: "describe-image", label: "Describe a picture", engines: Object.freeze(["vlm"] as const) }),
  Object.freeze({ id: "describe-clip", label: "Describe a clip", engines: Object.freeze(["vlm"] as const) }),
]);

export const LAB_TEXT_ENGINE_LABELS: Readonly<Record<LabTextEngine, string>> = Object.freeze({
  chat: "Qwen3 4B brain (:8090, CPU)",
  planner: "Qwen3.6 35B planner (:8092, when loaded)",
  vlm: "Vision model (:8091, CPU)",
});

/*
 * THE IMAGE TAB'S SUGGESTION, v1 (2026-11-15): the kinds, the forms and the rules `invent-still` v1 and
 * `improve-still` v1 share. These are v1's words, frozen with them; a change is new constants and a v2 of each.
 * The house form for an edit is the owner's own ("Put the woman from image 2 into image 1, standing on the floor ...,
 * lit by the same light as image 1. Everything else in image 1 stays as it is.", lib/lab/lab-character-preset.ts);
 * each rule is a measured one (AGENTS.md, MEASURED_REFERENCE §8ab, §8ag, §8ak, §8am, §8bz).
 */
const STILL_V1_KINDS =
  "KIND is one of: a new picture drawn from words alone; a change to image 1, the one picture given; or image 2's subject (and image 3's, when there is one) brought into image 1. "
  + "A line for each picture says what the vision model saw in it. Use those lines only to know what is there: name a thing in image 1 only to say where something goes or what changes, and never describe what a picture already shows. When a line says a picture was not seen, name nothing in it except its floor or ground.\n\n";

const STILL_V1_FORMS =
  "A NEW PICTURE is one paragraph of three to five present-tense sentences, under 120 words: who or what is in it and what they are doing at this instant; how much of a person is seen, from the waist up or wider, with the ground or floor in front of them; what they wear and hold; the place, with its concrete materials and objects in front of and behind the subject; the light, its colours and where it comes from; and the look, as a photograph or as a named painting or drawing medium. A person gets an age, clothing and one distinguishing feature.\n\n"
  + "A CHANGE TO IMAGE 1 is one to three sentences: say exactly what changes, then end with \"Everything else in image 1 stays as it is.\"\n\n"
  + "BRINGING A SUBJECT INTO IMAGE 1 uses this form: \"Put the <kind> from image 2 into image 1, <standing or sitting on what, and where in image 1>, <doing what>, lit by the same light as image 1. Everything else in image 1 stays as it is.\" Name every picture by its number, and the subject by the kind its picture line gives (the woman from image 2), or \"the person from image 2\" when it was not seen. With image 3, put both in: side by side, or one a step behind the other, both turned toward the viewer. When image 1 already has a person in it, you may replace them instead: \"Replace the man in image 1 with the woman from image 2, ...\".\n\n";

const STILL_V1_RULES =
  "Rules for the picture, each measured on these models:\n"
  + "- Write literally. Use no comparisons, no \"like a\" and no \"as if\": every noun you write gets drawn.\n"
  + "- Say what is there, never what is absent. Write no \"no\", \"not\", \"without\" or \"nothing\": a negated thing gets drawn.\n"
  + "- Leave out written words, quoted words, signs, labels, posters, logos and screens showing text: they are drawn as lettering.\n"
  + "- Never name a camera, lens, tripod or drone: they get drawn. Say how the scene is seen instead (\"seen from below\").\n"
  + "- Never write \"a figure\": name the kind of person (a woman, an old fisherman, a boy).\n"
  + "- Name a medium without what it is made on: \"a gouache painting\", never \"on paper\" or \"on canvas\", which draws the sheet.\n"
  + "- Nobody has a reflection, mirror image, silhouette or double, and there is no mirror: it is drawn as a second person.\n"
  + "- Two people stand side by side or one a step behind the other, turned toward the viewer, never face to face: facing each other they are drawn in profile.\n"
  + "- Never describe the face, hair, skin, body, age or clothes of someone a picture shows: the picture carries them.\n"
  + "- Hands hold or work something, or are out of the picture; never rest them on a table or a surface.\n"
  + "- After a list of clothes, end the sentence: a phrase that follows the last garment is read as belonging to it.\n"
  + "- Use no praise words: cinematic, stunning, breathtaking, masterpiece, highly detailed, 8K.\n\n";

export const LAB_PROMPT_PRESETS: readonly LabPromptPreset[] = Object.freeze([
  Object.freeze({
    id: "rewrite-faithful",
    version: 1,
    task: "rewrite",
    label: "Rewrite, same meaning",
    note: "Tidies the words into one prompt; adds nothing, drops nothing.",
    instruction:
      "Rewrite the user's text as one prompt for a video or image model. Keep every subject, action, place, colour and look it names, and keep their order. Add nothing the text does not say and leave nothing out. Write plain present-tense sentences in one paragraph, with no lists, no headings and no labels. Reply with the prompt only.",
    temperature: 0.3,
    maxTokens: 600,
  }),
  Object.freeze({
    id: "rewrite-motion",
    version: 1,
    task: "rewrite",
    label: "Rewrite as motion for a clip",
    note: "Turns the words into what happens over a few seconds: who moves, how, and how the view travels.",
    instruction:
      "Rewrite the user's text as one prompt for an image-to-video model that animates a still picture for about five seconds. Say what moves, how it moves and in which direction, and how the view travels, naming what the view ends on. Keep every subject and place the text names and add no new ones. Write plain present-tense sentences in one paragraph, with no lists and no labels. Reply with the prompt only.",
    temperature: 0.4,
    maxTokens: 600,
  }),
  Object.freeze({
    id: "describe-image-reproduce",
    version: 1,
    task: "describe-image",
    label: "Describe it so it can be made again",
    note: "Everything visible, as one prompt: subject, clothing, action, place, light, colour, framing.",
    instruction:
      "Describe this picture as one prompt that could make it again. Say what the subject is, what they wear and what they are doing, the place around them, the light and where it comes from, the colours, the medium or look of the image, and the framing: how much of the subject is in frame and how far away the view is. Say only what you can see. Write plain present-tense sentences in one paragraph, with no lists, no headings and no labels. Reply with the prompt only.",
    temperature: 0.2,
    maxTokens: 500,
  }),
  Object.freeze({
    id: "describe-clip-reproduce",
    version: 1,
    task: "describe-clip",
    label: "Describe the clip so it can be made again",
    note: "The frames in order: what is there, what moves, and how the view changes from first to last.",
    instruction:
      "These pictures are frames from one clip, in order from first to last. Describe the clip as one prompt that could make it again: what is in it, the place, the light and the look, what moves and how, and how the view changes from the first frame to the last, naming what the view ends on. Say only what you can see. Write plain present-tense sentences in one paragraph, with no lists, no headings and no labels. Reply with the prompt only.",
    temperature: 0.2,
    maxTokens: 600,
  }),
  /*
   * TRAINING TEST SCENES (2026-11-12): the Training Studio's "Suggest scenes" sends the subject's trigger and the
   * places, light and framing already in its set; the answer only fills suggestion cards the artist presses to use.
   *
   * v2 (owner, 2026-11-13) replaces v1's "(waist up or wider)": a test scene is where the artist judges whether the
   * face is the subject's, and at 1920x1088 a full-body face came back as a stranger (MEASURED_REFERENCE §8c) while
   * Bandwidth's head-to-toe test scenes gave her a ~100 px, mushy face and waist up doubled it (§8cn). So: waist up or
   * tighter, the face turned toward the viewer, one calm open-eyed scene, and variety in place, light, expression
   * and movement. The Brief also drops any suggested line framed wider (trainingSceneSuggestions). A recorded answer
   * keeps its own instruction text and SHA, so v1's answers stay readable without v1 here.
   */
  Object.freeze({
    id: "suggest-test-scenes",
    version: 2,
    task: "rewrite",
    label: "Suggest LoRA test scenes",
    note: "Five checkpoint test scenes for a character LoRA: place, light and a framing that shows the face (waist up or tighter), each holding the trigger word; never what the character looks like.",
    instruction:
      "The user's text describes a character LoRA being trained: its trigger word and what its training set already shows. Propose five test scenes for watching the LoRA learn the character's face. Each scene is one sentence in which the trigger word, written exactly as given, is the person in the scene, and which names one concrete place the training set does not show, the light, and the framing: waist up, chest up, or head and shoulders, never wider. In every scene the person faces the viewer or is turned three-quarters toward the viewer, so the face is clearly visible. Make one of the five calm, the person looking at the viewer with open eyes. Make the five scenes differ in place, light, expression and movement. Never describe what the character looks like: no features of the face, body, skin, hair, age or clothes. Do not mention cameras, tripods or lenses. Reply with exactly five lines, one scene per line, with no numbers, bullets or labels.",
    temperature: 0.8,
    maxTokens: 600,
  }),
  /*
   * A FACELESS BEING (2026-11-13): v1's instruction made the trigger "the person in the scene" and asked for human
   * framing, for a wisp too. A being of light has no face to frame, so it keeps its own words: the place, the light,
   * and how it moves and glows, as the Brief's own light-being examples are written.
   */
  Object.freeze({
    id: "suggest-test-scenes-being",
    version: 1,
    task: "rewrite",
    label: "Suggest LoRA test scenes (a being with no face)",
    note: "Five checkpoint test scenes for a faceless being's LoRA: place, light and how it moves or glows, each holding the trigger word; never what it looks like.",
    instruction:
      "The user's text describes a LoRA being trained for a being with no face: its trigger word and what its training set already shows. Propose five test scenes for watching the LoRA learn it. Each scene is one sentence in which the trigger word, written exactly as given, is the being in the scene, and which names one concrete place the training set does not show, the light, and how the being moves or glows there. Make the five scenes differ in place, light and movement. Never describe what the being looks like: no colour, shape, size or texture. Do not mention cameras, tripods or lenses. Reply with exactly five lines, one scene per line, with no numbers, bullets or labels.",
    temperature: 0.8,
    maxTokens: 600,
  }),
  /*
   * SURPRISE ME (owner, 2026-11-14: "something amazing or unique and detailed ... I want the AI suggestion to really
   * think about something unique"). Text → Video rolls the sparks (lib/lab/lab-shot-invention.ts) and this asks for
   * three ideas, the most original one chosen, and that one written as a shot, so the weighing is part of the
   * recorded answer. The rules are this repo's measured ones (AGENTS.md); the page checks the answer against them and
   * sends only what failed to `repair-shot`. Both answers only fill the prompt box.
   */
  Object.freeze({
    id: "invent-shot",
    version: 1,
    task: "rewrite",
    label: "Invent a shot from sparks",
    note: "Three ideas built on the sparks, the most original one chosen and written as one Text → Video shot.",
    instruction:
      "You invent ONE original shot for a text-to-video model that makes a single continuous clip, with sound, of the length given. The user's text gives SPARKS: who is in it, a place, a light, a moment, a mood and a movement of the view. Think first, then write.\n\n"
      + "First write IDEAS: and three one-line ideas that differ in WHAT HAPPENS. Each keeps WHO and PLACE exactly as given and finds one specific, surprising moment there that nobody has filmed before, the kind of detail a great director notices: an unexpected action, an odd object, a small human or animal truth. Treat the light, moment, mood and movement as starting points: keep what fits, and bend or swap what does not, so that everything in the shot belongs together. Everything must be physically possible: a person or an animal does only what that person or animal really can, and objects behave as they really do. Skip the first idea that comes to mind and every stock image: neon rain, cyberpunk cities, a lone hooded figure, misty forests, glowing orbs, sunsets over the sea. Then write CHOSEN: and the number of the idea that is the most original and still clear and believable in the length given. Then write PROMPT: and the shot.\n\n"
      + "The shot is one flowing paragraph of four to six present-tense sentences, under 150 words. If a person is in it, the paragraph opens with how much of them is seen, \"Seen from the waist up,\" or \"Seen from the chest up,\", followed by the main action; with nobody in it, it opens with the main action. Then the precise movements in the order they happen, with ONE event that happens once; what the subject wears and holds; the place, with its concrete materials and objects in front of and behind the subject; the light, its colours and where it comes from; how the view moves and the concrete object in the scene it ends on; and a last sentence of what is heard. A person who is not written as a given word gets an age, clothing and one distinguishing feature. Prefer the specific to the general: a named material, colour, object or texture.\n\n"
      + "Rules for the shot, each measured on this model:\n"
      + "- Write literally. Use no comparisons, no \"like a\" and no \"as if\": every noun you write gets drawn.\n"
      + "- Say what is there, never what is absent. Write no \"no\", \"not\", \"without\" or \"nothing\": a negated thing gets drawn.\n"
      + "- Leave out written words, quoted words, signs, labels, posters, screens showing text and logos: they appear as captions.\n"
      + "- Never name a camera, lens, tripod, dolly, crane, drone or gimbal: they get drawn. Call it \"the view\".\n"
      + "- The view moves slowly toward something, away from something, rises, or follows the subject, and ends on a concrete object already named in the scene.\n"
      + "- A person faces the viewer or is turned three-quarters toward it, so the face is seen. Their hands hold or work something, or are out of frame.\n"
      + "- Nobody has a reflection, double, silhouette or mirror image in the shot: it is drawn as a second person.\n"
      + "- Use no praise words: cinematic, stunning, breathtaking, ethereal, epic, masterpiece, 4K.\n\n"
      + "Reply with IDEAS:, CHOSEN: and PROMPT: only.",
    temperature: 0.95,
    maxTokens: 1400,
  }),
  Object.freeze({
    id: "repair-shot",
    version: 1,
    task: "rewrite",
    label: "Fix the problems listed under a prompt",
    note: "Rewrites a prompt to fix only the listed problems, keeping everything else.",
    instruction:
      "The user's text is a prompt for a text-to-video model, followed by a list of problems in it. Rewrite the prompt so that every listed problem is fixed, and change as little else as you can: keep its subject, place, event, light, movement of the view and sound, and keep any made-up word exactly as written. Keep it one paragraph of present-tense sentences. Reply with the corrected prompt only.",
    temperature: 0.2,
    maxTokens: 700,
  }),
  /*
   * ✦ SUGGEST ON THE IMAGE TAB (owner, 2026-11-15: "real suggestion not [filler] the AI suggestion should think about
   * it"). The page reads the form (no picture: a new picture; one: a change to image 1; two or three: image 2's and
   * image 3's subjects brought into image 1), has the vision model LOOK at each picture with `look-at-picture`, rolls
   * the sparks (lib/lab/lab-still-invention.ts), and asks `invent-still`, or `improve-still` when the box already
   * holds the artist's words. Both answer IDEAS, CHOSEN and PROMPT, so the weighing is recorded and shown. The page
   * checks the PROMPT against the measured rules and sends only what failed to `repair-still`. Every answer only fills
   * a suggestion the artist reads; it reaches the prompt box when they press Use.
   *
   * The two writers share their form and rules, and those words are v1's: a change to either is a v2 beside it.
   */
  Object.freeze({
    id: "look-at-picture",
    version: 1,
    task: "describe-image",
    label: "Look at a picture before suggesting (Image tab)",
    note: "Three short lines for the Image tab's suggestion: the subject by its kind, the ground and things in the place, and the light. Context for the writer, never prompt words.",
    instruction:
      "Look at this picture and answer in exactly three lines, with nothing before or after them.\n"
      + "SUBJECT: the main person, animal or thing in it, named only by its kind, such as a woman, a man, a girl, a grey dog or a red armchair; or none, when it shows only a place.\n"
      + "PLACE: what the ground or floor is, then the concrete things in the place from the front to the back.\n"
      + "LIGHT: where the light comes from, and its colour.\n"
      + "Never describe a person's face, hair, skin, body, age or clothes.",
    temperature: 0.2,
    maxTokens: 220,
  }),
  Object.freeze({
    id: "invent-still",
    version: 1,
    task: "rewrite",
    label: "Invent a still from sparks (Image tab)",
    note: "Three ideas built on the sparks and what is in the pictures, the most original one chosen and written as one Image-tab prompt: a new picture, a change to image 1, or someone brought into image 1.",
    instruction:
      "You invent ONE original picture for an image model. The user's text says what KIND of picture it is, what the vision model saw in each picture given, and SPARKS. Think first, then write.\n\n"
      + STILL_V1_KINDS
      + "First write IDEAS: and three one-line ideas that differ in WHAT the picture captures. Treat the sparks as starting points: keep what fits, and bend or swap what does not, so that everything in the picture belongs together. Find one specific, surprising detail a great photographer or painter would notice: an unexpected action, an odd object, a small human or animal truth. Everything must be physically possible. Skip the first idea that comes to mind and every stock image: neon rain, cyberpunk cities, a lone hooded traveller, misty forests, glowing orbs, sunsets over the sea. Then write CHOSEN: and the number of the idea that is the most original and still clear and believable as one still picture. Then write PROMPT: and the picture.\n\n"
      + STILL_V1_FORMS
      + STILL_V1_RULES
      + "Reply with IDEAS:, CHOSEN: and PROMPT: only.",
    temperature: 0.95,
    maxTokens: 1200,
  }),
  Object.freeze({
    id: "improve-still",
    version: 1,
    task: "rewrite",
    label: "Improve the artist's own idea for a still (Image tab)",
    note: "Keeps the artist's subject, place, action and choices; three ways to sharpen it, the one that serves their idea best chosen and written as one Image-tab prompt.",
    instruction:
      "You make the user's own idea for ONE picture better, for an image model. The user's text says what KIND of picture it is, gives THEIR WORDS, says what the vision model saw in each picture given, and may give a spark. Think first, then write.\n\n"
      + "The idea is theirs. Keep every subject, place, action, framing, medium and change their words ask for, and every picture they name. Add only what makes it clearer and more specific, and remove only what the rules below forbid. A spark is used only where their words leave that open.\n\n"
      + STILL_V1_KINDS
      + "First write IDEAS: and three one-line ways to sharpen their idea that differ in WHAT they add: a precise action, a telling object or material, the light, or where things stand. Then write CHOSEN: and the number of the one that serves their idea best. Then write PROMPT: and their idea, rewritten.\n\n"
      + STILL_V1_FORMS
      + STILL_V1_RULES
      + "Reply with IDEAS:, CHOSEN: and PROMPT: only.",
    temperature: 0.7,
    maxTokens: 1200,
  }),
  Object.freeze({
    id: "repair-still",
    version: 1,
    task: "rewrite",
    label: "Fix the problems listed under an image prompt (Image tab)",
    note: "Rewrites an image prompt to fix only the listed problems, keeping everything else.",
    instruction:
      "The user's text is a prompt for an image model, followed by a list of problems in it. Rewrite the prompt so that every listed problem is fixed, and change as little else as you can: keep its subject, place, action, light and look, every picture it names (image 1, image 2, image 3), and its sentence about what stays as it is. Keep it present tense. Reply with the corrected prompt only.",
    temperature: 0.2,
    maxTokens: 600,
  }),
] satisfies readonly LabPromptPreset[]);

export function labPromptPreset(id: unknown, version?: unknown): LabPromptPreset | null {
  return LAB_PROMPT_PRESETS.find((preset) => preset.id === id && (version === undefined || preset.version === version)) ?? null;
}

/** Frames a clip description samples, evenly from first to last. */
export const LAB_DESCRIBE_CLIP_FRAMES_DEFAULT = 6;
export const LAB_DESCRIBE_CLIP_FRAMES_MAX = 12;
export const LAB_TEXT_INPUT_MAX_CHARS = 20_000;
export const LAB_TEXT_INSTRUCTION_MAX_CHARS = 8_000;
export const LAB_TEXT_MAX_TOKENS = 2_000;
