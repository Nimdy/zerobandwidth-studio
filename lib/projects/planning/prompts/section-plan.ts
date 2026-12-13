import type { ChatMsg } from "@/lib/brain/client";
import type { DirectorOfferedLane } from "../director-motion";
import { PACING_CLASSES, type DesignStyleV1, type PlaceV1, type PresenceV1, type PropV1 } from "../director-types";
import { slotBarBounds } from "../partition-bars";
import type { PitchV1 } from "../look-types";
import type { SongNotesV1 } from "../song-notes-types";
import type { PlanningSongDigest } from "../sources";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock, songMapBlock } from "./common";
import { EXEMPLAR_SECTION_PLAN, SPECTACLE_SECTION_PLAN, exemplarPoles, exemplarWithLanes } from "./exemplar";

/**
 * THE SECTION PLAN PROMPT (design §3.4 S18, §5.7, §7.1): what each measured
 * section of the song is FOR in the film -- where it happens, how hard it
 * cuts, how many cuts it wants -- written against the song as the reader
 * measured it.
 *
 * CODE OWNS TIME. The brain never writes a hold: it names a slot count (and,
 * where the piece's pacing lets it choose, the bars of each cut), and code cuts
 * the section so every section ends on its measured boundary and every hold is
 * a take that can render (`partition-bars.ts`). The prompt says so, and says
 * the bounds, so an answer that asks for the impossible is rare rather than
 * silently repaired.
 *
 * EVERY SECTION GETS AN EVENT (the set-piece design, 2026-09-26): a SET PIECE,
 * headline at the peaks and small where the song is quiet, happening to a
 * thing in one of the section's places. Code reserves its two slots (the
 * bridge's 8 s and its landing); the other slots are cut from set-piece
 * material. The pitch's own set pieces are handed to the plan.
 *
 * A SECTION'S TREATMENT is a cut or slow motion (of the lanes THIS machine
 * offers). The section "bridge" is withdrawn: §8bw measured a bridge between
 * two separately drawn pictures as a cut or a dissolve; the set piece is the
 * bridge now, onto an edit of its own opening.
 *
 * THE PITCH'S OWN PLAN REACHES IT. The chosen pitch's idea, its key frames
 * and how its voice behaves are where it wrote its peak action and its
 * contrasts, and nothing downstream read them (the cyberpunk pitch,
 * 2026-09-25); they are handed to the plan with the logline and the law.
 */

export interface SectionPlanPromptMaterial {
  readonly song: PlanningSongDigest;
  readonly notes: SongNotesV1;
  readonly pitch: PitchV1;
  readonly style: DesignStyleV1;
  readonly presence: PresenceV1;
  readonly places: readonly PlaceV1[];
  /** The design's props: the story object is one of them, and its states are written per section. */
  readonly props: readonly PropV1[];
  /** The treatments a section may take on this machine (`directorLanesOffered`). */
  readonly lanesOffered: readonly DirectorOfferedLane[];
}

/**
 * What each treatment does to a section, in the plan's words. A section's
 * BRIDGE is withdrawn (§8bw: picture to picture it cut or dissolved); its
 * set piece is the bridge now, so the bridge is never offered here.
 */
const TREATMENT_WORDS: Readonly<Partial<Record<DirectorOfferedLane, string>>> = Object.freeze({
  i2v: "\"i2v\" (it cuts: each shot is its own take)",
  "slow-motion": "\"slow-motion\" (its hits are fast whole-body actions in slow motion)",
});

function laneLine(offered: readonly DirectorOfferedLane[]): string {
  const lanes = offered.filter((lane) => TREATMENT_WORDS[lane] !== undefined);
  if (!lanes.some((lane) => lane !== "i2v")) return "- lane: \"i2v\" for every section (it cuts; its set piece is its big motion).";
  return [
    `- lane: this section's TREATMENT: ${lanes.map((lane) => TREATMENT_WORDS[lane]).join(", or ")}. Its set piece is its big motion either way; slow motion is for a section whose hits are a person's fast whole-body action.`,
  ].join("\n");
}

/** The recipe's eight kinds of event, in the plan's words (each one ADDS; a removal is ignored). */
const SET_PIECE_KIND_WORDS = "\"gather\" (things stream together into a form), \"burst\" (it breaks outward), \"rise\" (something rises out of it or over it), \"ignite\" (light or fire kindles in it and spreads), \"transform\" (it becomes another form or material), \"leave\" (something lifts away from it), \"reframe\" (the world around it changes scale or shape), \"return\" (scattered pieces rush back together)";

