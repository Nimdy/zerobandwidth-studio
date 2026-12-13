import VOCABULARY from "./board-lint-vocabulary.json" with { type: "json" };
import { LTX25_MAX_SECONDS, LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  applyAdvisories,
  COMPOSITION_RULES,
  MOTION_PROMPT_RULES,
  type PromptAdvisoryCode,
  type PromptAdvisoryRule,
} from "./prompt-advisories";
import {
  STORYBOARD_DEFAULT_HOLD_SECONDS,
  STORYBOARD_MIN_HOLD_SECONDS,
  composeStoryboardSketchPromptSegments,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchFigures,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  storyboardPanelHoldSeconds,
  storyboardPlannedLanding,
  storyboardSceneSetting,
  type StoryboardBoardV1,
  type StoryboardPanelPlanV1,
  type StoryboardPanelV1,
  type StoryboardPromptSegment,
} from "./storyboard-board-types";
import {
  storyboardCameraWordsIn,
  storyboardHueWordsIn,
  storyboardStyleContractAdvisories,
  type StoryboardStyleContractV1,
} from "./storyboard-style-contract";
import { phraseBankFailingIn } from "./planning/phrase-bank";
import { hasFilmBoardPanels } from "./film-board-types";

/**
 * DETERMINISTIC BOARD CHECKS (#175, first slice; ARTIST_DIRECTOR_DESIGN §8.0-8.1).
 *
 * Pure and client-importable on purpose: the approval gate and the build read
 * these on the server, and the build panel renders the same objects the server
 * returned, so there is one definition of what each finding says.
 *
 * WHY THE FIRST FOUR CAME FIRST. T1, T3, T3b and P2 are the ones a board that
 * was approved and built got past on 2026-09-23 (`e20174a7`): scenes 3 and 4
 * were never planned, the holds summed 208.75 s against a 214.75 s song, and
 * the approval had been stamped seven hours before any panel existed. None of
 * it needs a model to see; all of it was visible in the stored record.
 *
 * THE REST OF THE FIRST SLICE (design "First slice"): the shared-text rules
 * (S), the words-that-get-drawn rules (W), presence and panel structure (P),
 * timing (T) and board-level variety (V), each drawn from a failure named in
 * the design's Appendix B and each with a fixture that reproduces it. The
 * checks read the composed prompt AS SEGMENTS (`composeStoryboardSketchPromptSegments`),
 * so every finding names the field that wrote the words -- the panel's own
 * words, a contract field, a scene setting, a composer clause -- and a shared
 * field is checked ONCE at its own scope rather than once per panel it reaches.
 *
 * ONE OWNER PER RULE FAMILY (R12). Where a measured rule already exists it is
 * composed, not copied: transformed copies and camera equipment are the
 * `prompt-advisories` rules, hue words are `storyboardHueWordsIn`, camera
 * language in the contract is `storyboardStyleContractAdvisories`. The word
 * lists this module adds are data in `board-lint-vocabulary.json`.
 *
 * SEVERITY. `block` refuses approval (unless a person acknowledges it with a
 * note) and refuses the build; `gate` is what a Director run must clear before
 * it may stop, and an advisory to a person; `report` is shown and never
 * refuses. A machine never acknowledges -- see `setStoryboardBoardApproval`.
 *
 * DIRECTOR OR ARTIST. Each rule carries two severities (design §8.1's
 * "director/artist" column). A board with any planned panel (`panel.plan`) is
 * a Director board and is held to the first; a board a person made by hand is
 * held to the second, because the checks are advice to an artist before they
 * are a gate on a machine.
 *
 * LAYERS. L0 is structure and timing, read off stored numbers; L1 is words,
 * read off composed text; L2 is the board as a whole, read across panels.
 * Image instruments (L4) and the critic (L5) come later and never live here.
 */

export type StoryboardBoardFindingSeverity = "block" | "gate" | "report";
export type StoryboardBoardFindingLayer = "L0" | "L1" | "L2";

export type StoryboardBoardFindingCode =
  | "T1" | "T2" | "T3" | "T3b" | "T4" | "T5"
  | "S1" | "S3" | "S4" | "S5" | "S6" | "S7" | "S11" | "S12"
  | "W1" | "W2" | "W5" | "W6" | "W9" | "W22"
  | "P1" | "P2" | "P3" | "P5" | "P15" | "P16" | "P17"
  | "V2" | "V3" | "V5" | "V9";

export type StoryboardBoardFindingScopeKind = "board" | "section" | "panel" | "contract" | "place";

export interface StoryboardBoardFinding {
  readonly code: StoryboardBoardFindingCode;
  readonly layer: StoryboardBoardFindingLayer;
  readonly severity: StoryboardBoardFindingSeverity;
  /**
   * What the finding is about. Ids are unique across kinds: a panel's id, a
   * contract field as `contract.<field>`, a scene band as `scene.<n>`, a
   * designed place as `place.<id>`, or null for the board.
   */
  readonly scope: { readonly kind: StoryboardBoardFindingScopeKind; readonly id: string | null };
  /** The composed-prompt segment the words came from (`panel.words`, `contract.staging`, ...). */
  readonly segment?: string;
  /** The exact text that matched, so a false positive can be dismissed at a glance. */
  readonly match?: string;
  /** Producer-readable: what is wrong and what it costs. */
  readonly message: string;
  readonly observed?: string;
  readonly expected?: string;
  /** Where the failure this rule prevents was seen or measured. */
  readonly measuredRef: string;
}

export type StoryboardBoardLintMode = "director" | "artist";

interface RuleDefinition {
  readonly layer: StoryboardBoardFindingLayer;
  readonly director: StoryboardBoardFindingSeverity;
  readonly artist: StoryboardBoardFindingSeverity;
  readonly measuredRef: string;
}

/* The rule table: design §8.1's severities, director/artist, and where each failure was seen. */
const RULES: Readonly<Record<StoryboardBoardFindingCode, RuleDefinition>> = {
  T1: { layer: "L0", director: "block", artist: "block", measuredRef: "design §8.1 T1; e20174a7 approved with scenes 3 and 4 never planned (2026-09-23)" },
  T2: { layer: "L0", director: "gate", artist: "gate", measuredRef: "design §8.1 T2; the board generator dropped whole scenes at warnings:0 (4 of 9, then 1 of 9)" },
  T3: { layer: "L0", director: "block", artist: "block", measuredRef: "design §8.1 T3; e20174a7 held 208.75 s against a 214.75 s song" },
  T3b: { layer: "L0", director: "report", artist: "report", measuredRef: "design §8.1 T3b; decdcc9d stores 214.755 s and builds 214.0 s (quarter-second rounding)" },
  T4: { layer: "L0", director: "block", artist: "block", measuredRef: "design §8.1 T4; a section's panels must end on its measured boundary" },
  T5: { layer: "L0", director: "block", artist: "block", measuredRef: "design §8.1 T5; shots refuse under 1 s, and 16.04 s is the longest take measured (ltx-timing)" },
  S1: { layer: "L1", director: "block", artist: "block", measuredRef: "design §8.1 S1; e20174a7 staging named Zero, composed into every panel" },
  S3: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S3; e20174a7 staging 'Where a person stands ...' drew people into empty panels" },
  S4: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S4; staging framing words turned close-ups into wides" },
  S5: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S5; a sunrise-horizon filmLook reached night panels (2026-09-23)" },
  S6: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S6; decdcc9d filmLook 'purple and cyan' composes into the white and dawn groups" },
  S7: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S7; wet, glaze, bloom and droplets reached dry surfaces" },
  S11: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 S11; e20174a7 staging dressed every panel in Zero's jacket" },
  S12: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 S12, Q9; decdcc9d staging and light compose 'subject' and 'bokeh' into 28 figureless sketches" },
  W1: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 W1; decdcc9d revision 1 'motel sign' and 'price signs' drew garbled lettering" },
  W2: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 W2; decdcc9d revision 1 panel 15 'a warm amber key on his face' drew a gold key; 'tripod' drew a tripod (§8t)" },
  W5: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 W5; decdcc9d revision 2 panel 22 'ribbons ... arc above him' drew a halo" },
  W6: { layer: "L1", director: "gate", artist: "gate", measuredRef: "design §8.1 W6; MEASURED_REFERENCE §8ag, a reflection of him rendered a second figure" },
  W9: { layer: "L1", director: "block", artist: "gate", measuredRef: "design §8.1 W9; a hex code is text to a model, drawn or ignored, never a colour" },
  W22: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 W22, R3; a named person scored identity 0.218 against a 0.343 stranger floor; decdcc9d names Zero in 23 of 51 prompts, pending H20" },
  P1: { layer: "L1", director: "block", artist: "block", measuredRef: "design §8.1 P1; an empty panel composed 'The figure is ...' and drew a figure" },
  P2: { layer: "L1", director: "block", artist: "block", measuredRef: "design §8.1 P2, §7.5; decdcc9d panel index 2 is named, dressed and castExcluded" },
  P3: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 P3; decdcc9d revision 1 panels 08, 22, 48 frontal and centred where a turn was wanted" },
  P5: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 P5, Q2; the recipe's in-frame gaze went undelivered ('past the lens')" },
  P15: { layer: "L1", director: "block", artist: "report", measuredRef: "design §8.1 P15, R2, D5; the text brain never sees the reference it would describe" },
  P16: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 P16, Q16; panel words contradicting their place's time or palette" },
  P17: { layer: "L1", director: "gate", artist: "report", measuredRef: "design §8.1 P17, Q8; decdcc9d 02, 06, 21, 37 and 47: silhouette, fill and overhead phrasings that came back as something else (planning/phrase-bank.ts)" },
  V2: { layer: "L2", director: "gate", artist: "report", measuredRef: "design §8.1 V2; 54 near-identical shots (e20174a7)" },
  V3: { layer: "L2", director: "gate", artist: "report", measuredRef: "design §8.1 V3; 54 near-identical shots (e20174a7)" },
  V5: { layer: "L2", director: "report", artist: "report", measuredRef: "design §8.1 V5; decdcc9d revision 1 set twelve panels on one one-point road and they came back alike" },
  V9: { layer: "L2", director: "report", artist: "report", measuredRef: "design §8.1 V9, Q2; decdcc9d 08/22/48 collapsed into one composition (about 9 of 22 cast panels)" },
};

/** Where W22 (a name in render words) was measured, for the Lab's Word check, which runs it on its own. */
export const W22_MEASURED_REF: string = RULES.W22.measuredRef;

/**
 * The structural rules. A LEGACY approval (stamped before approvals carried a
 * content hash) still refuses the build on these, because they describe the
 * film's shape, which no earlier review could have accepted knowingly. Text
 * rules such as P2 are reported on a legacy approval instead, so the owner's
 * approved `decdcc9d` builds as it did. T4 and T5 are shape too: a section
 * that does not end on its boundary, and a hold no take can render.
 */
export const STORYBOARD_STRUCTURAL_FINDING_CODES: ReadonlySet<string> = new Set(["T1", "T3", "T4", "T5"]);

/* -------------------------------------------------------------------------- *
 * What the checks read.
 * -------------------------------------------------------------------------- */

/** A designed place (design §6.2 `PlaceV1`), as far as the checks read it. */
export interface StoryboardBoardLintPlace {
  readonly id: string;
  readonly name?: string;
  readonly paragraph: string;
  readonly furniture?: readonly string[];
  readonly practicalLights?: readonly string[];
  readonly timeOfDay?: string | null;
  readonly paletteGroupId?: string | null;
  readonly surfaces?: readonly ("dry" | "wet" | "water")[];
  readonly facets?: readonly { readonly id: string; readonly subject?: string; readonly paragraph: string }[];
}

