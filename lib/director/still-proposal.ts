/**
 * THE DIRECTOR'S PROPOSED STILL INSTRUCTION, CHECKED AGAINST WHAT THE FILMMAKER ASKED (r15, owner 2026-11-29: "Make Shot 1's
 * still more moody, but keep her outfit and the composition." must not require the filmmaker to write the image prompt).
 *
 * Modelled on the motion specialist (`motion-draft-check.ts`): the local 35B drafts from a structured schema; deterministic
 * checks and one structured meaning check judge the draft; one focused rewrite on a failure; a second failure is not offered.
 * The words are the DIRECTOR'S, never presented as the filmmaker's, and are saved only by the filmmaker's own Save.
 *
 * The rules come from AGENTS.md and are checked here where a check can see them:
 *  - no picture talk ("Image 1", "the reference picture"): §8k measured it doubling framed-picture defects;
 *  - no camera equipment or camera nouns (§8t: a tripod was drawn into the room);
 *  - no medium substrate (paper, canvas, a border, a signature: §8bz), no "a figure" (§8bz), no negation (§8w), no
 *    transformed copy (§8ag): every advisory of `COMPOSITION_RULES` may not appear more often than in the current words;
 *  - no new garment list (§8cs: an outfit that names the boots draws the person head to toe) and the outfit words stay word
 *    for word unless the change is about clothes (§8ab: the words around a wardrobe list re-attach);
 *  - every keep the draft names stays word for word; a composition keep holds the framing words (§8cy);
 *  - a minimal edit: the same words are no proposal, and a much longer text is not a minimal edit.
 * What no check here can see (a re-described place §8cv, an added object) is asked of the meaning check, which judges words
 * only: a correct instruction is never proof the still will follow it.
 */
import { locateAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES } from "@/lib/projects/prompt-advisories";
import { validatePromptText } from "@/lib/projects/prompt-text";
import type { DirectorStillProposalGuidance } from "./still-direction-types";

/* ── the draft's schema and messages ────────────────────────────────────────────────────────────────────────────────── */
export const DIRECTOR_STILL_PROPOSAL_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false, required: ["instruction", "keptWords", "changed"],
  properties: {
    /* No maxLength: llama.cpp's grammar converter refuses a repetition bound above ~1500 ("failed to parse grammar", measured
       on the live 35B 2026-11-30: 1500 compiles, 2000 does not); the token cap bounds the answer, and the proposal checks
       refuse an instruction longer than twice the current words plus 400 characters, or 40 words (and 60%) longer
       (`directorStillProposalChecks`). */
    instruction: { type: "string", minLength: 1 },
    keptWords: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, required: ["keep", "words"],
      properties: { keep: { type: "string", maxLength: 160 }, words: { type: "string", maxLength: 800 } } } },
    changed: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, required: ["asked", "edit"],
      properties: { asked: { type: "string", maxLength: 160 }, edit: { type: "string", maxLength: 300 } } } },
  },
});
/** The longest proposed instruction the checks admit: twice the current words' characters plus 400. */
const DIRECTOR_STILL_PROPOSAL_MAX_CHARS = (current: string) => 2 * current.length + 400;
export interface DirectorStillProposalDraft {
  readonly instruction: string;
  readonly keptWords: readonly { readonly keep: string; readonly words: string }[];
  readonly changed: readonly { readonly asked: string; readonly edit: string }[];
}
export function parseDirectorStillProposalDraft(raw: string): DirectorStillProposalDraft | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const row = value as Record<string, unknown> | null;
  if (!row || typeof row !== "object" || typeof row.instruction !== "string" || !row.instruction.trim() || !Array.isArray(row.keptWords) || !Array.isArray(row.changed)) return null;
  const str = (v: unknown, n: number) => typeof v === "string" ? v.slice(0, n) : "";
  return {
    instruction: row.instruction.trim(),
    keptWords: row.keptWords.filter(item => item && typeof item === "object").slice(0, 6).map(item => { const r = item as Record<string, unknown>; return { keep: str(r.keep, 160), words: str(r.words, 800).trim() }; }),
    changed: row.changed.filter(item => item && typeof item === "object").slice(0, 6).map(item => { const r = item as Record<string, unknown>; return { asked: str(r.asked, 160), edit: str(r.edit, 300) }; }),
  };
}

