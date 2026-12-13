"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/overlay";
import { Fact, Heading, PANEL_2, WELL, buttonClass, chipClass } from "@/components/ui/primitives";
import { DETAIL_OVERLAY_COLUMNS, DetailCounter, DetailNavButton } from "@/components/ui/detail-overlay";
import { labMediaUrl, labRunPlayableUrl } from "@/lib/lab/lab-view";
import { labTakeKeyAction } from "@/lib/lab/lab-take-keys";
import { labTakeLane, labTakeShortPackage } from "@/lib/lab/lab-take-lanes";
import { labFrameAtTime, labInsertMoment, labMomentText, labNoteMoments, type LabNoteMoment } from "@/lib/lab/lab-transport";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { patchLabRunCuration, readLabError } from "@/components/rnd/lab/use-lab-run-actions";
import { labTakeFacts, type LabTakeAdapterName } from "@/lib/lab/lab-take-facts";
import { adapterShaFromLoraName } from "@/lib/adapters/adapter-registry";
import { LAB_ADAPTER_PICKER_URL } from "@/lib/lab/lab-adapter-picker";
import type { LabRecipe } from "@/lib/lab/lab-recipe";
import { labDurationText } from "@/components/rnd/lab/take-browser/take-tile";

/**
 * QUICK LOOK (Space, or a press on the inspector's picture): the take large, over everything, and gone
 * again with Space or Esc. Since 2026-11-12 it wears the Canvas Studio's picture overlay (owner: "when you
 * click the image on that panel it opens the image in a new tab and thats bad ... the model I use on the
 * canvas main char image is the one we should use"): the take on the left with round ‹ › on it and
 * "take n / N · ← →" under it, and on the right what it is: the tool and lane, the engine, the seed asked for,
 * its status and render time, its words and tags, its note, and Open in the inspector, Fit or 1:1, the
 * original file, Close.
 *
 * A clip plays in ONE muted, looping player driven by the Lab's transport (play, a frame back or on, the
 * scrub bar), never the browser's own controls; a still is its picture. F switches Fit and 1:1 (the take
 * at its own pixels in a box that scrolls, to check the edges, where extra figures hide). ← → the
 * neighbouring take, , . a frame, K play or pause, Enter opens it in the inspector. The inspector's player
 * waits while it is open, so the page never holds more than two players.
 *
 * THE FRAME AND THE NOTE (owner, 2026-11-13: "I cannot tell what number I am on ... I should also be able to
 * leave notes in this ... at frame X or :03.7 her eyes go crazy"). A clip's frames are counted from its own
 * file after a 300 ms dwell (`GET /api/lab/runs/[id]/frames`, the scrubber's read), so the bar says
 * "frame 89 / 120" (from 0) at the take's own rate. The note is the take's one curation note (the
 * inspector's): read from the take's row (`GET /api/lab/runs?ids=`, no ffmpeg), written by the Lab's one
 * curation write (`patchLabRunCuration`, `{ note }`), and its answer goes to the grid, the facets and the
 * inspector through `onChanged`, as the inspector's own writes do. It is saved when the box is left (Esc
 * leaves it for the take's keys) or with Ctrl+Enter, as the inspector's is, and when the take is left: a
 * neighbour, Close or Esc never drop what was typed, and a refused save keeps the text here, said, until it
 * is sent. "Mark this moment" pauses and puts "0:03.71 (f89) " at the caret; every moment the note names is a
 * button that pauses on that frame. While the box has the keys, the take's keys are the box's.
 *
 * WHAT THE TAKE IS (owner, 2026-11-16: "we are missing metrics on the modal... the FPS and other things... if I am
 * using this to go through the library"). After the same dwell, the take's receipt is read too
 * (`GET /api/lab/recipe/[id]`), and the facts column adds what it actually is (lib/lab/lab-take-facts.ts): the seed
 * that rendered (said plainly when the QA gate retook it), size, frames, rate and length from the file, who is in
 * it (the adapter named as Train names it, at its strength), the sampling the recipe binds, the stream and the
 * file's hash. The adapters are read once per Quick look, and only when a receipt binds one.
 */

/** The route's LAB_NOTE_MAX (lib/lab/lab-store.ts is server-only). */
const NOTE_MAX = 2000;
const FRAMES_DWELL_MS = 300;

