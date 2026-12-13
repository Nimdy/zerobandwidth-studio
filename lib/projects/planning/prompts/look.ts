import type { ChatMsg } from "@/lib/brain/client";
import type { SongNotesV1 } from "../song-notes-types";
import type { PlanningCastDigest, PlanningSongDigest, PlanningStylesDigest, PlanningWordsDigest } from "../sources";
import { PITCH_SET_PIECE_KINDS, type PitchSetPieceKind } from "../look-types";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock, songMapBlock, spectacleBlock, wordsBlock } from "./common";
import { EXEMPLAR_PITCH, SPECTACLE_PITCH, exemplarPoles } from "./exemplar";

/**
 * THE LOOK PROMPT: THREE PITCHES IN ONE CALL (design §4.6; the parent's
 * measured deviation, the design review's probe `vb_pitch.json` -> `vb_pitch.md`, 589 s on
 * the 35B, three genuinely different worlds where one call for one world wrote
 * a safe corporate one).
 *
 * The wording that worked is kept: "a visionary artist with a signature",
 * "radically different", "differ in everything", "at least one must be
 * something no one would expect", "none may be tasteful-corporate, none a
 * minimal architectural space". What the measured answer got wrong is now
 * said up front -- wardrobe written by the brain, water droplets on dry
 * places, a hand on a valve, one material ("liquid") in all three -- and each
 * is also caught by code if it is written anyway.
 *
 * WHAT THE MUSIC DOES TO THE PICTURE (the wow lab, 2026-09-25). "Videos people
 * pause to screenshot" rewarded a still frame, not an event, and nothing asked
 * where the peaks are: the cut the owner called "lack luster" came from pitches
 * whose chorus peak was "she centres the clay". Every pitch now carries set
 * pieces (an opening and ONE change, one at each of the two highest energy
 * ranks), each layer and voice as a visible thing, and an escalation, and the
 * prompt carries the spectacle vocabulary and two opposite example poles.
 *
 * CAST FOLLOWS THE LOOK (owner, 2026-09-24). The library is listed with each
 * character's recorded form. A pitch casts only characters whose form matches
 * its own, and says what it NEEDS where the library has none.
 *
 * A COMMITTED LOOK (2026-09-26). The Style Playground's renders look amazing
 * because they name a medium and a material [Style] line; projects said
 * "cinematic photograph" and put grain in every still (style-vs-projects
 * REPORT, causes 2 and 4). So the capture is now the SURFACE LINE -- three to
 * five material properties of a made medium, null for a photograph -- and the
 * artist's own styles are listed: a pitch may commit to one by id, and code
 * then carries that entry's words byte for byte (`applyPitchStyles`).
 */

export interface LookPromptMaterial {
  readonly song: PlanningSongDigest;
  readonly notes: SongNotesV1;
  readonly words: PlanningWordsDigest;
  readonly cast: PlanningCastDigest;
  /** The artist's Style Playground styles (`source.styles`); a pitch may commit to one. */
  readonly styles: PlanningStylesDigest;
  readonly colourNames: readonly string[];
}

/** The artist's words reach the pitch whole up to this length; beyond it the notes' verbatim quotes stand for them, and the prompt says so. */
export const LOOK_WORDS_MAX_CHARS = 24_000;

/** Each of the recipe's eight kinds of event, as the writer is asked for it. */
const SET_PIECE_KINDS: Readonly<Record<PitchSetPieceKind, string>> = Object.freeze({
  gather: "things stream together into a form",
  burst: "the thing breaks outward",
  rise: "something rises out of it or over it",
  ignite: "light or fire kindles in it and spreads",
  transform: "the thing becomes another form or material",
  leave: "something lifts away from it, leaving it changed",
  reframe: "the world around it changes scale or shape",
  return: "scattered pieces rush back and lock together",
});

const SET_PIECE_KIND_WORDS = PITCH_SET_PIECE_KINDS.map((kind) => `"${kind}" (${SET_PIECE_KINDS[kind]})`).join(", ");

