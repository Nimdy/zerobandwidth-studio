import "server-only";
import type { Project } from "@/lib/projects/types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { currentAcceptedPlanningArtifact } from "../artifact-store";
import {
  composeDirectorPanel,
  lintComposedPanels,
  sectionSlotTiming,
  storyboardBoardLintDesignOf,
  type DirectorComposeDesign,
  type DirectorComposedPanel,
} from "../compose-panel";
import { derivedStoryboardStyleContract } from "../contract-derivation";
import {
  parseDesignPropsV1,
  parseDesignStyleV1,
  parsePlaceV1,
  parsePresenceV1,
  parseSectionPlanV1,
  parseShotSpecV1,
  planningReader as read,
  readPlannedLaneSpelling,
  type DesignStyleV1,
  type PlaceV1,
  type PresenceV1,
  type PropV1,
  type SectionPlanSectionV1,
  type SectionPlanV1,
  type ShotSpecEventV1,
  type ShotSpecV1,
} from "../director-types";
import {
  DIRECTOR_OFFERED_LANES,
  composeDirectorMotionText,
  directorLaneRefusal,
  directorLanesOffered,
  type DirectorLaneShot,
  type DirectorOfferedLane,
} from "../director-motion";
import { composeDirectorStillText, composeLandingInstruction } from "../director-still";
import { contentWords } from "../leak-check";
import { namedColourNames } from "../named-colours";
import { directorRunSeed } from "../partition-bars";
import PLANNING_VOCABULARY from "../planning-vocabulary.json" with { type: "json" };
import BOARD_VOCABULARY from "../../board-lint-vocabulary.json" with { type: "json" };
import {
  MOTION_PLACEHOLDER_RULE,
  lintEventWords,
  lintPlanningProse,
  microMotionIn,
  motionForbiddenIn,
  motionPlaceholdersIn,
  planningFindingAsksRetake,
  speedWordsIn,
  type PlanningFinding,
} from "../planning-findings";
import type { ShotsPromptMaterial } from "../prompts/shots";
import type { PlanningPassContext } from "../registry";
import { DIRECTOR_MOTION_MOVES, type PlanShotsComposedV1, type PlanShotsSetPieceV1, type PlanShotsV1 } from "../shots-types";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas, planningReferenceShas } from "../sources-server";
import type { PlannerParse, PlannerPrevious } from "../stage-kit";
import { STORYBOARD_LANDING_MAX_KEEPS } from "@/lib/projects/storyboard-board-types";
import { requireInputContent } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  NOTES_REF,
  PRESENCE_REF,
  PROPS_REF,
  SECTIONS_REF,
  STYLE_REF,
  placeRef,
  recordedCast,
  recordedNotes,
} from "./shared";

/**
 * WHAT THE SHOT WRITER (S19) AND THE TEXT REVISION (S21) SHARE: the section's
 * material from the recorded inputs, the Shot Spec rules a section is held to,
 * the composition and the board checks, and the projection onto the board.
 *
 * ONE SECTION, ITS OWN PLACES. A section's shots record the accepted section
 * plan, the style, the presence, the props and ONLY the places the plan set
 * the section in, so a new place designed for another section does not make
 * this one stale.
 *
 * COMPOSED AND CHECKED BY THE RULES THE APPROVAL RUNS. Each spec is composed
 * by `composeDirectorPanel` (form and pronoun, the place paragraph verbatim,
 * wardrobe only when confirmed, holds exactly the slot's bars) and the section
 * is checked by `lintComposedPanels` -- the board's own rules on a Director
 * board with the accepted design -- so what the pass keeps is what the board
 * gate would say about it. A finding names its slot (`shots[<slot>]`), which
 * is what lets the writer retake only the slots that were refused.
 *
 * PROJECTED ON ACCEPT by `shots-projection-server.ts`, which writes THIS
 * project's board and so lives outside the stage modules (NO BLEED 1: nothing
 * a prompt is built from reads a project record).
 */

export interface ShotsMaterial extends ShotsPromptMaterial {
  readonly runSeed: number;
  readonly names: readonly string[];
  /** Each character's adopted reference sha now: a wardrobe confirmed against it composes, and only then (D5). */
  readonly referenceSha256ByCharacter: Readonly<Record<string, string | null>>;
  readonly fps: number;
}

/**
 * A SECTION'S BUDGET GROWS WITH ITS SLOTS. Measured on the 35B, 2026-09-25
 * (Love Has a Shape): two slots answered inside 12,000 tokens; nine slots were
 * cut off at 12,000 on the first call of both passes and answered at 18,000.
 * Each cut costs a whole CPU call (~13 min), and the plan has sections of 14
 * and 16 slots. The ceiling keeps a doubled budget and the prompt inside the
 * planner's 64K context.
 */
export function shotsBudget(slots: number): number {
  return Math.min(24_000, Math.max(12_000, Math.round(7_500 + 1_150 * slots)));
}

/** The section plan accepted now, for a keyed stage's keys and inputs. */
export function acceptedSectionPlan(project: Pick<Project, "id">): SectionPlanV1 | null {
  const artifact = currentAcceptedPlanningArtifact(project.id, DIRECTOR_KINDS.sections, "");
  if (!artifact) return null;
  const parsed = parseSectionPlanV1(artifact.content);
  return parsed.ok ? parsed.value : null;
}

export function sectionIndexOfKey(key: string): number {
  if (!/^(?:0|[1-9]\d{0,3})$/.test(key)) throw new Error(`"${key}" is not a section index.`);
  return Number(key);
}

/** The inputs a section's shots record: the plan, the design, and the section's own places. */
export async function shotsInputRefs(project: Project, key: string, extra: readonly string[] = []): Promise<Readonly<Record<string, string | null>>> {
  const plan = acceptedSectionPlan(project);
  const section = plan?.sections[sectionIndexOfKey(key)] ?? null;
  const places = (section?.placeIds ?? []).map(placeRef);
  return planningInputShas(project, [SECTIONS_REF, STYLE_REF, PRESENCE_REF, PROPS_REF, NOTES_REF, PLANNING_SOURCE_REFS.cast, ...places, ...extra]);
}

export function parsed<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** A section's material from the inputs this run recorded; nothing else is read. */
export async function gatherShotsMaterial(context: PlanningPassContext): Promise<ShotsMaterial> {
  const plan = parsed(parseSectionPlanV1(requireInputContent(context, SECTIONS_REF)));
  const section = plan.sections[sectionIndexOfKey(context.key)];
  if (!section) throw new Error(`The accepted section plan has no section ${context.key}.`);
  const places = (section.placeIds ?? []).map((id) => parsed(parsePlaceV1(requireInputContent(context, placeRef(id)))));
  if (places.length === 0) throw new Error(`The section plan sets section ${context.key} in no place; plan it again.`);
  return {
    plan,
    section,
    places,
    style: parsed(parseDesignStyleV1(requireInputContent(context, STYLE_REF))),
    presence: parsed(parsePresenceV1(requireInputContent(context, PRESENCE_REF))),
    props: parsed(parseDesignPropsV1(requireInputContent(context, PROPS_REF))).props,
    notes: recordedNotes(context),
    runSeed: plan.runSeed ?? directorRunSeed(context.projectId),
    names: (await recordedCast(context)).characters.map((character) => character.name),
    referenceSha256ByCharacter: await planningReferenceShas(),
    fps: context.project.fps > 0 ? context.project.fps : 24,
    lanesOffered: directorLanesOffered(currentRuntimePolicy().id),
  };
}

/* ------------------------------------------------------------ the specs */

/** Where a view may travel and a gaze may land: the place's furniture and its lights, named exactly. */
export function destinationsOf(place: PlaceV1): string[] {
  return [...place.furniture, ...place.practicalLights];
}

/**
 * One brain-written spec, held to its section: code owns the section and the
 * slot, the place must be one of the section's, the facet one of the place's,
 * a prop allowed there, a cast member one of the presence's, the move a
 * travel move and the destination a piece of the place. A refusal is a
 * retake; a subject line on a panel with nobody in it is dropped and said.
 */
