import {
  composeStoryboardSketchPrompt,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardSketchFigures,
  storyboardSceneSetting,
  type StoryboardBoardV1,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import { STYLE_CATALOG } from "@/lib/projects/style-catalog";
import {
  parseStoryboardStyleCandidates,
  parseStoryboardStyleContract,
} from "@/lib/projects/storyboard-style-contract";
import type { StoryboardStyleContractV1 } from "@/lib/projects/storyboard-style-contract";

/**
 * WHAT A LOOK COMPARISON IS ALLOWED TO DRAW, AND WHAT BYTES EACH ARM SUBMITS.
 *
 * ## Why this is a module rather than two functions in two components
 *
 * Two surfaces ask the same question about the same board. The style editor
 * shows a story card per proposed direction -- the producer's OWN panel drawn
 * that way -- and the bake-off draws the arms. Both have to agree BYTE FOR
 * BYTE, because that is the only identity either of them has: an arm is
 * recovered from the ledger by matching `composedPrompt` exactly, the same way
 * the CAS itself decides two renders are the same render.
 *
 * Two copies of that composition would not diverge loudly. They would diverge
 * by one clause, every recovery would miss, and both surfaces would silently
 * re-render pictures that were already on disk -- which reads as working. That
 * is AGENTS.md 8a exactly: the tests pass because they test one copy. So there
 * is one copy, and a test asserts the two callers behave the same.
 *
 * ## Why candidates displace the catalog rather than joining it
 *
 * `docs/STORYBOARD_ENGINE_BRIEF.md` stages 3-4 ask for three directions written
 * for THIS piece, each matched to a named look. The catalog's role there is to
 * SEED that generation. Comparing the eight seeds instead answers a question
 * nobody asked -- it draws the producer's panel in eight house looks, none of
 * which is what they will actually adopt, and the adapted contract they will
 * adopt is never drawn at all.
 *
 * So once a board has candidates, they ARE the comparison. Before it has any,
 * the catalog is the honest fallback: it is a real spread of looks and it is
 * what the surface has always compared.
 */
export interface StoryboardComparisonArm {
  /**
   * Stable within a board, and NOT the catalog id.
   *
   * A candidate's catalog id can repeat or be absent -- it is null for one
   * generated along a bare prose direction -- so it cannot key a list. The
   * index can, because the candidate list is persisted in order and re-parsed
   * in order.
   */
  readonly id: string;
  readonly name: string;
  readonly note: string;
  readonly contract: StoryboardStyleContractV1;
  /**
   * The named look whose shipped proof stands in for this arm before anything
   * is drawn. Null when the arm has no catalog entry behind it, in which case
   * the surface has nothing to show but the words.
   */
  readonly catalogId: string | null;
  readonly source: "candidate" | "catalog" | "library";
}

/**
 * ONE ARM FROM ONE OF THE PRODUCER'S OWN STYLES.
 *
 * The contract is the BOARD'S, with only the two style fields replaced. That is
 * what makes it a comparison rather than a swap: the world, the staging and the
 * light are what the producer wrote for this piece and must not move, or the
 * arms differ in four ways and none of them is the style.
 *
 * It is also why a library style can be compared at all. A library entry is two
 * tag lists -- it has no world and no staging and could not be a contract on its
 * own. Overlaid, it is exactly the one variable.
 */
function libraryArm(
  base: StoryboardStyleContractV1,
  style: { readonly id: string; readonly name: string; readonly note: string;
    readonly tags: readonly string[]; readonly styleTags: readonly string[] },
): StoryboardComparisonArm {
  return {
    id: `library:${style.id}`,
    name: style.name,
    note: style.note || `${style.tags.length + style.styleTags.length} tags from your library`,
    contract: { ...base, tags: style.tags.join(", "), styleTags: style.styleTags.join(", ") },
    /*
     * NO SHIPPED PROOF. A library entry carries its own proof render, but that
     * picture is of the library's fixed test subject and not of this panel --
     * showing it here would answer a different question than the one the
     * producer is asking, which is what this panel looks like in this style.
     */
    catalogId: null,
    source: "library" as const,
  };
}

/**
 * The arms this board's comparison should offer, candidates first.
 *
 * Re-parsed rather than trusted: `board.styleCandidates` is stored JSON and a
 * board written by an older build, or by hand, can carry anything. Parsing
 * returns null for a shape that is not a list, which falls back to the catalog
 * rather than throwing inside a render.
 */
export function storyboardComparisonArms(
  board: Pick<StoryboardBoardV1, "styleCandidates" | "styleContract"> | null | undefined,
  /*
   * THE PRODUCER'S OWN STYLES, offered ALONGSIDE rather than displacing.
   *
   * Candidates displace the catalog because they answer the same question
   * better -- three directions written for this piece against eight house
   * seeds. A library style answers a DIFFERENT question: not "which direction
   * for this piece" but "which of the looks I have already proven". #81 exists
   * because a shared catalog makes every project on the platform rhyme, so the
   * producer's own entries cannot be the thing that gets displaced.
   *
   * Defaulted to empty, so every existing caller composes the identical list it
   * did before and the byte-for-byte agreement between the two surfaces holds.
   */
  styles: readonly {
    readonly id: string; readonly name: string; readonly note: string;
    readonly tags: readonly string[]; readonly styleTags: readonly string[];
  }[] = [],
): readonly StoryboardComparisonArm[] {
  const candidates = board?.styleCandidates
    ? parseStoryboardStyleCandidates(board.styleCandidates)
    : null;
  const base = parseStoryboardStyleContract(board?.styleContract);
  /*
   * A style with no tags at all would overlay nothing and draw a duplicate of
   * whatever the board already is -- an arm that cannot differ from its
   * neighbour, which is worse than an absent one because the producer reads two
   * identical pictures as a broken comparison rather than an empty style.
   */
  const mine = styles
    .filter((style) => style.tags.length > 0 || style.styleTags.length > 0)
    .map((style) => libraryArm(base, style));

  if (candidates && candidates.length > 0) {
    return [
      ...candidates.map((candidate, index) => ({
        id: `candidate:${index}`,
        name: candidate.title,
        note: candidate.direction,
        contract: candidate.contract,
        catalogId: candidate.catalogId,
        source: "candidate" as const,
      })),
      ...mine,
    ];
  }
  return [
    ...STYLE_CATALOG.map((entry) => ({
      id: entry.id,
      name: entry.name,
      note: entry.note,
      contract: entry.seed,
      catalogId: entry.id,
      source: "catalog" as const,
    })),
    ...mine,
  ];
}

/**
 * WHAT TO RECORD WHEN THIS ARM IS ADOPTED, or null when there is nothing
 * honest to record.
 *
 * An arm ID IS NOT AN ADOPTABLE IDENTITY, and treating it as one was a live
 * bug. The bake-off posted the arm id straight to
 * `POST .../storyboard-board/style-adopted`, which resolves a builtin slug or a
 * library id and 400s anything else. On any board that has proposed directions
 * an arm id is `candidate:0` -- so every adoption on the normal path was
 * refused, and the refusal was swallowed by the `.catch(() => {})` that keeps a
 * telemetry failure off the save path. The one record meant to accumulate a
 * producer's taste recorded nothing, and looked like it was working.
 *
 * So the mapping is stated once, here, beside the arms it reads:
 *
 *   library    the entry's own id, which the route resolves in the library
 *   catalog    the catalog slug, which the route resolves as a builtin
 *   candidate  the SEED it was adapted from, because that is the only durable
 *              identity a candidate has -- its own id is an index into a list
 *              that is replaced wholesale on every re-proposal
 *
 * Null for a candidate written along a bare prose direction: it was adapted
 * from nothing, so there is no preference to record and a row naming an
 * invented id would be worse than no row.
 */
export function storyboardArmAdoptionId(arm: StoryboardComparisonArm): string | null {
  if (arm.source === "library") return arm.id.slice("library:".length) || null;
  if (arm.source === "catalog") return arm.id;
  return arm.catalogId;
}

/**
 * The exact bytes this panel submits under one arm.
 *
 * Everything except the contract comes from the BOARD, deliberately: a
 * comparison varies one thing. The fidelity and the medium are the producer's
 * settled choices and an arm that quietly changed them would not be comparing
 * looks.
 */
/**
 * WHAT A CONFIRMATION SHOULD SAY AFTER ADOPTING THIS ARM — stage 4's record.
 *
 * Two surfaces adopt a creative direction: the editor's "Use this direction"
 * then Save, and the bake-off's Adopt after drawing the panel in each arm. The
 * first passed the candidate's title through as `styleConfirmed`. The second
 * passed nothing, so adopting from Compare Looks styled the board and left
 * whatever confirmation was standing — a board styled by direction B while
 * recording that A was confirmed, or styled by one of three and recording none.
 * `api-client.ts` states that invariant in its own words: a board styled by a
 * direction it does not record having confirmed is "the state stage 4 exists to
 * make impossible", and one of the two callers broke it.
 *
 * A confirmation names ONE OF THE THREE DIRECTIONS, by title, because that is
 * what the producer saw and what the badge matches on. So:
 *
 *   candidate  its title — this is the confirmable thing
 *   library    null, and the same for catalog: the board is now styled by
 *              something that is not one of the offered directions, so a
 *              standing confirmation would be a false record rather than a
 *              stale one. Withdrawing is the honest write.
 *
 * The producer's preference between arms is a different record and already has
 * one — see `storyboardArmAdoptionId` above, which feeds the ledger.
 */
export function storyboardArmConfirmation(arm: StoryboardComparisonArm): string | null {
  return arm.source === "candidate" ? arm.name : null;
}

export function storyboardComparisonPrompt(
  board: StoryboardBoardV1,
  panel: StoryboardPanelV1,
  arm: StoryboardComparisonArm,
): string {
  return composeStoryboardSketchPrompt(
    panel.sketchPrompt,
    arm.contract,
    storyboardBoardSketchFidelity(board),
    panel,
    storyboardBoardSketchMedium(board),
    /* The band's setting is inside the token the ledger is matched on. */
    storyboardSceneSetting(board, panel.sceneNumber),
    false,
    /* How figures are drawn (#165) is inside that token too. */
    storyboardBoardSketchFigures(board),
  );
}

/**
 * What one already-rendered ledger holds for each arm, keyed by arm id.
 *
 * MATCHED BY EXACT COMPOSED PROMPT, never by a stored association. Compose what
 * this panel WOULD submit under an arm and compare it byte-for-byte to what the
 * ledger recorded: if the bytes are equal then that image is what that arm
 * produces for this panel, which is the same identity the CAS uses to decide
 * two renders are the same render. There is nothing to keep in sync and nothing
 * to migrate, and an arm whose words changed correctly stops matching.
 *
 * Newest wins, which is why this walks in order and keeps the first hit: the
 * history route serves newest first, and an arm re-drawn twice submitted the
 * same prompt both times. The producer is choosing a look, not a run.
 *
 * TAKES PROMPTS RATHER THAN COMPOSING THEM, so the medium axis can use it too.
 * The bake-off compares looks OR media and only the first has a style contract
 * behind it; a version that composed internally would have handled looks and
 * left the medium axis with its own inline copy of the matching rule, which is
 * the duplication this module exists to prevent.
 *
 * Structurally typed on the entry so this stays in `lib/projects` -- the shape
 * it needs is a prompt, not the client's transport type.
 */
export function storyboardRecoveredComparisonArt<
  Entry extends { readonly composedPrompt: string | null },
>(
  composed: readonly { readonly id: string; readonly prompt: string | null }[],
  entries: readonly Entry[],
): ReadonlyMap<string, Entry> {
  const found = new Map<string, Entry>();
  for (const arm of composed) {
    if (!arm.prompt) continue;
    const hit = entries.find((entry) => entry.composedPrompt === arm.prompt);
    if (hit) found.set(arm.id, hit);
  }
  return found;
}
