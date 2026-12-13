"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { FilmArrivalFilmView, FilmSetPieceView } from "@/lib/film/arrival-model";
import { referenceTrails, type PlaneTrail } from "@/lib/lab/viz/arrival-paint";
import { fetchFilmArrivalMap, type FilmArrivalSamples } from "@/lib/lab/viz/film-client";
import { ArrivalMapCanvas, ARRIVAL_RAMP_CSS } from "@/components/rnd/lab/viz/film/arrival-map-canvas";
import { ArrivalPlane } from "@/components/rnd/lab/viz/film/arrival-plane";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE FILM'S SET PIECES: every bridge as a tile (its arrival map, whole, at
 * a quarter of its 480 lines, and what the pixels did), and every bridge's
 * trail on one blend plane over the owner's four known answers. A tile opens
 * the set piece in full. Everything here is read with GETs; the maps are
 * measured by the film's CPU pass, never here.
 */

function pct(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined ? "n/a" : `${(value * 100).toFixed(digits)}%`;
}

function pieceLine(piece: FilmSetPieceView): string {
  const s = piece.summary;
  if (!s) return piece.reason ?? piece.state;
  const what = s.cut ? `a cut at frame ${s.cut.frame} of ${s.frames} (a ${s.cut.step.toFixed(2)} step)` : `no cut; arc ${s.arc === null ? "n/a" : s.arc.toFixed(2)}`;
  return `${what} · spread ${pct(s.spread)} of the take · edit ${pct(s.eventShare)} of the frame · floor ${s.floor === null ? "none to read" : pct(s.floor, 1)}`;
}

function Tile({ projectId, piece, selected, onOpen }: { projectId: string; piece: FilmSetPieceView; selected: boolean; onOpen: (shotId: string) => void }) {
  const [map, setMap] = useState<FilmArrivalSamples | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setMap(null);
    setError(null);
    if (piece.state !== "measured") return;
    const controller = new AbortController();
    fetchFilmArrivalMap(projectId, piece.shotId, "stills", true, controller.signal).then(setMap, (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [projectId, piece.shotId, piece.state]);
  return (
    <button
      type="button"
      onClick={() => onOpen(piece.shotId)}
      aria-pressed={selected}
      aria-label={`Open set piece ${piece.index + 1}: ${piece.label}`}
      className={cn("focusable flex min-w-0 flex-col gap-1 rounded-lg border bg-bg/60 p-1.5 text-left hover:border-accent/60", selected ? "border-accent ring-1 ring-accent/60" : "border-line")}
    >
      <div className="relative overflow-hidden rounded bg-panel-2">
        {map ? (
          <ArrivalMapCanvas map={map} frame={map.frames} label={`Arrival map of ${piece.label}`} className="block w-full" />
        ) : (
          <div className="flex aspect-video items-center justify-center px-2 text-center text-2xs text-muted">
            {piece.state === "refused" ? "refused: the camera moved" : piece.state === "measured" ? (error ?? "reading the map…") : piece.state}
          </div>
        )}
      </div>
      <span className="truncate text-meta font-semibold text-fg">{piece.index + 1} · {piece.label}</span>
      <span className="text-2xs leading-snug text-muted">{pieceLine(piece)}</span>
    </button>
  );
}

export function FilmSetPieces({ projectId, view, error, selected, onOpen }: { projectId: string; view: FilmArrivalFilmView | null; error: string | null; selected: string | null; onOpen: (shotId: string) => void }) {
  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-meta text-danger">Set pieces: {error}</p>;
  if (!view) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-2 text-meta text-muted">Reading the set pieces…</p>;
  const pieces = view.setPieces;
  const measured = pieces.filter((piece) => piece.state === "measured").length;
  const trails: PlaneTrail[] = [
    ...referenceTrails(view.references, "ends"),
    ...pieces.flatMap((piece) => (piece.trail ? [{ id: piece.shotId, label: `${piece.index + 1} · ${piece.label}`, trail: piece.trail, role: selected === piece.shotId ? "subject" as const : "film" as const, refused: piece.state === "refused" }] : [])),
  ];
  const missing = view.references.filter((reference) => !reference.trails);
  return (
    <section aria-label="Set pieces: when each pixel arrived" className="space-y-2 rounded-lg border border-line bg-panel/40 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Set pieces · when each pixel arrived</h3>
        <ProvenanceTag kind="receipt" detail="a set piece is a clip whose Run's receipt says a bridge package executed; its maps are bound to that Run's output sha in its measurements:arrival:v1" />
        <ProvenanceTag kind="measurement" detail="lib/qa/arrival_map.py on the clip's own frames and the exact start and end frames its graph loaded, at 480 lines" />
      </div>
      {pieces.length === 0 ? (
        <p className="text-meta text-muted">This film has no bridge: no clip Run whose receipt says a bridge package executed.</p>
      ) : (
        <>
          <p className="text-2xs text-muted">
            {pieces.length} bridge{pieces.length === 1 ? "" : "s"}, {measured} measured. Each tile is its whole map: every pixel of the edit coloured by the frame it got halfway to its landing colour and stayed
            <span className="mx-1 inline-block h-2 w-16 rounded-sm align-middle" style={{ background: ARRIVAL_RAMP_CSS }} aria-hidden="true" />
            (early to late), grey outside the edit, hatched where it never arrived.
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5">
            {pieces.map((piece) => <Tile key={piece.shotId} projectId={projectId} piece={piece} selected={selected === piece.shotId} onOpen={onOpen} />)}
          </div>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)]">
            <ArrivalPlane trails={trails} pair="ends" />
            <div className="space-y-1 text-2xs text-muted">
              <p className="font-semibold uppercase tracking-[0.12em]">The film on one plane</p>
              <p>Every bridge's trail, read against its own first and last frames, over the owner&apos;s four known answers: <span style={{ color: "var(--color-muted)" }}>cuts</span>, the <span style={{ color: "var(--color-warm)" }}>dissolve</span> and the <span style={{ color: "var(--color-brand-magenta)" }}>continuous</span> transformation.</p>
              <p>A cut steps across in one frame; a dissolve slides along the floor; a transformation arcs up. The arc is a size, not a verdict: a change of colour is a per-pixel mix and can sit as low as a dissolve.</p>
              {missing.length > 0 && <p className="text-warm">{missing.length} of the known answers {missing.length === 1 ? "is" : "are"} not measured on this host: {missing[0].reason}</p>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
