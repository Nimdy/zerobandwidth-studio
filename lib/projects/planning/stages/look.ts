import { musicPlanningApplies } from "./shared";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import {
  applyPitchStyles,
  chosenPitch,
  lookCastFindings,
  lookDivergenceFindings,
  lookOptions,
  lookProseFields,
  lookStyleWordFields,
  lookSurfaceFindings,
  parseLookV1,
  PITCH_LETTERS,
  type LookV1,
} from "../look-types";
import { namedColourNames } from "../named-colours";
import { lintArtistWords, lintPlanningProse } from "../planning-findings";
import { lookMessages, type LookPromptMaterial } from "../prompts/look";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningCastableLibrary, planningInputShas } from "../sources-server";
import { lookSpectacleFindings } from "../spectacle-checks";
import { registerPlannerStage } from "../stage-kit";
import {
  DIRECTOR_KINDS,
  DIRECTOR_STAGE_ORDER,
  NOTES_REF,
  libraryNames,
  recordedCast,
  recordedCastable,
  recordedNotes,
  recordedSong,
  recordedStyles,
  recordedWords,
} from "./shared";

/**
 * S6, THE LOOK: THREE PITCHES IN ONE CALL, THE ARTIST CHOOSES (design §4.6,
 * §4.7; the parent's measured deviation from the one-card first slice).
 *
 * Reads the accepted song notes, the measured song, the artist's words and the
 * character library as casting reads it. Writes `look` with three pitches and
 * `chosen: null`; accepting it IS the choice (`choose`), which records a new
 * version with the chosen letter.
 *
 * Checked in code: every colour is a vocabulary name (hex added by code); cast
 * follows the look against the library's RECORDED forms, a photographic
 * reference never cast into a hand-made look; no material in all three
 * worlds and no shared five-word sentence (retaken once, then recorded);
 * every render-bound field through the board checks' word rules and the
 * slips the measured answer made (wardrobe, droplets, a hand on a valve); and
 * the leak check; and what the music does to the picture -- three to five
 * set pieces with one at each of the song's two highest energy ranks, every
 * measured layer and voice as a visible thing, an escalation, no count law
 * (`lookSpectacleFindings`, the wow lab 2026-09-25). Thinking is on: this is
 * the most creative pass.
 *
 * WHO MAY BE CAST is the castable digest (`planningCastableDigest`): the whole
 * library, or, when the artist turned the library off for this piece, only
 * the characters made official on its own board (none: "The library is
 * empty"). The names no render-bound field may carry stay the WHOLE library's.
 *
 * A COMMITTED LOOK (2026-09-26). The artist's Style Playground styles are an
 * input (`source.styles`, recorded by this pass alone). A pitch that names one
 * by `styleId` carries its words byte for byte as its medium and surface line
 * (`applyPitchStyles`; an unknown id is a retake); those words are the
 * artist's, so they are held as the artist's (`lintArtistWords`) and never
 * counted as a leak. Every other pitch writes a surface line for a made medium
 * and none for a photograph (`lookSurfaceFindings`).
 */

interface Material extends LookPromptMaterial {
  /** Every library name, whether or not this piece may cast it (W22). */
  readonly libraryNames: readonly string[];
}

registerPlannerStage<Material, null, LookV1>({
  stage: "look",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.look,
  passVersion: "look@2",
  order: DIRECTOR_STAGE_ORDER.look,
  roomPass: "pitches",
  /* Measured: max_tokens 12000 at temperature 1.0 wrote three distinct worlds in 589 s (vb_pitch.json). */
  /* Each pitch now also writes its set pieces, layers and escalation (about 600 tokens more each). */
  /* Measured on the Spark's 35B 2026-09-26 (set-piece test 5e658fe5): 16,000 cut the first answer
     (planner tasks run ~12-16k prompt + ~11k generated tokens). 24,000 fits a first answer; a cut
     answer still grows it, to at most 48,000, which with the prompt stays inside the 65,536 context. */
  brain: { thinking: true, maxTokens: 24_000, temperature: 1.0 },
  inputs: (project) =>
    planningInputShas(project, [NOTES_REF, PLANNING_SOURCE_REFS.song, PLANNING_SOURCE_REFS.words, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles]),
  gather: async (context) => {
    const library = await recordedCast(context);
    return {
      song: recordedSong(context),
      notes: recordedNotes(context),
      words: recordedWords(context),
      cast: await recordedCastable(context),
      styles: await recordedStyles(context),
      libraryNames: libraryNames(library),
      colourNames: namedColourNames(),
    };
  },
  messages: (material, _page, retake) => lookMessages(material, retake),
  parse: (answer, material) => {
    const parsed = parseLookV1(answer);
    if (!parsed.ok) return parsed;
    /* A pitch committed to one of the artist's styles carries its words byte for byte; an id the library lacks is a retake. */
    const styled = applyPitchStyles(parsed.value, material.styles);
    /* The artist chooses; a brain's "chosen" is not a choice. */
    return styled.ok ? { ok: true, value: { ...styled.value, chosen: null } } : styled;
  },
  check: (value, material) => {
    const cast = lookCastFindings(value, material.cast);
    const surfaced = lookSurfaceFindings(cast.look);
    const look = surfaced.look;
    const findings = [
      ...cast.findings,
      ...surfaced.findings,
      ...lookDivergenceFindings(look, {
        texts: [
          material.words.treatment,
          material.words.brief,
          ...material.notes.imageryQuotes.map((row) => row.quote),
          ...material.song.tag.preamble,
          ...material.song.tag.sections.flatMap((section) => [section.header, ...section.notes, ...section.lyrics]),
        ],
        castForms: material.cast.characters.flatMap((character) => (character.castForm ? [character.castForm.form] : [])),
      }),
      ...lintPlanningProse(lookProseFields(look), { names: material.libraryNames }),
      /* A committed pitch's medium and surface are the artist's style entry, word for word: said, never retaken. */
      ...lintArtistWords(lookStyleWordFields(look), { names: material.libraryNames }),
      /* What the music does to the picture: set pieces at the peaks, every layer and voice as a thing, an escalation (the wow lab). */
      ...lookSpectacleFindings(look, {
        song: material.song,
        notes: material.notes,
        artistTexts: [material.words.treatment, material.words.brief],
      }),
    ];
    return { value: look, findings };
  },
  leakFields: (look) => lookProseFields(look).map(({ path, text }) => ({ path, text })),
  validate: (content) => {
    const parsed = parseLookV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (look) => look.pitches.map((pitch) => `${pitch.letter}: ${pitch.title}`).join(" · "),
  /* The chosen pitch, whoever wrote it, is held to cast-follows-the-look against who this piece may cast now. */
  guard: async ({ project, content }) => {
    const pitch = chosenPitch(content);
    if (!pitch) return null;
    const { findings } = lookCastFindings({ version: 1, pitches: [pitch], chosen: pitch.letter }, await planningCastableLibrary(project));
    const blocks = findings.filter((finding) => finding.severity === "block");
    return blocks.length
      ? `Pitch ${pitch.letter} cannot be the look: ${blocks.map((finding) => finding.message).join(" ")} Edit its cast, or choose another pitch.`
      : null;
  },
  choose: {
    options: (content) => lookOptions(content),
    apply: (content, choice) => ({ ...(content as { [key: string]: JsonValue }), chosen: choice }),
    chosen: (content) => {
      const parsed = parseLookV1(content);
      return parsed.ok && parsed.value.chosen && (PITCH_LETTERS as readonly string[]).includes(parsed.value.chosen) ? parsed.value.chosen : null;
    },
  },
});
