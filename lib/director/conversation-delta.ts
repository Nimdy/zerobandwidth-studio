import type { DirectorConversationExecution, DirectorConversationMessage, DirectorConversationSnapshot } from "./conversation-types";

/*
 * THE POLL SENDS WHAT CHANGED (Director defect 6, 2026-11-27). The Director conversation is polled every five seconds
 * while a project is open, and take 7's polled reading was 2.5 MB each time (planning versions 0.98 MB, transcript
 * 0.84 MB, project 0.52 MB) although nothing had changed between most polls.
 *
 * A poll now names the reading it holds (the `x-director-held` request header, carrying the last delta's `token`) and
 * the server answers with a delta against it: the parts of the reading that are new or different, the transcript's
 * new turns when every held turn is unchanged (the whole transcript otherwise), and the observation stamps. Applying
 * the delta to the held reading gives exactly the reading the server read: the same parts, turns and values, the
 * scrubbed words and omitted evidence included, because every part is taken from that one reading. A held token the
 * server cannot match only costs bytes: every part is sent.
 *
 * The token holds content hashes, never content. It is a cache key, not an authority: nothing binds or admits from a
 * reading, and every command re-reads what it binds.
 *
 * While a command is pending the client asks for the execution only (`x-director-read: execution`), the one field it
 * shows from a poll then, and the server reads only that.
 */
export const DIRECTOR_HELD_READING_HEADER = "x-director-held";
export const DIRECTOR_READ_VIEW_HEADER = "x-director-read";

/**
 * Fields that are re-stamped on every read and say only WHEN it was read. A part is compared without them, and every
 * delta carries their current values, so a reading that only moved its clock sends a few bytes and still shows the
 * time it was read.
 */
export const DIRECTOR_READING_STAMPS: readonly { readonly part: string; readonly path: readonly string[] }[] = [
  { part: "state.retrieval", path: ["observedAt"] },
  { part: "state.retrieval", path: ["hardware", "observedAt"] },
];
export function directorReadingStampKey(stamp: { readonly part: string; readonly path: readonly string[] }): string {
  return `${stamp.part}:${stamp.path.join(".")}`;
}

export interface DirectorReadingDelta {
  readonly schema: "director-reading-delta-v1";
  /** The token naming this reading; the next poll sends it back. */
  readonly token: string;
  /** Every part of this reading, in its order: top-level fields, then `state.<field>`. The transcript is not a part. */
  readonly names: readonly string[];
  /** The parts the held reading does not hold exactly. */
  readonly parts: Readonly<Record<string, unknown>>;
  /** The held reading's first `kept` turns are current; `rows` follow them. `kept: 0` sends the whole transcript. */
  readonly messages: { readonly kept: number; readonly rows: readonly DirectorConversationMessage[] };
  /** The current value of each observation stamp present in this reading (`DIRECTOR_READING_STAMPS`). */
  readonly stamps: Readonly<Record<string, unknown>>;
}
export interface DirectorExecutionReading {
  readonly schema: "director-execution-reading-v1";
  readonly execution: DirectorConversationExecution | null;
}
export function isDirectorReadingDelta(value: unknown): value is { readonly delta: DirectorReadingDelta } {
  const delta = (value as { delta?: { schema?: unknown } } | null)?.delta;
  return !!delta && typeof delta === "object" && delta.schema === "director-reading-delta-v1";
}
export function isDirectorExecutionReading(value: unknown): value is DirectorExecutionReading {
  return !!value && typeof value === "object" && (value as { schema?: unknown }).schema === "director-execution-reading-v1";
}

type Reading = DirectorConversationSnapshot & Record<string, unknown>;
/** A part's value in a reading by its name (`question`, `state.retrieval`). */
export function directorReadingPart(reading: Reading, name: string): unknown {
  if (!name.startsWith("state.")) return reading[name];
  return (reading.state as Record<string, unknown> | undefined)?.[name.slice("state.".length)];
}
function hasPart(reading: Reading, name: string): boolean {
  if (!name.startsWith("state.")) return Object.prototype.hasOwnProperty.call(reading, name);
  const state = reading.state as Record<string, unknown> | undefined;
  return !!state && Object.prototype.hasOwnProperty.call(state, name.slice("state.".length));
}
function withStamp(value: unknown, path: readonly string[], stamp: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const [head, ...rest] = path, row = value as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(row, head)) return value;
  return { ...row, [head]: rest.length ? withStamp(row[head], rest, stamp) : stamp };
}

/**
 * The reading a delta describes, from the held reading it was computed against. Throws when the delta needs a part or
 * turn the held reading lacks; the caller then reads again without naming a held reading.
 */
export function applyDirectorReadingDelta(held: DirectorConversationSnapshot | null, delta: DirectorReadingDelta): DirectorConversationSnapshot {
  const base = held as Reading | null, kept = delta.messages.kept;
  if (!Number.isSafeInteger(kept) || kept < 0 || kept > (base?.messages.length ?? 0)) throw new Error("The poll named turns this reading does not hold.");
  const top: Record<string, unknown> = {}, state: Record<string, unknown> = {};
  for (const name of delta.names) {
    let value: unknown;
    if (Object.prototype.hasOwnProperty.call(delta.parts, name)) value = delta.parts[name];
    else if (base && hasPart(base, name)) value = directorReadingPart(base, name);
    else throw new Error("The poll named a part this reading does not hold.");
    for (const stamp of DIRECTOR_READING_STAMPS) {
      const key = directorReadingStampKey(stamp);
      if (stamp.part === name && Object.prototype.hasOwnProperty.call(delta.stamps, key)) value = withStamp(value, stamp.path, delta.stamps[key]);
    }
    if (name.startsWith("state.")) state[name.slice("state.".length)] = value; else top[name] = value;
  }
  return { ...top, messages: [...(base?.messages.slice(0, kept) ?? []), ...delta.messages.rows], state } as unknown as DirectorConversationSnapshot;
}
