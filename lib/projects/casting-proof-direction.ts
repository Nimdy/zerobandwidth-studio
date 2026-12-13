import {
  STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS,
  type StoryboardBoardV1,
  type StoryboardCastingCardV1,
  type StoryboardConceptV1,
} from "./storyboard-board-types";

/**
 * Future proof concepts carry the artist's card and selected look. They do not
 * infer a pose, a physical world or a rendering treatment from the card kind
 * or sketch medium. The concept's existing snapshot freezes these blocks when
 * a Run is admitted; this composer never reinterprets a historical snapshot.
 */
export function composeCastingProofDirection(
  card: Pick<StoryboardCastingCardV1, "name" | "picture" | "description">,
  board: Pick<StoryboardBoardV1, "styleContract">,
  look: { readonly filmLook: string; readonly tags: string; readonly world: string },
): Pick<StoryboardConceptV1, "title" | "tags" | "target" | "design" | "style"> {
  const phrases = (text: string) => text.split(",").map(part => part.trim()).filter(Boolean);
  return {
    title: card.name.slice(0, 60),
    tags: phrases(look.tags).slice(0, 6),
    target: [card.name],
    design: [card.picture, card.description].filter(text => text.length > 0)
      .join("\n").slice(0, STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS),
    // Keep both authored fields whole: splitting a long film look into twelve
    // entries previously crowded the separate rendering treatment out.
    style: [look.filmLook, board.styleContract?.styleTags ?? ""].filter(text => text.trim().length > 0),
  };
}
