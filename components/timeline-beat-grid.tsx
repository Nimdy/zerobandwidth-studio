"use client";
import { useEffect, useRef, useState } from "react";
import { Button, CONTROL_SURFACE } from "@/components/ui/primitives";
import { readTimelineEditResponse } from "@/components/timeline-edit-conversion";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

export function TimelineBeatGrid({ project, onProjectUpdated }: {
  project: Project; onProjectUpdated: (project: Project) => void;
}) {
  const [bpm, setBpm] = useState(project.song?.beatGrid?.bpm ?? 120);
  const [offset, setOffset] = useState(project.song?.beatGrid?.offsetSeconds ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => () => { request.current++; }, []);
  const song = project.song;
  async function save(clear = false) {
    if (!song || inFlight.current) return;
    if (!clear && (!Number.isFinite(bpm) || bpm < 20 || bpm > 400 || !Number.isFinite(offset) || offset < 0 || offset > song.durationSeconds)) {
      setError("Enter 20–400 BPM and a first-beat offset within this song."); return;
    }
    inFlight.current = true; setBusy(true); setError(null);
    const turn = ++request.current;
    try {
      const result = await readTimelineEditResponse<{ project: Project }>(await fetch(`/api/projects/${project.id}/timeline-edit`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "beats", bpm: clear ? null : bpm, offsetSeconds: offset,
          expectedSong: { ref: song.ref, attachedAt: song.attachedAt } }),
      }));
      if (turn === request.current) onProjectUpdated(result.project);
    } catch (cause) {
      if (turn === request.current) setError(cause instanceof Error ? cause.message : "Could not save this song's beat grid.");
    } finally {
      if (turn === request.current) { inFlight.current = false; setBusy(false); }
    }
  }
  /* No song: the Edit stage's one empty-state card says what attaching one opens (2026-09-27). */
  if (!song) return null;
  return <section aria-label="Manual song beat grid" className="space-y-2 rounded-lg border border-line p-3 text-xs">
    <p className="font-semibold">Manual beat grid · {song.name}</p>
    <p className="text-muted">Enter the tempo and first beat you hear. This grid belongs to this attached song; it is not an automatic analysis.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label>Tempo (BPM)<input className={cn(CONTROL_SURFACE, "block w-28 p-1")} aria-label="Tempo (BPM)" type="number" min={20} max={400} step="any" value={bpm} disabled={busy} onChange={event => setBpm(Number(event.target.value))} /></label>
      <label>Beat offset (seconds)<input className={cn(CONTROL_SURFACE, "block w-36 p-1")} aria-label="Beat offset (seconds)" type="number" min={0} max={song.durationSeconds} step="any" value={offset} disabled={busy} onChange={event => setOffset(Number(event.target.value))} /></label>
      <Button disabled={busy} onClick={() => save()}>Save beat grid</Button>
      {song.beatGrid && <Button disabled={busy} onClick={() => save(true)}>Clear beat grid</Button>}
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