export function readSpec(
  value: unknown,
  at: string,
  material: Pick<ShotsMaterial, "section" | "places" | "props" | "presence">,
  findings: PlanningFinding[],
): ShotSpecV1 {
  const raw = read.object(value, at);
  const slot = read.number(raw.slot, `${at}.slot`, { integer: true, min: 0 });
  if (slot >= material.section.slots.length) read.fail(`${at}.slot`, `is ${slot}; the section has slots 0-${material.section.slots.length - 1}`);
  /*
   * An empty panel that still names a placement, a head or a gaze has nobody
   * to aim: they are dropped and said, like a subject movement on an empty
   * panel, rather than refusing the whole answer (2026-09-25: a nine-slot
   * retake was thrown away over one empty slot's gaze).
   */
  const kind = typeof raw.presence === "object" && raw.presence !== null ? (raw.presence as { kind?: unknown }).kind : undefined;
  const aimed = kind === "none" && ((raw.placement ?? "unset") !== "unset" || (raw.head ?? null) !== null || (raw.gazeTarget ?? null) !== null);
  if (aimed) {
    findings.push({
      code: "EMPTY-AIMED", severity: "report", path: at,
      message: `Slot ${slot} has nobody in it, so its placement, head and gaze were dropped: there is nobody to place, turn or aim.`,
    });
  }
  /*
   * A prop is named by the design's id and allowed in the slot's place. One
   * the brain named by its words, or set in a place it is not allowed in, is
   * dropped and said rather than refusing the whole answer (2026-09-25: a
   * nine-slot answer was thrown away over "shots[5].props[1]").
   */
  /*
   * A section set in one place holds every slot there. A slot the brain set
   * in another of the piece's places is moved into it and said, rather than
   * refusing the whole answer (2026-09-25: a six-slot answer was thrown away
   * over "shots[3].placeId is the-drying-loft"). Its facet belonged to the
   * other place, so it goes too.
   */
  const sectionPlaceIds = material.places.map((candidate) => candidate.id);
  const moved = typeof raw.placeId === "string" && !sectionPlaceIds.includes(raw.placeId) && sectionPlaceIds.length === 1;
  if (moved) {
    findings.push({
      code: "PLACE-MOVED", severity: "report", path: `${at}.placeId`, match: String(raw.placeId),
      message: `Slot ${slot} was set in ${String(raw.placeId)}; the section is set in ${sectionPlaceIds[0]} alone, so it was moved there.`,
    });
  }
  const placeId = moved ? sectionPlaceIds[0] : raw.placeId;
  /*
   * The lane as the brain spelled it: "slow motion" is slow motion and "cut" is
   * a cut. A word that is none of the lanes is planned as a cut and said,
   * rather than refusing every slot of the answer (2026-09-25).
   */
  const spelledLane = readPlannedLaneSpelling(raw.lane);
  if (!spelledLane.known) {
    findings.push({
      code: "LANE-UNREAD", severity: "report", path: `${at}.lane`, match: String(raw.lane),
      message: `Slot ${slot} asks for the lane "${String(raw.lane)}", which is none of the lanes; it is planned as a cut.`,
    });
  }
  const props = Array.isArray(raw.props)
    ? raw.props.flatMap((entry, index) => {
      const words = typeof entry === "string" ? entry.trim() : "";
      const slug = words.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
      const prop = material.props.find((candidate) => candidate.id === words)
        ?? material.props.find((candidate) => candidate.id === slug);
      if (prop && prop.allowedPlaceIds.includes(String(placeId))) return [prop.id];
      findings.push({
        code: "PROP-DROPPED", severity: "report", path: `${at}.props[${index}]`, match: String(entry),
        message: prop
          ? `Slot ${slot} sets the prop "${prop.id}" in ${String(placeId)}, where the design does not allow it; it was dropped.`
          : `Slot ${slot} names "${String(entry)}", which is not one of the design's props; it was dropped.`,
      });
      return [];
    })
    : raw.props;
  const withCode = {
    ...raw,
    placeId,
    ...(moved ? { facetId: null } : {}),
    props,
    ...(aimed ? { placement: "unset", head: null, gazeTarget: null } : {}),
    sectionIndex: material.section.sectionIndex,
    lane: spelledLane.lane,
  };
  const result = parseShotSpecV1(withCode);
  if (!result.ok) {
    const said = /^The Shot Spec: shot(\S*) (.*?)\.?$/.exec(result.error);
    return read.fail(said ? `${at}${said[1]}` : at, said ? said[2] : "is not a Shot Spec");
  }
  let spec = result.value;
  const place = material.places.find((candidate) => candidate.id === spec.placeId);
  if (!place) return read.fail(`${at}.placeId`, `is "${spec.placeId}", not one of the section's places (${material.places.map((entry) => entry.id).join(", ")})`);
  if (spec.facetId !== null && !place.facets.some((facet) => facet.id === spec.facetId)) {
    read.fail(`${at}.facetId`, `is "${spec.facetId}", not a facet of ${place.id} (${place.facets.map((facet) => facet.id).join(", ") || "it has none"})`);
  }
  for (const propId of spec.props) {
    const prop = material.props.find((candidate) => candidate.id === propId);
    if (!prop || !prop.allowedPlaceIds.includes(place.id)) read.fail(`${at}.props`, `names "${propId}", not a prop allowed in ${place.id}`);
  }
  const presence = spec.presence;
  if ((presence.kind === "cast" || presence.kind === "cast-distant")
    && !material.presence.people.some((person) => person.characterId === presence.characterId)) {
    /* The refusal names who may appear, as every refusal here does: a repair told only "not the cast" guessed a new id twice (2026-09-27). */
    const cast = material.presence.people.map((person) => person.characterId);
    read.fail(`${at}.presence.characterId`, cast.length
      ? `is "${presence.characterId}", not one of the piece's cast (${cast.join(", ")})`
      : `is "${presence.characterId}", but this piece casts no one: its presence is "none" or "anonymous"`);
  }
  /*
   * AN UNNAMED PERSON IS A KIND OF PERSON, NEVER "A FIGURE" (2026-09-27). The
   * sketch drew "a figure" as a flat white figure-shaped hole, and the still, an
   * edit of that sketch, kept it: 4 of 4 at two seeds, with "paper white" changed
   * or not, while "The man" in its place drew a man (Lab A/B on shot 36 of
   * 5e658fe5). The artist's own words are never refused here; this is the
   * Director's writer, whose prompt had taught it the word.
   */
  if (presence.kind === "anonymous" && /\bfigures?\b/i.test(presence.what)) {
    read.fail(`${at}.presence.what`, `is "${presence.what}": "a figure" is drawn as a flat cut-out of a person. Name the kind of person, e.g. "a man in a dark coat" or "a woman"`);
  }
  if (!(DIRECTOR_MOTION_MOVES as readonly string[]).includes(spec.motion.move)) {
    read.fail(`${at}.motion.move`, `must be ${DIRECTOR_MOTION_MOVES.map((move) => `"${move}"`).join(" or ")}: travel toward or away from something in the place`);
  }
  const destinations = destinationsOf(place);
  const destination = spec.motion.destination?.trim() ?? "";
  const bare = (text: string) => text.trim().replace(/[.\s]+$/, "").replace(/^(?:the|a|an)\s+/i, "").toLowerCase();
  let named = destinations.find((entry) => bare(entry) === bare(destination));
  if (!named && destination) {
    /*
     * The view may travel toward a prop of this place: it is in the picture,
     * and the board's own P5 accepts a declared prop as a destination. The
     * brain aims at the material itself ("clay-lump"), and two of three
     * answers for one section were thrown away over it (2026-09-25). The prop
     * is declared on the slot so the board sees what the view travels to.
     */
    const slug = destination.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    const prop = material.props.find((candidate) => candidate.allowedPlaceIds.includes(place.id)
      && (candidate.id === destination || candidate.id === slug || bare(candidate.phrase) === bare(destination)));
    if (prop) {
      named = prop.phrase.trim().replace(/[.\s]+$/, "");
      if (!spec.props.includes(prop.id)) spec = { ...spec, props: [...spec.props, prop.id] };
      findings.push({
        code: "DESTINATION-PROP", severity: "report", path: `${at}.motion.destination`, match: destination,
        message: `Slot ${slot}'s view travels toward "${named}", a prop of this place; it is declared on the slot so the board holds it.`,
      });
    }
  }
  if (!named) {
    return read.fail(`${at}.motion.destination`, `must be one of the place's furniture or lights, copied exactly (${destinations.join("; ") || "the place names none"})`);
  }
  spec = { ...spec, motion: { ...spec.motion, destination: named } };
  if (spec.presence.kind === "none" && spec.motion.subject) {
    findings.push({
      code: "MOTION-SUBJECT", severity: "report", path: `shots[${slot}].motion.subject`, match: spec.motion.subject,
      message: `Slot ${slot} has nobody in it, so its subject movement ("${spec.motion.subject}") was dropped: in an empty panel it would invent the subject.`,
    });
    spec = { ...spec, motion: { ...spec.motion, subject: null } };
  }
  /* An event belongs to the set piece's opening: anywhere else it is dropped and said. A landing is never the writer's. */
  const openingSlot = material.section.setPiece?.slot ?? null;
  if (spec.event && slot !== openingSlot) {
    findings.push({
      code: "EVENT-DROPPED", severity: "report", path: `shots[${slot}].event`,
      message: `Slot ${slot} is not this section's set piece opening${openingSlot === null ? " (the section has none)" : ` (slot ${openingSlot})`}, so its event was dropped.`,
    });
    spec = { ...spec, event: null };
  }
  if (spec.landing) {
    findings.push({
      code: "LANDING-DERIVED", severity: "report", path: `shots[${slot}].landing`,
      message: `Slot ${slot} wrote a landing of its own; a landing is written by code from its set piece's event, so it was dropped.`,
    });
    spec = { ...spec, landing: null };
  }
  return spec;
}

