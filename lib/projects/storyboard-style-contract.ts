/*
 * TYPE-ONLY, and deliberately so: `storyboard-board-types` imports the sketch
 * language helper from THIS file, so a value import would close a cycle. A
 * `import type` is erased at compile time and cannot.
 */
import type { StoryboardSketchMedium } from "./storyboard-board-types";

/**
 * ONE BOARD, ONE LOOK -- and the two layers that must never be confused.
 *
 * Measured 2026-08-27. Five panels of one board were written by hand with the
 * same style sentence repeated verbatim in every panel's prompt:
 *
 *   "Cold blue-grey daylight against one warm sodium lamp, deep shadow, no
 *    saturated colour. Wide and static, architecture and weather carrying the
 *    frame, no people anywhere."
 *
 * They came back in FIVE DIFFERENT MEDIA -- a grey wash, a coloured
 * architectural drawing with green trees and a yellow platform edge, a
 * photographic grey, a loose pencil, and a line drawing with the paper edge
 * showing. Thematically they cohered: no people, overcast, wet, wide, patient.
 * Visually they looked like five different artists.
 *
 * The cause was not the model and not the repetition. It was that the sentence
 * described the FILM -- what the finished video looks like, in colour -- and
 * the thing being rendered was a monochrome graphite sketch. The two fought,
 * and the model split the difference differently every time.
 *
 * So a storyboard has TWO style layers with DIFFERENT DESTINATIONS:
 *
 *   the SKETCH layer   what a proof panel looks like. Tonal, never chromatic.
 *                      Composed into every panel's prompt by this module.
 *
 *   the FILM layer     what the finished video looks like. Colour, grade, lens.
 *                      Carried to the project when a board is approved, and
 *                      composed into a sketch ONLY when the board's medium can
 *                      use it.
 *
 * That split is the whole point of this file, and it is enforced HERE rather
 * than by discipline: `storyboardStyleContractSketchLanguage` does not read
 * `filmLook` at all. What changed is that the sketch composer appends it
 * separately when the medium is a colour one, so this function stays the
 * three-field one it has always been and the decision lives at the one place
 * that knows the medium.
 *
 * IT USED TO SAY "NEVER", and that was right while graphite was the only
 * medium there could be. It stopped being right when the medium became a slot:
 * both colour clauses say "the palette above", and with `filmLook` withheld and
 * hue advised against in the other three fields, "above" resolved to nothing.
 * A producer picked a colour medium, wrote their palette, and got grey.
 *
 * On graphite it is still withheld, and that half is measured rather than
 * assumed: a monochrome clause does not survive saturated colour language,
 * which is the five-media failure the medium clause exists to prevent.
 *
 * A producer who types a colour world into the wrong box still gets an advisory
 * (below), because on a graphite board that is still the wrong box.
 *
 * `STORYBOARD_SKETCH_STYLE_CLAUSE` in `storyboard-board-types.ts` is a THIRD
 * thing and is not authored at all: it is the engine's own statement of the
 * medium, it is always last so it wins, and it is versioned separately.
 */

/**
 * The version exists so a change to what a contract MEANS is visible as a
 * divergence rather than silently altering what a re-render produces. Bump it
 * when the composition changes, not when a producer edits their own words.
 *
 * THIS COMMENT USED TO SAY the bump itself "re-composes every panel prompt on
 * every board, which changes every source SHA and marks every rendered panel
 * stale". It does not, and believing it would misprice exactly the change that
 * caught it. The panel source snapshot hashes the composed PROMPT plus
 * `STORYBOARD_SKETCH_STYLE_VERSION` -- this number is not in it, and nothing in
 * the tree branches on it. What stales panels is a change to what the composers
 * EMIT; the bump is the record that such a change happened, not its mechanism.
 *
 * Bumped to 2 on 2026-08-31 with the two film-layer tag fields below, which
 * changed what `composeStoryboardKeyframePrompt` emits while leaving every
 * sketch prompt byte-identical.
 *
 * Bumped to 3 the same day, when `styleTags` became the SKETCH idiom too: a
 * board carrying a rendering treatment now composes it in place of the medium
 * clause, so the sketch prompt does move and every rendered panel on such a
 * board is stale. Free at the time -- no panel had been rendered anywhere --
 * and not free again. See `styleTags`.
 */
export const STORYBOARD_STYLE_CONTRACT_VERSION = 3 as const;

/**
 * Per field, not per contract.
 *
 * 1,000 SINCE 2026-09-02, from 400. The Director's designed worlds (#118) are
 * written by the local brain and run 75-85 words -- 480-530 characters for
 * the owner's three -- and the 400 cap cut every one of them mid-sentence
 * ("The worl") before it reached a single sketch. The owner: "we are feeding
 * a local LLM to do [things] so raise it based on what is reasonable." A
 * thousand holds twice the design the brain writes and is still a field,
 * not an essay.
 *
 * WHAT MOVES WITH IT, by derivation rather than by hand: the panel lane's
 * admission ceiling (`storyboard-panel-workflow-package-contract`), the
 * sketch-language bound below, and the editor's maxLength. The text encoders
 * do not: both z-image's and Qwen's on this rig take any length
 * (`max_length=99999999` in ComfyUI's `z_image.py` and `qwen_image.py`).
 *
 * WHAT DOES NOT MOVE: a shot's keyframe prompt is still bounded by
 * `PROMPT_TEXT_MAX_LENGTH` (2,000), and it composes the beat with all six
 * fields. Six fields at this cap cannot fit it, and neither could six at
 * 400. That has always been the shot plan's advisory
 * (`storyboard-shot-plan`: "the build will refuse the whole board"), per
 * panel, before Build. A designed world runs about 1,300 characters across
 * its four blocks, which with a long beat leaves headroom of a few hundred.
 */
