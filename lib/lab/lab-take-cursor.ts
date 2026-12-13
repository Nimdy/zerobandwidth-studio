import { createHash } from "node:crypto";

/**
 * THE TAKE BROWSER'S PAGE CURSOR (pure; the server's).
 *
 * The listing is ordered by (created_at, run_id), newest first (oldest first
 * for `sort:old`). run_id is the primary key, so the order is total, and the
 * next page is the row-value comparison `(lab.created_at, lab.run_id) < (?, ?)`.
 * The old `before=<createdAt>` skipped every row sharing the last row's instant:
 * 50 rows over 3 equal timestamps in pages of 7 came back as 21 (re-checked
 * 2026-09-28), and a multi-seed admission can land its seeds on one instant.
 *
 * A cursor names its query: `h` is the first 12 hex characters of a SHA-256 over
 * everything that decides the rows (the canonical q and lock, the scope, the
 * [from, to) section and the legacy filters). A cursor presented with another
 * query, section or order is refused as `cursor-mismatch`, never quietly
 * applied to rows it does not belong to.
 */

export type LabTakeCursorOrder = "new" | "old";

export interface LabTakeCursor {
  readonly v: 1;
  readonly o: LabTakeCursorOrder;
  /** The last row's created_at and run_id. */
  readonly c: string;
  readonly r: string;
  /** The query hash. */
  readonly h: string;
}

export interface LabTakeQueryIdentity {
  readonly q: string;
  readonly lock: string;
  readonly scope: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly legacy: Readonly<Record<string, string | boolean | null>>;
}

export function labTakeQueryHash(identity: LabTakeQueryIdentity): string {
  const legacy = Object.keys(identity.legacy).sort().map((key) => [key, identity.legacy[key] ?? null]);
  const text = JSON.stringify([identity.q, identity.lock, identity.scope, identity.from, identity.to, legacy]);
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export function encodeLabTakeCursor(cursor: Omit<LabTakeCursor, "v">): string {
  return Buffer.from(JSON.stringify({ v: 1, o: cursor.o, c: cursor.c, r: cursor.r, h: cursor.h }), "utf8").toString("base64url");
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A cursor's fields, or null for anything that is not one of ours. */
export function decodeLabTakeCursor(text: string | null | undefined): LabTakeCursor | null {
  if (typeof text !== "string" || text.length === 0 || text.length > 400 || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const value = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Partial<LabTakeCursor>;
    if (value?.v !== 1 || (value.o !== "new" && value.o !== "old")) return null;
    if (typeof value.c !== "string" || !Number.isFinite(Date.parse(value.c))) return null;
    if (typeof value.r !== "string" || !RUN_ID.test(value.r)) return null;
    if (typeof value.h !== "string" || !/^[0-9a-f]{12}$/.test(value.h)) return null;
    return { v: 1, o: value.o, c: value.c, r: value.r, h: value.h };
  } catch {
    return null;
  }
}
