import type { ChatMsg } from "@/lib/brain/client";
import type { PlanningSongDigest, PlanningWordsDigest } from "../sources";
import { answerBlock, exemplarPolesBlock, messages, retakeBlock, songMapBlock, tagBlock, wordsBlock } from "./common";
import { EXEMPLAR_SONG_NOTES, SPECTACLE_SONG_NOTES, exemplarPoles } from "./exemplar";

/**
 * THE SONG NOTES PROMPT (design §3.4 S3). A reading, not a creative pass: the
 * Director listens to the measured song, reads the tag and the artist's words,
 * and writes down what is there. It invents no premise (R10, Q3); a quote is
 * the artist's or the song's own words or it is not written.
 *
 * WHAT THE PIECE IS NOT IS A MEANING (the wow lab, 2026-09-25). Love Has a
 * Shape's notes turned the lyric's "not a cage, not a chain" into pieceIsNot
 * ["a cage", "a chain", "a storm", ...], the style lock turned those into
 * picture bans, and the shot writer read "Never in the picture: cages;
 * chains; storms; broken glass" -- which forbade the breakthrough, the shatter
 * and the dust storm the owner asked for. A lyric's negation is what the
 * piece must never MEAN; the picture stays free unless the artist bans it.
 *
 * PAGED, NEVER CUT. A song whose tag and words do not fit one prompt is read
 * in pages, each shown the whole measured map, and the pages' notes are
 * merged (`mergeSongNotesPages`). Each page is told which page it is, so a
 * page never pretends to have read the rest.
 */

export interface SongNotesPromptPage {
  readonly song: PlanningSongDigest;
  readonly words: PlanningWordsDigest;
  /** The effective sections this page writes moods for, in order. */
  readonly sectionIndexes: readonly number[];
  /** The tag sections shown on this page. */
  readonly tagSectionIndexes: readonly number[];
  /** This page's share of the treatment; the whole treatment on a one-page read. */
  readonly treatmentText: string;
  readonly page: number;
  readonly pages: number;
}

const TASK = [
  "=== YOUR TASK: THE SONG NOTES ===",
  "Before any look is pitched, write down what this song IS, from the material below and nothing else.",
  "- sectionMoods: one entry per measured section listed under YOUR SECTIONS, in that order: the mood in a few concrete words, and the evidence you heard it in (a layer entering or leaving, a lyric, a tag note).",
  "- imageryQuotes: the images the artist's words and the lyrics already contain, each copied WORD FOR WORD, with its source (\"treatment\", \"brief\", \"lyrics\" or \"tag\"). A quote that is not word for word in the material is thrown away.",
  "- voiceRoles: each voice or lead instrument and what it is in this song, as the tag or the words say.",
  "- harmonicTurns: where the harmony turns, in the tag's or the words' own terms.",
  "- pieceIsNot: what this piece must never MEAN, from the words, the tag's exclusions and the song itself: a meaning (\"a story about loss\", \"a warning\"), never a picture. A lyric's \"not X\" is a meaning, not an image ban: force, noise, fire, breaking and storms of matter are imagery, and stay available unless the artist's words forbid the picture itself.",
  "- contradictions: where the artist's words and the measured file disagree (a planned length, a tempo, a count of sections). The audio decides time; the words decide meaning. Quote the words exactly.",
  "Do NOT invent a story, a premise or a look. Those come later, from the artist.",
].join("\n");

const SHAPE =
  "{\"version\":1,\"sectionMoods\":[{\"sectionIndex\":0,\"mood\":\"...\",\"evidence\":\"...\"}],\"imageryQuotes\":[{\"quote\":\"...\",\"source\":\"lyrics\"}],"
  + "\"voiceRoles\":[{\"voice\":\"...\",\"role\":\"...\"}],\"harmonicTurns\":[{\"where\":\"...\",\"turn\":\"...\"}],\"pieceIsNot\":[\"...\"],"
  + "\"contradictions\":[{\"about\":\"...\",\"artistWords\":\"...\",\"measured\":\"...\"}]}"
  + "\nKeep each mood under 25 words and each evidence under 30. At most 16 quotes.";

export function songNotesMessages(page: SongNotesPromptPage, retake: readonly string[] | null): ChatMsg[] {
  const paging = page.pages > 1
    ? `This song is read in ${page.pages} pages so nothing is cut; this is page ${page.page} of ${page.pages}. `
      + "Write notes only from what this page shows; the other pages are read separately and merged."
    : "";
  const yours = page.sectionIndexes.length
    ? `YOUR SECTIONS (one mood each, in this order): ${page.sectionIndexes.join(", ")}.`
    : "YOUR SECTIONS: none on this page; write \"sectionMoods\": [].";
  const user = [
    TASK,
    paging,
    songMapBlock(page.song),
    yours,
    tagBlock(page.song, page.tagSectionIndexes),
    wordsBlock(page.words, page.treatmentText),
    exemplarPolesBlock("the song notes on each", ...exemplarPoles(EXEMPLAR_SONG_NOTES, SPECTACLE_SONG_NOTES)),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].filter(Boolean).join("\n\n");
  return messages(user);
}