const RULES = [
  "Start from the CURRENT instruction and change as little as possible. Make each requested change by editing or adding only the words about what was asked (light, shadow, colour, weather, time of day, mood, or how large and where a person is in the frame). Keep every other sentence exactly as it is written, word for word: a request to change one thing keeps everything else.",
  /* Owner's production turn, 2026-12-01: "She looks like a giant. Make her realistically proportioned to the environment"
     was drafted as body proportions, and "small in the frame" was deleted. Three different things, said apart. */
  "A person's SIZE IN THE FRAME (how much of the picture they fill, how near or far they stand), their BODY'S PROPORTIONS (anatomy) and the SCALE OF THE PLACE are three different things. \"Looks like a giant\", \"too big for the place\" or \"out of scale with the environment\" is size in the frame: ask for them smaller and farther away in the frame, and never describe their body.",
  "When the current words already ask for what the filmmaker wants (for example \"small in the frame\" when they say the person looks too big), the picture did not follow them: keep those words exactly, never remove or weaken them, and add words that ask for it more strongly. For a person who looks too big, say how far away they stand and how little of the frame they fill (for example \"small and distant in the frame, far from the viewer\"), keeping where they stand in the place as it is.",
  "Keep each thing the filmmaker asked to keep. The words that carry it stay exactly as written; copy them, word for word, into keptWords. When no words in the current instruction carry a keep (the pictures carry it), give it with words \"\".",
  "The pictures given to the image model already show the place and the people. Do not describe the place, or anyone's face, hair, body or clothes, beyond what the current instruction already says. Never add clothes or a list of clothes.",
  "Never mention images, pictures, photos, references or inputs. Never name a camera or camera equipment (camera, lens, tripod, dolly, crane, gimbal).",
  "Never name what a picture is made on (paper, canvas, a sheet, a border, a signature) or add text, captions, signs or logos.",
  "Say only what is there. No negations: no \"no\", \"not\", \"without\", \"never\", \"nor\".",
  "Do not add objects, people, reflections, silhouettes or doubles nobody asked for. Name a person as she, he, the woman or the man, never \"a figure\".",
  "Do not change where anyone stands, the framing, or the pose unless the filmmaker asked for it.",
  "Return the whole revised instruction in `instruction`, and in `changed` say for each requested change which words you edited.",
];
const SYSTEM = [
  "You revise one instruction for an image model that edits a film's reference pictures into the opening still of a shot. A filmmaker described a change in their own words; you write the revised instruction for them to review. It is your proposal, and they read it before anything is saved or drawn.",
  ...RULES.map(rule => `- ${rule}`),
].join("\n");
/* The filmmaker's own words lead: the change and keep lines are the Director's reading of them (r15 integration). */
const said = (input: DirectorStillProposalGuidance) => input.request ? [`The filmmaker said (their own words; the lists below are a reading of them, and their words win where they differ): ${JSON.stringify(input.request)}`] : [];
const user = (input: { readonly current: string } & DirectorStillProposalGuidance) => [
  ...said(input),
  `CURRENT instruction: ${JSON.stringify(input.current)}`,
  `CHANGES the filmmaker asked for:\n${input.changes.map(row => `- ${row}`).join("\n") || "- (none)"}`,
  `KEEP as it is:\n${input.keep.map(row => `- ${row}`).join("\n") || "- (nothing else named)"}`,
].join("\n\n");
export function directorStillProposalMessages(input: { readonly current: string } & DirectorStillProposalGuidance) {
  return [{ role: "system" as const, content: SYSTEM }, { role: "user" as const, content: user(input) }];
}
/** The one focused rewrite: the same rules, the rejected draft and exactly why it was rejected. */
export function directorStillProposalRewriteMessages(input: { readonly current: string; readonly firstDraft: string; readonly failures: readonly string[] } & DirectorStillProposalGuidance) {
  return [{ role: "system" as const, content: SYSTEM }, { role: "user" as const, content: [user(input),
    `A FIRST DRAFT (rejected): ${JSON.stringify(input.firstDraft)}`,
    `WHY IT WAS REJECTED:\n${input.failures.map(row => `- ${row}`).join("\n")}`,
    "Write a new revision of the CURRENT instruction that fixes every reason above."].join("\n\n") }];
}

