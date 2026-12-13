"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import type { Project } from "@/lib/projects/types";

interface Measurement {
  bpm: number;
  steady: boolean;
  beatCount: number;
  confidence: number;
  constantGridWorstErrorSeconds: number;
  trackedFrom: string;
  typeableOffsetSeconds?: number | null;
  tempo: { start: number; end: number; min: number; max: number; spread: number };
  alternates: { bpm: number; label: string }[];
  verdict: string;
}

/**
 * MEASURE THE BEATS OFF THE SONG.
 *
 * This sits beside the manual grid rather than replacing it, because the two
 * answer different questions. The manual grid is the artist's own tempo. This
 * is what the file actually does — and for most of the radio shelf those are
 * not the same thing, because most of the shelf has no single tempo to type.
 *
 * The panel leads with the VERDICT rather than the BPM, since the BPM is the
 * least useful number here: a song measured at 126.05 that ran 124.5 to 129.0
 * has a tempo you cannot type, and being told "126.05" without being told that
 * is worse than being told nothing. Reality Bends is exactly that song.
 *
 * `constantGridWorstErrorSeconds` is shown in milliseconds against a frame,
 * because the artist's real question is "can I just type a number instead", and
 * that is the number that answers it.
 */
export function TimelineBeatMeasure({ project, onProjectUpdated }: {
  project: Project; onProjectUpdated: (project: Project) => void;
}) {
  const [result, setResult] = useState<Measurement | null>(null);
  const [stem, setStem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const song = project.song;
  /* No song: the Edit stage's one empty-state card says what attaching one opens (2026-09-27). */
  if (!song) return null;
  const stored = song.measuredBeats;

  async function guard(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The beats could not be measured."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  /*
   * Two calls rather than one with a conditional method. `scan-ui-api-calls`
   * resolves a request's METHOD statically and cannot see through a ternary —
   * the same reason `timeline-beat-cut` splits its two.
   */
  async function measure() {
    await guard(async () => {
      const response = await fetch(`/api/projects/${project.id}/song/beats?stem=${stem ? "1" : "0"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await response.json();
      if (!response.ok) { setError(body?.error ?? "The beats could not be measured."); return; }
      setResult(body.measurement as Measurement);
      onProjectUpdated(body.project as Project);
    });
  }

  async function clear() {
    await guard(async () => {
      const response = await fetch(`/api/projects/${project.id}/song/beats`, { method: "DELETE" });
      const body = await response.json();
      if (!response.ok) { setError(body?.error ?? "The measurement could not be cleared."); return; }
      setResult(null);
      onProjectUpdated(body.project as Project);
    });
  }

  const shown = result ?? (stored && {
    bpm: stored.bpm, steady: stored.steady, beatCount: stored.times.length,
    confidence: stored.confidence, constantGridWorstErrorSeconds: stored.constantGridWorstErrorSeconds,
    trackedFrom: stored.trackedFrom,
    typeableOffsetSeconds: null,
    tempo: { start: stored.bpm, end: stored.bpm, min: stored.bpm, max: stored.bpm, spread: 0 },
    alternates: [],
    verdict: stored.steady
      ? "This song holds one tempo."
      : "This song does not hold one tempo, so the cut follows the measured beats.",
  } as Measurement);

  return <section aria-label="Measured song beats" className="space-y-2 rounded-lg border border-line p-3 text-xs">
    <p className="font-semibold">Measured beats · {song.name}</p>
    <p className="text-muted">
      Reads the beats off the file itself. Most songs on the shelf speed up or change tempo partway,
      and a single typed number cannot follow that — this can. While a measurement exists, the cut
      uses it instead of the tempo above.
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={busy} onClick={measure}>{busy ? "Measuring…" : "Measure the beats"}</Button>
      {stored && <Button disabled={busy} onClick={clear}>Use my typed grid instead</Button>}
      <label className="flex items-center gap-1 text-muted">
        <input
          type="checkbox"
          aria-label="Separate the drums first (slower, steadier)"
          checked={stem}
          disabled={busy}
          onChange={(event) => setStem(event.target.checked)}
        />
        Separate the drums first (minutes, not seconds — steadier on busy mixes)
      </label>
    </div>

    {shown && <div className="space-y-1 rounded border border-line/60 p-2">
      <p className={shown.steady ? "text-muted" : "text-accent"}>{shown.verdict}</p>
      <table className="w-full text-left">
        <tbody>
          <tr><td className="py-0.5 text-muted">Beats found</td><td>{shown.beatCount}</td></tr>
          <tr><td className="py-0.5 text-muted">Tempo</td><td>
            {shown.steady
              ? `${shown.bpm.toFixed(2)} BPM, held`
              : `${shown.tempo.start.toFixed(1)} → ${shown.tempo.end.toFixed(1)} BPM (median ${shown.bpm.toFixed(2)})`}
          </td></tr>
          <tr><td className="py-0.5 text-muted">A typed grid would be out by</td><td>
            {shown.constantGridWorstErrorSeconds < 0.5
              ? `${(shown.constantGridWorstErrorSeconds * 1000).toFixed(0)} ms at worst`
              : `${shown.constantGridWorstErrorSeconds.toFixed(2)} s at worst`}
            <span className="text-muted"> · one frame is 42 ms</span>
          </td></tr>
          <tr><td className="py-0.5 text-muted">Confidence</td><td>
            {shown.confidence.toFixed(1)}× <span className="text-muted">(1.0 is chance; 3 or more is locked on)</span>
          </td></tr>
          <tr><td className="py-0.5 text-muted">Read off</td><td>{shown.trackedFrom}</td></tr>
        </tbody>
      </table>
      {typeof shown.typeableOffsetSeconds === "number" && (
        <p className="text-muted">
          This song is steady enough to type: <strong>{shown.bpm.toFixed(2)} BPM</strong>, first beat at{" "}
          <strong>{shown.typeableOffsetSeconds.toFixed(3)}s</strong>. Put those in the manual grid above and
          clear this measurement if you would rather keep a tempo you can read.
        </p>
      )}
      {shown.alternates.length > 0 && (
        <p className="text-muted">
          Sounds like the wrong speed? The same beats also read as{" "}
          {shown.alternates.map((a) => `${a.bpm.toFixed(2)} BPM ${a.label}`).join(" or ")} — no analysis
          can settle that, only your ear.
        </p>
      )}
    </div>}

    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
