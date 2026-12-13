/**
 * A DIRECTOR CONVERSATION REQUEST READ WITHOUT PROVISIONAL TEXT (S1 delivery, ported from S1′ 355307e8/ae2f5e6e; design:
 * docs/DIRECTOR_FOUNDATION.md "Delivery"). While a model writes, the request's execution record is progress only: phases
 * and counts, and `answerPreview` is always "". A record written before that rule may still carry the words an answer had
 * before its checks ran, in its execution, in an earlier attempt's archive, in a stored response or in a trace event's meta.
 * Stored rows are never rewritten for it; every reader passes what it read through here, so none of those words reaches a
 * client. The raw answer stays only in the turn's Room Pass record, the existing audit record. Pure; it imports nothing.
 */

/** Whether stored JSON carries any provisional text at all: only such records are worth walking. */
export function directorCarriesProvisionalText(json: string | null | undefined): boolean {
  return !!json && /"answerPreview":"(?!")/.test(json);
}

/**
 * A copy of `value` in which every conversation execution (an object with a string `answerPreview` and a string
 * `requestLedgerId`, wherever it sits) reads with an empty `answerPreview`. Anything else is returned as it was.
 * A planning pass's progress (`answerPreview` beside no `requestLedgerId`) is the planner's and is not touched.
 */
export function directorWithoutProvisionalText<T>(value: T, depth = 0): T {
  if (depth > 16 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(row => directorWithoutProvisionalText(row, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, row] of Object.entries(value)) out[key] = directorWithoutProvisionalText(row, depth + 1);
  if (typeof out.answerPreview === "string" && typeof out.requestLedgerId === "string") out.answerPreview = "";
  return out as T;
}

/** Parsed stored JSON, read without provisional text (cheap when it carries none). */
export function directorReadWithoutProvisionalText<T>(json: string | null | undefined, parsed: T): T {
  return directorCarriesProvisionalText(json) ? directorWithoutProvisionalText(parsed) : parsed;
}
