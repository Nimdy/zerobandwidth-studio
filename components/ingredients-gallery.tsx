"use client";
import { useEffect, useRef, useState } from "react";
import { Panel, PANEL_1, Spinner } from "@/components/ui/primitives";
import { CANVAS_GLASS_CHIP, CanvasLibraryHeader } from "@/components/canvas/library-header";
import {
  listIngredientsRenders,
  viewUrl,
  type IngredientsRenderRecord,
} from "@/lib/api-client";
import { INGREDIENTS_RENDERING_ENABLED } from "@/lib/recovery/authority";
import { cn } from "@/lib/utils";

/*
 * THE SHELF'S WORDS (UI review 2026-12-12). This store holds more than reference-sheet clips: clip effects, the R&D
 * Lab's chained takes, longer takes, retaken stretches and takes of several shots all write here (`effectId`). The tab
 * said "Clips made from a reference sheet of your cast" over a page of retakes, and every visit led with the recovery
 * flag's engineering sentence. The pause is said in plain words, and only where a reference-sheet clip is on the shelf.
 */
export const RENDERS_BLURB = "Clips made from other clips (effects, retakes, longer takes, takes of several shots) and the earlier reference-sheet clips, kept here to watch.";
export const RENDERS_PAUSED_WORDS = "Reference-sheet clips are no longer made here. The ones already made stay on this shelf to watch.";

/**
 * Read-only Ingredients artifact gallery. During recovery the list endpoint
 * projects stored state only; it never reconciles jobs against ComfyUI.
 *
 * In the Canvas Studio's language since 2026-11-17: a library header with its
 * count, and each render a card led by its clip with its state as a glass chip.
 */
export function IngredientsGallery() {
  const [renders, setRenders] = useState<IngredientsRenderRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const anyRendering = !!renders?.some((r) => r.status === "rendering" && r.recovery?.state !== "held");
  const anySheetClip = !!renders?.some((r) => !r.effectId);
  const load = async () => {
    try {
      setRenders(await listIngredientsRenders());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load renders.");
    }
  };

  // Load once, then poll only while something is in-flight.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
  }, []);
  useEffect(() => {
    if (!anyRendering) return;
    const iv = setInterval(() => void loadRef.current(), 3000);
    return () => clearInterval(iv);
  }, [anyRendering]);

  return (
    <div className="space-y-5">
      <CanvasLibraryHeader
        id="canvas-renders-heading"
        title="Renders"
        count={renders?.length}
        blurb={RENDERS_BLURB}
      >
        {anyRendering && (
          <span className="flex items-center gap-1.5 text-meta text-accent">
            <Spinner /> live
          </span>
        )}
      </CanvasLibraryHeader>

      {!INGREDIENTS_RENDERING_ENABLED && anySheetClip && (
        <Panel level={2} tone="warm" data-renders-paused className="flex items-start gap-2 px-3 py-2 text-xs leading-relaxed text-warm">
          <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warm" />
          {RENDERS_PAUSED_WORDS}
        </Panel>
      )}

      {error && (
        <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
      )}

      {renders === null ? (
        <div className="flex items-center gap-2 p-6 text-sm text-muted">
          <Spinner /> Loading renders…
        </div>
      ) : renders.length === 0 ? (
        <Panel tone="dashed" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <span aria-hidden className="text-4xl opacity-60">🎞</span>
          <p className="text-sm text-muted">No renders yet. A clip effect, retake or longer take made from a shot&apos;s clip appears here.</p>
        </Panel>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {renders.map((r) => (
            <RenderCard key={r.id} render={r} />
          ))}
        </div>
      )}
    </div>
  );
}

function RenderCard({
  render: r,
}: {
  render: IngredientsRenderRecord;
}) {
  return (
    <article className={cn(PANEL_1, "flex flex-col overflow-hidden")}>
      <div className="relative aspect-video bg-bg">
        {r.video ? (
          <video src={viewUrl(r.video)} controls loop preload="metadata" className="h-full w-full object-cover" />
        ) : r.status === "failed" ? (
          <div className="grid h-full place-items-center px-3 text-center text-xs text-danger">
            render failed
          </div>
        ) : r.recovery?.state === "held" ? (
          <div className="grid h-full place-items-center px-3 text-center text-xs text-warm">
            recovery-held · inspect ComfyUI history
          </div>
        ) : (
          <div className="grid h-full place-items-center text-xs text-accent">
            <span className="flex items-center gap-1.5"><Spinner /> rendering…</span>
          </div>
        )}
        {/* Status chip on the studio's glass, so it stays legible over any frame. */}
        <span className={cn(CANVAS_GLASS_CHIP, "absolute left-3 top-3", r.status === "completed" ? "text-good" : r.status === "failed" ? "text-danger" : "text-accent")}>
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
          {r.status === "completed"
            ? "✓ done"
            : r.status === "failed"
              ? "failed"
              : r.recovery?.state === "held"
                ? "held"
                : "rendering"}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <div className="flex items-center gap-2.5">
          {r.sheet ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={viewUrl(r.sheet)} alt="reference sheet" className="h-10 w-16 shrink-0 rounded-md object-cover ring-1 ring-line" />
          ) : (
            <span className="grid h-10 w-16 shrink-0 place-items-center rounded-md bg-bg text-sm ring-1 ring-line">🎞</span>
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{r.effectLabel ?? r.characterName ?? "Ingredients"}</div>
            <div className="text-meta text-muted">
              {r.effectId ? "made from a clip" : `${r.panels ?? 0} panels`}
              {r.frames && r.fps ? ` · ${Math.round(r.frames / r.fps)}s` : ""}
            </div>
          </div>
        </div>
        <p className="line-clamp-3 text-meta leading-snug text-muted" title={r.prompt}>
          {r.prompt.replace(/^Reference sheet:[\s\S]*?Generated video:\s*/, "").trim() || r.prompt}
        </p>
        {r.error && (
          <p className="rounded border border-danger/40 bg-danger/10 px-2 py-1 text-meta text-danger">{r.error}</p>
        )}
        {r.recovery?.state === "held" && (
          <p className="rounded border border-warm/40 bg-warm/10 px-2 py-1 text-meta text-warm">
            {r.recovery.message}
          </p>
        )}
      </div>
    </article>
  );
}
