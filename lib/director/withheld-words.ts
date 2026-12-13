import { createHash } from "node:crypto";

/**
 * WITHHELD WORDS ARE READ BY KIND AND HASH, NEVER AS WRITTEN (S1 boundary completion pass, "Disclosure re-exposure audit"
 * in docs/DIRECTOR_FOUNDATION.md; the idea of S1′ 28784f87, without its sentence rules). When a turn's checks withhold a
 * model answer, what the checks found is recorded beside it, and some of those records quote the answer: an invented
 * setting ("Unsupported or contradictory setting/value: <the answer's words>"), the count it stated, the film length it
 * claimed, a first reply's dropped answer, questions and next steps. Read back as written, they put the withheld words in
 * front of the artist after all: in "Sources and timing", in the Room Pass's dropped reasons, in the ledger's evidence,
 * in the header badge's transcript, and through the conversation window into the next model prompt.
 *
 * Every reader passes what it read through here; the stored rows (`room_passes`, `director_ledger`) are never rewritten
 * and keep the words for audit. A quoting record reads as its kind, the sha256 of its words and their length, or, where the
 * record also says what the RECORDS hold, as that half alone ("the project record says video clips made: 0"). A record the
 * Studio wrote from its own owners (a fact claim's reason, a plain-names leak, a settling note) quotes nothing and is
 * returned as it was, so the useful explanation (which check, which record it conflicts with) stays.
 *
 * Closed list: these are the line shapes the Studio's own writers produce (`conversation-server.ts`, `plain-names.ts`,
 * `fact-claims.ts`, `app/api/director/chat`); nothing here reads the model's prose. Pure; every function is idempotent.
 */

/** The sha256 and length of words a read holds back: "sha256 <hex>, N chars". */
export function directorHeldDigest(words: string): string {
  return `sha256 ${createHash("sha256").update(words).digest("hex")}, ${words.length} chars`;
}
const HELD = /^[a-z][a-z-]+: sha256 [0-9a-f]{64}, \d+ chars$/;
const COUNT_RECORD_FORM = "count-mismatch: The answer stated a count the project record does not hold;";

/**
 * A check's finding (a reading's validation line, or a Room Pass dropped reason) as a read serves it. An invented setting
 * reads as `invented-setting: sha256 …, N chars`; a wrong count keeps only what the record holds; a claimed film length
 * keeps only the saved target. Any other line is returned as it was.
 */
export function directorHeldFinding(line: string): string {
  if (HELD.test(line) || line.startsWith(COUNT_RECORD_FORM)) return line;
  if (/^Unsupported or (?:contradictory|invented) setting/i.test(line)) return `invented-setting: ${directorHeldDigest(line)}`;
  if (line.startsWith("count-mismatch: The answer stated")) {
    const count = /^count-mismatch: The answer stated ([\s\S]*): [^;:]*; the project record says ([\s\S]*?)\.?$/.exec(line);
    return count ? `${COUNT_RECORD_FORM} the project record says ${count[1]}: ${count[2]}.` : `count-mismatch: ${directorHeldDigest(line)}`;
  }
  const length = /^duration-claim: No owner records a length of [\s\S]*? seconds for this film; (its saved target is [\s\S]*)$/.exec(line);
  if (length) return `duration-claim: No owner records the length the answer stated for this film; ${length[1]}`;
  return line;
}

/** A first reply's dropped item, named by its kind and its words' hash; "the answer" (the whole answer) is its own name. */
function heldWhat(what: string): string {
  const item = /^(next step|question|answer) ([\s\S]+)$/.exec(what);
  return item && !/^\(sha256 [0-9a-f]{64}, \d+ chars\)$/.test(item[2]) ? `${item[1]} (${directorHeldDigest(item[2])})` : what;
}
/** A Room Pass dropped record of a Director pass as a read serves it: its item by kind and hash, its reason by `directorHeldFinding`. */
export function directorHeldDrop<T extends { readonly what: string; readonly reason: string }>(drop: T): T {
  const what = heldWhat(drop.what), reason = directorHeldFinding(drop.reason);
  return what === drop.what && reason === drop.reason ? drop : { ...drop, what, reason };
}

/**
 * A withheld lead written before this rule, without the words it repeated: "referred to a setting that does not exist in
 * this app (<the setting>)" loses the parenthesis, and "stated a count the project record does not hold (<label>: <said>;
 * the record says <n>)" keeps only "(the record says <label>: <n>)", which is what `directorWithheldLead` writes now. Only
 * the Studio's own lead sentences are matched; any other text is returned as it was.
 */
