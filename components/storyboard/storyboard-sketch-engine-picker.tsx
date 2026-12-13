"use client";

import { useRef, useState } from "react";
import { Button, PANEL_2, Select, Spinner } from "@/components/ui/primitives";
import {
  clearStoryboardSketchAnchor,
  saveStoryboardBoardStyleContract,
  uploadStoryboardSketchAnchor,
  viewUrl,
} from "@/lib/api-client";
import {
  STORYBOARD_SKETCH_ENGINES,
  STORYBOARD_SKETCH_FIGURES,
  STORYBOARD_SKETCH_MEDIA,
  isStoryboardSketchFigures,
  isStoryboardSketchMedium,
  storyboardBoardSketchAnchor,
  storyboardBoardSketchFigures,
  storyboardSketchEngineIsHostScoped,
  storyboardBoardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  type StoryboardBoardV1,
  type StoryboardSketchEngine,
  type StoryboardSketchFigures,
  type StoryboardSketchMedium,
} from "@/lib/projects/storyboard-board-types";
import { emptyStoryboardStyleContract } from "@/lib/projects/storyboard-style-contract";
import { cn } from "@/lib/utils";

/**
 * HOW THE PANELS ARE DRAWN, on the Board (#165). The engine choice lived only
 * on the retired Guided table, so after the workspace overhaul nothing on
 * screen could choose the reference sheet; this puts it back beside the sketch
 * pass, where drawing happens, and offers the DGX Spark's comparison engines
 * only on the Spark.
 *
 * `engines` is the server's list for this machine. Until it arrives, only the
 * engines every machine draws with are offered; the board's own engine is
 * always shown so a board is never silently on an engine the picker hides.
 * Saving and admission refuse a Spark-only engine elsewhere either way.
 */
