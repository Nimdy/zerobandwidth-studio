import "server-only";
import { createHash } from "node:crypto";
import { DIRECTOR_READING_STAMPS, directorReadingPart, directorReadingStampKey, type DirectorReadingDelta } from "./conversation-delta";
import type { DirectorConversationSnapshot } from "./conversation-types";

/* The server half of `conversation-delta.ts`: what the held reading lacks, decided by content hashes only. */
const TOKEN = /^d1~(\d{1,6})~([0-9a-f]{16})~((?:[0-9a-f]{16}(?:\.[0-9a-f]{16})*)?)$/;
const STAMP = "\u0000observation-stamp";
const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

function withoutStamp(value: unknown, path: readonly string[]): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const [head, ...rest] = path, row = value as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(row, head)) return value;
  return { ...row, [head]: rest.length ? withoutStamp(row[head], rest) : STAMP };
}
/** A part's hash, over its name and its value with each observation stamp replaced by a marker (its presence counts). */
function partHash(name: string, value: unknown): string {
  let compared = value;
  for (const stamp of DIRECTOR_READING_STAMPS) if (stamp.part === name) compared = withoutStamp(compared, stamp.path);
  return sha(`${name}\u0000${JSON.stringify(compared)}`);
}
const prefixHash = (hashes: readonly string[], count: number) => sha(hashes.slice(0, count).join("."));

/** The delta from the reading `held` names to `reading`. An absent, malformed or unknown token sends every part. */
export function directorReadingDelta(reading: DirectorConversationSnapshot, held: string | null): DirectorReadingDelta {
  const row = reading as DirectorConversationSnapshot & Record<string, unknown>;
  const names = [...Object.keys(row).filter(key => key !== "messages" && key !== "state" && row[key] !== undefined),
    ...Object.keys(reading.state ?? {}).filter(key => (reading.state as Record<string, unknown>)[key] !== undefined).map(key => `state.${key}`)];
  const hashes = names.map(name => partHash(name, directorReadingPart(row, name)));
  const turns = reading.messages.map(message => sha(JSON.stringify(message)));
  const parsed = held && held.length <= 4096 ? TOKEN.exec(held) : null;
  const heldParts = new Set(parsed?.[3] ? parsed[3].split(".") : []);
  const heldTurns = parsed ? Number(parsed[1]) : 0;
  const kept = parsed && heldTurns <= turns.length && prefixHash(turns, heldTurns) === parsed[2] ? heldTurns : 0;
  const parts: Record<string, unknown> = {};
  names.forEach((name, index) => { if (!heldParts.has(hashes[index])) parts[name] = directorReadingPart(row, name); });
  const stamps: Record<string, unknown> = {};
  for (const stamp of DIRECTOR_READING_STAMPS) {
    let value: unknown = directorReadingPart(row, stamp.part), present = true;
    for (const key of stamp.path) {
      if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) { present = false; break; }
      value = (value as Record<string, unknown>)[key];
    }
    if (present) stamps[directorReadingStampKey(stamp)] = value;
  }
  return { schema: "director-reading-delta-v1", token: `d1~${turns.length}~${prefixHash(turns, turns.length)}~${hashes.join(".")}`,
    names, parts, messages: { kept, rows: reading.messages.slice(kept) }, stamps };
}