const task = (offered: readonly DirectorOfferedLane[]) => [
  "=== YOUR TASK: THE SECTION PLAN ===",
  "Plan the film section by section, against the song as measured below. For EVERY section, in order, say:",
  "- sectionIndex: the section's number.",
  "- placeIds: one to three of THIS PIECE'S PLACES (their ids) where the section's shots are set. Spread the places across the film: no place in every section.",
  "- facetIds: facets of those places the section may use, as \"<placeId>.<facetId>\", or [].",
  `- energyRole: one of ${PACING_CLASSES.map((kind) => `"${kind}"`).join(", ")}, from what the section's layers and energy do.`,
  laneLine(offered),
  `- setPiece: the section's ONE EVENT, {name (a few words), kind (${SET_PIECE_KIND_WORDS}), placeId (one of THIS section's placeIds), facetId (a facet of that place, as its id, or null for its main view), scale ("headline" or "small"), idea (one sentence of what happens to what: read by the shot writer, never drawn)}. EVERY section gets an event: each section at the song's two highest energy ranks a HEADLINE set piece, the film's biggest; a quiet section a SMALL one, a precursor of what comes (a faint glow gathering inside a thing). An event happens TO a thing already in the place and ADDS something -- a light, a force, a form -- never darkens or removes. When the section changes the story object, its set piece IS that change. Vary the kind, the place and the scale from one set piece to the next. null only for a section too short to hold one.`,
  "  Code gives the set piece the section's first two cuts: its opening, whose take is a bridge of about 8 s onto its landing, and its landing, the opening's picture once the event has happened. Plan the section's other cuts from the set piece's material: the aftermath, held in the landing's state; faces and bodies reacting, never with their hands; a new place or scale that sets up the next opening.",
  "- slotCount: how many cuts the section wants, its set piece's two included.",
  "- slotBars: ONLY when the piece's pacing says the Director chooses within a section: the bars of each cut, adding up EXACTLY to the section's bars. Otherwise leave it out.",
  "- intent: one sentence, what this section is for in the film. It is read by the shot writer and never drawn.",
  "- propStates: what each prop that CHANGES looks like in this section, as [{\"propId\": \"...\", \"state\": \"...\"}]. A state is a short concrete noun phrase of what the eye sees NOW, naming its SHAPE (\"a squat centred cone of clay on the wheel\", \"a thick-walled cylinder half as tall as a hand\", \"a tall vase with a narrow pinched neck and a flared rim, drying on the shelf\"), never a relation or a feeling. Name the kind of thing it has become (vase, bowl, jar, cup, tower, knot); a generic word (vessel, piece, form, object, work) alone is drawn as anything that holds things, a steel tub included. The prop must be allowed in one of the section's places. [] when nothing changes here.",
  "Once, for the whole film:",
  "- storyObject: the id of the ONE prop whose form tells the story by changing across the film, or null only if nothing in this piece is made, grown, built or changed. It must have a state in most sections it appears in; each state must follow from the one before it; and the last state is the finished thing, never where it began.",
  "Code cuts the time: it takes your slotCount and slotBars when they fit, and otherwise cuts the section itself so it ends exactly on its measured boundary.",
].join("\n");

const SHAPE = "{\"storyObject\":\"...\",\"sections\":[{\"sectionIndex\":0,\"placeIds\":[\"...\"],\"facetIds\":[],\"energyRole\":\"sparse\",\"lane\":\"...\",\"setPiece\":{\"name\":\"...\",\"kind\":\"...\",\"placeId\":\"...\",\"facetId\":null,\"scale\":\"small\",\"idea\":\"...\"},\"slotCount\":3,\"intent\":\"...\",\"propStates\":[{\"propId\":\"...\",\"state\":\"...\"}]}]}";

function propsBlock(props: readonly PropV1[]): string {
  return [
    "=== THIS PIECE'S PROPS (by id) ===",
    ...(props.length
      ? props.map((prop) => `- ${prop.id}: ${prop.phrase.replace(/[.\s]+$/, "")} (${prop.kind}; in ${prop.allowedPlaceIds.join(", ") || "any place"})`)
      : ["None."]),
    "The phrase above is what the prop is when the film opens. A prop that is worked on, grown or built changes: write its state per section.",
  ].join("\n");
}

