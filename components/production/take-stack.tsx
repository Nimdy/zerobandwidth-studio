"use client";
import { useEffect, useRef, useState } from "react";
import { Button, PANEL_2, SectionLabel, Spinner } from "@/components/ui/primitives";
import { LiveDot } from "@/components/production/production-kit";
import { fetchShotTakes, restoreShotStill, restoreShotTake, stopShotRender, viewUrl } from "@/lib/api-client";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { takeName, takeOriginWords, takeStack, takeWords, type TakeStackEntry, type TakeStackPiece, type TakeStackRun } from "@/lib/projects/take-stack";
import type { Project, Shot } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const GLYPH: Readonly<Record<TakeStackEntry["mark"], string>> = { selected: "●", queued: "◌", rendering: "◌", failed: "✕", stopped: "✕", kept: "" };
const STAMP = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const stampWords = (at: string) => { const ms = Date.parse(at); return Number.isFinite(ms) ? STAMP.format(ms) : at; };

/**
 * THE TAKE STACK (spec §3, P4): every still or every clip this shot has had, newest first, read from its Runs (the shot
 * record keeps only a few clips and no stills). ● is the shot's take now, ▶ the one the cut plays, ◌ one queued or on
 * the GPU, ✕ one that failed or was stopped (with the receipt's reason), ↻ one the QA gate drew again with a new seed.
 *
 * Choosing a take previews it here and changes nothing. Three presses write, each through its owner: "Use this take"
 * sends the record's own stamp to `restore-take` (the clip it replaces joins the past takes, so it can be undone; the
 * server refuses while the shot renders), "Use this still" sends an earlier still's Run to `restore-still` (which checks
 * the file's bytes against that Run's digest before the store adopts it), and "Stop" asks `render-stop` to stop the
 * shot's render. A clip only the ledger still holds, or a still no Run recorded a digest for, says why it cannot come back.
 */
