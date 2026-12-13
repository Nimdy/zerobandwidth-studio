/**
 * DIRECTION A / B / C (#167): the design decision before anything is generated.
 *
 * The owner's bar is `public/sample-storypack/current-between-us/option a.jpg`,
 * `option b.jpg` and `option c.jpg`: three whole designs, each with a title
 * and logline, a structure, the cast, four key frames, an emotion arc timed to
 * the song and a palette with roles. The Director writes them from the Project
 * Bible in two steps: one call proposes three structures that genuinely
 * differ, then one call per structure expands it into a whole option. The
 * artist chooses one, and choosing writes the treatment card and the look
 * contract every later step already reads.
 *
 * Client-safe: no server imports.
 */
import type {
  StoryboardBoardV1,
  StoryboardDirectionBeatV1,
  StoryboardDirectionFrameV1,
  StoryboardDirectionLetter,
  StoryboardDirectionOptionV1,
  StoryboardDirectionWorldV1,
  StoryboardTreatmentCardColourV1,
} from "./storyboard-board-types";
import { STORYBOARD_DIRECTION_LETTERS, storyboardBoardStyleContract } from "./storyboard-board-types";
import { projectBibleNormalized } from "./project-bible";

export const DIRECTION_FRAME_COUNT = 4;
export const DIRECTION_MAX_BEATS = 12;
export const DIRECTION_MAX_COLOURS = 6;
export const DIRECTION_MAX_CAST = 6;
export const DIRECTION_NOTE_MAX_CHARS = 1_000;

export const DIRECTIONS_PROGRESS_STEPS = ["structures", "A", "B", "C"] as const;
export type DirectionsProgressStepId = (typeof DIRECTIONS_PROGRESS_STEPS)[number];