export const STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS = 1_000;

/**
 * The longest string `storyboardStyleContractSketchLanguage` can return: three
 * shared fields at their cap, joined by two ". " seams.
 *
 * Exported because the panel lane's ADMISSION ceiling is derived from it. If
 * that ceiling does not grow with this, a producer who fills both a long panel
 * prompt and a long contract is refused at admission -- long after saving both,
 * with a message about a limit no editor ever showed them. `filmLook` is
 * excluded here because this constant measures the THREE-FIELD helper, which
 * never reads it. That is not the same as "it never reaches a sketch prompt",
 * which this comment used to say and which stopped being true when the colour
 * media shipped: the composer adds `filmLook` on every medium except graphite.
 * The admission ceiling accounts for it separately -- see the
 * `+ 2 + STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS` term in
 * `storyboard-panel-workflow-package-contract.ts` -- so a colour board is not
 * refused for a prompt it composed legally.
 */
export const STORYBOARD_STYLE_CONTRACT_MAX_SKETCH_LANGUAGE =
  STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS * 3 + ". ".length * 2;

/**
 * THE STILL'S FINISH (#135). Short positive tokens the from-sketch composer
 * reads, never a paragraph. Absent / `unset` means "as the film look reads"
 * and composes no extra clause. This field does not reach a sketch: the
 * sketch has a medium; the still has a finish.
 *
 * Not a recipe bump. Same package, same slots, same snapshot keys. Changing
 * it recomposes the still instruction and stales adopted from-sketch stills.
 */
export const STORYBOARD_STILL_FINISHES = Object.freeze([
  Object.freeze({ id: "unset", label: "as the film look reads", clause: "" }),
  Object.freeze({
    id: "anime-cel",
    label: "anime cel",
    clause: "flat cel-shaded anime illustration, clean confident linework, luminous flat fills",
  }),
  Object.freeze({
    id: "charcoal",
    label: "charcoal",
    clause: "charcoal on paper, visible grain, tonal hatching",
  }),
  Object.freeze({
    id: "pencil",
    label: "pencil",
    clause: "graphite pencil drawing, hatched tone",
  }),
  Object.freeze({
    id: "cartoon",
    label: "cartoon",
    clause: "bold cartoon line, flat colour fills",
  }),
  Object.freeze({
    id: "painterly",
    label: "painterly",
    clause: "painterly brushwork, visible strokes",
  }),
  Object.freeze({
    id: "hyper-real-fantasy",
    label: "hyper-real fantasy",
    clause: "hyper-real fantasy illustration, fine material detail",
  }),
  Object.freeze({
    id: "photoreal",
    label: "photoreal",
    clause: "photoreal photographic finish",
  }),
] as const);

export type StoryboardStillFinishId = (typeof STORYBOARD_STILL_FINISHES)[number]["id"];

export const STORYBOARD_STILL_FINISH_DEFAULT: StoryboardStillFinishId = "unset";

export function isStoryboardStillFinishId(value: unknown): value is StoryboardStillFinishId {
  return STORYBOARD_STILL_FINISHES.some((entry) => entry.id === value);
}

export function storyboardStillFinishClause(id: StoryboardStillFinishId | undefined): string {
  const entry = STORYBOARD_STILL_FINISHES.find((item) => item.id === (id ?? STORYBOARD_STILL_FINISH_DEFAULT));
  return entry?.clause ?? "";
}