interface TakeFrames {
  readonly runId: string;
  readonly frames: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly pixelFormat: string | null;
  readonly streamFormat: string | null;
  readonly takeSha256: string | null;
}

export function LabTakeQuickLook({
  row,
  open,
  position = null,
  onClose,
  onNeighbour,
  onOpenInInspector,
  onChanged,
}: {
  row: LabTakeRow | null;
  open: boolean;
  /** Where the take sits in the grid (0-based) and how many takes the grid holds, for "n / N"; null when unknown. */
  position?: { readonly index: number; readonly total: number } | null;
  onClose: () => void;
  onNeighbour: (direction: 1 | -1) => void;
  onOpenInInspector?: (runId: string) => void;
  /** A note write landed: the route's answer, for the grid, the facets and the inspector. */
  onChanged?: (run: LabRunListing) => void;
}) {
  const [oneToOne, setOneToOne] = useState(false);
  const player = useRef<HTMLVideoElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const noteBox = useRef<HTMLTextAreaElement | null>(null);
  const runId = row?.runId ?? null;
  const clip = row?.status === "succeeded" && row.output?.mediaKind === "video";
  const still = row?.status === "succeeded" && row.output?.mediaKind === "image";

  const [frames, setFrames] = useState<TakeFrames | null>(null);
  const [framesError, setFramesError] = useState<string | null>(null);
  const counted = frames && frames.runId === runId ? frames : null;
  const transport = useLabTransport([player], counted ? { frameSeconds: 1 / counted.fps, clockFrames: counted.frames } : {});

  const [note, setNote] = useState("");
  /* The note as the route last gave it for this take: what an edit is measured against. Null while it is read. */
  const [noteBase, setNoteBase] = useState<{ readonly runId: string; readonly text: string } | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
  /* What was typed and not yet answered, by take: kept across a neighbour, a close and a refusal until it is saved. */
  const drafts = useRef(new Map<string, string>());
  /* What is on its way, by take: leaving the box and then the take sends it once. The writes go one at a time, in order. */
  const sending = useRef(new Map<string, string>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  /* The caret when the box was left, for a mark made from the take's keys; and where to put it after a mark. */
  const caret = useRef<{ start: number; end: number } | null>(null);
  const placeCaret = useRef<number | null>(null);
  const live = useRef({ runId, onChanged });
  live.current = { runId, onChanged };
  const noteReady = runId !== null && noteBase?.runId === runId;

  /* Send a take's typed note, if it has one that is not already on its way. */
  const flush = (id: string) => {
    const text = drafts.current.get(id);
    if (text === undefined || sending.current.get(id) === text) return;
    sending.current.set(id, text);
    queue.current = queue.current.then(async () => {
      try {
        const written = await patchLabRunCuration(id, { note: text });
        if (drafts.current.get(id) === text) drafts.current.delete(id);
        if (live.current.runId === id) {
          setNoteBase({ runId: id, text: written?.note ?? text });
          setSaved({ ok: true, text: "Saved." });
        }
        if (written) live.current.onChanged?.(written);
      } catch (cause) {
        const words = cause instanceof Error ? cause.message : String(cause);
        setSaved({ ok: false, text: live.current.runId === id ? `Not saved: ${words}` : `The note on ${id.slice(0, 8)} was not saved: ${words} Its text is kept; it is sent again when that take's note is left.` });
      } finally {
        if (sending.current.get(id) === text) sending.current.delete(id);
      }
    });
  };

  /* The take's note, read from its row; leaving the take sends what was typed in it. */
  useEffect(() => {
    setSaved(null);
    setNoteError(null);
    setNoteBase(null);
    caret.current = null;
    if (!runId) {
      setNote("");
      return;
    }
    setNote(drafts.current.get(runId) ?? "");
    const controller = new AbortController();
    fetch(`/api/lab/runs?ids=${runId}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readLabError(response));
        const body = (await response.json()) as { runs?: { runId?: unknown; note?: unknown }[] };
        const found = body.runs?.find((entry) => entry.runId === runId);
        if (!found || typeof found.note !== "string") throw new Error("the take's row came back without its note.");
        const text = found.note;
        const kept = drafts.current.get(runId);
        if (kept === text) drafts.current.delete(runId);
        setNoteBase({ runId, text });
        setNote(kept ?? text);
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setNoteError(cause instanceof Error ? cause.message : String(cause)); });
    return () => {
      controller.abort();
      flush(runId);
    };
  }, [runId]);

  /* A clip's frames, counted from its own file after the dwell (arrowing past a take asks for nothing). */
  useEffect(() => {
    setFramesError(null);
    if (!runId || !clip) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/lab/runs/${runId}/frames`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(await readLabError(response));
          const read = ((await response.json()) as { facts?: { frames?: unknown; fps?: unknown; width?: unknown; height?: unknown; pixelFormat?: unknown; streamFormat?: unknown; takeSha256?: unknown } }).facts;
          if (typeof read?.frames !== "number" || !(read.frames > 0) || typeof read.fps !== "number" || !(read.fps > 0)) throw new Error("the answer carried no frame count or rate.");
          const text = (value: unknown) => (typeof value === "string" && value ? value : null);
          setFrames({ runId, frames: read.frames, fps: read.fps, width: typeof read.width === "number" ? read.width : 0, height: typeof read.height === "number" ? read.height : 0, pixelFormat: text(read.pixelFormat), streamFormat: text(read.streamFormat), takeSha256: text(read.takeSha256) });
        })
        .catch((cause: unknown) => { if (!controller.signal.aborted) setFramesError(cause instanceof Error ? cause.message : String(cause)); });
    }, FRAMES_DWELL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [runId, clip]);

  /* The take's receipt, after the same dwell; and the adapters, once, only when a receipt binds one. */
  const [recipe, setRecipe] = useState<{ readonly runId: string; readonly recipe: LabRecipe | null } | null>(null);
  const [adapters, setAdapters] = useState<readonly LabTakeAdapterName[] | null>(null);
  const adaptersAsked = useRef(false);
  const finished = row?.status === "succeeded";
  useEffect(() => {
    if (!runId || !finished) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => fetch(`/api/lab/recipe/${runId}`, { cache: "no-store", signal: controller.signal }))
        .then(async (response) => (response.ok ? ((await response.json()) as { recipe?: LabRecipe }).recipe ?? null : null))
        .then((read) => {
          if (controller.signal.aborted) return;
          setRecipe({ runId, recipe: read });
          const adapter = read?.bindings.find((binding) => binding.slot === "adapter")?.value;
          if (!adapterShaFromLoraName(adapter) || adaptersAsked.current) return;
          adaptersAsked.current = true;
          return fetch(LAB_ADAPTER_PICKER_URL, { cache: "no-store" })
            .then(async (response) => (response.ok ? ((await response.json()) as { adapters?: LabTakeAdapterName[] }).adapters ?? [] : []))
            .then((list) => setAdapters(list))
            .catch(() => { adaptersAsked.current = false; });
        })
        .catch(() => { if (!controller.signal.aborted) setRecipe({ runId, recipe: null }); });
    }, FRAMES_DWELL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [runId, finished]);
  const facts = row ? labTakeFacts({ askedSeed: row.seed, file: counted ? { ...counted, takeSha256: counted.takeSha256 ?? "" } : null, recipe: recipe?.runId === runId ? recipe.recipe : null, adapters: adapters ?? [] }).filter((fact) => fact.label !== "File" || Boolean(counted?.takeSha256)) : [];
  const retaken = facts.find((fact) => fact.notice) ?? null;

  /* After a mark: the box has the keys, the caret after what was put. */
  useEffect(() => {
    const at = placeCaret.current;
    const box = noteBox.current;
    if (at === null || !box) return;
    placeCaret.current = null;
    box.focus();
    box.setSelectionRange(at, at);
  });

  const edit = (text: string) => {
    setNote(text);
    if (!runId) return;
    if (noteBase?.runId === runId && text === noteBase.text) drafts.current.delete(runId);
    else drafts.current.set(runId, text);
  };
  const mark = () => {
    if (!noteReady) return;
    const at = transport.moment();
    transport.pause();
    const moment = labMomentText(at.seconds, at.frame, transport.fps);
    const box = noteBox.current;
    const where = box && globalThis.document?.activeElement === box ? { start: box.selectionStart, end: box.selectionEnd } : caret.current ?? { start: note.length, end: note.length };
    const next = labInsertMoment(note, where.start, where.end, moment);
    if (next.text.length > NOTE_MAX) {
      setSaved({ ok: false, text: `A note holds ${NOTE_MAX} characters, so ${moment} was not put in.` });
      return;
    }
    edit(next.text);
    caret.current = { start: next.caret, end: next.caret };
    placeCaret.current = next.caret;
  };
  /* A moment in the note: paused on the frame it names, or on the frame its time falls in. */
  const goTo = (moment: LabNoteMoment) => {
    if (transport.fps !== null && transport.frameTotal !== null) transport.seekFrame(moment.frame ?? labFrameAtTime(moment.seconds, transport.fps, transport.frameTotal));
    else transport.seek(moment.seconds);
  };
  const noteKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      /* Esc leaves the box (saving it) and gives the take its keys back; a second Esc closes Quick look. */
      event.preventDefault();
      event.stopPropagation();
      if (runId) flush(runId);
      root.current?.focus();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (runId) flush(runId);
    }
  };

  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const action = labTakeKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: event.target as HTMLElement }, "quicklook");
    if (!action) return;
    if (action.kind === "close" && event.key === "Escape") return; /* the Modal's own Esc */
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "close") onClose();
    else if (action.kind === "neighbour") onNeighbour(action.direction);
    else if (action.kind === "scrub") transport.step(action.direction);
    else if (action.kind === "play") transport.toggle();
    else if (action.kind === "fit") setOneToOne((value) => !value);
    else if (action.kind === "open" && row) onOpenInInspector?.(row.runId);
  };
  const lane = row ? labTakeLane(row.mode, row.packageId) : null;
  const rendered = row?.startedAt && row.finishedAt ? labDurationText(Date.parse(row.finishedAt) - Date.parse(row.startedAt)) : null;
  const original = row?.output ? labMediaUrl(row.output.ref) : null;
  const moments = clip ? labNoteMoments(note) : [];
  return (
    <Modal open={open && row !== null} onClose={onClose} labelledBy="take-quick-look-title" className="max-w-none! w-[min(96vw,1500px)]">
      {row && (
        <div ref={root} data-take-quick-look={row.runId} tabIndex={-1} data-autofocus onKeyDown={key} className={cn("grid h-[86vh] gap-4 p-4 outline-none", DETAIL_OVERLAY_COLUMNS)}>
          <div className="flex min-h-0 min-w-0 flex-col gap-2">
            <div className={cn("relative min-h-0 flex-1 rounded-lg border border-line bg-black", oneToOne ? "overflow-auto" : "flex items-center justify-center overflow-hidden")}>
              {clip ? (
                <video
                  key={row.runId}
                  ref={player}
                  src={labRunPlayableUrl(row.runId)}
                  muted
                  loop
                  playsInline
                  autoPlay
                  preload="auto"
                  {...transport.events}
                  className={oneToOne ? "max-w-none" : "h-full w-full object-contain"}
                />
              ) : still && row.output ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={labMediaUrl(row.output.ref)} alt={`Take ${row.runId.slice(0, 8)}`} className={oneToOne ? "max-w-none" : "h-full w-full object-contain"} />
              ) : (
                <p className="text-xs uppercase tracking-wider text-muted">{row.status} · nothing to look at</p>
              )}
              <DetailNavButton label="Previous take" side="left" onClick={() => onNeighbour(-1)}>‹</DetailNavButton>
              <DetailNavButton label="Next take" side="right" onClick={() => onNeighbour(1)}>›</DetailNavButton>
              <DetailCounter index={position?.index ?? null} total={position?.total ?? null} noun="take" />
            </div>
            {clip && (
              <div className="shrink-0 space-y-1 rounded-md border border-line bg-panel px-3 py-1.5">
                <LabTransportBar transport={transport} scrubLabel="Scrub the take" note="K play · , . a frame · F fit / 1:1 · ← → next take" />
                {framesError && <p className="text-2xs text-muted">The frames could not be counted ({framesError}), so the bar shows the time only.</p>}
              </div>
            )}
          </div>

          <aside className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto">
            <div>
              <div className="text-2xs uppercase tracking-[0.14em] text-muted">{`${row.mode} · ${lane?.chip ?? ""}`}</div>
              <Heading as="h3" id="take-quick-look-title" className="font-mono">{row.runId.slice(0, 8)}</Heading>
            </div>
            <dl className={cn(PANEL_2, "space-y-2 p-3 text-meta")}>
              <Fact label="Engine" value={labTakeShortPackage(row.packageId)} mono />
              <Fact label="Seed (asked)" value={String(row.seed)} mono />
              <Fact label="Status" value={row.status} />
              {rendered && <Fact label="Rendered in" value={rendered} />}
              <Fact label="Made" value={row.createdAt.slice(0, 16).replace("T", " ")} mono />
              {facts.map((fact) => <Fact key={fact.label} label={fact.label} value={fact.value} mono={fact.mono} tone={fact.notice ? "warm" : undefined} />)}
            </dl>
            {retaken?.title && <p data-take-quick-look-retaken className="-mt-2 text-2xs leading-relaxed text-warm">{retaken.title}</p>}
            {row.promptPreview && (
              <div className="space-y-1">
                <p className="text-2xs font-semibold uppercase tracking-wider text-muted">Words</p>
                <p className={cn(WELL, "max-h-48 overflow-y-auto whitespace-pre-wrap break-words px-2.5 py-2 text-meta leading-relaxed text-fg/90")}>
                  {`${row.promptCut?.start ? "…" : ""}${row.promptPreview}${row.promptCut?.end ? "…" : ""}`}
                </p>
              </div>
            )}
            {(row.tags?.length ?? 0) > 0 && (
              <div className="flex flex-wrap gap-1">
                {row.tags.map((tag) => <span key={tag} className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-2xs text-accent">#{tag}</span>)}
              </div>
            )}
            <section data-take-quick-look-note={row.runId} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-2xs font-semibold uppercase tracking-wider text-muted">Note</p>
                {clip && (
                  <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={mark} disabled={!noteReady} title="Pause, and put this moment's time and frame in the note at the caret" className={buttonClass("subtle", "xs")}>
                    Mark this moment
                  </button>
                )}
              </div>
              <textarea
                ref={noteBox}
                aria-label="Note"
                value={note}
                disabled={!noteReady}
                onChange={(event) => edit(event.target.value)}
                onBlur={(event) => { caret.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; if (runId) flush(runId); }}
                onKeyDown={noteKey}
                rows={4}
                maxLength={NOTE_MAX}
                placeholder={noteReady ? "What you see, and when: Mark this moment puts the frame here." : "Reading the note…"}
                className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs leading-relaxed text-fg placeholder:text-muted disabled:opacity-60"
              />
              {noteReady && <p className="text-3xs text-muted">Saved when you leave the box, or with Ctrl+Enter. Esc leaves it and gives the take its keys back.</p>}
              {moments.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-2xs text-muted">Go to</span>
                  {moments.map((moment) => (
                    <button key={`${moment.start}:${moment.text}`} type="button" onClick={() => goTo(moment)} title={`Pause on ${moment.text}`} className={chipClass(false, "xs", "font-mono tabular-nums")}>
                      {moment.text}
                    </button>
                  ))}
                </div>
              )}
              {noteError && <p className="text-2xs text-danger">The note could not be read, so it is not offered for editing here: {noteError}</p>}
              {saved && <p className={cn("text-2xs", saved.ok ? "text-good" : "text-danger")}>{saved.text}</p>}
            </section>
            <div className="mt-auto grid gap-2">
              {onOpenInInspector && (
                <button type="button" onClick={() => onOpenInInspector(row.runId)} className="focusable rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-xs text-accent hover:bg-accent/20">
                  Open in the inspector (Enter)
                </button>
              )}
              <button type="button" aria-pressed={oneToOne} onClick={() => setOneToOne((value) => !value)} className={buttonClass("subtle", "sm")}>
                {oneToOne ? "1:1 · its own pixels (F)" : "Fit to the window (F)"}
              </button>
              {original && (
                <a href={original} target="_blank" rel="noreferrer" className="focusable rounded-md border border-line px-3 py-2 text-center text-xs text-muted hover:border-line-strong hover:text-fg">
                  The original file ↗
                </a>
              )}
              <button type="button" onClick={onClose} aria-label="Close Quick look" className="focusable rounded-md border border-line px-3 py-2 text-xs text-muted hover:text-fg">
                Close
              </button>
            </div>
          </aside>
        </div>
      )}
    </Modal>
  );
}
