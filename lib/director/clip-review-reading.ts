import "server-only";

import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { ComfyRef, Shot, ShotReview } from "@/lib/projects/types";

/** Manual take review is separate from a receipt's hash-bound human verdict. */
export interface DirectorManualClipReviewReading {
  readonly source: "shot-review";
  readonly status: "current" | "stale" | "unverified";
  readonly verdict: ShotReview["verdict"] | null;
  readonly note: string | null;
  readonly recordedAt: string | null;
  readonly clipFilename: string | null;
  readonly runId: string | null;
  readonly artifactSha256: string | null;
  readonly preferenceId: string | null;
  readonly error: string | null;
}

export interface DirectorManualClipReviewInput {
  readonly projectId: string;
  readonly shot: Pick<Shot, "id" | "clip" | "clipRunId" | "review">;
  /** Already independently bound to actual current bytes by the receipt reader. */
  readonly media: {
    readonly ref: ComfyRef;
    readonly runId: string | null;
    readonly sha256: string | null;
    readonly receiptBound: boolean;
    readonly error: string | null;
  } | null;
}

export interface DirectorClipReviewPreferenceRow {
  readonly id: string;
  readonly kind: string;
  readonly project_id: string | null;
  readonly shot_id: string | null;
  readonly event_json: string;
  readonly created_at: string;
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const timestamp = (value: unknown): number | null => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const sameRef = (left: ComfyRef, right: ComfyRef) => left.filename === right.filename
  && (left.subfolder ?? "") === (right.subfolder ?? "") && left.type === right.type;

/**
 * Join existing typed review/preference evidence, never IDs mentioned in notes.
 * A filename-only Shot review cannot vouch for a later Run reusing that name.
 */
export function projectDirectorManualClipReview(
  input: DirectorManualClipReviewInput,
  rows: readonly DirectorClipReviewPreferenceRow[],
  readError: string | null = null,
): DirectorManualClipReviewReading | null {
  const { shot, media } = input, review = shot.review;
  if (!review) return null;
  const unknown = (status: "stale" | "unverified", error: string): DirectorManualClipReviewReading => ({
    source: "shot-review", status, verdict: null, note: null,
    recordedAt: typeof review.at === "string" ? review.at : null,
    clipFilename: review.clipFilename ?? null, runId: shot.clipRunId ?? null,
    artifactSha256: null, preferenceId: null, error,
  });
  if (!shot.clip || !review.clipFilename || review.clipFilename !== shot.clip.filename) {
    return unknown("stale", "The saved manual review names a different or no longer selected clip.");
  }
  if (!input.projectId || !shot.clipRunId || !media || media.runId !== shot.clipRunId || !sameRef(media.ref, shot.clip)
    || !media.receiptBound || media.error || !media.sha256 || !/^[a-f0-9]{64}$/.test(media.sha256)) {
    return unknown("unverified", "The selected clip has no exact current project/Shot/Run/output receipt binding for this manual review.");
  }
  const reviewedAt = timestamp(review.at);
  if (reviewedAt === null || !["keep", "reshoot", "undecided"].includes(review.verdict) || typeof review.notes !== "string") {
    return unknown("unverified", "The saved manual review is not a readable current review.");
  }
  const matching = rows.filter(row => {
    if (!row.id || row.kind !== "shot-review" || row.project_id !== input.projectId || row.shot_id !== shot.id) return false;
    try {
      const event: unknown = JSON.parse(row.event_json);
      if (!object(event)) return false;
      const eventAt = timestamp(event.at);
      // The manual owner saves Shot.review first, then appends its preference.
      // An earlier event cannot corroborate a later save whose logging failed.
      return event.kind === "shot-review" && event.projectId === input.projectId && event.shotId === shot.id
        && event.clipRunId === shot.clipRunId && event.clipFilename === review.clipFilename
        && event.verdict === review.verdict && event.notes === review.notes
        && eventAt !== null && eventAt >= reviewedAt && event.at === row.created_at;
    } catch { return false; }
  }).sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id));
  if (!matching.length) return unknown("unverified", readError
    ?? "No matching structured manual-review preference was read for this exact current Run and saved review.");
  return { source: "shot-review", status: "current", verdict: review.verdict, note: review.notes,
    recordedAt: review.at, clipFilename: review.clipFilename, runId: shot.clipRunId,
    artifactSha256: media.sha256, preferenceId: matching[0].id, error: null };
}

/** Read only the existing preference ledger; GET must never initialize it. */
export function readDirectorManualClipReview(input: DirectorManualClipReviewInput): DirectorManualClipReviewReading | null {
  if (!input.shot.review) return null;
  try {
    const rows = readExistingCockpitDb(db => {
      const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'telemetry_preferences'").get();
      if (!exists) return [];
      const columns = new Set(db.prepare("PRAGMA table_info('telemetry_preferences')").all()
        .flatMap(row => object(row) && typeof row.name === "string" ? [row.name] : []));
      if (!["id", "kind", "project_id", "shot_id", "event_json", "created_at"].every(column => columns.has(column))) return [];
      return db.prepare("SELECT id, kind, project_id, shot_id, event_json, created_at FROM telemetry_preferences WHERE kind = 'shot-review' AND project_id = ? AND shot_id = ? ORDER BY created_at DESC, id DESC")
        .all(input.projectId, input.shot.id) as unknown as DirectorClipReviewPreferenceRow[];
    });
    return projectDirectorManualClipReview(input, rows ?? []);
  } catch (error) {
    return projectDirectorManualClipReview(input, [], error instanceof Error ? error.message : "The manual clip-review preference could not be read.");
  }
}