/** A cast member's presence (design §6.2 `PresenceV1`), as far as the checks read it. */
export interface StoryboardBoardLintPerson {
  readonly characterId: string;
  readonly wardrobe: {
    readonly text: Partial<Record<"upper" | "full" | "hand" | "back", string>>;
    readonly origin: "artist" | "bible-quote" | "brain-proposal" | "casting-source";
    readonly confirmedBy?: "artist" | "vlm-gate-grade" | null;
  } | null;
}

/** The piece's own targets (design §6.2 `PieceRulesV1`), as far as the checks read them. */
export interface StoryboardBoardLintPieceRules {
  readonly allowLettering?: boolean;
  readonly imageryForbidden?: readonly string[];
  readonly inFrameGazeShare?: number;
  readonly compositionClusterMaxShare?: number;
  /** V5: one place or facet on more than this share of panels. */
  readonly placeMaxShare?: number;
  /** V5: one place or facet on more than this many consecutive panels. */
  readonly placeMaxConsecutive?: number;
  /** Rule codes the piece marks hard: a V rule named here is held as a GATE, not a report. */
  readonly hard?: readonly string[];
}

/** The accepted production design a Director board was planned from (design §6), when there is one. */
export interface StoryboardBoardLintDesign {
  readonly paletteGroups?: readonly { readonly id: string; readonly names: readonly string[] }[];
  readonly places?: readonly StoryboardBoardLintPlace[];
  readonly props?: readonly { readonly id: string; readonly phrase: string }[];
  readonly people?: readonly StoryboardBoardLintPerson[];
  readonly pieceRules?: StoryboardBoardLintPieceRules;
}

/** One planned section (design §7.1): its scene band, how many panels it plans and how long it lasts. */
export interface StoryboardBoardLintSection {
  readonly sceneNumber: number;
  readonly panelCount: number;
  readonly seconds: number;
}

type LintPanel = Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber" | "sketchPrompt">
  & Partial<Pick<StoryboardPanelV1, "holdSeconds" | "castExcluded" | "shotSize" | "subjectPlacement" | "subjectPosture" | "cameraDestination" | "plan">>;

export interface StoryboardBoardLintInput {
  readonly board: { readonly panels: readonly LintPanel[] }
    & Pick<StoryboardBoardV1, "casting">
    & Partial<Pick<StoryboardBoardV1, "styleContract" | "sceneSetting" | "sketchMedium" | "sketchFidelity" | "sketchFigures">>;
  /** The attached song's measured length, or null when the project has no song. */
  readonly songDurationSeconds: number | null;
  /** The project's frame rate; half a frame is the timing tolerance. */
  readonly fps: number;
  /** The piece declares no people (`castPolicy: "none"`). */
  readonly nobody?: boolean;
  /**
   * Library character names beyond the board's official cast, for W22 only.
   * Never read by a BLOCK rule, so what refuses an approval never depends on
   * the library read a caller happened to make.
   */
  readonly libraryNames?: readonly string[];
  readonly design?: StoryboardBoardLintDesign | null;
  /** The accepted section plan; T2 and T4 apply only with it, and only to planned panels. */
  readonly sections?: readonly StoryboardBoardLintSection[] | null;
  /**
   * Planned panels whose words no longer hash to `plan.composedSha256`: a
   * person edited them, so their structured claims are dropped from the checks
   * and only the text rules apply (design §7.4, R7). Computed by the server,
   * which has a hash; this module stays importable in the browser.
   */
  readonly handEditedPanelIds?: readonly string[];
}

const DEFAULT_FPS = 24;
/** V5's defaults: the First slice acceptance line ("no place or facet on more than 25% of panels"). */
const DEFAULT_PLACE_MAX_SHARE = 0.25;
/*
 * Six in a row, not five: the approved board holds its scene 3 on one roadside
 * for six panels and was approved (decdcc9d, idx 6-11), and five was chosen
 * while the place reader split each place in two (a wardrobe tail moved the
 * paragraph's last full stop), so it had never been measured against a board
 * read correctly (review 2026-09-24).
 */
const DEFAULT_PLACE_MAX_CONSECUTIVE = 6;
/** V9 with no confirmed Piece Law: reported above a third of the cast panels. */
const DEFAULT_COMPOSITION_CLUSTER_MAX_SHARE = 1 / 3;
/**
 * V3: own words this alike are the same shot twice -- a panel pasted and
 * lightly edited. It is NOT the rejected board's failure and cannot be tuned
 * into it: measured over both boards' own words (review 2026-09-24), the most
 * alike pair on the rejected e20174a7 is 0.57 and on the approved decdcc9d
 * 0.62, so no word-overlap threshold separates the anti-bar from the bar. The
 * rejected board's near-identical runs are the SAME SHOT with different words
 * (size, side, head and place), which is V2's to catch.
 */
const NEAR_DUPLICATE_JACCARD = 0.85;
/** W5: how near a position word and a head must sit to a halo shape. */
const HALO_WINDOW_CHARS = 40;

/* -------------------------------------------------------------------------- *
 * Words.
 * -------------------------------------------------------------------------- */

function seconds(value: number): string {
  return `${Number(value.toFixed(3))} s`;
}

