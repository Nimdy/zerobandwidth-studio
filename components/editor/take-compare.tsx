"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ACCENT_WASH, Button, PANEL_2, SectionLabel, Segmented, Select, Spinner, WELL } from "@/components/ui/primitives";
import { LabTransportBar, useLabTransport } from "@/components/rnd/lab/lab-transport";
import { TakeReceipts } from "@/components/editor/take-receipts";
import { useCutPost } from "@/components/editor/use-cut-post";
import { directorConversationRequestId as cutRequestId } from "@/components/director/use-director-conversation";
import { fetchShotTakes, restoreShotStill, restoreShotTake, viewUrl } from "@/lib/api-client";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { editTakeSwapSoundWords } from "@/lib/projects/edit-sequence-updates";
import { COMPARE_VIEWS, defaultComparePair, nextCompareView, stepCompareTake, takeOfBytes, takeInCutPlan, viewableTake,
  type CompareView, type CutMatchFrame } from "@/lib/projects/take-compare";
import { takeName, takeStack, takeWords, type TakeStackEntry, type TakeStackPiece, type TakeStackRun } from "@/lib/projects/take-stack";
import type { EditFit } from "@/lib/projects/edit-sequence";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber, shotNumberLabel } from "@/lib/projects/shot-number";
import { cn } from "@/lib/utils";

/** What a host asks of Compare from a key: `[` `]` step A, C cycles the view; F lands A on the cut's frame. */
export type CompareCommand =
  | { readonly action: "take-previous" | "take-next" | "compare"; readonly at: number }
  | { readonly action: "match"; readonly at: number; readonly match: CutMatchFrame };
/** G's popover for this shot (P7's New take…, with its cost), or why it does not apply here. */
export type CompareNewTake = { readonly open: () => void } | { readonly refusal: string };

const GLYPH: Readonly<Record<TakeStackEntry["mark"], string>> = { selected: "●", queued: "◌", rendering: "◌", failed: "✕", stopped: "✕", kept: "" };
/** Use in the cut, said before the press: a new take's sound comes in muted (owner decision A, 2026-11-23). */
const USE_IN_CUT_WORDS = "The cut's clips of this shot play A: one edit, undoable. Its sound comes in muted until you keep it; a take that speaks the shot's line plays on A5 · Dialogue";
const FITS: readonly { readonly id: EditFit; readonly label: string; readonly title: string }[] = [
  { id: "ripple", label: "Ripple", title: "Same In; what follows moves by the difference in length" },
  { id: "keep-length", label: "Keep length", title: "The cut keeps this length: a shorter take holds its last frame, a longer one is trimmed" },
];

/**
 * COMPARE (spec §3 and §6.3, P9): the chosen shot's takes at this lens, two at a time. A is the take in front (◂ ▸, or `[`
 * `]`), B the one beside it; Two-up, Wipe and Onion (C cycles them) and, for clips, one clock driving both players.
 * Beside it the receipts of both, read from their Runs: the seed (a QA retake said), the lane, whether the words are the
 * shot's words now, a recorded head angle and a recorded verdict. Two presses act on A: Pick makes it the shot's take
 * (`restore-take` for a clip, `restore-still` for a still, which checks its bytes first) and Use in the cut swaps the cut's
 * clips of this shot to it (`swap-source`, one undoable edit). Previewing writes nothing; no press renders.
 *
 * A host mounts it for one shot at one lens (key it by both, so a new shot starts fresh) and may hold the receipts
 * elsewhere (`withReceipts={false}` and `onPair`, with `TakeReceipts` beside its own inspector).
 */
