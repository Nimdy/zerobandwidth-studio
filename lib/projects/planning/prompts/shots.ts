import type { ChatMsg } from "@/lib/brain/client";
import type {
  DesignStyleV1,
  PlaceV1,
  PresenceV1,
  PropV1,
  SectionPlanSectionV1,
  SectionPlanV1,
  ShotSpecV1,
} from "../director-types";
import type { DirectorOfferedLane } from "../director-motion";
import { emittableWordings, type PhraseSlot } from "../phrase-bank";
import { DIRECTOR_MOTION_MOVES } from "../shots-types";
import type { SongNotesV1 } from "../song-notes-types";
import { SONG_LAYER_LABELS } from "@/lib/projects/song-reading";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock } from "./common";
import { EXEMPLAR_REVISION, EXEMPLAR_SHOTS, SPECTACLE_REVISION, SPECTACLE_SHOTS, exemplarPoles, exemplarWithLanes } from "./exemplar";

/**
 * THE SHOT WRITER'S PROMPT (design §3.4 S19, §7.2, §7.3) and the text
 * revision's (S21): one section's slots, each a Shot Spec.
 *
 * THE WRITER NEVER SEES A PLACE'S PARAGRAPH (Q16). It sees each place as its
 * id, name, kind, furniture, lights, time of day and palette colour names --
 * what a shot can be aimed at and what it must agree with -- and code composes
 * the paragraph in verbatim. A writer given the paragraph rewrites it into
 * every panel, and the board's one-point road drag was twelve panels of one
 * paragraph's axis.
 *
 * ONLY WHAT LANDS IS OFFERED. The frames, turns and placements listed are the
 * phrase bank's wordings that may be composed in Director mode (§7.3, P17);
 * the writer declares the intent and code writes the phrasing. A frame kind
 * with nothing that lands (the overhead, today) is not listed at all.
 *
 * A PARTIAL RETAKE names the slots to write again and nothing else: the kept
 * slots are merged in code, and a finding's retake never sends the answer
 * back; a schema refusal is repaired (stage-kit convention 8).
 *
 * ONLY THIS MACHINE'S LANES ARE OFFERED (`lanesOffered`, from
 * `directorLanesOffered`): a cut everywhere, a bridge and slow motion where
 * their graphs run. Each lane is described by what it needs of the slot and
 * the next one, and the check settles whatever the lane rule refuses back to
 * a cut (`settleLanes`), so every slot still writes a move and a destination.
 *
 * A SET PIECE IS AN OPENING AND AN EVENT (the set-piece design, 2026-09-26).
 * The section plan names the set piece and code gave it two slots: the writer
 * writes the OPENING (waist up or wider, the thing it happens to in the
 * picture, room for the event) with its `event`, and answers the LANDING with
 * a placeholder, `{"slot": N+1, "landingOf": N}`, because code writes it from
 * the event (`deriveLanding`). The event's words are held to the Worlds'
 * measured form: "<thing> is now <state>", every other thing kept, the
 * bridge's words in time order with no camera, speed or music word.
 *
 * THE ACTION IS THE WHOLE BODY. The writer was asked for "one action in a few
 * words", and Love Has a Shape's plan answered a lean 16 times in 27
 * (2026-09-25): nothing a clip or a slowed take can show. It is now
 * asked for one to three whole-body verbs with a beginning and an end inside
 * the hold, nothing touched (hands on things are refused by the craft rules).
 */

export interface ShotsPromptMaterial {
  readonly plan: SectionPlanV1;
  readonly section: SectionPlanSectionV1;
  readonly places: readonly PlaceV1[];
  readonly style: DesignStyleV1;
  readonly presence: PresenceV1;
  readonly props: readonly PropV1[];
  readonly notes: SongNotesV1;
  /** The lanes a planned shot may take on this machine (`directorLanesOffered`). */
  readonly lanesOffered: readonly DirectorOfferedLane[];
}

/*
 * The action, as the writer is asked for it in the spec's action and again in
 * the clip's subject line. NO COPYABLE NOUN PHRASE: it gave its target by
 * example once ("turns sharply toward a piece of the furniture, strides toward
 * one of the lights"), and an example copied verbatim binds a relation into
 * the clip, which the model satisfies by drawing something (§8bo). The target
 * is asked for as the place's own furniture or light, in a placeholder the
 * check refuses if it is copied (MOTION-PLACEHOLDER).
 */