function listWords(values: readonly (string | number)[]): string {
  const words = values.map(String);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


/*
 * A phrase list as one whole-word matcher. A hyphen counts as part of a word,
 * so "wide" is not found in "widescreen" and "key" is not found in "low-key"
 * (which the grade-term list names itself). Longest phrase first, so "price
 * signs" wins over "price".
 */
const PHRASE_PATTERNS = new Map<string, RegExp>();
function phrasePattern(phrases: readonly string[], flags = "giu"): RegExp {
  const key = `${flags}\u0000${phrases.join("\u0000")}`;
  const cached = PHRASE_PATTERNS.get(key);
  if (cached) return cached;
  const alternation = [...phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${alternation})(?![\\p{L}\\p{N}_-])`, flags);
  PHRASE_PATTERNS.set(key, pattern);
  return pattern;
}

interface PhraseHit { readonly text: string; readonly index: number }

function phraseHits(text: string, phrases: readonly string[], flags = "giu"): PhraseHit[] {
  if (!text || phrases.length === 0) return [];
  return [...text.matchAll(phrasePattern(phrases, flags))].map((match) => ({ text: match[0], index: match.index }));
}

function phrasesIn(text: string, phrases: readonly string[], flags = "giu"): string[] {
  return [...new Set(phraseHits(text, phrases, flags).map((hit) => hit.text.toLowerCase()))];
}

/**
 * Hits that no EXCEPTION phrase covers: "sign of dawn" is not a sign, "as if"
 * is not a condition, "his back to the camera" is not frontal. An exception is
 * the longer phrase that contains the hit, so the rule's own list stays a list
 * of the things it means.
 */
function phraseHitsExcept(text: string, phrases: readonly string[], exceptions: readonly string[] = []): PhraseHit[] {
  const hits = phraseHits(text, phrases);
  if (hits.length === 0 || exceptions.length === 0) return hits;
  const covering = phraseHits(text, exceptions);
  return hits.filter((hit) => !covering.some((ex) => hit.index >= ex.index && hit.index < ex.index + ex.text.length));
}

function phrasesInExcept(text: string, phrases: readonly string[], exceptions: readonly string[] = []): string[] {
  return [...new Set(phraseHitsExcept(text, phrases, exceptions).map((hit) => hit.text.toLowerCase()))];
}

/**
 * A NAME, AS WRITTEN OR IN CAPITALS, WHOLE WORD. Case-sensitive, and the same
 * matcher for every rule that reads names (S1, S3, P1, P2, W22, the place
 * reader): a name is a proper noun, and "zero" is a number. P2 and P1 used to
 * match case-insensitively while S1 and W22 did not, so an empty panel reading
 * "the dial reads zero" was refused approval (review 2026-09-24). Capitals are
 * the name too: "ZERO" on a sign still reaches the model as the name.
 */
function nameHits(text: string, name: string): PhraseHit[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  return phraseHits(text, [...new Set([trimmed, trimmed.toUpperCase()])], "gu");
}

function namesWholeWord(text: string, name: string): boolean {
  return nameHits(text, name).length > 0;
}

/**
 * THE HUES A PALETTE CHECK READS (S6, P16): the contract owner's hue words,
 * less the ones that are a grade or a light source rather than a hue a group
 * names ("desaturated", "pastel", "neon"), with inflections folded to the hue
 * they name ("golden" is "gold"), so both sides of an intersection agree.
 */
const NOT_HUES: ReadonlySet<string> = new Set(VOCABULARY.hue.notHues);
const HUE_STEMS: Readonly<Record<string, string>> = VOCABULARY.hue.stems;
function paletteHuesIn(text: string): string[] {
  return [...new Set(storyboardHueWordsIn(text).filter((hue) => !NOT_HUES.has(hue)).map((hue) => HUE_STEMS[hue] ?? hue))];
}

function hasPhrase(text: string, phrases: readonly string[]): boolean {
  return phraseHits(text, phrases).length > 0;
}

/* The owner's rule, by its code, rather than a copy of its pattern. */
function ownerRule(code: PromptAdvisoryCode): PromptAdvisoryRule {
  const rule = [...COMPOSITION_RULES, ...MOTION_PROMPT_RULES].find((candidate) => candidate.code === code);
  if (!rule) throw new Error(`prompt-advisories no longer has a "${code}" rule; board lint composes it.`);
  return rule;
}

/** A vocabulary section's named lists, in file order, without its `$comment`. */
function vocabularyGroups(section: object): (readonly [string, readonly string[]])[] {
  return Object.entries(section).filter((entry): entry is [string, string[]] => !entry[0].startsWith("$") && Array.isArray(entry[1]));
}

const TIME_GROUPS = vocabularyGroups(VOCABULARY.timeOfDay.groups);

/** The times of day a text names, as group ids ("night", "dawn", ...). */
function timeGroupsIn(text: string): string[] {
  return TIME_GROUPS.filter(([, words]) => hasPhrase(text, words)).map(([group]) => group);
}

/** The time group a place's declared time of day belongs to, or null when it names none. */
function timeGroupOf(timeOfDay: string | null | undefined): string | null {
  if (!timeOfDay) return null;
  const direct = TIME_GROUPS.find(([group]) => group === timeOfDay.trim().toLowerCase());
  return direct ? direct[0] : timeGroupsIn(timeOfDay)[0] ?? null;
}

function personWordsIn(text: string): string[] {
  return phrasesIn(text, VOCABULARY.person.words);
}

/* -------------------------------------------------------------------------- *
 * The board as the checks see it.
 * -------------------------------------------------------------------------- */

interface LintContext {
  readonly input: StoryboardBoardLintInput;
  readonly mode: StoryboardBoardLintMode;
  readonly panels: readonly LintPanel[];
  readonly contract: StoryboardStyleContractV1 | null;
  readonly castNames: readonly string[];
  readonly handEdited: ReadonlySet<string>;
  readonly design: StoryboardBoardLintDesign;
  readonly segments: ReadonlyMap<string, readonly StoryboardPromptSegment[]>;
}

/** Director when any panel was planned; a board made by hand is an artist board. */
export function storyboardBoardLintMode(board: { readonly panels: readonly Pick<LintPanel, "plan">[] }): StoryboardBoardLintMode {
  return board.panels.some((panel) => panel.plan) ? "director" : "artist";
}

function severityOf(context: LintContext, code: StoryboardBoardFindingCode): StoryboardBoardFindingSeverity {
  return RULES[code][context.mode];
}

function finding(
  context: LintContext,
  code: StoryboardBoardFindingCode,
  fields: Omit<StoryboardBoardFinding, "code" | "layer" | "severity" | "measuredRef"> & { readonly severity?: StoryboardBoardFindingSeverity },
): StoryboardBoardFinding {
  const { severity, ...rest } = fields;
  return {
    code,
    layer: RULES[code].layer,
    severity: severity ?? severityOf(context, code),
    ...rest,
    measuredRef: RULES[code].measuredRef,
  };
}

function panelLabel(panel: Pick<LintPanel, "order">): string {
  return `Panel ${panel.order + 1}`;
}

/** The official cast's names: the characters the planner will cast, whose names reach no identity image when misplaced. */
function officialCastNames(board: StoryboardBoardLintInput["board"]): string[] {
  return (board.casting ?? [])
    .filter((card) => card.kind === "character" && card.status !== "dropped" && card.officialId)
    .map((card) => card.name.trim())
    .filter(Boolean);
}

/** A panel's plan, when its structured claims still describe its words. */
function trustedPlan(context: LintContext, panel: LintPanel): StoryboardPanelPlanV1 | null {
  if (!panel.plan || context.handEdited.has(panel.id)) return null;
  return panel.plan;
}

/** Nobody is in this panel: planned as `none`, or marked nobody by the artist (who may still have written an anonymous figure). */
function panelIsEmpty(context: LintContext, panel: LintPanel): boolean {
  const plan = trustedPlan(context, panel);
  if (plan) return plan.presence.kind === "none";
  return panel.castExcluded === true;
}

function panelIsCast(context: LintContext, panel: LintPanel): boolean {
  if (context.input.nobody) return false;
  const plan = trustedPlan(context, panel);
  if (plan) return plan.presence.kind === "cast" || plan.presence.kind === "cast-distant";
  return panel.castExcluded !== true;
}

function panelWords(context: LintContext, panel: LintPanel): string {
  return (context.segments.get(panel.id) ?? []).find((segment) => segment.source === "panel.words")?.text ?? "";
}

function placeOf(context: LintContext, panel: LintPanel): StoryboardBoardLintPlace | null {
  const placeId = panel.plan?.placeId;
  if (!placeId) return null;
  return context.design.places?.find((place) => place.id === placeId) ?? null;
}

/** The shared fields that reach a panel (the contract, each scene band's setting, each designed place), by scope. */
interface SharedText {
  readonly scope: StoryboardBoardFinding["scope"];
  readonly segment: string;
  readonly label: string;
  readonly text: string;
  /** A contract field or setting composes into every panel it covers; a place into its own panels. */
  readonly kind: "contract" | "setting" | "place" | "facet";
  readonly place?: StoryboardBoardLintPlace;
}

const CONTRACT_FIELDS = ["world", "staging", "light", "filmLook", "tags", "styleTags"] as const;
const CONTRACT_LABELS: Readonly<Record<(typeof CONTRACT_FIELDS)[number], string>> = {
  world: "The contract's world",
  staging: "The contract's staging",
  light: "The contract's light",
  filmLook: "The film look",
  tags: "The contract's tags",
  styleTags: "The style treatment",
};

function sharedTexts(context: LintContext): SharedText[] {
  const out: SharedText[] = [];
  const contract = context.contract;
  if (contract) {
    for (const field of CONTRACT_FIELDS) {
      const text = ((contract[field] as string | undefined) ?? "").trim();
      if (text) {
        out.push({
          scope: { kind: "contract", id: `contract.${field}` },
          segment: `contract.${field}`,
          label: CONTRACT_LABELS[field],
          text,
          kind: "contract",
        });
      }
    }
  }
  const scenes = [...new Set(context.panels.map((panel) => panel.sceneNumber))].sort((a, b) => a - b);
  for (const scene of scenes) {
    const text = storyboardSceneSetting(context.input.board, scene);
    if (text) out.push({ scope: { kind: "section", id: `scene.${scene}` }, segment: "scene.setting", label: `Scene ${scene}'s setting`, text, kind: "setting" });
  }
  for (const place of context.design.places ?? []) {
    if (place.paragraph?.trim()) {
      out.push({ scope: { kind: "place", id: `place.${place.id}` }, segment: "place.paragraph", label: `The place "${place.name ?? place.id}"`, text: place.paragraph, kind: "place", place });
    }
    for (const facet of place.facets ?? []) {
      if (facet.paragraph?.trim()) {
        out.push({
          scope: { kind: "place", id: `place.${place.id}.${facet.id}` },
          segment: "place.facet",
          label: `The place "${place.name ?? place.id}" (${facet.subject ?? facet.id})`,
          text: facet.paragraph,
          kind: "facet",
          place,
        });
      }
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- *
 * T: timing and structure.
 * -------------------------------------------------------------------------- */

/** T1: before a section plan exists, scene numbers 1..max have no gaps. */
function sceneGaps(context: LintContext): StoryboardBoardFinding[] {
  const present = new Set(
    context.panels.map((panel) => panel.sceneNumber).filter((n) => Number.isInteger(n) && n >= 1),
  );
  if (present.size === 0) return [];
  const max = Math.max(...present);
  const missing: number[] = [];
  for (let scene = 1; scene <= max; scene += 1) if (!present.has(scene)) missing.push(scene);
  if (missing.length === 0) return [];
  return [finding(context, "T1", {
    scope: { kind: "board", id: null },
    message:
      `Scene${missing.length === 1 ? "" : "s"} ${listWords(missing)} ${missing.length === 1 ? "has" : "have"} `
      + `no panels. The board runs to scene ${max}, so that part of the piece has nothing planned in it. `
      + "Add the missing scenes, or renumber the scenes that follow.",
    observed: `scenes ${[...present].sort((a, b) => a - b).join(", ")}`,
    expected: `scenes 1 to ${max}`,
  })];
}

function toleranceOf(input: StoryboardBoardLintInput): { readonly fps: number; readonly tolerance: number } {
  const fps = Number.isFinite(input.fps) && input.fps > 0 ? input.fps : DEFAULT_FPS;
  return { fps, tolerance: 0.5 / fps };
}

function storedHold(panel: LintPanel): number {
  return typeof panel.holdSeconds === "number" && Number.isFinite(panel.holdSeconds)
    ? panel.holdSeconds
    : STORYBOARD_DEFAULT_HOLD_SECONDS;
}

/**
 * T3 and T3b: the holds against the song, to half a frame.
 *
 * TWO SUMS, because the build does not use the stored holds as stored:
 * `storyboardPanelHoldSeconds` clamps and rounds each to a quarter second. A
 * board timed to the song in stored holds can therefore build short, which is
 * what `decdcc9d` does (214.755 s stored, 214.0 s built). T3 BLOCKS on the
 * stored sum; T3b only REPORTS the built one until the cut plans from absolute
 * song times (design §5.8), because refusing it now would refuse every board
 * whose holds are not quarter seconds, including the owner's approved one.
 */
function holdTotals(context: LintContext): StoryboardBoardFinding[] {
  const song = context.input.songDurationSeconds;
  if (typeof song !== "number" || !Number.isFinite(song) || song <= 0) return [];
  const { fps, tolerance } = toleranceOf(context.input);
  const stored = context.panels.reduce((sum, panel) => sum + storedHold(panel), 0);
  const built = context.panels.reduce((sum, panel) => sum + storyboardPanelHoldSeconds(panel), 0);
  const findings: StoryboardBoardFinding[] = [];
  const describe = (total: number) => {
    const gap = total - song;
    return `${seconds(Math.abs(gap))} ${gap < 0 ? "short of" : "longer than"} the song`;
  };
  if (Math.abs(stored - song) > tolerance) {
    findings.push(finding(context, "T3", {
      scope: { kind: "board", id: null },
      message:
        `The panels hold ${seconds(stored)} in total and the song is ${seconds(song)}, `
        + `${describe(stored)}. They must match to within half a frame `
        + `(${seconds(tolerance)} at ${fps} fps), or the cut drifts off the music. Re-time the holds.`,
      observed: seconds(stored),
      expected: `${seconds(song)} ± ${seconds(tolerance)}`,
    }));
  }
  if (Math.abs(built - song) > tolerance) {
    findings.push(finding(context, "T3b", {
      scope: { kind: "board", id: null },
      message:
        `As the build uses them (each hold rounded to a quarter second), the panels hold ${seconds(built)}, `
        + `${describe(built)}. The shots will not end with the song until the cut plans from the song's own times.`,
      observed: seconds(built),
      expected: `${seconds(song)} ± ${seconds(tolerance)}`,
    }));
  }
  return findings;
}

/**
 * T2 and T4: a planned section has the panels its plan gave it, and they last
 * as long as the section does. Only on a Director board with a section plan:
 * a hand board has no plan to hold it to, and T1/T3 already hold its shape.
 */
function sectionTiming(context: LintContext): StoryboardBoardFinding[] {
  const sections = context.input.sections ?? [];
  if (context.mode !== "director" || sections.length === 0) return [];
  const { tolerance } = toleranceOf(context.input);
  const findings: StoryboardBoardFinding[] = [];
  for (const section of sections) {
    const panels = context.panels.filter((panel) => panel.sceneNumber === section.sceneNumber);
    if (panels.length !== section.panelCount) {
      findings.push(finding(context, "T2", {
        scope: { kind: "section", id: `scene.${section.sceneNumber}` },
        message:
          `Scene ${section.sceneNumber} was planned with ${section.panelCount} panel${section.panelCount === 1 ? "" : "s"} `
          + `and has ${panels.length}. A panel was lost or added outside the plan; re-run the section or re-plan it.`,
        observed: `${panels.length} panels`,
        expected: `${section.panelCount} panels`,
      }));
    }
    if (panels.length === 0 || panels.some((panel) => panel.plan?.bridgesBoundary === true)) continue;
    const held = panels.reduce((sum, panel) => sum + storedHold(panel), 0);
    if (Math.abs(held - section.seconds) > tolerance) {
      findings.push(finding(context, "T4", {
        scope: { kind: "section", id: `scene.${section.sceneNumber}` },
        message:
          `Scene ${section.sceneNumber}'s panels hold ${seconds(held)} and the section lasts ${seconds(section.seconds)}, `
          + "so the scene will not end where the music changes. Re-time its holds, or mark the panel that crosses the boundary.",
        observed: seconds(held),
        expected: `${seconds(section.seconds)} ± ${seconds(tolerance)}`,
      }));
    }
  }
  return findings;
}

/** T5: every hold is one a take can render: at least a second, at most the longest take measured. */
function holdBounds(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    const hold = panel.holdSeconds;
    if (typeof hold !== "number" || !Number.isFinite(hold)) continue;
    /* A Film shot is timed in frames to the model's 20 s (§8dw); a music board's bars keep the 16.04 s measured on the 5090. */
    const film = panel.plan?.timing === "frames", longest = film ? LTX25_MAX_SECONDS : LTX25_MEASURED_SAFE_SECONDS;
    if (hold >= STORYBOARD_MIN_HOLD_SECONDS && hold <= longest) continue;
    findings.push(finding(context, "T5", {
      scope: { kind: "panel", id: panel.id },
      message:
        `${panelLabel(panel)} holds ${seconds(hold)}. A shot must last at least ${seconds(STORYBOARD_MIN_HOLD_SECONDS)} `
        + (film ? `and at most ${seconds(longest)}, the longest take LTX 2.5 makes, so this panel cannot be built as timed.`
          : `and no take longer than ${seconds(longest)} has been rendered, so this panel cannot be built as timed.`),
      observed: seconds(hold),
      expected: `${seconds(STORYBOARD_MIN_HOLD_SECONDS)} to ${seconds(longest)}`,
    }));
  }
  return findings;
}

/* -------------------------------------------------------------------------- *
 * S: shared text. Checked once at its own scope, because it reaches every
 * panel it covers.
 * -------------------------------------------------------------------------- */

function sharedTextRules(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  const shared = sharedTexts(context);
  const emptyPanels = context.panels.filter((panel) => context.input.nobody || panelIsEmpty(context, panel)).length;
  for (const item of shared) {
    const base = { scope: item.scope, segment: item.segment };
    /* S1: a cast name in a shared field reaches panels with no identity image behind it. */
    const named = context.castNames.filter((name) => namesWholeWord(item.text, name));
    if (named.length > 0) {
      findings.push(finding(context, "S1", {
        ...base,
        match: named.join(", "),
        message:
          `${item.label} names ${listWords(named)}. It is composed into every panel it covers, including panels with nobody `
          + "cast, where the name reaches the model with no identity image behind it and a stranger is drawn. "
          + "Describe the place and the light here; name a person only in the panels they are in.",
        observed: named.join(", "),
        expected: "no cast name in a shared field",
      }));
    }
    if (item.kind === "contract" || item.kind === "setting") {
      /* S3: a conditional within eight words of a person or framing word. */
      const conditional = conditionalNearPerson(context, item.text);
      if (conditional) {
        findings.push(finding(context, "S3", {
          ...base,
          match: conditional,
          message:
            `${item.label} states a condition ("${conditional}"). A model cannot evaluate "where" or "when": it draws `
            + "the condition, so a clause meant for some panels puts a person or a framing into all of them. "
            + "Say it in the panels it applies to.",
          observed: conditional,
        }));
      }
      /* S4: shot-size vocabulary at piece scope fights each panel's own size. */
      const sizes = phrasesInExcept(item.text, VOCABULARY.shotSize.phrases, VOCABULARY.shotSize.exceptions);
      if (sizes.length > 0) {
        findings.push(finding(context, "S4", {
          ...base,
          match: sizes.join(", "),
          message:
            `${item.label} sets a framing (${sizes.join(", ")}). Composed into every panel, it fights each panel's own `
            + "shot size, and the model resolves the two differently on each lane. Keep the framing on the panels.",
          observed: sizes.join(", "),
        }));
      }
      /* S7: a surface treatment at piece scope reaches every surface, wet or not. */
      const allWet = (context.design.places?.length ?? 0) > 0
        && (context.design.places ?? []).every((place) => (place.surfaces ?? []).some((surface) => surface !== "dry"));
      const surfaces = phrasesIn(item.text, VOCABULARY.surface.words);
      if (surfaces.length > 0 && !allWet) {
        findings.push(finding(context, "S7", {
          ...base,
          match: surfaces.join(", "),
          message:
            `${item.label} asks for ${surfaces.join(", ")}. At piece scope that reaches every surface in every panel, `
            + "so dry places come back glazed or beaded with droplets. Put it in the places that are wet.",
          observed: surfaces.join(", "),
        }));
      }
      /* S11: garments and appearance at piece scope dress every panel. */
      const garments = phrasesInExcept(item.text, VOCABULARY.appearance.words, VOCABULARY.appearance.exceptions);
      if (garments.length > 0 && item.kind === "contract") {
        findings.push(finding(context, "S11", {
          ...base,
          match: garments.join(", "),
          message:
            `${item.label} describes clothing or appearance (${garments.join(", ")}). It is composed into every panel, `
            + "including the ones with nobody in them, where it draws a person to wear it. Wardrobe belongs to the cast "
            + "member, in the panels they are in.",
          observed: garments.join(", "),
        }));
      }
      /* S12: a presupposed subject or depth request at piece scope reaches the figureless panels too. */
      const presupposing = phrasesIn(item.text, VOCABULARY.subjectDepth.phrases);
      if (presupposing.length > 0) {
        findings.push(finding(context, "S12", {
          ...base,
          match: presupposing.join(", "),
          message:
            `${item.label} presupposes a subject or asks for depth (${presupposing.join(", ")}). It is composed into `
            + `every panel${emptyPanels > 0 ? `, including the ${emptyPanels} with nobody in them` : ""}, where it invents `
            + "a subject to be sharp against. Depth and rim light belong to the shots that have someone in them.",
          observed: presupposing.join(", "),
        }));
      }
    }
    if (item.kind === "place" || item.kind === "facet") {
      const place = item.place;
      /* S7 at place scope: wet words in a place with no wet surface. */
      const wet = (place?.surfaces ?? []).some((surface) => surface !== "dry");
      const surfaces = phrasesIn(item.text, VOCABULARY.surface.words);
      if (surfaces.length > 0 && !wet) {
        findings.push(finding(context, "S7", {
          ...base,
          match: surfaces.join(", "),
          message: `${item.label} is declared dry but its words ask for ${surfaces.join(", ")}. Declare the wet surface, or take the words out.`,
          observed: surfaces.join(", "),
          expected: "surface words only where the place is wet",
        }));
      }
      /* S5 at place scope: the paragraph's time words against the place's declared time. */
      const declared = timeGroupOf(place?.timeOfDay);
      const named = timeGroupsIn(item.text).filter((group) => group !== declared);
      if (declared && named.length > 0) {
        findings.push(finding(context, "S5", {
          ...base,
          match: named.join(", "),
          message: `${item.label} is set at ${declared}, but its words name ${listWords(named)}. The model paints the words.`,
          observed: named.join(", "),
          expected: declared,
        }));
      }
    }
  }
  findings.push(...pieceTimeOfDay(context, shared), ...pieceHues(context));
  return findings;
}

function conditionalNearPerson(context: LintContext, text: string): string | null {
  const conditionals = phraseHitsExcept(text, VOCABULARY.conditional.words, VOCABULARY.conditional.exceptions);
  if (conditionals.length === 0) return null;
  const anchors = [
    ...phraseHits(text, VOCABULARY.person.words),
    ...phraseHits(text, VOCABULARY.conditional.framingWords),
    ...context.castNames.flatMap((name) => nameHits(text, name)),
  ];
  const wordIndex = (index: number) => text.slice(0, index).split(/\s+/).filter(Boolean).length;
  for (const conditional of conditionals) {
    const at = wordIndex(conditional.index);
    const near = anchors.find((anchor) => Math.abs(wordIndex(anchor.index) - at) <= 8);
    if (near) {
      const start = Math.min(conditional.index, near.index);
      const end = Math.max(conditional.index + conditional.text.length, near.index + near.text.length);
      return text.slice(start, end);
    }
  }
  return null;
}

/**
 * S5 at piece scope: a time of day in a contract field or setting, while the
 * panels it reaches are set at other times. The message says to REMOVE the time, never to "give each place its own
 * time" (Four Seasons takes 5 and 6, 2026-11-20/21): the planner read that as an order to write every place's time INTO
 * the light law ("morning light at the farmhouse..., dusk over the lake"), S5 fired again, and three Fix rounds never
 * converged; the one Change that did said to take times and colours out of the light and the grade. The panels' times come from their
 * designed places when there are some, and from their own words otherwise.
 */
function pieceTimeOfDay(context: LintContext, shared: readonly SharedText[]): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  const panelTimes = (panels: readonly LintPanel[]): Set<string> => {
    const times = new Set<string>();
    for (const panel of panels) {
      const declared = timeGroupOf(placeOf(context, panel)?.timeOfDay);
      for (const group of declared ? [declared] : timeGroupsIn(panelWords(context, panel))) times.add(group);
    }
    return times;
  };
  for (const item of shared) {
    if (item.kind !== "contract" && item.kind !== "setting") continue;
    const named = timeGroupsIn(item.text);
    if (named.length === 0) continue;
    const covered = item.kind === "setting"
      ? context.panels.filter((panel) => `scene.${panel.sceneNumber}` === item.scope.id)
      : context.panels;
    const others = [...panelTimes(covered)].filter((group) => !named.includes(group));
    if (named.length < 2 && others.length === 0) continue;
    findings.push(finding(context, "S5", {
      scope: item.scope,
      segment: item.segment,
      match: named.join(", "),
      message:
        `${item.label} sets the time as ${listWords(named)}` + (others.length > 0 ? `, and panels it reaches are set at ${listWords(others)}` : "")
        + ". It reaches every one of them, so the wrong sky is painted into some. Name no time of day in it at all: each place already sets its own.",
      observed: named.join(", "),
      ...(others.length > 0 ? { expected: `no time of day at piece scope; panels are at ${others.join(", ")}` } : {}),
    }));
  }
  return findings;
}

/**
 * S6: a hue in a piece-scope field that is not in EVERY palette group's colours. It is about the SKETCHES: these fields
 * compose into every sketch, and never into a Film still. Take 3's green autumn STILLS were the shared palette group's
 * colour list in the still's finish (MEASURED_REFERENCE §8cx, film-panel@5), not this; the message no longer claims
 * them (2026-11-20).
 * (design §6.4, Q9). A colour board composes the film look into every sketch
 * (`composeStoryboardSketchPrompt`), so a hue there paints every group, not
 * just the one it belongs to.
 *
 * With designed palette groups the test is their intersection. A hand board
 * has none, so its groups are read off its panels: a panel whose own words
 * name two or more hues has declared a palette, and a piece hue absent from
 * any such panel is being painted over it.
 */
function pieceHues(context: LintContext): StoryboardBoardFinding[] {
  const contract = context.contract;
  if (!contract) return [];
  const groups = context.design.paletteGroups ?? [];
  const findings: StoryboardBoardFinding[] = [];
  /*
   * THE PROSE FIELDS, NOT THE TAGS. The tags are the look's NAME ("neon
   * aesthetic", "synthwave"), which the artist chose for the piece as a whole,
   * and they compose into the keyframe only; a hue a tag carries is the piece's
   * identity rather than a paint instruction the model reads at one hour. The
   * approved board's tags carry "neon" and it was approved with them. Pinned by
   * the approved-shape test in tests/board-lint-rules.test.mjs.
   */
  for (const field of ["world", "staging", "light", "filmLook"] as const) {
    const text = (contract[field] ?? "").trim();
    const hues = paletteHuesIn(text);
    if (hues.length === 0) continue;
    if (groups.length > 0) {
      const foreign = hues.filter((hue) => !groups.every((group) => group.names.some((name) => paletteHuesIn(name).includes(hue))));
      if (foreign.length === 0) continue;
      const without = groups.filter((group) => !foreign.every((hue) => group.names.some((name) => paletteHuesIn(name).includes(hue))));
      findings.push(finding(context, "S6", {
        scope: { kind: "contract", id: `contract.${field}` },
        segment: `contract.${field}`,
        match: foreign.join(", "),
        message:
          `${CONTRACT_LABELS[field]} names ${listWords(foreign)}, which ${without.map((group) => `"${group.id}"`).join(", ")} `
          + `${without.length === 1 ? "does" : "do"} not carry. At piece scope it is painted into every group, so ${without.length === 1 ? "that group's" : "those groups'"} sketches are drawn in ${listWords(foreign)} instead of ${without.length === 1 ? "its" : "their"} own colours. `
          + "Name no colour in it at all: each palette group already carries its own colours.",
        observed: foreign.join(", "),
        expected: "hues every palette group shares",
      }));
      continue;
    }
    const declaring = context.panels
      .map((panel) => ({ panel, hues: paletteHuesIn(panelWords(context, panel)) }))
      .filter((entry) => entry.hues.length >= 2);
    const against = declaring.filter((entry) => hues.some((hue) => !entry.hues.includes(hue)));
    if (against.length === 0) continue;
    const foreign = hues.filter((hue) => against.some((entry) => !entry.hues.includes(hue)));
    const shown = against.slice(0, 6).map((entry) => entry.panel.order + 1);
    findings.push(finding(context, "S6", {
      scope: { kind: "contract", id: `contract.${field}` },
      segment: `contract.${field}`,
      match: foreign.join(", "),
      message:
        `${CONTRACT_LABELS[field]} names ${listWords(foreign)}, and ${against.length} panel${against.length === 1 ? "" : "s"} `
        + `whose own words set a different palette (${shown.join(", ")}${against.length > shown.length ? ", ..." : ""}) do not. `
        + `At piece scope the hue is painted into every panel, so ${against.length === 1 ? "that panel's sketch is" : "those panels' sketches are"} drawn in ${listWords(foreign)} instead of ${against.length === 1 ? "its" : "their"} own colours. `
        + "Name no colour in it at all, or give each place its own palette.",
      observed: `${foreign.join(", ")} absent from ${against.length} panel palettes`,
      expected: "hues every panel's palette shares",
    }));
  }
  return findings;
}

/* -------------------------------------------------------------------------- *
 * W: words that get drawn. On each panel's own words, and on each shared
 * field at its own scope.
 * -------------------------------------------------------------------------- */

/* Six or eight digits: a three-digit "#100" is a shot or a number far more often than a colour. */
const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6})(?![0-9a-z])/gi;