export function ShotTakeStack({ project, shot, lens, onShotUpdated, offerStop = true, className, compareSignal = 0, onFinishedCount }: {
  project: Project;
  shot: Shot;
  /** Still shows the still takes; Motion the clip takes. */
  lens: "still" | "motion";
  onShotUpdated: (shot: Shot) => void;
  /** False where the stage already holds Stop beside the render (Motion's screen): the stack then only says what is live. */
  offerStop?: boolean;
  className?: string;
  /**
   * "Compare takes" beside the media (owner, 2026-12-01): each change of this number opens the comparison, with the newest
   * earlier finished take beside the shot's own, and brings the stack into view. Looking changes nothing.
   */
  compareSignal?: number;
  /** How many finished takes of this lens the stack read (the shot's own included), so a caller can say when there is nothing to compare. */
  onFinishedCount?: (count: number) => void;
}) {
  const [runs, setRuns] = useState<readonly TakeStackRun[] | null>(null);
  const [pieces, setPieces] = useState<readonly TakeStackPiece[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState<"restore" | "stop" | null>(null);
  const [note, setNote] = useState<{ readonly tone: "good" | "warm" | "danger"; readonly text: string } | null>(null);
  const [comparing, setComparing] = useState(false);
  const root = useRef<HTMLElement | null>(null);
  /* Read again whenever the shot's media or render moves: a take landed, was restored, or a render started or ended. */
  const moved = [shot.status, shot.stage, shot.promptId, shot.keyframeRunId, shot.clipRunId, shot.keyframe?.filename, shot.clip?.filename, shot.takes?.length ?? 0].join("|");
  useEffect(() => {
    let live = true;
    void fetchShotTakes(project.id, shot.id)
      .then((next) => { if (live) { setRuns(next.runs); setPieces(next.pieces); setReadError(null); } })
      .catch((cause) => { if (live) setReadError(cause instanceof Error ? cause.message : "Could not read this shot's takes."); });
    return () => { live = false; };
  }, [project.id, shot.id, moved]);

  const kind = lens === "motion" ? "clip" : "still";
  const stack = takeStack(shot, runs ?? [], { sequence: currentEditSequence(project.editor), pieces });
  const takes = kind === "clip" ? stack.clips : stack.stills;
  const preview = takes.find((entry) => entry.key === chosen) ?? null;
  const rendering = shot.status === "queued" || shot.status === "rendering";
  const inFlight = rendering ? stack.live : null;
  const poster = (entry: TakeStackEntry) => kind === "clip" && shot.keyframe && !entry.fromEarlierStill ? viewUrl(shot.keyframe, { width: 320 }) : undefined;
  /* What can be compared: the shot's own take and the earlier finished ones (a failed, stopped or live take has no picture). */
  const current = takes.find((entry) => entry.mark === "selected") ?? null;
  const earlier = takes.filter((entry) => entry.mark === "kept" && !!entry.ref);
  const finishedCount = earlier.length + (current?.ref ? 1 : 0);
  useEffect(() => { onFinishedCount?.(finishedCount); }, [finishedCount, onFinishedCount]);
  useEffect(() => {
    if (!compareSignal) return;
    setComparing(true);
    /* The newest earlier take beside the shot's own, unless one is already chosen. */
    setChosen((was) => was ?? earlier[0]?.key ?? null);
    root.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    // Only the signal opens it: a take landing while it is open keeps the artist's choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareSignal]);

  async function restore(entry: TakeStackEntry) {
    if (!entry.restore || busy) return;
    setBusy("restore"); setNote(null);
    try {
      onShotUpdated(await restoreShotTake(project.id, shot.id, entry.restore.createdAt));
      setChosen(null);
      setNote({ tone: "good", text: `${takeName(entry)} is the shot's take again. The one it replaced stays in the stack.` });
    } catch (cause) {
      setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "The take could not be put back." });
    } finally { setBusy(null); }
  }
  /* An earlier still, from its Run: the server checks the file's bytes against the Run's digest before the store adopts it. */
  async function restoreStill(entry: TakeStackEntry) {
    if (!entry.restoreStill || busy) return;
    setBusy("restore"); setNote(null);
    try {
      onShotUpdated(await restoreShotStill(project.id, shot.id, entry.restoreStill.runId));
      setChosen(null);
      setNote({ tone: "good", text: `${takeName(entry)} is the shot's still again, its bytes checked against its Run. The still it replaced stays in the stack${shot.clip ? ", and the clip it cleared joins the shot's past takes" : ""}.` });
    } catch (cause) {
      setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "The still could not be put back." });
    } finally { setBusy(null); }
  }
  async function stop() {
    if (busy) return;
    setBusy("stop"); setNote(null);
    try {
      const answer = await stopShotRender(project.id, shot.id);
      setNote(answer.stopped ? { tone: "good", text: "Stopped. The shot keeps the takes it had." }
        : answer.stopRequested ? { tone: "warm", text: "Stop asked for. The worker ends the render and frees the shot; earlier takes are untouched." }
        : { tone: "warm", text: answer.reason ?? "Nothing was rendering for this shot." });
    } catch (cause) {
      setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "The render could not be stopped." });
    } finally { setBusy(null); }
  }

  const label = kind === "clip" ? "Clip takes" : "Still takes";
  return (
    <section ref={root} aria-label={kind === "clip" ? "This shot's clip takes" : "This shot's still takes"} data-take-stack={kind} className={cn("@container min-w-0 scroll-mt-48 space-y-2", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <SectionLabel as="h3">{label}</SectionLabel>
        <span className="text-2xs text-muted">{takes.length > 0 ? `${takes.length} · read from the ledger, newest first` : runs === null && !readError ? "reading…" : "none yet"}</span>
        {finishedCount > 1 && <Button size="xs" variant={comparing ? "primary" : "subtle"} aria-pressed={comparing} data-take-compare-toggle=""
          onClick={() => { setComparing((was) => !was); setChosen((was) => was ?? earlier[0]?.key ?? null); }}
          title="Show a chosen take beside the shot's own, the same size. Looking changes nothing.">Compare</Button>}
        {rendering && <span data-take-live="" className="ml-auto inline-flex min-w-0 items-center gap-2 rounded-full bg-accent/10 py-0.5 pl-2 pr-0.5 text-2xs text-accent ring-1 ring-accent/40">
          <LiveDot /> <span className="truncate">{inFlight ? `${takeName(inFlight)} ${inFlight.kind === "clip" ? "clip" : "still"} · ${inFlight.mark === "rendering" ? "on the GPU" : "queued"}` : shot.status === "rendering" ? "rendering" : "queued"}</span>
          {offerStop ? <Button size="xs" variant="danger" disabled={busy !== null} onClick={() => void stop()} title="Stop this shot's render. Earlier takes are untouched.">{busy === "stop" ? <Spinner /> : "■"} Stop</Button> : <span className="pr-1.5" />}
        </span>}
      </div>
      {takes.length > 0 && <ol aria-label={label} className="zb-ft-strip flex min-w-0 gap-2 overflow-x-auto pb-1">
        {takes.map((entry) => <li key={entry.key} className="w-28 shrink-0 sm:w-32">
          <button type="button" aria-pressed={entry.key === chosen} data-take={entry.number} data-take-mark={entry.mark} onClick={() => setChosen(entry.key === chosen ? null : entry.key)}
            title={`${takeWords(entry)}${entry.reason ? ` · ${entry.reason}` : ""}`}
            className={cn("focusable group relative block w-full overflow-hidden rounded-lg bg-black text-left transition",
              entry.key === chosen ? "ring-2 ring-accent" : entry.mark === "selected" ? "ring-2 ring-good/70" : "ring-1 ring-line hover:ring-line-strong")}>
            <span className="relative block aspect-video">
              <TakePicture entry={entry} poster={poster(entry)} small />
              <span className="absolute left-1 top-1 rounded bg-black/75 px-1 font-mono text-3xs font-bold leading-4 text-fg">{takeName(entry)}</span>
              {GLYPH[entry.mark] && <span aria-hidden className={cn("absolute right-1 top-1 rounded bg-black/75 px-1 text-3xs leading-4",
                entry.mark === "selected" ? "text-good" : entry.mark === "failed" || entry.mark === "stopped" ? "text-danger" : "text-accent zb-prod-pulse")}>{GLYPH[entry.mark]}</span>}
              <span className="absolute inset-x-1 bottom-1 flex items-center gap-1">
                {entry.inCut && <span className="rounded bg-black/75 px-1 text-3xs leading-4 text-good" title="The cut plays this take">▶ cut</span>}
                {entry.retakenByQa && <span className="rounded bg-black/75 px-1 text-3xs leading-4 text-warm" title="The QA gate drew it again with a new seed">↻</span>}
                {entry.origin && <span data-take-origin="" className="ml-auto rounded bg-black/75 px-1 text-3xs leading-4 text-accent" title="Cut from one take of several shots; its receipt is that take's Run">one take</span>}
                {!entry.receipt && <span className="ml-auto rounded bg-black/75 px-1 text-3xs leading-4 text-muted">no receipt</span>}
              </span>
            </span>
            <span className="block truncate px-1.5 py-1 text-3xs text-muted">{entry.mark === "selected" ? "the shot's take" : entry.mark === "kept" ? stampWords(entry.at) : takeWords(entry).split(" · ")[1]}</span>
          </button>
        </li>)}
      </ol>}
      {comparing && finishedCount <= 1 && runs !== null && <p className="text-2xs text-muted" data-take-compare-none="">This shot has only one {kind === "clip" ? "clip" : "still"} so far, so there is nothing to compare it with yet.</p>}
      {comparing && current?.ref && preview && preview.key !== current.key && preview.ref && <TakeCompare current={current} other={preview} currentPoster={poster(current)} otherPoster={poster(preview)} />}
      {preview && <TakeDetail entry={preview} poster={poster(preview)} shots={project.shots} busy={busy} shotRendering={rendering} onRestore={() => void (preview.kind === "still" ? restoreStill(preview) : restore(preview))} />}
      {note && <p role="status" className={cn("text-xs", note.tone === "good" ? "text-good" : note.tone === "warm" ? "text-warm" : "text-danger")}>{note.text}</p>}
      {readError && <p className="text-2xs text-warm">The ledger could not be read: {readError} The shot's own take is still the one on the screen.</p>}
    </section>
  );
}

/**
 * TWO TAKES SIDE BY SIDE, the same size (owner, 2026-12-01: "Compare existing takes"): the shot's own on the left, the
 * chosen one on the right, each named with its seed. Reading only; the press that puts one back stays in its detail below.
 */
function TakeCompare({ current, other, currentPoster, otherPoster }: { current: TakeStackEntry; other: TakeStackEntry; currentPoster?: string; otherPoster?: string }) {
  const side = (entry: TakeStackEntry, poster: string | undefined, label: string) => (
    <figure className="min-w-0 space-y-1">
      <span className="relative block aspect-video overflow-hidden rounded-md bg-black ring-1 ring-line"><TakePicture entry={entry} poster={poster} /></span>
      <figcaption className="text-2xs text-muted"><span className="font-semibold text-fg">{label}</span>{entry.seed !== null ? ` · seed ${entry.seed}` : ""} · {stampWords(entry.at)}</figcaption>
    </figure>
  );
  return (
    <div data-take-compare="" className="grid min-w-0 gap-2 @md:grid-cols-2">
      {side(current, currentPoster, `Now · ${takeName(current)}, the shot's take`)}
      {side(other, otherPoster, `${takeName(other)}${other.fromEarlierStill ? " · made from an earlier still" : ""}`)}
    </div>
  );
}

function TakePicture({ entry, poster, small = false }: { entry: TakeStackEntry; poster?: string; small?: boolean }) {
  if (entry.ref && entry.kind === "still") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={viewUrl(entry.ref, { width: small ? 320 : 960 })} alt="" className="absolute inset-0 h-full w-full object-cover" />;
  }
  if (entry.ref) {
    return small
      ? <video src={viewUrl(entry.ref)} poster={poster} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
      : <video key={viewUrl(entry.ref)} src={viewUrl(entry.ref)} poster={poster} controls loop playsInline preload="metadata" className="absolute inset-0 h-full w-full bg-black object-contain" />;
  }
  return <span className={cn("absolute inset-0 grid place-items-center bg-linear-to-br from-panel-2 to-bg text-center text-3xs uppercase tracking-wider",
    entry.mark === "failed" || entry.mark === "stopped" ? "text-danger" : "text-accent")}>
    {entry.mark === "rendering" ? "on the GPU" : entry.mark === "queued" ? "queued" : entry.mark === "stopped" ? "stopped" : entry.mark === "failed" ? "failed" : "no file"}
  </span>;
}

/**
 * The previewed take, whole, with what its Run recorded and the one press that puts it back where that is possible. It
 * lays out by the room its stack has (a container query), never by the window: in a narrow column the picture sits over
 * its facts as one card; side by side only where the stack is wide enough for both.
 */
function TakeDetail({ entry, poster, shots, busy, shotRendering, onRestore }: { entry: TakeStackEntry; poster?: string; shots: Project["shots"]; busy: "restore" | "stop" | null; shotRendering: boolean; onRestore: () => void }) {
  const facts = [
    entry.seed !== null ? `seed ${entry.seed}${entry.retakenByQa ? " (the QA gate's retake)" : ""}` : null,
    entry.packageId,
    entry.seconds !== null ? `${entry.seconds.toFixed(1)} s` : null,
    entry.sha256 ? `sha256 ${entry.sha256.slice(0, 12)}` : null,
    `made ${stampWords(entry.at)}`,
  ].filter((fact): fact is string => !!fact);
  return (
    <div data-take-detail={entry.number} className={cn(PANEL_2, "grid min-w-0 gap-3 p-2.5 @lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]")}>
      <span className="relative block aspect-video overflow-hidden rounded-md bg-black"><TakePicture entry={entry} poster={poster} /></span>
      <div className="min-w-0 space-y-1.5 text-xs">
        <p className="font-medium text-fg">{takeWords(entry)}</p>
        <p className="break-words font-mono text-2xs text-muted">{facts.join(" · ")}</p>
        {entry.reason && <p className="text-2xs text-danger">{entry.reason}</p>}
        {entry.fromEarlierStill && <p className="text-2xs text-warm">Made from an earlier still than the one this shot holds now.</p>}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {entry.restore && <Button size="xs" variant="primary" disabled={busy !== null || shotRendering} onClick={onRestore}
            title={shotRendering ? "Wait for the render to finish." : "Make this the shot's take. The one it replaces stays in the stack."}>
            {busy === "restore" ? <Spinner /> : null} Use this take</Button>}
          {entry.restoreStill && <Button size="xs" variant="primary" disabled={busy !== null || shotRendering} onClick={onRestore}
            title={shotRendering ? "Wait for the render to finish." : "Make this the shot's still again. Its bytes are checked against its Run first; the still it replaces stays in the stack, and a clip it clears joins the past takes."}>
            {busy === "restore" ? <Spinner /> : null} Use this still</Button>}
          {entry.runId ? <a href={`/runs/${encodeURIComponent(entry.runId)}`} className="text-2xs text-accent hover:underline">Open its Run ↗</a>
            : entry.origin ? <a data-take-origin-run="" href={`/runs/${encodeURIComponent(entry.origin.takeRunId)}`} className="text-2xs text-accent hover:underline">Open the take&apos;s Run ↗</a>
            : <span className="text-2xs text-muted">No Run behind it: uploaded, or older than the receipts.</span>}
        </div>
        {entry.origin && <p data-take-origin-words="" className="text-2xs text-muted">{takeOriginWords(entry.origin, shots)}</p>}
        {entry.restoreRefusal && <p className="text-2xs text-muted">{entry.restoreRefusal}</p>}
      </div>
    </div>
  );
}
