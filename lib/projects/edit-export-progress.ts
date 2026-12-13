import "server-only";
import { editExportProgress, type EditExportProgress, type EditMasterRunning } from "./edit-export";

/**
 * THE COUNTERS BEHIND "HOW FAR" (2026-11-19). A master of take 2 of Four Seasons ran 55 minutes behind a spinner and
 * "Nothing written yet". The render now reports what it is doing as it does it, into one of these counters, and the
 * export panel reads them through the exports reading (`editExportReading`): takes checked before writing, frames
 * ffmpeg has written, then the written file being checked. In this process only, like the export gate; nothing is
 * stored, and a restart forgets a master that the restart itself stopped.
 */
export class EditExportProgressCounter {
  readonly startedMs: number;
  private stage: EditExportProgress["stage"] | null = null;
  private done = 0;
  private total = 0;
  private writingStartedMs: number | null = null;
  constructor(nowMs = Date.now()) { this.startedMs = nowMs; }
  /** `count` more take checks are coming before ffmpeg starts. */
  expectChecks(count: number): void { if (this.stage === null || this.stage === "checking") { this.stage = "checking"; this.total += count; } }
  /** One take re-hashed and decoded whole. */
  checked(): void { if (this.stage === "checking") this.done = Math.min(this.total, this.done + 1); }
  /** ffmpeg has started and will write `frames` frames. */
  writing(frames: number, nowMs = Date.now()): void { this.stage = "writing"; this.done = 0; this.total = frames; this.writingStartedMs = nowMs; }
  /** ffmpeg says it has written `frames`. */
  wrote(frames: number): void { if (this.stage === "writing" && Number.isFinite(frames)) this.done = Math.max(this.done, Math.min(this.total, frames)); }
  /** ffmpeg has finished; the file is being hashed and checked. */
  finishing(): void { if (this.stage === "writing") this.stage = "finishing"; }
  /** Where it stands now, or null before anything was reported. */
  read(nowMs = Date.now()): EditExportProgress | null {
    return this.stage === null ? null : editExportProgress({ stage: this.stage, done: this.done, total: this.total, startedMs: this.startedMs, writingStartedMs: this.writingStartedMs, nowMs });
  }
}

/** Reads ffmpeg's `-progress` output (key=value lines, a block every half second) and passes each `frame=` on. */
export function editFfmpegProgressReader(onFrames: (frames: number) => void): (chunk: Buffer | string) => void {
  let pending = "";
  return chunk => {
    pending += chunk.toString();
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const match = /^frame=\s*(\d+)\s*$/.exec(line.trim());
      if (match) onFrames(Number(match[1]));
    }
  };
}

/* ─────────────────────────────── the masters being written ─────────────────────────────── */

interface MasterRow { readonly projectId: string; readonly entryId: string; readonly startedAt: string; readonly counter: EditExportProgressCounter }
const MASTERS = Symbol.for("zb.edit.master.running");
function masters(): Set<MasterRow> {
  const holder = globalThis as unknown as Record<symbol, Set<MasterRow> | undefined>;
  holder[MASTERS] ??= new Set();
  return holder[MASTERS]!;
}
/** Test seam. */
export function resetEditMasterRunning(): void { masters().clear(); }
/** A master press for `entryId` has begun; `end` it whatever happens. */
export function beginEditMaster(projectId: string, entryId: string, nowMs = Date.now()): { readonly counter: EditExportProgressCounter; end(): void } {
  const row: MasterRow = { projectId, entryId, startedAt: new Date(nowMs).toISOString(), counter: new EditExportProgressCounter(nowMs) };
  masters().add(row);
  return { counter: row.counter, end: () => { masters().delete(row); } };
}
/** The newest master being written for this project, and how far it has got. */
export function editMasterRunning(projectId: string, nowMs = Date.now()): EditMasterRunning | null {
  const row = [...masters()].filter(entry => entry.projectId === projectId).at(-1);
  if (!row) return null;
  return { entryId: row.entryId, startedAt: row.startedAt,
    progress: row.counter.read(nowMs) ?? editExportProgress({ stage: "checking", done: 0, total: 0, startedMs: row.counter.startedMs, writingStartedMs: null, nowMs }) };
}
