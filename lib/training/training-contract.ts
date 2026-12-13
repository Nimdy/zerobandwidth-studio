/**
 * SUBJECT TRAINING, THE PARTS EVERY SIDE READS (issue #181, Phase 2 with the
 * minimal Training Set record of Phase 4). Client-safe and pure: no fetch, no
 * server import.
 *
 * A TRAINING SET is the artist's pick of material of one subject: frames and
 * clips of Lab takes, each hash-bound to the bytes the take's receipt names,
 * and (since 2026-09-29) the subject's OWN Canvas pictures (an upload, the
 * identity source or a reviewed adoption), each copied into the Lab's input
 * store and bound to that copy's re-hashed bytes; every item with caption
 * words the artist typed and a role (train, held out, or dropped with a
 * reason). The subject and its TRIGGER belong to
 * the set. The trigger is the artist's own word, stored as typed and never
 * invented, prepended or appended: a train item whose caption does not carry
 * it is refused (the Cinemagraph precedent, docs/FEATURE_MATRIX.md), never
 * repaired.
 *
 * Captions carry the trigger and what VARIES (world, light, framing, action),
 * never what the subject looks like: text beats the image when they disagree
 * (AGENTS.md "no description beats a wrong description", MEASURED_REFERENCE
 * §8cc E4). The lint below underlines appearance words, substrate words and
 * "a figure" (§8bz). It is ADVICE: nothing is refused on it, because a word
 * list cannot know that "red" names the light and not her hair.
 */

export const TRAINING_TAKE_ITEM_KINDS = ["take-frame", "take-clip", "take-still"] as const;
export type TrainingTakeItemKind = (typeof TRAINING_TAKE_ITEM_KINDS)[number];
/**
 * "character-view" (2026-09-29): one of the subject's own Canvas pictures. The owner's Side and Back
 * of Bandwidth Wisp are the only views of her without human legs (MEASURED_REFERENCE §8cg), and a set
 * could hold only Lab takes ("how do I grow her set").
 */
export const TRAINING_ITEM_KINDS = [...TRAINING_TAKE_ITEM_KINDS, "character-view"] as const;
export type TrainingItemKind = (typeof TRAINING_ITEM_KINDS)[number];

export const TRAINING_ROLES = ["train", "held-out", "dropped"] as const;
export type TrainingRole = (typeof TRAINING_ROLES)[number];

export const TRAINING_TRIGGER_MAX = 64;
export const TRAINING_CAPTION_MAX = 1_000;
export const TRAINING_REASON_MAX = 300;
export const TRAINING_SET_NAME_MAX = 120;

export function isTrainingItemKind(value: unknown): value is TrainingItemKind {
  return typeof value === "string" && (TRAINING_ITEM_KINDS as readonly string[]).includes(value);
}

export function isTrainingRole(value: unknown): value is TrainingRole {
  return typeof value === "string" && (TRAINING_ROLES as readonly string[]).includes(value);
}

/**
 * Why a typed trigger cannot be stored, or null. The trigger is kept exactly as
 * typed: surrounding spaces, a line break or an empty word are refused rather
 * than trimmed, because a stored word that differs from the typed one would be
 * a word nobody chose.
 */
export function trainingTriggerRefusal(trigger: unknown): string | null {
  if (typeof trigger !== "string" || trigger.length === 0) return "Type the trigger word the captions will carry.";
  if (trigger !== trigger.trim()) return "The trigger has spaces around it; type it without them.";
  if (/[\r\n\t]/.test(trigger)) return "The trigger is one line.";
  if (trigger.length > TRAINING_TRIGGER_MAX) return `The trigger is at most ${TRAINING_TRIGGER_MAX} characters.`;
  if (/[[\]{}$]/.test(trigger)) return "The trigger cannot hold [ ] { } or $ (the trainer's config reads them as tags).";
  return null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Does the caption carry the trigger exactly as typed, as a word of its own
 * ("bndwdth stands in the rain", not "bndwdthx")? Case-sensitive: the trainer
 * learns the bytes.
 */
export function captionCarriesTrigger(caption: string, trigger: string): boolean {
  if (!trigger) return false;
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(trigger)}(?=$|[^\\p{L}\\p{N}_])`, "u");
  return pattern.test(caption);
}

/**
 * The caption with one trigger swapped for another, as a word of its own and exactly as typed, everywhere it stands
 * (2026-11-15: Change trigger). Only the old trigger is replaced; nothing is added where it was not.
 */
export function captionWithTrigger(caption: string, from: string, to: string): string {
  if (!from) return caption;
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(from)}(?=$|[^\\p{L}\\p{N}_])`, "gu");
  return caption.replace(pattern, (_match, before: string) => `${before}${to}`);
}

