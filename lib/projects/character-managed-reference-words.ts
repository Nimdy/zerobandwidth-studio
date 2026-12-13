/**
 * THE ARTIST'S WORDS FOR A MANAGED VIEW (2026-09-28). Client-safe.
 *
 * The owner generated Bandwidth Wisp's Back on the DGX Spark and got a human
 * body with legs. The klein Back's words are the 5090's, verbatim, and they
 * ask for "the whole lower body ... in a neutral upright posture": for an angle
 * the picture cannot show, the words win, and those words describe a person.
 * His question: "then I should be able to see the prompt that is default and
 * change before I regenerate right?" Yes. The artist owns the subject.
 *
 * What this module decides, and nothing else:
 *   - WHICH LANES take edited words: the klein set, by its engine. The 5090's
 *     Qwen six keep their fixed words byte for byte; the owner put that lane
 *     out of scope, and a field on those definitions would move their pin.
 *     No definition changes: an artist's words live on the CANDIDATE, never in
 *     a new Recipe version (the version ceremony bumps for a package, a slot,
 *     a removed key or a source rule, never for wording).
 *   - WHAT IS REFUSED: only what cannot be bound at all. Empty words, words
 *     longer than the cap, and text that is not well formed (a lone surrogate
 *     cannot survive the JSON a graph is submitted as). Nothing the artist
 *     types is refused for what it says: the words are his.
 *   - WHAT IS ADVISED, never enforced: `characterManagedReferenceWordsAdvisories`.
 *     No server reads it and it disables nothing.
 */
import {
  characterManagedReferenceEngine,
  characterManagedReferenceRecipeForIdentity,
  type CharacterManagedReferenceRecipeDefinition,
} from "@/lib/projects/character-managed-reference-recipe";

/** The origin a candidate records when its words are the artist's, not the Recipe's. */
export const CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN = "artist-edited" as const;
export const CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN = "recipe-authored-candidate" as const;
export type CharacterManagedReferencePromptOrigin =
  | typeof CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN
  | typeof CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN;

/**
 * The longest words a candidate binds. The Lab's own instruction cap
 * (`LAB_TEXT_INSTRUCTION_MAX_CHARS`), and above the longest composed klein
 * default (the Side with a 2000-character description, 3419), so the default
 * itself can always be opened and edited.
 */
export const CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH = 8_000;

/**
 * Whether a definition takes the artist's words. The klein set only, by its
 * engine; every klein definition composes (`subjectPrompt`), which the
 * artist-edited evidence needs to record the default it replaced.
 */
export function characterManagedReferenceWordsEditable(
  definition: Pick<CharacterManagedReferenceRecipeDefinition, "engine" | "subjectPrompt">,
): boolean {
  return characterManagedReferenceEngine(definition) === "flux2-klein-base"
    && !!definition.subjectPrompt;
}

/** A lone surrogate is a code point of its own under the `u` flag; paired ones are not. */
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * Why these words cannot be bound, or null. The bytes are never trimmed or
 * normalised: what the artist sees is what the graph gets.
 */
export function characterManagedReferenceWordsProblem(value: unknown): string | null {
  if (typeof value !== "string") return "The words must be text.";
  if (value.trim().length === 0) return "The words cannot be empty.";
  if (value.length > CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH) {
    return `The words are ${value.length.toLocaleString("en-US")} characters; the limit is ${CHARACTER_MANAGED_REFERENCE_WORDS_MAX_LENGTH.toLocaleString("en-US")}.`;
  }
  if (LONE_SURROGATE.test(value)) return "The words contain a broken character that cannot be sent to the model.";
  return null;
}

export interface CharacterManagedReferenceWordsAdvisory {
  readonly id: "appearance" | "negation" | "figure";
  /** The words in the edit that raised it, as the artist typed them. */
  readonly words: readonly string[];
  readonly note: string;
}

const APPEARANCE = new Set([
  "red", "orange", "yellow", "green", "blue", "cyan", "teal", "turquoise", "purple", "violet", "lilac",
  "pink", "magenta", "white", "black", "grey", "gray", "brown", "gold", "golden", "silver", "blonde",
  "blond", "auburn", "ginger", "hair", "haired", "curls", "curly", "braid", "braids", "ponytail",
  "eyes", "eye", "eyed", "skin", "skinned", "freckles", "beard", "lips", "dress", "shirt", "tee",
  "t-shirt", "top", "jacket", "coat", "hoodie", "jeans", "trousers", "pants", "shorts", "skirt",
  "boots", "shoes", "sandals", "sneakers", "socks", "hat", "cap", "glasses", "earring", "earrings",
  "hoop", "hoops", "necklace", "bracelet", "tattoo", "tattoos", "leather", "denim", "silk", "cotton",
  "lace", "eyelet", "fur", "feathers", "scales",
]);

function wordCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of text.toLowerCase().matchAll(/[\p{L}][\p{L}'-]*/gu)) {
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  return counts;
}

function phrasesAbsentFromDefault(pattern: RegExp, recipeDefault: string, words: string): string[] {
  const lowerDefault = recipeDefault.toLowerCase();
  const found = new Set<string>();
  for (const match of words.matchAll(pattern)) {
    const phrase = match[0].replace(/\s+/g, " ").trim();
    if (!lowerDefault.includes(phrase.toLowerCase())) found.add(phrase);
  }
  return [...found];
}

/**
 * Notes, never a refusal: the three ways measured in this repo that words
 * added to a render instruction come back wrong. Only what the edit ADDED to
 * the Recipe default is read, so the default's own "Do not crop" never nags.
 * Nothing here is read by a server, and nothing here disables Generate.
 */
export function characterManagedReferenceWordsAdvisories(
  recipeDefault: string,
  words: string,
): readonly CharacterManagedReferenceWordsAdvisory[] {
  if (words === recipeDefault) return [];
  const advisories: CharacterManagedReferenceWordsAdvisory[] = [];
  const before = wordCounts(recipeDefault);
  const appearance = [...wordCounts(words)]
    .filter(([word, count]) => APPEARANCE.has(word) && count > (before.get(word) ?? 0))
    .map(([word]) => word);
  if (appearance.length > 0) {
    advisories.push({
      id: "appearance",
      words: appearance,
      note: "These added words describe how the subject looks, which Image 1 already shows. No description beats a wrong description: where the words and the picture disagree, the words win.",
    });
  }
  const negations = phrasesAbsentFromDefault(
    /\b(?:no|not|without|never|nor)\s+(?:[\p{L}'-]+\s+){0,2}?[\p{L}'-]+/giu,
    recipeDefault,
    words,
  );
  if (negations.length > 0) {
    advisories.push({
      id: "negation",
      words: negations,
      note: "A negation names the thing it rules out, and the model can draw what is named: \"no legs\" can draw legs. Say what is there instead.",
    });
  }
  const figures = phrasesAbsentFromDefault(
    /\b(?:an?\s+figure|reflection|mirror image|silhouette|upside[- ]down)\b/giu,
    recipeDefault,
    words,
  );
  if (figures.length > 0) {
    advisories.push({
      id: "figure",
      words: figures,
      note: "These are drawn as things: a reflection or a silhouette comes back as a second figure, and \"a figure\" as a flat cut-out. Name the subject itself.",
    });
  }
  return advisories;
}

/**
 * The words a candidate record carries, read from untrusted JSON (a receipt's
 * source snapshot, a projection). Null when it is not a managed-view candidate.
 * Display only: it grants nothing and checks no digest.
 */
export interface CharacterManagedReferenceWordsEvidence {
  readonly promptOrigin: CharacterManagedReferencePromptOrigin;
  readonly exactPromptSha256: string;
  /** The Recipe default the artist's words replaced; null on a recipe-authored candidate. */
  readonly recipeDefaultPromptSha256: string | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function characterManagedReferenceWordsEvidence(candidate: unknown): CharacterManagedReferenceWordsEvidence | null {
  const record = object(candidate);
  const recipe = object(record?.recipe);
  const intent = object(record?.intent);
  const origin = recipe?.promptOrigin;
  if (
    (origin !== CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN && origin !== CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN)
    || typeof intent?.exactPromptSha256 !== "string"
  ) return null;
  return Object.freeze({
    promptOrigin: origin,
    exactPromptSha256: intent.exactPromptSha256,
    recipeDefaultPromptSha256: origin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN && typeof intent.recipeDefaultPromptSha256 === "string"
      ? intent.recipeDefaultPromptSha256
      : null,
  });
}

/** One line a producer reads: whose words were bound. */
export function characterManagedReferenceWordsLabel(evidence: Pick<CharacterManagedReferenceWordsEvidence, "promptOrigin">): string {
  return evidence.promptOrigin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN ? "Your words" : "Recipe default";
}

/**
 * Whose words a Run bound, read from its receipt's workflow-package event
 * (`resource.sourceSnapshot.candidate`), for a managed view on a lane that
 * takes the artist's words. Null for any other Run, so no other receipt page
 * changes. Display only.
 */
export function characterManagedReferenceReceiptWords(workflowPackagePayload: unknown): CharacterManagedReferenceWordsEvidence | null {
  const candidate = object(object(object(workflowPackagePayload)?.resource)?.sourceSnapshot)?.candidate;
  const recipe = object(object(candidate)?.recipe);
  const definition = recipe ? characterManagedReferenceRecipeForIdentity({ id: recipe.id, version: recipe.version }) : null;
  return definition && characterManagedReferenceWordsEditable(definition)
    ? characterManagedReferenceWordsEvidence(candidate)
    : null;
}
