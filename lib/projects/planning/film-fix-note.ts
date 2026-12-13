/**
 * THE DIRECTOR'S FIX, AS WORDS: the request a "Fix these" press sends, and which of the version's findings that request
 * had no room for. Client-safe and pure: the card composes the note (`filmFixNote`, lib/director/film-next-step.ts) and
 * the stage kit reads what it left out (`filmFixRemainder`).
 *
 * THE FIRST LINE OF A FIX names a request that changes only what the version's own checks found. A shot list read for a
 * Fix keeps every shot those checks did not name (`filmShotsFixSlots`, `shotsFix`).
 */
export const FILM_FIX_NOTE_HEAD = "Correct the version being revised. Change only what the checks found, and keep every other part of it exactly as written:";
/** The Fix's first line when the version's words could not be read with it (`filmFixNote` without a draft). */
export const FILM_FIX_NOTE_PLAIN_HEAD = "Fix what the checks found, and keep everything else as it is:";

const PATH_STEPS = /([A-Za-z_]\w*)|\[(\d+)\]/g;
export const filmFindingPathSteps = (path: string): (string | number)[] => [...path.matchAll(PATH_STEPS)].map((match) => match[1] ?? Number(match[2]));

/** The words a finding's path points at in a draft (`nonPerson[0].phrases[0]`), and the name of what holds them. */
export function filmFindingTarget(content: unknown, path: string): { readonly text: string; readonly owner: string | null } | null {
  const steps = filmFindingPathSteps(path);
  if (!steps.length || !/^[A-Za-z_][\w.[\]]*$/.test(path)) return null;
  let at: unknown = content, owner: string | null = null;
  for (const step of steps) {
    if (at === null || typeof at !== "object") return null;
    const name = (at as { name?: unknown }).name;
    if (!Array.isArray(at) && typeof name === "string" && name.trim()) owner = name;
    at = (at as Record<string | number, unknown>)[step];
  }
  return typeof at === "string" ? { text: at, owner } : null;
}

/** A finding as the artist reads it: its leading path ("nonPerson[0].phrases[0]") replaced by the words it points at. */
export function filmFindingLine(message: string, content: unknown): string {
  const match = /^"([A-Za-z_][\w.[\]]*)"\s+/.exec(message);
  const target = match ? filmFindingTarget(content, match[1]) : null;
  if (!match || !target) return message;
  return `“${target.text}”${target.owner ? ` (${target.owner})` : ""} ${message.slice(match[0].length)}`;
}

/**
 * A FINDING'S SHOT, IN THE PLANNER'S OWN KEY (Four Seasons take 4, 2026-11-20). The checks number shots from 1 ("Shot 2",
 * "in shot 2") for the artist, and the version being revised keys them by `slot`, from 0. On the shot list's first page
 * the planner took "Shot 2" for slot 2: shot 2's farmhouse door and stone step were written into shot 3, a meadow, and
 * shot 7's bench into shot 8, while shots 2 and 7 stayed as they were and stayed flagged. The note to the planner says
 * both: "Shot 2 (slot 1)".
 */
export function filmFindingWithSlot(line: string): string {
  return line.replace(/\b([Ss])hot (\d+)\b(?! \(slot)/g, (_match, s: string, n: string) => `${s}hot ${n} (slot ${Number(n) - 1})`);
}

/** One finding as the Fix's note writes it to the planner. */
export function filmFixNoteLine(message: string, content: unknown): string {
  return filmFindingWithSlot(content ? filmFindingLine(message, content) : message);
}

/** A block or gate finding's words, as the question's blockers give them; null for any other finding. */
export function filmFixFindingMessage(finding: unknown): string | null {
  const row = finding && typeof finding === "object" ? finding as { severity?: unknown; message?: unknown; code?: unknown } : null;
  if (!row || (row.severity !== "block" && row.severity !== "gate")) return null;
  return typeof row.message === "string" ? row.message : String(row.code ?? "Unresolved review finding");
}

/**
 * A REFUSAL AS THE ARTIST READS IT. A planner's refusal names a thing as `Hall (placeId "hall")`: the planner answers with
 * the id and is told it, in the same words, when it is asked again; the live panel, a failed pass and the artist's own
 * edit say the name alone.
 */
export function withoutPlannerIds(text: string): string {
  return text.replace(/ \([a-z]+Id "[^"]*(?:"\)?|$)/g, "");
}

/** Whether a request is the Director's Fix, with or without the version's words read beside it. */
export function isFilmFixNote(note: string | null | undefined): note is string {
  return !!note && [FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD].some((head) => note.startsWith(`${head}\n`));
}

/**
 * WHAT A FIX'S NOTE HAD NO ROOM FOR (2026-12-04; Four Seasons take 7: "Fix notes send only the first 6 findings"). The
 * note is frozen request guidance of at most 2,000 characters, so a version with 20 findings cannot say them all in it.
 * The version being revised carries its own findings, recorded once with it and never changed, so the stage kit puts
 * every block and gate finding the note does not say beside that version. `covers` keeps a page to the findings about
 * its own part; a finding that names no part goes to every page asked. Empty when the request is not a Fix, or when its
 * note says them all.
 */
export function filmFixRemainder(note: string | null, content: unknown, findings: readonly unknown[], covers: (path: string | null) => boolean = () => true): readonly string[] {
  if (!isFilmFixNote(note)) return [];
  const said = `${note}\n`, out = new Set<string>();
  for (const finding of findings) {
    const message = filmFixFindingMessage(finding), path = (finding as { path?: unknown } | null)?.path;
    if (message === null || !covers(typeof path === "string" ? path : null)) continue;
    const line = filmFixNoteLine(message, content);
    if (!said.includes(`\n- ${line}\n`) && !said.includes(`\n- ${filmFindingWithSlot(message)}\n`)) out.add(line);
  }
  return [...out];
}
