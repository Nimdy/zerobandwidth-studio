import { COMPOSITION_RULES, applyAdvisories } from "@/lib/projects/prompt-advisories";
import type { StoryboardPanelV1, StoryboardPlannedFrame, StoryboardPlannedLandingV1 } from "@/lib/projects/storyboard-board-types";
import { withArticle } from "./director-motion";
import {
  panelWardrobeView,
  presenceWardrobeConfirmed,
  type PaletteGroupV1,
  type PlaceV1,
  type PresencePronoun,
  type PresenceV1,
} from "./director-types";

/**
 * A DIRECTOR PANEL'S STILL INSTRUCTION (ARTIST_DIRECTOR_DESIGN §7.6, S27).
 *
 * Pure: the panel and the accepted design in, the still's `exactInstruction`
 * out -- the field the artist's still lane binds verbatim, through the
 * existing preview and accept (`director-stills-server.ts`).
 *
 *   instruction = the panel's composed words (form and pronoun, never a name)
 *               + the palette group's finish sentence
 *               + a depth and rim clause chosen by the frame
 *               + the wardrobe's final sentences, only when confirmed (D5)
 *                 and only when the panel is cast, LAST (§8ab: a garment list
 *                 steals whatever modifier follows it, so nothing follows it)
 *
 * NO "USE IMAGE" LINE OF ANY KIND. On the still lane the composition line made
 * no visible difference (measured 2026-09-24, shot 0 of the one-shot recipe),
 * and AGENTS §8k measured the identity-naming lines doubling the defect rate:
 * the encoder already prepends "Picture 1: ..." itself, and more picture-talk
 * draws framed pictures, signs and people rendered as references. Whether a
 * drawing as Image 1 wants its line is H13b; until it is measured nothing
 * here says it, and a panel whose words carry one is refused.
 *
 * THE DEPTH AND RIM CLAUSE IS PER SHOT, never piece-wide (S12: a presupposed
 * subject at piece scope invents one in the empty panels). An object that
 * fills the frame, a detail, or a close face may have a shallow focus; a
 * medium figure keeps the place readable behind it (the greenscreen rule,
 * §8ak) and gets only a thin edge of light on the shoulder -- never above or
 * around the head, where light is drawn as a halo (W5); an open view, a wide
 * or an empty place gets none. These wordings are HYPOTHESES, unmeasured on
 * the still lane: they are here so the choice is made once, by the frame,
 * and can be measured and changed in one place.
 */

export interface DirectorStillDesign {
  readonly presence: PresenceV1 | null;
  readonly places: readonly PlaceV1[];
  readonly paletteGroups: readonly PaletteGroupV1[];
}

export interface DirectorStillOptions {
  /** Every name that must not reach render text: the cast's and the library's. */
  readonly names: readonly string[];
  /** Each cast member's current adopted reference, for a wardrobe confirmed against one (D5). */
  readonly referenceSha256ByCharacter?: Readonly<Record<string, string | null>>;
}

export type DirectorStillText =
  | {
    readonly ok: true;
    readonly text: string;
    readonly parts: { readonly words: string; readonly finish: string; readonly depth: string; readonly wardrobe: string };
  }
  | { readonly ok: false; readonly error: string };