const WHOLE_BODY_ACTION = "one to three whole-body verbs with a beginning and an end inside the hold, by pronoun, nothing touched; never a weight shift or a lean. An action aimed at something names it exactly as the place's FURNITURE or LIGHTS list it (\"turns sharply toward <that furniture or light, copied exactly>\"), never a class of thing; an action may also have no target at all";

const TASK = [
  "=== YOUR TASK: ONE SECTION'S SHOTS ===",
  "Write one shot for each slot of the section below, in slot order. Each shot is a Shot Spec: you declare what the picture is, and code composes its words, its framing phrases and its place's paragraph.",
  "- beat: a short caption for the panel (a few words).",
  "- placeId: one of the section's places; facetId: one of that place's facets, or null for the place's main view.",
  "- presence: {\"kind\":\"none\"} for nobody; {\"kind\":\"anonymous\",\"what\":\"a ...\"} for one unnamed person, named by the kind of person (\"a man in a dark coat\", \"a woman\"), never \"a figure\", which is drawn as a flat cut-out; {\"kind\":\"cast\",\"characterId\":\"...\",\"wardrobe\":\"upper\"|\"full\"|\"hand\"|\"back\"} for a cast member (\"back\" when seen from behind, \"full\" for a whole figure).",
  "- frame: one of the frames OFFERED below.",
  "- placement, head, gazeTarget: only with someone in shot (with nobody: \"unset\", null, null). gazeTarget is a piece of the place's FURNITURE or one of its LIGHTS, copied exactly, in the frame.",
  `- action: what the person does in the take: ${WHOLE_BODY_ACTION}. null with nobody in shot.`,
  "- props: ids of props allowed in the place, usually [].",
  "- words: 20-60 words of what the picture shows, written as the picture: the form and pronoun for a person (\"he\", \"the small being of light\"), never a name, never clothes. For an OPEN frame begin with what is seen (\"the ...\"), because the words follow \"A wide shot of\".",
  `- motion: {subject (the person's action as the clip plays it: ${WHOLE_BODY_ACTION}; null with nobody in shot), envStems (what the world VISIBLY does as each layer plays: light, dust, a surface or a hanging thing answering it. One short line for each layer playing in the section, or []. The picture has no sound, so never the music itself and never a layer's name), move (${DIRECTOR_MOTION_MOVES.map((move) => `"${move}"`).join(" or ")}), destination (a piece of the place's FURNITURE or one of its LIGHTS, copied exactly, that the view travels toward or away from)}.`,
  "- lane: one of the LANES OFFERED below.",
  "- event: ONLY on the set piece's OPENING slot (the section below names it), and null or absent on every other: {change, keeps, motion, after}.",
  "  change: ONE sentence of what the picture shows once the event has happened: \"<the thing> is now <its new state>\" or \"<a thing> now bursts out of <the thing>\". Size it against a thing named in the picture (\"as tall as the pillars\"), put its light INSIDE it (burning inside, shining out through its surface), and say what that light falls on. The event ADDS; never darken or remove.",
  "  keeps: every OTHER thing of the opening's picture, each a short noun phrase from the place's FURNITURE, its LIGHTS or your words (\"the brick pillars\"). Name nothing the picture does not show: a thing kept that is not there is added.",
  "  motion: 50-75 words in time order: the first sign, the build, the effect reaching the ground, a person moving only in their clothes or hair; ending on the changed picture. No camera, no view, no speed and no music word.",
  "  after: one line of what keeps moving once it has happened, or null.",
  "Vary the frames, the places, the turns and the placements across the section, as the piece's law asks. Keep every slot's words its own.",
].join("\n");

const SHAPE = "{\"shots\":[{\"sectionIndex\":0,\"slot\":0,\"beat\":\"...\",\"placeId\":\"...\",\"facetId\":null,\"presence\":{\"kind\":\"none\"},\"frame\":{\"kind\":\"open\",\"distance\":\"wide\"},\"placement\":\"unset\",\"head\":null,\"gazeTarget\":null,\"action\":null,\"props\":[],\"words\":\"...\",\"motion\":{\"subject\":null,\"envStems\":[],\"move\":\"push-in\",\"destination\":\"...\"},\"lane\":\"...\",\"event\":{\"change\":\"...\",\"keeps\":[\"...\"],\"motion\":\"...\",\"after\":\"...\"}},{\"slot\":1,\"landingOf\":0}]}\nThe event is written on the set piece's opening only; its landing is the placeholder, and every other slot is a whole Shot Spec with no event.";