export interface StoryboardStyleContractV1 {
  readonly version: typeof STORYBOARD_STYLE_CONTRACT_VERSION;
  /**
   * SKETCH LAYER. Subject matter and place language shared by every panel:
   * "post-industrial rail infrastructure, wet, empty, pre-dawn".
   *
   * This is the "hard prompt" half of the producer's own framing -- the thing
   * that makes five panels read as one film without binding any of them to a
   * location record. Nothing here is an id and nothing here is looked up.
   */
  readonly world: string;
  /**
   * SKETCH LAYER. The framing and composition rule: "wide and static,
   * architecture carries the frame, horizon low".
   *
   * Stated PHYSICALLY, for the reason recorded in AGENTS.md section 9: on the
   * two-reference keyframe lane "close" is not an instruction and "waist-up,
   * filling the frame" is. The same is true of a sketch.
   */
  readonly staging: string;
  /*
   * A NOTE ON POPULATION, observed 2026-08-27 and worth stating where the field
   * is defined.
   *
   * A board whose staging read "waist-up on people and wide on the depot, faces
   * large and turned to camera when present" rendered CROWDS on to empty rail
   * platforms -- commuters in every wide frame -- although not one of its nine
   * panels mentioned a person other than the single performer. A board whose
   * staging read "figures absent" rendered consistently empty frames from very
   * similar subject matter.
   *
   * So this field decides who is in shot across the WHOLE board, more strongly
   * than any individual panel's words, and a generic mention of "people" here
   * populates frames meant to be deserted. State the population you want
   * positively -- "deserted", "empty of people", "one figure alone" -- because
   * at cfg 1 a negative is not evaluated at all.
   *
   * CONFIRMED BY A CONTROLLED RUN the same day: three panels rendered twice,
   * same seeds, same text, same world and light, with ONLY this field changed.
   *
   *   "waist-up on people ... faces large ... when present"  ~5, ~2, ~5 figures
   *   "figures absent, the place deserted"                   1 distant, 1 tiny, 0
   *
   * Roughly twelve figures against two, from one field. It is the strongest
   * single lever on the board, and it reaches frames whose own words describe
   * nobody at all.
   */
  /**
   * SKETCH LAYER, and the one that has to be written tonally rather than
   * chromatically. Graphite renders LIGHT perfectly well -- "one hard source,
   * deep shadow, high contrast" is entirely drawable -- but it cannot render
   * hue, and asking it to is what produced five media from one sentence.
   */
  readonly light: string;
  /**
   * FILM LAYER. The colour world, grade and lens of the finished video.
   *
   * This is deliberately NOT reachable from
   * `storyboardStyleContractSketchLanguage`. It exists so the producer can
   * decide the look once, at planning time, and have it travel to the project
   * when the board is approved -- which is where colour finally means
   * something.
   */
  readonly filmLook: string;
  /**
   * FILM LAYER. Genre taxonomy, and the LEADING slot: "Tech Noir, Glitch Art".
   *
   * Measured 2026-08-31 across 43 renders on one subject and one seed: with no
   * style language at all z-image returns a photograph, so a style that comes
   * back photoreal did NOTHING -- it failed silently by handing back the
   * default. Format tags are what reliably move it, and a bare artist name is
   * not: `Arcane by Fortiche` alone returned a photograph indistinguishable
   * from the control, while the same name appended to a format's tags changed
   * the treatment decisively. Taxonomy therefore leads and treatment trails,
   * and they are two fields rather than one because that position was measured.
   *
   * THE TAXONOMY NEVER REACHES A SKETCH, and that is still true after the
   * derived idiom landed. A sketch states one rendering instruction; genre
   * taxonomy is not one, and `storyboardStyleContractSketchLanguage` does not
   * read this field and must not. It reaches the keyframe, where the finished
   * film is what is being described.
   *
   * Its sibling `styleTags` is the one that changed -- see there.
   */
  readonly tags: string;
  /**
   * THE RENDERING TREATMENT: "heavy film grain, lens flare, machine vision".
   * The trailing slot, which the 43 renders record as doing the heavy lifting.
   *
   * IT REACHES BOTH LANES, and it is the only field on this contract that does
   * so by REPLACING something rather than joining it.
   *
   * On a keyframe it trails the prose, like any other field. On a SKETCH it
   * states the idiom, and the engine's medium clause is not composed at all --
   * see `storyboardStyleSketchClause` in `storyboard-board-types`. That is #81's
   * actual complaint answered: three creative directions for one piece came back
   * ending in a byte-identical rendering clause, because the medium was stated
   * on every board and won every arm. Fixing the medium to a single value was
   * not a solution to that, it was the thing itself.
   *
   * Replacing rather than appending is not a preference. Two rendering
   * instructions in one prompt is the five-media failure documented at the top
   * of this file, so the rule is one statement, whoever makes it.
   *
   * CONSEQUENCE, stated where it will be read before an edit: this field is
   * inside the composed sketch prompt, which is inside the panel source SHA. A
   * board with a treatment stales every rendered panel when this changes, unlike
   * every other field here. The editor says so.
   */
  readonly styleTags: string;
  /**
   * STILL LAYER (#135). How the still from a sketch is finished. Closed ids
   * from `STORYBOARD_STILL_FINISHES`. Does not reach a sketch. `unset` composes
   * no extra clause.
   */
  readonly finish: StoryboardStillFinishId;
}

export function emptyStoryboardStyleContract(): StoryboardStyleContractV1 {
  return {
    version: STORYBOARD_STYLE_CONTRACT_VERSION,
    world: "",
    staging: "",
    light: "",
    filmLook: "",
    tags: "",
    styleTags: "",
    finish: STORYBOARD_STILL_FINISH_DEFAULT,
  };
}

function field(value: unknown): string {
  return typeof value === "string"
    ? value.trim().slice(0, STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS)
    : "";
}

/**
 * Parse a stored contract, tolerating its total absence.
 *
 * Every board written before this module existed has no contract at all, and
 * an empty one composes to nothing, so those boards keep rendering exactly as
 * they did. That is the migration: there isn't one.
 */
export function parseStoryboardStyleContract(value: unknown): StoryboardStyleContractV1 {
  if (!value || typeof value !== "object") return emptyStoryboardStyleContract();
  const raw = value as Record<string, unknown>;
  return {
    version: STORYBOARD_STYLE_CONTRACT_VERSION,
    world: field(raw.world),
    staging: field(raw.staging),
    light: field(raw.light),
    filmLook: field(raw.filmLook),
    tags: field(raw.tags),
    styleTags: field(raw.styleTags),
    finish: isStoryboardStillFinishId(raw.finish) ? raw.finish : STORYBOARD_STILL_FINISH_DEFAULT,
  };
}

