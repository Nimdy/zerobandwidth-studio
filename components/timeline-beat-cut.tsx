"use client";
import { useRef, useState } from "react";
import { Button, Select } from "@/components/ui/primitives";
import { projectSongBeatSource } from "@/lib/projects/project-song";
import type { Project } from "@/lib/projects/types";

interface BeatCutRow {
  shotId: string;
  label: string;
  fromSeconds: number | null;
  toStart: number;
  toEnd: number;
  durationSeconds: number;
  movedBySeconds: number | null;
}

interface BeatCutPreview {
  songName: string;
  bpm: number;
  everyNBeats: number;
  plan: { ok: true; endsAt: number } | { ok: false; reason: string };
  rows: BeatCutRow[];
  undo: string;
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/**
 * SNAP THE CUT TO THE BEAT — preview first, always.
 *
 * Applying rewrites every shot's index, audio range and take length, and the
 * take length reaches the hashed keyframe snapshot and the export. So the
 * producer reads the seconds before anything moves, the way the DP's changes
 * and the still directions are previewed before they are accepted.
 *
 * The undo line is the server's own sentence rather than one written here: the
 * order comes back and the timing does not, and a control that implied
 * otherwise would be the worst thing on this panel.
 */
export function TimelineBeatCut({ project, onProjectUpdated }: {
  project: Project; onProjectUpdated: (project: Project) => void;
}) {
  const [everyNBeats, setEveryNBeats] = useState(1);
  const [preview, setPreview] = useState<BeatCutPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const song = project.song;
  if (!song) return null;
  /*
   * ASK THE QUESTION THE SERVER ASKS, WHICH IS "ARE THERE BEATS?".
   *
   * This gated on the TYPED grid, and `beat-cut-server.ts` was corrected on
   * 2026-09-22 to accept either source ("the question is the one the planner
   * actually asks: are there beats?"). The panel kept the older question, so a
   * project whose beats were MEASURED -- the accurate source, and the one the
   * measure panel directly above recommends -- rendered one grey sentence and no
   * controls at all. No Preview, no Snap, no divisor. The whole measured lane
   * was admissible, planned, tested and unreachable from the cockpit.
   *
   * Found by auditing the wiring on 2026-09-23, not by any test: the server's
   * guard and the panel's guard were both individually correct and asked
   * different questions, which is exactly the shape that made the still picker
   * promise klein (§8bv).
   *
   * And it happened AGAIN the day a third source arrived (2026-09-24): with
   * the song read and `beatSource: "reading"`, the server cut on the reading's
   * beats while this panel still asked "a typed grid or measured beats?" and
   * showed no controls. So the panel now asks the server's own function —
   * `projectSongBeatSource` is what `projectBeatTimes` uses — rather than a
   * copy of its question that the next source would outdate again.
   */
  if (projectSongBeatSource(song) === null) {
    return <p className="text-xs text-muted">
      Measure the beats above, choose the song reading's beats, or save a beat grid, to snap the cut to them.
    </p>;
  }

  /*
   * Two calls rather than one with a conditional init. `scan-ui-api-calls`
   * resolves a request's METHOD statically and cannot see through a ternary,
   * so the one-call version was reported unresolved — correctly, because a
   * reader could not tell either. Splitting them is the honest fix; suppressing
   * the scanner would not be.
   */
  async function guard(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The cut could not be snapped."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function loadPreview() {
    await guard(async () => {
      const response = await fetch(
        `/api/projects/${project.id}/beat-cut?everyNBeats=${everyNBeats}`,
        { method: "GET", cache: "no-store" },
      );
      const body = await response.json();
      if (!response.ok) { setError(body?.error ?? "The cut could not be previewed."); return; }
      setPreview(body as BeatCutPreview);
    });
  }

  async function applyCut() {
    await guard(async () => {
      const response = await fetch(`/api/projects/${project.id}/beat-cut`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ everyNBeats }),
      });
      const body = await response.json();
      if (!response.ok) { setError(body?.error ?? "The cut could not be snapped."); return; }
      onProjectUpdated(body as Project);
      setPreview(null);
    });
  }

  return <section aria-label="Snap the cut to the beat" className="space-y-2 rounded-lg border border-line p-3 text-xs">
    <p className="font-semibold">Snap the cut to the beat</p>
    <p className="text-muted">
      Every shot keeps roughly the length you gave it and every cut lands on a beat of
      “{song.name}”. The model does not cut to music on its own — this is the edit doing it.
    </p>
    {/*
      * Measured, not styling (MEASURED_REFERENCE 8bt). A clip can only be 8k+1
      * frames, so every cut this can reach sits on a 1/3-second lattice and a
      * beat rarely coincides with one. A coarser divisor does not lengthen the
      * shots — it just gives the planner fewer beats to aim at, and the cuts
      * land further off: 50.6 ms worst on every beat, 144.3 ms on bar lines.
      * A producer choosing "a bar" because it sounds more musical is choosing
      * to be three frames out, and should be told so rather than find out.
      */}
    <p className="text-muted">
      Cutting on <strong>every beat</strong> lands closest — within about 50 ms at worst. Coarser
      choices are musical rather than accurate: on bar lines a cut can sit 144 ms from the beat,
      because a clip can only be certain lengths and the shots stay the length you asked for either way.
    </p>
    <div className="flex flex-wrap items-end gap-2">
      <label>Cut every
        <Select
          size="sm" inline className="ml-1"
          aria-label="Cut every N beats"
          value={everyNBeats}
          disabled={busy}
          onChange={(event) => { setEveryNBeats(Number(event.target.value)); setPreview(null); }}
        >
          <option value={1}>beat (lands closest)</option>
          <option value={2}>2 beats</option>
          <option value={4}>4 beats (a bar)</option>
          <option value={8}>8 beats (2 bars)</option>
        </Select>
      </label>
      <Button disabled={busy} onClick={loadPreview}>Preview</Button>
      {preview?.plan.ok && (
        <Button disabled={busy} onClick={applyCut}>Snap {preview.rows.length} cuts</Button>
      )}
    </div>

    {preview && !preview.plan.ok && (
      <p role="alert" className="text-danger">{preview.plan.reason}</p>
    )}

    {preview?.plan.ok && <>
      <table className="w-full text-left">
        <thead className="text-muted"><tr>
          <th className="py-1">Shot</th><th>Lands at</th><th>Length</th><th>Moves by</th>
        </tr></thead>
        <tbody>
          {preview.rows.map((row) => (
            <tr key={row.shotId} className="border-t border-line/60">
              <td className="py-1">{row.label}</td>
              <td>{clock(row.toStart)} – {clock(row.toEnd)}</td>
              <td>{row.durationSeconds}s</td>
              <td className={row.movedBySeconds ? "text-accent" : "text-muted"}>
                {row.movedBySeconds === null ? "—" : `${row.movedBySeconds > 0 ? "+" : ""}${row.movedBySeconds}s`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted">
        The cut runs {clock(preview.plan.endsAt)} of {clock(song.durationSeconds)} at {preview.bpm} BPM.
      </p>
      <p className="text-muted">{preview.undo}</p>
    </>}

    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