/**
 * WHAT EACH LANE NEEDS, in the writer's words. The bridge's landing is the
 * one case measured to land (§8bq, §8at; the Spark, 2026-09-25): the same
 * place and facet from the same side, only nearer or farther, the same cast
 * member or nobody. Slow motion slows the action it is given (§8bk), so it
 * asks for a fast one, written at full speed. Clothes and hair are the
 * reference's (a craft rule), so the action is the body's.
 */
const LANE_WORDS: Readonly<Record<DirectorOfferedLane, string>> = Object.freeze({
  i2v: "a hard cut: the take is its own shot, with its own move toward or away from its destination.",
  bridge: "this take ENDS EXACTLY on the NEXT slot's picture. The set piece's opening is a bridge by itself (code sets it onto its landing). Anywhere else a bridge needs the next slot to be the same place and the same facet, seen from the same side, only nearer or farther, with the same cast member in both or nobody in either; never the section's last slot. Write what moves (the person's action, the world), never the view.",
  "slow-motion": "high-speed slow motion of a FAST whole-body action by someone in shot (a whirl on the spot, breaking into a run, a jump), where the movement carries through the whole body. Write the action at full speed: never a speed word (slow, slowly, slow motion), never a weight shift, a lean or a breath.",
});

export function lanesBlock(offered: readonly DirectorOfferedLane[]): string {
  const lanes = offered.length > 0 ? offered : (["i2v"] as const);
  return [
    "=== THE LANES OFFERED (each slot's \"lane\"; nothing else renders on this machine) ===",
    ...lanes.map((lane) => `- "${lane}": ${LANE_WORDS[lane]}`),
    lanes.length === 1
      ? "It is the only lane here: write \"i2v\" for every slot."
      : "Every slot still writes its move and destination: a lane that cannot be kept (a bridge with no landing after it) renders as a cut with that move.",
  ].join("\n");
}

/*
 * The section plan's treatment, as the writer must honour it; a treatment this
 * machine does not offer reads as cuts, and so does a section's bridge, which
 * is withdrawn (§8bw): its set piece is its bridge now.
 */
function treatmentLine(section: SectionPlanSectionV1, offered: readonly DirectorOfferedLane[]): string {
  const lane = section.lane && (offered as readonly string[]).includes(section.lane) ? section.lane : "i2v";
  if (lane === "slow-motion") return "Its treatment: slow motion. Its hits are fast whole-body actions slowed down: put at least one slot with someone in shot on \"slow-motion\".";
  return "Its treatment: cuts. Each slot is its own take.";
}

/*
 * THE SET PIECE'S TWO SLOTS, named for the writer: the opening it writes with
 * its event, and the landing it answers with a placeholder. The idea is the
 * plan's words, read and never drawn.
 */
export function setPieceLines(section: SectionPlanSectionV1, places: readonly PlaceV1[]): string[] {
  const piece = section.setPiece;
  if (!piece) return ["This section has no set piece: write no event."];
  const place = places.find((candidate) => candidate.id === piece.placeId);
  const facet = piece.facetId ? place?.facets.find((candidate) => candidate.id === piece.facetId) : null;
  const where = `${place?.name ?? piece.placeId} (placeId "${piece.placeId}"${piece.facetId ? `, facetId "${piece.facetId}"${facet ? `: ${facet.subject}` : ""}` : ", its main view"})`;
  return [
    `THE SET PIECE: "${piece.name}", a ${piece.scale} ${piece.kind}: ${piece.idea}`,
    `Slot ${piece.slot} is the set piece's OPENING, in ${where}. Frame it waist up or wider, with the thing the event happens to in the picture and room around it for the event; write its "event". Its take is a bridge of about 8 s onto its landing.`,
    `Slot ${piece.slot + 1} is its LANDING: answer {"slot": ${piece.slot + 1}, "landingOf": ${piece.slot}} and nothing else. Code writes it from the opening and its event: the same picture, once the event has happened.`,
    "Write the section's other slots from the set piece's material: the aftermath held in the landing's state, faces and bodies reacting (never their hands), a new place or scale that sets up what comes next.",
  ];
}

const seconds = (value: number) => `${value.toFixed(2)} s`;

