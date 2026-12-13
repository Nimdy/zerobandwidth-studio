"use client";
import { useEffect, useState } from "react";
import { ZOOM_ACTION_EVENT, zoomActionsOf, type ZoomAction } from "@/lib/ui/zoom-picture";
import { Heading, PANEL_2, buttonClass } from "@/components/ui/primitives";
import { DETAIL_OVERLAY_COLUMNS, DetailCounter, DetailNavButton } from "@/components/ui/detail-overlay";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { cn } from "@/lib/utils";

import { LabTakeQuickLook } from "@/components/rnd/lab/take-browser/take-quick-look";

/**
 * THE STUDIO'S PICTURE VIEWER: any <img data-zoom> opens on a press. Since 2026-12-05 it is the Canvas and Lab overlay everywhere
 * (owner, of the plain viewer on a film's place picture: "modal is still wrong ... the other two images are example of the correct
 * modal"): a picture that names its Lab take (`data-lab-run`) opens in the Lab's Quick look, with its engine, seed, words, note and
 * every fact the take records; any other picture in the same two columns, with how it was made (`data-receipt`) where the page knows.
 *
 * It walks the page: the arrows and ← → step through every zoomable picture on screen, in order, collected when it opens, so a poll
 * landing underneath never renumbers it mid-comparison. A thumbnail names its full picture in data-zoom-src.
 *
 * A picture can say what can be done with it, and walk with its group (`zoomPictureProps`, lib/ui/zoom-picture): a
 * pressed action closes the viewer and is said on the window for the surface that drew it.
 */
type Shot = {
  readonly src: string; readonly alt: string; readonly labRun: string | null; readonly receipt: string | null;
  readonly key: string | null; readonly title: string | null; readonly note: string | null; readonly actions: readonly ZoomAction[];
};
type Zoomable = { readonly src: string; readonly alt: string; readonly dataset?: DOMStringMap; getClientRects(): ArrayLike<unknown> };
function shotOf(candidate: Zoomable): Shot {
  const data = candidate.dataset ?? {};
  return { src: data.zoomSrc || candidate.src, alt: candidate.alt || "", labRun: data.labRun || null, receipt: data.receipt || null,
    key: data.zoomKey || null, title: data.zoomTitle || null, note: data.zoomNote || null, actions: zoomActionsOf(data.zoomActions) };
}

