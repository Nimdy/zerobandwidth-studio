/**
 * A CHARACTER OR PLACE, DESIGNED IN CONVERSATION (#169, 2026-09-15).
 *
 * The owner: "the user can tell the AI Director what should the chars look
 * like... cartoon, human, animals... whatever people can artistically think
 * of... then once those are approved". A casting card is designed inside the
 * chosen direction: the Director reads what the manifest says, the artist
 * says what it should be, and the Director rewrites the card's words. Three
 * candidates are drawn from those words; the artist picks one.
 *
 * Pure and client-safe: the words each candidate is drawn from, the grounding
 * a card carries from the Bible and the direction, and the check on the
 * Director's revision. A character's name never reaches the picture model,
 * which draws a name as lettering.
 */
import { replaceNamesWithPhrases } from "@/lib/projects/directions";
import { projectBibleNormalized, type ProjectBibleV1 } from "@/lib/projects/project-bible";
import {
  STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS,
  type StoryboardBoardV1,
  type StoryboardCastingCardV1,
  type StoryboardConceptV1,
  type StoryboardDirectionOptionV1,
} from "@/lib/projects/storyboard-board-types";

export const CASTING_SUBJECT_MAX_CHARS = 160;
export const CASTING_DESCRIPTION_MAX_CHARS = 1_200;
export const CASTING_PICTURE_MAX_CHARS = 700;
export const CASTING_REPLY_MAX_CHARS = 700;
export const CASTING_TALK_MAX_CHARS = 1_200;

export interface CastingDesignDrop {
  readonly what: string;
  readonly reason: string;
}

function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/**
 * What the picture model reads in place of the card's name: the card's own
 * subject ("a small cartoon robot" becomes "the small cartoon robot"), so a
 * design the artist changed in conversation is named as it is now; else the
 * form the direction casts; else "the subject" or "the place".
 */
export function castingNamePhrase(card: Pick<StoryboardCastingCardV1, "kind" | "form" | "subject">): string {
  const subject = (card.subject ?? "").trim().replace(/^(a|an|the)\s+/i, "");
  if (subject) return `the ${subject}`;
  if (card.kind === "place") return "the place";
  return card.form ? `the ${card.form}` : "the subject";
}

function withoutName(text: string, card: Pick<StoryboardCastingCardV1, "name" | "kind" | "form" | "subject">): string {
  return replaceNamesWithPhrases(text, [{ name: card.name, phrase: castingNamePhrase(card) }]).text;
}

/**
 * The four blocks a candidate is drawn from: the look's tags, the subject,
 * the picture then the description, and the look's film look and style tags.
 * The card's name is the title only; in the words it becomes what the card is
 * (its form, or "the subject"). Nothing is added that the card and the look do
 * not say.
 */
export function composeCastingCandidateDirection(
  card: Pick<StoryboardCastingCardV1, "name" | "kind" | "form" | "subject" | "picture" | "description">,
  board: Pick<StoryboardBoardV1, "styleContract">,
  look: { readonly filmLook: string; readonly tags: string },
): Pick<StoryboardConceptV1, "title" | "tags" | "target" | "design" | "style"> {
  const phrases = (text: string) => text.split(",").map((part) => part.trim()).filter(Boolean);
  /* The subject names itself without the card's name: a name in it becomes the form, never the subject it is part of. */
  const subject = card.subject?.trim()
    ? replaceNamesWithPhrases(card.subject.trim(), [{ name: card.name, phrase: castingNamePhrase({ kind: card.kind, form: card.form }) }]).text
    : castingNamePhrase(card);
  return {
    title: card.name.slice(0, 60),
    tags: phrases(look.tags).slice(0, 6),
    target: [subject.slice(0, CASTING_SUBJECT_MAX_CHARS)],
    design: [withoutName(card.picture, card), withoutName(card.description, card)]
      .filter((text) => text.trim().length > 0)
      .join("\n")
      .slice(0, STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS),
    style: [look.filmLook, board.styleContract?.styleTags ?? ""].filter((text) => text.trim().length > 0),
  };
}

/** A candidate drawn from words the card no longer has: the artist changed them since. */
export function castingCandidateFromEarlierWords(
  concept: Pick<StoryboardConceptV1, "target" | "design">,
  composed: Pick<StoryboardConceptV1, "target" | "design">,
): boolean {
  return concept.design !== composed.design || concept.target.join("\n") !== composed.target.join("\n");
}