export function slotsLine(section: SectionPlanSectionV1): string {
  return `THE SLOTS (one shot each, in this order): ${section.slots.map((slot, index) => `${index} (${Number(slot.bars.toFixed(3))} bars, ${seconds(slot.bars * section.barSeconds)})`).join(", ")}.`;
}

function sectionBlock(material: ShotsPromptMaterial): string {
  const { section, plan } = material;
  const mood = material.notes.sectionMoods.find((row) => row.sectionIndex === section.sectionIndex);
  const neighbour = (index: number) => plan.sections[index];
  const before = neighbour(section.sectionIndex - 1);
  const after = neighbour(section.sectionIndex + 1);
  return [
    `=== THE SECTION: ${section.sectionIndex} ("${section.name}") ===`,
    `SECTION INDEX: ${section.sectionIndex}`,
    `Starts at ${seconds(section.startSeconds)}, ${Number(section.bars.toFixed(3))} bars of ${section.barSeconds.toFixed(3)} s. Energy role: ${section.energyRole ?? "not set"}.`,
    `Playing: ${section.layers?.length ? section.layers.map((layer) => (SONG_LAYER_LABELS as Readonly<Record<string, string>>)[layer] ?? layer).join(", ") : "none of the measured layers (the world stays quiet)"}.`,
    ...(section.intent ? [`What it is for: ${section.intent}`] : []),
    treatmentLine(section, material.lanesOffered),
    ...setPieceLines(section, material.places),
    ...(mood ? [`Its mood: ${mood.mood}`] : []),
    ...(before?.intent ? [`The section before: ${before.intent}`] : []),
    ...(after?.intent ? [`The section after: ${after.intent}`] : []),
    slotsLine(section),
  ].join("\n");
}

/** The story object's state as each section leaves it: the nearest section at or before `index` that writes one. */
function storyStateAt(plan: SectionPlanV1, objectId: string, index: number): string | null {
  for (let at = index; at >= 0; at -= 1) {
    const row = plan.sections[at]?.propStates?.find((entry) => entry.propId === objectId);
    if (row) return row.state;
  }
  return null;
}

/*
 * THE STORY OBJECT, HANDED FROM SECTION TO SECTION (2026-09-25). Each section
 * was written alone, from its own intent, and the clay of Love Has a Shape
 * stayed a lump for the whole film. The writer now sees what the object looked
 * like when this section began, what it becomes here, and what it becomes next.
 */
export function storyBlock(material: ShotsPromptMaterial): string {
  const { plan, section, props } = material;
  const objectId = plan.storyObject ?? null;
  if (!objectId) return "";
  const prop = props.find((candidate) => candidate.id === objectId);
  const opening = prop ? prop.phrase.replace(/[.\s]+$/, "") : objectId;
  const before = section.sectionIndex > 0 ? storyStateAt(plan, objectId, section.sectionIndex - 1) : null;
  const now = section.propStates?.find((entry) => entry.propId === objectId)?.state ?? null;
  const next = plan.sections.slice(section.sectionIndex + 1).map((later) => later.propStates?.find((entry) => entry.propId === objectId)?.state).find(Boolean) ?? null;
  return [
    "=== THE STORY OBJECT (the film is its change) ===",
    `STORY OBJECT: ${objectId}`,
    `The film follows ${objectId}, which opens as: ${opening}.`,
    before ? `When this section begins it looks like: ${before}.` : "This section is where the film begins with it.",
    now
      ? section.setPiece
        ? `In THIS section its set piece makes it: ${now}. Up to and including the set piece's opening (slot ${section.setPiece.slot}) it is still ${before ?? opening}, so write it that way there; the landing and every slot after show it as ${now}. Declare "${objectId}" in the props of at least one shot, and give it one shot of its own, close enough to see its form.`
        : `In THIS section it becomes: ${now}. Write it this way (never as it was before), declare "${objectId}" in the props of at least one shot, and give it one shot of its own, close enough to see its form.`
      : `This section does not change it; where it is seen, it looks like: ${before ?? opening}.`,
    ...(next ? [`After this section it becomes: ${next}.`] : ["This is its last state in the film."]),
    "The set piece is the change happening: when this section changes the story object, its set piece's event IS that change, happening to it. Hands on things are refused by the house rules, so show the work in the object and the world, never in the hands.",
  ].join("\n");
}

