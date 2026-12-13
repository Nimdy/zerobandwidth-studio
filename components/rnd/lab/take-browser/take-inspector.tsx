"use client";
import { LabEarlyFaceObservations } from "@/components/rnd/lab/early-face-observations";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Badge, SectionLabel, buttonClass, WELL } from "@/components/ui/primitives";
import { isLabTerminal, labRunPlayableUrl } from "@/lib/lab/lab-view";
import type { LabReproduction, LabRunListing } from "@/lib/lab/lab-store";
import { LAB_STATUS_TONE, labTakeLane, labTakeShortPackage } from "@/lib/lab/lab-take-lanes";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { labVerdictLabel, type LabVerdictRecord } from "@/lib/lab/lab-verdicts";
import { LabTakeFrames } from "@/components/rnd/lab/take-frames";
import { LabSendToShot } from "@/components/rnd/lab/send-to-shot";
import { LabRecipeCard } from "@/components/rnd/lab/recipe-card";
import { patchLabRunCuration, readLabError, useLabRunActions, type LabInputView } from "@/components/rnd/lab/use-lab-run-actions";
import { LAB_TAKE_TONE_CHIP, labDurationText } from "@/components/rnd/lab/take-browser/take-tile";
import { LabTakePoster, labRestingCell, type LabPosterRest } from "@/components/rnd/lab/take-browser/take-poster";
import { LabTakeChainJob } from "@/components/rnd/lab/take-browser/take-chain-job";
import { useLabPoster } from "@/components/rnd/lab/take-browser/use-lab-poster";
import { LabTakeLive } from "@/components/rnd/lab/lab-run-live";

/**
 * THE INSPECTOR: the open take, docked beside the grid from stage-fit up (a
 * full-screen sheet below it). Everything about one take, with its media held
 * at the top of the pane while the rest scrolls under it:
 *
 *  1. id, tool, lane, engine, "seed N (asked)" (the executed seed is the
 *     receipt's, in the recipe card at the end), status and render time; ‹ ›
 *     step through the grid, Quick look, close.
 *  2. The take: a clip with its frame scrubber (Use this frame), a still at
 *     1280 with Send to shot, or its status while it is in flight.
 *  3. The honest lines: the Run's own error, its Reproduce measurement,
 *     "succeeded but not settled", a break-test's "never a result".
 *  4. Curation: the star, tag chips (Enter adds, Backspace removes, each a
 *     PATCH of the whole list) and the note (saved on leaving it or Ctrl+Enter),
 *     every answer said: "Saved" or the route's refusal word for word.
 *  5. Actions, buttons only: Reproduce, New seed, Use as input, Animate,
 *     Upscale this, Video → Video, Visualize, Compare with parent, Ladder from
 *     this, the receipt.
 *  6. Family: parent, children, the same words, pictures and engine, the same
 *     start picture, the lineage; each sets the search (counts read after the
 *     dwell).
 *  7. Verdicts given on it, each a Compare of that pair. 8. Its recipe.
 *  9. Delete… (to the Trash, through the delete dialog). A take in the Trash
 *     says so under its header, with Restore and Delete permanently…; a take
 *     deleted for good says that once, offers only its receipt (no star, tag,
 *     note or action: each would be refused), and, when its purge left a file
 *     behind, what is left and "Delete what remains…"; a deleted parent is
 *     named as deleted.
 *
 * THE DETAIL IS READ AFTER A 300 ms DWELL, and the previous read is aborted:
 * `GET /api/lab/runs/[id]` measures a reproduction by decoding both takes, so
 * the inspector follows the keyboard's focus only once it rests. So is
 * everything else that costs the Spark (review, 2026-09-28: 60 arrow keys with
 * the inspector open asked for 59 players, 59 frame counts, 60 recipes and 69
 * receipt prefetches, and a 10-bit take's /playable starts an x264 proxy that
 * nothing stops): until the dwell a clip is its tile's own poster (the 320
 * sprite the grid already holds and has decoded), at the tile's resting cell,
 * and a still its tile's poster; the player (opening on that cell,
 * paused), its frame count, the 1280 still and the recipe arrive after it, and
 * the receipt link never prefetches. A still is drawn from the poster route,
 * read from disk, so it shows while ComfyUI is stopped.
 */