export function TakeCompare({ project, shot, lens, command = null, onCommandDone, onShotUpdated, onProjectUpdated, newTake, onOpenStage, withReceipts = true, onPair }: {
  project: Project;
  shot: Shot;
  /** Still compares the shot's stills; Motion its clips. */
  lens: "still" | "motion";
  /** A key's ask, handled once the shot's takes are read, then handed back through `onCommandDone`. */
  command?: CompareCommand | null;
  onCommandDone?: (at: number) => void;
  onShotUpdated: (shot: Shot) => void;
  onProjectUpdated: (project: Project) => void;
  newTake?: CompareNewTake;
  /** Where a still or a clip is made (the stage, with this shot chosen); absent, Compare says where instead. */
  onOpenStage?: (stage: "still" | "motion") => void;
  withReceipts?: boolean;
  /** The pair in view, for a host that shows its receipts elsewhere. */
  onPair?: (pair: { readonly a: TakeStackEntry | null; readonly b: TakeStackEntry | null }) => void;
}) {
  const kind = lens === "motion" ? "clip" : "still";
  const [runs, setRuns] = useState<readonly TakeStackRun[] | null>(null);
  const [pieces, setPieces] = useState<readonly TakeStackPiece[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [pair, setPair] = useState<{ a: string | null; b: string | null } | null>(null);
  const [view, setView] = useState<CompareView>("two-up");
  const [wipe, setWipe] = useState(50);
  const [onion, setOnion] = useState(50);
  const [fit, setFit] = useState<EditFit>("ripple");
  const [busy, setBusy] = useState<"pick" | null>(null);
  const [note, setNote] = useState<{ readonly tone: "good" | "warm" | "danger"; readonly text: string } | null>(null);
  const [landAt, setLandAt] = useState<number | null>(null);
  const cut = useCutPost(project.id, onProjectUpdated);
  const moved = [shot.status, shot.stage, shot.promptId, shot.keyframeRunId, shot.clipRunId, shot.keyframe?.filename, shot.clip?.filename, shot.takes?.length ?? 0].join("|");
  useEffect(() => {
    let live = true;
    void fetchShotTakes(project.id, shot.id)
      .then((next) => { if (live) { setRuns(next.runs); setPieces(next.pieces); setReadError(null); } })
      .catch((cause) => { if (live) setReadError(cause instanceof Error ? cause.message : "Could not read this shot's takes."); });
    return () => { live = false; };
  }, [project.id, shot.id, moved]);

  const sequence = currentEditSequence(project.editor);
  const stack = useMemo(() => takeStack(shot, runs ?? [], { sequence, pieces }), [shot, runs, sequence, pieces]);
  const takes = kind === "clip" ? stack.clips : stack.stills;
  const fallback = useMemo(() => defaultComparePair(takes), [takes]);
  const keyA = pair?.a && takes.some((entry) => entry.key === pair.a) ? pair.a : fallback.a;
  const keyB = pair?.b !== undefined && pair?.b !== null && takes.some((entry) => entry.key === pair.b) && pair.b !== keyA ? pair.b
    : fallback.b !== keyA ? fallback.b : takes.filter(viewableTake).find((entry) => entry.key !== keyA)?.key ?? null;
  const a = takes.find((entry) => entry.key === keyA) ?? null;
  const b = takes.find((entry) => entry.key === keyB) ?? null;
  const rendering = shot.status === "queued" || shot.status === "rendering" || !!shot.promptId;
  useEffect(() => { onPair?.({ a, b }); }, [a?.key, b?.key, a?.mark, b?.mark]);

  /* One clock for both clips (the Lab's transport): A leads, B follows within a frame. */
  const aPlayer = useRef<HTMLVideoElement | null>(null), bPlayer = useRef<HTMLVideoElement | null>(null);
  const transport = useLabTransport([aPlayer, bPlayer]);
  /* Match frame lands A on the cut's moment once its clip has loaded. */
  useEffect(() => { if (landAt !== null && transport.duration > 0) { transport.seek(landAt); setLandAt(null); } }, [landAt, transport.duration]);

  /* A key's ask waits for the shot's takes to be read, then is handled once and handed back. */
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!command || handled.current === command.at || runs === null) return;
    handled.current = command.at;
    onCommandDone?.(command.at);
    if (command.action === "compare") { setView(nextCompareView); return; }
    if (command.action === "match") {
      const found = takeOfBytes(takes, command.match);
      if (!found) { setNote({ tone: "warm", text: "The cut plays bytes this shot's stack does not hold as a take (an upload, or a take older than the receipts)." }); return; }
      setPair({ a: found.key, b: keyA !== found.key ? keyA : keyB });
      setLandAt(command.match.sourceSeconds);
      setNote({ tone: "good", text: `Matched from the cut: ${takeName(found)}, at ${command.match.sourceSeconds.toFixed(2)} s of the take.` });
      return;
    }
    const next = stepCompareTake(takes, keyA, command.action === "take-next" ? 1 : -1);
    if (next) setPair({ a: next, b: keyB === next ? keyA : keyB });
  }, [command, runs, takes, keyA, keyB]);

  const step = (direction: -1 | 1) => { const next = stepCompareTake(takes, keyA, direction); if (next) setPair({ a: next, b: keyB === next ? keyA : keyB }); };

  async function pick() {
    if (!a || busy) return;
    setBusy("pick"); setNote(null);
    try {
      const next = kind === "clip" ? await restoreShotTake(project.id, shot.id, a.restore!.createdAt) : await restoreShotStill(project.id, shot.id, a.restoreStill!.runId);
      onShotUpdated(next);
      setNote({ tone: "good", text: kind === "clip" ? `${takeName(a)} is the shot's clip again. The one it replaced stays in the stack.`
        : `${takeName(a)} is the shot's still again, its bytes checked against its Run. The still it replaced stays in the stack${shot.clip ? ", and the clip it cleared joins the past takes" : ""}.` });
    } catch (cause) {
      setNote({ tone: "danger", text: cause instanceof Error ? cause.message : "The take could not be picked." });
    } finally { setBusy(null); }
  }
  async function useInCut() {
    if (!a) return;
    setNote(null);
    const name = takeName(a), shotWords = `${shotNumberLabel(shotNumber(shot, project.shots))} ${shot.label}`;
    let sound = "";
    const answer = await cut.send((reading) => {
      if (!reading.sequence) return { refusal: "There is no cut yet." };
      const plan = takeInCutPlan(reading.sequence, reading.sources, shot.id, a, fit, cutRequestId, shot.voiceLine ?? null);
      if ("refusal" in plan) return plan;
      sound = editTakeSwapSoundWords(plan.sound);
      return { action: "commands", label: `Use ${name} of ${shotWords} in the cut${sound ? `; ${sound}` : ""}`, commands: plan.commands, ...(plan.imports.length ? { imports: plan.imports } : {}) };
    });
    setNote(answer.ok ? { tone: "good", text: `The cut plays ${name} now${sound ? `, ${sound}` : ""}: one edit, undone with ⌘Z on the Edit lens.` } : { tone: "danger", text: answer.error });
  }

  const where = kind === "clip" && shot.keyframe ? "motion" as const : "still" as const;
  const whereWords = where === "motion" ? "Motion" : "Still";
  const pickRefusal = !a ? "Choose a take." : a.mark === "selected" ? `${takeName(a)} is the shot's ${kind} now.` : rendering ? "Wait for this shot's render to finish."
    : kind === "clip" ? a.restore ? null : a.restoreRefusal ?? "This take cannot be picked from here."
    : a.restoreStill ? null : a.restoreRefusal ?? "This still cannot be picked from here.";
  const cutRefusal = kind === "still" ? "The cut plays clips; a still reaches it through its shot's clip." : !sequence ? "No cut yet: start it from the bar above once clips exist." : !a ? "Choose a take." : a.inCut ? `The cut plays ${takeName(a)} already.` : null;
  const media = (entry: TakeStackEntry, player: typeof aPlayer, className: string, style?: CSSProperties) => entry.kind === "still"
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={viewUrl(entry.ref!, { width: 1280 })} alt="" className={cn("object-contain", className)} style={style} />
    : <video ref={player} src={viewUrl(entry.ref!)} poster={shot.keyframe && !entry.fromEarlierStill ? viewUrl(shot.keyframe, { width: 960 }) : undefined} muted playsInline preload="metadata"
      className={cn("object-contain", className)} style={style} {...transport.events} />;
  const tag = (letter: "A" | "B", entry: TakeStackEntry | null) => <span className={cn("zb-edm-tag inline-flex items-center gap-1 rounded px-1.5 font-mono text-3xs font-bold leading-5", letter === "A" ? "zb-edm-tag-a" : "zb-edm-tag-b")}>
    {letter} {entry ? takeName(entry) : "—"}{entry?.mark === "selected" ? " ●" : ""}{entry?.inCut ? " ▶" : ""}</span>;
  const shown = takes.filter(viewableTake);

  /*
   * ITS OWN WIDTH, NOT THE SCREEN'S (owner, 2026-11-20: "the UI is [broken] on the main editor"). The receipts sat beside
   * Compare from the xl SCREEN breakpoint, so in the editor's 350px inspector on a 1500px screen the receipts took their
   * 22rem and Compare (its tags, takes and picture) was crushed under them. Side by side only when this box is wide
   * enough for both (`planning-card.tsx` gives the same reason for its container queries); stacked otherwise, with the
   * picture given a 16:9 frame, since its media are absolute and a stacked stage has no height of its own.
   */
  return (
    <section aria-label={kind === "clip" ? "Compare this shot's clips" : "Compare this shot's stills"} data-editor-compare={kind} className="@container h-full min-h-0 min-w-0">
      <div className={cn("grid h-full min-h-0 min-w-0 gap-3", withReceipts ? "@min-[52rem]:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)] @min-[52rem]:grid-rows-[minmax(0,1fr)]" : "grid-rows-[minmax(0,1fr)]")}>
      <div className={cn(PANEL_2, "zb-edm-compare flex min-h-0 min-w-0 flex-col gap-2 p-2.5")}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SectionLabel as="h3" className="text-accent">Compare</SectionLabel>
          {tag("A", a)}<span aria-hidden className="text-muted">┃</span>{tag("B", b)}
          <Segmented label="Compare view" size="xs" value={view} onChange={setView} options={COMPARE_VIEWS.map((row) => ({ id: row.id, label: row.label, title: row.title, disabled: !b && row.id !== "two-up" }))} />
          {kind === "clip" && a && b && <span className="text-2xs text-muted" title="One clock: B follows A within a frame">synced</span>}
          {b && <Button size="xs" variant="ghost" onClick={() => setPair({ a: keyB, b: keyA })} title="Swap A and B">⇄</Button>}
          <label className="ml-auto flex items-center gap-1.5 text-2xs text-muted">B
            <Select aria-label="Take B" value={keyB ?? ""} disabled={shown.length < 2} onChange={(event) => setPair({ a: keyA, b: event.target.value || null })} className="h-7 w-auto py-0 text-2xs">
              {shown.filter((entry) => entry.key !== keyA).map((entry) => <option key={entry.key} value={entry.key}>{takeWords(entry)}</option>)}
            </Select></label>
        </div>
        <div data-compare-stage={view} className={cn(WELL, "relative min-h-0 overflow-hidden bg-black",
          withReceipts ? "aspect-video shrink-0 @min-[52rem]:aspect-auto @min-[52rem]:flex-1 @min-[52rem]:shrink" : "flex-1")}>
          {!a ? <div className="absolute inset-0 grid place-items-center p-6 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {kind === "clip" && shot.keyframe && <img src={viewUrl(shot.keyframe, { width: 1280 })} alt="" aria-hidden className="absolute inset-0 h-full w-full object-contain opacity-25" />}
            <div className="relative max-w-md space-y-2 rounded-lg bg-bg/70 p-4 text-sm">
              <p className="font-medium text-fg">{runs === null && !readError ? "Reading this shot's takes…" : kind === "clip" ? "No clip of this shot yet" : "No still of this shot yet"}</p>
              {runs !== null && <p className="text-xs text-muted">{kind === "clip" ? shot.keyframe ? "Its still is ready. A clip is made on Motion, where its words and its cost are shown before the press." : "A clip opens on the shot's still, so the still comes first, on Still."
                : "A still is made on Still, from its accepted words and pictures, with its cost shown before the press."}</p>}
              {runs !== null && onOpenStage && <Button size="sm" onClick={() => onOpenStage(where)}>Open {shot.label} on {whereWords} ↗</Button>}
            </div>
          </div>
            : view === "two-up" || !b ? <div className={cn("absolute inset-0 grid gap-1 p-1", b ? "grid-cols-2" : "grid-cols-1")}>
              <figure className="relative min-h-0 min-w-0 overflow-hidden rounded">{media(a, aPlayer, "absolute inset-0 h-full w-full")}<figcaption className="absolute left-1.5 top-1.5">{tag("A", a)}</figcaption></figure>
              {b && <figure className="relative min-h-0 min-w-0 overflow-hidden rounded">{media(b, bPlayer, "absolute inset-0 h-full w-full")}<figcaption className="absolute left-1.5 top-1.5">{tag("B", b)}</figcaption></figure>}
            </div>
            : <div className="absolute inset-0">
              {media(b, bPlayer, "absolute inset-0 h-full w-full")}
              {media(a, aPlayer, "absolute inset-0 h-full w-full", view === "wipe" ? { clipPath: `inset(0 ${100 - wipe}% 0 0)` } : { opacity: onion / 100 })}
              {view === "wipe" && <span aria-hidden className="zb-edm-wipe pointer-events-none absolute inset-y-0 w-px" style={{ left: `${wipe}%` }} />}
              <span className="absolute left-1.5 top-1.5">{tag("A", a)}</span><span className="absolute right-1.5 top-1.5">{tag("B", b)}</span>
            </div>}
        </div>
        {a && b && view !== "two-up" && <label className="flex items-center gap-2 text-2xs text-muted">
          <span>{view === "wipe" ? "A" : "B"}</span>
          {view === "wipe"
            ? <input aria-label="Wipe between A and B" type="range" min={0} max={100} value={wipe} onChange={(event) => setWipe(Number(event.target.value))} className="w-full accent-[var(--color-accent)]" />
            : <input aria-label="How much of A lies over B" type="range" min={0} max={100} value={onion} onChange={(event) => setOnion(Number(event.target.value))} className="w-full accent-[var(--color-accent)]" />}
          <span>{view === "wipe" ? "B" : "A"}</span></label>}
        {kind === "clip" && a && <LabTransportBar transport={transport} scrubLabel="Scrub both takes" note={b ? "both takes on one clock" : undefined} />}
        {takes.length > 0 && <div className="flex min-w-0 flex-wrap items-center gap-1.5" data-compare-takes="">
          <Button size="xs" variant="ghost" aria-label="Previous take ([)" title="The older take ([)" disabled={shown.length < 2} onClick={() => step(-1)}>◂</Button>
          <ol aria-label={kind === "clip" ? "This shot's clips" : "This shot's stills"} className="flex min-w-0 flex-wrap items-center gap-1">
            {takes.map((entry) => <li key={entry.key}>
              <button type="button" data-compare-take={entry.number} data-take-mark={entry.mark} aria-pressed={entry.key === keyA} disabled={!viewableTake(entry)}
                title={`${takeWords(entry)}${entry.reason ? ` · ${entry.reason}` : ""}`} onClick={() => setPair({ a: entry.key, b: keyB === entry.key ? keyA : keyB })}
                className={cn("focusable rounded-md px-1.5 py-0.5 font-mono text-2xs ring-1 disabled:cursor-default", entry.key === keyA ? cn(ACCENT_WASH, "ring-accent/60") : entry.key === keyB ? "text-fg ring-line-strong" : "text-muted ring-line hover:text-fg",
                  (entry.mark === "queued" || entry.mark === "rendering") && "text-brand-magenta", (entry.mark === "failed" || entry.mark === "stopped") && "text-danger/80")}>
                {entry.key === keyA ? `[ ${takeName(entry)} ]` : takeName(entry)}{GLYPH[entry.mark] ? ` ${GLYPH[entry.mark]}` : ""}
              </button></li>)}
          </ol>
          <Button size="xs" variant="ghost" aria-label="Next take (])" title="The newer take (])" disabled={shown.length < 2} onClick={() => step(1)}>▸</Button>
          <span className="hidden text-2xs text-muted 2xl:inline"><kbd className="font-mono">[</kbd> <kbd className="font-mono">]</kbd> step A · <kbd className="font-mono">C</kbd> view</span>
        </div>}
        {a && <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line pt-2" data-compare-presses="">
          <Button size="sm" variant={pickRefusal ? "subtle" : "primary"} disabled={!!pickRefusal || busy !== null} title={pickRefusal ?? (kind === "clip" ? "Make A the shot's clip. The one it replaces stays in the stack." : "Make A the shot's still. Its bytes are checked against its Run first; the still it replaces stays in the stack.")}
            onClick={() => void pick()}>{busy === "pick" ? <Spinner /> : null} Pick {a ? takeName(a) : "A"} for the shot</Button>
          {kind === "clip" && <>
            <Button size="sm" disabled={!!cutRefusal || cut.busy} title={cutRefusal ?? USE_IN_CUT_WORDS} onClick={() => void useInCut()}>
              {cut.busy ? <Spinner /> : null} Use {a ? takeName(a) : "A"} in the cut</Button>
            {sequence && <Segmented label="When the takes differ in length" size="xs" value={fit} onChange={setFit} options={FITS} />}
          </>}
          <span className="mx-1 h-5 border-l border-line" aria-hidden />
          {kind === "clip" && newTake && "open" in newTake
            ? <Button size="sm" variant="ghost" className="zb-aiop-trigger" aria-haspopup="dialog" title="A new take of this shot: its words, lane and cost are shown before its one press (G)" onClick={newTake.open}>New take… <kbd className="ml-1 font-mono text-3xs text-muted">G</kbd></Button>
            : onOpenStage ? <Button size="sm" variant="ghost" title={kind === "clip" && newTake && "refusal" in newTake ? newTake.refusal : `A ${kind} is made on ${whereWords}, its cost shown before the press`}
              onClick={() => onOpenStage(where)}>{kind === "clip" ? shot.keyframe ? "New clip on Motion ↗" : "Its still first, on Still ↗" : "New still on Still ↗"}</Button> : null}
        </div>}
        {a && kind === "clip" && newTake && "refusal" in newTake && <p className="text-2xs text-muted" data-new-take-refusal="">{newTake.refusal}</p>}
        {(pickRefusal && a && a.mark !== "selected") && <p className="text-2xs text-muted">{pickRefusal}</p>}
        {note && <p role="status" className={cn("text-xs", note.tone === "good" ? "text-good" : note.tone === "warm" ? "text-warm" : "text-danger")}>{note.text}</p>}
        {readError && <p className="text-2xs text-warm">The ledger could not be read: {readError}</p>}
      </div>
      {/* The receipts are read once the stack is: before it, the shot record alone would name a take of its own. */}
      {withReceipts && <TakeReceipts project={project} shot={shot} lens={lens} a={runs ? a : null} b={runs ? b : null} />}
      </div>
    </section>
  );
}