interface WordSurface {
  readonly scope: StoryboardBoardFinding["scope"];
  readonly segment: string;
  readonly label: string;
  readonly text: string;
}

function wordSurfaces(context: LintContext): WordSurface[] {
  const panels = context.panels.map((panel) => ({
    scope: { kind: "panel" as const, id: panel.id },
    segment: "panel.words",
    label: `${panelLabel(panel)}'s words`,
    text: panelWords(context, panel),
  }));
  return [...sharedTexts(context).map(({ scope, segment, label, text }) => ({ scope, segment, label, text })), ...panels]
    .filter((surface) => surface.text.trim().length > 0);
}

function keyNouns(text: string): string[] {
  const exceptions = phraseHits(text, VOCABULARY.jargon.keyExceptions).concat(phraseHits(text, VOCABULARY.jargon.gradeTerms));
  const covered = (hit: PhraseHit) => exceptions.some((ex) => hit.index >= ex.index && hit.index < ex.index + ex.text.length);
  return phraseHits(text, VOCABULARY.jargon.nouns).filter((hit) => !covered(hit)).map((hit) => hit.text.toLowerCase());
}

/* "above him", "around his head", "behind his head": a position word IMMEDIATELY followed by the person or head it rings. */
const HALO_PLACEMENTS: readonly string[] = [
  ...VOCABULARY.halo.positions.flatMap((position) => VOCABULARY.halo.targets.map((target) => `${position} ${target}`)),
  ...VOCABULARY.halo.headOnlyPositions.flatMap((position) => VOCABULARY.halo.headTargets.map((target) => `${position} ${target}`)),
];