/**
 * EVERY AUTHORED FIELD, as one list, because hand-written copies of it have
 * already drifted twice on this contract.
 *
 * `dirty` in the style editor was a literal four-key array; when `fidelity` was
 * added it was extended and when `medium` was added it was not, which left Save
 * disabled on a change the producer had just made and Revert unable to undo it.
 * The same array shape appears in the emptiness check and in the stored-style
 * signature. A new field has to reach all of them, and the only reliable way to
 * make that true is for there to be one of them.
 *
 * `version` is excluded because it is stamped, never authored.
 */
export const STORYBOARD_STYLE_CONTRACT_TEXT_FIELDS = [
  "world", "staging", "light", "filmLook", "tags", "styleTags",
] as const satisfies readonly (keyof Omit<StoryboardStyleContractV1, "version" | "finish">)[];

/**
 * Every authored field, including the still finish. The prose list above is
 * the sketch-and-film words; `finish` is a closed id that does not reach a
 * sketch. Dirty/Revert/empty have to see it or Save stays disabled on a
 * finish-only change.
 */
export const STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS = [
  ...STORYBOARD_STYLE_CONTRACT_TEXT_FIELDS,
  "finish",
] as const satisfies readonly (keyof Omit<StoryboardStyleContractV1, "version">)[];

export function storyboardStyleContractIsEmpty(contract: StoryboardStyleContractV1): boolean {
  /*
   * EVERY field, including the two tag ones and the still finish. A contract
   * carrying only an adopted style's tags is not empty: it changes what every
   * keyframe composes, and a caller that skipped it on "empty" would drop the
   * producer's whole adoption. Read off the authored list so a new field
   * cannot be missed here.
   */
  return STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS.every((key) => {
    const value = contract[key] ?? "";
    if (key === "finish") return value === STORYBOARD_STILL_FINISH_DEFAULT || value === "";
    return !String(value).trim();
  });
}

/**
 * The SHARED half, as one sentence-joined string, ready to compose into a
 * panel prompt. `filmLook` is not read here and must never be.
 *
 * Returns "" when nothing shared is authored, so composition can stay a plain
 * concatenation without a special case at the call site.
 */
export function storyboardStyleContractSketchLanguage(
  contract: StoryboardStyleContractV1,
): string {
  return storyboardStyleContractSketchLanguageParts(contract).map((part) => part.text).join(". ");
}

/**
 * The same three fields as named pieces, seams stripped and empties dropped:
 * what the sketch language joins. The segmented composer reads these so a
 * board check can name the FIELD a word came from; the join above reads them
 * so the two cannot drift.
 */
export function storyboardStyleContractSketchLanguageParts(
  contract: StoryboardStyleContractV1,
): { readonly field: "world" | "staging" | "light"; readonly text: string }[] {
  return (["world", "staging", "light"] as const)
    .map((field) => ({ field, text: contract[field].trim().replace(/[.\s]+$/, "") }))
    .filter((part) => part.text.length > 0);
}

/**
 * THE FOUR PROSE fields, for a KEYFRAME rather than a sketch.
 *
 * THIS IS WHAT THE LAYER SPLIT WAS FOR, and it is worth stating plainly because
 * it looks at first like the split being violated. It is the opposite.
 *
 * A GRAPHITE sketch takes the three tonal fields and the engine's
 * medium clause. A KEYFRAME is a photographic frame of the finished film, so it
 * takes the same three AND the colour world -- and no medium clause at all,
 * because there is no medium to override.
 *
 * So the contract is not "three fields plus one that goes unused". Every field
 * reaches the render; `filmLook` simply reaches it one stage later, where colour
 * finally means something. The board plans in grey and the project shoots in
 * colour, from one authored description.
 *
 * THE TWO TAG FIELDS ARE HERE TOO, so this helper composes all six and the
 * keyframe composer stays the shape it was. They bracket the prose: taxonomy
 * first, then the world, then the rendering treatment.
 *
 * RELATIVE ORDER IS KEPT AND ABSOLUTE POSITION IS NOT, deliberately. The style
 * library measured its grammar in a labelled four-section prompt where taxonomy
 * leads the whole thing and treatment closes it; a first pass at this change
 * reproduced those positions in the composer and had to be backed out, because
 * putting taxonomy in front of the producer's authored words breaks the tested
 * invariant that the producer's words lead both compositions byte for byte --
 * and it broke it on an extrapolation. `composeStoryboardSketchPrompt`'s own
 * five-render table, measured on this rig in exactly this unlabelled prose
 * shape, reads "POSITION DOES NOTHING AND WORDING DOES EVERYTHING".
 *
 * So: bracketing order, because that is what the 43 renders actually varied;
 * not absolute position, because the one measurement taken in this prompt shape
 * says it buys nothing and it would cost a documented invariant.
 */
export function storyboardStyleContractKeyframeLanguage(
  contract: StoryboardStyleContractV1,
): string {
  return storyboardStyleContractKeyframeLanguageParts(contract).map((part) => part.text).join(". ");
}

/** The six fields as named pieces, in the keyframe language's order; see `storyboardStyleContractSketchLanguageParts`. */
export function storyboardStyleContractKeyframeLanguageParts(
  contract: StoryboardStyleContractV1,
): { readonly field: "tags" | "world" | "staging" | "light" | "filmLook" | "styleTags"; readonly text: string }[] {
  /*
   * Tolerant of an absent field for the reason `StoryboardBoardV1` states
   * about its own: there is no board parser, `readDb` casts stored JSON
   * straight to this type, and the two tag fields are absent from every board
   * written before 2026-08-31. Absent reads as empty and composes to nothing,
   * which is the migration every other field on this contract already got.
   */
  const fields = ["tags", "world", "staging", "light", "filmLook", "styleTags"] as const;
  return fields
    /*
     * THE `?? ""` IS HERE AND ONLY HERE. It was also written on the two tag
     * entries until a break-test showed that mutation changed nothing -- this
     * map already absorbed it, so the second copy was dead defensive code that
     * read as the guard. One rule, one place: a reader looking for what
     * tolerates an absent field now finds exactly one thing.
     */
    .map((field) => ({ field, text: ((contract[field] as string | undefined) ?? "").trim().replace(/[.\s]+$/, "") }))
    .filter((part) => part.text.length > 0);
}