export interface DirectionsProgressStepV1 {
  readonly id: DirectionsProgressStepId;
  readonly status: "waiting" | "writing" | "done" | "failed";
  readonly attempt: number;
  /** Streamed pieces of answer, about one token each; 0 while the brain reads the prompt. */
  readonly pieces: number;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

/** The writing pass as it runs (lib/projects/directions-progress.ts keeps it). */
export interface DirectionsProgressV1 {
  readonly version: 1;
  readonly projectId: string;
  /** "lost" is read, never written: a writing checkpoint whose writer stopped beating. */
  readonly status: "writing" | "done" | "failed" | "lost";
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
  readonly steps: readonly DirectionsProgressStepV1[];
  readonly error: string | null;
}

/** The refusal every gated step gives before a direction is chosen. */
export const DIRECTION_REQUIRED_MESSAGE =
  "Choose a direction first (A, B or C): the people, the board and every picture are made inside it.";

export interface DirectionDrop {
  readonly what: string;
  readonly reason: string;
}

export interface DirectionStructure {
  readonly letter: StoryboardDirectionLetter;
  readonly title: string;
  readonly logline: string;
  readonly structure: { readonly name: string; readonly meaning: string };
}

function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/**
 * The three structures, or null. Exactly three with a title, a logline and a
 * structure name each, and three different structure names: three options
 * that tell the piece the same way are one option.
 */
export function parseDirectionStructures(raw: unknown): { readonly structures: readonly DirectionStructure[]; readonly thinking: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const list = Array.isArray(value.directions) ? value.directions : [];
  const structures: DirectionStructure[] = [];
  const names = new Set<string>();
  for (const entry of list) {
    if (structures.length >= STORYBOARD_DIRECTION_LETTERS.length) break;
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const structure = (e.structure && typeof e.structure === "object" ? e.structure : {}) as Record<string, unknown>;
    const title = line(e.title, 80);
    const logline = line(e.logline, 240);
    const name = line(structure.name ?? e.structureName, 60);
    const meaning = line(structure.meaning ?? e.structureMeaning, 240);
    const key = projectBibleNormalized(name);
    if (!title || !logline || !name || names.has(key)) continue;
    names.add(key);
    structures.push({ letter: STORYBOARD_DIRECTION_LETTERS[structures.length], title, logline, structure: { name, meaning } });
  }
  if (structures.length < STORYBOARD_DIRECTION_LETTERS.length) return null;
  return { structures, thinking: line(value.thinking, 900) };
}

const HEX = /^#?([0-9a-f]{6})$/i;

/**
 * One whole option, or null when a required part is missing: the world, at
 * least one palette colour with a role, at least one arc movement, and four
 * key frames. A cast name the Bible does not name is dropped, and a form the
 * Bible never gives that character is dropped to null; the drops say why.
 */
export function parseDirectionOption(
  raw: unknown,
  base: DirectionStructure & { readonly id: string },
  bounds: {
    readonly targetSeconds: number | null;
    /** Every character the Bible names, with the forms it gives each. */
    readonly characters: readonly { readonly name: string; readonly forms: readonly string[] }[];
  },
): { readonly option: StoryboardDirectionOptionV1; readonly dropped: readonly DirectionDrop[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const dropped: DirectionDrop[] = [];
  const known = new Map(bounds.characters.map((c) => [projectBibleNormalized(c.name), c]));

  const cast: { name: string; form: string | null }[] = [];
  for (const entry of Array.isArray(value.cast) ? value.cast : []) {
    const e = (typeof entry === "string" ? { name: entry } : entry) as Record<string, unknown> | null;
    const name = line(e?.name, 80);
    if (!name) continue;
    const character = known.get(projectBibleNormalized(name));
    if (!character) { dropped.push({ what: `cast ${name}`, reason: "the Bible does not name this character" }); continue; }
    const form = line(e?.form, 60);
    /* One form, as the Bible words it or a shorter part of it ("wisp" of "masculine wisp"); never a list of forms, never more than the Bible says. */
    const wanted = projectBibleNormalized(form);
    const stated = form !== "" && !/[,/&]| and /.test(wanted) && character.forms.some((f) => ` ${projectBibleNormalized(f)} `.includes(` ${wanted} `));
    if (form && !stated) dropped.push({ what: `${character.name}'s form ${form}`, reason: "the Bible gives this character no such form" });
    if (cast.some((c) => c.name === character.name && c.form === (stated ? form : null))) continue;
    if (cast.length >= DIRECTION_MAX_CAST) { dropped.push({ what: `cast ${name}`, reason: `past the limit of ${DIRECTION_MAX_CAST}` }); continue; }
    cast.push({ name: character.name, form: stated ? form : null });
  }

  const w = (value.world && typeof value.world === "object" ? value.world : {}) as Record<string, unknown>;
  const world: StoryboardDirectionWorldV1 = {
    world: line(w.world, 1_000),
    staging: line(w.staging, 1_000),
    light: line(w.light, 1_000),
    filmLook: line(w.filmLook ?? w.film_look, 1_000),
    tags: line(Array.isArray(w.tags) ? w.tags.join(", ") : w.tags, 300),
  };

  const seen = new Set<string>();
  const palette: StoryboardTreatmentCardColourV1[] = [];
  for (const entry of Array.isArray(value.palette) ? value.palette : []) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const match = typeof e.hex === "string" ? HEX.exec(e.hex.trim()) : null;
    const role = line(e.role, 100);
    if (!match || !role) continue;
    const hex = `#${match[1].toLowerCase()}`;
    if (seen.has(hex) || palette.length >= DIRECTION_MAX_COLOURS) continue;
    seen.add(hex);
    palette.push({ hex, role });
  }

  const end = bounds.targetSeconds !== null && bounds.targetSeconds > 0 ? bounds.targetSeconds : null;
  const arc: StoryboardDirectionBeatV1[] = [];
  for (const entry of Array.isArray(value.arc) ? value.arc : []) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const movement = line(e.movement, 80);
    const emotion = line(e.emotion, 120);
    if (!movement || !emotion || arc.length >= DIRECTION_MAX_BEATS) continue;
    let seconds = typeof e.seconds === "number" && Number.isFinite(e.seconds) && e.seconds >= 0 ? Math.round(e.seconds * 10) / 10 : null;
    if (seconds !== null && end !== null && seconds > end) {
      dropped.push({ what: `the time of ${movement}`, reason: `${seconds} seconds is after the piece ends at ${Math.round(end)}` });
      seconds = null;
    }
    const intensity = typeof e.intensity === "number" && Number.isFinite(e.intensity) ? Math.round(Math.min(10, Math.max(0, e.intensity)) * 10) / 10 : null;
    /* The colour that carries a movement is one of the option's own palette, or none. */
    const match = typeof e.colour === "string" ? HEX.exec(e.colour.trim()) : typeof e.hex === "string" ? HEX.exec(e.hex.trim()) : null;
    const hex = match ? `#${match[1].toLowerCase()}` : null;
    if (hex && !palette.some((colour) => colour.hex === hex)) dropped.push({ what: `the colour of ${movement}`, reason: `${hex} is not in this direction's palette` });
    arc.push({ movement, emotion, seconds, intensity, hex: hex && palette.some((colour) => colour.hex === hex) ? hex : null });
  }

