import type { ChatMsg } from "@/lib/brain/client";
import type {
  StoryboardSketchEngine,
  StoryboardSketchFidelity,
  StoryboardSketchFigures,
  StoryboardSketchMedium,
} from "@/lib/projects/storyboard-board-types";
import type { PitchV1 } from "../look-types";
import type { SongNotesV1 } from "../song-notes-types";
import type { PlanningWordsDigest } from "../sources";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock } from "./common";
import { EXEMPLAR_STYLE, SPECTACLE_STYLE, exemplarPoles } from "./exemplar";
import { LOOK_WORDS_MAX_CHARS } from "./look";

/**
 * THE STYLE PROMPT (design §3.4 S9, §4.2, §6.4): the chosen pitch becomes the
 * piece's style lock -- its world sentence, its tonal light law, its palette
 * groups, the sketch idiom mapped onto the sketch settings that exist, and
 * the Piece Law values (how often a panel is empty, how heads turn, where
 * people stand, how big, how fast the cuts come).
 *
 * THE FINISH IS NOT ASKED FOR (design-style@2, 2026-09-26). Code composes each
 * group's finish and the format words from the chosen pitch's medium and
 * surface line (`pitchFinishSentence`); every finish the brain wrote for a
 * photograph carried grain, so neither the task nor the examples show one.
 *
 * THE LIGHT LAW IS THE TONAL RANGE ONLY (2026-09-25). It becomes the board
 * contract's light, composed into EVERY panel; asked for "the tonal law of
 * light" the brain wrote "a single dominant tube source in every frame", and
 * the sketches drew that tube into panels whose place has none. Where the
 * light comes from is each place's own lights.
 *
 * THE LIGHT ARC IS ITS OWN FIELD (the wow lab, 2026-09-25). One light for
 * the whole film held Love Has a Shape to one magenta tube in every frame;
 * the arc says the light the film starts with, what each set piece adds and
 * the light at the harmonic turn, and the passes that plan sections and shots
 * read it. It is NOT the light law: the law is composed into every panel, and
 * an arc composed there would draw the key change's gold into the intro.
 *
 * WHAT IS FORBIDDEN IS A RENDER HAZARD OR THE ARTIST'S BAN (the wow lab).
 * imageryForbidden turned the song notes' meanings ("not a cage", "a storm")
 * into picture bans, and actionsAllowed offered only hands on the work; both
 * are said here and checked in code (`styleSpectacleFindings`).
 *
 * THE PIECE LAW IS PROPOSED, NEVER DEFAULTED (D7). The approved board's recipe
 * is Piece Law for ONE song; nothing here offers it. The brain proposes
 * values for THIS piece, code records them as the brain's, and the artist
 * sees and edits them on the card before anything reads them.
 */

export interface DesignStylePromptMaterial {
  readonly pitch: PitchV1;
  readonly notes: SongNotesV1;
  readonly words: PlanningWordsDigest;
  /** The engines THIS machine draws with, of the Director's menu (`directorSketchEnginesOn`). */
  readonly sketchEngines: readonly StoryboardSketchEngine[];
}

/*
 * THE DIRECTOR'S SKETCH MENU, IN ITS OWN WORDS (NO BLEED 1, review
 * 2026-09-24). The board's pickers describe each setting in the house's words
 * -- one medium is the house brand's flagship "read off" another piece's
 * sheets, one figure style is "like" the library's own characters, one engine
 * names the official character as its second image -- and pasting those hints
 * put another piece's name, the brand and two library names into every style
 * prompt. So the planner is offered its own descriptions, by TECHNIQUE only,
 * and only the settings whose clause is technique too: the two media whose
 * composed clause carries the house palette and grammar ("zb-filament",
 * "storyboard-pencil") are the artist's to choose on the board, never the
 * Director's, and so is the reference engine, which draws from a sheet the
 * Director never makes. `parseStyleAnswer` refuses anything else, as a retake.
 */
import { DIRECTOR_SKETCH_MEDIA, DIRECTOR_SKETCH_ENGINES, DIRECTOR_SKETCH_FIDELITIES, DIRECTOR_SKETCH_FIGURES } from "../design-sketch-settings";
export { DIRECTOR_SKETCH_MEDIA, DIRECTOR_SKETCH_ENGINES, DIRECTOR_SKETCH_FIDELITIES, DIRECTOR_SKETCH_FIGURES } from "../design-sketch-settings";