export function directorLeadWithoutHeldWords(text: string): string {
  return text
    .replace(/(referred to (?:a setting that does|settings that do) not exist in this app) \([\s\S]*?\)(?= and stated (?:a count|counts) the project record|\. (?:This is the scripted guidance instead|Ask again for a fresh one)\.|, and pointing you at)/g, "$1")
    .replace(/(stated (?:a count|counts) the project record does not hold) \((?!the record says )([^()]*?)\)/g, (whole, lead: string, rows: string) => {
      const read = [...rows.matchAll(/([^;]+?): [^;:]*; the record says ([^;]*)/g)].map(row => `${row[1].trim()}: ${row[2].trim()}`);
      return read.length ? `${lead} (the record says ${read.join("; ")})` : `${lead}`;
    });
}

/**
 * A ledger evidence line of a Director turn as a read serves it: "online but WITHHELD; invented <words>" and "wrong count
 * <words>" by hash, a first reply's "withheld: <finding>" by `directorHeldFinding`, and, on a Director Room Pass's own row
 * (`directorPass`), each "dropped <item>: <reason>" by `directorHeldDrop`.
 */
export function directorEvidenceWithoutHeldWords(line: string, directorPass = false): string {
  const withheld = /^((?:director reading|brain): online but WITHHELD; )(invented|wrong count) ([\s\S]+)$/.exec(line);
  if (withheld && !/^(?:setting|values) \(sha256 [0-9a-f]{64}, \d+ chars\)$/.test(withheld[3]))
    return `${withheld[1]}${withheld[2]} ${withheld[2] === "invented" ? "setting" : "values"} (${directorHeldDigest(withheld[3])})`;
  const finding = /^withheld: ([\s\S]+)$/.exec(line);
  if (finding) return `withheld: ${directorHeldFinding(finding[1])}`;
  if (!directorPass) return line;
  if (line.startsWith("dropped the answer: ")) return `dropped the answer: ${directorHeldFinding(line.slice("dropped the answer: ".length))}`;
  const item = /^dropped (next step|question|answer) ([\s\S]+): ((?:Not one of the allowed|Internal planning words|Already answered|Already asked|operational-statement \()[^:]*)$/.exec(line);
  return item ? `dropped ${heldWhat(`${item[1]} ${item[2]}`)}: ${item[3]}` : line;
}

/** Whether stored JSON may carry withheld words at all: only such records are worth walking (a false positive costs a walk). */
export function directorCarriesHeldWords(json: string | null | undefined): boolean {
  return !!json && /Unsupported or (?:contradictory|invented) setting|count-mismatch: The answer stated|duration-claim: No owner records a length of|not exist in this app \(|the project record does not hold \((?!the record says)|"dropped(?:Answer|Actions|Questions)"/.test(json);
}

/**
 * A copy of `value` in which every Director reading (an object with `validation` lines beside `modelInvoked`) reads its
 * findings by `directorHeldFinding`; every string by `directorLeadWithoutHeldWords` (which matches only the Studio's own
 * withheld-lead sentences, so a message's text, its `lead` and a stored response's `plan.reason` all read without the
 * words); and every first reply (`starter`) without the answer, questions and next steps it dropped (the Room Pass's raw
 * answer keeps them). Anything else is returned as it was.
 */
export function directorWithoutHeldWords<T>(value: T, depth = 0): T {
  /* An older lead is matched by its own sentence wherever it was copied (a message's text, a response's `plan.reason`). */
  if (typeof value === "string") return directorLeadWithoutHeldWords(value) as T;
  if (depth > 16 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(row => directorWithoutHeldWords(row, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, row] of Object.entries(value)) {
    if (key === "starter" && row && typeof row === "object" && !Array.isArray(row)) {
      const { droppedAnswer: _answer, droppedActions: _actions, droppedQuestions: _questions, ...shown } = row as Record<string, unknown>;
      out[key] = directorWithoutHeldWords(shown, depth + 1);
    } else out[key] = directorWithoutHeldWords(row, depth + 1);
  }
  if (Array.isArray(out.validation) && "modelInvoked" in out) out.validation = out.validation.map(line => typeof line === "string" ? directorHeldFinding(line) : line);
  return out as T;
}

/** Parsed stored JSON, read without withheld words (cheap when it carries none). */
export function directorReadWithoutHeldWords<T>(json: string | null | undefined, parsed: T): T {
  return directorCarriesHeldWords(json) ? directorWithoutHeldWords(parsed) : parsed;
}