  /* The form each named character is drawn as: the one this option casts it in, else the Bible's only one. */
  const drawnAs = bounds.characters.map((character) => {
    const castForms = [...new Set(cast.filter((member) => member.name === character.name && member.form).map((member) => member.form!))];
    return { name: character.name, form: castForms.length === 1 ? castForms[0] : castForms.length === 0 && character.forms.length === 1 ? character.forms[0] : null };
  });
  const frames: StoryboardDirectionFrameV1[] = [];
  for (const entry of Array.isArray(value.frames) ? value.frames : []) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const title = line(e.title, 60);
    const where = `frame ${frames.length + 1}`;
    /* The title is a label; with no subject it is also what the model reads, so its names are read as a subject. */
    const subject = line(e.subject, 160) || (title && namesIn(title, drawnAs).length > 0 ? title : "");
    const picture = line(e.picture, 900);
    if (title && picture && frames.length < DIRECTION_FRAME_COUNT) {
      const wordedSubject = subject ? withFormsForNames(subject, `${where}'s subject`, drawnAs, dropped) : "";
      frames.push({ title, ...(wordedSubject ? { subject: wordedSubject.slice(0, 160) } : {}), picture: withFormsForNames(picture, `${where}'s picture`, drawnAs, dropped).slice(0, 900), conceptId: null });
    }
  }

  if (!world.world || !world.filmLook || palette.length === 0 || arc.length === 0 || frames.length < DIRECTION_FRAME_COUNT) return null;
  return {
    option: {
      id: base.id,
      letter: base.letter,
      title: base.title,
      logline: base.logline,
      structure: base.structure,
      cast,
      world,
      palette,
      arc,
      frames,
      thinking: line(value.thinking, 900),
    },
    dropped,
  };
}

/*
 * NAMES ARE NOT PICTURES (measured on the DGX Spark, 2026-09-15): the frame
 * model reads a character's name in a frame's words as lettering to draw, or
 * as a stranger. The option prompt already asks for none; when one comes back
 * anyway, the name becomes the form the Bible gives that character ("the
 * masculine wisp"), and the drop says so. A character with no single stated
 * form keeps its name, and the drop asks the artist to word that frame.
 */
const LETTER = "\\p{L}\\p{N}";