/**
 * The slots a checked answer's findings ask to write again; null when one of
 * them is about the whole section. Read the way the retake's own lines were
 * written (`previous.onceSpent`): a "once" finding asks only the retake it
 * earned, so a spent whole-section finding (TREATMENT-UNSHOT) never turns a
 * later one-slot retake into a whole-section one, and a spent slot finding
 * (SLOWMO-*) never adds its slot to a retake that gives no reason for it.
 */
export function retakeSlotsOf(previous: PlannerPrevious<PlanShotsV1> | null): number[] | null {
  if (!previous) return null;
  const asking = previous.findings.filter((finding) => planningFindingAsksRetake(finding, previous.onceSpent));
  const slots = new Set<number>();
  for (const finding of asking) {
    const match = /^shots\[(\d+)\]/.exec(finding.path);
    if (!match) return null;
    const slot = Number(match[1]);
    /* A derived landing is written by code from its opening's event: a finding on it is its opening's to retake. */
    slots.add(previous.value.shots[slot]?.landing && slot > 0 ? slot - 1 : slot);
  }
  return slots.size > 0 ? [...slots].sort((a, b) => a - b) : null;
}

/**
 * A RETAKEN SLOT THAT IS A KEPT BRIDGE'S LANDING IS TOLD SO, in code terms.
 * A partial retake shows only the slot's number and its own findings, never
 * the kept slots, so a landing rewritten for one stray word used to break the
 * pairing blind: the kept bridge in front of it was then settled to a cut and,
 * in a bridge section, TREATMENT-UNSHOT asked for the whole section again
 * (review 2026-09-25). One line per such slot names what the landing must keep
 * of its bridge -- the place, the facet, who is in shot -- and that only the
 * distance changes, which is exactly what `directorLaneRefusal` checks.
 */
export function landingRetakeLines(
  previous: PlannerPrevious<PlanShotsV1> | null,
  retakeSlots: readonly number[] | null,
): string[] {
  if (!previous || !retakeSlots) return [];
  return retakeSlots.flatMap((slot) => {
    /* A derived landing is never retaken: its opening is (`retakeSlotsOf`). */
    if (previous.value.shots[slot]?.landing) return [];
    const bridge = slot > 0 && !retakeSlots.includes(slot - 1) ? previous.value.shots[slot - 1] : undefined;
    if (!bridge || bridge.lane !== "bridge") return [];
    const who = bridge.presence.kind === "cast" || bridge.presence.kind === "cast-distant"
      ? `the same cast member, presence characterId "${bridge.presence.characterId}"`
      : "nobody in shot, presence {\"kind\":\"none\"}";
    return [
      `- shots[${slot}]: Slot ${slot} is the LANDING of slot ${slot - 1}'s bridge, which is kept: that take ends exactly on this slot's picture. `
      + `Keep placeId "${bridge.placeId}", facetId ${bridge.facetId === null ? "null" : `"${bridge.facetId}"`} and ${who}, seen from the same side; `
      + `change only the distance, to a frame nearer or farther than slot ${slot - 1}'s ${JSON.stringify(bridge.frame)}.`,
    ];
  });
}

/**
 * A SET PIECE'S LANDING IS WRITTEN BY CODE (the set-piece design, 2026-09-26):
 * the opening's picture with its event's change, and nothing else of the
 * writer's. It copies the opening's place, facet, presence, frame, placement,
 * head, gaze and props -- the edit keeps all of them -- takes the change as
 * its words (the board's text; its still binds `composeLandingInstruction`),
 * moves only in what keeps moving after the event (`after`), keeps the
 * opening's move and destination, cuts, and records the landing.
 *
 * WHAT CODE ADDS TO WHAT STAYS (KEEP-ADDED) is only what the opening's
 * picture shows and the change leaves alone (review of ae0fb4d7): a piece of
 * the place's furniture or lights whose head noun is in the opening's
 * composed words (`openingPictureWords`: a facet's paragraph REPLACES its
 * place's, so a facet view shows only what the facet names), whose head noun
 * the change does not name ("the furnace now glows" never also keeps "a round
 * brick furnace"), and that no keep already names. A kept thing that is not
 * in the picture is ADDED by the edit (§8ag), which is why KEEP-ABSENT gates
 * the writer's own keeps; code holds itself to the same.
 */
export function deriveLanding(
  opening: ShotSpecV1 & { readonly event: ShotSpecEventV1 },
  slot: number,
  place: PlaceV1 | undefined,
  name: string,
  findings: PlanningFinding[],
  props: readonly PropV1[] = [],
): ShotSpecV1 {
  const bare = (text: string) => text.trim().replace(/[.\s]+$/, "").replace(/^(?:the|a|an)\s+/i, "").toLowerCase();
  const kept = new Set(opening.event.keeps.map(bare));
  const keptHeads = new Set(opening.event.keeps.map(headStemOf).filter((head): head is string => head !== null));
  const pictured = new Set(stemsOf(openingPictureWords(opening, place, props)));
  const changing = new Set(stemsOf(opening.event.change));
  const added = (place ? destinationsOf(place) : []).filter((thing) => {
    const head = headStemOf(thing);
    return !!head && !kept.has(bare(thing)) && !keptHeads.has(head) && pictured.has(head) && !changing.has(head);
  });
  const keeps = [...opening.event.keeps, ...added].slice(0, STORYBOARD_LANDING_MAX_KEEPS);
  if (added.length > 0) {
    findings.push({
      code: "KEEP-ADDED", severity: "report", path: `shots[${opening.slot}].event.keeps`, match: added.join("; "),
      message: `Slot ${opening.slot}'s event keeps nothing of ${added.join("; ")}, which the place puts in its picture and the change does not name; ${added.length === 1 ? "it was" : "they were"} added to what stays, so the edit keeps ${added.length === 1 ? "it" : "them"}.`,
    });
  }
  return {
    ...opening,
    slot,
    beat: name.slice(0, 80) || opening.beat,
    action: null,
    words: opening.event.change,
    motion: {
      subject: null,
      envStems: opening.event.after ? [opening.event.after] : [],
      move: opening.motion.move,
      destination: opening.motion.destination,
    },
    lane: "i2v",
    landing: { change: opening.event.change, keeps },
    event: null,
  };
}

