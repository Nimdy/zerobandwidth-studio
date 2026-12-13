"use client";

import { useEffect, useState } from "react";
import { Button, Spinner, WELL } from "@/components/ui/primitives";
import { describeStoryboardPanelSketch, fetchStoryboardBoard, viewUrl } from "@/lib/api-client";
import { FILM_SKETCH_PLAN_LINE, type FilmPanelSketchDescription } from "@/lib/projects/film-board-sketch";
import type { StoryboardBoardV1, StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import { runStoryboardSketchPass } from "./storyboard-sketch-run";
import { cn } from "@/lib/utils";

/**
 * ONE FILM PANEL'S SKETCH, AND THE PRESS THAT DRAWS IT (owner, 2026-11-22: "where is the sketch ... there should have
 * been a drawn sketch"; issue #255). Where the sketch is not drawn yet, or no longer matches its plan, the press that
 * draws it stands in its place, never a dead "No sketch drawn yet". It admits through the panel's own render route,
 * exactly as the board's sketch pass does (`runStoryboardSketchPass`): one Run, through the worker and the guardian,
 * followed until it settles, then the board read again.
 *
 * A Film panel drawn over its place's picture says what the sketch is and what it is not (`FILM_SKETCH_PLAN_LINE`): the
 * still is drafted from the place picture, and nothing checks it against the sketch. And where its drawn sketch planned
 * a close or medium shot, which a sketch over the place's picture does not draw (0 of 18 measured cells), the panel says
 * the planned size plainly beside it (`filmSketchPlannedSizeLine`); a close from behind drawn framing first carries no
 * such line. Both lines are the server's reading of the DRAWN sketch, from its recorded composer and facts
 * (`storyboardPanelFilmDrawnSketch`), never of the plan now, so an older sketch is not described by a newer plan, and
 * they show only while that sketch is the one on screen. A panel with no sketch yet says what its press will draw.
 *
 * `picture`: the sketch itself, large, with the press inside its frame until it exists (the Board lens); without it,
 * only the press and the line, under a card that already shows the picture (the Board's cards).
 */
export function FilmPanelSketch({ projectId, panel, stale = false, picture = true, label, onBoardChanged, className }: {
  projectId: string;
  panel: StoryboardPanelV1;
  /** The server's word that the drawn sketch no longer matches what the panel would be drawn from now. */
  stale?: boolean;
  picture?: boolean;
  /** The alt text of the drawn sketch. */
  label?: string;
  onBoardChanged: (board: StoryboardBoardV1) => void;
  className?: string;
}) {
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [described, setDescribed] = useState<{ readonly art: string | null; readonly sketch: FilmPanelSketchDescription | null } | null>(null);
  const film = panel.film !== undefined;
  const artRunId = panel.art?.runId ?? null;
  useEffect(() => {
    if (!film) return;
    let live = true;
    void describeStoryboardPanelSketch(projectId, panel.id)
      .then((sketch) => { if (live) setDescribed({ art: artRunId, sketch }); })
      .catch(() => { /* the lines are said only where the server says what the sketch is */ });
    return () => { live = false; };
  }, [film, projectId, panel.id, panel.updatedAt, artRunId]);
  /* What the server read of the sketch on screen: only while the sketch it was read for is the one shown. */
  const drawn = panel.art && described?.art === artRunId ? described.sketch?.drawn ?? null : null;
  /* A drawn sketch is described by how it WAS drawn; an undrawn one by how its press will draw it. */
  const form = panel.art ? drawn?.form ?? null : described?.sketch?.form ?? null;
  const sizeLine = drawn?.sizeLine ?? null;

  const busy = drawing || panel.artRunId !== null;
  const wanted = !panel.art || stale;
  async function draw() {
    setDrawing(true);
    setError(null);
    try {
      const outcome = await runStoryboardSketchPass({ projectId, panels: [panel], stopped: () => false, onProgress: () => {} });
      if (outcome.failures.length > 0) setError(outcome.failures[0]);
      const fresh = await fetchStoryboardBoard(projectId).catch(() => null);
      if (fresh?.board) onBoardChanged(fresh.board);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The sketch did not start.");
    } finally {
      setDrawing(false);
    }
  }
  const press = wanted || busy
    ? <Button size={picture ? "sm" : "xs"} variant={panel.art ? "subtle" : "primary"} disabled={busy} onClick={() => void draw()}
      title="One picture on the GPU, queued like any other">
      {busy ? <Spinner /> : null} {busy ? "Drawing the sketch · on the GPU" : panel.art ? "Redraw this sketch · GPU" : "Draw this sketch · GPU"}
    </Button>
    : null;
  const notes = <>
    {sizeLine && <p data-film-sketch-size="" className="text-2xs leading-relaxed text-fg/80">{sizeLine}</p>}
    {stale && panel.art && !busy && <p className="text-2xs text-warm">This sketch no longer matches its plan.</p>}
    {error && <p role="alert" className="text-2xs leading-relaxed text-danger">{error}</p>}
    {form === "place" && <p data-film-sketch-line="" className="text-2xs leading-relaxed text-muted">{FILM_SKETCH_PLAN_LINE}</p>}
  </>;

  if (!picture) return <div data-film-panel-sketch={panel.id} className={cn("space-y-1", className)}>{press}{notes}</div>;
  return <div data-film-panel-sketch={panel.id} className={cn("space-y-2", className)}>
    <span className={cn(WELL, "relative block aspect-video overflow-hidden bg-black")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {panel.art?.ref ? <img src={viewUrl(panel.art.ref, { width: 1280 })} alt={label ?? `${panel.beat} sketch`} className="absolute inset-0 h-full w-full object-contain" />
        : <span className="absolute inset-0 grid place-items-center p-3 text-center">{press}</span>}
    </span>
    {panel.art?.ref && press}
    {notes}
  </div>;
}