const POSSESSIVE: Readonly<Record<PresencePronoun, string>> = { he: "his", she: "her", they: "their", it: "its" };
const OBJECT: Readonly<Record<PresencePronoun, string>> = { he: "him", she: "her", they: "them", it: "it" };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return /[.!?]["')\]]?$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The frame the panel was planned at: the plan's own, else what its stored size says. */
function frameOf(panel: Pick<StoryboardPanelV1, "plan" | "shotSize">): StoryboardPlannedFrame | null {
  if (panel.plan?.frame) return panel.plan.frame;
  const size = panel.shotSize;
  return size === "wide" || size === "medium" || size === "close" || size === "detail" ? { kind: "size", size } : null;
}

/**
 * The depth and rim clause for this frame and who is in it. Exported so the
 * choice is tested branch by branch and read by the card.
 */
export function directorStillDepthClause(
  frame: StoryboardPlannedFrame | null,
  someone: { readonly pronoun: PresencePronoun } | null,
): string {
  if (!frame) return "";
  if (frame.kind === "fill") return `The focus is shallow, ${frame.subject.trim().replace(/[.\s]+$/, "")} sharp and everything behind it soft.`;
  if (frame.kind !== "size") return "";
  if (frame.size === "detail" || (frame.size === "close" && !someone)) {
    return "The focus is shallow, the nearest thing sharp and everything behind it soft.";
  }
  if (!someone) return "";
  const poss = POSSESSIVE[someone.pronoun];
  const obj = OBJECT[someone.pronoun];
  /*
   * A BEING WITH NO BODY GETS NO BODY PARTS. "Its shoulder and arm" invents
   * anatomy on a being of light -- the failure that put feet on the legless
   * wisps (review 2026-09-24) -- so "it" is lit along its outline only.
   */
  if (someone.pronoun === "it") {
    if (frame.size === "close") return `The focus is shallow, ${poss} outline sharp and the place behind ${obj} soft.`;
    if (frame.size === "medium") return `A thin edge of light runs along ${poss} outline, the place behind ${obj} in clear view.`;
    return "";
  }
  if (frame.size === "close") {
    return `The focus is shallow, ${poss} face sharp and the place behind ${obj} soft, a thin edge of light along ${poss} shoulder.`;
  }
  if (frame.size === "medium") return `A thin edge of light runs along ${poss} shoulder and arm, the place behind ${obj} in clear view.`;
  return "";
}

/** Any of a cast member's wardrobe sentences the composer appended, taken back off the end so they can go last again. */
function withoutTrailingWardrobe(words: string, variants: readonly string[]): string {
  let out = words.trim();
  for (const variant of [...variants].filter((text) => text.trim()).sort((a, b) => b.length - a.length)) {
    const tail = variant.trim();
    if (out.endsWith(tail)) {
      out = out.slice(0, out.length - tail.length).trim();
      break;
    }
  }
  return out;
}

export function composeDirectorStillText(
  panel: Pick<StoryboardPanelV1, "sketchPrompt" | "plan" | "shotSize">,
  design: DirectorStillDesign,
  options: DirectorStillOptions,
): DirectorStillText {
  const plan = panel.plan;
  if (!plan) return { ok: false, error: "This panel was not planned by the Director; its still is directed on the shot." };
  const presence = plan.presence;
  const person = presence.kind === "cast" || presence.kind === "cast-distant"
    ? design.presence?.people.find((candidate) => candidate.characterId === presence.characterId) ?? null
    : null;
  if ((presence.kind === "cast" || presence.kind === "cast-distant") && !person) {
    return { ok: false, error: `The panel casts ${presence.characterId}, who is not in the accepted presence.` };
  }

  const variants = person?.wardrobe ? Object.values(person.wardrobe.text) : [];
  const words = sentence(withoutTrailingWardrobe(panel.sketchPrompt, variants));
  if (!words) return { ok: false, error: "The panel has no words to direct a still from." };

  const place = plan.placeId ? design.places.find((candidate) => candidate.id === plan.placeId) ?? null : null;
  const group = place?.paletteGroupId ? design.paletteGroups.find((candidate) => candidate.id === place.paletteGroupId) ?? null : null;
  const finish = sentence(group?.finishSentence ?? "");

  const someone = person
    ? { pronoun: person.pronoun }
    : presence.kind === "anonymous" ? { pronoun: "they" as const } : null;
  const depth = directorStillDepthClause(frameOf(panel), someone);

  /* D5: the wardrobe composes only when it is the artist's, a bible quote, or confirmed against the adopted reference. */
  const wardrobe = presence.kind === "cast" && person
    && presenceWardrobeConfirmed(person.wardrobe, options.referenceSha256ByCharacter?.[person.characterId] ?? null)
    ? sentence(person.wardrobe?.text[panelWardrobeView(presence.wardrobe, plan.placement, plan.head)] ?? "")
    : "";

  const text = [words, finish, depth, wardrobe].filter((part) => part.length > 0).join(" ");
  const refused = directorStillTextRefusal(text, options.names, "The panel's words");
  if (refused) return { ok: false, error: refused };
  return { ok: true, text, parts: { words, finish, depth, wardrobe } };
}

/* The one owner of what counts as talk about the inputs: the prompt advisories' `reference-talk` rule. */
const REFERENCE_TALK = COMPOSITION_RULES.filter((rule) => rule.code === "reference-talk");
if (REFERENCE_TALK.length !== 1) throw new Error("prompt-advisories no longer has one \"reference-talk\" rule; the Director's still refusal reads it.");

/**
 * The two things no Director still's bound words may carry: talk about a
 * reference image (§8k) -- "Use Image 1", "the figure from Image 1", "the
 * wheel in the reference image", "Picture 1's wheel", by the advisories'
 * own `reference-talk` rule -- and a name (a name is drawn or sung; the
 * person is described by form and pronoun). Null when the words carry
 * neither. Every Director still is previewed and ACCEPTED with no one reading
 * it (the render batch binds a landing mid-run), so this is the last line.
 */
export function directorStillTextRefusal(text: string, names: readonly string[], whose: string): string | null {
  const reference = /\buse\s+image\b/i.exec(text)?.[0] ?? applyAdvisories(text, REFERENCE_TALK)[0]?.match ?? null;
  if (reference) {
    return `${whose} talk about a reference image ("${reference}"); a Director still carries no such words (§8k).`;
  }
  const named = names.filter((name) => {
    const trimmed = name.trim();
    return trimmed.length > 0 && [trimmed, trimmed.toUpperCase()].some((form) =>
      new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(form)}(?![\\p{L}\\p{N}])`, "u").test(text));
  });
  if (named.length > 0) {
    return `The still's words name ${[...new Set(named)].join(", ")}. Names never enter render text; describe the person by form and pronoun.`;
  }
  return null;
}

/**
 * THE ONE INSTRUCTION A LANDING'S STILL BINDS (MEASURED_REFERENCE §8bw).
 *
 * A landing's still is an EDIT of the previous shot's accepted still, so the
 * bridge between them interpolates only the one change and transforms in
 * place; a landing drawn separately arrived as a dissolve or a hard cut. The
 * measured edit bound the change and what stays, and nothing else:
 *
 *   "<change> The <keeps, joined as 'a, b and c'> stay exactly as they are."
 *
 * with one space between. NO OTHER COMPOSER TEXT: no finish sentence, no
 * depth clause, no wardrobe (the opening's picture already carries all of
 * them, and text beats image when they disagree), and NO MENTION OF IMAGES
 * (§8k: the encoder already says "Picture 1", and more picture-talk draws
 * framed pictures). Each kept noun keeps its article, the way the measured
 * sentence said "The wheel, the shelves, the neon tube, the window and the
 * city"; a bare noun is given "the" (`withArticle`). The change is given its
 * full stop when it has none. Pure and client-safe.
 *
 * ONE THING THAT STAYS IS SINGULAR: "The room stays exactly as it is.", never
 * "The room stay exactly as they are." (review of 3efa35ef). Two or more keeps,
 * or one that is itself plural ("the shelves", "the shelf and its vessels"),
 * keep the measured sentence byte for byte (`landingKeepIsPlural`).
 */
export function composeLandingInstruction(landing: Pick<StoryboardPlannedLandingV1, "change" | "keeps">): string {
  const change = sentence(landing.change.replace(/\s+/g, " "));
  const keeps = landing.keeps
    .map((keep) => keep.replace(/\s+/g, " ").trim().replace(/[.,;:\s]+$/, ""))
    .filter((keep) => keep.length > 0)
    .map(withArticle);
  if (keeps.length === 0) return change;
  const joined = keeps.length === 1 ? keeps[0] : `${keeps.slice(0, -1).join(", ")} and ${keeps[keeps.length - 1]}`;
  const plural = keeps.length > 1 || landingKeepIsPlural(keeps[0]);
  return `${change} ${joined[0].toUpperCase()}${joined.slice(1)} ${plural ? "stay exactly as they are" : "stays exactly as it is"}.`;
}

/* Plural nouns that do not end in "s". */
const IRREGULAR_PLURALS: ReadonlySet<string> = new Set(["people", "children", "men", "women", "feet", "teeth", "mice", "geese", "cattle", "police"]);
/* Singular nouns that do end in "s". */
const S_SINGULARS: ReadonlySet<string> = new Set(["glass", "grass", "moss", "lens", "bus", "gas", "canvas", "atlas", "iris", "chaos", "compass", "cross", "dress", "mass", "press", "floss", "abyss", "oasis", "axis", "basis", "cactus", "circus", "fungus", "nexus", "status", "series", "species", "news", "physics", "mathematics"]);

/**
 * Whether ONE kept noun phrase is plural: "the shelves", "the city lights",
 * "the shelf and its vessels" (two things joined) are; "the room", "the glass",
 * "the shelf of vessels" (its head noun is the shelf) are not. The head noun
 * is the last word before a preposition that starts a modifier.
 */
export function landingKeepIsPlural(keep: string): boolean {
  const text = keep.trim().toLowerCase();
  if (/\s(?:and|&)\s/.test(text)) return true;
  const head = text.split(/\s+(?:of|with|in|on|at|from|by|along|across|around|behind|beside|beyond|above|below|under|over|near|inside|outside|against|between|through)\s+/)[0] ?? text;
  const word = head.split(/\s+/).pop()?.replace(/[^a-z'-]/g, "") ?? "";
  if (!word) return false;
  if (IRREGULAR_PLURALS.has(word)) return true;
  if (S_SINGULARS.has(word)) return false;
  return /[^s'u]s$/.test(word) || /ies$/.test(word);
}

/**
 * A LANDING'S STILL WORDS, CHECKED: `composeLandingInstruction` exactly, held
 * to the same two refusals as every Director still (no reference-image line,
 * no name). The landing is written by the shot writer, so its words can carry
 * either; they are refused, never repaired.
 */
export function composeDirectorLandingStillText(
  landing: Pick<StoryboardPlannedLandingV1, "change" | "keeps">,
  options: Pick<DirectorStillOptions, "names">,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string } {
  const text = composeLandingInstruction(landing);
  const refused = directorStillTextRefusal(text, options.names, "The landing's words");
  return refused ? { ok: false, error: refused } : { ok: true, text };
}
