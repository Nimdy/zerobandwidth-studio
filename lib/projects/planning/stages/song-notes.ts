import { musicPlanningApplies } from "./shared";
import "server-only";
import { lintPlanningProse, type PlanningFinding } from "../planning-findings";
import { songNotesMessages, type SongNotesPromptPage } from "../prompts/song-notes";
import {
  mergeSongNotesPages,
  parseSongNotesPage,
  parseSongNotesV1,
  songNotesQuoteCorpus,
  songNotesVerbatim,
  type SongNotesV1,
} from "../song-notes-types";
import { PLANNING_SOURCE_REFS, type PlanningSongDigest, type PlanningWordsDigest } from "../sources";
import { planningInputShas } from "../sources-server";
import { registerPlannerStage } from "../stage-kit";
import { DIRECTOR_KINDS, DIRECTOR_STAGE_ORDER, recordedSong, recordedWords } from "./shared";

/**
 * S3, THE SONG NOTES (design §3.4): what the song and the artist's words hold,
 * before any look. Reads this project's measured song (`source.song`) and its
 * words (`source.words`); writes `song.notes`. A reading, so thinking is off.
 *
 * PAGED, NEVER CUT. The tag's phases and lyrics and the treatment are read
 * whole: when they do not fit one prompt they are split across pages at
 * section and paragraph boundaries, every page sees the whole measured map,
 * and the pages' notes are merged. A sentence longer than a page is split
 * mid-sentence rather than dropped.
 */

/** The tag and words one page carries (about 10K tokens), leaving the planner's context for the answer. */
export const SONG_NOTES_PAGE_CHARS = 40_000;

interface Material {
  readonly song: PlanningSongDigest;
  readonly words: PlanningWordsDigest;
  readonly pageChars: number;
}

function tagSectionChars(song: PlanningSongDigest, index: number): number {
  const section = song.tag.sections[index];
  return section.header.length + [...section.notes, ...section.lyrics].reduce((sum, line) => sum + line.length + 1, 0) + 8;
}

/** Contiguous groups whose sizes stay under `budget`; one oversized item is a group of its own. */
function groupsUnder<T>(items: readonly T[], size: (item: T) => number, budget: number): T[][] {
  const groups: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const n = size(item);
    if (current.length && used + n > budget) {
      groups.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += n;
  }
  if (current.length) groups.push(current);
  return groups;
}

/** The treatment in chunks under `budget`, split at blank lines, then sentences, then characters. Nothing is dropped. */
export function splitWords(text: string, budget: number): string[] {
  if (text.length <= budget) return text ? [text] : [];
  const pieces = text.split(/\n\s*\n/).flatMap((paragraph) => {
    if (paragraph.length <= budget) return [paragraph];
    return paragraph.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
      const out: string[] = [];
      for (let at = 0; at < sentence.length; at += budget) out.push(sentence.slice(at, at + budget));
      return out;
    });
  });
  return groupsUnder(pieces, (piece) => piece.length + 2, budget).map((group) => group.join("\n\n"));
}

/** Split `count` items into `parts` contiguous, near-equal groups (some empty when there are fewer items than parts). */
function evenGroups(count: number, parts: number): number[][] {
  const out: number[][] = Array.from({ length: parts }, () => []);
  for (let index = 0; index < count; index += 1) out[Math.min(parts - 1, Math.floor((index * parts) / count))].push(index);
  return out;
}

export function songNotesPages(song: PlanningSongDigest, words: PlanningWordsDigest, pageChars = SONG_NOTES_PAGE_CHARS): SongNotesPromptPage[] {
  const tagIndexes = song.tag.sections.map((_, index) => index);
  const tagChars = tagIndexes.reduce((sum, index) => sum + tagSectionChars(song, index), 0);
  const sectionIndexes = song.sections.map((section) => section.index);
  if (tagChars + words.treatment.length + words.brief.length <= pageChars) {
    return [{ song, words, sectionIndexes, tagSectionIndexes: tagIndexes, treatmentText: words.treatment, page: 1, pages: 1 }];
  }
  const half = Math.max(1_000, Math.floor(pageChars / 2));
  const tagPages = groupsUnder(tagIndexes, (index) => tagSectionChars(song, index), half);
  const wordChunks = splitWords(words.treatment, Math.max(500, half - words.brief.length));
  const pages = Math.max(1, tagPages.length, wordChunks.length);
  const sectionGroups = evenGroups(sectionIndexes.length, pages);
  return Array.from({ length: pages }, (_, page) => ({
    song,
    words,
    sectionIndexes: sectionGroups[page].map((index) => sectionIndexes[index]),
    tagSectionIndexes: tagPages[page] ?? [],
    treatmentText: wordChunks[page] ?? "",
    page: page + 1,
    pages,
  }));
}