const TASK = [
  "=== YOUR TASK: THREE PITCHES ===",
  "You are a visionary artist with a signature, the kind whose videos people watch twice because something happens in every section. Before anything is designed, pitch THREE radically different visual worlds for this song.",
  "They must differ in everything: medium and finish, scale, palette, the kind of place, what the voices become on screen, and who (if anyone) is cast. At least one must be something no one would expect for this song. None may be tasteful-corporate, none may be a minimal architectural space, and none may reuse either example's world.",
  "Each world must still obey the song: its measured sections, its energy, its turns, its words. Build each world from its own concrete materials: no material, substance or motif may appear in all three.",
  "The picture must be as eventful as the music. At each drop something physically impossible happens to the world's material. Show the music as force on matter (light, dust, water, shards, fire), never as a graphic, a screen or a word. The quieter the song, the smaller its events, but every peak has one.",
  "Each pitch also chooses its cast WITH its medium. Cast follows the look: a photographic or cinema look casts human characters, a drawn, painted or animated look casts drawn characters, a light-being look casts light beings, and a look may cast nobody.",
].join("\n");

const FIELDS = [
  "=== EACH PITCH HAS THESE FIELDS ===",
  "- letter: \"A\", \"B\" or \"C\", in order.",
  "- title; logline (one sentence); idea (90-130 words: what we see from the first frame to the last, concretely); visualLaw (the one rule the film keeps as it changes; never a count of things in every frame); structure {name, meaning}.",
  "- voice: what the singing voice becomes on screen, never a person: {family, phrase (how it is drawn, in picture words), sizeAnchor, behaviour (what it DOES, in picture words; never a timing: the model hears nothing, and the cut puts events on the beat)}, or null. A voice may take a form made of the world's OWN material (a calm face rising from the same stone, the same colour and grain), provided the words name that material and carry no person, no clothes and no skin.",
  "- worldSentence: at most 25 words, what the world is made of. No time of day, no colour, no names.",
  "- anchors: two to four concrete things the world is built around.",
  "- places: three to six, each {name, oneLine (one sentence a painter could start from), kind (\"built\", \"natural\" or \"abstract\"), timeOfDay, paletteGroup (one of this pitch's group ids), scale (\"vast\": a plain, a harbour, a skyline, a canyon; \"room\": a hall, a studio, a street; \"close\": a bench, a doorway, one thing)}. At least one place is VAST, and the places span at least two scales: a film in one room is the same shot all night.",
  "- palette: two to seven colours, each {name (from the COLOUR LIST, exactly), role, group (a short id such as \"night\" or \"ember\")}. Never a hex code.",
  "- paletteArc: which group leads in which section, [{sectionIndex, group}].",
  "- medium: {family (\"photographic\", \"drawn\", \"painted\", \"sculpted\" or \"abstract\"), phrase (the medium in a few positive picture words: \"ink wash on rice paper\", \"glazed stoneware clay\")}.",
  "- capture: the SURFACE LINE. For a drawn, painted, sculpted or abstract medium, three to five material properties of its surface, comma-separated, in positive words (\"soft graphite shading, rough paper tooth, smudged edges\"). null for a photographic medium: a photograph is finished by its light. Never grain, never crushed or blooming, never \"cinematic photograph\".",
  "- styleId: the id of ONE style from THE ARTIST'S STYLES below when this pitch IS that style, else null. Code then copies that style's tags as the medium phrase and its surface words as the capture, word for word, so write medium.family to match them. At most one pitch needs one; the others keep their own medium.",
  "- castForm: \"human\", \"drawn\", \"light-being\" or \"nobody\".",
  "- cast: for each character this look casts, {characterId (from the LIBRARY), form, why}; where the library has no character of this look's form, {needs: \"a drawn version of <name>\" (or similar), why}; [] when castForm is \"nobody\". Never cast a character whose recorded form differs from castForm.",
  "- keyFrames: exactly four, each {title, sectionIndex, placeId (one of this pitch's place names), presence (\"none\", \"anonymous\" or \"cast\"), characterId (for \"cast\", from this pitch's cast; otherwise null), size (\"wide\", \"medium\", \"close\", \"detail\", \"fill\" or \"open\"), words (20-60 words describing the picture: the form and pronoun for a person, never a name)}. At least one key frame shows a set piece AFTER its change.",
  "- risks: one or two honest risks, each {what, axis}.",
  "- setPieces: three to five, each ONE event that happens TO a thing already in one of this pitch's places: {sectionIndex, name (a few words), placeName (one of this pitch's place names), substrate (the thing it happens to, in picture words: \"the round brick furnace\", \"the black harbour water\"), change (ONE sentence of what the picture shows once it has happened: \"<the thing> is now <its new state>\" or \"<a thing> now bursts out of <the thing>\"; size it against something in the place, and say what its light falls on), kind}. Every section at the song's two highest energy ranks (rank 1 and the next) hosts one. The event ADDS something -- a light, a force, a form -- and never darkens or removes.",
  `- kind: one of ${SET_PIECE_KIND_WORDS}. Vary them across the film.`,
  "- layersVisible: one entry for EACH measured layer the song map lists and EACH voice the song notes list, [{layer (its name exactly as listed), thing (a visible THING with a size and a surface, in picture words: \"flat rings of light spreading across the floor\")}]. Never a timing, never a music word.",
  "- escalation: {scale (the ladder of scales the film climbs), colour (the colour arc; the harmonic turn is a visible change of light), cutRate (how the cutting quickens and slows)}.",
].join("\n");