function haloPhrase(text: string): string | null {
  const placements = phraseHits(text, HALO_PLACEMENTS);
  if (placements.length === 0) return null;
  for (const shape of phraseHits(text, VOCABULARY.halo.shapes)) {
    const near = placements.find((placement) =>
      placement.index + placement.text.length >= shape.index - HALO_WINDOW_CHARS
      && placement.index <= shape.index + shape.text.length + HALO_WINDOW_CHARS);
    if (!near) continue;
    const start = Math.min(shape.index, near.index);
    const end = Math.max(shape.index + shape.text.length, near.index + near.text.length);
    return text.slice(start, end).trim();
  }
  return null;
}

/*
 * A SCREEN SOMETHING FORMS IS MADE OF THAT THING (Four Seasons take 7, 2026-11-22: "Branches stretch across the sky,
 * interlacing to form a thick overhead screen" gated the maple bridge's place as a thing that carries writing). Like "a
 * screen of palms" (W1's exceptions), it is a barrier of what forms it, not a display. Only that span is set aside, so
 * another screen in the same words is still read.
 */
const FORMED_SCREEN = /(?<![\p{L}])(?:form|forms|formed|forming)\s+(?:a|an)\s+(?:[\p{L}-]+\s+){0,3}?screens?(?![\p{L}])/giu;