/** Where the tag's own numbers and the measured file disagree, found by code (the brain's list is added to, never replaced). */
function measuredContradictions(song: PlanningSongDigest): SongNotesV1["contradictions"] {
  const out: { about: string; artistWords: string; measured: string }[] = [];
  const declared = song.tag.declaredBpm;
  if (declared && declared > 0) {
    const ratio = song.bpm / declared;
    const octave = [0.5, 1, 2].some((factor) => Math.abs(ratio - factor) / factor < 0.02);
    if (!octave) out.push({ about: "tempo, from the tag", artistWords: "", measured: `the tag declares ${declared} BPM; the file measures ${song.bpm} BPM` });
  }
  const bars = song.sections.reduce((sum, section) => sum + section.bars, 0);
  if (song.tag.declaredBars && Math.abs(song.tag.declaredBars - bars) > 2) {
    out.push({ about: "length in bars, from the tag", artistWords: "", measured: `the tag declares ${song.tag.declaredBars} bars; the file measures about ${Math.round(bars)}` });
  }
  return out;
}

registerPlannerStage<Material, SongNotesPromptPage, SongNotesV1>({
  stage: "song-notes",
  appliesTo: musicPlanningApplies,
  kind: DIRECTOR_KINDS.notes,
  passVersion: "song-notes@2",
  order: DIRECTOR_STAGE_ORDER["song-notes"],
  roomPass: "song-notes",
  brain: { thinking: false, maxTokens: 6_000, temperature: 0.4 },
  inputs: (project) => planningInputShas(project, [PLANNING_SOURCE_REFS.song, PLANNING_SOURCE_REFS.words]),
  gather: async (context) => ({ song: recordedSong(context), words: recordedWords(context), pageChars: SONG_NOTES_PAGE_CHARS }),
  pages: (material) => songNotesPages(material.song, material.words, material.pageChars),
  messages: (_material, page, retake) => songNotesMessages(page, retake),
  parse: (answer, _material, page) => parseSongNotesPage(answer, page.sectionIndexes),
  merge: (parts) => mergeSongNotesPages(parts),
  check: (value, material) => {
    const { notes, findings } = songNotesVerbatim(value, songNotesQuoteCorpus(material.words, material.song));
    const known = new Set(notes.contradictions.map((row) => row.about.toLowerCase()));
    const measured = measuredContradictions(material.song).filter((row) => !known.has(row.about.toLowerCase()));
    const checked: SongNotesV1 = { ...notes, contradictions: [...notes.contradictions, ...measured] };
    /* Notes are read by the passes after this, never drawn: their words are reported, not retaken. */
    const prose: PlanningFinding[] = lintPlanningProse(
      [
        ...checked.sectionMoods.map((row, index) => ({ path: `sectionMoods[${index}].mood`, text: row.mood, renderBound: false })),
        ...checked.pieceIsNot.map((text, index) => ({ path: `pieceIsNot[${index}]`, text, renderBound: false })),
      ],
      { wardrobeAllowed: true, surfaceWordsAllowed: true },
    );
    return { value: checked, findings: [...findings, ...prose] };
  },
  leakFields: (notes) => [
    ...notes.sectionMoods.flatMap((row, index) => [
      { path: `sectionMoods[${index}].mood`, text: row.mood },
      { path: `sectionMoods[${index}].evidence`, text: row.evidence },
    ]),
    ...notes.voiceRoles.map((row, index) => ({ path: `voiceRoles[${index}].role`, text: row.role })),
    ...notes.harmonicTurns.map((row, index) => ({ path: `harmonicTurns[${index}].turn`, text: row.turn })),
    ...notes.pieceIsNot.map((text, index) => ({ path: `pieceIsNot[${index}]`, text })),
  ],
  validate: (content) => {
    const parsed = parseSongNotesV1(content);
    return parsed.ok ? null : parsed.error;
  },
  summary: (notes) => `${notes.sectionMoods.length} section moods, ${notes.imageryQuotes.length} quotes, ${notes.contradictions.length} contradictions`,
});
