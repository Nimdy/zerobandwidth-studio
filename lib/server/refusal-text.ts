/**
 * WHAT A PERSON READS WHEN AN OPERATION STOPS (completion matrix P0 #18).
 *
 * A refusal this application wrote for a person is TYPED: it is an instance of one of the application's own Error
 * subclasses (PlanningError, EditSequenceCommandError, StillDirectionError, ...). Its words were written to be read, so
 * they are kept. Anything else is a failure whose text nobody wrote for a reader: a file system error naming a host path,
 * a SQLite error, a JSON or runtime TypeError, a child process's command line. That text goes to the server log, and the
 * person reads a fixed sentence instead.
 *
 * A plain `Error` is untyped even when its words were written for a person, because nothing tells it apart from one
 * that was not (Node's own file system, SQLite and zlib errors are plain `Error`s). Give such a refusal a class.
 *
 * Use this where one boundary relays the refusals of many owners (the Director conversation, the planning routes),
 * whose typed classes cannot all be named. Where a boundary's typed refusals are few and known, name them with
 * `instanceof` instead (tests/route-error-text.test.mjs).
 */

/** JavaScript's own error kinds. Node's internal errors (ERR_INVALID_ARG_TYPE, ...) subclass them. */
const RUNTIME_ERRORS: readonly (abstract new (...args: never[]) => Error)[] = [
  TypeError, SyntaxError, RangeError, ReferenceError, EvalError, URIError,
];

/** True for an instance of one of this application's own Error subclasses: a refusal written for a person. */
export function isTypedRefusal(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  if (Object.getPrototypeOf(error) === Error.prototype) return false;
  if (RUNTIME_ERRORS.some((kind) => error instanceof kind)) return false;
  if (typeof AggregateError === "function" && error instanceof AggregateError) return false;
  if (typeof DOMException === "function" && error instanceof DOMException) return false;
  /* Node's system errors (a failed open or spawn) and its coded internal errors are not the application's words. */
  const fields = error as { errno?: unknown; syscall?: unknown; code?: unknown };
  if (fields.errno !== undefined || fields.syscall !== undefined) return false;
  if (typeof fields.code === "string" && /^(?:ERR_|ABORT_ERR$)/.test(fields.code)) return false;
  return true;
}

/**
 * True for a failure whose text nobody wrote for a reader, judged more leniently than `isTypedRefusal`: a plain `Error`
 * counts as written for a reader, but JavaScript's runtime errors, Node's system, coded and child-process errors, and
 * SQLite's do not. For a boundary whose owners write their refusals as plain `Error`s (the planning passes), where
 * hiding every plain `Error` would hide the artist's refusals too. Its text can name host paths, command lines and
 * table names, so it goes to the server log, never into a stored record.
 */
export function isInternalFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  if (RUNTIME_ERRORS.some((kind) => error instanceof kind)) return true;
  if (typeof AggregateError === "function" && error instanceof AggregateError) return true;
  if (typeof DOMException === "function" && error instanceof DOMException) return true;
  const fields = error as { errno?: unknown; syscall?: unknown; code?: unknown; cmd?: unknown; spawnargs?: unknown; stderr?: unknown };
  if (fields.errno !== undefined || fields.syscall !== undefined) return true;
  if (fields.cmd !== undefined || fields.spawnargs !== undefined || fields.stderr !== undefined) return true;
  if (typeof fields.code === "string" && /^(?:ERR_|SQLITE_|ABORT_ERR$)/.test(fields.code)) return true;
  return error.name === "SqliteError";
}

/**
 * The words for a stopped operation: a typed refusal's own message, or `fallback` after the failure itself goes to
 * the server log under `context`.
 */
export function refusalText(error: unknown, fallback: string, context: string): string {
  if (isTypedRefusal(error)) return error.message;
  console.error(context, error);
  return fallback;
}