/**
 * The brain's answer as a section's shots. A first answer covers every slot;
 * a partial retake covers the slots it was asked for, which are merged into
 * the kept ones.
 */
export function parseShotsAnswer(
  answer: unknown,
  material: ShotsMaterial,
  previous: PlannerPrevious<PlanShotsV1> | null,
): PlannerParse<PlanShotsV1> {
  const findings: PlanningFinding[] = [];
  const retakeSlots = retakeSlotsOf(previous);
  const piece = material.section.setPiece ?? null;
  const openingSlot = piece ? piece.slot : null;
  const landingSlot = openingSlot === null ? null : openingSlot + 1;
  const result = read.guarded("The shots", () => {
    const raw = read.object(answer, "answer");
    /*
     * A retake that also rewrote slots it was not asked for: the kept slots
     * stand, so the extra ones are not read. One invalid extra slot threw a
     * whole nine-slot retake away (2026-09-25).
     */
    const slotOf = (entry: unknown) => (typeof entry === "object" && entry !== null ? (entry as { slot?: unknown }).slot : undefined);
    /*
     * THE LANDING IS CODE'S. The writer answers the set piece's landing slot
     * with a placeholder, `{"slot": N+1, "landingOf": N}`; whatever it wrote
     * there instead is replaced by the derived landing and said. A partial
     * retake of the opening never asks for the landing, and one written anyway
     * is not read.
     */
    const landingWritten = landingSlot !== null && Array.isArray(raw.shots)
      ? raw.shots.find((entry) => slotOf(entry) === landingSlot)
      : undefined;
    const placeholder = !!landingWritten && typeof landingWritten === "object" && (landingWritten as { landingOf?: unknown }).landingOf === openingSlot;
    const withoutLanding = landingSlot !== null && Array.isArray(raw.shots)
      ? raw.shots.filter((entry) => slotOf(entry) !== landingSlot)
      : raw.shots;
    const answered = retakeSlots && Array.isArray(withoutLanding)
      ? withoutLanding.filter((entry) => typeof slotOf(entry) !== "number" || retakeSlots.includes(slotOf(entry) as number))
      : withoutLanding;
    if (Array.isArray(withoutLanding) && Array.isArray(answered) && answered.length < withoutLanding.length) {
      const extra = withoutLanding.filter((entry) => !answered.includes(entry)).map(slotOf);
      findings.push({
        code: "RETAKE-EXTRA", severity: "report", path: "shots",
        message: `The retake also rewrote slot${extra.length === 1 ? "" : "s"} ${extra.join(", ")}, which it was not asked for; the kept version${extra.length === 1 ? "" : "s"} stand.`,
      });
    }
    const specs = read.list(answered, "shots", (entry, at) => readSpec(entry, at, material, findings), { nonEmpty: true, max: 64 });
    const bySlot = new Map<number, ShotSpecV1>();
    for (const spec of specs) {
      if (bySlot.has(spec.slot)) read.fail("shots", `writes slot ${spec.slot} twice`);
      bySlot.set(spec.slot, spec);
    }
    const wanted = (retakeSlots ?? material.section.slots.map((_slot, index) => index)).filter((slot) => slot !== landingSlot);
    const missing = wanted.filter((slot) => !bySlot.has(slot));
    if (missing.length) read.fail("shots", `leaves out slot${missing.length === 1 ? "" : "s"} ${missing.join(", ")}`);
    const kept = retakeSlots && previous ? previous.value.shots : null;
    const merged = material.section.slots.map((_slot, index) => (kept && !retakeSlots!.includes(index) ? kept[index] : bySlot.get(index)));
    if (openingSlot === null || landingSlot === null) return merged as ShotSpecV1[];
    return withLanding(merged, openingSlot, landingSlot, { written: !!landingWritten, placeholder }, material, findings);
  });
  if (!result.ok) return result;
  return {
    ok: true,
    value: { version: 1, sectionIndex: material.section.sectionIndex, sceneNumber: material.section.sceneNumber, runSeed: material.runSeed, shots: result.value },
    findings,
  };
}

/**
 * The set piece's two slots settled: the opening forced onto the bridge where
 * this machine offers it, and the landing derived from its event. An opening
 * with no event cannot have a landing: both slots are asked again, and until
 * then the landing slot holds a copy of the opening's picture as a cut.
 */
function withLanding(
  merged: readonly (ShotSpecV1 | undefined)[],
  openingSlot: number,
  landingSlot: number,
  written: { readonly written: boolean; readonly placeholder: boolean },
  material: Pick<ShotsMaterial, "section" | "places" | "lanesOffered" | "props">,
  findings: PlanningFinding[],
): ShotSpecV1[] {
  const opening = merged[openingSlot];
  if (!opening) return merged as ShotSpecV1[];
  const piece = material.section.setPiece!;
  const out = [...merged] as ShotSpecV1[];
  const place = material.places.find((candidate) => candidate.id === opening.placeId);
  if (!opening.event) {
    findings.push({
      code: "SETPIECE-UNSHOT", severity: "gate", path: `shots[${openingSlot}].event`,
      message: `Slot ${openingSlot} is the set piece "${piece.name}"'s OPENING and carries no event. Write its event {change, keeps, motion, after}; its landing (slot ${landingSlot}) is written by code from it.`,
      measuredRef: "the set-piece design 2026-09-26",
    });
    findings.push({
      code: "SETPIECE-UNSHOT", severity: "gate", path: `shots[${landingSlot}]`,
      message: `Slot ${landingSlot} is the set piece's LANDING and waits for its opening's event.`,
    });
    out[landingSlot] = { ...opening, slot: landingSlot, lane: "i2v", event: null };
    return out;
  }
  if (written.written && !written.placeholder) {
    findings.push({
      code: "LANDING-DERIVED", severity: "report", path: `shots[${landingSlot}]`,
      message: `Slot ${landingSlot} is the set piece's landing, written by code from slot ${openingSlot}'s event; what was written there was not used.`,
    });
  }
  const bridge = material.lanesOffered.includes("bridge") ? "bridge" : opening.lane;
  out[openingSlot] = { ...opening, lane: bridge };
  out[landingSlot] = deriveLanding({ ...opening, lane: bridge, event: opening.event }, landingSlot, place, piece.name, findings, material.props);
  return out;
}

/**
 * THE SECTION'S SET PIECE SETTLED AGAIN after a slot was rewritten by
 * anything but the shot writer (the text revision): its landing re-derived
 * from its opening's event, exactly as the writer's own answer is
 * (`withLanding`). A rewritten opening's landing otherwise described the old
 * picture, and a landing rewritten as a spec of its own was drawn separately
 * -- the measured dissolve (§8bw; review of ae0fb4d7).
 */
export function withSetPieceLanding(
  shots: readonly ShotSpecV1[],
  material: Pick<ShotsMaterial, "section" | "places" | "lanesOffered" | "props">,
  findings: PlanningFinding[] = [],
): ShotSpecV1[] {
  const piece = material.section.setPiece;
  if (!piece || !shots[piece.slot] || piece.slot + 1 >= shots.length) return [...shots];
  return withLanding(shots, piece.slot, piece.slot + 1, { written: false, placeholder: true }, material, findings);
}

/* ------------------------------------------------------ compose and check */

export interface ComposedSection {
  readonly composed: readonly PlanShotsComposedV1[];
  /** Each slot's panel, or null where its spec did not compose. */
  readonly panels: readonly (DirectorComposedPanel | null)[];
  readonly findings: readonly PlanningFinding[];
}

export interface SectionDesign {
  readonly plan: SectionPlanV1;
  readonly section: SectionPlanSectionV1;
  readonly places: readonly PlaceV1[];
  readonly style: DesignStyleV1;
  readonly presence: PresenceV1;
  readonly props: readonly PropV1[];
  readonly runSeed: number;
  readonly names: readonly string[];
  /** Each character's adopted reference sha now; without it no confirmed wardrobe composes (D5). */
  readonly referenceSha256ByCharacter: Readonly<Record<string, string | null>>;
  readonly fps: number;
}