function wordRules(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  const rules = context.design.pieceRules ?? {};
  const religionForbidden = (rules.imageryForbidden ?? []).some((entry) => /relig|halo|saint|holy/i.test(entry));
  const equipment = ownerRule("camera-equipment");
  const transformed = ownerRule("transformed-copy");
  /* The contract owner's camera advisory, by field: camera language in a shared field is drawn, or moves the shot. */
  const cameraFields = new Set(
    (context.contract ? storyboardStyleContractAdvisories(context.contract, storyboardBoardSketchMedium(context.input.board)) : [])
      .filter((advisory) => advisory.code === "camera-in-contract")
      .map((advisory) => `contract.${advisory.field}`),
  );
  const names = [...new Set([...context.castNames, ...(context.input.libraryNames ?? [])].map((name) => name.trim()).filter(Boolean))];
  for (const surface of wordSurfaces(context)) {
    const base = { scope: surface.scope, segment: surface.segment };
    const text = surface.text;
    /* W1: nouns whose objects carry writing are drawn with garbled writing. */
    const lettering = rules.allowLettering ? [] : phrasesInExcept(text.replace(FORMED_SCREEN, " "), VOCABULARY.lettering.nouns, VOCABULARY.lettering.exceptions);
    if (lettering.length > 0) {
      findings.push(finding(context, "W1", {
        ...base,
        match: lettering.join(", "),
        message:
          `${surface.label} name${lettering.length === 1 ? "s" : ""} ${lettering.join(", ")}. A thing that carries writing is drawn `
          + "with writing, and the model's writing is garbled letters and digits. Describe the object without its text, or its light alone.",
        observed: lettering.join(", "),
      }));
    }
    /* W2: crew jargon that is also a thing, and the owner's camera-equipment rule. */
    const jargon = [...new Set([
      ...keyNouns(text),
      ...applyAdvisories(text, [equipment]).map((advisory) => advisory.match.toLowerCase()),
      ...(cameraFields.has(surface.segment) ? storyboardCameraWordsIn(text) : []),
    ])];
    if (jargon.length > 0) {
      findings.push(finding(context, "W2", {
        ...base,
        match: jargon.join(", "),
        message:
          `${surface.label} use${jargon.length === 1 ? "s" : ""} ${jargon.join(", ")}. A crew term that is also a thing gets drawn `
          + "as the thing: a lighting \"key\" on a face was drawn as a metal key in the mouth. Describe the light or the framing itself.",
        observed: jargon.join(", "),
      }));
    }
    const grade = phrasesIn(text, VOCABULARY.jargon.gradeTerms);
    if (grade.length > 0) {
      findings.push(finding(context, "W2", {
        ...base,
        severity: "report",
        match: grade.join(", "),
        message:
          `${surface.label} use${grade.length === 1 ? "s" : ""} ${grade.join(", ")}, a grade term that is rarely drawn but reads "key" `
          + "to a model. \"Dark, high contrast\" says the same thing.",
        observed: `grade: ${grade.join(", ")}`,
      }));
    }
    /* W5: a ring, circle or arc of light above or around a head is a halo. */
    const halo = haloPhrase(text);
    if (halo) {
      findings.push(finding(context, "W5", {
        ...base,
        ...(religionForbidden ? { severity: "block" as const } : {}),
        match: halo,
        message:
          `${surface.label} put a ring, circle or arc of light above or around a person ("${halo}"). That is drawn as a halo`
          + `${religionForbidden ? ", which this piece forbids as religious imagery" : ""}. Put the light behind them, low, or at a distance.`,
        observed: halo,
      }));
    }
    /* W6: a transformed copy OF A PERSON is drawn as a second person. Names read as the person they are. */
    const personalised = names.reduce(
      (acc, name) => acc
        .replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(name)}['\u2019]s(?![\\p{L}\\p{N}_])`, "gu"), "his")
        .replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`, "gu"), "him"),
      text,
    );
    const copy = applyAdvisories(personalised, [transformed])[0];
    if (copy) {
      findings.push(finding(context, "W6", {
        ...base,
        match: copy.match,
        message: `${surface.label}: "${copy.match}". ${copy.message}`,
        observed: copy.match,
      }));
    }
    /* W9: a hex code is text to a model. */
    const hex = [...new Set([...text.matchAll(HEX)].map((match) => match[0]))];
    if (hex.length > 0) {
      findings.push(finding(context, "W9", {
        ...base,
        match: hex.join(", "),
        message: `${surface.label} carry a hex colour (${hex.join(", ")}). A model reads it as characters, not a colour. Name the colour.`,
        observed: hex.join(", "),
      }));
    }
    /*
     * W22: a cast or library name in any sketch segment. In a shared field an
     * OFFICIAL cast name is S1's (and refuses), so W22 there reports only the
     * library names S1 does not read -- "Moth drifts through every room" in the
     * staging reached every panel and neither rule said so (review 2026-09-24).
     */
    {
      const readable = surface.segment === "panel.words" ? names : names.filter((name) => !context.castNames.includes(name));
      const named = readable.filter((name) => namesWholeWord(text, name));
      if (named.length > 0) {
        findings.push(finding(context, "W22", {
          ...base,
          match: named.join(", "),
          message:
            `${surface.label} name${named.length === 1 ? "s" : ""} ${listWords(named)}. Identity comes from the reference image, `
            + "and a name in render text is drawn as a stranger or as a logotype. Use the form and pronoun (\"the man ... he\").",
          observed: named.join(", "),
        }));
      }
    }
  }
  return findings;
}

/* -------------------------------------------------------------------------- *
 * P: panel structure and presence.
 * -------------------------------------------------------------------------- */

const COMPOSER_FIGURE_SOURCES: ReadonlySet<string> = new Set(["picture.shotSize", "picture.placement", "picture.posture", "figure"]);

/**
 * P1: a panel with nobody in it whose composed text still carries a figure
 * clause -- "The figure is small in the frame", "The hands and the equipment
 * fill the whole frame" -- and so draws one. On an artist board a panel marked
 * nobody may still describe an anonymous figure in its own words; that figure
 * is the artist's, so P1 there fires only when the words name nobody at all.
 */
function emptyPanelFigure(context: LintContext): StoryboardBoardFinding[] {
  if (context.input.nobody) return [];
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    if (!panelIsEmpty(context, panel)) continue;
    const segments = context.segments.get(panel.id) ?? [];
    const clause = segments.find((segment) => COMPOSER_FIGURE_SOURCES.has(segment.source) && /\b(?:figure|figures|hands|face|head)\b/i.test(segment.text));
    const words = panelWords(context, panel);
    const wordsHaveSomeone = personWordsIn(words).length > 0 || context.castNames.some((name) => namesWholeWord(words, name));
    const planned = trustedPlan(context, panel);
    if (clause && (planned || !wordsHaveSomeone)) {
      findings.push(finding(context, "P1", {
        scope: { kind: "panel", id: panel.id },
        segment: clause.source,
        match: clause.text.replace(/^\.\s*/, ""),
        message:
          `${panelLabel(panel)} has nobody in it, but its framing composes "${clause.text.replace(/^\.\s*/, "")}", which draws a figure `
          + "into it. Clear the panel's size, or cast it.",
      }));
      continue;
    }
    if (planned) {
      /* The panel's OWN words: a place paragraph's "a fishing boat with her nets" is the place, not a person in the shot. */
      const people = personWordsIn(ownWordsOf(context, panel, planned));
      if (people.length > 0) {
        findings.push(finding(context, "P1", {
          scope: { kind: "panel", id: panel.id },
          segment: "panel.words",
          match: people.join(", "),
          message: `${panelLabel(panel)} was planned with nobody in it, but its words describe someone (${people.join(", ")}). The model draws them.`,
          observed: people.join(", "),
        }));
      }
    }
  }
  return findings;
}

/**
 * P2: a panel the artist marked as nobody (`castExcluded`) whose words name an
 * official cast member, or carry a cast member's wardrobe. The planner leaves
 * such a panel uncast, so the name in its words reaches the model with no
 * identity image behind it, and the model draws a stranger (or a caption).
 * Acknowledgeable: a name can be deliberate, as in "Zero's jacket on the chair".
 */
function castNamedOnEmptyPanel(context: LintContext): StoryboardBoardFinding[] {
  const cast = context.castNames;
  const wardrobes = (context.design.people ?? []).flatMap((person) =>
    Object.values(person.wardrobe?.text ?? {}).filter((text): text is string => typeof text === "string" && text.trim().length > 0));
  if (cast.length === 0 && wardrobes.length === 0) return [];
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    if (panel.castExcluded !== true) continue;
    const named = [...new Set(cast.filter((name) => namesWholeWord(panel.sketchPrompt, name)))];
    const dressed = wardrobes.filter((text) => panel.sketchPrompt.includes(text.trim()));
    if (named.length === 0 && dressed.length === 0) continue;
    const what = [
      ...(named.length > 0 ? [listWords(named)] : []),
      ...(dressed.length > 0 ? ["a cast member's wardrobe"] : []),
    ];
    findings.push(finding(context, "P2", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      message:
        `${panelLabel(panel)} is marked as having nobody in it, but its words name ${what.join(" and ")}. `
        + "With no cast on the panel there is no identity image behind the name, so the model invents someone. "
        + "Take the name out, cast the panel, or acknowledge it if the name is meant.",
      observed: [...named, ...(dressed.length > 0 ? ["wardrobe"] : [])].join(", "),
      expected: "no cast name on an empty panel",
    }));
  }
  return findings;
}

type HeadFamily = "profile" | "three-quarter" | "from-behind" | "to-camera";
type PlacementSide = "left" | "right" | "centre";

function declaredHead(context: LintContext, panel: LintPanel): HeadFamily | null {
  const plan = trustedPlan(context, panel);
  if (plan) {
    if (!plan.head) return null;
    if (plan.head.startsWith("profile")) return "profile";
    if (plan.head.startsWith("three-quarter")) return "three-quarter";
    return plan.head === "from-behind" ? "from-behind" : "to-camera";
  }
  switch (panel.subjectPosture) {
    case "profile": return "profile";
    case "three-quarter": return "three-quarter";
    case "away": return "from-behind";
    case "to-camera": return "to-camera";
    default: return null;
  }
}

function declaredPlacement(context: LintContext, panel: LintPanel): PlacementSide | null {
  const plan = trustedPlan(context, panel);
  if (plan) return plan.placement && plan.placement !== "unset" ? plan.placement : null;
  switch (panel.subjectPlacement) {
    case "left": return "left";
    case "right": return "right";
    case "centred": return "centre";
    default: return null;
  }
}

/**
 * P3: only where a panel DECLARED a turned head or a placement (R15): words or
 * structure that contradict it. The approved board's first revision asked
 * nothing and got frontal, centred, staring panels; its fix was to declare the
 * turn, and a declaration its own words undo is the failure to catch.
 */
function declaredIntent(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  const placementPhrases = VOCABULARY.posing.placement as Record<PlacementSide, string[]>;
  for (const panel of context.panels) {
    if (!panelIsCast(context, panel)) continue;
    const words = panelWords(context, panel);
    const head = declaredHead(context, panel);
    const placement = declaredPlacement(context, panel);
    const plan = trustedPlan(context, panel);
    const contradictions: string[] = [];
    if (head && head !== "to-camera") {
      /* "his back to the camera" and "side-on to the camera" ARE the declared turn, written correctly. */
      contradictions.push(...phrasesInExcept(words, VOCABULARY.posing.frontal, VOCABULARY.posing.frontalExceptions)
        .map((phrase) => `"${phrase}" against a ${head} head`));
      if (plan && panel.subjectPosture === "to-camera") contradictions.push(`the panel's posture is to camera against a planned ${head} head`);
    }
    if (placement) {
      /*
       * Only a sentence about the PERSON places the person: "a lone lamp stands
       * in the middle of the frame" places the lamp (review 2026-09-24).
       */
      const aboutSomeone = sentencesOf(words).filter((sentence) => personWordsIn(sentence).length > 0
        || context.castNames.some((name) => namesWholeWord(sentence, name))).join(" ");
      for (const side of ["left", "right", "centre"] as const) {
        if (side === placement) continue;
        contradictions.push(...phrasesIn(aboutSomeone, placementPhrases[side]).map((phrase) => `"${phrase}" against a ${placement} placement`));
      }
      const stored = panel.subjectPlacement === "centred" ? "centre" : panel.subjectPlacement;
      if (plan && stored && stored !== "unset" && stored !== "together" && stored !== placement) {
        contradictions.push(`the panel's placement is ${stored} against a planned ${placement}`);
      }
    }
    if (contradictions.length === 0) continue;
    findings.push(finding(context, "P3", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      match: contradictions.join("; "),
      message:
        `${panelLabel(panel)} declares ${[head ? `a ${head} head` : "", placement ? `a ${placement} placement` : ""].filter(Boolean).join(" and ")}, `
        + `but ${contradictions.join("; ")}. The model follows the words, so the panel comes back posed the other way.`,
      observed: contradictions.join("; "),
      expected: [head, placement].filter(Boolean).join(", "),
    }));
  }
  return findings;
}

function mentions(haystacks: readonly string[], needle: string): boolean {
  const target = needle.trim().toLowerCase();
  return target.length > 0 && haystacks.some((text) => text.toLowerCase().includes(target));
}

/**
 * P5 (planned panels): the declared gaze target, or the camera's destination,
 * is something in the panel's own place -- its furniture, its lights, its
 * facet or a declared prop -- and the words do not send the gaze out of the
 * frame. The lights count because the shot writer is offered them as targets:
 * leaving them out gated "A single high window" in its own room and cost a
 * retake (2026-09-25).
 */
function gazeAndDestination(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    const plan = trustedPlan(context, panel);
    if (!plan) continue;
    const place = placeOf(context, panel);
    const facet = place?.facets?.find((candidate) => candidate.id === plan.facetId) ?? null;
    const props = (plan.props ?? []).map((id) => context.design.props?.find((prop) => prop.id === id)?.phrase ?? id);
    const inPlace = [...(place?.furniture ?? []), ...(place?.practicalLights ?? []), ...(facet ? [facet.subject ?? "", facet.paragraph] : []), ...props];
    const problems: string[] = [];
    if (plan.gazeTarget) {
      if (place && !mentions(inPlace, plan.gazeTarget)) problems.push(`the gaze target "${plan.gazeTarget}" is not in ${place.name ?? place.id}`);
      /* A piece that asks for no in-frame gaze (inFrameGazeShare 0) has not asked for this one to stay in frame. */
      const away = context.design.pieceRules?.inFrameGazeShare === 0 ? [] : phrasesIn(panelWords(context, panel), VOCABULARY.gaze.outOfFrame);
      if (away.length > 0) problems.push(`the words send the gaze out of the frame ("${away.join('", "')}")`);
    }
    if (panel.cameraDestination && place && !mentions(inPlace, panel.cameraDestination)) {
      problems.push(`the camera's destination "${panel.cameraDestination}" is not in ${place.name ?? place.id}`);
    }
    if (problems.length === 0) continue;
    findings.push(finding(context, "P5", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      match: problems.join("; "),
      message:
        `${panelLabel(panel)}: ${problems.join("; ")}. A gaze or a move toward something the frame does not hold is drawn `
        + "as a stare past the lens, or the model invents the thing. Aim it at furniture the place has.",
      observed: problems.join("; "),
      ...(plan.gazeTarget ? { expected: `a gaze at "${plan.gazeTarget}", in frame` } : {}),
    }));
  }
  return findings;
}

/**
 * P15 (planned cast panels): wardrobe words only when they are the artist's,
 * quoted from the bible, or confirmed against the reference (R2, D5). With no
 * confirmed wardrobe the composer composes none, and the panel says so.
 */
function wardrobeProvenance(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    const plan = trustedPlan(context, panel);
    if (!plan || plan.presence.kind !== "cast") continue;
    const characterId = plan.presence.characterId;
    const person = context.design.people?.find((candidate) => candidate.characterId === characterId);
    const wardrobe = person?.wardrobe ?? null;
    const confirmed = wardrobe !== null
      && (wardrobe.origin === "artist" || wardrobe.origin === "bible-quote" || Boolean(wardrobe.confirmedBy));
    if (confirmed) continue;
    const texts = Object.values(wardrobe?.text ?? {}).filter((text): text is string => typeof text === "string" && text.trim().length > 0);
    const composed = texts.filter((text) => panel.sketchPrompt.includes(text.trim()));
    findings.push(finding(context, "P15", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      ...(composed.length > 0 ? {} : { severity: "report" as const }),
      message: composed.length > 0
        ? `${panelLabel(panel)} composes wardrobe that nobody confirmed (${wardrobe?.origin}). The text brain never sees the `
          + "reference, so its description can contradict the art, and text beats image. Confirm it against the reference, or take it out."
        : `${panelLabel(panel)} has no confirmed wardrobe for its cast member, so none is composed. A one-shot run stops here `
          + "until someone confirms one against the reference.",
      observed: composed.length > 0 ? `wardrobe (${wardrobe?.origin}) composed` : "no confirmed wardrobe",
      expected: "wardrobe from the artist, a bible quote, or confirmed",
    }));
  }
  return findings;
}

/**
 * A PLANNED PANEL'S OWN WORDS: its stored words with its place's paragraph, its
 * facet's, its props' phrases and any wardrobe taken out. The stored words, not
 * the seam-stripped segment: the paragraphs taken out end with their own stops.
 * P1 and P16 read what the writer said about THIS shot, not what the design
 * says about the place or the person.
 */