const SHAPE = "{\"pitches\":[{...pitch A...},{...pitch B...},{...pitch C...}],\"chosen\":null}\nThe artist chooses; always write \"chosen\": null.";

function libraryBlock(cast: PlanningCastDigest): string {
  const rows = cast.characters.map((character) => character.castForm
    ? `- id ${character.id} · ${character.name} · ${character.castForm.embodiment} · form "${character.castForm.form}" · ${character.castForm.pronoun}`
    : `- id ${character.id} · ${character.name} · form NOT RECORDED: cannot be cast`);
  return [
    "=== THE CHARACTER LIBRARY (for casting only) ===",
    "The names below are for this list and for \"needs\" only. Never write a name in any other field: write the form and the pronoun.",
    ...(rows.length ? rows : ["The library is empty: every pitch casts by need or casts nobody."]),
  ].join("\n");
}

/** The artist's styles, as a pitch may commit to one (`source.styles`); "proof" says the Playground rendered it. */
function stylesBlock(styles: PlanningStylesDigest): string {
  const rows = styles.styles.map((entry) =>
    `- id ${entry.id} · ${entry.name} · medium "${entry.tags.join(", ")}" · surface "${entry.styleTags.join(", ")}"${entry.proof ? " · proof rendered" : ""}`);
  return [
    "=== THE ARTIST'S STYLES (from the Style Playground; optional) ===",
    ...(rows.length ? rows : ["The artist has no styles yet: every pitch writes its own medium and surface line."]),
  ].join("\n");
}

function notesBlock(notes: SongNotesV1): string {
  return [
    "=== THE SONG NOTES (accepted by the artist) ===",
    ...notes.sectionMoods.map((row) => `- Section ${row.sectionIndex}: ${row.mood}${row.evidence ? ` (${row.evidence})` : ""}`),
    ...(notes.imageryQuotes.length ? ["Images already in the words and lyrics:", ...notes.imageryQuotes.map((row) => `- "${row.quote}" (${row.source})`)] : []),
    ...(notes.voiceRoles.length ? ["Voices:", ...notes.voiceRoles.map((row) => `- ${row.voice}: ${row.role}`)] : []),
    ...(notes.harmonicTurns.length ? ["Harmonic turns:", ...notes.harmonicTurns.map((row) => `- ${row.where}: ${row.turn}`)] : []),
    ...(notes.pieceIsNot.length ? ["What this piece must never MEAN (meanings, never picture bans):", ...notes.pieceIsNot.map((row) => `- ${row}`)] : []),
    ...(notes.contradictions.length ? ["Where the words and the file disagree (the audio decides time):", ...notes.contradictions.map((row) => `- ${row.about}: "${row.artistWords}" / ${row.measured}`)] : []),
  ].join("\n");
}

function lookWordsBlock(words: PlanningWordsDigest): string {
  const length = words.treatment.length + words.brief.length;
  if (length <= LOOK_WORDS_MAX_CHARS) return wordsBlock(words);
  return [
    "=== THE ARTIST'S WORDS ===",
    `The artist's treatment and brief run ${length.toLocaleString("en-US")} characters, longer than this prompt carries whole. `
      + "They were read in full by the song notes above, whose quotes are word for word; build from those.",
    ...(words.brief ? ["Brief:", words.brief] : []),
  ].join("\n");
}

export function lookMessages(material: LookPromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const user = [
    TASK,
    FIELDS,
    songMapBlock(material.song),
    notesBlock(material.notes),
    lookWordsBlock(material.words),
    libraryBlock(material.cast),
    stylesBlock(material.styles),
    `=== COLOUR LIST (name palette colours from this list, exactly) ===\n${material.colourNames.join(", ")}`,
    spectacleBlock(),
    craftBlock(),
    exemplarPolesBlock("ONE pitch for each; your answer holds THREE, for this song", ...exemplarPoles(EXEMPLAR_PITCH, SPECTACLE_PITCH)),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