/** Why a caption cannot be stored for a TRAIN item, or null. Held-out and dropped items are not trained on. */
export function trainingCaptionRefusal(caption: unknown, trigger: string, role: TrainingRole): string | null {
  if (typeof caption !== "string") return "A caption is the words the trainer reads with this item.";
  if (caption.length > TRAINING_CAPTION_MAX) return `A caption is at most ${TRAINING_CAPTION_MAX} characters.`;
  if (/[\r\n]/.test(caption)) return "A caption is one line.";
  if (role === "train" && !captionCarriesTrigger(caption, trigger)) {
    return `This caption does not carry the trigger "${trigger}". Type it into the caption yourself; the Cockpit never adds it.`;
  }
  return null;
}

/* ------------------------------------------------------------ the lint */

export type CaptionLintKind =
  | "appearance" | "substrate" | "figure"
  | "equipment" | "lighting-jargon" | "negation" | "relation" | "label"
  | "castform-noun" | "trigger-twice" | "trigger-missing";

export interface CaptionLintFinding {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly kind: CaptionLintKind;
  readonly note: string;
}

/**
 * Words that describe what a subject LOOKS like: the face, hair, skin and body, which are the subject and
 * the pixels carry. Kept as data so it can grow; matched as whole words, case-insensitively. Plain colour
 * words are left out on purpose: "a red neon alley" is the world, which a caption should carry, and an
 * underline that fires on every world word teaches the artist to ignore it. Hair colours are in.
 *
 * WHAT THE SUBJECT WEARS IS NOT HERE (2026-11-12). A caption names what varies, and a subject's outfit
 * varies: left unnamed, the outfit in most of the set is learned as part of the trigger. Bandwidth's first
 * run drew her white dress in every world by step 300 (lib/projects/character-lab-picture-server.ts), and
 * the starter pack's outfit takes already asked for the outfit to be named. Clothing words (jacket, dress,
 * wearing, boots…) are therefore no longer underlined in a training caption, and the caption writer names
 * the outfit in a few plain words.
 */
export const CAPTION_APPEARANCE_WORDS: readonly string[] = Object.freeze([
  "hair", "haired", "hairstyle", "bangs", "fringe", "ponytail", "braid", "braids", "bun", "curls", "curly",
  "wavy", "bald", "beard", "bearded", "moustache", "mustache", "stubble", "eyes", "eyed", "eyebrows", "lashes",
  "lips", "skin", "skinned", "freckles", "freckled", "complexion", "tan", "tanned", "pale", "face", "jaw",
  "cheekbones", "nose", "tall", "slender", "slim", "muscular", "curvy", "petite", "stocky",
  "elderly", "teenage", "beautiful", "handsome", "pretty", "cute", "attractive",
  "tattoo", "tattoos", "piercing", "makeup", "lipstick", "emblem", "logo",
  "blonde", "blond", "brunette", "redhead", "ginger", "auburn", "light-skinned", "dark-skinned",
]);

/** A medium's SUBSTRATE is drawn as a thing (§8bz: "on toned paper" put a sheet of paper around 4 of 35 stills). */
export const CAPTION_SUBSTRATE_WORDS: readonly string[] = Object.freeze([
  "paper", "toned paper", "canvas", "parchment", "sketchbook", "sketch book", "cardboard", "vellum",
]);

/** "a figure" drew a flat white figure-shaped hole (§8bz). Name the kind of being instead. */
export const CAPTION_FIGURE_PHRASES: readonly string[] = Object.freeze(["a figure", "the figure", "figures", "silhouette"]);