/** The panel a spec composes to, with the plan's motion, frame and lane recorded on it (outside every hash). */
function plannedPanel(panel: DirectorComposedPanel, spec: ShotSpecV1, section: SectionPlanSectionV1): DirectorComposedPanel {
  return {
    ...panel,
    plan: {
      ...panel.plan,
      frame: spec.frame,
      motion: {
        ...spec.motion,
        move: spec.motion.move as "push-in" | "pull-back",
        envStems: [...spec.motion.envStems],
        layers: [...(section.layers ?? [])],
        /* A set piece's opening: the bridge says the event (`directorMotionParts`). */
        ...(spec.event ? { event: spec.event.motion } : {}),
      },
      lane: spec.lane,
      /* A landing's still is its previous slot's still with this one change (§8bw); absent keeps the plan as it was. */
      ...(spec.landing ? { landing: { change: spec.landing.change, keeps: [...spec.landing.keeps] } } : {}),
    },
  };
}

/** Compose every slot and check the section with the board's own rules. */
export function composeSection(shots: readonly ShotSpecV1[], design: SectionDesign, artifactId: string): ComposedSection {
  const findings: PlanningFinding[] = [];
  const composeDesign: DirectorComposeDesign = { places: design.places, props: design.props, presence: design.presence };
  /* A changed prop STAYS changed: each prop is in its latest state as of this section, so a quiet interlude does not bring the lump back. */
  const began: Record<string, string> = {};
  for (const earlier of design.plan.sections) {
    if (earlier.sectionIndex >= design.section.sectionIndex) break;
    for (const row of earlier.propStates ?? []) began[row.propId] = row.state;
  }
  const propStates: Record<string, string> = { ...began };
  for (const row of design.section.propStates ?? []) propStates[row.propId] = row.state;
  /*
   * A set piece IS the section's change happening (the shots prompt says so), so
   * its opening, and every slot before it, shows the props as the section began;
   * the landing and after show what the section made them. Composing the new
   * state into the opening drew the landing twice: section 2 of 5e658fe5 froze
   * its pool into glass while its opening already showed the glass, and no
   * retake could clear SETPIECE-SHOWN because code wrote it (2026-09-27).
   */
  const pieceSlot = design.section.setPiece?.slot ?? -1;
  const panels = shots.map((spec, index) => {
    const timing = sectionSlotTiming(design.plan, design.section.sectionIndex, index);
    if (!timing) {
      findings.push({ code: "T2", severity: "block", path: `shots[${index}]`, message: `Slot ${index} is not in the section plan.` });
      return null;
    }
    const result = composeDirectorPanel({
      spec,
      design: composeDesign,
      timing,
      artifactId,
      runSeed: design.runSeed,
      mode: "director",
      castNames: design.names,
      libraryNames: design.names,
      referenceSha256ByCharacter: design.referenceSha256ByCharacter,
      propStates: index <= pieceSlot ? began : propStates,
    });
    if (!result.ok) {
      for (const error of result.errors) {
        findings.push({ code: error.code, severity: "block", path: `shots[${index}]`, message: `Slot ${index}: ${error.message}` });
      }
      return null;
    }
    for (const note of result.notes) {
      /* The board's own P15 says the same about the wardrobe, once, below. */
      if (note.code === "P15") continue;
      findings.push({ code: note.code, severity: "report", path: `shots[${index}]`, message: `Slot ${index}: ${note.message}` });
    }
    return plannedPanel(result.panel, spec, design.section);
  });
  const live = panels.filter((panel): panel is DirectorComposedPanel => panel !== null);
  if (live.length === panels.length) {
    const style = design.style;
    const linted = lintComposedPanels({
      panels: live,
      board: {
        casting: [],
        styleContract: derivedStoryboardStyleContract(style),
        ...(style.sketch ? { sketchMedium: style.sketch.medium, sketchFidelity: style.sketch.fidelity, sketchFigures: style.sketch.figures } : {}),
      },
      design: storyboardBoardLintDesignOf(composeDesign, style),
      sections: [{
        sceneNumber: design.section.sceneNumber,
        panelCount: design.section.slots.length,
        seconds: design.section.slots.reduce((sum, slot) => sum + slot.bars * design.section.barSeconds, 0),
      }],
      fps: design.fps,
    });
    for (const finding of linted.findings) {
      const index = finding.scope.kind === "panel" ? linted.panelIds.indexOf(finding.scope.id ?? "") : -1;
      findings.push({
        code: finding.code,
        severity: finding.severity,
        path: index >= 0 ? `shots[${index}]` : "section",
        message: index >= 0 ? `Slot ${index}: ${finding.message}` : finding.message,
        ...(finding.match ? { match: finding.match } : {}),
        measuredRef: finding.measuredRef,
      });
    }
  }
  /*
   * WHAT EACH SLOT'S STILL WILL BIND, from the same functions the binder calls
   * (`bindDirectorStills`): an ordinary slot's `composeDirectorStillText`, a
   * landing's `composeLandingInstruction`. The card shows these bytes before
   * any GPU work.
   */
  const stillDesign = { presence: design.presence, places: design.places, paletteGroups: design.style.paletteGroups };
  const stillOf = (panel: DirectorComposedPanel | null): string => {
    if (!panel) return "";
    if (panel.plan.landing) return composeLandingInstruction(panel.plan.landing);
    const text = composeDirectorStillText(panel, stillDesign, { names: design.names, referenceSha256ByCharacter: design.referenceSha256ByCharacter });
    return text.ok ? text.text : "";
  };
  const composed = shots.map((spec, index) => {
    const panel = panels[index];
    return {
      slot: index,
      sketchPrompt: panel?.sketchPrompt ?? "",
      holdSeconds: panel?.holdSeconds ?? 0,
      motionPrompt: panel ? composeDirectorMotionText(panel.plan, design.names) : "",
      stillPrompt: stillOf(panel),
    };
  });
  return { composed, panels, findings };
}

/** The prose a spec carries that the board checks do not see: the clip's motion lines and the action. */
function motionProse(shots: readonly ShotSpecV1[], design: Pick<SectionDesign, "places" | "names">): PlanningFinding[] {
  return shots.flatMap((spec, index) => {
    if (spec.landing) return [];
    const place = design.places.find((candidate) => candidate.id === spec.placeId);
    const wet = (place?.surfaces ?? []).some((surface) => surface !== "dry");
    /* A line the composer drops (equipment, stillness) is retaken rather than silently lost from the clip. */
    const forbidden = [
      ...(spec.motion.subject ? [{ path: `shots[${index}].motion.subject`, text: spec.motion.subject }] : []),
      ...spec.motion.envStems.map((text, stem) => ({ path: `shots[${index}].motion.envStems[${stem}]`, text })),
    ].flatMap((line) => {
      const words = motionForbiddenIn(line.text);
      return words.length ? [{
        code: "MOTION-CAMERA", severity: "gate" as const, path: line.path, match: words.join(", "),
        message: `Slot ${index}'s motion line names ${words.join(", ")}. Equipment in clip words is drawn, and asking for stillness does not hold; the line is left out of the clip. Describe what moves in the place.`,
        measuredRef: "AGENTS.md: camera equipment in a motion prompt drew a tripod (2026-09-20); stillness held 5 of 12",
      }] : [];
    });
    /*
     * A CLASS OR A RELATION IN THE SUBJECT LINE ("turns sharply toward a piece
     * of the furniture", "strides toward one of the lights"): the words of an
     * example copied, not a thing in the place, and a relation bound into a
     * clip is drawn as something that satisfies it (§8bo). The gaze and the
     * destination are held to the place's furniture exactly; the subject line
     * is held to naming it (review 2026-09-25).
     */
    const things = place ? destinationsOf(place) : [];
    const placeholders = spec.motion.subject ? motionPlaceholdersIn(spec.motion.subject, things) : [];
    const placeholder: PlanningFinding[] = placeholders.length ? [{
      code: "MOTION-PLACEHOLDER", severity: "gate", path: `shots[${index}].motion.subject`, match: placeholders.join(", "),
      message: `Slot ${index}'s subject line says ${placeholders.map((word) => `"${word}"`).join(", ")} where a thing of the place belongs. A clip line naming a class or a relation is drawn as something that satisfies it; name the piece of furniture or the light exactly${things.length ? ` (${things.join("; ")})` : ""}, or give the action no target.`,
      measuredRef: MOTION_PLACEHOLDER_RULE.measuredRef,
    }] : [];
    return [...forbidden, ...placeholder, ...lintPlanningProse(
      [
        ...(spec.motion.subject ? [{ path: `shots[${index}].motion.subject`, text: spec.motion.subject, renderBound: true }] : []),
        ...spec.motion.envStems.map((text, stem) => ({ path: `shots[${index}].motion.envStems[${stem}]`, text, renderBound: true })),
        ...(spec.action ? [{ path: `shots[${index}].action`, text: spec.action, renderBound: false }] : []),
      ],
      { names: design.names, surfaceWordsAllowed: wet },
    )];
  });
}

