import "server-only";

import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";

/**
 * WHERE A LAB INPUT CAME FROM (`lab_input_origins`, 2026-09-27).
 *
 * The input store (lib/lab/lab-inputs-server.ts) names every picture by its
 * own SHA-256 and knows nothing else about it. When the Lab MAKES an input
 * itself, the page must be able to say what it is: a frame saved from a take
 * ("Use this frame": which Run, which frame, at what time, from which bytes
 * of the take), or a copy of a character's adopted reference. That is this
 * table. It is evidence about an input, never a source of one: no admission
 * reads it, and a Lab request still carries only the digest.
 *
 * Reads never create or migrate the database (AGENTS invariant 6).
 */

/** A frame decoded from a Lab take by ffmpeg, from the take's own file. */
export interface LabTakeFrameOrigin {
  readonly kind: "take-frame";
  /** The Lab Run whose output the frame was decoded from. */
  readonly runId: string;
  /** Zero-based index of the decoded frame, in decode order. */
  readonly frame: number;
  /** How many frames the take has (its video packets). */
  readonly frames: number;
  /** The frame's presentation time in seconds, as ffmpeg's showinfo reported it; null when it did not. */
  readonly ptsSeconds: number | null;
  readonly fps: number;
  /** The take file's SHA-256 when the frame was decoded (its receipt's digest; checked before decoding). */
  readonly takeSha256: string;
  readonly width: number;
  readonly height: number;
  /** The take's pixel format and colour tags as ffmpeg's banner printed them, e.g. "yuv420p(tv, bt709/bt709/iec61966-2-1, progressive)". */
  readonly streamFormat: string | null;
  /** The decoder, its first version line. */
  readonly decoder: string;
  /** The exact conversion: ffmpeg's arguments after the input, and what wrote the PNG. */
  readonly conversion: string;
}

/** A copy of one of a character's own pictures (lib/projects/character-lab-picture-server.ts). */
export interface LabCharacterReferenceOrigin {
  readonly kind: "character-reference";
  readonly characterId: string;
  /** The managed view the picture is (every view since 2026-09-29; "headshot" or "front" before). */
  readonly view: "headshot" | "front" | "body" | "side" | "back" | "look";
  /** For a look: which of the character's Look Plans (2026-09-29). */
  readonly lookId?: string;
  /** Why it counts as the character's own: its identity source, a reviewed adoption of that view, or the artist's upload (hashed when listed; no record holds a digest). */
  readonly authority: "identity-source" | "reviewed-adoption" | "upload";
}

/**
 * A take's own output copied into the store by "Use as input" (`POST /api/lab/inputs {fromRunId}`, 2026-09-28).
 * The copy is the take's exact bytes (its SHA-256 is the output's), a full clip for a clip take; recorded so
 * deleting the take permanently can count who else uses the copy and remove it when nothing does
 * (lib/lab/lab-delete-server.ts), the way it counts a frame saved from the take.
 */
export interface LabTakeOutputOrigin {
  readonly kind: "take-output";
  /** The Lab Run whose output was copied. */
  readonly runId: string;
  /** The output's SHA-256 as the take's receipt records it (the copy's own digest). */
  readonly takeSha256: string;
}

export type LabInputOrigin = LabTakeFrameOrigin | LabCharacterReferenceOrigin | LabTakeOutputOrigin;

export interface LabInputOriginRow {
  readonly sha256: string;
  readonly origin: LabInputOrigin;
  readonly createdAt: string;
}

interface OriginDbRow {
  sha256: string;
  origin_key: string;
  kind: string;
  origin_json: string;
  created_at: string;
}

const SHA256 = /^[a-f0-9]{64}$/;

export function labInputOriginKey(origin: LabInputOrigin): string {
  if (origin.kind === "take-frame") return `take-frame:${origin.runId}:${origin.frame}:${origin.takeSha256}:${origin.conversion}`;
  if (origin.kind === "take-output") return `take-output:${origin.runId}:${origin.takeSha256}`;
  return `character-reference:${origin.characterId}:${origin.view}${origin.lookId ? `:${origin.lookId}` : ""}:${origin.authority}`;
}

function rowToOrigin(row: OriginDbRow): LabInputOriginRow | null {
  try {
    const origin = JSON.parse(row.origin_json) as LabInputOrigin;
    if (!origin || typeof origin !== "object" || origin.kind !== row.kind) return null;
    return Object.freeze({ sha256: row.sha256, origin: Object.freeze(origin), createdAt: row.created_at });
  } catch {
    return null;
  }
}

function missingTable(error: unknown): boolean {
  return error instanceof Error && /no such table/i.test(error.message);
}

/** Record an origin for stored bytes; the same (bytes, origin) twice is one row. */
export function recordLabInputOrigin(sha256: string, origin: LabInputOrigin, at: string = new Date().toISOString()): LabInputOriginRow {
  if (!SHA256.test(sha256)) throw new Error("An origin is recorded against an input's SHA-256.");
  cockpitDb().prepare(
    `INSERT OR IGNORE INTO lab_input_origins (sha256, origin_key, kind, origin_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(sha256, labInputOriginKey(origin), origin.kind, JSON.stringify(origin), at);
  return Object.freeze({ sha256, origin, createdAt: at });
}

/** The recorded origins of one input, newest first. A read. */
export function readLabInputOrigins(sha256: string): readonly LabInputOriginRow[] {
  if (!SHA256.test(sha256)) return Object.freeze([]);
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT * FROM lab_input_origins WHERE sha256 = ? ORDER BY created_at DESC, rowid DESC",
    ).all(sha256)) ?? [];
    return Object.freeze((rows as OriginDbRow[]).map(rowToOrigin).filter((row): row is LabInputOriginRow => row !== null));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}

/** The newest recorded inputs of one kind (the saved frames, say), newest first. A read. */
export function listLabInputOrigins(kind: LabInputOrigin["kind"], limit = 40): readonly LabInputOriginRow[] {
  const bounded = Math.max(1, Math.min(200, Math.floor(limit)));
  try {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT * FROM lab_input_origins WHERE kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    ).all(kind, bounded)) ?? [];
    return Object.freeze((rows as OriginDbRow[]).map(rowToOrigin).filter((row): row is LabInputOriginRow => row !== null));
  } catch (error) {
    if (missingTable(error)) return Object.freeze([]);
    throw error;
  }
}