function ownWordsOf(context: LintContext, panel: LintPanel, plan: StoryboardPanelPlanV1): string {
  const place = placeOf(context, panel);
  const facet = place?.facets?.find((candidate) => candidate.id === plan.facetId);
  let own = panel.sketchPrompt;
  const remove = [
    place?.paragraph ?? "", facet?.paragraph ?? "",
    ...(plan.props ?? []).map((id) => context.design.props?.find((prop) => prop.id === id)?.phrase ?? ""),
    ...(context.design.people ?? []).flatMap((person) => Object.values(person.wardrobe?.text ?? {})),
  ];
  for (const text of remove) if (typeof text === "string" && text.trim()) own = own.split(text.trim()).join(" ");
  return own;
}

/**
 * P16 (planned panels): the panel's own words -- with its place's paragraph,
 * its props and its wardrobe taken out -- naming a time or a hue its place
 * does not have (Q16).
 */
function panelAgainstPlace(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    const plan = panel.plan;
    const place = plan ? placeOf(context, panel) : null;
    if (!plan || !place) continue;
    const own = ownWordsOf(context, panel, plan);
    const problems: string[] = [];
    const declared = timeGroupOf(place.timeOfDay);
    const times = timeGroupsIn(own).filter((group) => group !== declared);
    if (declared && times.length > 0) problems.push(`it names ${listWords(times)} in a place set at ${declared}`);
    const group = context.design.paletteGroups?.find((candidate) => candidate.id === place.paletteGroupId);
    if (group) {
      const allowed = new Set(group.names.flatMap((name) => paletteHuesIn(name)));
      const foreign = paletteHuesIn(own).filter((hue) => !allowed.has(hue));
      if (foreign.length > 0) problems.push(`it names ${listWords(foreign)}, outside the "${group.id}" palette`);
    }
    if (problems.length === 0) continue;
    findings.push(finding(context, "P16", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      match: problems.join("; "),
      message: `${panelLabel(panel)}: ${problems.join("; ")}. The words win over the place, so the panel is painted at the wrong hour or in the wrong colours.`,
      observed: problems.join("; "),
    }));
  }
  return findings;
}

/**
 * P17: a phrasing the phrase bank records as FAILING on the approved board,
 * typed into a panel's own words -- a silhouette asked for small and far (02,
 * drawn lit and full height), a fill seen from directly above or below (06,
 * 21, drawn wide), an overhead view (37, 47, drawn as a view across). The
 * composer never offers these (`phrase-bank.ts`); this catches them when a
 * person or a brain types them anyway.
 */
function failingPhrasings(context: LintContext): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  for (const panel of context.panels) {
    const failing = phraseBankFailingIn(panelWords(context, panel));
    if (failing.length === 0) continue;
    const matched = failing.map((entry) => `"${entry.match}" (${entry.wording.slot})`);
    findings.push(finding(context, "P17", {
      scope: { kind: "panel", id: panel.id },
      segment: "panel.words",
      match: failing.map((entry) => entry.match).join(", "),
      message:
        `${panelLabel(panel)} asks for ${matched.join(" and ")}, a phrasing that came back as something else on the approved board `
        + `(${failing.map((entry) => entry.wording.measuredRef).join("; ")}). Frame it another way.`,
      observed: failing.map((entry) => entry.wording.id).join(", "),
    }));
  }
  return findings;
}

/* -------------------------------------------------------------------------- *
 * V: variety, read across the whole board.
 * -------------------------------------------------------------------------- */

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
}

/**
 * A HAND BOARD'S PLACES, READ OFF ITS WORDS. The recipe that made the approved
 * board appends each place's locked paragraph verbatim, so a sentence that
 * recurs on three or more panels is a shared description, not a shot. The
 * recurring sentences with no person in them are the place; the ones with a
 * person are the wardrobe. A panel's OWN words are what is left.
 */
interface ReadPanel {
  readonly panel: LintPanel;
  readonly own: string;
  readonly place: string | null;
  readonly size: string;
  readonly placement: string;
  readonly head: string;
  readonly gazeOut: boolean;
}

function readPanels(context: LintContext): ReadPanel[] {
  const counts = new Map<string, number>();
  /*
   * WITHOUT THEIR FINAL STOP. The panel-words segment has its trailing stop
   * stripped (the composer adds its own seam), so a place paragraph that ends a
   * panel reads "... the road" while the same paragraph followed by a wardrobe
   * tail reads "... the road." -- two strings, and every place split into an
   * empty-panel copy and a cast-panel copy. On the approved board that hid a
   * 14-of-51 road from V5 (review 2026-09-24).
   */
  const split = context.panels.map((panel) => sentencesOf(panelWords(context, panel)).map((sentence) => sentence.replace(/[.!?]+$/, "")));
  for (const sentences of split) for (const sentence of new Set(sentences)) counts.set(sentence, (counts.get(sentence) ?? 0) + 1);
  const recurring = (sentence: string) => (counts.get(sentence) ?? 0) >= 3;
  const sizeWords = vocabularyGroups(VOCABULARY.sizeWords);
  const headWords = vocabularyGroups(VOCABULARY.headWords);
  return context.panels.map((panel, index) => {
    const sentences = split[index];
    const own = sentences.filter((sentence) => !recurring(sentence)).join(". ");
    const shared = sentences.filter((sentence) => recurring(sentence) && personWordsIn(sentence).length === 0
      && !context.castNames.some((name) => namesWholeWord(sentence, name)));
    const plan = panel.plan;
    const place = plan?.placeId ? `${plan.placeId}${plan.facetId ? `.${plan.facetId}` : ""}` : shared.length > 0 ? shared.join(" ") : null;
    const size = panel.shotSize && panel.shotSize !== "unset"
      ? panel.shotSize
      : sizeWords.find(([, words]) => hasPhrase(own, words))?.[0] ?? "unset";
    const placement = declaredPlacement(context, panel)
      ?? (hasPhrase(own, VOCABULARY.posing.placement.left) ? "left" : hasPhrase(own, VOCABULARY.posing.placement.right) ? "right" : "unset");
    const head = declaredHead(context, panel) ?? headWords.find(([, words]) => hasPhrase(own, words))?.[0] ?? "unset";
    return { panel, own, place, size, placement, head, gazeOut: hasPhrase(own, VOCABULARY.gaze.outOfFrame) };
  });
}

function varietySeverity(context: LintContext, code: "V5" | "V9", confirmed: boolean): StoryboardBoardFindingSeverity {
  const hard = (context.design.pieceRules?.hard ?? []).includes(code);
  if (hard) return context.mode === "director" ? "gate" : "report";
  if (code === "V9" && confirmed && context.mode === "director") return "gate";
  return severityOf(context, code);
}

/**
 * V2: three or more consecutive panels alike in size, placement, head and place.
 *
 * A PLACE THE WORDS DO NOT REVEAL MATCHES ANY PLACE. The rejected board wrote
 * each panel's place in its own words, so no sentence recurred and no place
 * could be read; keyed on a known place, V2 saw one run of three where the
 * board had three runs of six -- six close-ups on the stone plain, six medium
 * shots, six close-ups of "Zero stands, hands open" (review 2026-09-24). Two
 * KNOWN places that differ still break the run.
 */
function consecutiveAlike(context: LintContext, all: readonly ReadPanel[]): StoryboardBoardFinding[] {
  /*
   * A DERIVED LANDING IS THE SAME SHOT ON PURPOSE (MEASURED_REFERENCE §8bw): its
   * still is an edit of its opening's still, the same size, side, head and
   * place with one change, or the bridge between them dissolves. So a panel
   * whose trusted plan records a well-formed landing is not counted in a run:
   * an opening and its landings are one shot, and a set piece of three hops
   * would otherwise be a gate on every Director board that plans one.
   */
  const read = all.filter((entry) => {
    const plan = trustedPlan(context, entry.panel);
    return !plan || storyboardPlannedLanding(plan.landing) === null;
  });
  const findings: StoryboardBoardFinding[] = [];
  const keyOf = (entry: ReadPanel) => (entry.size !== "unset" || entry.placement !== "unset" || entry.head !== "unset"
    ? JSON.stringify([entry.size, entry.placement, entry.head])
    : null);
  let start = 0;
  /* The run's place: the first one its panels reveal, or null while none has. */
  let runPlace: string | null = read[0]?.place ?? null;
  for (let index = 1; index <= read.length; index += 1) {
    const next = read[index];
    const same = next !== undefined && keyOf(next) !== null && keyOf(next) === keyOf(read[start])
      && (runPlace === null || next.place === null || next.place === runPlace);
    if (same) {
      runPlace = runPlace ?? next.place;
      continue;
    }
    const run = read.slice(start, index);
    runPlace = next?.place ?? null;
    if (run.length >= 3 && keyOf(run[0]) !== null) {
      const first = run[0];
      findings.push(finding(context, "V2", {
        scope: { kind: "panel", id: first.panel.id },
        message:
          `Panels ${run.map((entry) => entry.panel.order + 1).join(", ")} are the same shot in a row: ${first.size} size, `
          + `${first.placement} placement, ${first.head} head, ${run.some((entry) => entry.place) ? "one place" : "no change of place in their words"}. `
          + "Change the size, the side or the place of the middle one.",
        observed: `${run.length} consecutive`,
        expected: "at most 2 alike in a row",
      }));
    }
    start = index;
  }
  return findings;
}

const STOPWORDS: ReadonlySet<string> = new Set(VOCABULARY.stopwords);

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}'-]+/gu) ?? []).filter((word) => word.length > 1 && !STOPWORDS.has(word)));
}

/** V3: two panels whose own words are near duplicates. */
function nearDuplicates(context: LintContext, read: readonly ReadPanel[]): StoryboardBoardFinding[] {
  const findings: StoryboardBoardFinding[] = [];
  const sets = read.map((entry) => tokens(entry.own));
  for (let b = 1; b < read.length; b += 1) {
    if (sets[b].size < 5) continue;
    for (let a = 0; a < b; a += 1) {
      if (sets[a].size < 5) continue;
      let shared = 0;
      for (const word of sets[a]) if (sets[b].has(word)) shared += 1;
      const jaccard = shared / (sets[a].size + sets[b].size - shared);
      if (jaccard < NEAR_DUPLICATE_JACCARD) continue;
      findings.push(finding(context, "V3", {
        scope: { kind: "panel", id: read[b].panel.id },
        message:
          `${panelLabel(read[b].panel)}'s own words are nearly those of ${panelLabel(read[a].panel).toLowerCase()} `
          + `(${Math.round(jaccard * 100)}% alike), so the two come back as one picture twice. Make one of them a different shot.`,
        observed: `panel ${read[a].panel.order + 1}, ${jaccard.toFixed(2)}`,
        expected: `below ${NEAR_DUPLICATE_JACCARD}`,
      }));
      break;
    }
  }
  return findings;
}

