import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  DIRECTIONS_PROGRESS_STEPS,
  type DirectionsProgressStepId,
  type DirectionsProgressStepV1,
  type DirectionsProgressV1,
} from "@/lib/projects/directions";

/*
 * WRITING DIRECTION A / B / C, AS IT HAPPENS (owner, 2026-09-15: "status
 * windows on each block like we do with the other rendering, we cannot leave
 * the user guessing"). The pass is four long brain calls, about thirteen
 * minutes on the DGX Spark's CPU brain, and a room pass writes its record only
 * when it finishes. This checkpoint is what a status window reads meanwhile:
 * which call is running, its attempt, the pieces of answer streamed so far,
 * and when each started and finished. It lives in cockpit_kv so a reloaded
 * page, and every Next instance, reads the same one.
 *
 * It is also the pass's single flight: a second write is refused while one is
 * writing. A writer that stopped beating (its server was restarted) is lost,
 * not writing, so it never holds the project forever.
 */

/** The writer beats while alive; this long without a beat means its server went away. */
export const DIRECTIONS_PROGRESS_STALE_MS = 90_000;
const BEAT_MS = 15_000;
const PIECES_WRITE_MS = 2_000;

export function directionsProgressKey(projectId: string): string {
  return `directions-progress:${projectId}`;
}

export function readDirectionsProgress(projectId: string, now = Date.now()): DirectionsProgressV1 | null {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(directionsProgressKey(projectId)) as { value: string } | undefined;
  if (!row) return null;
  let progress: DirectionsProgressV1;
  try {
    progress = JSON.parse(row.value) as DirectionsProgressV1;
  } catch {
    return null;
  }
  if (progress.status === "writing" && now - Date.parse(progress.updatedAt) > DIRECTIONS_PROGRESS_STALE_MS) {
    return { ...progress, status: "lost", error: "The writer stopped answering (its server was restarted). Nothing was saved; write them again." };
  }
  return progress;
}

export class DirectionsWritingError extends Error {
  readonly progress: DirectionsProgressV1;
  constructor(progress: DirectionsProgressV1) {
    super("The Director is already writing Direction A, B and C for this piece. Wait for it; the status shows each call.");
    this.name = "DirectionsWritingError";
    this.progress = progress;
  }
}

export interface DirectionsProgressTracker {
  /** A call starts (or starts again on attempt 2). */
  step(id: DirectionsProgressStepId, attempt: number): void;
  /** Streamed pieces for the running call; written at most every two seconds. */
  pieces(id: DirectionsProgressStepId, pieces: number): void;
  finishStep(id: DirectionsProgressStepId): void;
  finish(outcome: { readonly status: "done" } | { readonly status: "failed"; readonly error: string }): void;
}

/**
 * Claim the project's directions pass, atomically: refused while another
 * writer is writing and beating. The claim beats until finish.
 */
export function beginDirectionsProgress(projectId: string, clock: () => number = Date.now): DirectionsProgressTracker {
  const key = directionsProgressKey(projectId);
  const at = () => new Date(clock()).toISOString();
  const startedAt = at();
  let state: DirectionsProgressV1 = {
    version: 1,
    projectId,
    status: "writing",
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    steps: DIRECTIONS_PROGRESS_STEPS.map((id) => ({ id, status: "waiting", attempt: 0, pieces: 0, startedAt: null, finishedAt: null })),
    error: null,
  };
  const staleBefore = new Date(clock() - DIRECTIONS_PROGRESS_STALE_MS).toISOString();
  const claimed = cockpitDb()
    .prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
       WHERE json_extract(cockpit_kv.value, '$.status') <> 'writing'
          OR json_extract(cockpit_kv.value, '$.updatedAt') < ?`,
    )
    .run(key, JSON.stringify(state), startedAt, staleBefore);
  if (claimed.changes === 0) {
    const current = readDirectionsProgress(projectId, clock());
    throw new DirectionsWritingError(current ?? state);
  }

  let finished = false;
  let lastPiecesWrite = 0;
  const write = () => {
    state = { ...state, updatedAt: at() };
    try {
      cockpitDb().prepare("UPDATE cockpit_kv SET value = ?, updated_at = ? WHERE key = ?").run(JSON.stringify(state), state.updatedAt, key);
    } catch {
      /* a status window never breaks the pass */
    }
  };
  const patch = (id: DirectionsProgressStepId, change: Partial<DirectionsProgressStepV1>) => {
    state = { ...state, steps: state.steps.map((step) => (step.id === id ? { ...step, ...change } : step)) };
  };
  const beat = setInterval(() => { if (!finished) write(); }, BEAT_MS);
  beat.unref?.();

  return {
    step(id, attempt) {
      patch(id, { status: "writing", attempt, pieces: 0, ...(attempt === 1 ? { startedAt: at() } : {}), finishedAt: null });
      /* A call's first pieces are written at once: the window turns from reading to writing without waiting. */
      lastPiecesWrite = 0;
      write();
    },
    pieces(id, pieces) {
      const before = state.steps.find((step) => step.id === id)?.pieces ?? 0;
      patch(id, { pieces });
      if (pieces === before || (lastPiecesWrite !== 0 && clock() - lastPiecesWrite < PIECES_WRITE_MS)) return;
      lastPiecesWrite = clock();
      write();
    },
    finishStep(id) {
      patch(id, { status: "done", finishedAt: at() });
      write();
    },
    finish(outcome) {
      if (finished) return;
      finished = true;
      clearInterval(beat);
      const finishedAt = at();
      state = {
        ...state,
        status: outcome.status,
        finishedAt,
        error: outcome.status === "failed" ? outcome.error : null,
        steps: state.steps.map((step) => (step.status === "writing" ? { ...step, status: outcome.status === "done" ? "done" : "failed", finishedAt } : step)),
      };
      write();
    },
  };
}