export function StoryboardSketchEnginePicker({
  projectId,
  board,
  engines,
  disabled,
  onBoardChanged,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  engines: readonly StoryboardSketchEngine[] | null;
  disabled: boolean;
  onBoardChanged: (board: StoryboardBoardV1) => void;
}) {
  const current = storyboardBoardSketchEngine(board);
  const anchor = storyboardBoardSketchAnchor(board);
  const [busy, setBusy] = useState<StoryboardSketchEngine | "anchor" | "style" | "figures" | null>(null);
  const medium = storyboardBoardSketchMedium(board);
  const figures = storyboardBoardSketchFigures(board);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const offered = STORYBOARD_SKETCH_ENGINES.filter((entry) => entry.id === current || (engines ? engines.includes(entry.id) : !storyboardSketchEngineIsHostScoped(entry.id)));
  const currentEntry = STORYBOARD_SKETCH_ENGINES.find((entry) => entry.id === current);
  const drawn = board.panels.filter((panel) => panel.art).length;
  const sketching = board.panels.some((panel) => panel.artRunId !== null);

  async function run(what: StoryboardSketchEngine | "anchor" | "style" | "figures", work: () => Promise<StoryboardBoardV1>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    setError(null);
    try {
      onBoardChanged(await work());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The board could not be saved.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  /* The engine, the sketch style and the figures ride on the contract's own PATCH; everything else on the board stays as it is. */
  const save = (what: StoryboardSketchEngine | "style" | "figures", change: { engine?: StoryboardSketchEngine; medium?: StoryboardSketchMedium; figures?: StoryboardSketchFigures }) => run(what, () => saveStoryboardBoardStyleContract(
    projectId,
    storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract(),
    storyboardBoardSketchFidelity(board),
    change.medium ?? medium,
    undefined,
    change.engine,
    change.figures,
  ));
  const choose = (engine: StoryboardSketchEngine) => save(engine, { engine });
  const styleEntry = STORYBOARD_SKETCH_MEDIA.find((entry) => entry.id === medium);
  const figuresEntry = STORYBOARD_SKETCH_FIGURES.find((entry) => entry.id === figures);

  const locked = disabled || busy !== null || sketching;
  return (
    <section aria-label="How the panels are drawn" className={cn(PANEL_2, "space-y-2 px-3 py-2")}>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-meta">
          <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Sketch style</span>
          <Select aria-label="Sketch style" disabled={locked} value={medium}
            onChange={(event) => { const next = event.target.value; if (isStoryboardSketchMedium(next) && next !== medium) void save("style", { medium: next }); }}>
            {STORYBOARD_SKETCH_MEDIA.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </Select>
          {styleEntry && <span className="block text-muted">{styleEntry.hint}</span>}
        </label>
        <label className="space-y-1 text-meta">
          <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Figures</span>
          <Select aria-label="How figures are drawn" disabled={locked} value={figures}
            onChange={(event) => { const next = event.target.value; if (isStoryboardSketchFigures(next) && next !== figures) void save("figures", { figures: next }); }}>
            {STORYBOARD_SKETCH_FIGURES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </Select>
          {figuresEntry && <span className="block text-muted">{figuresEntry.hint}</span>}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">Engine</span>
        {offered.map((entry) => (
          <Button
            key={entry.id}
            size="sm"
            variant={current === entry.id ? "primary" : "subtle"}
            aria-pressed={current === entry.id}
            disabled={locked || current === entry.id}
            onClick={() => void choose(entry.id)}
            title={entry.hint}
          >
            {busy === entry.id ? <Spinner /> : null} {entry.label}
          </Button>
        ))}
      </div>
      {currentEntry && <p className="text-meta text-muted">{currentEntry.hint}</p>}
      <p className="text-meta text-muted">
        {sketching
          ? "A panel is sketching; the engine and the anchor stay as they are until it finishes."
          : drawn > 0
            ? `Changing the style, the figures or the engine marks ${drawn === 1 ? "the drawn panel out of date; the sketch pass redraws it" : `the ${drawn} drawn panels out of date; the sketch pass redraws them`}. The pictures already drawn stay in their Runs.`
            : "Nothing is drawn yet, so choosing costs nothing."}
        {styleEntry && board.styleContract?.styleTags?.trim() ? " This look's rendering treatment draws the panels instead of the sketch style." : ""}
      </p>
      {current === "reference" && (
        <div className="flex flex-wrap items-center gap-3">
          {anchor ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={viewUrl(anchor.ref)} alt={anchor.label} className="h-16 w-auto rounded border border-line bg-black object-contain" />
          ) : (
            <span className="text-meta text-muted">No anchor yet. Upload one panel of your own sheet; it becomes Image 1 for every sketch.</span>
          )}
          {anchor && <span className="text-meta text-muted">{anchor.label} · {anchor.width}×{anchor.height}</span>}
          <label className="text-meta">
            <span className="cursor-pointer rounded border border-line px-2 py-1 text-fg hover:bg-panel-2">{busy === "anchor" ? "Saving…" : anchor ? "Replace the anchor" : "Upload the anchor panel"}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={locked}
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void run("anchor", () => uploadStoryboardSketchAnchor(projectId, file)); }}
            />
          </label>
          {anchor && (
            <Button size="sm" variant="subtle" disabled={locked} onClick={() => void run("anchor", () => clearStoryboardSketchAnchor(projectId))} title="Clears the anchor; the reference engine then refuses to draw until another is uploaded.">
              Clear the anchor
            </Button>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-meta text-danger">{error}</p>}
    </section>
  );
}

/**
 * THE SKETCH STYLE, IN SIGHT (owner, 2026-12-06, on Still: "I didn't see the option in how I wanted the sketches to look
 * in what style"). The style lived only inside the Board tools menu, closed, so a Film reached Still with its sketches set
 * to a style nobody chose. This is the same setting and the same save as that menu's Sketch style, shown on the Board's
 * deck beside Draw sketches, with what the chosen style looks like. It writes the board's medium only: no GPU, and an
 * approved board, its shots and their stills stay as they are; drawn sketches are marked out of date, as the menu says.
 */
export function FilmSketchStyle({ projectId, board, disabled, onBoardChanged }: {
  projectId: string; board: StoryboardBoardV1; disabled: boolean; onBoardChanged: (board: StoryboardBoardV1) => void;
}) {
  const medium = storyboardBoardSketchMedium(board);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entry = STORYBOARD_SKETCH_MEDIA.find((row) => row.id === medium);
  const sketching = board.panels.some((panel) => panel.artRunId !== null);
  async function choose(next: StoryboardSketchMedium) {
    if (busy || next === medium) return;
    setBusy(true); setError(null);
    try {
      onBoardChanged(await saveStoryboardBoardStyleContract(projectId, storyboardBoardStyleContract(board) ?? emptyStoryboardStyleContract(),
        storyboardBoardSketchFidelity(board), next));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The sketch style could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return <label data-film-sketch-style={medium} className="flex min-w-0 items-center gap-2 text-xs" title={entry?.hint}>
    <span className="shrink-0 font-semibold uppercase tracking-wider text-muted">Sketch style</span>
    <Select aria-label="Sketch style" size="sm" inline disabled={disabled || busy || sketching} value={medium}
      onChange={(event) => { const next = event.target.value; if (isStoryboardSketchMedium(next)) void choose(next); }}>
      {STORYBOARD_SKETCH_MEDIA.map((row) => <option key={row.id} value={row.id}>{row.label.charAt(0).toUpperCase() + row.label.slice(1)}</option>)}
    </Select>
    {busy && <Spinner />}
    {error && <span role="alert" className="text-danger">{error}</span>}
  </label>;
}
