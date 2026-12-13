import { LAB_LADDER_PROMPT_KNOB, type LabLadderSpec } from "@/lib/lab/lab-ladder-plan";

/**
 * THE WORD TEST, COMPARED (issue #241, Tier 2). Client-safe: plain data and pure functions.
 *
 * A Word test is a ladder whose every arm takes one phrase out of one take's words (lib/lab/lab-ladder-plan.ts),
 * rendered at two seeds beside the take re-rendered unchanged. Each cell's picture (a clip's first, middle and last
 * frames) is read by the app's picture reader, which lists what it sees (and, before 2026-12-06, by face_census.py,
 * which counted faces; removed with InsightFace) (lib/projects/word-test-reading-server.ts). This file compares them:
 *
 *  - PAIRED BY THE SEED EACH RUN'S RECEIPT BOUND, never by the seed the ladder asked for (AGENTS.md: a QA gate can
 *    retake with a fresh seed, and the seed set is not always the seed that rendered). A cell whose receipt cannot be
 *    read, or whose seed no control rendered at, is listed unpaired and compared with nothing.
 *  - per phrase and seed, what the reader listed in the control (the phrase present) and not in the arm (the phrase
 *    taken out): what appears only when the phrase is there; the reverse; and the change in faces and in the people
 *    the reader counted. "On every seed" is what appears only with the phrase at every paired seed.
 *
 * A POINTER, NOT A VERDICT. A list difference is a word the reader chose, and the same thing can be named two ways;
 * the page shows the pictures side by side so the artist confirms by eye. Nothing here is promoted into the Word
 * check's vocabulary: a measured result becomes a rule only in a later change, by a human.
 */

/** One thing the reader listed, with how many times it listed it (a person is listed once per person). */
export interface LabWordObject {
  readonly name: string;
  readonly count: number;
}

export interface LabWordReading {
  readonly ladderId: string;
  readonly runId: string;
  readonly instructionSha256: string;
  readonly outputSha256: string;
  readonly status: "read" | "failed";
  readonly objects: readonly LabWordObject[];
  /** Faces face_census.py found in each picture read (one for a still; first, middle and last for a clip); null where it could not read one, and null in every reading made since 2026-12-06 (face_census.py was removed). */
  readonly faces: readonly (number | null)[];
  /** Where in the clip each picture was taken, in seconds; [0] for a still. */
  readonly frames: readonly number[];
  readonly textRunId: string | null;
  readonly error: string | null;
  readonly createdAt: string;
  /**
   * The reader ran out of its budget repeating itself, and `objects` are what it listed before the repeats began
   * (`labWordObjectsBeforeLoop`). Not stored on the reading: read from the reader's own record (lab_text_runs), whose
   * finish reason says the answer was cut, beside a reading that is "read".
   */
  readonly cut?: boolean;
}

/** A cell of the Word test as the comparison needs it: its arm, the seed asked for, the Run and the seed its receipt bound. */
export interface LabWordTestCell {
  readonly ordinal: number;
  readonly arm: number;
  readonly requestedSeed: number;
  readonly runId: string | null;
  readonly status: string | null;
  /** The seed the Run's receipt bound; null when the receipt could not be read. */
  readonly receiptSeed: number | null;
}

export interface LabWordTestSide {
  readonly runId: string;
  readonly reading: LabWordReading | null;
  /** The most faces face_census.py found in any one of the cell's pictures; null before a reading. */
  readonly faces: number | null;
  /** How many people the reader listed; null before a reading. */
  readonly people: number | null;
  /** The version of the reader's instruction the reading used (`word-test-objects` vN); null when it is not one on record. */
  readonly readerVersion: number | null;
  /** The reading kept only what the reader listed before it began repeating itself (`LabWordReading.cut`). */
  readonly cut: boolean;
}

export interface LabWordTestPair {
  readonly seed: number;
  readonly control: LabWordTestSide;
  readonly arm: LabWordTestSide;
  /** Both sides read: the lists below are meaningful. */
  readonly read: boolean;
  /** Listed with the phrase and not without it. */
  readonly onlyWithPhrase: readonly string[];
  /** Listed without the phrase and not with it. */
  readonly onlyWithout: readonly string[];
  /** arm minus control; null until both are read. */
  readonly facesChange: number | null;
  readonly peopleChange: number | null;
  /** Both read, but asked in different words (versions of the reader's instruction): a list difference may come from them. */
  readonly readersDiffer: boolean;
}