/*
 * A SECTION THAT CHANGES THE STORY OBJECT SHOWS IT (2026-09-25). The section
 * plan says what the object becomes here; a section whose shots never declare
 * it leaves the change off screen, which is how Love Has a Shape's clay never
 * became anything. The whole section is asked again.
 */
function storyFindings(shots: readonly ShotSpecV1[], design: SectionDesign): PlanningFinding[] {
  const objectId = design.plan.storyObject ?? null;
  if (!objectId || !(design.section.propStates ?? []).some((row) => row.propId === objectId)) return [];
  if (shots.some((spec) => spec.props.includes(objectId))) return [];
  return [{
    code: "STORY-UNSEEN", severity: "gate", path: "shots",
    message: `This section changes the story object "${objectId}" and no shot declares it. Give it a shot of its own, close enough to see its new form.`,
  }];
}

/* ------------------------------------------------------------ the lanes */

/** What the lane rule reads of a spec: its place, frame and presence, and its motion with the section's layers, as `composeSection` records them on the panel. */
function laneShotOf(spec: ShotSpecV1, section: Pick<SectionPlanSectionV1, "layers">): DirectorLaneShot {
  return {
    placeId: spec.placeId,
    facetId: spec.facetId,
    presence: spec.presence,
    frame: spec.frame,
    motion: {
      subject: spec.motion.subject,
      envStems: spec.motion.envStems,
      layers: section.layers ?? [],
      ...(spec.event ? { event: spec.event.motion } : {}),
    },
    ...(spec.landing ? { landing: spec.landing } : {}),
  };
}

export interface LaneDesign {
  readonly section: Pick<SectionPlanSectionV1, "layers" | "lane" | "slots">;
  readonly names: readonly string[];
  /** The lanes a planned shot may take on this machine (`directorLanesOffered`). */
  readonly lanesOffered: readonly DirectorOfferedLane[];
}

/*
 * WORDS A SLOW-MOTION SLOT CANNOT CARRY, on the specs as the brain wrote them
 * (before any lane is settled, so the retake is asked for the slot the brain
 * meant). A speed word is dropped from the clip (the speed LoRA's card, §8bk
 * bound only the action), and a subject that names one is dropped whole, which
 * leaves the slowed take nothing to slow; a weight shift, a lean or a breath
 * slowed down is a still with a tremor. Each is asked again once, then kept
 * and said: the lane rule then settles a slot with no subject left to a cut.
 */
function slowMotionWordFindings(shots: readonly ShotSpecV1[], design: LaneDesign): PlanningFinding[] {
  if (!design.lanesOffered.includes("slow-motion")) return [];
  return shots.flatMap((spec, index) => {
    if (spec.lane !== "slow-motion" || spec.presence.kind === "none") return [];
    const lines = [
      ...(spec.motion.subject ? [{ path: `shots[${index}].motion.subject`, text: spec.motion.subject }] : []),
      ...spec.motion.envStems.map((text, stem) => ({ path: `shots[${index}].motion.envStems[${stem}]`, text })),
    ];
    const speed: PlanningFinding[] = lines.flatMap((line) => {
      const words = speedWordsIn(line.text);
      return words.length ? [{
        code: "SLOWMO-WORDS", severity: "gate" as const, retake: "once" as const, path: line.path, match: words.join(", "),
        message: `Slot ${index} is slow motion and its line names a speed (${words.join(", ")}). The lane slows the take itself, and a line naming a speed is left out of the clip; write the action at full speed.`,
        measuredRef: "MEASURED_REFERENCE §8bk (the speed cells bound only the action); ltx25-i2v-speed card",
      }] : [];
    });
    const small = spec.motion.subject ? microMotionIn(spec.motion.subject) : [];
    const still: PlanningFinding[] = small.length ? [{
      code: "SLOWMO-STILL", severity: "gate", retake: "once", path: `shots[${index}].motion.subject`, match: small.join(", "),
      message: `Slot ${index} is slow motion and its action is too small to slow down (${small.join(", ")}). Give it a fast whole-body action with a beginning and an end, one the whole body carries.`,
      measuredRef: "MEASURED_REFERENCE §8bk (a sharp turn, slowed); Love Has a Shape's plan: a lean 16 times in 27 (2026-09-25)",
    }] : [];
    return [...speed, ...still];
  });
}

/**
 * EACH SLOT'S LANE, SETTLED IN CODE by the one lane rule the build uses
 * (`directorLaneRefusal`), against the slot after it in this section. A lane
 * this machine does not render, or one the rule refuses (a bridge on the last
 * slot, into another place, onto an unnamed figure; slow motion with nobody
 * in shot), is stored as a cut and said, with the rule's reason. What is
 * stored is what the board shows and the build pins, so the plan never holds
 * a lane that would quietly render as something else. Idempotent: a settled
 * section settles to itself, so a partial retake leaves the kept slots alone.
 */
export function settleLanes(shots: readonly ShotSpecV1[], design: LaneDesign): { readonly shots: ShotSpecV1[]; readonly findings: PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  const settled = shots.map((spec, index): ShotSpecV1 => {
    if (spec.lane === "i2v") return spec;
    const offeredAnywhere = (DIRECTOR_OFFERED_LANES as readonly string[]).includes(spec.lane);
    if (offeredAnywhere && !(design.lanesOffered as readonly string[]).includes(spec.lane)) {
      findings.push({
        code: "LANE-HOST", severity: "report", path: `shots[${index}].lane`, match: spec.lane,
        message: `Slot ${index} asks for the ${spec.lane} lane, which this machine does not render (it offers ${design.lanesOffered.join(", ")}); it is stored as a cut.`,
      });
      return { ...spec, lane: "i2v" };
    }
    const next = shots[index + 1] ?? null;
    const reason = directorLaneRefusal(spec.lane, laneShotOf(spec, design.section), next ? laneShotOf(next, design.section) : null, design.names);
    if (!reason) return spec;
    findings.push({
      code: "LANE-SETTLED", severity: "report", path: `shots[${index}].lane`, match: spec.lane,
      message: `Slot ${index} asks for the ${spec.lane} lane and is stored as a cut: ${reason}`,
      measuredRef: "design §7.7; directorLaneRefusal",
    });
    return { ...spec, lane: "i2v" };
  });
  return { shots: settled, findings };
}

/*
 * THE SECTION'S TREATMENT IS SHOT (§7.7). A section the plan gave a bridge or
 * slow motion, whose settled slots carry none, cuts where the plan meant it to
 * travel or slow down: the whole section is asked again, once, with the
 * reasons its asks were settled. A treatment this machine does not offer asks
 * nothing, and neither does a bridge in a section of one slot. Nor does a
 * slow-motion section whose slow-motion slot is already asked again for its
 * words (SLOWMO-WORDS, SLOWMO-STILL): that slot's retake is the treatment's.
 */