/* ── deterministic checks ───────────────────────────────────────────────────────────────────────────────────────────── */
const squash = (text: string) => text.replace(/\s+/gu, " ").trim();
const norm = (text: string) => squash(text).toLowerCase().replace(/[.!?;,]+$/u, "");
const count = (text: string, pattern: RegExp) => [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))].length;
const words = (text: string) => text.split(/\s+/u).filter(Boolean).length;

const GARMENT = /\b(?:jackets?|coats?|tees?|t-shirts?|shirts?|blouses?|sweaters?|jumpers?|hoodies?|cardigans?|vests?|dress(?:es)?|skirts?|jeans|trousers|pants|shorts|boots?|shoes?|sneakers?|trainers|sandals?|heels|hats?|caps?|beanies?|scarf|scarves|gloves?|belts?|suits?|uniforms?|cloaks?|robes?|hoods?|aprons?|overalls|leggings|socks|stockings|jumpsuits?|gowns?|blazers?|parkas?|ponchos?|tunics?|kimonos?|headbands?)\b/giu;
const CLOTHES_TALK = /\b(?:outfit|clothes|clothing|wardrobe|dressed|wearing|costume|garments?)\b/iu;
const COMPOSITION_TALK = /\b(?:composition|framing|framed|frame|pose|posed|position|positions|placement|layout|staging|blocking|where (?:she|he|they) (?:stands?|sits?|is|are))\b/iu;
const FRAMING = /\b(?:extreme close-up|close-up|close up|medium shot|wide shot|full figure|full-figure|full-length|head to toe|waist up|waist-up|chest up|chest-up|shoulders up|knees up|from behind|back view|in profile|foreground|background|left third|right third|centred|centered|overhead|eye level|low angle|high angle|(?:small|tiny|large|big) in the (?:frame|picture))\b/giu;
/* A change ABOUT framing or position: only then may framing words go (2026-12-01: a request to keep everything else keeps them). */
const FRAMING_CHANGE = /\b(?:frame|framing|framed|composition|position|move|moves|moved|closer|nearer|wider|tighter|zoom|close-up|close up|wide|from behind|from the front|facing|turn(?:ed)?|profile|left|right|centre|center|centred|centered|foreground|background|crop|cropped|angle|overhead|eye level|waist|chest|shoulders|full figure|head to toe)\b/iu;
/* SIZE IN THE FRAME, by direction: smaller or farther (a person who "looks like a giant"), or bigger and nearer. */
const SIZE_DOWN = /\b(?:giant|giants|huge|enormous|gigantic|towering|too (?:big|large|tall|close)|feet tall|smaller|tinier|farther|further away|more distant|shrink|scale (?:her|him|them|it) down|out of (?:scale|proportion)|disproportionate(?:ly)?|realistically proportioned)\b/iu;
const SIZE_UP = /\b(?:bigger|larger|nearer|too (?:small|tiny|far|distant)|fill (?:more|most) of the (?:frame|picture))\b/iu;
/* Words that already ask for a person small or far away in the picture. */
const SMALL_WORDS = /\b(?:small in the (?:frame|picture)|tiny in the (?:frame|picture)|small and distant|far away|in the distance|distant|small figure|the space around (?:her|him|them) filling most of the (?:picture|frame))\b/giu;
/* Words the filmmaker never asked for that §8k / §8t / §8bz measured being drawn as things. */
const PICTURE_TALK = /\b(?:images?|pictures?|photos?|photographs?|references?|inputs?)\b/giu;
const CAMERA_TALK = /\b(?:cameras?|lens(?:es)?|tripods?|doll(?:y|ies)|cranes?|gimbals?|steadicams?)\b/giu;
const SUBSTRATE = /\b(?:paper|canvas|parchment|vellum|watermarks?|signatures?|borders?|margins?|captions?|lettering|logos?)\b/giu;
/* §8w: a negation injects the word it negates. The standalone forms the drafting rules forbid. */
const PLAIN_NEGATION = /\b(?:not|never|no)\b/giu;
const NEW_ADVISORY_RULES = [...COMPOSITION_RULES, ...MOTION_PROMPT_RULES.filter(rule => rule.code === "camera-equipment")];
const STOP = new Set(["a", "an", "the", "in", "into", "wearing", "wears", "with", "and", "of", "over", "under", "dressed", "her", "his", "their", "its", "she", "he", "they", "is", "are", "on"]);

