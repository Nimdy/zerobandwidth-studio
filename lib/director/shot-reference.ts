/**
 * HOW THE ARTIST'S WORDS NAME A SHOT: ONE READER (#290 P3 recheck, 2026-11-27). Decision recall (`decision-recall.ts`) and
 * correction targeting (`correction-target.ts`) both read Shot numbers from typed words; they share this reader so a
 * number word, a range or an ordinal means the same Shot to both. Shot numbers are `shot.index`, as every Shot command
 * reads them. Pure; reads no record.
 */
export const DIRECTOR_SHOT_NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 });
const NUMBER = String.raw`(?:\d{1,4}|${Object.keys(DIRECTOR_SHOT_NUMBER_WORDS).join("|")})`;
const SHOT_LIST = new RegExp(String.raw`\bshots?\s+(?:no\.?\s*|number\s+|#\s*)?(${NUMBER}(?:\s*(?:,|&|and|or|to|through|-|–)\s*(?:shot\s+)?${NUMBER})*)`, "gi");
/** "the third shot", "the 3rd shot", "the second shot's still". */
const ORDINAL_SHOT = /\b(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d{1,3}(?:st|nd|rd|th))\s+shot\b(?!\s+lists?\b)/gi;
const numberOf = (word: string) => /^\d+$/.test(word) ? Number(word) : DIRECTOR_SHOT_NUMBER_WORDS[word.toLowerCase()] ?? null;

/** The Shot numbers the words name ("shot 3", "shot three", "shots 2 to 4"), in order, ranges expanded; at most a hundred. */
export function directorShotNumbersNamed(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(SHOT_LIST)) {
    const parts = match[1].split(/\s*(,|&|\band\b|\bor\b|\bto\b|\bthrough\b|-|–)\s*/i).map(part => part.replace(/^shot\s+/i, ""));
    for (let at = 0; at < parts.length; at += 2) {
      const n = numberOf(parts[at]);
      if (n === null) continue;
      const joiner = parts[at - 1]?.toLowerCase();
      const from = out.at(-1);
      if (from !== undefined && (joiner === "to" || joiner === "through" || joiner === "-" || joiner === "–") && n > from && n - from <= 100) {
        for (let k = from + 1; k <= n; k++) out.push(k);
      } else out.push(n);
    }
  }
  return [...new Set(out)].slice(0, 100);
}

/** The Shot numbers named by an ordinal before "shot" ("the third shot", "the 3rd shot"). */
export function directorShotOrdinalsNamed(text: string): number[] {
  return [...new Set([...text.matchAll(ORDINAL_SHOT)].map(match => numberOf(match[1].replace(/(?:st|nd|rd|th)$/i, "")) ?? numberOf(match[1])).filter((n): n is number => n !== null))];
}

/** "this shot", "that shot", "the selected shot", "the current shot": the Shot selected with the turn. */
export function directorShotDeicticNamed(text: string): boolean {
  return /\b(?:this|that|the\s+(?:selected|current))\s+shot\b(?!\s+lists?\b)/i.test(text);
}