function treatmentFindings(
  settled: readonly ShotSpecV1[],
  settling: readonly PlanningFinding[],
  words: readonly PlanningFinding[],
  design: LaneDesign,
): PlanningFinding[] {
  const treatment = design.section.lane;
  /* A section's bridge treatment is withdrawn (§8bw); its set piece is its bridge now. */
  if (treatment !== "slow-motion") return [];
  if (!design.lanesOffered.includes(treatment)) return [];
  if (settled.some((spec) => spec.lane === treatment)) return [];
  if (words.length > 0) return [];
  const refused = settling.filter((finding) => finding.code === "LANE-SETTLED" && finding.match === treatment).map((finding) => finding.message);
  return [{
    code: "TREATMENT-UNSHOT", severity: "gate", retake: "once", path: "shots",
    message: `This section's treatment is slow motion, and no slot keeps it. Put at least one slot with someone in shot on "slow-motion", with a fast whole-body action written at full speed.${refused.length ? ` ${refused.join(" ")}` : ""}`,
    measuredRef: "design §7.7 (the section plan's treatment)",
  }];
}

/**
 * The section composed and checked: the value to store (its lanes settled,
 * with its composed words) and every finding. The slow-motion words are held
 * on the specs as written; the lanes are then settled, and the SETTLED specs
 * are composed, checked and stored, so the stored words are the words of the
 * lane each slot will render on.
 */
export function checkShots(
  value: PlanShotsV1,
  design: SectionDesign & Pick<LaneDesign, "lanesOffered">,
  artifactId: string,
): { value: PlanShotsV1; findings: PlanningFinding[] } {
  const words = slowMotionWordFindings(value.shots, design);
  const lanes = settleLanes(value.shots, design);
  const section = composeSection(lanes.shots, design, artifactId);
  const { setPiece: _recorded, ...rest } = value;
  const setPiece = shotSetPiece(lanes.shots, design);
  return {
    value: { ...rest, shots: lanes.shots, composed: section.composed, ...(setPiece ? { setPiece } : {}) },
    findings: [
      ...words,
      ...lanes.findings,
      ...treatmentFindings(lanes.shots, lanes.findings, words, design),
      ...section.findings,
      ...motionProse(lanes.shots, design),
      ...storyFindings(lanes.shots, design),
      ...setPieceShotFindings(lanes.shots, lanes.findings, section, design),
    ],
  };
}

/* ---------------------------------------------------------- the set piece */

/**
 * The section plan's set piece as these shots carry it, for the card: only
 * when the opening slot has its event and the next slot is the landing code
 * derived from it (a set piece shot as a cut is not one).
 */
export function shotSetPiece(shots: readonly ShotSpecV1[], design: Pick<SectionDesign, "section">): PlanShotsSetPieceV1 | null {
  const piece = design.section.setPiece;
  if (!piece) return null;
  if (!shots[piece.slot]?.event || !shots[piece.slot + 1]?.landing) return null;
  const startSeconds = design.section.startSeconds
    + design.section.slots.slice(0, piece.slot).reduce((sum, slot) => sum + slot.bars * design.section.barSeconds, 0);
  return {
    name: piece.name,
    kind: piece.kind,
    scale: piece.scale,
    slot: piece.slot,
    placeId: piece.placeId,
    facetId: piece.facetId,
    startSeconds: Number(startSeconds.toFixed(3)),
  };
}

const EVENT_WORDS = Object.freeze({ min: 30, max: 110 });
/* Light and colour: how bright a thing is, never what state it is in (a stove "glowing" in a paragraph does not show it "white-hot"). */
const LIGHT_STEMS: ReadonlySet<string> = new Set([
  "now", "glow", "glows", "glowing", "burning", "burns", "white", "hot", "bright", "light",
  ...namedColourNames().flatMap((name) => name.split(/\s+/)),
].map((word) => word.toLowerCase()));
const GENERIC_STEMS: ReadonlySet<string> = new Set([
  ...PLANNING_VOCABULARY.genericWorldWords.words.map((word) => word.toLowerCase()),
  ...LIGHT_STEMS,
]);
const PERSON_SUBJECTS: readonly string[] = [...BOARD_VOCABULARY.person.words, "he", "she", "his", "her", "him", "they", "their"];

/* Content words of three letters or more, each with its stem: a plural folded onto its singular. */
function stemmedWordsOf(text: string): { readonly word: string; readonly stem: string }[] {
  return contentWords(text).filter((word) => word.length >= 3)
    .map((word) => ({ word, stem: word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word }));
}

/* Content stems, three letters or more, with a plural folded onto its singular. */
function stemsOf(text: string): string[] {
  return stemmedWordsOf(text).map((entry) => entry.stem);
}

/* A preposition that starts a modifier: "racks OF glass rods" is racks. */
const MODIFIER_PREPOSITION = /\s+(?:of|with|in|on|at|from|by|along|across|around|behind|beside|beyond|above|below|under|over|near|inside|outside|against|between|through)\s+/i;

/** The head noun of a noun phrase, as a stem: "a squat iron stove" is stove, "racks of glass rods" is rack. Null when it has none. */
function headStemOf(phrase: string): string | null {
  const head = phrase.trim().split(MODIFIER_PREPOSITION)[0] ?? phrase;
  return stemsOf(head).at(-1) ?? null;
}

/**
 * THE WORDS AN OPENING'S PICTURE IS COMPOSED FROM, as `composeDirectorPanel`
 * puts them together: its own words, its view's paragraph -- a facet's
 * REPLACES its place's -- and its declared props' phrases. What the still is
 * drawn from, so what the edit can keep.
 */
function openingPictureWords(spec: Pick<ShotSpecV1, "words" | "facetId" | "props">, place: PlaceV1 | undefined, props: readonly PropV1[]): string {
  const facet = spec.facetId ? place?.facets.find((candidate) => candidate.id === spec.facetId) ?? null : null;
  return [
    spec.words,
    (facet ?? place)?.paragraph ?? "",
    ...spec.props.flatMap((id) => props.filter((prop) => prop.id === id).map((prop) => prop.phrase)),
  ].join(" ");
}

/**
 * WHERE THE OPENING ALREADY SHOWS THE CHANGE'S NEW STATE, or null: the
 * change's thing (the head noun before "now") within a few words of its new
 * state (the words right after "now", up to the first preposition, less the
 * light and colour words) in the opening's composed words. The
 * vigil example's stove-corner facet said "a squat iron stove with its door
 * open on orange coals" while its opening's words said the stove was shut and
 * its event opened the door (review of ae0fb4d7): the place's paragraph is
 * composed into the opening word for word, so the opening would already show
 * the landing, and the bridge would have nothing to transform.
 */
export function changeShownIn(change: string, openingWords: string): string | null {
  const [before, ...rest] = change.split(/(?<![\p{L}])now(?![\p{L}])/iu);
  if (rest.length === 0) return null;
  const head = headStemOf(before ?? "");
  if (!head) return null;
  const predicate = rest.join(" now ").trim().split(MODIFIER_PREPOSITION)[0] ?? "";
  const state = stemsOf(predicate).filter((word) => word !== head && !LIGHT_STEMS.has(word)).slice(0, 4);
  if (state.length === 0) return null;
  const opening = stemmedWordsOf(openingWords);
  for (const [index, entry] of opening.entries()) {
    if (entry.stem !== head) continue;
    const window = opening.slice(Math.max(0, index - 3), index + 4);
    if (window.some((near) => state.includes(near.stem))) return window.map((near) => near.word).join(" ");
  }
  return null;
}

/**
 * The place's furniture and lights a view shows: all of them from the place
 * itself, and from a facet only those its composed words name, since a
 * facet's paragraph replaces its place's (review of ae0fb4d7: benches, a
 * ridge beam and two lamps were kept in a stove-corner picture that has none).
 */
function viewThingsOf(place: PlaceV1 | undefined, facetId: string | null, pictureWords: string): string[] {
  if (!place) return [];
  const things = destinationsOf(place);
  if (!facetId) return things;
  const pictured = new Set(stemsOf(pictureWords));
  return things.filter((thing) => {
    const head = headStemOf(thing);
    return !!head && pictured.has(head);
  });
}