/** The outfit words of each sentence: from the modifiers before its first garment to its last garment, as written. */
export function directorStillOutfitPhrases(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.;!?])\s+/u)) {
    const tokens = [...sentence.matchAll(/[\p{L}\p{N}'’-]+/gu)];
    const garments = tokens.map((token, index) => (GARMENT.lastIndex = 0, GARMENT.test(token[0])) ? index : -1).filter(index => index >= 0);
    if (!garments.length) continue;
    let start = garments[0];
    while (start > 0 && garments[0] - start < 4 && !STOP.has(tokens[start - 1][0].toLowerCase())) start--;
    const last = tokens[garments.at(-1)!];
    out.push(squash(sentence.slice(tokens[start].index!, last.index! + last[0].length)));
  }
  return out;
}

/** What the exact proposed words break, from the words alone. Each finding is said in the filmmaker's terms. */
export function directorStillProposalChecks(input: { readonly current: string; readonly proposed: string; readonly draft: DirectorStillProposalDraft } & DirectorStillProposalGuidance): string[] {
  const out: string[] = [];
  const { current, proposed } = input;
  const invalid = validatePromptText(proposed, "executable");
  if (invalid) out.push(`the words are not a usable instruction (${invalid})`);
  if (norm(current) === norm(proposed)) out.push("it is the same as the current instruction, so it changes nothing");
  const now = words(current), then = words(proposed);
  if (then > now + Math.max(40, Math.ceil(now * 0.6))) out.push(`it is much longer than the current instruction (${then} words against ${now}), which is not a small edit`);
  /* r15 recheck: the schema has no maxLength (see above), and a word count misses long unbroken text; characters bound it. */
  else if (proposed.length > DIRECTOR_STILL_PROPOSAL_MAX_CHARS(current)) out.push(`it is much longer than the current instruction (${proposed.length} characters against ${current.length}), which is not a small edit`);
  const flat = squash(proposed);
  /* Each keep the draft names: those exact current words stay word for word. */
  for (const row of input.draft.keptWords) {
    if (!row.words) continue;
    if (!squash(current).includes(squash(row.words))) out.push(`it says “${row.keep}” is kept by words that are not in the current instruction (“${row.words}”)`);
    else if (!flat.includes(squash(row.words))) out.push(`it does not keep, word for word, “${row.words}” (you asked to keep ${row.keep})`);
  }
  /* The outfit stays word for word unless a change is about clothes; no garment is added (§8cs, §8ab). */
  const clothesChange = input.changes.some(row => CLOTHES_TALK.test(row) || count(row, GARMENT) > 0);
  if (!clothesChange) {
    for (const phrase of directorStillOutfitPhrases(current)) if (!flat.includes(phrase)) out.push(`it changes or removes the outfit words “${phrase}”, which have to stay word for word`);
    if (count(proposed, GARMENT) > count(current, GARMENT)) out.push("it adds clothing to the words; the clothes come from the people's pictures, and a garment list redraws the framing");
  }
  /* A REQUEST TO CHANGE ONE THING KEEPS THE FRAMING (owner, 2026-12-01). Framing words leave only when a requested change
     is about framing or position, or about size in the frame in the direction that word does not already ask for. */
  const framingChange = input.changes.some(row => FRAMING_CHANGE.test(row)) || (input.request ? FRAMING_CHANGE.test(input.request) : false);
  const sizeDown = input.changes.some(row => SIZE_DOWN.test(row)) || (input.request ? SIZE_DOWN.test(input.request) : false);
  const sizeUp = !sizeDown && (input.changes.some(row => SIZE_UP.test(row)) || (input.request ? SIZE_UP.test(input.request) : false));
  if (!framingChange && !input.keep.some(row => COMPOSITION_TALK.test(row))) {
    const before = new Set([...current.matchAll(FRAMING)].map(match => match[0].toLowerCase())), after = new Set([...proposed.matchAll(FRAMING)].map(match => match[0].toLowerCase()));
    /* Size words are the size check's when the request is about size (a stronger "small and distant in the frame" keeps them). */
    const lost = [...before].filter(term => !after.has(term) && !((sizeDown || sizeUp) && /\bin the (?:frame|picture)$/.test(term)));
    if (lost.length) out.push(`it drops the framing words ${lost.map(term => `“${term}”`).join(", ")}, which no requested change is about; keep them word for word`);
  }
  /* SIZE IN THE FRAME, toward smaller: words that already ask for it stay; the change adds to them. */
  if (sizeDown) {
    /* Kept when at least as many small-or-distant phrases remain ("small and distant in the frame" strengthens "small in the frame"). */
    const was = [...current.matchAll(SMALL_WORDS)].map(match => match[0].toLowerCase()), now = [...proposed.matchAll(SMALL_WORDS)].map(match => match[0].toLowerCase());
    const removed = now.length >= was.length ? [] : [...new Set(was)].filter(phrase => !now.includes(phrase));
    if (removed.length) out.push(`it removes ${removed.map(term => `“${term}”`).join(", ")}, which already asks for the person smaller in the picture; keep those words and add to them`);
  }
  /* A composition keep holds the framing words: none removed, none added (§8cy, §8cs). */
  if (input.keep.some(row => COMPOSITION_TALK.test(row))) {
    const before = new Set([...current.matchAll(FRAMING)].map(match => match[0].toLowerCase())), after = new Set([...proposed.matchAll(FRAMING)].map(match => match[0].toLowerCase()));
    const lost = [...before].filter(term => !after.has(term)), added = [...after].filter(term => !before.has(term));
    if (lost.length) out.push(`it drops the framing words ${lost.map(term => `“${term}”`).join(", ")} although you asked to keep the composition`);
    if (added.length) out.push(`it adds the framing words ${added.map(term => `“${term}”`).join(", ")} although you asked to keep the composition`);
  }
  /* Nothing the measured record shows being drawn as a thing may be added. */
  const more = (pattern: RegExp) => count(proposed, pattern) > count(current, pattern);
  if (more(PICTURE_TALK)) out.push("it adds words about images, pictures or references, which the model draws as framed pictures");
  if (more(CAMERA_TALK)) out.push("it names a camera or camera equipment, which gets drawn into the picture");
  if (more(SUBSTRATE)) out.push("it names what a picture is made on, or text, which gets drawn into the picture");
  for (const rule of NEW_ADVISORY_RULES) {
    const was = locateAdvisories(current, [rule]).length, is = locateAdvisories(proposed, [rule]);
    if (is.length > was) out.push(`it adds “${is.at(-1)!.match}”: ${rule.message}`);
  }
  /* The negation advisory reads phrases ("not visible", "no X"); a plain "not" or "never" passed it (review r15, finding 9),
     though the rules forbid them. Any standalone "not", "never" or "no" the current words did not already have is refused. */
  if (more(PLAIN_NEGATION)) {
    const added = [...new Set([...proposed.matchAll(PLAIN_NEGATION)].map(match => match[0].toLowerCase()))].filter(word => count(proposed, new RegExp(`\\b${word}\\b`, "giu")) > count(current, new RegExp(`\\b${word}\\b`, "giu")));
    out.push(`it adds a negation (${added.map(word => `“${word}”`).join(", ")}): a negated word is drawn, not excluded; say what IS there`);
  }
  return [...new Set(out)];
}

/* ── the meaning check ─────────────────────────────────────────────────────────────────────────────────────────────── */
export const DIRECTOR_STILL_PROPOSAL_VERIFY_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false, required: ["changes", "keeps", "contradictions", "added"],
  properties: {
    changes: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, required: ["asked", "addressed", "how"],
      properties: { asked: { type: "string", maxLength: 160 }, addressed: { type: "boolean" }, how: { type: "string", maxLength: 200 } } } },
    keeps: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, required: ["asked", "kept", "how"],
      properties: { asked: { type: "string", maxLength: 160 }, kept: { type: "boolean" }, how: { type: "string", maxLength: 200 } } } },
    contradictions: { type: "array", maxItems: 6, items: { type: "string", maxLength: 200 } },
    added: { type: "array", maxItems: 6, items: { type: "string", maxLength: 200 } },
  },
});
export interface DirectorStillProposalVerification {
  readonly changes: readonly { readonly asked: string; readonly addressed: boolean; readonly how: string }[];
  readonly keeps: readonly { readonly asked: string; readonly kept: boolean; readonly how: string }[];
  readonly contradictions: readonly string[];
  readonly added: readonly string[];
}
export function directorStillProposalVerifyMessages(input: { readonly current: string; readonly proposed: string } & DirectorStillProposalGuidance) {
  return [
    { role: "system" as const, content: [
      "You check a proposed instruction for an image model against what a filmmaker asked for. You judge the WORDS only: whether the proposed instruction, compared with the current one, makes each requested change and keeps each thing that must stay. You never judge or imagine the picture.",
      "A change is addressed only when the proposed words differ from the current words in a way that asks for it. A keep is kept unless the proposed words drop, change or contradict what carries it.",
      /* Owner's production turn, 2026-12-01: "realistically proportioned to the environment" replaced "small in the frame"
         and was judged to address "she looks like a giant". */
      "A request about a person looking too big, like a giant, or out of scale with the place is about their size in the frame (how much of the picture they fill and how far away they are), not their body's proportions. It is addressed only when the proposed words ask for them smaller or farther away than the current words do; words that only echo the request (\"realistically proportioned\") do not address it, and removing words that already asked for it (\"small in the frame\") makes it worse.",
      "In `added`, list everything the proposed words add that nobody asked for: an object, a person, clothing, text, a reflection, a description of the place or of anyone's appearance. Words about light, shadow, colour, weather and mood that make a requested change are not additions.",
      "For each item, quote or name the proposed words that address or keep it in `how`, or say what is missing.",
      /* r15 live probe: "brighter but keep the lighting exactly as it is" passed with "bright" added; a requested change
         that cannot be made without changing what must stay is the filmmaker's to resolve, never the proposal's. */
      "In `contradictions`, list every requested change that cannot be made without changing something the filmmaker asked to keep exactly (for example, a different light while the light must stay as it is), even if the proposed words try to do both.",
    ].join("\n") },
    { role: "user" as const, content: [
      ...said(input),
      `CURRENT instruction: ${JSON.stringify(input.current)}`,
      `PROPOSED instruction: ${JSON.stringify(input.proposed)}`,
      `REQUESTED CHANGES (one entry each in \`changes\`):\n${input.changes.map(row => `- ${row}`).join("\n") || "- (none)"}`,
      `MUST STAY (one entry each in \`keeps\`):\n${input.keep.map(row => `- ${row}`).join("\n") || "- (none)"}`,
    ].join("\n\n") },
  ];
}
export function parseDirectorStillProposalVerification(raw: string): DirectorStillProposalVerification | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const row = value as Record<string, unknown>;
  if (!row || typeof row !== "object" || !Array.isArray(row.changes) || !Array.isArray(row.keeps) || !Array.isArray(row.contradictions) || !Array.isArray(row.added)) return null;
  const str = (v: unknown, n: number) => typeof v === "string" ? v.slice(0, n) : "";
  const strings = (rows: unknown[]) => rows.filter((item): item is string => typeof item === "string" && !!item.trim()).map(item => item.slice(0, 200)).slice(0, 6);
  return {
    changes: row.changes.filter(item => item && typeof item === "object" && typeof (item as Record<string, unknown>).addressed === "boolean").slice(0, 6)
      .map(item => { const r = item as Record<string, unknown>; return { asked: str(r.asked, 160), addressed: r.addressed as boolean, how: str(r.how, 200) }; }),
    keeps: row.keeps.filter(item => item && typeof item === "object" && typeof (item as Record<string, unknown>).kept === "boolean").slice(0, 6)
      .map(item => { const r = item as Record<string, unknown>; return { asked: str(r.asked, 160), kept: r.kept as boolean, how: str(r.how, 200) }; }),
    contradictions: strings(row.contradictions), added: strings(row.added),
  };
}
/** The meaning check answered every item it was asked about (empty answers are not a pass). */
export function directorStillProposalVerificationComplete(model: DirectorStillProposalVerification, guidance: DirectorStillProposalGuidance): boolean {
  return model.changes.length >= guidance.changes.length && model.keeps.length >= guidance.keep.length;
}
/** The meaning check's failures, in the filmmaker's terms. */
export function directorStillProposalModelFailures(model: DirectorStillProposalVerification): string[] {
  return [...model.changes.filter(row => !row.addressed).map(row => `it does not make this change: ${row.asked}${row.how ? ` (${row.how})` : ""}`),
    ...model.keeps.filter(row => !row.kept).map(row => `it does not keep: ${row.asked}${row.how ? ` (${row.how})` : ""}`),
    ...model.contradictions.map(row => `it contradicts the request: ${row}`),
    ...model.added.map(row => `it adds something nobody asked for: ${row}`)];
}
