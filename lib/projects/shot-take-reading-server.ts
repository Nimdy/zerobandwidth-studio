import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import { readTake, type TakeVerdict } from "@/lib/studio/kernel/verdict";

/**
 * ONE SHOT'S LATEST TAKE, read against the controls measured on this machine.
 *
 * The numbers have always been in the receipts; nothing surfaced them where a
 * producer works. `/studio/takes` did, on its own page, and that page was
 * deleted on 2026-08-25 as a separate door onto data the producer needs while
 * looking at the shot itself. This is the same reader narrowed to one shot.
 *
 * The judgement is NOT made here. `readTake` owns the thresholds and their
 * measured controls (stranger floor 0.343, same-prompt-different-seed 0.487,
 * the 82-pixel judgeable-face floor), so the panel cannot invent a number and
 * cannot disagree with the rule the rest of the project is measured by.
 *
 * Composition gates identity, deliberately: a tiny face is unjudgeable, not a
 * low score. Face similarity has misread FRAMING six times on this project.
 */
interface MeasurementEntry {
  name?: string;
  value?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Pull one named measurement's `value` object out of a measurements payload. */
function profile(entries: readonly MeasurementEntry[], name: string): Record<string, unknown> {
  const hit = entries.find((entry) => entry?.name === name);
  return asRecord(hit?.value);
}

interface Row {
  run_id: string;
  link: string;
  payload_json: string;
  recorded_at: string;
  shot_id: string | null;
  project_id: string | null;
  shot_label: string | null;
  template_id: string | null;
}

/**
 * Read the most recent takes, newest first.
 *
 * Only runs that actually produced an output artifact are returned: a job that
 * failed before writing bytes has nothing to judge, and listing it beside real
 * takes would make the wall of work look worse than it is.
 */

export interface ShotTakeReading {
  readonly runId: string;
  readonly verdict: TakeVerdict;
  readonly durationSeconds: number | null;
}

/**
 * The most recent judged take for one Shot, or null when nothing has rendered.
 *
 * Returns null rather than an "unmeasured" verdict for a Shot with no take at
 * all: the panel has nothing to say there, and saying "not measured" about a
 * clip that does not exist is noise.
 */
export function readShotTake(
  shotId: string,
  /*
   * THE RUN THAT PRODUCED THE CLIP ON SCREEN -- `shot.clipRunId`.
   *
   * Added 2026-08-30, and both halves of the bug it fixes were live:
   *
   * 1. A RESTORED TAKE WAS JUDGED BY THE ONE IT REPLACED. `restoreShotTake`
   *    moves `clip`, `clipRunId` and `output` together through
   *    `activeClipPatch`, precisely so downstream readers follow -- and this
   *    reader took the newest video output for the shot instead. Simulated
   *    against the live receipts with a second run inserted into a COPY of
   *    cockpit.db: the panel printed "bad / Identity failed: reshoot", on an
   *    anchorLast of 0.12 belonging to the discarded reshoot, over a restored
   *    clip whose own run measured anchorLast 0.6346 and "Clears every control".
   *    The two runs were different lengths, so the duration was wrong too.
   *
   * 2. MEASUREMENTS BLED BETWEEN RUNS even with no restore at all. `merged`
   *    accumulated every measurement event for every run of the shot, so during
   *    the window where a fresh reshoot has written only its duration -- live
   *    rows 3441 and 3442 sit 20s apart -- identity, composition and motion fell
   *    through to the PREVIOUS take. The panel reported a face height, a motion
   *    profile and a frame count for a take nothing had measured, and because
   *    the verdict reads settled, the shot-card poll stopped retrying and never
   *    corrected it.
   *
   * `clip-provenance.ts` already names this class of failure in its own comment:
   * "A take swap that changes only `clip` leaves downstream readers pointing at
   * evidence for a different artifact."
   *
   * Null means "whatever ran last", which is the honest answer for a Shot that
   * has never had a take swapped and is what a caller with no clipRunId can
   * truthfully ask for.
   */
  clipRunId?: string | null,
): ShotTakeReading | null {
  const scoped = typeof clipRunId === "string" && clipRunId.length > 0 ? clipRunId : null;
  const rows = cockpitDb()
    .prepare(
      `SELECT e.run_id, e.link, e.payload_json, e.recorded_at
         FROM generation_receipt_events e
         LEFT JOIN telemetry_render_attempts a ON a.job_id = e.run_id
        WHERE a.shot_id = ? AND e.link IN ('output-artifact', 'measurements')
          ${scoped ? "AND e.run_id = ?" : ""}
        ORDER BY e.sequence DESC`,
    )
    .all(...(scoped ? [shotId, scoped] : [shotId])) as {
      run_id: string; link: string; payload_json: string; recorded_at: string;
    }[];

  let runId: string | null = null;
  let durationSeconds: number | null = null;
  /*
   * MERGE measurement events, never replace. A run carries FOUR of them and
   * different instruments write into different ones; taking the last processed
   * handed every take the media probe's duration and dropped identity,
   * composition and motion entirely. That bug made 50 takes read "unmeasured"
   * while the readings sat one event away.
   */
  const merged: Record<string, unknown>[] = [];

  /*
   * FIND THE RUN FIRST, THEN MERGE ONLY ITS EVENTS.
   *
   * This used to merge in one pass, pushing every measurement it saw while
   * separately picking the newest video output as `runId` -- so on an unscoped
   * read the measurements came from whichever runs happened to carry them and
   * the id came from the newest. The two could describe different takes, and did.
   *
   * Two passes instead. When `clipRunId` was supplied the SQL has already
   * narrowed to it and this changes nothing; when it was not, the reading is at
   * least internally consistent -- every number belongs to the run it names.
   */
  for (const row of rows) {
    if (row.link !== "output-artifact") continue;
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      continue;
    }
    // A keyframe is judged with its shot, not as a take.
    if (asRecord(payload).mediaKind !== "video") continue;
    runId = row.run_id; // Ordered by sequence DESC, so the first is the latest.
    break;
  }
  if (!runId) return null;

  for (const row of rows) {
    if (row.link !== "measurements" || row.run_id !== runId) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      continue;
    }
    if (payload === null) continue;
    const entries = asRecord(payload).measurements;
    if (Array.isArray(entries)) merged.push(...(entries as Record<string, unknown>[]));
  }

  const entries = merged as MeasurementEntry[];
  const identity = profile(entries, "identityProfile");
  const composition = profile(entries, "compositionProfile");
  const motion = profile(entries, "motionProfile");
  durationSeconds = num(entries.find((e) => e?.name === "durationSeconds")?.value);

  return {
    runId,
    durationSeconds,
    verdict: readTake({
      identityAnchorLast: num(identity.anchorLast),
      // The opening frame, so a directed head turn is not read as a stranger.
      identityAnchorFirst: num(identity.anchorFirst),
      identitySelf: num(identity.selfFirstLast),
      medianFaceHeightFrac: num(composition.medianFaceHeightFrac),
      // The RENDERED height, so the verdict judges a face in PIXELS rather than
      // as a fraction of a frame whose size can now change. It lives on
      // motionProfile because that is the profile the decoder writes.
      frameHeight: num(motion.height),
      motionMean: num(motion.motionMean),
      deadSeconds: num(motion.deadSeconds),
      // Identity is expected only where the instrument found the character's own
      // reference to compare against.
      expectsCast: identity.anchorFaceFound === true,
    }),
  };
}
