/**
 * WHY A CALL TO A CPU READER FAILED, READ FROM ITS CAUSE, NEVER FROM ITS WRAPPER'S WORDS (2026-11-22).
 *
 * Node's fetch (undici) wraps most failures in the same `TypeError: fetch failed`, so the words say nothing about
 * whether the reader is gone or only slow. The movie review learned this first (#252, lib/qa/director-quality-review-
 * server.ts): a review was stopped with "start the VLM" advice for a reader that was up and only slow. The Lab's vision
 * call (`askVision`, lib/lab/lab-prompt-server.ts) then reported a Word test reading as "not running" while the model
 * answered: the reading's own 15-minute limit had run out while it waited in the vision gate (lib/brain/vlm-gate.ts)
 * behind seven other ladders. Both now read the cause chain here.
 *
 * WHEN THE READER IS GONE (Four Seasons take 6, 2026-11-22). The VLM died mid-prompt at 00:14 UTC and 25 of 26 review
 * passes then failed with "fetch failed", one after another, against a port nothing listened on. Shapes: undici's
 * `TypeError: fetch failed` (cause ECONNREFUSED when nothing listens, UND_ERR_SOCKET "other side closed" when the server
 * dies during the request), `TypeError: terminated` when the answer breaks off, and the brain client's `BrainError` with
 * code "not-running". A timeout, an HTTP refusal or an unreadable answer is not this.
 *
 * A READER THAT IS SLOW IS NOT GONE (Four Seasons take 7, 2026-11-22). The first pass of take 7's automatic review
 * failed after 310 s with "fetch failed", undici's wrapper for its own 300 s wait for the answer's headers
 * (`UND_ERR_HEADERS_TIMEOUT`), on a reader that was up and answering its health probe. Take 6's first pass had been
 * cut the same way at 306 s, and its second pass then answered in 46 s. So a wait that ran out, undici's or the
 * caller's own (`AbortSignal.timeout`, a DOMException named "TimeoutError"), is read before anything else.
 *
 * Client-safe: pure functions over an error value.
 */

const READER_UNREACHABLE_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_SOCKET", "UND_ERR_CLOSED", "UND_ERR_CONNECT_TIMEOUT"]);
const READER_SLOW_CODES = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT"]);

interface CauseLink { readonly code?: unknown; readonly name?: unknown; readonly message?: unknown; readonly cause?: unknown }

/** The error and its causes, outermost first, at most six deep. */
function causeChain(error: unknown): CauseLink[] {
  const chain: CauseLink[] = [];
  let current = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) {
    chain.push(current as CauseLink);
    current = (current as CauseLink).cause;
  }
  return chain;
}

/** A wait ran out: undici's own (headers, body, connect) or the caller's `AbortSignal.timeout`. */
export function readerTimedOut(error: unknown): boolean {
  return causeChain(error).some(({ code, name }) => (typeof code === "string" && READER_SLOW_CODES.has(code)) || name === "TimeoutError");
}

/** The request was stopped by its caller's signal, without a timeout: an `AbortError`. */
export function readerAborted(error: unknown): boolean {
  return !readerTimedOut(error) && causeChain(error).some(({ name }) => name === "AbortError");
}

/** The reader could not be reached, or stopped answering during the request. Never a wait that ran out. */
export function readerUnreachable(error: unknown): boolean {
  if (readerTimedOut(error)) return false;
  return causeChain(error).some(({ code, name, message }) =>
    code === "not-running"
    || (typeof code === "string" && READER_UNREACHABLE_CODES.has(code))
    || message === "fetch failed"
    || (name === "TypeError" && message === "terminated")
    || (typeof message === "string" && /\b(?:ECONNREFUSED|ECONNRESET)\b|other side closed|socket hang up/.test(message)));
}

/** Nothing listens, or the connection was reset: the reader is not running. The narrowest of the unreachable shapes. */
export function readerRefused(error: unknown): boolean {
  if (readerTimedOut(error)) return false;
  return causeChain(error).some(({ code, message }) =>
    code === "ECONNREFUSED" || code === "ECONNRESET" || (typeof message === "string" && /\b(?:ECONNREFUSED|ECONNRESET)\b/.test(message)));
}

/** The first code the cause chain names (an errno, an undici code, or a DOMException's name), for the words. */
export function readerFailureCode(error: unknown): string | null {
  for (const { code, name } of causeChain(error)) {
    if (typeof code === "string" && code) return code;
    if (name === "TimeoutError" || name === "AbortError") return name;
  }
  return null;
}