/*
 * The hue names an advisory looks for in the SHARED fields.
 *
 * Greyscale words are deliberately absent: "charcoal", "grey", "black" and
 * "white" are exactly what a graphite sketch SHOULD be described in, so
 * flagging them would train the producer to delete the useful half.
 *
 * "blue-grey" trips this on `blue`, and that is correct rather than a false
 * positive -- it is the precise phrase from the measurement above that put a
 * blue sky into a monochrome panel.
 */
const HUE_WORDS = [
  "red", "orange", "yellow", "green", "blue", "indigo", "violet", "purple",
  "pink", "cyan", "magenta", "teal", "turquoise", "amber", "crimson", "scarlet",
  "azure", "emerald", "golden", "gold", "silver", "bronze", "copper", "rust",
  "ochre", "sepia", "sodium", "neon", "pastel", "saturated", "desaturated",
] as const;

/** The hue words a piece of prose names, in list order. Empty when it names none. */
export function storyboardHueWordsIn(text: string): readonly string[] {
  return HUE_WORDS.filter((hue) => hueMentioned(text, hue));
}

/**
 * THE MEDIA THAT CANNOT SHOW A HUE, and the one place that says so.
 *
 * It decides three things at once, on both lanes of the sketch composer: the
 * film look stays OUT of the sketch language (measured 2026-09-04 on one
 * panel and one seed: with the Neon Steelwave palette composed beside a
 * pencil idiom the panel came back a neon CGI figure, _00009_; with it
 * withheld, a pencil drawing, _00010_); a derived treatment closes with the
 * monochrome scaffold instead of pointing at a palette that is not there; and
 * the contract editor and the guided face say "monochrome" to the producer.
 *
 * Here rather than beside the media table because `storyboard-board-types`
 * imports from this file, and the advisory below needs the answer too. Used
 * to read `medium === "graphite"` in five places, which is how the second
 * monochrome medium would have kept the palette in four of them.
 */
export const STORYBOARD_MONOCHROME_MEDIA: ReadonlySet<StoryboardSketchMedium> =
  new Set<StoryboardSketchMedium>(["graphite", "storyboard-pencil", "ink-marker", "blue-line-rough", "charcoal-thumbnail"]);

/*
 * Negative phrasing, which is not merely weak here but UNEVALUATED.
 *
 * AGENTS.md section 8: "at cfg 1 a negative is not weak but *not evaluated*".
 * The sketch lane runs z-image at cfg 1, so "no people anywhere" is spent text
 * -- and the demo board above proves it is spent in a specific way, because
 * that exact clause was in all five prompts and the panels were empty for a
 * different reason (nothing asked for a person). "Empty of people" states the
 * same thing on the positive side, where it is actually read.
 */
const NEGATIVE_PHRASES = [
  /\bno\s+\w/i,
  /\bnot\s+\w/i,
  /\bwithout\b/i,
  /\bavoid\b/i,
  /\bexclude\b/i,
  /\bnever\b/i,
];

/*
 * Camera vocabulary, which belongs to the ARROWS and not to any prose.
 *
 * Two independent reasons, both recorded rather than assumed. `Shot.cameraMove`
 * blocks BOTH keyframe policies and is pinned null inside both hashed snapshots
 * (docs/STORYBOARD_CAMERA_MOVE_TRAP.md), which is why this board carries camera
 * as a drawn arrow at all. And AGENTS.md section 9 records what naming the
 * camera in a prompt actually did: an MSR control clause mentioning the camera
 * made the model PAN until a performer left the frame entirely.
 *
 * A per-panel move is already authored, already drawn and already excluded from
 * the composed prompt. A board contract repeating it in prose puts it back into
 * the one place the design keeps it out of.
 */
export const STORYBOARD_CAMERA_WORDS = [
  /*
   * ONLY UNAMBIGUOUS CAMERA LANGUAGE. Precision beats recall here, because a
   * noisy advisory trains a producer to ignore advisories -- which is worse
   * than not having one.
   *
   * The first list had bare "track", "crane", "tilt", "pan" and "dolly" in it,
   * and a real 6-panel board about a RAIL DEPOT tripped it three times on
   * "a single track vibrates", "the track surface" and "across the track".
   * Every one a noun. A depot also has cranes; a head has a tilt; a kitchen has
   * a pan.
   *
   * So what is matched now is the vocabulary's own hyphenated move ids, which
   * cannot be anything else, plus multi-word phrases that only ever mean the
   * camera. "The camera tracks left" is still caught, by `camera`.
   */
  "camera",
  "push-in", "descent-push-in",
  "pull-back", "crane-pull-back", "pull-back-stops",
  "lateral-tracking", "tilt-up", "crane-tilt-up", "tilt-drift", "micro-drift",
  "static-sway", "static-morph",
  "tracking shot", "dolly in", "dolly out", "dolly shot",
  "zoom in", "zoom out", "whip pan", "handheld",
] as const;

