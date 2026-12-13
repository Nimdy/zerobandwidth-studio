"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { ACCENT_WASH, Button } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import type { TrainingSetView } from "@/lib/training/training-contract";
import type { TrainingLiveView } from "@/lib/training/training-live-server";
import type { TrainingColumns } from "@/lib/training/training-columns-server";
import { latestDrawnColumn, stripColumns } from "@/lib/training/training-strip";
import { bucketForFrames } from "@/lib/training/training-rates";
import { DEFAULT_HALF_LIFE, nextHalfLife, type SmoothingHalfLife } from "@/lib/training/training-smoothing";
import { isHoldKey, trainKeyAction } from "@/lib/training/train-keys";
import { fmtClock, fmtDuration } from "@/lib/training/training-studio-status";
import type { TrainLink } from "@/lib/training/train-link";
import { NO_STORE, answer, base64url, type Character, type TrainingOffers, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import { EmergenceStage, SeeingCard, stepZeroCol, type BeforeHandoff, type StageBand, type StageView } from "@/components/rnd/lab/train/emergence-stage";
import { LossChart, lossClusterNote } from "@/components/rnd/lab/train/loss-chart";
import { TrainPool, poolReadout } from "@/components/rnd/lab/train/train-pool";
import { TrainSheet } from "@/components/rnd/lab/train/train-sheet";
import { TrainCard, sampleUrl } from "@/components/rnd/lab/train/train-ui";
import { subjectWords } from "@/lib/training/training-subject";
import { TRAINING_WATCHDOG_GIB } from "@/lib/training/training-rates";
import { trainingRunReading, type RunGuideSection } from "@/lib/training/training-run-reading";
import { useWindowFit } from "@/components/rnd/lab/train/use-window-fit";
import { GuideButton, RunGuide, RunReadingCard, StripReading } from "@/components/rnd/lab/train/run-guide";

/**
 * RUN (Training Studio §5.4, M1): the live view, the hero screen.
 *
 * From stage-fit up the whole stop FITS THE WINDOW (Compare's and the take
 * browser's rule, lib/lab/lab-compare-view.ts): its two columns are as tall
 * as the window less everything above them, measured where they start, so
 * the page does not scroll and nothing in it waits on a scrollbar. Left, the
 * stage, whose picture is the one thing that gives: the emergence stage, its
 * stamp, its transport and the strip. Right, cards of fixed height (the
 * column scrolls inside itself when the window is shorter than they are): NOW (what the machine is doing and why, the trainer's last
 * line, and how long ago it spoke: silence is not success), ETA (with its
 * arithmetic and basis), LOSS (honestly: raw, causal smoothing, the note that
 * it measures fit to the set and not whether it is her), LR, the POOL, the
 * CHECKPOINTS track, and the QUEUE of renders waiting behind the run.
 *
 * On a finished, stopped or failed run, Replay runs one clock over the whole
 * run, compressed, the factor always on screen: the strip cuts at each
 * checkpoint as it was drawn, the loss draws itself and the Pool fills.
 *
 * Keys (lib/training/train-keys.ts): none starts, stops, resumes or develops.
 */

/** More steps or a better set: advice, with the one measurement behind it named where it is pointed at. */
const MORE_STEPS_ADVICE = "If the later save points already look alike, more steps on the same set tend to repeat them; changing the set (step 2) changes what is learned.";
const MORE_STEPS_SOURCE = "Measured once (official run 93b8d96b, 2026-11-15, LTX_2_5_REFERENCE \"more steps or a better set?\"): save points 600, 800 and 1000 looked nearly the same at two seeds, each in the training set's own dress, which the words did not ask for.";

const REPLAY_MS = 30_000;
const FLIP_MS = 1_400;

export function RunStop({ subject, set, runs, runId, live, liveError, offers, nowMs, link, onLinkChange, onStarted, onOpenTool, sheetOpen, onSheet }: {
  subject: Character;
  set: TrainingSetView | null;
  runs: readonly TrainingRunSummary[];
  runId: string | null;
  live: TrainingLiveView | null;
  liveError: string | null;
  offers: TrainingOffers | null;
  nowMs: number | null;
  link: TrainLink;
  onLinkChange: (link: Partial<TrainLink>) => void;
  onStarted: (runId: string) => Promise<void>;
  onOpenTool: (tab: "t2v", handoff?: BeforeHandoff) => void;
  /* The Train sheet's open state belongs to the tab: its New run… sits in the subject row beside the run. */
  sheetOpen: boolean;
  onSheet: (open: boolean) => void;
}) {
  const sheet = sheetOpen;
  const setSheet = onSheet;
  const summary = runs.find((entry) => entry.run.runId === runId) ?? null;
  const differentSet = Boolean(set && summary && set.setId !== summary.run.setId);
  const changedSet = Boolean(set && summary && set.setId === summary.run.setId && set.digest !== summary.run.setDigest);
  const plan = summary?.run.previewPlan ?? live?.run.previewPlan ?? null;
  const view = live && live.run.runId === runId ? live : null;
  const settled = view ? ["done", "stopped", "failed", "failed-memory", "refused", "orphaned"].includes(view.now.kind) : false;
  /* A refused RESUME: the run trained and kept what it drew; only the new attempt never started. A refused Start never ran at all. */
  const refusedResume = view?.now.kind === "refused" && view.run.attempts.at(-1)?.mode === "resume";
  const refusedStart = view?.now.kind === "refused" && !refusedResume;
  const isLive = Boolean(view && !settled);

  /* Replay: one clock over the whole run, compressed. */
  const [replay, setReplay] = useState<{ startMs: number; endMs: number; begun: number; t: number } | null>(null);
  const span = useMemo(() => {
    if (!view) return null;
    const times = [...view.series.map((row) => Date.parse(row.at)), ...view.memory.map((point) => Date.parse(point.at)), ...view.samples.map((row) => Date.parse(row.at))].filter(Number.isFinite);
    return times.length ? { startMs: Math.min(...times), endMs: Math.max(...times) } : null;
  }, [view]);
  useEffect(() => {
    if (!replay) return;
    let frame = 0;
    const tick = () => {
      const elapsed = performance.now() - replay.begun;
      const t = replay.startMs + Math.min(1, elapsed / REPLAY_MS) * (replay.endMs - replay.startMs);
      setReplay((current) => current && { ...current, t });
      if (elapsed < REPLAY_MS) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay?.begun]);
  const untilMs = replay ? replay.t : null;

  const samples = useMemo(() => (view ? (untilMs === null ? view.samples : view.samples.filter((row) => Date.parse(row.at) <= untilMs)) : []), [view, untilMs]);
  const columns = useMemo(() => (view && plan ? stripColumns({
    plan,
    recipe: { steps: view.run.maxSteps, checkpointEvery: view.run.recipe.checkpointEvery },
    samples,
    live: isLive,
    step: view.run.step,
    activity: view.activity,
    eta: view.eta,
    nowMs: nowMs ?? 0,
    settledNote: view.now.kind === "done" ? "not drawn" : refusedResume ? "not drawn yet: its resume was refused before the trainer started" : view.now.kind === "refused" ? "not drawn: the run was refused before it started" : `not drawn: the run ${view.now.kind === "stopped" ? "stopped" : "ended"} at ${view.run.step ?? 0}`,
  }) : []), [view, plan, samples, isLive, nowMs, refusedResume]);

  /* The Lab columns: Before and Route per cell, derived from the Lab's records (a GET, read when the plan changes). */
  const [labColumns, setLabColumns] = useState<TrainingColumns | null>(null);
  const cellsKey = plan ? JSON.stringify(plan.cells.map((cell) => ({ prompt: cell.prompt, seed: cell.seed }))) : "";
  useEffect(() => {
    if (!cellsKey) return;
    let alive = true;
    answer<TrainingColumns>(fetch(`/api/training/columns?cells=${base64url(JSON.parse(cellsKey))}`, NO_STORE))
      .then((body) => { if (alive) setLabColumns(body); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [cellsKey]);

  /* The selection: a column (0 Before, 1..n the strip, n+1 Route) and a cell; Live follows the newest drawn column. */
  const n = columns.length;
  const [followLive, setFollowLive] = useState(true);
  const [col, setCol] = useState<number>(link.step !== null ? -1 : 1);
  const [cell, setCell] = useState<number>(link.cell ?? 0);
  useEffect(() => {
    if (link.step === null || !columns.length || col !== -1) return;
    const index = columns.findIndex((entry) => entry.step === link.step);
    setCol(index >= 0 ? index + 1 : 1);
    setFollowLive(false);
  }, [columns, link.step, col]);
  const latest = latestDrawnColumn(columns) + 1;
  const shownCol = followLive && latest > 0 ? latest : col < 0 ? 1 : Math.min(col, n + 1);
  const select = useCallback((nextCol: number, nextCell: number) => {
    setFollowLive(false);
    setCol(nextCol);
    setCell(nextCell);
    const step = nextCol >= 1 && nextCol <= columns.length ? columns[nextCol - 1].step : null;
    onLinkChange({ step, cell: nextCell });
  }, [columns, onLinkChange]);

  const [band, setBand] = useState<StageBand>("preview");
  const [stageView, setStageView] = useState<StageView>("cut");
  const [hold, setHold] = useState<"before" | "route" | null>(null);
  const [difference, setDifference] = useState(false);
  const [wipe, setWipe] = useState(false);
  const [halfLife, setHalfLife] = useState<SmoothingHalfLife>(DEFAULT_HALF_LIFE);
  const [axis, setAxis] = useState<"step" | "time">("step");
  const [flipping, setFlipping] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [help, setHelp] = useState(false);
  /* The guide (run-guide.tsx), open at a section, or closed. */
  const [guide, setGuide] = useState<RunGuideSection | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  /* The two columns fit the window (use-window-fit.ts), measured where they start. */
  const fit = useWindowFit<HTMLDivElement>(Boolean(runId && summary));

  const drawnCols = columns.map((entry, index) => (entry.drawn > 0 ? index + 1 : null)).filter((value): value is number => value !== null);
  const step = (direction: 1 | -1) => {
    const all = [0, ...columns.map((_, index) => index + 1), n + 1];
    const at = all.indexOf(shownCol);
    select(all[Math.max(0, Math.min(all.length - 1, at + direction))], cell);
  };
  /* The flipbook: the drawn columns in order, a hard cut every 1.4 s. */
  useEffect(() => {
    if (!flipping || !drawnCols.length) return;
    const timer = setInterval(() => {
      setFollowLive(false);
      setCol((current) => {
        const at = drawnCols.indexOf(current);
        return drawnCols[(at + 1) % drawnCols.length];
      });
    }, FLIP_MS);
    return () => clearInterval(timer);
  }, [flipping, drawnCols.join(",")]);

  const toggleFullscreen = () => {
    const element = stageRef.current;
    if (!element) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void element.requestFullscreen?.().catch(() => undefined);
  };
  const startReplay = () => {
    if (!span) return;
    /* The replay follows the newest column drawn by its clock: a hard cut at each checkpoint as it was drawn. */
    setFollowLive(true);
    setReplay({ startMs: span.startMs, endMs: span.endMs, begun: performance.now(), t: span.startMs });
  };

  /* The column on screen while B or T is held (the stage resolves the same way). */
  const zeroCol = stepZeroCol(columns);
  const heldCol = hold === "before" ? (band === "preview" && zeroCol !== null ? zeroCol : 0) : hold === "route" ? n + 1 : shownCol;
  const checkpointSha = useMemo(() => new Map((view?.checkpoints ?? []).filter((entry) => entry.sha256).map((entry) => [entry.step ?? view!.run.maxSteps, entry.sha256!] as const)), [view]);

  const saveFrame = async () => {
    if (!view || !plan) return;
    const columnAt = shownCol >= 1 && shownCol <= n ? columns[shownCol - 1] : null;
    const sample = columnAt?.cells[cell] ?? null;
    if (!sample) return;
    const image = new Image();
    image.src = sampleUrl(view.run.runId, sample.sha256);
    await image.decode().catch(() => undefined);
    const band = 44;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || 960;
    canvas.height = (image.naturalHeight || 544) + band;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#050821";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    const entry = plan.cells[cell];
    const sha = checkpointSha.get(sample.step);
    ctx.fillStyle = "#f5f7ff";
    ctx.font = "13px ui-monospace, monospace";
    ctx.fillText(`${entry.label || `cell ${entry.index + 1}`} · seed ${entry.seed} · ${sample.step === 0 ? "step 0 (untrained)" : `ckpt ${sample.step}`}${sha ? ` · sha ${sha.slice(0, 12)}` : ""} · ${subject.name}`, 10, canvas.height - band + 17);
    ctx.fillText(`PREVIEW: the trainer's own sampler inside run ${view.run.runId.slice(0, 8)}, not a Lab take · UNJUDGED · preview ${sample.sha256.slice(0, 12)}`, 10, canvas.height - band + 35);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `train-${subject.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${view.run.runId.slice(0, 8)}-step${sample.step}-cell${cell}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, "image/png");
  };

  /* The Run stop's keys: view and selection only. */
  useEffect(() => {
    const onDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? { tagName: event.target.tagName, role: event.target.getAttribute("role"), isContentEditable: event.target.isContentEditable } : null;
      const action = trainKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target }, "run");
      if (!action) return;
      event.preventDefault();
      switch (action.kind) {
        case "flipbook": if (settled && !flipping && span && !replay) startReplay(); else setFlipping((value) => !value); break;
        case "column": step(action.direction); break;
        case "cell": if (plan) select(shownCol, Math.max(0, Math.min(plan.cells.length - 1, cell + action.direction))); break;
        case "edge": if (action.to === "before") select(0, cell); else setFollowLive(true); break;
        case "column-at": select(Math.min(n + 1, action.index), cell); break;
        case "hold-before": if (!event.repeat) setHold("before"); break;
        case "hold-route": if (!event.repeat) setHold("route"); break;
        case "difference": setDifference((value) => !value); break;
        case "wipe": setWipe((value) => !value); break;
        case "grid": setStageView((value) => (value === "grid" ? "cut" : "grid")); break;
        case "band": setBand((value) => (value === "preview" ? "takes" : "preview")); break;
        case "smoothing": setHalfLife((value) => nextHalfLife(value)); break;
        case "loss-axis": setAxis((value) => (value === "step" ? "time" : "step")); break;
        case "live": setFollowLive(true); break;
        case "fullscreen": toggleFullscreen(); break;
        case "help": setHelp(true); break;
        default: break;
      }
    };
    const onUp = (event: KeyboardEvent) => { if (isHoldKey(event.key)) setHold(null); };
    const page = globalThis.window;
    if (!page?.addEventListener) return;
    page.addEventListener("keydown", onDown);
    page.addEventListener("keyup", onUp);
    return () => { page.removeEventListener("keydown", onDown); page.removeEventListener("keyup", onUp); };
  });

  if (!runId || !summary) {
    return (
      <div className="space-y-3">
        <TrainCard title="Run" tag="training">
          <p className="max-w-3xl text-meta leading-relaxed text-fg">{`No run for ${subject.name} yet. New run… opens the Train sheet: pick a recipe (a quick first look on stills, or longer clip runs), see what the test-scene previews cost, read the exact settings, then press Start. Nothing trains before that press, and you can stop at the next checkpoint.`}</p>
          <div className="mt-2">
            <Button size="sm" variant="warm" disabled={!set || set.counts.train === 0} onClick={() => setSheet(true)}>New run…</Button>
            {(!set || set.counts.train === 0) && <span className="ml-2 text-meta text-muted">The training set has no picture marked to train on yet: add some in step 2 · Training set.</span>}
          </div>
        </TrainCard>
        {set && <TrainSheet open={sheet} onClose={() => setSheet(false)} subject={subject} set={set} offers={offers} onStarted={onStarted} />}
      </div>
    );
  }

  const words = subjectWords(subject.castForm?.pronoun);
  const trainItems = summary.run.manifest.items.filter((item) => item.role === "train");
  const clips = trainItems.filter((item) => item.kind === "take-clip").length;
  const bucket = bucketForFrames(clips && summary.run.recipe.clipFrames ? summary.run.recipe.clipFrames : summary.run.recipe.stillFrames);
  const beforeFirst = view ? view.series.filter((row) => row.launchId === view.run.launchId).length === 0 && ["loading", "caching", "previewing", "admitting", "queued"].includes(view.now.kind) && !(view.now.kind === "previewing" && (view.now.step ?? 0) > 0) : false;
  const loading = view && beforeFirst && ["loading", "caching"].includes(view.now.kind) ? { events: view.events, launchId: view.run.launchId, bucket, items: trainItems.length } : null;
  const stageCells = (plan?.cells ?? []).map((_, index) => labColumns?.cells[index] ?? { before: null, route: null });
  const headshot = subject.views?.headshot ?? null;
  const lastLine = view?.log.lines.at(-1) ?? null;
  /* Silence is not success: warm past three typical steps (the 90th percentile, so a mixed set's clip steps count). */
  const durations = (view?.series ?? []).map((row) => row.dt).filter((value): value is number => typeof value === "number" && value > 0).sort((a, b) => a - b);
  const typicalStep = durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.9))] : null;
  const silent = view?.log.lastLineAgoS !== null && view?.log.lastLineAgoS !== undefined && typicalStep !== null && isLive && view.now.kind === "training" && view.log.lastLineAgoS > 3 * typicalStep;
  const readout = view ? poolReadout(view.memory, view.nvsmi) : null;
  /* A settled run's record: when it ended, and how long it ran across its launches (an attempt refused before its trainer launched ran nothing). */
  const ranAttempts = (view?.run.attempts ?? []).filter((attempt) => attempt.launchId);
  const timedAttempts = ranAttempts.length ? ranAttempts : view?.run.attempts ?? [];
  const endedAt = timedAttempts.map((attempt) => attempt.endedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const firstStart = timedAttempts.map((attempt) => attempt.startedAt).filter((value): value is string => Boolean(value)).sort()[0] ?? null;
  /* A launch is a trainer the supervisor spawned (it has a launch id); an attempt refused before that never launched. */
  const launched = view?.run.attempts.filter((attempt) => attempt.launchId).length ?? 0;
  const wallWords = refusedStart ? "refused by the guardian before the trainer started"
    : endedAt && firstStart ? `ran ${fmtDuration((Date.parse(endedAt) - Date.parse(firstStart)) / 1000)} from its first start to its end, across ${launched} launch${launched === 1 ? "" : "es"}${refusedResume ? "; then its Resume was refused before the trainer started" : ""}` : null;
  const lrValues = [...new Set((view?.series ?? []).map((row) => row.lr).filter((value): value is number => typeof value === "number"))];
  const version = runs.length - runs.indexOf(summary);
  const recipeSteps = view?.run.maxSteps ?? summary.run.recipe.steps;
  const saveSteps: number[] = [];
  for (let at = summary.run.recipe.checkpointEvery; at < recipeSteps; at += summary.run.recipe.checkpointEvery) saveSteps.push(at);
  const savedSet = new Set((view?.checkpoints ?? []).filter((entry) => entry.complete && entry.step !== null).map((entry) => entry.step!));
  const finalSaved = (view?.checkpoints ?? []).some((entry) => entry.step === null && entry.complete);
  const nowStep = view?.run.step ?? 0;
  const selectedStep = shownCol >= 1 && shownCol <= n ? columns[shownCol - 1].step : null;
  const selectedCheckpoint = view?.checkpoints.find((entry) => (entry.step ?? recipeSteps) === selectedStep) ?? null;
  const queueBehind = view?.queue.behind ?? [];
  const behindSeconds = queueBehind.every((row) => row.estimateS !== null) ? queueBehind.reduce((sum, row) => sum + (row.estimateS ?? 0), 0) : null;
  const factor = replay ? Math.round((replay.endMs - replay.startMs) / REPLAY_MS) : span ? Math.round((span.endMs - span.startMs) / REPLAY_MS) : null;
  /* This run's numbers in plain words (lib/training/training-run-reading.ts): what each measured, and why it matters. */
  const reading = view ? trainingRunReading({
    who: words.object,
    series: view.series,
    previews: { cells: plan?.density === "off" ? 0 : plan?.cells.length ?? 0, points: columns.length, drawn: columns.reduce((sum, entry) => sum + entry.drawn, 0) },
    checkpoints: { planned: saveSteps.length + 1, saved: view.checkpoints },
    memory: { leastFreeGiB: readout?.leastAvailable ?? null, totalGiB: readout?.total ?? null, floorGiB: TRAINING_WATCHDOG_GIB },
    wallSeconds: settled && endedAt && firstStart ? (Date.parse(endedAt) - Date.parse(firstStart)) / 1000 : null,
    settled,
  }) : null;
  const readingCard = reading && !refusedStart ? <RunReadingCard rows={reading} onOpen={setGuide} /> : null;

  const transport = (
    <div role="group" aria-label="Emergence transport" className="flex min-w-0 flex-wrap items-center gap-1">
      <Button size="xs" variant="subtle" onClick={() => step(-1)} aria-label="The previous column (a hard cut)">◀</Button>
      <Button size="xs" variant="subtle" onClick={() => step(1)} aria-label="The next column (a hard cut)">▶</Button>
      <Button size="xs" variant="chip" selected={flipping} onClick={() => setFlipping((value) => !value)} title="Flip through the drawn columns, a hard cut every 1.4 s (Space)">Flipbook</Button>
      <Button size="xs" variant="chip" selected={hold === "before"} onPointerDown={() => setHold("before")} onPointerUp={() => setHold(null)} onPointerLeave={() => setHold((value) => (value === "before" ? null : value))} title="Hold: the untrained model (B)">Hold B · before</Button>
      <Button size="xs" variant="chip" selected={hold === "route"} onPointerDown={() => setHold("route")} onPointerUp={() => setHold(null)} onPointerLeave={() => setHold((value) => (value === "route" ? null : value))} title="Hold: today's route (T)">Hold T · route</Button>
      <Button size="xs" variant="chip" selected={difference} onClick={() => setDifference((value) => !value)} title="Where the adapter paints: |this − step 0| (D)">D · difference</Button>
      <Button size="xs" variant="chip" selected={wipe} onClick={() => setWipe((value) => !value)} title="Wipe against the previous column (W)">W · wipe</Button>
      <Button size="xs" variant="chip" selected={band === "takes"} onClick={() => setBand((value) => (value === "preview" ? "takes" : "preview"))} title="Previews ↔ Lab takes (P)">{band === "preview" ? "P · previews" : "P · Lab takes"}</Button>
      <Button size="xs" variant="chip" selected={followLive} onClick={() => setFollowLive(true)} title="Follow the newest column (L, End)">{isLive ? "Live ●" : "Latest"}</Button>
      {settled && span && <Button size="xs" variant="chip" selected={replay !== null} onClick={() => (replay ? setReplay(null) : startReplay())} title="Replay the whole run in 30 s, one compressed clock">{replay ? `Stop replay · ×${factor?.toLocaleString("en-US")}` : `Replay · ×${factor?.toLocaleString("en-US") ?? "–"}`}</Button>}
      <Button size="xs" variant="ghost" onClick={() => void saveFrame()} title="Save this preview as a PNG with its stamp: cell, seed, checkpoint, sha, PREVIEW, UNJUDGED">Save frame</Button>
      <Button size="xs" variant="ghost" className="ml-auto" onClick={toggleFullscreen}>Full screen</Button>
      <Button size="xs" variant="ghost" onClick={() => setHelp(true)} aria-label="The keys">?</Button>
    </div>
  );

  return (
    <div className="space-y-2">
      <div ref={fit.ref} style={fit.style} className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(22rem,1fr)] stage-fit:h-(--train-fit-h)">
        <div ref={stageRef} data-stage-column tabIndex={-1} className="min-w-0 space-y-1.5 bg-bg outline-none stage-fit:flex stage-fit:h-full stage-fit:min-h-0 stage-fit:flex-col stage-fit:overflow-y-auto">
          {plan && plan.density !== "off" && plan.cells.length > 0 ? (
            <EmergenceStage
              runId={summary.run.runId}
              plan={plan}
              columns={columns}
              cells={stageCells}
              col={shownCol}
              cell={Math.min(cell, plan.cells.length - 1)}
              onSelect={select}
              band={band}
              view={stageView}
              onView={setStageView}
              hold={hold}
              difference={difference}
              wipe={wipe}
              live={followLive && isLive}
              checkpointSha={checkpointSha}
              subjectName={subject.name}
              nowMs={nowMs}
              loading={loading}
              transport={transport}
              footer={<StripReading onOpen={setGuide} />}
              aside={<SeeingCard who={words.object} plan={plan} cell={Math.min(cell, plan.cells.length - 1)} sha={heldCol >= 1 && heldCol <= n ? checkpointSha.get(columns[heldCol - 1].step) ?? null : null} lookTargets={set?.brief?.lookTargetRunIds ?? []} headshotUrl={headshot ? labMediaUrl({ filename: headshot.filename, subfolder: headshot.subfolder ?? "", type: (headshot.type as "input" | "output" | undefined) ?? "input" }, 320) : null} />}
              dimmed={refusedStart}
              onOpenTool={onOpenTool}
            />
          ) : (
            <div className="flex aspect-video items-center justify-center rounded-md border border-dashed border-line px-6 text-center text-meta text-muted stage-fit:aspect-auto stage-fit:flex-1">
              This run draws no previews (its plan was frozen without them at Start), so there is no strip to watch: the loss, the Pool and the checkpoints are its record. Develop its checkpoints in the Lab to see {words.object}.
            </div>
          )}
          {!view && <p className="text-meta text-muted">Reading the run…</p>}
        </div>

        <div className="min-w-0 space-y-1.5 stage-fit:h-full stage-fit:min-h-0 stage-fit:overflow-y-auto stage-fit:pr-1">
          {(differentSet || changedSet || liveError || replay) && (
            <div className="space-y-0.5">
              {differentSet && <p className="text-meta text-muted">Viewing a different set. This Run keeps the set it trained on.</p>}
              {changedSet && set && <p className="truncate text-meta text-warm" title={`v${version} trained set ${summary.run.setDigest}; the set is now ${set.digest}`}>{`stale: v${version} trained set ${summary.run.setDigest.slice(0, 8)}…; the set has changed since`}</p>}
              {liveError && <p className="truncate text-meta text-danger">{liveError}</p>}
              {replay && <p className="truncate text-meta tabular-nums text-accent">{`REPLAY ×${factor?.toLocaleString("en-US")} · ${fmtDuration((replay.endMs - replay.startMs) / 1000)} in ${REPLAY_MS / 1000} s · at ${fmtDuration((replay.t - replay.startMs) / 1000)}`}</p>}
            </div>
          )}
          <TrainCard title={view?.narration.title ?? "Now"} tag="training" tagDetail="the supervisor's parse of ai-toolkit's own lines; the sentences are this build's" className="stage-fit:h-[5.5rem] stage-fit:overflow-hidden" right={<>
            <span className={cn("text-2xs tabular-nums", silent ? "text-warm" : "text-muted")} title={silent ? "longer than three typical steps since the trainer's last line: silence is not success" : undefined}>
              {view ? (isLive ? (view.log.lastLineAgoS !== null && view.log.lines.length > 0 ? `last line ${fmtDuration(view.log.lastLineAgoS)} ago${silent ? " ⚠" : ""}` : "no line yet") : endedAt ? `ended ${endedAt.slice(0, 16).replace("T", " ")}` : "") : ""}
            </span>
            <Button size="xs" variant="ghost" onClick={() => setLogOpen(true)}>Log ▸</Button>
          </>}>
            {view ? (
              <div className="space-y-0.5 text-meta">
                <p className="truncate text-fg" title={view.narration.what}>{view.narration.what}</p>
                <p className="truncate text-muted" title={view.narration.why}>{view.narration.why}</p>
                <p className="truncate font-mono text-2xs text-fg/80" title={lastLine ?? undefined}>{lastLine ?? "no line yet"}</p>
              </div>
            ) : <p className="text-meta text-muted">…</p>}
          </TrainCard>

          {/* A finished run says what comes after it, and how to train more (owner, 2026-11-15: "is there extended training"). */}
          {summary.status === "succeeded" && (
            <TrainCard title="Finished · what next" tag="training" tagDetail="this run's own record: its state and the trainer that ran it" data-train-run-next={summary.run.backendId}>
              <div className="space-y-1 text-meta leading-relaxed">
                <p className="text-fg">{`Step 4 · Judge: try its save points in real Text → Video takes; the last one is not always the best. Step 5 · Use: Mark the winner available, and Text → Video's Who's in it lists it as ${subject.name}.`}</p>
                <p className="text-muted" title={MORE_STEPS_SOURCE}>{summary.run.backendId === "ai-toolkit"
                  ? `More training: Extend training… (beside the run, above) continues from this run's final save point in a new run; this one stays as it is. ${MORE_STEPS_ADVICE}`
                  : `More training: this run was trained with Lightricks' ltx-trainer, which cannot be extended here; Extend training… continues only ai-toolkit runs. New run… starts a fresh run: Official · 2,000 steps on Lightricks' trainer, or an ai-toolkit recipe of up to 1,000 steps, which can be extended once it finishes. ${MORE_STEPS_ADVICE}`}</p>
              </div>
            </TrainCard>
          )}

          {/* Once the run has ended, its reading comes first; while it trains, the live cards do. */}
          {settled && readingCard}

          <TrainCard title="ETA" tag="estimate" tagDetail={view?.eta?.basisWords ?? "arithmetic from named measured inputs"} className="stage-fit:h-[5.5rem] stage-fit:overflow-hidden" right={<GuideButton section="speed" label="What the speed and time mean" onOpen={setGuide} />}>
            {view?.eta ? (
              <div className="space-y-0.5 text-meta">
                <p className="truncate text-fg">{`done ≈${fmtClock(view.eta.finishAt)} (${fmtClock(view.eta.lowAt)}–${fmtClock(view.eta.highAt)}) · ${fmtDuration(view.eta.pointS)} left${view.stops.atCheckpoint ? ` · ckpt ${view.stops.atCheckpoint.step} ≈${fmtClock(new Date((nowMs ?? 0) + (view.stops.atCheckpoint.estimate.parts.steps.pointS + view.stops.atCheckpoint.estimate.parts.saves.pointS) * 1000).toISOString())}` : ""}`}</p>
                <p className="truncate tabular-nums text-muted" title={view.eta.arithmetic}>{view.eta.arithmetic}</p>
                <p className="truncate text-muted" title={view.eta.basisWords}>{`basis: ${view.eta.basisWords}`}</p>
              </div>
            ) : (
              <div className="space-y-0.5 text-meta">
                <p className="truncate text-fg">{view ? (settled ? (wallWords ?? `the run is ${view.now.kind}`) : "estimating…") : "…"}</p>
                <p className="truncate text-muted">{view && settled ? (view.now.kind === "done" ? "No estimate once finished: this is the record." : refusedStart ? "No estimate: nothing ran." : "No estimate while it is not running: a Resume's is on its button.") : ""}</p>
              </div>
            )}
          </TrainCard>

          <TrainCard title={`Loss · raw · EMA ½-life ${halfLife ?? "off"} (causal) · p10–90`} tag="training" tagDetail="ai-toolkit's own printed loss at each step" right={<>
            <GuideButton section="loss" label="What the loss means" onOpen={setGuide} />
            <Button size="xs" variant="ghost" onClick={() => setHalfLife((value) => nextHalfLife(value))} title="Cycle the half-life (S)">S</Button>
            <Button size="xs" variant="ghost" onClick={() => setAxis((value) => (value === "step" ? "time" : "step"))} title="x axis: step or wall time (X)">{axis === "step" ? "X · step" : "X · time"}</Button>
          </>}>
            {view && (
              <>
                <LossChart series={view.series} events={view.events} maxSteps={recipeSteps} checkpointSteps={[...savedSet]} halfLife={halfLife} axis={axis} untilMs={untilMs} endMs={view.eta ? Date.parse(view.eta.finishAt) : null} label={`${subject.name}'s training loss by step`} />
                <p className="truncate text-2xs text-muted" title={`${lossClusterNote(view.series, view.events)}. A flat, noisy loss is normal here (G0: 0.17–0.57 at 5-s clips, no trend). It measures fit to the set, not whether it's ${words.object}: watch the strip. Not shown, because not logged: gradient norm and per-sigma loss.`}>
                  {`fit to the set, not likeness (G0: .17–.57, no trend) · ${lossClusterNote(view.series, view.events)} · gradient norm and per-σ loss not logged`}
                </p>
                <p className="truncate text-2xs text-fg/85" title="The learning rate ai-toolkit printed at each step, against the recipe's">
                  {`lr ${summary.run.recipe.learningRate.toExponential(1)} constant (recipe) · ${lrValues.length === 0 ? "not logged yet" : lrValues.length === 1 && Math.abs(lrValues[0] - summary.run.recipe.learningRate) < 1e-12 ? `logged ${lrValues[0].toExponential(1)} at every step ✓` : `logged ${lrValues.map((value) => value.toExponential(1)).join(", ")}`}`}
                </p>
              </>
            )}
          </TrainCard>

          <TrainCard title={`Pool${readout?.total ? ` · ${readout.total.toFixed(1)} GiB` : ""}`} tag="training" tagDetail="/proc/meminfo, the trainer group's resident memory and nvidia-smi, sampled by the supervisor at 1 Hz" right={<GuideButton section="memory" label="What the memory pool means" onOpen={setGuide} />}>
            {view && (
              <>
                <TrainPool memory={view.memory} nvsmi={view.nvsmi} events={view.events} bucket={bucket} untilMs={untilMs} label={`The Spark's memory while ${subject.name} trains`} />
                <p className="truncate text-2xs text-muted" title="stacked: trainer CUDA (nvidia-smi, its process group), then UNATTRIBUTED (MemTotal − MemAvailable − trainer CUDA, hatched); MemAvailable hangs from MemTotal; RSS and swap are lines; preview spans shaded (their peak is unmeasured)">
                  {readout ? `available ${readout.available?.toFixed(1) ?? "–"} (least ${readout.leastAvailable?.toFixed(1) ?? "–"}) · trainer CUDA ${readout.cuda?.toFixed(1) ?? "–"} · unattributed ${readout.unattributed?.toFixed(1) ?? "–"} (hatched) · RSS ${readout.rss?.toFixed(1) ?? "–"} (dashed line) · swap ${readout.swap?.toFixed(1) ?? "–"} GiB` : ""}
                </p>
              </>
            )}
          </TrainCard>

          <TrainCard title="Checkpoints · queue" tag="training" tagDetail="each checkpoint saved, hashed and key-checked by the studio, then registered as a candidate adapter; the queue is the GPU ledger, waits by the Lab's medians (an estimate)" right={<GuideButton section="checkpoints" label="What the checkpoints mean" onOpen={setGuide} />}>
            <div className="flex min-w-0 flex-wrap items-center gap-0.5 text-2xs">
              {[0, ...saveSteps, recipeSteps].map((at) => {
                const saved = at === recipeSteps ? finalSaved : at === 0 ? true : savedSet.has(at);
                const here = at !== 0 && nowStep >= at - summary.run.recipe.checkpointEvery && nowStep < at && isLive;
                const target = columns.findIndex((entry) => entry.step === at);
                return (
                  <span key={at} className="flex items-center gap-0.5">
                    {here && <span className="text-accent" title={`now: step ${nowStep}`}>▲</span>}
                    <button type="button" disabled={target < 0} onClick={() => select(target + 1, cell)} title={at === 0 ? "step 0: the untrained model" : saved ? `checkpoint ${at}: saved` : `checkpoint ${at}: to come`} className={cn("focusable rounded px-0.5 tabular-nums", selectedStep === at ? ACCENT_WASH : saved ? "text-fg" : "text-muted")}>
                      {`${saved ? "◆" : "◇"}${at}`}
                    </button>
                  </span>
                );
              })}
            </div>
            <p className="mt-0.5 truncate text-2xs text-muted" title={selectedCheckpoint?.sha256 ?? undefined}>
              {selectedCheckpoint ? `◆${selectedCheckpoint.step ?? recipeSteps} ${selectedCheckpoint.sha256 ? `hashed ${selectedCheckpoint.sha256.slice(0, 8)}… ✓` : "not hashed yet"} · ${selectedCheckpoint.keys ?? "?"} keys${selectedCheckpoint.keysMatchReference === true ? " ✓ match the reference" : selectedCheckpoint.keysMatchReference === false ? " ✗ differ from the reference" : ""} · ${selectedCheckpoint.adapter ? ("refused" in selectedCheckpoint.adapter ? `not registered: ${selectedCheckpoint.adapter.refused.message}` : `candidate ${selectedCheckpoint.adapter.sha256.slice(0, 8)}… ✓`) : "not registered yet"}${selectedStep !== null ? ` · previews ${columns.find((entry) => entry.step === selectedStep)?.drawn ?? 0}/${plan?.cells.length ?? 0}` : ""}` : selectedStep === 0 ? "step 0: the untrained model, no checkpoint" : "choose a checkpoint on the strip or here"}
            </p>
            <p className="mt-0.5 truncate text-2xs text-fg/85" title="The GPU ledger: what waits behind this run, by the Lab's own medians (an estimate)">
              {view?.now.kind === "queued"
                ? `GPU ▶ ${view.queue.ahead.length ? `${view.queue.ahead.length} ahead of this run${view.queue.ahead.every((row) => row.estimateS !== null) ? ` (≈${fmtDuration(view.queue.ahead.reduce((sum, row) => sum + (row.estimateS ?? 0), 0))} by their medians)` : ""}` : "this run is next"} · then this run holds it`
                : isLive ? `GPU ▶ this run${queueBehind.length ? ` · then ${queueBehind.length} waiting${behindSeconds !== null ? ` (≈${fmtDuration(behindSeconds)} by their medians)` : ""}${view?.eta ? ` · they start ≈${fmtClock(view.eta.finishAt)} or when you stop` : ""}` : " · nothing waiting behind it"}` : "GPU: this run holds nothing now"}
            </p>
          </TrainCard>

          {!settled && readingCard}
        </div>
      </div>

      <TrainSheetHost open={sheet} onClose={() => setSheet(false)} subject={subject} set={set} offers={offers} onStarted={onStarted} />

      <RunGuide section={guide} onSection={setGuide} onClose={() => setGuide(null)} words={words} preview={plan && plan.density !== "off" ? { width: plan.width, height: plan.height, frames: plan.frames, steps: plan.steps } : null} />

      <Modal open={logOpen} onClose={() => setLogOpen(false)} labelledBy="train-log-title" className="max-w-5xl!">
        <div className="flex max-h-[80vh] flex-col gap-2 p-3">
          <h2 id="train-log-title" className="text-sm font-semibold text-fg">{`train.log · the last ${view?.log.lines.length ?? 0} lines`}</h2>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded bg-bg p-2 font-mono text-2xs text-fg/90">{(view?.log.lines ?? []).join("\n") || "no lines yet"}</pre>
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={() => void navigator.clipboard?.writeText((view?.log.lines ?? []).join("\n")).catch(() => undefined)}>Copy log</Button>
            <Button size="xs" variant="subtle" onClick={() => setLogOpen(false)}>Close</Button>
          </div>
        </div>
      </Modal>

      <Modal open={help} onClose={() => setHelp(false)} labelledBy="train-keys-title" className="max-w-lg">
        <div className="space-y-2 p-4 text-meta">
          <h2 id="train-keys-title" className="text-sm font-semibold text-fg">The Run stop&apos;s keys</h2>
          <p className="text-fg">Space the flipbook (a finished run: the replay) · ← → a column, a hard cut · ↑ ↓ a cell · Home the Before column · End back to Live · 0–9 column N · hold B the untrained model · hold T today&apos;s route · D difference · W wipe · G grid · P previews ↔ Lab takes · S smoothing · X loss by step or time · L live · F full screen · ? this sheet.</p>
          <p className="text-muted">No key starts, stops, resumes or develops: those are labelled buttons, each saying what it costs. A focused control keeps its own keys.</p>
          <div className="flex justify-end"><Button size="xs" variant="subtle" onClick={() => setHelp(false)}>Close</Button></div>
        </div>
      </Modal>
    </div>
  );
}

function TrainSheetHost({ open, onClose, subject, set, offers, onStarted }: { open: boolean; onClose: () => void; subject: Character; set: TrainingSetView | null; offers: TrainingOffers | null; onStarted: (runId: string) => Promise<void> }) {
  if (!set) return null;
  return <TrainSheet open={open} onClose={onClose} subject={subject} set={set} offers={offers} onStarted={onStarted} />;
}