export interface LabWordTestPhrase {
  readonly arm: number;
  readonly phrase: string;
  readonly label: string;
  /** The arm's exact words. */
  readonly prompt: string;
  readonly pairs: readonly LabWordTestPair[];
  /** Listed only with the phrase at every paired, read seed (and at least two of them). */
  readonly onEverySeed: readonly string[];
  readonly unpaired: readonly { readonly ordinal: number; readonly runId: string | null; readonly why: string }[];
}

export interface LabWordTestComparison {
  readonly phrases: readonly LabWordTestPhrase[];
  /** Cells whose receipt bound another seed than the ladder asked for: the pairing above follows the receipt. */
  readonly seedChanges: readonly { readonly ordinal: number; readonly runId: string; readonly requestedSeed: number; readonly receiptSeed: number }[];
  /** Finished cells and how many of them have a reading. */
  readonly finished: number;
  readonly read: number;
}

const ARTICLE = /^(?:a|an|the|one|some|two|three|several|many|pair of|a pair of)\s+/;

/** How a listed thing is compared: case, articles, stray punctuation and a plain plural aside ("Two tripods." is "tripod"). */
export function labWordObjectKey(name: string): string {
  let key = name.toLowerCase().replace(/[“”"'’`*_]/g, "").replace(/[.,;:!?()[\]]+/g, " ").replace(/\s+/g, " ").trim();
  for (let guard = 0; guard < 3 && ARTICLE.test(key); guard += 1) key = key.replace(ARTICLE, "");
  const words = key.split(" ");
  const last = words.at(-1) ?? "";
  if (last.length > 3 && last.endsWith("s") && !last.endsWith("ss") && !last.endsWith("us") && !last.endsWith("is")) words[words.length - 1] = last.endsWith("ies") ? `${last.slice(0, -3)}y` : last.slice(0, -1);
  return words.join(" ");
}

const PERSON = /^(?:person|people|man|men|woman|women|girl|boy|child|children|figure|figures)$/;

/** The longest line, and the most words, that the reader's answer is read as one thing with. */
export const LAB_WORD_ITEM_MAX_CHARS = 60;
export const LAB_WORD_ITEM_MAX_WORDS = 6;
const SENTENCE = /[.!?]\s+\S/;

/** One line of the answer as the thing it names: bullets and numbers off; "" for a blank line. */
function answerLine(raw: string): string {
  return raw.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, "").trim();
}

/** Read the reader's answer: one thing per line, bullets and numbers off, sentences dropped, counted by key. */
export function labWordObjectsFromAnswer(answer: string): LabWordObject[] {
  const counts = new Map<string, number>();
  for (const raw of answer.split(/\r?\n/)) {
    const line = answerLine(raw);
    if (!line || line.length > LAB_WORD_ITEM_MAX_CHARS || SENTENCE.test(line)) continue;
    const key = labWordObjectKey(line);
    if (!key || key.split(" ").length > LAB_WORD_ITEM_MAX_WORDS) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Words said twice back to back inside one thing: "duct duct", "water reflection of water reflection of dock". */
function repeatsItself(key: string): boolean {
  const words = key.split(" ");
  for (let size = 1; size * 2 <= words.length; size += 1) {
    for (let at = 0; at + size * 2 <= words.length; at += 1) {
      if (words.slice(at, at + size).join(" ") === words.slice(at + size, at + size * 2).join(" ")) return true;
    }
  }
  return false;
}

/** Where a cut-short answer's loop is judged to begin: the answer's complete line (1-based) and why. */
export interface LabWordLoop {
  readonly line: number;
  readonly text: string;
  readonly why: "repeats-itself" | "too-long" | "repeats-earlier" | "people-without-end";
}

export interface LabWordListBeforeLoop {
  /** What the reader listed before the loop, read like a whole answer, each thing once (a person once per person). */
  readonly objects: LabWordObject[];
  /** The answer's complete lines (the last, unfinished one is not one) and how many of them were kept. */
  readonly lines: number;
  readonly kept: number;
  /** Null when no loop was found: the answer simply ran out, and every complete line is kept. */
  readonly loop: LabWordLoop | null;
}

/**
 * WHAT A CUT-SHORT ANSWER LISTED BEFORE IT LOOPED (issue #241, 2026-11-22). At temperature 0 the CPU vision model can
 * fall into a loop and write until its token budget runs out (MEASURED_REFERENCE §8dh; 11 of take 6's 44 Word test
 * cells). The stored answers show a run of sound things and then one of three loops, and this reads each from the
 * list of things, never from a token count:
 *  - a thing whose words repeat back to back ("person's tear duct gland duct duct", "water reflection of water
 *    reflection of dock"), or one longer than any thing is read as (`LAB_WORD_ITEM_MAX_CHARS`, `..._WORDS`): the loop
 *    begins at that line;
 *  - a cycle ("wooden fence rail board", "wooden fence rail post", ... again and again): two lines in a row that each
 *    repeat an earlier thing. The loop begins at the first of the two. A single repeat of an earlier thing is dropped
 *    and the list goes on: a sound list names a tree twice now and then;
 *  - a person word is the one thing the reader is asked to repeat (once per person), so persons are never dropped as
 *    repeats; three or more of the same one at the very end of the answer is a loop from the second.
 * The line the budget cut off mid-way is never a thing. Persons aside, each thing is kept once.
 */
export function labWordObjectsBeforeLoop(answer: string): LabWordListBeforeLoop {
  const lines = answer.split(/\r?\n/);
  if (!/\n\s*$/.test(answer)) lines.pop();
  const items = lines.map(answerLine).filter(Boolean);
  const kept: { readonly at: number; readonly text: string }[] = [];
  const seen = new Set<string>();
  let repeat: number | null = null;
  let loop: LabWordLoop | null = null;
  for (const [at, text] of items.entries()) {
    if (SENTENCE.test(text)) { repeat = null; continue; }
    const key = labWordObjectKey(text);
    if (!key) continue;
    if (repeatsItself(key)) { loop = { line: at + 1, text, why: "repeats-itself" }; break; }
    if (text.length > LAB_WORD_ITEM_MAX_CHARS || key.split(" ").length > LAB_WORD_ITEM_MAX_WORDS) { loop = { line: at + 1, text, why: "too-long" }; break; }
    if (PERSON.test(key)) { kept.push({ at, text }); repeat = null; continue; }
    if (seen.has(key)) {
      if (repeat !== null) { loop = { line: repeat + 1, text: items[repeat], why: "repeats-earlier" }; break; }
      repeat = at;
      continue;
    }
    repeat = null;
    seen.add(key);
    kept.push({ at, text });
  }
  if (!loop && items.length) {
    const last = labWordObjectKey(items[items.length - 1]);
    let run = 0;
    while (run < items.length && PERSON.test(last) && labWordObjectKey(items[items.length - 1 - run]) === last) run += 1;
    if (run >= 3) {
      const from = items.length - run + 1;
      loop = { line: from + 1, text: items[from], why: "people-without-end" };
      while (kept.length && kept[kept.length - 1].at >= from) kept.pop();
    }
  }
  return { objects: labWordObjectsFromAnswer(kept.map((entry) => entry.text).join("\n")), lines: items.length, kept: kept.length, loop };
}

function side(runId: string, readings: ReadonlyMap<string, LabWordReading>, readerVersions: Readonly<Record<string, number>>): LabWordTestSide {
  const reading = readings.get(runId) ?? null;
  const read = reading?.status === "read" ? reading : null;
  const counted = read ? read.faces.filter((value): value is number => typeof value === "number") : [];
  return {
    runId,
    reading,
    faces: read && counted.length ? Math.max(...counted) : null,
    people: read ? read.objects.filter((object) => PERSON.test(object.name)).reduce((sum, object) => sum + object.count, 0) : null,
    readerVersion: reading ? readerVersions[reading.instructionSha256] ?? null : null,
    cut: read?.cut === true,
  };
}

/**
 * The reading each Run is compared by: its newest that is read, else its newest. A Run can hold readings under more than
 * one version of the reader's instruction (each version's words have their own SHA-256, lab_word_readings' key).
 */
function readingByRun(readings: readonly LabWordReading[]): Map<string, LabWordReading> {
  const byRun = new Map<string, LabWordReading>();
  for (const reading of readings) {
    const held = byRun.get(reading.runId);
    if (!held || reading.status === "read" || held.status !== "read") byRun.set(reading.runId, reading);
  }
  return byRun;
}

/**
 * `readerVersions` names the version of the reader's instruction each known instruction SHA-256 is
 * (lib/projects/word-test-reading-server.ts), so each side says which words it was read with.
 */
export function labWordTestComparison(
  spec: Pick<LabLadderSpec, "arms">,
  cells: readonly LabWordTestCell[],
  readings: readonly LabWordReading[],
  readerVersions: Readonly<Record<string, number>> = {},
): LabWordTestComparison {
  const byRun = readingByRun(readings);
  const finished = cells.filter((cell) => cell.runId && cell.status === "succeeded");
  /* The control at each seed its receipt bound. */
  const controls = new Map<number, string>();
  for (const cell of finished) if (cell.arm === 0 && cell.receiptSeed !== null && !controls.has(cell.receiptSeed)) controls.set(cell.receiptSeed, cell.runId!);
  const phrases = spec.arms.filter((arm) => arm.knob === LAB_LADDER_PROMPT_KNOB).map((arm): LabWordTestPhrase => {
    const pairs: LabWordTestPair[] = [];
    const unpaired: { ordinal: number; runId: string | null; why: string }[] = [];
    for (const cell of cells.filter((entry) => entry.arm === arm.index)) {
      if (!cell.runId || cell.status !== "succeeded") {
        unpaired.push({ ordinal: cell.ordinal, runId: cell.runId, why: cell.runId ? `its Run is ${cell.status ?? "unknown"}` : "not rendered yet" });
        continue;
      }
      if (cell.receiptSeed === null) {
        unpaired.push({ ordinal: cell.ordinal, runId: cell.runId, why: "its receipt's seed could not be read" });
        continue;
      }
      const control = controls.get(cell.receiptSeed);
      if (!control) {
        unpaired.push({ ordinal: cell.ordinal, runId: cell.runId, why: `no control rendered at seed ${cell.receiptSeed}, the seed its receipt bound` });
        continue;
      }
      const left = side(control, byRun, readerVersions);
      const right = side(cell.runId, byRun, readerVersions);
      const read = left.reading?.status === "read" && right.reading?.status === "read";
      const keys = (s: LabWordTestSide) => new Set((s.reading?.status === "read" ? s.reading.objects : []).map((object) => object.name));
      const withPhrase = keys(left);
      const without = keys(right);
      pairs.push({
        seed: cell.receiptSeed,
        control: left,
        arm: right,
        read,
        onlyWithPhrase: read ? [...withPhrase].filter((name) => !without.has(name)).sort() : [],
        onlyWithout: read ? [...without].filter((name) => !withPhrase.has(name)).sort() : [],
        facesChange: read && left.faces !== null && right.faces !== null ? right.faces - left.faces : null,
        peopleChange: read && left.people !== null && right.people !== null ? right.people - left.people : null,
        readersDiffer: read && left.reading!.instructionSha256 !== right.reading!.instructionSha256,
      });
    }
    pairs.sort((a, b) => a.seed - b.seed);
    const readPairs = pairs.filter((pair) => pair.read);
    const onEverySeed = readPairs.length >= 2
      ? readPairs[0].onlyWithPhrase.filter((name) => readPairs.every((pair) => pair.onlyWithPhrase.includes(name)))
      : [];
    return { arm: arm.index, phrase: String(arm.value), label: arm.label, prompt: arm.prompt ?? "", pairs, onEverySeed, unpaired };
  });
  return {
    phrases,
    seedChanges: finished
      .filter((cell) => cell.receiptSeed !== null && cell.receiptSeed !== cell.requestedSeed)
      .map((cell) => ({ ordinal: cell.ordinal, runId: cell.runId!, requestedSeed: cell.requestedSeed, receiptSeed: cell.receiptSeed! })),
    finished: finished.length,
    read: finished.filter((cell) => byRun.get(cell.runId!)?.status === "read").length,
  };
}