/*
 * Matches a hue word and its ordinary inflections.
 *
 * A bare `\bword\b` misses exactly the forms a producer actually writes: the
 * local brain proposed "rusted iron beams" and "muted greens" on 2026-08-27 and
 * neither tripped the advisory, because the stored words are "rust" and
 * "green". The trailing boundary is what dropped them.
 *
 * The optional doubled final letter is for "reddish", which English spells with
 * two d's; without it the pattern reads "red" + "ish" and misses.
 *
 * The suffix group is deliberately short. Anything looser starts matching
 * inside unrelated words -- "red" inside "reduce" is the obvious one, and it is
 * why the leading \b stays and why this is not a substring test.
 */
function huePattern(hue: string, flags: string): RegExp {
  const doubled = hue.slice(-1);
  return new RegExp(`\\b${hue}${doubled}?(?:s|es|ed|ish|en)?\\b`, flags);
}

function hueMentioned(text: string, hue: string): boolean {
  return huePattern(hue, "i").test(text);
}

/**
 * The same prose cut into runs, each marked when it is a hue word the finder
 * above names -- so a review can show the artist exactly which words a
 * revision takes out, by the one rule that raised them. Joined, the runs are
 * the text unchanged.
 */
export function storyboardHueWordRuns(text: string): readonly { readonly text: string; readonly hue: boolean }[] {
  const marks: [number, number][] = [];
  for (const hue of storyboardHueWordsIn(text)) {
    for (const match of text.matchAll(huePattern(hue, "gi"))) marks.push([match.index, match.index + match[0].length]);
  }
  marks.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const runs: { text: string; hue: boolean }[] = [];
  let cursor = 0;
  for (const [start, end] of marks) {
    if (start < cursor) continue;
    if (start > cursor) runs.push({ text: text.slice(cursor, start), hue: false });
    runs.push({ text: text.slice(start, end), hue: true });
    cursor = end;
  }
  if (cursor < text.length) runs.push({ text: text.slice(cursor), hue: false });
  return runs;
}

/**
 * Camera language found in prose that should not carry any.
 *
 * Shared, because two surfaces need the same answer: the board's style contract
 * and the panels a language model writes. The model was told not to name the
 * camera and did anyway -- "the same rail junction, now with a subtle
 * descent-push-in on the synth rig" came back from a real generation on
 * 2026-08-27 -- and that text flows on into the KEYFRAME prompt, where naming
 * the camera is the trap AGENTS.md section 9 records moving a shot far enough to
 * lose a performer out of frame.
 */
/*
 * "TURNED TO CAMERA" IS NOT A CAMERA INSTRUCTION, it is where the subject looks.
 *
 * And it is not a marginal case: AGENTS.md section 9 quotes the prompt that
 * WORKED on a two-hander as "both faces large and turned to the camera". An
 * advisory that flags the repo's own best-known-good phrasing is worse than no
 * advisory, so these idioms are removed before the word search runs.
 */
const SUBJECT_ORIENTATION =
  /\b(?:turned|turn|facing|face|faces|look|looks|looking|angled|oriented)\s+(?:(?:\w+\s+){0,2}(?:to|towards?|at|into)\s+)?(?:the\s+)?camera\b/gi;

/**
 * NEGATIONS IN WORDS THAT BECOME A PROMPT.
 *
 * A sibling of `storyboardCameraWordsIn`, and it exists for the same reason:
 * the writer's brief forbids the thing and a 4B writer does it anyway. The hue
 * lane's own note says so in as many words, and negations behave identically.
 *
 * Why it matters more than it reads: on this stack a negation in a positive
 * prompt IS the word. At cfg 1 there is no negative channel, and node 1008 of
 * the two-stage template was proven dead BY RENDER — output pixel-identical
 * filled or empty (MEASURED_REFERENCE §8w, §8ad, §8ar). "no people" put a
 * figure into a clean plate at the same seed positive phrasing left empty.
 *
 * MEASURED ON THE DIRECTOR, 2026-09-21: one real brief driven end to end gave
 * SIX bound shot prompts, and all six tripped this repo's advisories — "no
 * shadow" reached four of them from a single board-level `staging` clause, and
 * motion read "No movement", "not pulse", "No change". Adding the rule to every
 * brain prompt that writes such text did NOT fix it: a re-run still produced
 * eight. The concept was silence, and the writer expresses absence by negating.
 * So this is the code half, which is how the hue problem was already solved.
 *
 * REPORTED, NOT STRIPPED — the same call the camera note makes. Cutting "no"
 * out of a sentence inverts its meaning, which is far worse than flagging it.
 */
const NEGATION_PHRASE =
  /\b(?:no|not|without|never|neither|nor|lacking|devoid\s+of|free\s+of|empty\s+of|absent|missing)\b(?:\s+\w+){0,2}/gi;

/*
 * Idioms that read as a negation to a word search and are not one, removed
 * before the search runs — the same courtesy `storyboardCameraWordsIn` pays to
 * "turned to camera". An advisory that fires on ordinary prose is one an artist
 * learns to dismiss, which costs the rules that matter.
 */
