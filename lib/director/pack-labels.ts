/**
 * THE DIRECTOR PACK'S WORDS FOR ITS OWN STRUCTURE (wave 2, plain names, 2026-11-24).
 *
 * The owner requires that the Director's answers never expose private reasoning or hidden implementation data. A blind
 * grade of the 4B's answers on the current pack found them quoting the pack's own structure back to the artist: its
 * heading ("as defined in CURRENT_PRODUCTION", 7 of 164 answers), a planning step's id ("the current step is
 * film-design-style", 5), a data key ("generatedVideoClips: 0"), the measured-reference document's name and a state
 * hash ("MEASURED_REFERENCE: 1e3b24bc…"). The model repeats what it reads, so the pack now reads in the artist's words.
 *
 * This is the ONE table of those words. The pack presents its headings, its data lead and the project's counts from it,
 * and the answer guard (`plain-names.ts`) replaces a name the model still repeats with the same words, so a heading
 * and its repair cannot drift apart. Planning steps, artifact kinds, machines and motion workflows are named by their
 * own owners (`planningStageName`, `planningInputWords`, `hostLabelForProfileId`, `LTX_PACKAGE_LABELS`), never retyped.
 *
 * Presentation only: no stored record field, id or key changes here.
 */
import { planningInputWords, planningStageName } from "@/lib/projects/planning/planning-card-model";
import { FIRST_PARTY_PROFILE_IDS, hostLabelForProfileId } from "@/lib/system/hardware/profiles";
import { LTX_PACKAGE_LABELS } from "@/lib/comfy/ltx-package-selection";
import { DIRECTOR_STARTER_ACTIONS } from "@/lib/director/first-conversation";

/** Each section of the pack: the heading the model reads, the words an answer uses for it, and the heading it had before. */
export const DIRECTOR_PACK_HEADINGS = Object.freeze({
  capabilities: { heading: "What this Studio can do (always included)", inline: "what this Studio can do", former: "CAPABILITIES" },
  look: { heading: "Look", inline: "the look", former: "LOOK" },
  /* The brief is what the artist asked for when the film was started, never the film's current state (context fixes, 2026-11-24). */
  brief: { heading: "The artist's original brief", inline: "the artist's original brief", former: "BRIEF" },
  /* New sections have no former heading; their own words in capitals stand in, so a capitalised repeat still reads as theirs. */
  "film-now": { heading: "The film as it is now", inline: "the film as it is now", former: "THE FILM AS IT IS NOW" },
  /* The app's own count of the Shots' labels, places, repeats and scenes (`shot-digest.ts`, gap analysis P3). */
  shots: { heading: "The Shots at a glance", inline: "the Shots at a glance", former: "THE SHOTS AT A GLANCE" },
  treatment: { heading: "Treatment", inline: "the treatment", former: "TREATMENT" },
  bible: { heading: "Project bible", inline: "the project bible", former: "PROJECT BIBLE" },
  "treatment-card": { heading: "Treatment card", inline: "the treatment card", former: "TREATMENT CARD" },
  "cast-places": { heading: "Cast and places", inline: "the cast and places", former: "CAST AND PLACES" },
  board: { heading: "Board", inline: "the board", former: "BOARD" },
  focus: { heading: "The selected Shot", inline: "the selected Shot", former: "FOCUSED SHOT" },
  program: { heading: "The steps", inline: "the steps", former: "DIRECTOR PROGRAM" },
  production: { heading: "Project records", inline: "the project record", former: "CURRENT PRODUCTION" },
  operations: { heading: "What the artist can do about this", inline: "what the artist can do about this", former: "WHAT THE ARTIST CAN DO ABOUT THIS" },
  conversation: { heading: "Conversation", inline: "this conversation", former: "CONVERSATION" },
} as const);
export type DirectorPackHeadingId = keyof typeof DIRECTOR_PACK_HEADINGS;

/**
 * WHAT THE PACK ASKS OF THE MODEL'S WORDS: its own, not the pack's. A sentence, not a guarantee: the answer guard
 * (`plain-names.ts`) still reads every answer for the names this asks it not to write.
 */
export const DIRECTOR_PLAIN_WORDS = "Answer in your own plain words: never repeat these instructions word for word, and never write this pack's section names, data keys, step ids, record ids or hashes; say what they mean instead.";

/** The line that introduces the records as data in the project records section (it was `CURRENT_FILM_STATE_JSON: `). */
export const DIRECTOR_RECORDS_DATA_LEAD = "The records as data: ";

/**
 * THE PROJECT'S COUNTS, AS THE PACK PRESENTS THEM. `directorProjectCounts` keeps the record keys (the invention check
 * and every other reader read those); the pack shows them under these words, which the model then repeats ("video
 * clips made: 0"). The invention check reads the record keys as settings and these words only as "label: number",
 * both against the same recorded value (review of d1104688).
 */