/**
 * THE SET PIECE'S OWN CHECKS, on the settled specs and the composed section:
 *
 *   SETPIECE-UNSHOT     (gate once) the opening's bridge was settled to a cut:
 *                       the event would render as a push-in, not happen;
 *   KEEP-ABSENT         (gate) a kept thing that is not in the opening's
 *                       picture: not its place's furniture or lights (in a
 *                       facet view, only those the facet's words name), a
 *                       declared prop, who is in it, or a word of its composed
 *                       words. A keep for a thing that is not there makes the
 *                       edit ADD it (§8ag);
 *   SETPIECE-SUBSTRATE  (gate) the change names nothing already in the
 *                       opening: an edit that is about nothing in the picture
 *                       draws a new picture, the measured dissolve (§8bw);
 *   SETPIECE-SHOWN      (gate once) the opening's composed words -- its own and
 *                       its view's paragraph -- already show the change's new
 *                       state (`changeShownIn`): the opening would look like
 *                       its landing;
 *   SETPIECE-PERSON     (gate) the person is the thing that changes: a figure
 *                       edited into another state morphs through the take
 *                       (unmeasured; the Worlds changed the world, never the
 *                       figure);
 *   EVENT-LENGTH        (report) the bridge's words outside 30-110;
 *
 * and every event rule and prose check on the change, each keep, the motion
 * and the after (`lintEventWords`).
 */
export function setPieceShotFindings(
  shots: readonly ShotSpecV1[],
  settling: readonly PlanningFinding[],
  section: Pick<ComposedSection, "panels">,
  design: Pick<SectionDesign, "section" | "places" | "props" | "presence" | "names"> & Pick<LaneDesign, "lanesOffered">,
): PlanningFinding[] {
  const piece = design.section.setPiece;
  if (!piece) return [];
  const opening = shots[piece.slot];
  const event = opening?.event;
  if (!opening || !event) return [];
  const at = `shots[${piece.slot}].event`;
  const findings: PlanningFinding[] = [];
  const settled = settling.find((finding) => finding.code === "LANE-SETTLED" && finding.path === `shots[${piece.slot}].lane`);
  if (!design.lanesOffered.includes("bridge")) {
    findings.push({
      code: "SETPIECE-HOST", severity: "report", path: `shots[${piece.slot}].lane`,
      message: `This machine does not render the bridge lane (it offers ${design.lanesOffered.join(", ")}), so the set piece "${piece.name}" renders as two cuts: its opening, then its landing. On the DGX Spark it transforms in one take.`,
    });
  } else if (settled || opening.lane !== "bridge") {
    findings.push({
      code: "SETPIECE-UNSHOT", severity: "gate", retake: "once", path: `shots[${piece.slot}]`,
      message: `Slot ${piece.slot} is the set piece "${piece.name}"'s opening and it does not bridge onto its landing${settled ? `: ${settled.message}` : ""}. Keep the opening waist up or wider, in the set piece's place, with the thing it happens to in the picture.`,
      measuredRef: "the set-piece design 2026-09-26: an event renders only as a bridge onto an edit of its opening (§8bw)",
    });
  }
  const place = design.places.find((candidate) => candidate.id === opening.placeId);
  const composed = section.panels[piece.slot]?.sketchPrompt ?? opening.words;
  const referent = section.panels[piece.slot]?.plan.referent ?? null;
  const person = opening.presence.kind === "cast" || opening.presence.kind === "cast-distant"
    ? design.presence.people.find((candidate) => candidate.characterId === (opening.presence as { characterId: string }).characterId) ?? null
    : null;
  const who = [
    ...(referent ? [referent] : []),
    ...(opening.presence.kind === "anonymous" ? [opening.presence.what] : []),
    ...(person ? [person.form] : []),
  ];
  const props = opening.props.flatMap((id) => design.props.filter((prop) => prop.id === id).map((prop) => prop.phrase));
  const things = [...(place ? destinationsOf(place) : []), ...props, ...who];
  /* What the opening's picture holds: a facet view holds only the place's things its words name (`viewThingsOf`). */
  const pictured = [...viewThingsOf(place, opening.facetId, `${composed} ${openingPictureWords(opening, place, design.props)}`), ...props, ...who];
  const openingStems = new Set(stemsOf([composed, ...pictured].join(" ")));
  event.keeps.forEach((keep, index) => {
    const stems = stemsOf(keep);
    const head = stems[stems.length - 1];
    if (!head || openingStems.has(head)) return;
    findings.push({
      code: "KEEP-ABSENT", severity: "gate", path: `${at}.keeps[${index}]`, match: keep,
      message: `The event keeps "${keep}", which is not in the opening's picture (not its place's furniture or lights, a prop in it, who is in it, or a word of its words). A thing kept that is not there is ADDED by the edit; keep only what the opening shows.`,
      measuredRef: "MEASURED_REFERENCE §8ag (the model adds rather than transforms)",
    });
  });
  const changeStems = stemsOf(event.change).filter((word) => !GENERIC_STEMS.has(word));
  if (!changeStems.some((word) => openingStems.has(word))) {
    findings.push({
      code: "SETPIECE-SUBSTRATE", severity: "gate", path: `${at}.change`, match: event.change,
      message: `The change names nothing already in the opening's picture. An event happens TO a thing that is there ("${piece.name}" in ${place?.name ?? opening.placeId}): name it in the change, so the edit changes that thing and keeps the rest.`,
      measuredRef: "MEASURED_REFERENCE §8bw (anything else that differs between the two pictures is a cut or a dissolve)",
    });
  }
  const shown = changeShownIn(event.change, `${composed} ${openingPictureWords(opening, place, design.props)}`);
  if (shown) {
    const facet = opening.facetId ? place?.facets.find((candidate) => candidate.id === opening.facetId) ?? null : null;
    findings.push({
      code: "SETPIECE-SHOWN", severity: "gate", retake: "once", path: `${at}.change`, match: shown,
      message: `The opening's picture already shows the change ("${shown}"): its words, and the ${facet ? `facet "${facet.id}"'s` : "place's"} paragraph composed into them word for word, describe the new state, so the opening would look like its landing and the bridge would have nothing to transform. Open the set piece in a view that shows the thing as it was ${facet ? "(the place itself, facetId null, or another facet)" : "(a facet)"}, or give the event another thing to happen to.`,
      measuredRef: "MEASURED_REFERENCE §8bw (the bridge interpolates only what differs between its two pictures)",
    });
  }
  const before = event.change.split(/(?<![\p{L}])now(?![\p{L}])/iu)[0] ?? "";
  const personHere = PERSON_SUBJECTS.filter((word) => new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, "iu").test(before));
  const referentHere = who.filter((phrase) => phrase && before.toLowerCase().includes(phrase.toLowerCase().replace(/^(?:a|an|the)\s+/, "")));
  if (opening.presence.kind !== "none" && (personHere.length > 0 || referentHere.length > 0)) {
    findings.push({
      code: "SETPIECE-PERSON", severity: "gate", path: `${at}.change`, match: [...personHere, ...referentHere].join(", "),
      message: "The change makes the person the thing that changes. The event happens to the world around them -- a light, a force, a form arriving -- and the person stays as the opening shows them (unmeasured: every Worlds event changed the world, never the figure).",
      measuredRef: "the set-piece design 2026-09-26 (unmeasured)",
    });
  }
  const words = event.motion.split(/\s+/).filter(Boolean).length;
  if (words < EVENT_WORDS.min || words > EVENT_WORDS.max) {
    findings.push({
      code: "EVENT-LENGTH", severity: "report", path: `${at}.motion`,
      message: `The bridge's event is ${words} words; the target is 50-75 (the Worlds ran 45-80), and outside ${EVENT_WORDS.min}-${EVENT_WORDS.max} it says too little or too much for 8 s.`,
    });
  }
  const wet = (place?.surfaces ?? []).some((surface) => surface !== "dry");
  findings.push(...lintEventWords([
    { path: `${at}.change`, text: event.change, kind: "change" },
    ...event.keeps.map((keep, index) => ({ path: `${at}.keeps[${index}]`, text: keep, kind: "keep" as const })),
    { path: `${at}.motion`, text: event.motion, kind: "motion" },
    ...(event.after ? [{ path: `${at}.after`, text: event.after, kind: "after" as const }] : []),
  ], {
    names: design.names,
    surfaceWordsAllowed: wet,
    openFrame: opening.presence.kind === "none" || opening.frame.kind === "open",
    things,
  }));
  return findings;
}