const NOT_A_NEGATION =
  /\b(?:no\.|number|nor'?easter|nothing\s+but|not\s+only|no\s+longer\s+than|notice|notable|note[ds]?|notch|north\w*|nose|noise|node|nomad\w*|normal\w*|now\w*|novel\w*)\b/gi;

export function storyboardNegationWordsIn(text: string): readonly string[] {
  const scrubbed = (text ?? "").replace(NOT_A_NEGATION, " ");
  const found = new Set<string>();
  for (const match of scrubbed.matchAll(NEGATION_PHRASE)) {
    found.add(match[0].trim().replace(/\s+/g, " ").toLowerCase());
  }
  return Object.freeze([...found]);
}

export function storyboardCameraWordsIn(text: string): readonly string[] {
  const scrubbed = text.replace(SUBJECT_ORIENTATION, " ");
  const found = STORYBOARD_CAMERA_WORDS.filter((word) => {
    /*
     * Escaped, because the move ids contain hyphens and a raw hyphen inside a
     * character class would be a range. Word boundaries still work either side
     * of a hyphenated phrase, since the first and last characters are letters.
     */
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(scrubbed);
  });
  /*
   * Drop any match contained in a longer one. "crane-tilt-up" contains
   * "tilt-up", and both match -- reporting both reads as two problems where
   * there is one, which is the same noise this list was just narrowed to avoid.
   */
  return found.filter(
    (word) => !found.some((other) => other !== word && other.includes(word)),
  );
}

export interface StoryboardStyleContractAdvisory {
  readonly field: "world" | "staging" | "light" | "filmLook" | "tags" | "styleTags";
  readonly code: "colour-in-sketch-layer" | "negative-phrasing" | "camera-in-contract";
  readonly message: string;
}

/**
 * NON-BLOCKING advisories, in the shape this repo already uses for
 * `prompt-omits-person`: they tell a producer what a lane will do with their
 * words, and never refuse the words.
 *
 * Both codes encode a measured lesson rather than a preference, and both are
 * listed in the comments above their pattern tables.
 */
export function storyboardStyleContractAdvisories(
  contract: StoryboardStyleContractV1,
  /*
   * WHETHER THE SKETCH CAN ACTUALLY RENDER A HUE, which decides whether the
   * colour advisory below is a warning or a lie.
   *
   * `filmLook` reaches the sketch on every medium that is not graphite, so on
   * `colour-illustration` a hue in `world` DOES render and telling the producer
   * it "cannot render as hue" is simply false. It stays worth a nudge -- the
   * layer split is what keeps the two boards comparable -- but the sentence has
   * to change.
   *
   * Optional and defaulting to graphite, so the two existing callers that have
   * no medium in scope keep exactly the behaviour they had.
   */
  medium: StoryboardSketchMedium = "graphite",
): readonly StoryboardStyleContractAdvisory[] {
  const monochrome = STORYBOARD_MONOCHROME_MEDIA.has(medium);
  const advisories: StoryboardStyleContractAdvisory[] = [];
  const shared = [
    ["world", contract.world],
    ["staging", contract.staging],
    ["light", contract.light],
  ] as const;

  for (const [name, text] of shared) {
    if (!text) continue;
    const hues = storyboardHueWordsIn(text);
    if (hues.length) {
      advisories.push({
        field: name,
        code: "colour-in-sketch-layer",
        message: monochrome
          ? `A sketch on this medium is drawn without colour, so ${hues.slice(0, 3).join(", ")} cannot render as `
            + "hue and pulls each panel toward a different medium. Describe the light "
            + "tonally here, and put the colour in Film look, where it reaches the video."
          : `This board's sketches are in colour, so ${hues.slice(0, 3).join(", ")} will render `
            + "here. Colour still belongs in Film look, which already reaches a colour sketch: "
            + "keeping it in one field is what lets two boards be compared on their look alone.",
      });
    }
  }

  /*
   * NEGATIVE PHRASING IS THE ONE ADVISORY THE TAG FIELDS BELONG IN, and the two
   * they are kept out of are kept out structurally rather than by a special case
   * -- they are simply not in `shared`, which is the same mechanism that has
   * always excluded `filmLook` from the colour advisory.
   *
   * Why exclusion is right rather than convenient, measured 2026-08-31 by
   * running the 19 seeded library styles through this function:
   *
   *   `colour-in-sketch-layer`  trips on 6 of 19 -- Neon Street, 3D Animated
   *     Feature, Phosphor Terminal, Holographic UI, Chrome Retro-Future,
   *     Biopunk. In a RENDERING TREATMENT list, "neon" and "green phosphor" are
   *     the correct vocabulary; these fields are the colour layer, exactly as
   *     `filmLook` is, so flagging hue in them would be flagging them for
   *     containing what they are for.
   *
   *   `camera-in-contract`      trips on 1 of 19 -- the entry named "Security
   *     Camera", where the camera is the SUBJECT of the style and not a move.
   *     The rule it enforces is about prose that displaces a panel's arrow, and
   *     a taxonomy tag is not prose.
   *
   * An advisory that fires on a third of the library it was just wired to is
   * worse than no advisory: it trains a producer to ignore all of them, which is
   * the same reasoning that narrowed `STORYBOARD_CAMERA_WORDS`.
   *
   * This one stays because it is about how any bound POSITIVE prompt reads, and
   * these fields are bound into the keyframe prompt exactly like the others.
   */
  for (const [name, text] of [
    ...shared,
    ["filmLook", contract.filmLook] as const,
    ["tags", contract.tags] as const,
    ["styleTags", contract.styleTags] as const,
  ]) {
    if (!text) continue;
    if (NEGATIVE_PHRASES.some((pattern) => pattern.test(text))) {
      advisories.push({
        field: name,
        code: "negative-phrasing",
        message: name === "filmLook" || name === "tags" || name === "styleTags"
          /*
           * The film look reaches the CONDITIONED QWEN keyframe, which samples
           * at cfg 4, so a negative prompt IS evaluated there.
           *
           * This used to add "and the cfg-1 argument that applies to the sketch
           * fields does not". That stopped being true when the colour media
           * shipped: on any medium but graphite `filmLook` is ALSO composed
           * into the sketch prompt, which is z-image at cfg 1, where a negative
           * is not weak but unread. So both arguments apply to this field now,
           * and the advice below is if anything better founded than when it was
           * written.
           *
           * The advice survives for a different reason: this text is bound as a
           * POSITIVE prompt, and a negation inside a positive prompt is read
           * poorly at any cfg. It is the phrasing that is unreliable, not the
           * sampler that ignores it.
           */
          ? "This is bound as a positive prompt, and a negation inside one is read "
            + "unreliably. State it positively: \"desaturated\" rather than \"no "
            + "saturated colour\"."
          : "The sketch lane samples at cfg 1, where a negative is not weak but "
            + "unread. State it positively: \"empty of people\" rather than \"no "
            + "people\".",
      });
    }
  }

  for (const [name, text] of shared) {
    if (!text) continue;
    /*
     * THE SHARED DETECTOR, not a second copy. This was an inline filter for one
     * revision while `storyboardCameraWordsIn` grew the orientation scrub and
     * the hyphen escaping -- so the advisory kept flagging "turned to camera"
     * after that was fixed. Two implementations of one rule is how they drift.
     */
    const moves = storyboardCameraWordsIn(text);
    if (moves.length) {
      advisories.push({
        field: name,
        code: "camera-in-contract",
        message:
          `Camera language (${moves.slice(0, 2).join(", ")}) belongs to each panel's arrow, `
          + "not to the shared contract. Every panel already carries its own move, and "
          + "naming the camera in prompt text has moved a shot far enough to lose a "
          + "performer out of frame. Describe what the frame CONTAINS instead.",
      });
    }
  }

  return advisories;
}

/**
 * One proposed contract, as the brain returns it.
 *
 * Lives here rather than beside the route so the browser can import it without
 * reaching into `app/api`, and so the shape is stated once next to the contract
 * it wraps.
 */
export interface StoryboardStyleCandidate {
  readonly title: string;
  /** The authored steer this candidate was generated along, shown to the producer. */
  readonly direction: string;
  /**
   * The named look this candidate came from, when it came from one.
   *
   * Null only for a candidate generated along a bare prose direction, which is
   * what every candidate was before the catalog existed. A producer could not
   * refer to those: "the second one, the contrasty one" was the only handle,
   * and the title was reinvented by a 4B model on every roll.
   */
  readonly catalogId: string | null;
  readonly catalogName: string | null;
  /**
   * True when the brain failed and this is the catalog entry's own authored
   * seed, unadapted. Shown, never hidden -- it is a correct answer rather than
   * a degraded one, but it does not know anything about this concept.
   */
  readonly fromSeed: boolean;
  readonly contract: StoryboardStyleContractV1;
  /** What the lane will do badly with these words. Advisory, never a refusal. */
  readonly advisories: readonly StoryboardStyleContractAdvisory[];
}

/**
 * Parse a list of proposed creative directions arriving from a client (#80).
 *
 * The candidates round-trip through the browser -- the propose route returns
 * them, the producer reads them, and the board PATCH sends the set back to be
 * kept. So what returns is NOT trusted for having been ours: every field is
 * re-parsed and re-capped here, the same discipline the setup proposal takes
 * with a draft echoed off the client.
 *
 * Returns null for a shape that is not a list at all, so the route can answer
 * 400 rather than storing something a later read cannot make sense of. An
 * individual entry that is unusable is DROPPED rather than failing the batch:
 * losing one proposal costs a re-roll, and refusing the write loses all three.
 *
 * Capped at three, because three is what the pipeline asks for and an
 * unbounded list is a stored-size hole.
 */
export function parseStoryboardStyleCandidates(
  value: unknown,
): readonly StoryboardStyleCandidate[] | null {
  if (!Array.isArray(value)) return null;
  const out: StoryboardStyleCandidate[] = [];
  for (const raw of value.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const title = typeof entry.title === "string" ? entry.title.trim().slice(0, 200) : "";
    if (!title) continue;
    out.push({
      title,
      direction: typeof entry.direction === "string" ? entry.direction.trim().slice(0, 400) : "",
      catalogId: typeof entry.catalogId === "string" && entry.catalogId ? entry.catalogId : null,
      catalogName: typeof entry.catalogName === "string" && entry.catalogName
        ? entry.catalogName.slice(0, 200)
        : null,
      fromSeed: entry.fromSeed === true,
      contract: parseStoryboardStyleContract(entry.contract),
      /*
       * Advisories are DERIVED, never stored from the client. They are a
       * reading of the contract, so recomputing them here means a stored
       * candidate can never disagree with what the editor would say about it.
       */
      advisories: storyboardStyleContractAdvisories(parseStoryboardStyleContract(entry.contract)),
    });
  }
  return out;
}