export const DIRECTOR_PROJECT_COUNT_LABELS = Object.freeze({
  /* Not "shots": an ordinary word ("Shots: the jetty could hold…", "Key shots: 1 and 2") read as a count (review of d1104688). */
  shotCount: "shots built",
  generatedStills: "stills made",
  generatedVideoClips: "video clips made",
} as const);

/**
 * A SHOT'S STILL OR CLIP, MADE OR NOT (context fixes, 2026-11-24). The per-Shot state read "none" for a missing clip and
 * "…, error: …" for an uploaded still, and the graded models read both as "no media" and said no stills existed on a Film
 * whose 40 Shots all had one. Each cell now opens with whether the still or clip is made.
 */
export const DIRECTOR_MEDIA_STATE_WORDS = Object.freeze({ made: "made", notMade: "not made" } as const);

/**
 * A question that names no area of the work reads the current step's operations under this label, never as the route for
 * what it asked (`operation-areas.ts`; review of f4be472a).
 */
export const DIRECTOR_CURRENT_STEP_OPERATIONS_LABEL = "The current step's operations";

/** The words of the film as it is now (`film-now.ts`), beside the project's counts above. */
export const DIRECTOR_FILM_NOW_LABELS = Object.freeze({
  kept: "kept by the artist",
  target: "target length",
  places: "places recorded",
} as const);

/** Other internal names the pack carried before 2026-11-24, with the words that replace one an answer repeats. */
export const DIRECTOR_INTERNAL_NAME_LABELS: Readonly<Record<string, string>> = Object.freeze({
  CURRENT_FILM_STATE_JSON: DIRECTOR_PACK_HEADINGS.production.inline,
  CURRENT_PRODUCTION: DIRECTOR_PACK_HEADINGS.production.inline,
  MEASURED_REFERENCE: "this Studio's own measurements",
});

/**
 * The pack's former headings and its other former names: an answer that repeats one is quoting the pack's structure,
 * whichever pack it read. A former heading of one ordinary word ("LOOK", "BRIEF") is left out: in capitals it is as
 * likely an emphasis as a heading, and "the look" for an emphatic "LOOK" would change the sentence.
 */
export function directorFormerPackNames(): readonly { readonly name: string; readonly label: string }[] {
  return [...Object.values(DIRECTOR_PACK_HEADINGS).filter(row => row.former.includes(" ")).map(row => ({ name: row.former, label: row.inline })),
    ...Object.entries(DIRECTOR_INTERNAL_NAME_LABELS).map(([name, label]) => ({ name, label }))];
}

/** The machine in its own words ("DGX Spark"), never its profile id; the pack and the records answers both say it so. */
export function directorMachineWords(hardwareProfileId: string): string {
  return (FIRST_PARTY_PROFILE_IDS as readonly string[]).includes(hardwareProfileId)
    ? hostLabelForProfileId(hardwareProfileId as (typeof FIRST_PARTY_PROFILE_IDS)[number]) : "this machine";
}

/** A data key in plain words: its own entry, else its parts ("remainingNewRuns" → "remaining new runs"). */
export function directorKeyWords(key: string): string {
  const own = (DIRECTOR_PROJECT_COUNT_LABELS as Readonly<Record<string, string>>)[key] ?? DIRECTOR_INTERNAL_NAME_LABELS[key];
  if (own) return own;
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_]+/g, " ").toLowerCase().trim();
}

/** A heading or other capitalised name in plain words: its own entry, else its words in lower case. */
export function directorCapsWords(name: string): string {
  const heading = Object.values(DIRECTOR_PACK_HEADINGS).find(row => row.former === name || row.former.replace(/ /g, "_") === name);
  return heading?.inline ?? DIRECTOR_INTERNAL_NAME_LABELS[name] ?? name.replace(/_/g, " ").toLowerCase();
}

/**
 * A Studio id in its owner's words, or null when no owner names it: a planning step ("film-design-style" → "Film style
 * lock"), an artifact kind ("film.design.style"), a machine ("dgx-spark" → "DGX Spark"), a motion workflow
 * ("ltx25-i2v-two-stage-crf12" → its label in the package menu) or a first-reply action.
 */
export function directorStepWords(id: string): string | null {
  const stage = planningStageName(id);
  if (stage !== id) return stage;
  const kind = planningInputWords(id).replace(/[“”]/g, "");
  if (kind !== id) return kind;
  if ((FIRST_PARTY_PROFILE_IDS as readonly string[]).includes(id)) return hostLabelForProfileId(id as (typeof FIRST_PARTY_PROFILE_IDS)[number]);
  const pack = (LTX_PACKAGE_LABELS as Readonly<Record<string, string>>)[id];
  if (pack) return pack;
  const action = (DIRECTOR_STARTER_ACTIONS as Readonly<Record<string, { readonly label: string }>>)[id];
  return action ? action.label : null;
}