function nameExpression(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^${LETTER}])(${escaped})(['\u2019]s)?(?![${LETTER}])`, "gu");
}

function namesIn(text: string, drawnAs: readonly { readonly name: string }[]): string[] {
  return drawnAs.filter((character) => nameExpression(character.name).test(text)).map((character) => character.name);
}

/**
 * Each name, as a whole word and case as written, becomes its phrase ("the
 * masculine wisp"), capitalised at a sentence's start, a possessive kept. A
 * name with no phrase stays. Says which names were said instead and which
 * stayed. Shared by direction frames and casting candidates (#169).
 */
export function replaceNamesWithPhrases(
  text: string,
  entries: readonly { readonly name: string; readonly phrase: string | null }[],
): { readonly text: string; readonly replaced: readonly string[]; readonly kept: readonly string[] } {
  let worded = text;
  const replaced: string[] = [];
  const kept: string[] = [];
  for (const entry of entries) {
    if (!entry.name.trim() || !nameExpression(entry.name).test(worded)) continue;
    if (!entry.phrase) { kept.push(entry.name); continue; }
    const phrase = entry.phrase;
    worded = worded.replace(nameExpression(entry.name), (_match, before: string, _name: string, possessive: string | undefined, offset: number, whole: string) => {
      const opening = /(^|[.!?]\s*)$/.test(whole.slice(0, offset + before.length));
      return `${before}${opening ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase}${possessive ? possessive : ""}`;
    });
    replaced.push(entry.name);
  }
  return { text: worded, replaced, kept };
}

function withFormsForNames(text: string, where: string, drawnAs: readonly { readonly name: string; readonly form: string | null }[], dropped: DirectionDrop[]): string {
  const result = replaceNamesWithPhrases(text, drawnAs.map((character) => ({ name: character.name, phrase: character.form ? `the ${character.form}` : null })));
  for (const character of drawnAs) {
    if (result.kept.includes(character.name)) {
      dropped.push({ what: `${where}: ${character.name}`, reason: `a name is drawn as lettering, and the Bible gives ${character.name} no single form to say instead; word this frame before drawing it` });
    } else if (result.replaced.includes(character.name)) {
      dropped.push({ what: `${where}: ${character.name}`, reason: `a name is drawn as lettering; the frame reads "the ${character.form}", the form the Bible gives` });
    }
  }
  return result.text;
}

/**
 * Whether the board's design is decided: a chosen direction, or a look locked
 * by hand (Advanced mode, and every board locked before directions existed).
 * Choosing a direction writes the look contract, so both read the same field.
 */
export function storyboardDirectionDecided(board: Pick<StoryboardBoardV1, "styleContract"> | null | undefined): boolean {
  return storyboardBoardStyleContract(board) !== null;
}

/** The chosen option, when a direction was chosen on this board. */
export function storyboardChosenDirection(board: Pick<StoryboardBoardV1, "directions"> | null | undefined): StoryboardDirectionOptionV1 | null {
  const directions = board?.directions;
  if (!directions?.chosenOptionId) return null;
  return directions.options.find((option) => option.id === directions.chosenOptionId) ?? null;
}

/**
 * A palette colour by NAME, for the picture model: measured on the Spark
 * (2026-09-15), "#00008b dark blue constellation" in a prompt reached the
 * model as characters to draw, not as a colour. The name is read off the
 * option's own hex; the role stays on the card.
 */
export function directionColourName(hex: string): string {
  const match = HEX.exec(hex.trim());
  if (!match) return "";
  const value = parseInt(match[1], 16);
  const r = ((value >> 16) & 255) / 255, g = ((value >> 8) & 255) / 255, b = (value & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 2, delta = max - min;
  if (light < 0.08) return "black";
  if (light > 0.97) return "white";
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1));
  if (saturation < 0.15) return light > 0.7 ? "silver" : light < 0.3 ? "charcoal grey" : "grey";
  let hue = delta === 0 ? 0 : max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  const name = hue < 15 ? "red" : hue < 40 ? "orange" : hue < 52 ? "amber" : hue < 68 ? "yellow" : hue < 150 ? "green" : hue < 172 ? "teal" : hue < 200 ? "cyan"
    : hue < 245 ? "blue" : hue < 262 ? "indigo" : hue < 285 ? "violet" : hue < 320 ? "magenta" : hue < 345 ? "pink" : "red";
  return light < 0.3 ? `deep ${name}` : light > 0.78 ? `pale ${name}` : name;
}

/**
 * A key frame as the concept lane draws it: the option's tags, the frame's
 * subject as its target, its picture as its design, and the option's film
 * look and its palette's colours by name as its style. Only the option's own
 * words; a set written before frames had subjects uses the title.
 */
export function directionFrameBlocks(option: StoryboardDirectionOptionV1, frameIndex: number): {
  readonly title: string;
  readonly tags: readonly string[];
  readonly target: readonly string[];
  readonly design: string;
  readonly style: readonly string[];
} {
  const frame = option.frames[frameIndex];
  const tags = option.world.tags.split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 8);
  return {
    title: `${option.letter} · ${frame.title}`.slice(0, 80),
    tags,
    target: [frame.subject || frame.title],
    design: frame.picture,
    style: [option.world.filmLook, ...[...new Set(option.palette.map((colour) => directionColourName(colour.hex)).filter(Boolean))]].filter(Boolean),
  };
}
