/**
 * r16 (owner directive, priority 3; SET15 s16): A CLIP DESCRIBED IN WORDS IS RESOLVED AGAINST THE SHOT RECORDS, NEVER PICKED.
 *
 * "swap the sound on the wide of the lake" reached the Editor's model with no clip selected and no Shot number, and the model
 * wrote that Shot 14 "appears to be" the one meant. Nothing had compared the words with the records. Here the words are
 * read against each clip on the cut's picture spine and its Shot's own records (title, saved motion instruction, still
 * instruction), before any model:
 *  - an ANCHOR is a word of the request, right after a determiner, that is also a content word of some clip's title ("the
 *    wide …", "that jetty one");
 *  - the DESCRIPTION is that anchor and the record words in the next few words of its clause ("wide of the lake"; a word
 *    the records never use is passed over), then the anchor alone;
 *  - the clips whose TITLE holds every word of the description fit it first, then the clips whose records hold them. One
 *    clip fitting is the target, said in the reply with why; several are asked about by name.
 * A request that names a Shot number, a whole title, or has a clip selected is not read here (those settle the target).
 * Pure: words and records only. No synonym lists: a word counts only when the film's own records contain it.
 */

export interface DescribedClipShot { readonly index: number; readonly label: string; readonly evidence: readonly string[] }
export type DescribedClip =
  | { readonly kind: "resolved"; readonly words: string; readonly shot: number; readonly title: string; readonly matched: readonly string[];
      /** Where the words were found: the Shot's title, or its recorded instructions. */
      readonly where?: "title" | "records" }
  | { readonly kind: "ambiguous"; readonly words: string; readonly shots: readonly { readonly index: number; readonly title: string }[] };

const STOP = new Set(["the", "a", "an", "of", "on", "in", "at", "to", "and", "or", "with", "her", "his", "their", "its", "it", "this", "that", "these", "those",
  "shot", "shots", "clip", "clips", "one", "ones", "scene", "from", "for", "by", "as", "is", "be", "into", "onto", "over", "under", "up", "down", "out", "she", "he", "they"]);
const DETERMINERS = new Set(["the", "that", "this", "those", "these", "her", "his", "my", "our", "their"]);
const singular = (word: string) => word.replace(/['’]s$/, "").replace(/ies$/, "y").replace(/(?<=[^s])s$/, "");
/* The artist's own words, lowercased (review r16, finding 4: a quote is what they typed, never a singularised form). */
const raw = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[’]/g, "'").split(/[^a-z0-9']+/).filter(Boolean);
const tokens = (text: string) => raw(text).map(singular);
const content = (text: string) => tokens(text).filter(word => word.length >= 3 && !STOP.has(word));

/** The described clip, or null when the words describe none (or name it outright). */
export function directorDescribedClip(text: string, shots: readonly DescribedClipShot[]): DescribedClip | null {
  if (shots.length < 2 || /\bshots?\s*#?\s*\d+\b|#\s*\d+\b/i.test(text)) return null;
  const titleWords = new Set(shots.flatMap(shot => content(shot.label)));
  const evidence = new Map(shots.map(shot => [shot.index, new Set([...content(shot.label), ...shot.evidence.flatMap(content)])]));
  const vocabulary = new Set([...evidence.values()].flatMap(words => [...words]));
  /* A whole title typed out settles the target by itself (the Editor's own reading resolves it). */
  const lower = ` ${tokens(text).join(" ")} `;
  if (shots.some(shot => { const words = tokens(shot.label); return words.length >= 2 && lower.includes(` ${words.join(" ")} `); })) return null;
  for (const clause of text.split(/[,.;:!?]|\s+[-–—]\s+|\b(?:and|but|then|so)\b/i)) {
    const said = raw(clause), words = said.map(singular);
    /* The anchor stands right after a determiner ("the wide …", "that jetty one"), so a verb that is also a title word
       ("close the gaps" with a "Close of boots" Shot) is never read as a clip. The determiner is read as typed. */
    const at = words.findIndex((word, i) => i > 0 && DETERMINERS.has(said[i - 1]) && titleWords.has(word) && !STOP.has(word) && word.length >= 3);
    if (at < 0) continue;
    /* SET16 t11 ("the wide of the snowy cabin"): every word of the film's records within the next few words describes it; a
       word the records never use ("snowy") is passed over rather than ending the description before "cabin". */
    let end = at;
    const window: number[] = [];
    for (let i = at + 1; i < Math.min(words.length, at + 7); i++) if (!STOP.has(words[i]) && vocabulary.has(words[i])) { window.push(i); end = i; }
    const title = (shot: DescribedClipShot) => `Shot ${shot.index} (“${shot.label}”)`;
    const inTitle = (shot: DescribedClipShot, list: readonly string[]) => list.every(word => content(shot.label).includes(word));
    const inRecords = (shot: DescribedClipShot, list: readonly string[]) => list.every(word => evidence.get(shot.index)!.has(word));
    /* The fullest description first, then the anchor alone. For each, the evidence in order of strength (SET16 t10: "the bench
       shot" listed eight Shots whose instructions mention a bench): Shots whose TITLE holds every word, then Shots whose
       records hold every word. One Shot is the target, with why; several are asked about. */
    const tries = [[words[at], ...window.map(i => words[i])], [words[at]]].filter((list, i, all) => i === 0 || list.length !== all[0].length);
    for (const description of tries) {
      const phraseEnd = description.length > 1 ? end : at, phrase = said.slice(at, phraseEnd + 1).join(" ");
      for (const [where, fits] of [["title", shots.filter(shot => inTitle(shot, description))], ["records", shots.filter(shot => inRecords(shot, description))]] as const) {
        if (fits.length === 1) return { kind: "resolved", words: phrase, shot: fits[0].index, title: title(fits[0]), matched: description, where };
        if (fits.length > 1) return { kind: "ambiguous", words: phrase, shots: fits.slice(0, 12).map(shot => ({ index: shot.index, title: title(shot) })) };
      }
    }
  }
  return null;
}

/** The question for words that fit several clips (or none fully): every clip that could be meant, by its Shot. */
export function directorDescribedClipQuestion(found: Extract<DescribedClip, { kind: "ambiguous" }>): string {
  const names = found.shots.map(shot => shot.title);
  const which = names.length === 1 ? names[0] : names.length === 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  return `${names.length > 1 ? `“${found.words}” could be more than one clip in this cut: ${which}.` : `Nothing in the records fits “${found.words}” exactly; the nearest is ${which}.`} Which clip do you mean? Name its Shot, or select it in the Editor and ask again.`;
}
/** What the reply says when the records settle the clip: which, and why. */
export function directorDescribedClipLead(found: Extract<DescribedClip, { kind: "resolved" }>): string {
  const words = found.matched.map(word => `“${word}”`).join(" and ");
  return `I read “${found.words}” as ${found.title}: it is the only clip in this cut whose ${found.where === "title" ? `title has ${words}` : `Shot records contain ${words}`}.`;
}