export type LabTakeInspectorPlace =
  | { readonly state: "in" | "finding" }
  | { readonly state: "out"; readonly onShow: () => void };

interface RunDetail {
  readonly run: LabRunListing;
  readonly intent: Readonly<Record<string, unknown>> | null;
  readonly parent: LabRunListing | null;
  readonly children: readonly LabRunListing[];
  readonly reproduction: LabReproduction | null;
}

export interface LabInspectorHandoffs {
  readonly onUseAsInput?: (input: LabInputView) => void;
  readonly onSendToVideo?: (input: LabInputView) => void;
  readonly onSendClip?: (tool: "upscale" | "v2v" | "retake" | "extend", run: LabTakeRow) => void;
  readonly onVisualize?: (runId: string) => void;
  readonly onCompare?: (a: string | null, b: string) => void;
  readonly onLadder?: (runIds: readonly string[]) => void;
  /** Delete… (the Trash), Restore and Delete permanently… (from the Trash). */
  readonly onDelete?: (runId: string) => void;
  readonly onRestore?: (runId: string) => void;
  readonly onPurge?: (runId: string) => void;
}

const DWELL_MS = 300;

async function count(q: string, signal: AbortSignal): Promise<number | null> {
  const response = await fetch(`/api/lab/runs?${new URLSearchParams({ q, count: "1", limit: "1", fields: "tile", takes: "1" }).toString()}`, { cache: "no-store", signal });
  if (!response.ok) return null;
  return ((await response.json()) as { total?: number }).total ?? null;
}