export function ImageLightbox() {
  const [shots, setShots] = useState<Shot[]>([]);
  const [at, setAt] = useState(0);
  const [rows, setRows] = useState<ReadonlyMap<string, LabTakeRow>>(new Map());
  const [size, setSize] = useState<{ readonly w: number; readonly h: number } | null>(null);
  const img = shots[at] ?? null;
  const row = img?.labRun ? rows.get(img.labRun) ?? null : null;
  const step = (by: 1 | -1) => { setSize(null); setAt((current) => (current + by + shots.length) % shots.length); };
  const close = () => { setShots([]); setSize(null); };

  useEffect(() => {
    function onClick(e: MouseEvent) {
      const el = (e.target as HTMLElement | null)?.closest?.("img[data-zoom]");
      if (!(el instanceof HTMLImageElement) || !el.src) return;
      e.preventDefault();
      e.stopPropagation();
      /* Only pictures actually on screen: a hidden Canvas tab's pictures are still in the page and were in the ring. A picture
         in a group walks its group, each key once, the first in page order standing for it. */
      const group = el.dataset?.zoomGroup;
      const all = [...document.querySelectorAll<HTMLImageElement>(group ? `img[data-zoom-group="${group.replace(/["\\]/g, "")}"]` : "img[data-zoom]")]
        .filter((candidate) => Boolean(candidate.src) && candidate.getClientRects().length > 0)
        .filter((candidate, at, list) => !group || !candidate.dataset?.zoomKey || list.findIndex((other) => other.dataset?.zoomKey === candidate.dataset?.zoomKey) === at);
      const key = el.dataset?.zoomKey;
      const index = key ? all.findIndex((candidate) => candidate.dataset?.zoomKey === key) : all.indexOf(el);
      const next = all.map((candidate) => shotOf(candidate));
      /* The picture pressed speaks for its key: its larger source and its words, not the thumbnail standing for it. */
      if (index >= 0 && key) next[index] = shotOf(el);
      setShots(next);
      setAt(index < 0 ? 0 : index);
      setSize(null);
      /* Each take the page names, read once in one request; a picture shows plainly until its take has landed. */
      const ids = [...new Set(next.flatMap((shot) => shot.labRun ? [shot.labRun] : []))].slice(0, 120);
      if (ids.length) void fetch(`/api/lab/runs?ids=${ids.join(",")}`, { cache: "no-store" }).then((answer) => answer.ok ? answer.json() : null)
        .then((body: { runs?: (LabTakeRow & { prompt?: string })[] } | null) => { if (body?.runs) setRows(new Map(body.runs.map((take) => [take.runId, withWords(take)]))); }).catch(() => undefined);
    }
    // Capture phase so galleries with their own click handlers (pickers, buttons) don't swallow the zoom.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    /* The Quick look has its own keys; these are the plain overlay's. */
    if (shots.length === 0 || row) return;
    function onKey(e: KeyboardEvent) {
      /* Escape closes the picture alone: a dialog it opened from stays open beneath (the location and item studios, 2026-09-29). */
      if (e.key === "Escape") { e.stopPropagation(); setShots([]); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  if (!img) return null;
  /* On top of any dialog it opened from, which is portaled to the end of the page (2026-09-29). */
  if (!row) return <div className="fixed inset-0 z-[100] grid place-items-center bg-black/85 p-3 backdrop-blur-sm sm:p-6" onClick={close}>
    <div role="dialog" aria-modal="true" aria-label={img.alt || "Picture"} onClick={(event) => event.stopPropagation()}
      className={cn("grid h-[min(92vh,980px)] w-[min(96vw,1880px)] grid-cols-1 overflow-hidden rounded-2xl border border-line shadow-2xl", DETAIL_OVERLAY_COLUMNS)}>
      <div className="relative grid min-h-0 place-items-center bg-black/80 p-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={img.src} alt={img.alt} onLoad={(event) => setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })} className="max-h-full max-w-full rounded-lg object-contain" />
        {shots.length > 1 && <>
          <DetailNavButton label="Previous image" side="left" onClick={() => step(-1)}>‹</DetailNavButton>
          <DetailNavButton label="Next image" side="right" onClick={() => step(1)}>›</DetailNavButton>
          <DetailCounter index={at} total={shots.length} />
        </>}
      </div>
      <aside className={cn(PANEL_2, "flex min-h-0 flex-col gap-3 overflow-y-auto rounded-none border-0 p-4")}>
        <p className="text-2xs font-semibold uppercase tracking-[0.2em] text-muted">Picture</p>
        <Heading as="h2">{img.title || img.alt || "Picture"}</Heading>
        {size && <p className="font-mono text-xs text-fg/85">{size.w} × {size.h}</p>}
        {img.note && <p data-zoom-words="" className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-fg/85">{img.note}</p>}
        {!img.note && <p className="text-xs leading-relaxed text-fg/80">{img.labRun ? "Reading how it was made…" : img.receipt ? "Its full record says exactly how it was made: the model, the words and every setting." : "The page does not say how this picture was made."}</p>}
        <div className="mt-auto flex flex-col gap-2">
          {img.key && img.actions.map((action) => <button key={action.id} type="button" data-zoom-action={action.id} className={buttonClass(action.primary ? "primary" : "subtle", "sm")}
            onClick={() => { const key = img.key!; close(); window.dispatchEvent(new CustomEvent(ZOOM_ACTION_EVENT, { detail: { action: action.id, key } })); }}>{action.label}</button>)}
          <a href={img.src} target="_blank" rel="noreferrer" download className={buttonClass("subtle", "sm")} onClick={(event) => event.stopPropagation()}>The original file ↗</a>
          {img.receipt && <a href={img.receipt} target="_blank" rel="noreferrer" className={buttonClass("primary", "sm")} onClick={(event) => event.stopPropagation()}>How it was made ↗</a>}
          <button type="button" className={buttonClass("ghost", "sm")} onClick={close}>Close</button>
        </div>
      </aside>
    </div>
  </div>;
  return <LabTakeQuickLook row={row} open position={{ index: at, total: shots.length }} onClose={close} onNeighbour={step}
    onOpenInInspector={(runId) => { window.location.href = `/rnd?tab=runs&take=${encodeURIComponent(runId)}`; }} />;
}

/* An `ids` read gives a take's whole words, not the listing's preview of them: the Quick look shows the words from the preview (owner's example of the viewer has them). */
const WORDS_SHOWN = 600;
function withWords(take: LabTakeRow & { prompt?: string }): LabTakeRow {
  if (take.promptPreview || typeof take.prompt !== "string") return take;
  return { ...take, promptPreview: take.prompt.slice(0, WORDS_SHOWN), promptCut: { start: false, end: take.prompt.length > WORDS_SHOWN } };
}