/** Camera equipment is drawn as a thing: "Locked-off tripod shot." drew a tripod into the room (AGENTS.md). */
export const CAPTION_EQUIPMENT_WORDS: readonly string[] = Object.freeze([
  "tripod", "tripods", "dolly", "crane", "gimbal", "steadicam", "slider", "jib", "camera rig", "boom mic", "light stand", "softbox", "c-stand",
]);

/** Lighting jargon becomes objects: "amber key on his face" drew a gold key in his mouth (the lighting-jargon memory). */
export const CAPTION_LIGHTING_JARGON: readonly string[] = Object.freeze([
  "key", "key light", "fill light", "rim light", "kicker", "hair light", "low-key", "high-key", "practicals", "bounce card", "gel", "gels", "beauty dish",
]);

/** A negation injects the word it negates: "No hands are in shot" put hands in the shot (MEASURED_REFERENCE §8w). */
export const CAPTION_NEGATIONS: readonly string[] = Object.freeze([
  "no", "not", "without", "never", "none", "nobody", "nothing", "don't", "doesn't", "isn't", "aren't", "cannot", "can't", "won't",
]);

/** A relational destination is drawn, not resolved: "what stands above the opening frame" drew a man in the ceiling (§8bo). */
export const CAPTION_RELATIONS: readonly RegExp[] = Object.freeze([
  /\bwhat(?:ever)? (?:stands|lies|is|was|waits|hides) (?:above|below|beyond|behind|under|past)\b/giu,
  /\bwhere (?:he|she|they|it) (?:was|were|is|are) (?:looking|facing|pointing)\b/giu,
]);

/** Words that name text on screen: a label in a prompt becomes an on-screen caption (the prompt-text-leak memory). */
export const CAPTION_LABEL_WORDS: readonly string[] = Object.freeze([
  "caption", "captions", "subtitle", "subtitles", "title card", "labeled", "labelled", "the words", "that says", "that reads", "text reading", "sign reading",
]);
/** Quoted text: whatever is in quotes is likely to be drawn as lettering. */
const CAPTION_QUOTED = /["\u201c][^"\u201d]{1,120}["\u201d]/gu;

const LINT_NOTES: Readonly<Record<CaptionLintKind, string>> = Object.freeze({
  appearance: "Describes the subject's face, hair, skin or body. The picture already shows it, and a word that disagrees with it wins (AGENTS.md). Leave those to the pixels; what the subject wears may be named.",
  substrate: "A medium's substrate is drawn as a thing: \"on toned paper\" put a sheet of paper in the frame (MEASURED_REFERENCE §8bz).",
  figure: "\"a figure\" drew a flat figure-shaped hole (MEASURED_REFERENCE §8bz). Name the kind of being instead (\"a being of light\").",
  equipment: "Camera equipment is drawn as a thing: a tripod shot drew a tripod into the room (AGENTS.md). Describe the framing instead.",
  "lighting-jargon": "Lighting jargon becomes an object: \"amber key on his face\" drew a gold key in his mouth. Name the light as it looks (\"lit by the cold blue light of the screens\").",
  negation: "A negation injects the word it negates: \"No hands are in shot\" put hands in the shot (MEASURED_REFERENCE §8w). Say what is there.",
  relation: "A relational destination is drawn, not resolved: \"what stands above\" drew a man in the ceiling (MEASURED_REFERENCE §8bo). Name what is actually there.",
  label: "Quoted or labelled text tends to be drawn as lettering on screen (a label in a prompt became a caption). Leave text out unless it belongs in the picture.",
  "castform-noun": "Names a stranger where the trigger should stand: this item then teaches that phrase too. Put the trigger where the person is named.",
  "trigger-twice": "The trigger appears more than once; every caption carries it once, where the subject is named.",
  "trigger-missing": "The trigger is not in these words. A train item cannot be kept without it (it is refused, never added); a held-out one will not test it.",
});

export interface CaptionLintOptions {
  /** The subject's cast form ("a woman"), to find it standing where the trigger should. */
  readonly castForm?: string | null;
}

function lintMatches(caption: string, phrases: readonly string[], kind: CaptionLintKind): CaptionLintFinding[] {
  const found: CaptionLintFinding[] = [];
  for (const phrase of phrases) {
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_-])(${escapeRegExp(phrase)})(?=$|[^\\p{L}\\p{N}_-])`, "giu");
    for (const match of caption.matchAll(pattern)) {
      const start = (match.index ?? 0) + match[1].length;
      found.push({ start, end: start + match[2].length, text: match[2], kind, note: LINT_NOTES[kind] });
    }
  }
  return found;
}

function lintPatterns(caption: string, patterns: readonly RegExp[], kind: CaptionLintKind): CaptionLintFinding[] {
  const found: CaptionLintFinding[] = [];
  for (const pattern of patterns) {
    for (const match of caption.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))) {
      const start = match.index ?? 0;
      found.push({ start, end: start + match[0].length, text: match[0], kind, note: LINT_NOTES[kind] });
    }
  }
  return found;
}

/** The cast form standing in the caption: the whole phrase, or its head noun with any article before it ("A woman", "the woman"). */
function castFormFindings(caption: string, castForm: string | null | undefined): CaptionLintFinding[] {
  const form = (castForm ?? "").trim();
  if (!form) return [];
  const head = form.split(/\s+/).pop() ?? "";
  if (!head || head.length < 3) return [];
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_-])((?:(?:a|an|the|this|that)\\s+)?${escapeRegExp(head)})(?=$|[^\\p{L}\\p{N}_-])`, "giu");
  return [...caption.matchAll(pattern)].map((match) => {
    const start = (match.index ?? 0) + match[1].length;
    return { start, end: start + match[2].length, text: match[2], kind: "castform-noun" as const, note: LINT_NOTES["castform-noun"] };
  });
}