function placesBlock(places: readonly PlaceV1[]): string {
  return [
    "=== THIS PIECE'S PLACES (by id) ===",
    ...places.map((place) => [
      `- ${place.id} · ${place.name} · ${place.kind}, ${place.timeOfDay}`,
      place.facets.length ? `  facets: ${place.facets.map((facet) => `${place.id}.${facet.id} (${facet.subject})`).join("; ")}` : "",
    ].filter(Boolean).join("\n")),
  ].join("\n");
}

function pacingBlock(style: DesignStyleV1, barSeconds: number): string {
  const { minBars, maxBars } = slotBarBounds(barSeconds);
  const pacing = style.pacing;
  return [
    "=== THE PIECE'S PACING (the style lock's grammar) ===",
    ...(pacing
      ? [
        ...PACING_CLASSES.map((kind) => `- ${kind}: cuts of ${pacing.byClass[kind].barsPerCut.join(" or ")} bars (weights ${pacing.byClass[kind].weights.join(", ")})`),
        `- within a section: ${pacing.withinSection === "brain" ? "the Director chooses each cut's bars (write slotBars)" : `${pacing.withinSection} (code draws each cut; leave slotBars out)`}`,
      ]
      : ["No pacing grammar is set; code draws two- and four-bar cuts."]),
    `A cut lasts ${minBars} to ${maxBars} whole bars at this tempo; a section's odd fraction of a bar rides on one of its cuts.`,
  ].join("\n");
}

function moodsBlock(notes: SongNotesV1): string {
  return [
    "=== THE SONG NOTES: EACH SECTION'S MOOD ===",
    ...notes.sectionMoods.map((row) => `- section ${row.sectionIndex}: ${row.mood} (${row.evidence})`),
    ...(notes.pieceIsNot.length ? [`What this piece must never MEAN (meanings, never picture bans): ${notes.pieceIsNot.join("; ")}.`] : []),
  ].join("\n");
}

function pieceBlock(pitch: PitchV1, style: DesignStyleV1, presence: PresenceV1): string {
  const rules = style.pieceRules;
  return [
    "=== THE PIECE ===",
    `"${pitch.title}": ${pitch.logline}`,
    `The idea: ${pitch.idea}`,
    `Visual law: ${pitch.visualLaw}`,
    ...(pitch.voice ? [`The voice, ${pitch.voice.phrase}: ${pitch.voice.behaviour}`] : []),
    ...(pitch.keyFrames.length
      ? ["The key frames the pitch was chosen for:", ...pitch.keyFrames.map((frame) => `- ${frame.title} @ section ${frame.sectionIndex}: ${frame.words}`)]
      : []),
    ...(pitch.setPieces?.length
      ? [
        "The pitch's set pieces, its headline events (place them in these sections, in these places):",
        ...pitch.setPieces.map((piece) => `- section ${piece.sectionIndex}: "${piece.name}" (${piece.kind}) in ${pitch.places.find((place) => place.id === piece.placeId)?.name ?? piece.placeId} (${piece.placeId}), to ${piece.substrate}: ${piece.change}`),
      ]
      : []),
    `World: ${style.world}`,
    `Cast: ${presence.people.length ? presence.people.map((person) => `${person.form} (${person.pronoun})`).join("; ") : "nobody"}.`,
    ...(rules?.figurelessShare ? [`Between ${Math.round(rules.figurelessShare.min * 100)}% and ${Math.round(rules.figurelessShare.max * 100)}% of the panels have nobody in them.`] : []),
    `The palette leads by section: ${pitch.paletteArc.map((row) => `section ${row.sectionIndex} ${row.group}`).join(", ") || "not set"}.`,
  ].join("\n");
}

export function sectionPlanMessages(material: SectionPlanPromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const user = [
    task(material.lanesOffered),
    songMapBlock(material.song),
    moodsBlock(material.notes),
    pieceBlock(material.pitch, material.style, material.presence),
    placesBlock(material.places),
    propsBlock(material.props),
    pacingBlock(material.style, material.song.barSeconds),
    craftBlock(),
    exemplarPolesBlock("the section plan for each", ...exemplarPoles(exemplarWithLanes(EXEMPLAR_SECTION_PLAN, material.lanesOffered), exemplarWithLanes(SPECTACLE_SECTION_PLAN, material.lanesOffered))),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
