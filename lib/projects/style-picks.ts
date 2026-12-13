/**
 * WHICH STYLES SUIT A PIECE, from the artist's own library (#118).
 *
 * The owner's correction, 2026-09-02: the style stage is where the TYPE of
 * style is chosen -- anime, cinema, visualisation, cel, gouache -- and the
 * reference product offers it as cards with pictures, "pick a card or
 * describe", free to iterate. The library already holds those entries with
 * their proof pictures; what this adds is the Director choosing a spread of
 * them for THIS piece, or for the words the artist typed.
 *
 * Pure apart from the one brain call, which is injected so a test can script
 * it. The fallback when the brain cannot answer is the first entries with a
 * picture, said as such (`matched: false`), never an empty table.
 */
import { extractJson, storyboardStyleSelectionMessages } from "@/lib/brain/prompts";
import { styleEntryIsLook, type StyleAsset, type StyleEntry } from "@/lib/projects/style-input";
import { STORYBOARD_PLANNING_WORDS_MAX_CHARS } from "@/lib/projects/storyboard-board-types";

export interface StylePick {
  readonly id: string;
  readonly name: string;
  readonly kind: StyleEntry["kind"];
  readonly note: string;
  readonly tags: readonly string[];
  readonly styleTags: readonly string[];
  readonly proof: StyleAsset | null;
}

export const STYLE_PICKS_DEFAULT_COUNT = 3;
export const STYLE_PICKS_MAX_COUNT = 6;
/**
 * THE WORDS A PICK READS, WHOLE (#151). The route cut them at 2,000 without a
 * word, so the end of a 4,000-character brief -- often where the look is
 * described -- never reached the picker. They are the same words the worlds
 * are designed from when nothing in the library answers, so they share the
 * planning cap, and the route refuses past it rather than reading part.
 */
export const STYLE_PICKS_CONCEPT_MAX_CHARS = STORYBOARD_PLANNING_WORDS_MAX_CHARS;

/** The entries a piece can be styled with: styles and artists, never a shot framing. */
export function styleEntriesForPicking(entries: readonly StyleEntry[]): readonly StyleEntry[] {
  return entries.filter((entry) => styleEntryIsLook(entry)
    && (entry.tags.length > 0 || entry.styleTags.length > 0));
}

export function toStylePick(entry: StyleEntry): StylePick {
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    note: entry.note,
    tags: entry.tags,
    styleTags: entry.styleTags,
    proof: entry.proof ?? null,
  };
}

/**
 * WORDS THAT NAME A STYLE MATCH THE LIBRARY DIRECTLY. "anime", "gouache",
 * "cyberpunk" are tags an entry already carries, and the brain, asked which
 * looks suit "90s vintage anime" as if it were a piece, reached for the
 * wrong cards. So the library's own phrases -- a name, a tag, a style tag --
 * are looked for INSIDE the words; when enough entries answer, they are the
 * picks and the brain is not asked. Whole phrases, never tokens: "high tech
 * world designed by AI" must not reach Tech Noir on the word "tech" (it did,
 * and the owner got three wrong cards). A brief, which names no tag, falls
 * through to the brain; words that name nothing the library has fall
 * through to a design (style-designs.ts).
 */
export function styleEntriesByWords(
  words: string,
  entries: readonly StyleEntry[],
  count: number,
): readonly StyleEntry[] {
  const text = ` ${words.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (text.trim().length === 0) return [];
  const scored = entries.map((entry) => {
    const phrases = [entry.name, ...entry.tags, ...entry.styleTags]
      .map((phrase) => phrase.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
      .filter((phrase) => phrase.length >= 3);
    const score = phrases.reduce((sum, phrase) => sum + (text.includes(` ${phrase} `) ? 1 : 0), 0);
    return { entry, score };
  }).filter((hit) => hit.score > 0);
  scored.sort((a, b) => b.score - a.score || (b.entry.proof ? 1 : 0) - (a.entry.proof ? 1 : 0));
  return scored.slice(0, count).map((hit) => hit.entry);
}

/**
 * WHERE THE PICKS CAME FROM, because the face decides on it: `words` means
 * the library literally has what was typed; `brain` means the brain chose
 * for a piece; `fallback` means nothing chose. Words that describe a style
 * the library does not have must NOT be answered by the brain's nearest
 * guess -- the owner typed "a high tech world designed by AI and robots"
 * and got Tech Noir, Phosphor Terminal and Filament Tide, all "matched" --
 * so the face designs instead unless the source is `words`.
 */
export type StylePickSource = "words" | "brain" | "fallback";

export async function pickStylesForConcept(input: {
  readonly concept: string;
  readonly entries: readonly StyleEntry[];
  readonly count?: number;
  readonly chat: (messages: ReturnType<typeof storyboardStyleSelectionMessages>) => Promise<string>;
}): Promise<{ readonly picks: readonly StylePick[]; readonly matched: boolean; readonly source: StylePickSource }> {
  const count = Math.max(1, Math.min(STYLE_PICKS_MAX_COUNT, input.count ?? STYLE_PICKS_DEFAULT_COUNT));
  const pool = styleEntriesForPicking(input.entries);
  if (pool.length === 0) return { picks: [], matched: false, source: "fallback" };
  const byWords = styleEntriesByWords(input.concept, pool, count);
  if (byWords.length >= Math.min(count, pool.length)) {
    return { picks: byWords.map(toStylePick), matched: true, source: "words" };
  }
  try {
    const reply = await input.chat(storyboardStyleSelectionMessages({
      concept: input.concept,
      catalog: pool.map((entry) => ({
        id: entry.id,
        name: entry.name,
        energy: entry.kind,
        note: entry.note || [...entry.tags, ...entry.styleTags].slice(0, 6).join(", "),
      })),
      count,
    }));
    const ids = extractJson<{ ids?: unknown }>(reply)?.ids;
    const valid = Array.isArray(ids)
      ? [...new Set(ids.filter((id): id is string => typeof id === "string"))]
        .map((id) => pool.find((entry) => entry.id === id))
        .filter((entry): entry is StyleEntry => entry !== undefined)
      : [];
    if (valid.length >= Math.min(count, pool.length)) {
      return { picks: valid.slice(0, count).map(toStylePick), matched: true, source: "brain" };
    }
  } catch {
    /* the fallback below says it was not a match */
  }
  const withPicture = pool.filter((entry) => entry.proof);
  return {
    picks: (withPicture.length >= count ? withPicture : pool).slice(0, count).map(toStylePick),
    matched: false,
    source: "fallback",
  };
}