function triggerFindings(caption: string, trigger: string): CaptionLintFinding[] {
  if (!trigger) return [];
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])(${escapeRegExp(trigger)})(?=$|[^\\p{L}\\p{N}_])`, "gu");
  const hits = [...caption.matchAll(pattern)].map((match) => (match.index ?? 0) + match[1].length);
  if (hits.length === 0) return [{ start: 0, end: 0, text: "", kind: "trigger-missing", note: LINT_NOTES["trigger-missing"] }];
  return hits.slice(1).map((start) => ({ start, end: start + trigger.length, text: trigger, kind: "trigger-twice" as const, note: LINT_NOTES["trigger-twice"] }));
}

/**
 * The advisory underline for one caption, in reading order, the trigger
 * itself excluded (a trigger that happens to be a listed word is the artist's
 * word, not a description): appearance, substrate and figure words, camera
 * equipment, lighting jargon, negations, relational destinations, labels and
 * quoted text, the subject's cast form standing where the trigger should
 * (given `castForm`), and the trigger missing or doubled. Overlaps keep the
 * longer match. Never a refusal, and it never changes a word.
 */
export function lintTrainingCaption(caption: string, trigger = "", options: CaptionLintOptions = {}): readonly CaptionLintFinding[] {
  if (typeof caption !== "string" || caption.length === 0) return Object.freeze([]);
  const all = [
    ...lintMatches(caption, CAPTION_FIGURE_PHRASES, "figure"),
    ...lintMatches(caption, CAPTION_SUBSTRATE_WORDS, "substrate"),
    ...lintMatches(caption, CAPTION_APPEARANCE_WORDS, "appearance"),
    ...lintMatches(caption, CAPTION_EQUIPMENT_WORDS, "equipment"),
    ...lintMatches(caption, CAPTION_LIGHTING_JARGON, "lighting-jargon"),
    ...lintMatches(caption, CAPTION_NEGATIONS, "negation"),
    ...lintPatterns(caption, CAPTION_RELATIONS, "relation"),
    ...lintMatches(caption, CAPTION_LABEL_WORDS, "label"),
    ...lintPatterns(caption, [CAPTION_QUOTED], "label"),
    ...castFormFindings(caption, options.castForm),
  ].filter((finding) => !trigger || finding.text.toLowerCase() !== trigger.toLowerCase())
    .sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const kept: CaptionLintFinding[] = [];
  for (const finding of all) {
    const last = kept[kept.length - 1];
    if (last && finding.start < last.end) continue;
    kept.push(finding);
  }
  // The trigger's own findings stand apart: a missing trigger has no span, a doubled one is the artist's word.
  return Object.freeze([...kept, ...triggerFindings(caption, trigger)].sort((a, b) => a.start - b.start));
}

/* ------------------------------------------------------------ what the views carry */

export interface TrainingItemSource {
  /** The Lab Run whose take (or picture) the bytes came from. */
  readonly runId: string;
  /** The take's (or picture's) own SHA-256, as its receipt records it and as it was re-hashed when the item was added. */
  readonly takeSha256: string;
  /** For a frame: its index in the take, and the frame's presentation time. */
  readonly frame?: number;
  readonly ptsSeconds?: number | null;
  /** For a frame: the Lab input the frame was saved as (lab_input_origins). */
  readonly inputSha256?: string;
  readonly width: number | null;
  readonly height: number | null;
  /** For a clip: its frame count and rate, as ffprobe read them. */
  readonly frames?: number | null;
  readonly fps?: number | null;
  /** The take's bound words, for the artist to read beside the caption; never copied into it. */
  readonly takePrompt?: string;
  /** Where the bound bytes were read from (the saved frame in the Lab's input store, or the take's own file), for a thumbnail. */
  readonly ref?: { readonly filename: string; readonly subfolder: string; readonly type: "output" | "input" };
}

/** The views a character-view item can hold, and why each counts as the character's own. */
/** "look": one of the character's Look Plans' own pictures, named by `lookId` (2026-09-29): other outfits are what a set needs most. */
export const TRAINING_CHARACTER_VIEWS = ["headshot", "front", "body", "side", "back", "look"] as const;
export type TrainingCharacterView = (typeof TRAINING_CHARACTER_VIEWS)[number];
export type TrainingCharacterViewAuthority = "identity-source" | "reviewed-adoption" | "upload";

/**
 * Where a character-view item's bytes came from: one of the subject's Canvas pictures as it was when
 * added, copied into the Lab's content-addressed input store so the item survives the view being
 * replaced or the character retired. Deliberately no `runId` key: lib/lab/lab-delete-server.ts counts
 * `$.source.runId` in Training Run manifests as a Lab Run.
 */
export interface TrainingCharacterViewSource {
  readonly characterId: string;
  readonly view: TrainingCharacterView;
  /** For a look: which Look Plan, and its name as it was when added. */
  readonly lookId?: string;
  readonly lookName?: string;
  readonly authority: TrainingCharacterViewAuthority;
  /** The Canvas file it was copied from, as it was when added. */
  readonly canvasRef: { readonly filename: string; readonly subfolder: string; readonly type: "output" | "input" };
  /** The digest the character's record holds (identity source, reviewed adoption); null for an upload, which records none. */
  readonly recordedSha256: string | null;
  /** The copy the trainer reads, in the Lab's input store: its SHA-256 is the item's bytesSha256. */
  readonly inputSha256: string;
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: "output" | "input" };
  readonly width: number | null;
  readonly height: number | null;
}

/* ------------------------------------------------------------ the Studio's additions (B9, B10) */

export const TRAINING_WHY_MAX = 200;
export const TRAINING_BRIEF_JUDGING_MAX = 4;
export const TRAINING_BRIEF_LOOK_MAX = 4;
export const TRAINING_BRIEF_BEFORE_MAX = 16;
export const TRAINING_ANGLES = ["front", "three-quarter-left", "three-quarter-right", "profile-left", "profile-right", "back"] as const;
export const TRAINING_FRAMINGS = ["close", "chest", "waist", "knees", "full", "wide"] as const;
export const TRAINING_LIGHT_TAGS_MAX = 8;

/** A coverage tag, and who set it: the owner's click, or an instrument's proposal the owner has not confirmed. */
export interface TrainingTagValue<T extends string> {
  readonly value: T;
  readonly by: "owner" | "instrument";
}

/** The artist's coverage tags for one item. None of them is in the dataset digest or in a caption. */
export interface TrainingItemTags {
  readonly angle?: TrainingTagValue<(typeof TRAINING_ANGLES)[number]>;
  readonly framing?: TrainingTagValue<(typeof TRAINING_FRAMINGS)[number]>;
  readonly light?: readonly string[];
  readonly worldLabel?: string;
}

/**
 * Where an item's bytes came from, back to the Lab Run that drew the world:
 * each Run's image input followed to the take it was saved from
 * (lab_input_origins), and each Run's seed as its receipt bound it. Derived
 * ONCE, when the item is added, and never changed; in neither the digest nor
 * a caption.
 */
export interface TrainingItemLineage {
  readonly rootRunId: string;
  readonly rootPrompt: string;
  /** Root first; the item's own take last. */
  readonly chain: readonly {
    readonly runId: string;
    readonly mode: string;
    readonly packageId: string;
    /** The seed the Run's receipt bound (its workflow-package source), or null when the receipt could not be read. */
    readonly seed: number | null;
    /** The frame of this Run the next Run's image 1 was saved from. */
    readonly frameToNext?: number;
  }[];
  readonly kleinInChain: boolean;
  /** ltx-drawn: LTX drew the world from words alone, and nothing was edited in; ltx-carried: LTX moved a picture something else made (a klein edit, an upload, a reference); unknown: the chain could not be read to its root. */
  readonly madeBy: "ltx-carried" | "ltx-drawn" | "unknown";
  readonly derivedAt: string;
}

export interface TrainingBriefCell {
  readonly prompt: string;
  readonly label: string;
  readonly source: string;
}

/** The Brief: the artist's judging words and seeds, the look target and the before reel. Not part of the dataset digest. */
export interface TrainingBrief {
  readonly judging: readonly TrainingBriefCell[];
  readonly seeds: readonly [number, number];
  readonly lookTargetRunIds: readonly string[];
  readonly beforeReelRunIds: readonly string[];
  readonly updatedAt: string;
}

const RUN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Read an item's coverage tags from a request, or say why not. Unknown keys are refused by name. */
export function parseTrainingTags(value: unknown): { readonly tags: TrainingItemTags | null; readonly refusal: string | null } {
  if (value === null) return { tags: Object.freeze({}), refusal: null };
  if (!plainObject(value)) return { tags: null, refusal: "tags is an object: angle, framing, light, worldLabel." };
  const unknown = Object.keys(value).filter((key) => !["angle", "framing", "light", "worldLabel"].includes(key));
  if (unknown.length) return { tags: null, refusal: `An item has no tag called ${unknown.join(", ")}.` };
  const out: { angle?: TrainingItemTags["angle"]; framing?: TrainingItemTags["framing"]; light?: string[]; worldLabel?: string } = {};
  for (const [key, allowed] of [["angle", TRAINING_ANGLES], ["framing", TRAINING_FRAMINGS]] as const) {
    const tag = value[key];
    if (tag === undefined || tag === null) continue;
    if (!plainObject(tag) || typeof tag.value !== "string" || !(allowed as readonly string[]).includes(tag.value) || (tag.by !== "owner" && tag.by !== "instrument")) {
      return { tags: null, refusal: `${key} is { value: ${allowed.join(" | ")}, by: owner | instrument }.` };
    }
    (out as Record<string, unknown>)[key] = Object.freeze({ value: tag.value, by: tag.by });
  }
  if (value.light !== undefined && value.light !== null) {
    if (!Array.isArray(value.light) || value.light.length > TRAINING_LIGHT_TAGS_MAX
      || value.light.some((entry) => typeof entry !== "string" || entry.trim() !== entry || entry.length === 0 || entry.length > 24)) {
      return { tags: null, refusal: `light is at most ${TRAINING_LIGHT_TAGS_MAX} words of at most 24 characters each.` };
    }
    out.light = [...new Set(value.light as string[])];
  }
  if (value.worldLabel !== undefined && value.worldLabel !== null) {
    if (typeof value.worldLabel !== "string" || value.worldLabel.length > 40 || /[\r\n]/.test(value.worldLabel)) return { tags: null, refusal: "worldLabel is one line of at most 40 characters." };
    out.worldLabel = value.worldLabel;
  }
  return { tags: Object.freeze(out), refusal: null };
}

/** Read an item's why: one line of at most 200 characters, or null to clear it. */
export function parseTrainingWhy(value: unknown): { readonly why: string | null; readonly refusal: string | null } {
  if (value === null) return { why: null, refusal: null };
  if (typeof value !== "string" || value.length > TRAINING_WHY_MAX || /[\r\n]/.test(value)) {
    return { why: null, refusal: `A why is one line of at most ${TRAINING_WHY_MAX} characters.` };
  }
  return { why: value.trim() ? value : null, refusal: null };
}

/**
 * Read a Brief from a request, or say why not: at most 4 judging cells of
 * words the artist typed or copied from a take (stored as sent: the Brief
 * checks nothing about the trigger, the Start does), two fixed seeds, at most
 * 4 look-target takes and 16 before-reel takes, by Lab Run id.
 */
export function parseTrainingBrief(value: unknown, now: Date = new Date()): { readonly brief: TrainingBrief | null; readonly refusal: string | null } {
  if (!plainObject(value)) return { brief: null, refusal: "brief is an object: judging, seeds, lookTargetRunIds, beforeReelRunIds." };
  const unknown = Object.keys(value).filter((key) => !["judging", "seeds", "lookTargetRunIds", "beforeReelRunIds"].includes(key));
  if (unknown.length) return { brief: null, refusal: `A brief has no field called ${unknown.join(", ")}.` };
  const judging = value.judging ?? [];
  if (!Array.isArray(judging) || judging.length > TRAINING_BRIEF_JUDGING_MAX) return { brief: null, refusal: `At most ${TRAINING_BRIEF_JUDGING_MAX} judging cells.` };
  const cells: TrainingBriefCell[] = [];
  for (const [index, cell] of judging.entries()) {
    if (!plainObject(cell) || typeof cell.prompt !== "string" || cell.prompt.length > TRAINING_CAPTION_MAX) {
      return { brief: null, refusal: `Judging cell ${index + 1}: words of at most ${TRAINING_CAPTION_MAX} characters.` };
    }
    const label = typeof cell.label === "string" ? cell.label : "";
    if (label.length > 40 || /[\r\n]/.test(label)) return { brief: null, refusal: `Judging cell ${index + 1}: a label is one line of at most 40 characters.` };
    const source = typeof cell.source === "string" ? cell.source : "typed";
    if (source !== "typed" && !(source.startsWith("from-take:") && RUN_UUID.test(source.slice("from-take:".length))) && !(source.startsWith("suggested:") && RUN_UUID.test(source.slice("suggested:".length)))) {
      return { brief: null, refusal: `Judging cell ${index + 1}: its source is "typed", "from-take:<Lab Run id>" or "suggested:<Lab text run id>".` };
    }
    cells.push(Object.freeze({ prompt: cell.prompt, label, source }));
  }
  const seeds = value.seeds ?? [424242, 77];
  if (!Array.isArray(seeds) || seeds.length !== 2 || seeds.some((seed) => typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2 ** 32 - 1)) {
    return { brief: null, refusal: "seeds are two whole numbers from 0 to 4294967295." };
  }
  const ids = (key: "lookTargetRunIds" | "beforeReelRunIds", max: number): string[] | string => {
    const list = value[key] ?? [];
    if (!Array.isArray(list) || list.length > max || list.some((id) => typeof id !== "string" || !RUN_UUID.test(id))) return `${key} is at most ${max} Lab Run ids.`;
    return [...new Set(list as string[])];
  };
  const look = ids("lookTargetRunIds", TRAINING_BRIEF_LOOK_MAX);
  if (typeof look === "string") return { brief: null, refusal: look };
  const before = ids("beforeReelRunIds", TRAINING_BRIEF_BEFORE_MAX);
  if (typeof before === "string") return { brief: null, refusal: before };
  return {
    brief: Object.freeze({
      judging: Object.freeze(cells),
      seeds: Object.freeze([seeds[0], seeds[1]]) as unknown as readonly [number, number],
      lookTargetRunIds: Object.freeze(look),
      beforeReelRunIds: Object.freeze(before),
      updatedAt: now.toISOString(),
    }),
    refusal: null,
  };
}

interface TrainingItemViewBase {
  readonly itemId: string;
  readonly position: number;
  /** The bytes the trainer will read, by their SHA-256. */
  readonly bytesSha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly caption: string;
  readonly role: TrainingRole;
  readonly droppedReason: string | null;
  readonly lint: readonly CaptionLintFinding[];
  /** The artist's why (at most 200 characters), coverage tags and the item's lineage: none in the digest. */
  readonly why: string | null;
  readonly tags: TrainingItemTags;
  readonly lineage: TrainingItemLineage | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** An item, its source typed by its kind: a Lab take's, or a Canvas picture's (which has no Lab Run and no lineage). */
export type TrainingItemView =
  | (TrainingItemViewBase & { readonly kind: TrainingTakeItemKind; readonly source: TrainingItemSource })
  | (TrainingItemViewBase & { readonly kind: "character-view"; readonly source: TrainingCharacterViewSource });

export function isCharacterViewItem<T extends { readonly kind: TrainingItemKind }>(item: T): item is Extract<T, { readonly kind: "character-view" }> {
  return item.kind === "character-view";
}

export interface TrainingSetSummary {
  readonly setId: string;
  readonly name: string;
  readonly subjectKind: "character";
  readonly subjectId: string;
  readonly subjectName: string;
  readonly trigger: string;
  /** The dataset hash: the digest of the set's canonical snapshot (subject, trigger, every item's bytes, caption and role, in order). */
  readonly digest: string;
  readonly counts: Readonly<Record<TrainingRole, number>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TrainingSetView extends TrainingSetSummary {
  readonly items: readonly TrainingItemView[];
  readonly brief: TrainingBrief | null;
}

interface TrainingManifestItemBase {
  readonly position: number;
  readonly bytesSha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly caption: string;
  readonly role: TrainingRole;
  readonly droppedReason: string | null;
}

/** One item as a Training Run froze it at enqueue: the manifest the dataset digest is taken over. */
export type TrainingManifestItem =
  | (TrainingManifestItemBase & { readonly kind: TrainingTakeItemKind; readonly source: TrainingItemSource })
  | (TrainingManifestItemBase & { readonly kind: "character-view"; readonly source: TrainingCharacterViewSource });

export interface TrainingSetSnapshot {
  readonly version: 1;
  readonly setId: string;
  readonly subjectKind: "character";
  readonly subjectId: string;
  readonly subjectName: string;
  readonly trigger: string;
  readonly items: readonly TrainingManifestItem[];
}

/* ------------------------------------------------------------ runs */

export type TrainingRunStatus = "queued" | "running" | "stopping" | "stopped" | "succeeded" | "failed";

export type TrainingStopMode = "checkpoint" | "now";

/** What the queue row and the Training panel show while a run is live, from the supervisor's progress file. */
export interface TrainingProgressView {
  readonly phase: string;
  readonly step: number;
  readonly maxSteps: number;
  readonly startStep: number | null;
  readonly loadS: number | null;
  readonly sPerStepMedian: number | null;
  readonly checkpoints: readonly { readonly step: number | null; readonly file: string; readonly complete: boolean }[];
  readonly memory: {
    readonly availableGiB: number | null;
    readonly minGiB: number | null;
    readonly startGiB: number | null;
    readonly poolDropGiB: number | null;
  };
  readonly stopRequest: { readonly mode: TrainingStopMode } | null;
  readonly updatedAt: string | null;
}

/** "Training Bandwidth · step 120 of 1000", the words the queue row and the heavy slot carry. */
export function trainingProgressLabel(subjectName: string, progress: Pick<TrainingProgressView, "step" | "maxSteps" | "phase"> | null, status?: string): string {
  const subject = subjectName.trim() || "a subject";
  if (!progress) return `Training ${subject} · ${status === "queued" ? "queued" : "starting"}`;
  if (progress.phase === "loading" || progress.phase === "starting") return `Training ${subject} · loading the model`;
  return `Training ${subject} · step ${progress.step} of ${progress.maxSteps}`;
}
