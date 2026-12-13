/**
 * WORLD CONCEPTS (#118): what the Director designs when the artist describes
 * the world they want.
 *
 * The owner, 2026-09-02: "the AI director should have generated or come up
 * with something like this for the three worlds", and gave three worlds in
 * four blocks -- Tags, Target, Design, Style -- the exact shape the image
 * lane composes. And: "Styles are good to have but should not lock in what
 * the design should be ... why did they get added to the styles officially,
 * that is not the place for this type of operation." So a concept is NOT a
 * library entry. It is the Director's creative thinking, three ways, shown
 * to the artist as text first and drawn only on their word.
 *
 * Pure apart from the injected brain call. Nothing here writes.
 */
import { worldConceptCritiqueMessages, STORYBOARD_STYLE_DIRECTIONS, extractJson, worldConceptMessages } from "@/lib/brain/prompts";
import { STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS, type StoryboardStyleContractV1 } from "./storyboard-style-contract";
import type { StoryboardSourceReadV1 } from "./storyboard-board-types";

export interface WorldConcept {
  readonly title: string;
  readonly tags: readonly string[];
  readonly target: readonly string[];
  readonly design: string;
  readonly style: readonly string[];
  /** The Director's reasoning, shown so the artist can argue with it. */
  readonly thinking: string;
  /** The angle this concept took, one of three. */
  readonly angle: string;
}

export interface WorldConceptPiece {
  readonly name: string;
  readonly songTitle?: string;
  readonly genre?: string;
  readonly mood?: string;
  readonly brief?: string;
  readonly castPolicy?: string;
  readonly targetSeconds?: number | null;
}

export const WORLD_CONCEPT_COUNT = 3;
const MAX_PHRASE = 80;

function phrases(value: unknown, max: number): readonly string[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string" ? value.split(",") : [];
  return list
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().replace(/\s+/g, " ").replace(/[.]+$/, "").slice(0, MAX_PHRASE))
    .filter((item) => item.length > 0)
    .slice(0, max);
}

/** The four blocks as the image lane composes them, for a card or a receipt. */
export function worldConceptBlocks(concept: Pick<WorldConcept, "tags" | "target" | "design" | "style">): string {
  return [
    `[Tags]: ${concept.tags.join(", ")}`,
    `[Target]: ${concept.target.join(", ")}`,
    `[Design]: ${concept.design.trim()}`,
    `[Style]: ${concept.style.join(", ")}`,
  ].join("\n");
}

export function parseWorldConcept(raw: unknown, angle: string): WorldConcept | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const title = typeof value.title === "string" ? value.title.trim().replace(/\s+/g, " ").slice(0, 60) : "";
  /* Bounded by the contract field it becomes, at a sentence: what the card shows is what the board gets. */
  const design = typeof value.design === "string"
    ? cutAtSentence(value.design.replace(/\s+/g, " "), STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS)
    : "";
  const thinking = typeof value.thinking === "string" ? value.thinking.trim().replace(/\s+/g, " ").slice(0, 900) : "";
  const tags = phrases(value.tags, 6);
  const target = phrases(value.target, 8);
  const style = phrases(value.style, 12);
  // Sparse or abstract designs can be concise; word count is not evidence of
  // quality. Keep required text and existing size/type boundaries instead.
  if (!title || !design || tags.length === 0 || style.length === 0) return null;
  return { title, tags, target, design, style, thinking, angle };
}

/** Who is calling the brain; the route budgets the answer by role (the critic writes the world back plus its critique). */
export type WorldRoomRole = "designer" | "critic";
export const WORLD_ROOM_ANSWER_TOKENS: Readonly<Record<WorldRoomRole, number>> = { designer: 1_100, critic: 1_600 };