export function LabTakeInspector({
  row,
  tagSuggestions,
  focusRequest,
  paused,
  onClose,
  onStep,
  place = { state: "in" },
  rest = "auto",
  onQuickLook,
  onOpen,
  onSearch,
  onChanged,
  curated = null,
  onAdmitted,
  handoffs,
  className,
}: {
  /** The take as the grid knows it: what is drawn before the detail arrives. */
  row: LabTakeRow;
  /** Whether the take is in the grid (‹ › step through it), still being found in its day, or not in this search. */
  place?: LabTakeInspectorPlace;
  /** Which cell the grid's tiles rest on: the player opens there. */
  rest?: LabPosterRest;
  tagSuggestions: readonly string[];
  /** `t` / `n` from the browser: focus the tag input or the note. */
  focusRequest: { readonly what: "tag" | "note"; readonly at: number } | null;
  /** Quick look is open over it: its player pauses (at most two <video> at once). */
  paused: boolean;
  onClose: () => void;
  onStep: (direction: 1 | -1) => void;
  onQuickLook: () => void;
  onOpen: (runId: string) => void;
  onSearch: (q: string) => void;
  /** A curation write landed: its answer, for the grid and the facets. */
  onChanged: (run: LabRunListing) => void;
  /** A curation written elsewhere (Quick look's note): drawn here when it is this take's, so an edit here starts from it. */
  curated?: LabRunListing | null;
  onAdmitted: (runIds: readonly string[]) => void;
  handoffs: LabInspectorHandoffs;
  className?: string;
}) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  /* The detail read's 410: the take was deleted permanently (said once, by the banner, never as an error line). */
  const [deletedAt, setDeletedAt] = useState<string | null>(null);
  /* A deleted take's leftovers (what its purge could not remove), read from its manifest after the dwell. */
  const [leftover, setLeftover] = useState<{ files: number; bytes: number } | null>(null);
  const [verdicts, setVerdicts] = useState<LabVerdictRecord[] | null>(null);
  const [family, setFamily] = useState<{ same: number | null; picture: number | null }>({ same: null, picture: null });
  const [tagDraft, setTagDraft] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
  /* The dwell has passed on this take: the player, its frames, the 1280 still and the recipe may be asked for. */
  const [settled, setSettled] = useState(false);
  const root = useRef<HTMLElement | null>(null);
  const tagInput = useRef<HTMLInputElement | null>(null);
  const noteInput = useRef<HTMLTextAreaElement | null>(null);
  const runId = row.runId;
  const run = detail?.run.runId === runId ? detail.run : null;
  const starred = run?.starred ?? row.starred;
  const tags = run?.tags ?? row.tags;
  const actions = useLabRunActions({ runId, starred }, { onAdmitted, onUseAsInput: handoffs.onUseAsInput, onSendToVideo: handoffs.onSendToVideo });

  /* The detail, the verdicts and the family counts: after the dwell, the previous read aborted. */
  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    setDeletedAt(null);
    setLeftover(null);
    setVerdicts(null);
    setFamily({ same: null, picture: null });
    setSaved(null);
    setTagDraft("");
    setSettled(false);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSettled(true);
      fetch(`/api/lab/runs/${runId}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (response.status === 410) {
            const gone = (await response.json().catch(() => null)) as { code?: string; run?: { purgedAt?: string | null } } | null;
            if (gone?.code === "deleted") {
              setDeletedAt(gone.run?.purgedAt ?? row.purgedAt ?? "");
              /* What its purge left, if anything: the manifest of a deleted take lists only that. */
              const read = await fetch(`/api/lab/runs/delete-manifest?${new URLSearchParams({ ids: runId, for: "purge" }).toString()}`, { cache: "no-store", signal: controller.signal }).catch(() => null);
              const manifest = read?.ok ? ((await read.json()) as { takes?: { refusal: unknown; remove: { files: { files: number; bytes: number }[] } }[] }) : null;
              const take = manifest?.takes?.[0];
              if (take && !take.refusal && take.remove.files.length) {
                setLeftover({ files: take.remove.files.reduce((sum, file) => sum + file.files, 0), bytes: take.remove.files.reduce((sum, file) => sum + file.bytes, 0) });
              }
              return;
            }
          }
          if (!response.ok) throw new Error(await readLabError(response));
          const body = (await response.json()) as RunDetail;
          setDetail(body);
          setNote(body.run.note);
          const inputs = Array.isArray(body.intent?.inputs) ? (body.intent!.inputs as unknown[]).filter((entry): entry is string => typeof entry === "string") : [];
          const [same, picture] = await Promise.all([
            count(`same:${runId.slice(0, 8)}`, controller.signal).catch(() => null),
            inputs[0] ? count(`input:${inputs[0].slice(0, 12)}`, controller.signal).catch(() => null) : Promise.resolve(null),
          ]);
          setFamily({ same, picture });
        })
        .catch((cause: unknown) => { if (!controller.signal.aborted) setDetailError(cause instanceof Error ? cause.message : String(cause)); });
      fetch(`/api/lab/verdicts?run=${runId}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => { if (response.ok) setVerdicts(((await response.json()) as { verdicts: LabVerdictRecord[] }).verdicts); })
        .catch(() => undefined);
    }, DWELL_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [runId]);

  useEffect(() => {
    if (!focusRequest) return;
    (focusRequest.what === "tag" ? tagInput.current : noteInput.current)?.focus();
  }, [focusRequest?.at]);

  /*
   * Quick look wrote this take's curation (its note) while the inspector held the older answer: the inspector
   * draws what was written, or a later edit of its note would send the older text and undo Quick look's.
   */
  useEffect(() => {
    if (!curated || curated.runId !== runId) return;
    setDetail((current) => (current && current.run.runId === runId ? { ...current, run: curated } : current));
    setNote(curated.note);
  }, [curated]);

  /* Quick look over the inspector: its player waits. */
  useEffect(() => {
    if (!paused) return;
    for (const video of root.current?.querySelectorAll("video") ?? []) video.pause();
  }, [paused]);

  const write = async (patch: { starred?: boolean; tags?: readonly string[]; note?: string }) => {
    setSaved(null);
    try {
      const written = await patchLabRunCuration(runId, patch);
      if (!written) throw new Error("The curation route answered without the take.");
      setDetail((current) => (current && current.run.runId === runId ? { ...current, run: written } : current));
      setSaved({ ok: true, text: "Saved." });
      onChanged(written);
    } catch (cause) {
      setSaved({ ok: false, text: cause instanceof Error ? cause.message : String(cause) });
    }
  };
  const addTag = () => {
    const tag = tagDraft.trim();
    if (!tag) return;
    setTagDraft("");
    if (tags.some((entry) => entry.toLowerCase() === tag.toLowerCase())) return;
    void write({ tags: [...tags, tag] });
  };
  const tagKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); addTag(); }
    else if (event.key === "Backspace" && !tagDraft && tags.length) { event.preventDefault(); void write({ tags: tags.slice(0, -1) }); }
  };
  const noteKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void write({ note }); }
  };

  const lane = labTakeLane(row.mode, row.packageId);
  /* A research take (a research capture's card, a research view) is read here only: nothing renders from it or hands it on. */
  const research = lane.lane === "research";
  const status = run?.status ?? row.status;
  const finished = isLabTerminal(status);
  const output = run?.output ?? (row.output ? { ...row.output, byteLength: 0 } : null);
  const clip = status === "succeeded" && output?.mediaKind === "video";
  const still = status === "succeeded" && output?.mediaKind === "image";
  const rendered = row.startedAt && row.finishedAt ? labDurationText(Date.parse(row.finishedAt) - Date.parse(row.startedAt)) : null;
  const id8 = runId.slice(0, 8);
  const parentId = run?.parentRunId ?? row.parentRunId;
  const childCount = detail?.children.length ?? row.children;
  const tile = run ? { ...row, status: run.status, starred: run.starred, tags: run.tags } : row;
  const small = "focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:border-line-strong hover:text-fg disabled:opacity-50";
  /* A still at once as its tile holds it (the poster route: disk, never ComfyUI), at 1280 after the dwell. */
  const stillSmall = useLabPoster(still ? runId : null, 320, still);
  const stillLarge = useLabPoster(still ? runId : null, 1280, still && settled);
  const stillSrc = stillLarge.src ?? stillSmall.src;
  const stepReason = place.state === "finding" ? "Finding this take in its day…" : place.state === "out" ? "This take is not in the search, so ‹ › have nothing to step through." : null;
  const trashedAt = run?.trashedAt ?? row.trashedAt ?? null;
  const purgedAt = run?.purgedAt ?? row.purgedAt ?? deletedAt ?? null;
  const deleted = purgedAt !== null;
  const parent = detail?.parent && detail.parent.runId === parentId ? detail.parent : null;
  const parentGone = parent?.purgedAt ? "deleted" : parent?.trashedAt ? "in the Trash" : null;

  return (
    <section ref={root} data-take-inspector={runId} aria-label={`Take ${id8}`} className={cn("flex min-h-0 min-w-0 flex-col", className)}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/60 bg-panel px-3 py-2">
        <span className="font-mono text-xs text-fg">{id8}</span>
        <span className="text-meta text-muted">{row.mode}</span>
        <span className={cn("rounded border px-1 text-3xs font-semibold uppercase tracking-wider", LAB_TAKE_TONE_CHIP[lane.tone])}>{lane.chip}</span>
        <span title={row.packageId} className="min-w-0 truncate font-mono text-2xs text-muted">{labTakeShortPackage(row.packageId)}</span>
        <span className="font-mono text-2xs text-muted" title="the seed this Run was asked for; the recipe below reads the one that ran from the receipt">seed {row.seed} (asked)</span>
        <span className={cn("text-2xs uppercase tracking-wider", LAB_STATUS_TONE[status] ?? "text-muted")}>{status}</span>
        {rendered && <span className="text-2xs text-muted">{rendered}</span>}
        <span className="ml-auto flex items-center gap-0.5">
          <button type="button" aria-label="Previous take" title={stepReason ?? "The take before it in the grid"} onClick={() => onStep(-1)} disabled={place.state !== "in"} className={buttonClass("ghost", "xs")}>‹</button>
          <button type="button" aria-label="Next take" title={stepReason ?? "The take after it in the grid"} onClick={() => onStep(1)} disabled={place.state !== "in"} className={buttonClass("ghost", "xs")}>›</button>
          <button type="button" aria-label="Quick look" title="Quick look (Space)" onClick={onQuickLook} disabled={!finished || !output || deleted} className={buttonClass("ghost", "xs")}>⤢</button>
          <button type="button" aria-label="Close the take" title="Close (Esc)" onClick={onClose} className={buttonClass("ghost", "xs")}>✕</button>
        </span>
      </header>
      {deleted ? (
        <p data-take-purged className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/60 bg-danger/10 px-3 py-1 text-2xs text-danger">
          {`Deleted permanently${purgedAt ? ` ${purgedAt.slice(0, 10)}` : ""}: its files and history are gone; its receipt stays.`}
          {leftover && (
            <>
              <span data-take-leftover className="text-warm">{`${leftover.files} file${leftover.files === 1 ? "" : "s"} of it could not be removed and ${leftover.files === 1 ? "is" : "are"} still on disk.`}</span>
              {handoffs.onPurge && <button type="button" data-take-inspector-finish onClick={() => handoffs.onPurge!(runId)} className="focusable rounded border border-danger/50 px-1.5 text-danger hover:bg-danger/10">Delete what remains…</button>}
            </>
          )}
        </p>
      ) : trashedAt ? (
        <p data-take-trashed className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/60 bg-warm/10 px-3 py-1 text-2xs text-warm">
          In the Trash since {trashedAt.slice(0, 10)}: in no listing or picker, nothing removed.
          {handoffs.onRestore && <button type="button" data-take-inspector-restore onClick={() => handoffs.onRestore!(runId)} className="focusable rounded border border-warm/50 px-1.5 text-warm hover:bg-warm/15">Restore</button>}
          {handoffs.onPurge && <button type="button" data-take-inspector-purge onClick={() => handoffs.onPurge!(runId)} className="focusable rounded border border-danger/50 px-1.5 text-danger hover:bg-danger/10">Delete permanently…</button>}
        </p>
      ) : null}
      {place.state === "out" && !deleted && (
        <p data-take-not-in-search className="flex flex-wrap items-center gap-x-2 border-b border-line/60 bg-warm/10 px-3 py-1 text-2xs text-warm">
          Not in this search: ‹ › step through the grid, and this take is not in it.
          <button type="button" onClick={place.onShow} className="focusable rounded border border-warm/50 px-1.5 text-warm hover:bg-warm/15">Show it</button>
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* The take holds its place while everything under it scrolls. */}
        <div className="sticky top-0 z-10 space-y-1 border-b border-line/60 bg-panel p-2">
          {deleted ? (
            <p data-take-inspector-deleted className="rounded border border-dashed border-line bg-bg/60 px-3 py-6 text-center text-xs uppercase tracking-wider text-muted">deleted permanently · receipt kept</p>
          ) : clip && settled ? (
            row.chainId
              ? <LabTakeChainJob chainId={row.chainId} ready={settled} fallback={<LabTakeFrames key={runId} runId={runId} src={labRunPlayableUrl(runId)} className="aspect-video" startCell={labRestingCell(row.mode, rest)} saveFrames={!research} onUseAsInput={research ? undefined : handoffs.onUseAsInput} onSendToVideo={research ? undefined : handoffs.onSendToVideo} />} />
              : <LabTakeFrames key={runId} runId={runId} src={labRunPlayableUrl(runId)} className="aspect-video" startCell={labRestingCell(row.mode, rest)} saveFrames={!research} onUseAsInput={research ? undefined : handoffs.onUseAsInput} onSendToVideo={research ? undefined : handoffs.onSendToVideo} />
          ) : clip ? (
            <div className="space-y-2">
              <div data-take-inspector-poster className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border border-line bg-black">
                {/* The tile's own 320 sprite: already held and decoded by the grid, so a key that moves on paints no new image. */}
                <LabTakePoster runId={runId} mode={row.mode} width={320} rest={rest} alt={`Take ${id8}`} className="h-full w-full" />
              </div>
              <p className="rounded-md border border-line/70 bg-bg/40 px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider text-muted">{research ? "Frame" : "Use this frame"}</p>
            </div>
          ) : still && output ? (
            <>
              <button type="button" data-take-inspector-look onClick={onQuickLook} title="Look at it large, with what it is beside it (Space)" aria-label={`Look at take ${id8} large`} className="focusable block w-full cursor-zoom-in rounded">
                {stillSrc ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img data-take-inspector-still src={stillSrc} alt={`Lab result ${id8}`} className="max-h-[50dvh] w-full rounded border border-line object-contain" />
                ) : (
                  <span className={cn("flex aspect-video w-full items-center justify-center rounded border border-line text-2xs uppercase tracking-wider", stillSmall.state === "error" ? "text-danger" : "text-muted")}>
                    {stillSmall.state === "gone" ? "file gone · receipt kept" : stillSmall.state === "error" ? stillSmall.error : "drawing…"}
                  </span>
                )}
              </button>
              {!research && <LabSendToShot key={runId} source={{ kind: "lab-run", runId }} />}
            </>
          ) : !finished && !deleted ? (
            /* Queued or being made: what it is doing, as it goes (owner, 2026-12-06: "RUNNING…" read as broken). */
            <LabTakeLive key={runId} run={{ runId, status, startedAt: run?.startedAt ?? row.startedAt, createdAt: row.createdAt }} />
          ) : (
            <p className={cn("rounded border border-line bg-bg/60 px-3 py-6 text-center text-xs uppercase tracking-wider", LAB_STATUS_TONE[status] ?? "text-muted")}>
              {finished ? (status === "succeeded" ? "succeeded · no output" : `${status} · no picture`) : `${status}…`}
            </p>
          )}
        </div>

        <div className="space-y-3 p-3">
          <div className="space-y-1 text-meta">
            {(run?.lastError ?? row.lastError) && status === "failed" && <p className="whitespace-pre-wrap break-words text-danger">{run?.lastError ?? row.lastError}</p>}
            {detail?.reproduction && (
              <p className={detail.reproduction.byteIdentical ? "text-good" : "text-warm"}>Reproduction of {detail.reproduction.of.slice(0, 8)}: {detail.reproduction.note}</p>
            )}
            {status === "succeeded" && (run ? run.settledAt === null : row.settledAt === null) && <p className="text-warm">succeeded but not settled: its output is not adopted yet.</p>}
            {lane.lane === "breaktest" && <p className="text-danger">A break-test take: the real pass was batched on purpose to prove the observer can fail. It is never a result.</p>}
            {lane.lane === "retired" && <p className="text-muted">Its package is no longer offered; its receipt still says what ran.</p>}
            {research && <p data-take-research className="text-muted">A research take: it is read here only. Nothing renders from it, and it never becomes an input, a tool's source, a saved frame or a shot's picture.</p>}
            {detailError && <p className="text-danger">{detailError}</p>}
          </div>

          {deleted ? (
            /* Nothing of it is left to curate or act on: every one of those would be refused (410). Its receipt stays. */
            <section data-take-inspector-deleted-actions className="space-y-1.5">
              <SectionLabel as="h3">What is left of it</SectionLabel>
              <div className="flex flex-wrap gap-1">
                <Link href={`/runs/${runId}`} target="_blank" prefetch={false} className="focusable rounded-md px-2 py-1 text-meta text-accent hover:underline">Receipt ↗</Link>
                {parentId && (
                  <button type="button" onClick={() => onOpen(parentId)} disabled={parentGone === "deleted"} className={small}>
                    Parent {parentId.slice(0, 8)}{parentGone ? ` (${parentGone})` : ""}
                  </button>
                )}
              </div>
            </section>
          ) : (
          <>
          <section className="space-y-1.5">
            <SectionLabel as="h3">Your star, tags and note</SectionLabel>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" aria-pressed={starred} onClick={() => void write({ starred: !starred })} className={cn("focusable rounded-md border px-2 py-0.5 text-meta", starred ? "border-warm/60 bg-warm/10 text-warm" : "border-line text-muted hover:text-fg")}>
                {starred ? "★ starred" : "☆ star"}
              </button>
              {tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-0.5 rounded border border-accent/40 bg-accent/10 py-0.5 pl-1.5 pr-0.5 text-2xs text-accent">
                  #{tag}
                  <button type="button" aria-label={`Remove the tag ${tag}`} onClick={() => void write({ tags: tags.filter((entry) => entry !== tag) })} className="focusable rounded px-0.5 hover:text-fg">✕</button>
                </span>
              ))}
              <input
                ref={tagInput}
                aria-label="Add a tag"
                list={`take-tags-${id8}`}
                value={tagDraft}
                maxLength={40}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={tagKey}
                placeholder="+ tag"
                className="focusable h-6 w-24 rounded border border-line bg-panel-2 px-1.5 text-2xs text-fg placeholder:text-muted"
              />
              <datalist id={`take-tags-${id8}`}>{tagSuggestions.map((tag) => <option key={tag} value={tag} />)}</datalist>
            </div>
            <textarea
              ref={noteInput}
              aria-label="Note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => { if (detail && note !== detail.run.note) void write({ note }); }}
              onKeyDown={noteKey}
              rows={2}
              maxLength={2000}
              placeholder="a note (saved when you leave it, or Ctrl+Enter)"
              className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs text-fg placeholder:text-muted"
            />
            {saved && <p className={cn("text-2xs", saved.ok ? "text-good" : "text-danger")}>{saved.text}</p>}
          </section>

          <section className="space-y-1.5">
            <SectionLabel as="h3">Use this take</SectionLabel>
            <div className="flex flex-wrap gap-1">
              {finished && !research && <button type="button" onClick={actions.reproduce} disabled={actions.busy !== null} title="Render it again from the same recipe and seed, to see that it repeats" className={small}>{actions.busy === "reproduce" ? "Reproducing…" : "Reproduce"}</button>}
              {finished && !research && <button type="button" onClick={actions.newSeed} disabled={actions.busy !== null} title="Render the same recipe again with a new seed" className={small}>{actions.busy === "seed" ? "Admitting…" : "New seed"}</button>}
              {still && !research && handoffs.onUseAsInput && <button type="button" onClick={actions.useAsInput} disabled={actions.busy !== null} className={small}>Use as input</button>}
              {still && !research && handoffs.onSendToVideo && <button type="button" onClick={actions.sendToVideo} disabled={actions.busy !== null} className={small}>{actions.busy === "video" ? "Sending…" : "Animate →"}</button>}
              {clip && !research && handoffs.onSendClip && <button type="button" onClick={() => handoffs.onSendClip!("upscale", tile)} className={small}>Upscale this</button>}
              {clip && !research && handoffs.onSendClip && <button type="button" onClick={() => handoffs.onSendClip!("v2v", tile)} className={small}>Video → Video</button>}
              {clip && !research && handoffs.onSendClip && <button type="button" onClick={() => handoffs.onSendClip!("retake", tile)} title="Regenerate one stretch of this clip, its pictures, its sound or both, and keep the rest" className={small}>Retake a stretch</button>}
              {clip && !research && handoffs.onSendClip && <button type="button" onClick={() => handoffs.onSendClip!("extend", tile)} title="Carry this clip on past its last frame: new seconds of pictures and sound after it, the clip itself first" className={small}>Extend this clip</button>}
              {clip && handoffs.onVisualize && <button type="button" onClick={() => handoffs.onVisualize!(runId)} className="focusable rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2 py-1 text-meta text-fg hover:bg-brand-violet/20">Open in Visualize</button>}
              {handoffs.onCompare && <button type="button" onClick={() => handoffs.onCompare!(parentId, runId)} className={small}>{parentId ? "Compare with parent" : "Compare…"}</button>}
              {finished && !research && status === "succeeded" && handoffs.onLadder && <button type="button" onClick={() => handoffs.onLadder!([runId])} className={small}>Ladder from this</button>}
              <Link href={`/runs/${runId}`} target="_blank" prefetch={false} className="focusable rounded-md px-2 py-1 text-meta text-accent hover:underline">Receipt ↗</Link>
              {handoffs.onDelete && !trashedAt && !purgedAt && (
                <button
                  type="button"
                  data-take-inspector-delete
                  onClick={() => handoffs.onDelete!(runId)}
                  disabled={!finished}
                  title={finished ? "Move it to the Trash (Delete key); nothing is removed until the Trash is emptied" : "It is still running: stop it in the queue first"}
                  className="focusable ml-auto rounded-md border border-danger/40 px-2 py-1 text-meta text-danger hover:bg-danger/10 disabled:opacity-50"
                >
                  Delete…
                </button>
              )}
            </div>
            {actions.message && <p className="whitespace-pre-wrap text-2xs text-danger">{actions.message}</p>}
          </section>

          <section className="space-y-1">
            <SectionLabel as="h3">Related takes</SectionLabel>
            <div className="flex flex-wrap gap-1 text-meta">
              {parentId && (
                <button type="button" onClick={() => onOpen(parentId)} disabled={parentGone === "deleted"} title={parentGone === "deleted" ? "Its parent was deleted permanently; its receipt stays at /runs" : undefined} className={small}>
                  Parent {parentId.slice(0, 8)}{parentGone ? ` (${parentGone})` : ""}
                </button>
              )}
              <button type="button" onClick={() => onSearch(`of:${id8}`)} disabled={childCount === 0} className={small}>Children ({childCount})</button>
              <button type="button" onClick={() => onSearch(`same:${id8}`)} className={small} title="the same words, pictures and engine; its slots may differ">Same words, pictures and engine{family.same !== null ? ` (${family.same})` : ""}</button>
              {detail && Array.isArray(detail.intent?.inputs) && typeof (detail.intent!.inputs as unknown[])[0] === "string" && (
                <button type="button" onClick={() => onSearch(`input:${((detail.intent!.inputs as string[])[0]).slice(0, 12)}`)} className={small}>Same start picture{family.picture !== null ? ` (${family.picture})` : ""}</button>
              )}
              <button type="button" onClick={() => onSearch(`lineage:${id8}`)} className={small}>Lineage</button>
            </div>
          </section>

          </>
          )}

          {!deleted && (
          <section className="space-y-1">
            <SectionLabel as="h3">Verdicts from Compare</SectionLabel>
            {verdicts === null ? <p className="text-2xs text-muted">…</p> : verdicts.length === 0 ? <p className="text-2xs text-muted">None given on this take.</p> : (
              <ul className="space-y-0.5">
                {verdicts.map((record) => {
                  const other = record.runA === runId ? record.runB : record.runA;
                  return (
                    <li key={record.verdictId} className="flex flex-wrap items-baseline gap-x-2 text-meta">
                      <Badge tone={record.comparison === "not-controlled" ? "danger" : "muted"}>{labVerdictLabel(record)}</Badge>
                      <span className="font-mono text-2xs text-muted">vs {other.slice(0, 8)}</span>
                      {handoffs.onCompare && <button type="button" onClick={() => handoffs.onCompare!(record.runA, record.runB)} className="focusable text-2xs text-accent hover:underline">compare the pair</button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          )}

          <section className={cn("space-y-1 p-2", WELL)}>
            <SectionLabel as="h3">Prompt</SectionLabel>
            <p className="whitespace-pre-wrap break-words text-meta text-fg/90">{run?.prompt ?? row.promptPreview}</p>
          </section>

          {/* The card's own first words, until the dwell lets it read the receipt. */}
          {settled && run && <LabEarlyFaceObservations run={run} />}
          {settled ? <LabRecipeCard runId={runId} refreshKey={status} /> : <p className="text-meta text-muted">Reading the receipt…</p>}
        </div>
      </div>
    </section>
  );
}