/** The candidates on a card, in order, that still exist on the board. */
export function castingCandidates(
  card: Pick<StoryboardCastingCardV1, "candidateConceptIds">,
  concepts: readonly StoryboardConceptV1[],
): StoryboardConceptV1[] {
  return (card.candidateConceptIds ?? [])
    .map((id) => concepts.find((concept) => concept.id === id) ?? null)
    .filter((concept): concept is StoryboardConceptV1 => concept !== null);
}

/**
 * What the Bible and the chosen direction say about a card, by name: the
 * form the direction casts a character in (else the Bible's only form), and
 * the manifest's first quote about it.
 */
export function castingCardGrounding(
  card: { readonly kind: "character" | "place"; readonly name: string },
  bible: ProjectBibleV1 | null | undefined,
  chosen: Pick<StoryboardDirectionOptionV1, "cast"> | null,
): { readonly form: string | null; readonly bibleQuote: string | null } {
  const key = projectBibleNormalized(card.name);
  const entries = bible?.entries ?? [];
  if (card.kind === "place") {
    const quote = entries.flatMap((entry) => entry.digest.places).find((place) => projectBibleNormalized(place.name) === key)?.quote ?? null;
    return { form: null, bibleQuote: quote };
  }
  const mentions = entries.flatMap((entry) => entry.digest.characters).filter((character) => projectBibleNormalized(character.name) === key);
  const forms = [...new Set(mentions.map((character) => character.form).filter((form): form is string => Boolean(form)))];
  const cast = [...new Set((chosen?.cast ?? []).filter((member) => projectBibleNormalized(member.name) === key && member.form).map((member) => member.form!))];
  const form = cast.length === 1 ? cast[0] : cast.length === 0 && forms.length === 1 ? forms[0] : null;
  const quote = (form ? mentions.find((character) => character.form === form) : null)?.quote ?? mentions[0]?.quote ?? null;
  return { form, bibleQuote: quote };
}

export interface CastingCardRevision {
  readonly reply: string;
  readonly role: string;
  readonly subject: string;
  readonly description: string;
  readonly picture: string;
}

/**
 * The Director's rewrite of one card after the artist spoke: its reply to the
 * artist, and the card's words. A field left out keeps the card's own; a reply
 * is required, so the artist always hears what changed. The name never
 * reaches the subject or the picture; the drop says so when it was there.
 */
export function parseCastingCardRevision(
  raw: unknown,
  card: Pick<StoryboardCastingCardV1, "name" | "kind" | "form" | "role" | "subject" | "description" | "picture">,
): { readonly revision: CastingCardRevision; readonly dropped: readonly CastingDesignDrop[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const reply = line(value.reply, CASTING_REPLY_MAX_CHARS);
  if (!reply) return null;
  const dropped: CastingDesignDrop[] = [];
  const clean = (field: "subject" | "picture", text: string, phrase: string) => {
    const result = replaceNamesWithPhrases(text, [{ name: card.name, phrase }]);
    if (result.replaced.length > 0) dropped.push({ what: `the ${field}: ${card.name}`, reason: `a name is drawn as lettering; it reads "${phrase}"` });
    return result.text;
  };
  /* The subject first, named by the form; then the picture, named by the new subject, so it says what the design is now. */
  const subject = clean("subject", line(value.subject, CASTING_SUBJECT_MAX_CHARS) || card.subject || "", castingNamePhrase({ kind: card.kind, form: card.form })).slice(0, CASTING_SUBJECT_MAX_CHARS);
  const picture = clean("picture", line(value.picture, CASTING_PICTURE_MAX_CHARS) || card.picture, castingNamePhrase({ kind: card.kind, form: card.form, subject })).slice(0, CASTING_PICTURE_MAX_CHARS);
  const description = line(value.description, CASTING_DESCRIPTION_MAX_CHARS) || card.description;
  const role = line(value.role, 200) || card.role;
  if (!description || !picture) return null;
  return { revision: { reply, role, subject, description, picture }, dropped };
}

/** The Director's fit note on a library record: one or two sentences, or null when the answer was empty. */
export function parseCastingFitNote(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  return line((raw as Record<string, unknown>).fit, CASTING_REPLY_MAX_CHARS) || null;
}