export async function designWorldConcepts(input: {
  readonly words: string;
  readonly piece: WorldConceptPiece;
  /** The brain, told which role is calling; the critic writes the world back with its critique and needs the larger answer. */
  readonly chat: (messages: ReturnType<typeof worldConceptMessages>, role: WorldRoomRole) => Promise<string>;
  readonly angles?: readonly string[];
  /** The treatment card's text for the writers, when the board has one (#130 step 1). */
  readonly card?: string;
  /** The critic's second read of each world (#128 step 4); on by default, off only for a test of the draft alone. */
  readonly critic?: boolean;
}): Promise<readonly WorldConcept[]> {
  const words = input.words.trim();
  if (!words) return [];
  const angles = (input.angles ?? STORYBOARD_STYLE_DIRECTIONS).slice(0, WORLD_CONCEPT_COUNT);
  const settled = await Promise.allSettled(angles.map(async (angle) => {
    const reply = await input.chat(worldConceptMessages({ words, piece: input.piece, angle, card: input.card }), "designer");
    const draft = parseWorldConcept(extractJson<Record<string, unknown>>(reply), angle);
    if (!draft || input.critic === false) return draft;
    /*
     * THE CRITIC'S READ (#128 step 4, 2026-09-03): the draft goes back in a
     * second role and comes back revised, its critique as the thinking the
     * card shows. A thin or thrown revision leaves the draft standing; a bad
     * second read never costs the artist the first. Both calls are on the
     * pass record.
     */
    try {
      const second = await input.chat(worldConceptCritiqueMessages({ concept: draft, words, castPolicy: input.piece.castPolicy, card: input.card }), "critic");
      const revised = parseWorldConcept(extractJson<Record<string, unknown>>(second), angle);
      return revised ? { ...revised, thinking: `CRITIC: ${revised.thinking}`.slice(0, 900) } : draft;
    } catch {
      return draft;
    }
  }));
  const seen = new Set<string>();
  return settled
    .filter((result): result is PromiseFulfilledResult<WorldConcept | null> => result.status === "fulfilled")
    .map((result) => result.value)
    .filter((concept): concept is WorldConcept => concept !== null)
    .filter((concept) => {
      /*
       * A DUPLICATE IS THE SAME WORLD, NOT THE SAME NAME. Keyed on the title
       * alone, a treatment-driven design (#130 step 1) came back as ONE world:
       * all three angles named theirs after the piece and two were thrown
       * away. The design's opening is part of the key, so three readings that
       * share a name survive and a repeated answer still folds.
       */
      const key = `${concept.title.toLowerCase()}|${concept.design.toLowerCase().slice(0, 80)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * A DESIGNED WORLD BECOMES THE BOARD'S LOOK, never a library entry (#118).
 *
 * The four blocks map onto the board's contract: the design is the world,
 * the target is the staging, the style block is the film look, the tags are
 * the tags. That contract is what every sketch prompt composes after the
 * panel's own beat (`composeStoryboardSketchPrompt`: world and staging on
 * every medium, the film look on the colour ones) and what every keyframe
 * composes with the tags as well -- so "use it" IS the world reaching every
 * picture, and a test holds the reach.
 *
 * THE CAP IS CUT AT A SENTENCE. A field is capped at
 * `STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS`, and a design is prose that
 * runs past it. Cut at the cap, the owner's first lock ended "The worl" and
 * every sketch was prompted with that fragment. The cut now falls on the
 * last full stop inside the cap, or the last space when the prose has none.
 */
export function worldConceptStyleContract(
  concept: Pick<WorldConcept, "tags" | "target" | "design" | "style">,
  base: StoryboardStyleContractV1,
): StoryboardStyleContractV1 {
  return {
    ...base,
    world: cutAtSentence(concept.design.trim(), STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS),
    staging: cutAtSentence(concept.target.join(", "), STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS),
    light: "",
    filmLook: cutAtSentence(concept.style.join(", "), STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS),
    tags: cutAtSentence(concept.tags.join(", "), STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS),
    styleTags: "",
  };
}

/**
 * THE WORDS A BRAIN PASS IS HANDED, AND HOW MUCH OF THE SOURCE THEY ARE (#151).
 * The cut is `cutAtSentence`'s; what this adds is the count, so the pass can
 * record "read N of M characters" instead of reading part of a treatment in
 * silence.
 */
export function readAtSentence(text: string, max: number): { readonly words: string; readonly read: StoryboardSourceReadV1 } {
  const whole = text.trim();
  const words = cutAtSentence(whole, max);
  return { words, read: { readChars: words.length, totalChars: whole.length } };
}

/** Whole text under the cap; otherwise through the last full stop under it, else the last space, else the hard cut. */
export function cutAtSentence(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const head = trimmed.slice(0, max);
  const stop = head.lastIndexOf(".");
  if (stop > 0) return head.slice(0, stop + 1).trim();
  const space = head.lastIndexOf(" ");
  return (space > 0 ? head.slice(0, space) : head).trim();
}