/** V5: one place (or facet) on too many panels, or too many in a row. */
function placeShare(context: LintContext, read: readonly ReadPanel[]): StoryboardBoardFinding[] {
  const rules = context.design.pieceRules ?? {};
  const maxShare = rules.placeMaxShare ?? DEFAULT_PLACE_MAX_SHARE;
  const maxRun = rules.placeMaxConsecutive ?? DEFAULT_PLACE_MAX_CONSECUTIVE;
  const severity = varietySeverity(context, "V5", false);
  const findings: StoryboardBoardFinding[] = [];
  if (read.length === 0) return findings;
  const byPlace = new Map<string, ReadPanel[]>();
  for (const entry of read) if (entry.place) byPlace.set(entry.place, [...(byPlace.get(entry.place) ?? []), entry]);
  const describe = (place: string, panels: readonly ReadPanel[]) => {
    const plan = panels[0].panel.plan;
    return plan?.placeId ? `"${place}"` : `the place described as "${place.slice(0, 60)}${place.length > 60 ? "..." : ""}"`;
  };
  for (const [place, panels] of byPlace) {
    const share = panels.length / read.length;
    if (share > maxShare) {
      findings.push(finding(context, "V5", {
        scope: { kind: "panel", id: panels[0].panel.id },
        severity,
        message:
          `${describe(place, panels)} is on ${panels.length} of ${read.length} panels (${Math.round(share * 100)}%). One place `
          + "carries its own composition into every panel set in it, so they come back alike. Give some of them their own place or facet.",
        observed: `${panels.length}/${read.length}`,
        expected: `at most ${Math.round(maxShare * 100)}%`,
      }));
    }
  }
  let start = 0;
  for (let index = 1; index <= read.length; index += 1) {
    if (index < read.length && read[index].place !== null && read[index].place === read[start].place) continue;
    const run = read.slice(start, index);
    if (run[0].place && run.length > maxRun) {
      findings.push(finding(context, "V5", {
        scope: { kind: "panel", id: run[0].panel.id },
        severity,
        message:
          `Panels ${run[0].panel.order + 1} to ${run[run.length - 1].panel.order + 1} are all set in ${describe(run[0].place, run)}, `
          + `${run.length} in a row. Cut away to another place or facet inside the run.`,
        observed: `${run.length} consecutive`,
        expected: `at most ${maxRun} in a row`,
      }));
    }
    start = index;
  }
  return findings;
}

/**
 * V9: the cast panels collapse into one composition -- the same size, side,
 * head and gaze. The approved board's posing fix made about 9 of its 22 cast
 * panels one picture (08/22/48, confirmed on its sheet). Text-derived: size,
 * side, head and gaze read off the declarations, or the words when undeclared.
 */
function compositionCluster(context: LintContext, read: readonly ReadPanel[]): StoryboardBoardFinding[] {
  const cast = read.filter((entry) => panelIsCast(context, entry.panel));
  if (cast.length < 4) return [];
  const confirmed = typeof context.design.pieceRules?.compositionClusterMaxShare === "number";
  const maxShare = context.design.pieceRules?.compositionClusterMaxShare ?? DEFAULT_COMPOSITION_CLUSTER_MAX_SHARE;
  const clusters = new Map<string, ReadPanel[]>();
  for (const entry of cast) {
    const known = [entry.size, entry.placement, entry.head].filter((axis) => axis !== "unset").length;
    if (known < 2) continue;
    const key = JSON.stringify([entry.size, entry.placement, entry.head, entry.gazeOut]);
    clusters.set(key, [...(clusters.get(key) ?? []), entry]);
  }
  const largest = [...clusters.values()].sort((a, b) => b.length - a.length)[0];
  if (!largest || largest.length / cast.length <= maxShare) return [];
  const first = largest[0];
  return [finding(context, "V9", {
    scope: { kind: "board", id: null },
    severity: varietySeverity(context, "V9", confirmed),
    message:
      `${largest.length} of the ${cast.length} panels with someone in them are one composition (${first.size}, ${first.placement}, `
      + `${first.head} head${first.gazeOut ? ", gaze out of frame" : ""}): panels ${largest.map((entry) => entry.panel.order + 1).join(", ")}. `
      + "One posing fix applied everywhere makes one picture. Vary the size, the side or the head across them.",
    observed: `${largest.length}/${cast.length}`,
    expected: `at most ${Math.round(maxShare * 100)}%${confirmed ? " (the piece's rule)" : ""}`,
  })];
}

/* -------------------------------------------------------------------------- *
 * The engine.
 * -------------------------------------------------------------------------- */

function contextOf(input: StoryboardBoardLintInput): LintContext {
  const board = input.board;
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  const contract = storyboardBoardStyleContract(board);
  const fidelity = storyboardBoardSketchFidelity(board);
  const medium = storyboardBoardSketchMedium(board);
  const figures = storyboardBoardSketchFigures(board);
  const nobody = input.nobody === true;
  const segments = new Map<string, readonly StoryboardPromptSegment[]>();
  for (const panel of panels) {
    segments.set(panel.id, composeStoryboardSketchPromptSegments(
      panel.sketchPrompt ?? "",
      contract,
      fidelity,
      { shotSize: panel.shotSize, subjectPlacement: panel.subjectPlacement, subjectPosture: panel.subjectPosture },
      medium,
      storyboardSceneSetting(board, panel.sceneNumber),
      nobody,
      figures,
    ));
  }
  return {
    input,
    mode: storyboardBoardLintMode({ panels }),
    panels,
    contract,
    castNames: officialCastNames(board),
    handEdited: new Set(input.handEditedPanelIds ?? []),
    design: input.design ?? {},
    segments,
  };
}

/* The order findings are listed in: board shape first, then shared text, then each panel's words, then the board as a whole. */
const LAYER_ORDER: Readonly<Record<StoryboardBoardFindingLayer, number>> = { L0: 0, L1: 1, L2: 2 };

/**
 * Every finding on the board, in a stable order: structure and timing first,
 * then shared text, then panels in board order, then board-wide variety. One
 * finding per rule, scope and observation: a rule that fires twice on the same
 * words does not need saying twice.
 */
export function lintStoryboardBoard(input: StoryboardBoardLintInput): StoryboardBoardFinding[] {
  const context = contextOf(input);
  const read = readPanels(context);
  const all = [
    ...sceneGaps(context),
    ...holdTotals(context),
    ...sectionTiming(context),
    ...holdBounds(context),
    ...sharedTextRules(context),
    ...wordRules(context),
    ...emptyPanelFigure(context),
    ...castNamedOnEmptyPanel(context),
    ...declaredIntent(context),
    ...gazeAndDestination(context),
    ...wardrobeProvenance(context),
    ...panelAgainstPlace(context),
    ...failingPhrasings(context),
    /*
     * NOT ON A FILM BOARD (2026-11-19). V2 asks for variety: three alike panels in a row is a gate. A Film's shots
     * follow its blocking, where a person standing at one table for three shots IS the continuity, and the board's
     * pressure to vary them made the person flip sides on almost every cut. A Film's shot list is held to its
     * continuity findings instead (film-continuity), on the planning card where they are raised.
     */
    ...(hasFilmBoardPanels(context.input.board) ? [] : consecutiveAlike(context, read)),
    ...nearDuplicates(context, read),
    ...placeShare(context, read),
    ...compositionCluster(context, read),
  ];
  const order = new Map(context.panels.map((panel, index) => [panel.id, index]));
  const rank = (finding: StoryboardBoardFinding) => {
    if (finding.layer !== "L1") return 0;
    return finding.scope.kind === "panel" ? 1 + (order.get(finding.scope.id ?? "") ?? 0) : 0;
  };
  const seen = new Set<string>();
  return all
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => LAYER_ORDER[a.finding.layer] - LAYER_ORDER[b.finding.layer] || rank(a.finding) - rank(b.finding) || a.index - b.index)
    .map((entry) => entry.finding)
    .filter((finding) => {
      const key = storyboardFindingKey(finding);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * WHICH FINDING A PERSON IS ANSWERING: the rule and the scope it is about (null
 * for the board). An approval request names only this, because it is all the
 * artist sees to point at. Scope ids are unique across kinds, so a contract
 * field and a panel cannot collide.
 */
export function storyboardFindingTarget(finding: Pick<StoryboardBoardFinding, "code" | "scope">): string {
  return `${finding.code}:${finding.scope.id ?? ""}`;
}

export function storyboardAcknowledgementTarget(ack: { readonly code: string; readonly panelId: string | null }): string {
  return `${ack.code}:${ack.panelId ?? ""}`;
}

/**
 * WHAT AN ACKNOWLEDGEMENT ANSWERS: the target plus what the finding OBSERVED
 * when the artist read it. Casting cards are not approval content, so a card
 * made official after approval can widen a panel's P2 from "Zero" to "Zero,
 * Bandwidth" without clearing the approval; keyed on the target alone, the note
 * written about Zero would silently answer Bandwidth too. With the observation
 * in the key, the wider finding is a new, open BLOCK.
 */
export function storyboardFindingKey(finding: Pick<StoryboardBoardFinding, "code" | "scope" | "observed">): string {
  return `${storyboardFindingTarget(finding)}|${finding.observed ?? ""}`;
}

export function storyboardAcknowledgementKey(
  ack: { readonly code: string; readonly panelId: string | null; readonly observed?: string | null },
): string {
  return `${storyboardAcknowledgementTarget(ack)}|${ack.observed ?? ""}`;
}

/** A BLOCK finding a person answered, as the approval request carries it. */
export interface StoryboardApprovalAcknowledgementInput {
  readonly code: string;
  /** The finding's scope id: a panel id, `contract.<field>`, `scene.<n>`, `place.<id>`, or null for the board. */
  readonly panelId: string | null;
  readonly note: string;
}

/** The longest note an acknowledgement may carry; longer is refused, never cut. */
export const STORYBOARD_ACKNOWLEDGEMENT_NOTE_MAX_CHARS = 500;
const MAX_ACKNOWLEDGEMENTS = 200;

/**
 * Parse the `acknowledge` list an approval request carries. Each entry names a
 * rule, the scope it is about (null for the board) and a note, which is
 * REQUIRED: an acknowledgement is the artist saying why the finding is meant,
 * and an empty one records nothing anyone can read later.
 */
export function parseStoryboardApprovalAcknowledgements(
  value: unknown,
): { readonly ok: true; readonly acknowledge: StoryboardApprovalAcknowledgementInput[] } | { readonly ok: false; readonly error: string } {
  if (value === undefined) return { ok: true, acknowledge: [] };
  if (!Array.isArray(value)) return { ok: false, error: "Acknowledgements must be a list." };
  if (value.length > MAX_ACKNOWLEDGEMENTS) {
    return { ok: false, error: `At most ${MAX_ACKNOWLEDGEMENTS} acknowledgements can be sent at once.` };
  }
  const acknowledge: StoryboardApprovalAcknowledgementInput[] = [];
  for (const [index, entry] of value.entries()) {
    const label = `Acknowledgement ${index + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: `${label} is not an acknowledgement.` };
    const { code, panelId, note } = entry as { code?: unknown; panelId?: unknown; note?: unknown };
    if (typeof code !== "string" || !code.trim() || code.length > 16) return { ok: false, error: `${label} needs the rule it answers.` };
    if (panelId !== null && (typeof panelId !== "string" || !panelId.trim() || panelId.length > 200)) {
      return { ok: false, error: `${label} needs a panel id, or null for a board-wide rule.` };
    }
    if (typeof note !== "string" || !note.trim()) return { ok: false, error: `${label} needs a note saying why the finding is meant.` };
    if (note.length > STORYBOARD_ACKNOWLEDGEMENT_NOTE_MAX_CHARS) {
      return { ok: false, error: `${label}'s note is ${note.length} characters; the limit is ${STORYBOARD_ACKNOWLEDGEMENT_NOTE_MAX_CHARS}.` };
    }
    acknowledge.push({ code: code.trim(), panelId, note: note.trim() });
  }
  return { ok: true, acknowledge };
}