const TASK = [
  "=== YOUR TASK: THE STYLE LOCK ===",
  "The artist chose the pitch below. Turn it into the style every panel of this piece is drawn and finished in.",
  "- styleName: the look's name in a few words.",
  "- world: the piece's world in at most 25 words, what it is made of. No time of day, no colour, no person, no framing: it is composed into every panel, including the empty ones.",
  "- lightLaw: the piece's TONAL RANGE in one sentence: how deep the dark goes and how hard the light falls where it lands. Never a count of light sources, never \"every frame\", no subject, no depth of field, no rim light, no colour, no crew word. It is composed into every panel, so where the light comes from belongs to each place's own lights, designed later.",
  "- lightArc: the light ARC across the film, as {start (the light the film starts with, in picture words), setPieces ([{name (each of the chosen pitch's set pieces, named exactly as the pitch names it), adds (what that set piece adds to the world's light)}]), turn (the light that arrives at the harmonic turn, a visible change of light; \"\" only when the song does not turn)}. It is read by the passes that plan the sections and shots, never composed into every panel. Never a count (\"one source in every frame\"): the light grows with the music.",
  "- grade: piece-wide grade words only (contrast, saturation, softness). A colour here must belong to EVERY palette group, so usually name none.",
  "- treatment: \"\" (the sketch idiom carries the drawing's treatment).",
  "- paletteGroups: one per group of the chosen pitch's palette, each {id (the pitch's group id), names (its colours, exactly as named), groupPhrase (the group's colours as one phrase)}. The finish every still carries is composed by code from the pitch's medium and surface line; write no finish and no format words.",
  "- sketch: how the storyboard is DRAWN, from the settings below: {medium, engine, fidelity, figures}. Choose the drawing idiom that previews this look best. It draws the storyboard only; the stills are finished in the pitch's medium.",
  "- pieceRules: the Piece Law for THIS piece (fields as in the example): maxPeoplePerShot, figurelessShare {min, max} (the share of panels with nobody in them), castSizeFloor, headAngles (weights), toCameraShare, placementMix, inFrameGazeShare, actionsAllowed (WHOLE-BODY actions done without the hands, that a take can show from start to end, such as a turn on the spot, a run or a crouch, lifting the face into a band of light, standing and stepping back, opening the eyes; never a weight shift, a lean, holding something or working on something with the hands), actionsForbidden, moodsForbidden, imageryForbidden (ONLY render hazards, things this model draws wrong such as a reflection of a person, and pictures the artist's own words explicitly ban; never a meaning from what the piece must never MEAN, and never the example's: force, fire, breaking and storms of matter stay available), allowLettering, sizeMix, hard ([]), source (write \"brain\" for every key you set).",
  "- pacing: bars per cut for each class of section (sparse, build, full, stop) with weights, withinSection (\"uniform\", \"alternate\" or \"brain\"), crossBoundary.",
  "Every value is YOUR proposal for this piece and this song, which the artist will read and change; nothing is a default.",
].join("\n");

function settingsBlock(engines: readonly StoryboardSketchEngine[]): string {
  const rows = (table: Readonly<Record<string, string | undefined>>, ids: readonly string[]) =>
    ids.flatMap((id) => (table[id] ? [`- ${id}: ${table[id]}`] : []));
  return [
    "=== THE SKETCH SETTINGS YOU MAY CHOOSE (by id; nothing else is accepted) ===",
    "medium:",
    ...rows(DIRECTOR_SKETCH_MEDIA, Object.keys(DIRECTOR_SKETCH_MEDIA)),
    "engine:",
    ...rows(DIRECTOR_SKETCH_ENGINES, engines),
    "fidelity:",
    ...rows(DIRECTOR_SKETCH_FIDELITIES, Object.keys(DIRECTOR_SKETCH_FIDELITIES)),
    "figures:",
    ...rows(DIRECTOR_SKETCH_FIGURES, Object.keys(DIRECTOR_SKETCH_FIGURES)),
  ].join("\n");
}

export function pitchBlock(pitch: PitchV1, heading = "THE CHOSEN PITCH (the artist's choice)"): string {
  return `=== ${heading} ===\n${JSON.stringify({
    title: pitch.title,
    logline: pitch.logline,
    idea: pitch.idea,
    visualLaw: pitch.visualLaw,
    worldSentence: pitch.worldSentence,
    anchors: pitch.anchors,
    places: pitch.places.map((place) => ({ id: place.id, name: place.name, oneLine: place.oneLine, kind: place.kind, timeOfDay: place.timeOfDay, paletteGroup: place.paletteGroup })),
    palette: pitch.palette.map((entry) => ({ name: entry.name, role: entry.role, group: entry.group })),
    paletteArc: pitch.paletteArc,
    medium: pitch.medium,
    capture: pitch.capture,
    castForm: pitch.castForm,
    voice: pitch.voice,
    /* What the music does to the picture: the light arc answers each set piece and the escalation's colour. */
    ...(pitch.setPieces ? { setPieces: pitch.setPieces } : {}),
    ...(pitch.layersVisible ? { layersVisible: pitch.layersVisible } : {}),
    ...(pitch.escalation ? { escalation: pitch.escalation } : {}),
  }, null, 2)}`;
}

function briefNotes(notes: SongNotesV1, words: PlanningWordsDigest): string {
  const quotes = notes.imageryQuotes.map((row) => `- "${row.quote}"`);
  const brief = words.brief && words.brief.length <= LOOK_WORDS_MAX_CHARS ? [`The artist's brief: ${words.brief}`] : [];
  return [
    "=== FROM THE SONG NOTES ===",
    ...(notes.pieceIsNot.length ? [`What this piece must never MEAN (meanings, never picture bans): ${notes.pieceIsNot.join("; ")}.`] : []),
    ...(quotes.length ? ["The artist's and the song's own images:", ...quotes] : []),
    ...brief,
  ].join("\n");
}

const SHAPE = "The same fields as the example, for THIS piece.";

/** An example style as the brain answers it: the finish and the format words are code's, so it shows neither. */
export function styleAsAnswered(style: typeof EXEMPLAR_STYLE | typeof SPECTACLE_STYLE) {
  const { formatTags: _formatTags, ...rest } = style;
  return { ...rest, paletteGroups: style.paletteGroups.map(({ finishSentence: _finish, ...group }) => group) };
}

export function designStyleMessages(material: DesignStylePromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const user = [
    TASK,
    pitchBlock(material.pitch),
    briefNotes(material.notes, material.words),
    settingsBlock(material.sketchEngines),
    craftBlock(),
    exemplarPolesBlock("the style lock for each", ...exemplarPoles(styleAsAnswered(EXEMPLAR_STYLE), styleAsAnswered(SPECTACLE_STYLE))),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