function placesBlock(material: ShotsPromptMaterial): string {
  const groups = new Map(material.style.paletteGroups.map((group) => [group.id, group.names]));
  return [
    "=== THE SECTION'S PLACES (each place's own paragraph is composed in by code) ===",
    ...material.places.map((place) => [
      `- PLACE ${place.id} | ${place.name} | ${place.kind}, ${place.timeOfDay} | furniture: ${place.furniture.join("; ") || "none"} | lights: ${place.practicalLights.join("; ") || "none"} | colours: ${(place.paletteGroupId ? groups.get(place.paletteGroupId) : null)?.join(", ") ?? "the piece's"}`,
      ...place.facets.map((facet) => `  facet ${facet.id}: ${facet.subject}`),
    ].join("\n")),
    "Name a colour only from a place's own colours, and a time only its own.",
  ].join("\n");
}

function whoBlock(material: ShotsPromptMaterial): string {
  const { presence, props, places } = material;
  const allowed = props.filter((prop) => prop.allowedPlaceIds.some((id) => places.some((place) => place.id === id)));
  return [
    "=== WHO AND WHAT CAN BE IN SHOT ===",
    ...(presence.people.length
      ? presence.people.map((person) => `- CAST ${person.characterId}: ${person.form} (${person.pronoun})${person.relativeScale ? `, ${person.relativeScale}` : ""}`)
      : ["- Nobody is cast in this piece: presence is \"none\" or \"anonymous\"."]),
    ...presence.nonPerson.map((being) => `- The voice is drawn as ${being.renderedAs}; it is not a person.`),
    ...(allowed.length ? ["Props:", ...allowed.map((prop) => `- ${prop.id}: ${prop.phrase} (in ${prop.allowedPlaceIds.join(", ")})`)] : []),
  ].join("\n");
}

function lawBlock(style: DesignStyleV1): string {
  const rules = style.pieceRules;
  if (!rules) return "=== THE PIECE'S LAW ===\nNot set.";
  return [
    "=== THE PIECE'S LAW (the artist's, and the piece's own) ===",
    ...(rules.figurelessShare ? [`Nobody in ${Math.round(rules.figurelessShare.min * 100)}-${Math.round(rules.figurelessShare.max * 100)}% of panels.`] : []),
    `At most ${rules.maxPeoplePerShot} ${rules.maxPeoplePerShot === 1 ? "person" : "people"} in a shot; a cast figure is framed ${rules.castSizeFloor === "any" ? "at any size" : `${rules.castSizeFloor} or wider`}.`,
    `Heads: ${rules.headAngles.map((angle) => `${angle.turn} ${angle.weight}`).join(", ") || "not set"}; facing the lens in ${Math.round(rules.toCameraShare * 100)}%.`,
    `Placement: left ${rules.placementMix.left}, right ${rules.placementMix.right}, centre ${rules.placementMix.centre}. A gaze at something in the frame in ${Math.round(rules.inFrameGazeShare * 100)}%.`,
    ...(rules.sizeMix ? [`Sizes: ${Object.entries(rules.sizeMix).map(([size, weight]) => `${size} ${weight}`).join(", ")}.`] : []),
    ...(rules.actionsAllowed.length ? [`Actions allowed: ${rules.actionsAllowed.join("; ")}.`] : []),
    ...(rules.actionsForbidden.length ? [`Never: ${rules.actionsForbidden.join("; ")}.`] : []),
    ...(rules.imageryForbidden.length ? [`Never in the picture: ${rules.imageryForbidden.join("; ")}.`] : []),
  ].join("\n");
}

/** What the phrase bank lets a Director shot declare, today: a frame kind with nothing that lands is not offered. */
export function offeredBlock(): string {
  const offered = (slot: PhraseSlot, variants: readonly string[]) =>
    variants.filter((variant) => emittableWordings(slot, variant, "director").length > 0);
  const sizes = offered("size", ["wide", "medium", "close", "detail"]);
  const opens = offered("size", ["open:extreme-wide", "open:wide", "open:medium"]).map((variant) => variant.slice("open:".length));
  const fills = offered("fill", ["above", "below", "level", "side"]);
  const heads = [
    ...offered("profile", ["left", "right"]).map((side) => `profile-${side}`),
    ...offered("three-quarter", ["left", "right"]).map((side) => `three-quarter-${side}`),
    ...(offered("from-behind", ["*"]).length ? ["from-behind"] : []),
  ];
  const placements = offered("placement", ["left", "right", "centre"]);
  return [
    "=== FRAMES AND TURNS OFFERED (what lands on this engine) ===",
    ...(sizes.length ? [`- {"kind":"size","size":${sizes.map((size) => `"${size}"`).join("|")}} (for someone in shot; with nobody in it, the words carry the view)`] : []),
    ...(opens.length ? [`- {"kind":"open","distance":${opens.map((distance) => `"${distance}"`).join("|")}}`] : []),
    ...(fills.length ? [`- {"kind":"fill","subject":"a ...","viewpoint":${fills.map((viewpoint) => `"${viewpoint}"`).join("|")}} (one thing fills the frame)`] : []),
    `- head: ${[...heads, "to-camera", "null"].join(", ")}`,
    `- placement: ${[...placements, "unset"].join(", ")}`,
  ].join("\n");
}

export function shotsMessages(
  material: ShotsPromptMaterial,
  retake: readonly string[] | null,
  retakeSlots: readonly number[] | null,
): ChatMsg[] {
  const partial = retakeSlots && retakeSlots.length > 0
    ? [
      "=== WRITE ONLY THESE SLOTS AGAIN ===",
      `The other slots of this section are kept. Answer with {"shots": [...]} holding ONLY slots ${retakeSlots.join(", ")}, each with its slot number.`,
      ...(material.section.setPiece && retakeSlots.includes(material.section.setPiece.slot)
        ? [`Slot ${material.section.setPiece.slot} is the set piece's opening: write it with its event. Its landing is written by code from it; do not write it.`]
        : []),
    ].join("\n")
    : "";
  const user = [
    TASK,
    sectionBlock(material),
    storyBlock(material),
    placesBlock(material),
    whoBlock(material),
    lawBlock(material.style),
    offeredBlock(),
    lanesBlock(material.lanesOffered),
    craftBlock(),
    exemplarPolesBlock("one section's shots for each", ...exemplarPoles(exemplarWithLanes(EXEMPLAR_SHOTS, material.lanesOffered), exemplarWithLanes(SPECTACLE_SHOTS, material.lanesOffered))),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
    partial,
  ].filter(Boolean).join("\n\n");
  return messages(user);
}

/*
 * S21, THE TEXT REVISION: one spec, the one finding, the place's furniture and
 * lights -- never its paragraph, and never the composed words, which carry it
 * (Q16) -- and a new version of that one spec.
 */

export interface RevisePromptMaterial extends ShotsPromptMaterial {
  readonly spec: ShotSpecV1;
  readonly finding: { readonly code: string; readonly message: string; readonly match?: string };
}

const REVISE_TASK = [
  "=== YOUR TASK: REVISE ONE SHOT ===",
  "One shot of this section was refused by a check. Rewrite THIS ONE Shot Spec so the finding below no longer applies, changing as little as you can and keeping its slot, place and intent.",
  "Keep everything the rest of this prompt asks of a shot. Answer with {\"shot\": {...}}: the whole Shot Spec, rewritten.",
].join("\n");

export function reviseMessages(material: RevisePromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const place = material.places.find((candidate) => candidate.id === material.spec.placeId);
  const user = [
    REVISE_TASK,
    `=== THE FINDING (${material.finding.code}) ===\n${material.finding.message}${material.finding.match ? `\nMatched: "${material.finding.match}"` : ""}`,
    `=== THE SHOT AS PLANNED ===\n${JSON.stringify(material.spec, null, 2)}`,
    ...(place
      ? [`=== ITS PLACE ===\n${place.id} | ${place.name} | furniture: ${place.furniture.join("; ") || "none"} | lights: ${place.practicalLights.join("; ") || "none"}${place.facets.length ? ` | facets: ${place.facets.map((facet) => `${facet.id} (${facet.subject})`).join("; ")}` : ""}`]
      : []),
    whoBlock(material),
    offeredBlock(),
    lanesBlock(material.lanesOffered),
    craftBlock(),
    exemplarPolesBlock("a revised shot for each", ...exemplarPoles(exemplarWithLanes(EXEMPLAR_REVISION, material.lanesOffered), exemplarWithLanes(SPECTACLE_REVISION, material.lanesOffered))),
    answerBlock("{\"shot\":{ ...one Shot Spec, every field... }}"),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
