"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import { cn } from "@/lib/utils";
import { Button, Segmented, Select } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { TRAIN_STOPS, trainingSetInHand, type TrainLink, type TrainStop } from "@/lib/training/train-link";
import { trainingEstimate } from "@/lib/training/training-eta";
import { doneSteps, medianStillSeconds, stepDurations } from "@/lib/training/training-live";
import { trainStatus, type TrainStatus, type TrainStatusButton } from "@/lib/training/training-studio-status";
import { subjectWords, type SubjectWords } from "@/lib/training/training-subject";
import { TRAIN_STOP_NAMES, TRAIN_STOP_NUMBER, trainingNextStep, type TrainingNextStep } from "@/lib/training/training-next-step";
import type { TrainingLiveView } from "@/lib/training/training-live-server";
import { TrainHome } from "@/components/rnd/lab/train/train-home";
import { BriefStop } from "@/components/rnd/lab/train/brief-stop";
import { SetStop } from "@/components/rnd/lab/train/set-stop";
import { RunStop } from "@/components/rnd/lab/train/run-stop";
import { UseStop } from "@/components/rnd/lab/train/adapters-stop";
import { JudgeStop } from "@/components/rnd/lab/train/judge-stop";
import { ExtendTrainingSheet } from "@/components/rnd/lab/train/extend-sheet";
import { JSON_HEADERS, answer, errorText, useCharacters, useTrainingIndex, useTrainingLive, useTrainingSet, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import { StopGuide, TONE_DOT, TONE_TEXT } from "@/components/rnd/lab/train/train-ui";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";

/**
 * TRAIN, THE LAB'S TRAINING STUDIO (issue #181; the spec's winner,
 * lab-native with grafts). Teach LTX who someone is: pick pictures and clips
 * LTX drew of them, train, watch them appear, judge save points side by side
 * in real takes, finalize one in Use (Mark available), then choose them in
 * Text → Video's Who's in it and type their word.
 *
 * Every stop says which of the five it is, what it is for and what comes
 * after it (StopGuide, owner 2026-11-15: "brand new users are able to easily
 * do everything"); the status line holds the one button that moves on.
 *
 * Three held rows on every view: the Lab's tab strip (the shell's, compact,
 * with the queue chip), the SUBJECT ROW (who, and the five stops: Brief, Set,
 * Run, Judge, Use) and the STATUS LINE, one line that says what the run is
 * doing now and holds the only buttons on the page that act on the GPU, each
 * with its cost (lib/training/training-studio-status.ts). Start is in the Run
 * stop's Train sheet, behind a confirm; nothing trains, stops or resumes
 * without a labelled press, no key does any of it (lib/training/train-keys.ts),
 * and a refusal is shown in its own words with no button to retry it.
 *
 * Reads only through GETs; each write is one labelled button's own request.
 */

export interface TrainCompareHandoff { readonly runIds: readonly string[] }

/** Words handed to Text → Video for the artist to render there (the Before column's cell): its box and its seed, never rendered from here. */
export interface TrainToolHandoff {
  readonly prompt: string;
  readonly seed: number;
}

/** Starting words handed to Image → Video or the Image tab by the Set's grow guide (2026-09-29): its box only, never rendered from here. */
export interface TrainWordsHandoff {
  readonly prompt: string;
  /** Image → Video only: the start picture (one of the subject's own pictures, already in the Lab's input store). */
  readonly picture?: TrainHandoffPicture;
  /** Image → Video only: the end picture the take lands on (first and last frame), when the words need the subject's face at the end and the start picture has none. */
  readonly endPicture?: TrainHandoffPicture;
}

/** One of the subject's own pictures, already in the Lab's input store. */
export interface TrainHandoffPicture {
  readonly sha256: string;
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly width: number | null;
  readonly height: number | null;
}

export interface LabTrainTabProps {
  readonly link: TrainLink;
  readonly onLinkChange: (link: TrainLink) => void;
  /** Open another Lab tab (Grow in the Lab → Text → Video; Use → Text → Video; the grow guide → Image → Video or Image), with words (and a seed for Text → Video) for its box when handed. */
  readonly onOpenTool: (tab: "t2v" | "i2v" | "image" | "runs" | "compare", handoff?: TrainToolHandoff | TrainWordsHandoff | LabAdapterHandoff | TrainCompareHandoff) => void;
  /** Image → Video's offer on this machine (the starter pack sends its House request); null where it is not offered. */
  readonly videoOffer?: LabModeOffer | null;
  /** Text → Video's offer on this machine: Judge makes its takes through it. */
  readonly takeOffer?: LabModeOffer | null;
  readonly masterEncode?: LabMasterEncode;
}

/** One stop in plain words: what it is for, and what comes after it. */
export interface TrainStopGuide {
  readonly purpose: string;
  readonly then: string | null;
}

/*
 * The stops in the order a LoRA needs them, each said plainly (2026-11-11: the labels "Brief · Set 0 · Run –" had no
 * order and no meaning; owner, 2026-11-15: "brand new users are able to easily do everything"). One sentence for what
 * the stop is for and one for what comes after it, in the subject's own words. "Then" only names the next stop and
 * when to go: the move is the status line's button (lib/training/training-next-step.ts) or the stop's own.
 */
export function trainStopGuide(name: string, words: SubjectWords, trigger: string | null): Readonly<Record<TrainStop, TrainStopGuide>> {
  const word = trigger ?? "the trigger";
  return Object.freeze({
    brief: { purpose: `Choose the made-up word you will type to call ${name} up (the trigger), and two test scenes every save point draws, so you can watch the LoRA learn ${words.object}.`, then: "Next: step 2 · Training set." },
    set: { purpose: `The pictures the LoRA learns ${name} from. The trainer reads each picture with its caption and nothing else, so the captions are how you teach.`, then: `Next, once every training caption has ${word} in it: step 3 · Train.` },
    run: { purpose: `Start a run with New run…, then watch ${name} appear in the previews drawn at each save point (a copy of the LoRA kept as it trains).`, then: "Next, once the run has finished: step 4 · Judge." },
    judge: { purpose: `Try one save point in real Text → Video takes of your test scenes, with the LoRA off and on, and decide by eye whether it looks like ${name}.`, then: "Next, once a save point wins: step 5 · Use, to mark it available." },
    use: { purpose: `Finalize ${name}: Mark available on the save point you judged best, and Text → Video's Who's in it lists it as ${name}, by name.`, then: `The last step: after it, ${name} is called up by choosing ${words.object} there and typing ${word}.` },
  });
}

/** What the status line says once the run on screen has finished: Judge, then Use's Mark available. */
function finishedNext(stop: TrainStop, name: string): { readonly text: string; readonly stop: TrainStop | null } {
  if (stop === "judge") return { text: "Next: when a save point wins, Mark it available in step 5 · Use.", stop: null };
  if (stop === "use") return { text: `Next: Mark the save point you judged best available; that finalizes ${name} for Who's in it.`, stop: null };
  return { text: "Next: judge its save points in real takes (step 4), then Mark the best one available in step 5 · Use.", stop: "judge" };
}

const LIVE_STATUSES = new Set(["queued", "running", "stopping"]);

/** The newest run of this subject (the Run stop opens on it), newest first by creation. */
function runsFor(runs: readonly TrainingRunSummary[] | null, subjectId: string | null): TrainingRunSummary[] {
  if (!runs || !subjectId) return [];
  return runs.filter((entry) => entry.run.subjectId === subjectId).sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt));
}

/** "v1", "v2"… in creation order per subject. */
export function runVersion(runs: readonly TrainingRunSummary[], runId: string): number {
  const ordered = [...runs].sort((a, b) => a.run.createdAt.localeCompare(b.run.createdAt));
  return ordered.findIndex((entry) => entry.run.runId === runId) + 1;
}

/** The status line's numbers from a live view and its run. */
export function statusFor(view: TrainingLiveView, summary: TrainingRunSummary | null, nowMs: number): TrainStatus {
  const checkpoints = view.checkpoints.filter((checkpoint) => checkpoint.complete);
  const numbered = checkpoints.map((checkpoint) => checkpoint.step).filter((step): step is number => typeof step === "number");
  const lastCheckpoint = numbered.length ? Math.max(...numbered) : null;
  const reached = view.series.length ? Math.max(...view.series.map((row) => row.step)) : view.run.step;
  const attempts = view.run.attempts;
  const firstStart = attempts.map((attempt) => attempt.startedAt).filter((value): value is string => Boolean(value)).sort()[0] ?? null;
  const lastEnd = attempts.map((attempt) => attempt.endedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const wallS = firstStart && lastEnd ? (Date.parse(lastEnd) - Date.parse(firstStart)) / 1000 : null;
  const ahead = view.queue.ahead;
  const aheadSeconds = ahead.length && ahead.every((row) => row.estimateS !== null) ? ahead.reduce((sum, row) => sum + (row.estimateS ?? 0), 0) : null;
  /* A refused Resume (its newest attempt was one) keeps the run's checkpoints: the ordinary action is Resume again. */
  const newest = attempts.at(-1) ?? null;
  const refusedResume = view.now.kind === "refused" && newest?.mode === "resume";
  let resumeEstimate = null;
  if (summary && (["stopped", "failed-memory", "failed", "orphaned"].includes(view.now.kind) || refusedResume)) {
    const train = summary.run.manifest.items.filter((item) => item.role === "train");
    const clips = train.filter((item) => item.kind === "take-clip").length;
    const launches = attempts.map((attempt) => attempt.launchId).filter((id): id is string => Boolean(id));
    const lastLaunch = launches[0] ?? null;
    const done = doneSteps(view.events);
    resumeEstimate = trainingEstimate({
      recipe: summary.run.recipe,
      mix: { stills: train.length - clips, clips },
      plan: summary.run.previewPlan,
      step: lastCheckpoint ?? 0,
      launchStartStep: lastCheckpoint ?? 0,
      beforeFirstStep: true,
      sinceSpawnS: 0,
      stepDurations: lastLaunch ? stepDurations(view.series, view.events, lastLaunch) : [],
      medianStillS: medianStillSeconds(view.samples),
      sampled: done.sampled,
      saved: done.saved,
      inProgress: null,
      nowMs,
    });
  }
  return trainStatus({
    now: view.now,
    maxSteps: view.run.maxSteps,
    eta: view.eta,
    stops: view.stops,
    ahead: { count: ahead.length, seconds: aheadSeconds },
    lastCheckpoint,
    reached,
    wallS,
    checkpoints: checkpoints.length,
    nowMs,
    resumeEstimate,
    refusedResume,
  });
}

/**
 * Why a finished ltx-trainer run has no Extend training…: the continuation owner admits only a completed ai-toolkit Run
 * with its final checkpoint and optimizer (lib/training/training-continuation-server.ts), and New run… offers
 * ai-toolkit recipes of up to 1,000 steps and Lightricks' trainer at 2,000 (train-sheet.tsx OFFERED).
 */
export const NO_EXTEND_WHY = "This run was trained with Lightricks' ltx-trainer. Extend training… continues only a finished ai-toolkit run, from its final save point and optimizer. For more training, New run… starts a fresh run: Official · 2,000 steps on Lightricks' trainer, or an ai-toolkit recipe of up to 1,000 steps, which can be extended once it finishes.";

/** The trainer and base a run used, from its recorded backend. */
function runTrainerWords(backendId: string): string {
  return backendId === "ltx-trainer" ? "Lightricks ltx-trainer 1.6.2 · LTX 2.5 dev BF16" : "ai-toolkit ecee894 · LTX 2.5 dev INT8 ConvRot";
}

export function LabTrainTab({ link, onLinkChange, onOpenTool, videoOffer = null, takeOffer = null, masterEncode = "codec-default" }: LabTrainTabProps) {
  const { characters, error: characterError, reload: reloadCharacters } = useCharacters();
  const index = useTrainingIndex();
  const subjectId = link.subject;
  const subject = characters?.find((character) => character.id === subjectId) ?? null;
  const stop: TrainStop = link.stop ?? "brief";
  const subjectSets = useMemo(() => (index.sets ?? []).filter((entry) => entry.subjectId === subjectId), [index.sets, subjectId]);
  const subjectRuns = useMemo(() => runsFor(index.runs, subjectId), [index.runs, subjectId]);
  const runId = subjectRuns.find((entry) => entry.run.runId === link.run)?.run.runId ?? subjectRuns[0]?.run.runId ?? null;
  const runSummary = subjectRuns.find((entry) => entry.run.runId === runId) ?? null;
  const extensionContext = useRef({ runId, subjectId, mounted: false });
  if (extensionContext.current.runId !== runId || extensionContext.current.subjectId !== subjectId) {
    extensionContext.current = { runId, subjectId, mounted: extensionContext.current.mounted };
  }
  const selectedExtensionContext = extensionContext.current;
  useEffect(() => {
    extensionContext.current.mounted = true;
    return () => { extensionContext.current.mounted = false; };
  }, []);
  // A Run opens its own existing Set. An explicit Set choice belongs to this subject/Run context.
  const [chosenSet, updateChosenSet] = useState<{ setId: string; runId: string | null; subjectId: string | null } | null>(null);
  const chosenSetId = chosenSet?.runId === runId && chosenSet.subjectId === subjectId ? chosenSet.setId : null;
  const trainedSetIds = useMemo(() => new Set(subjectRuns.map((entry) => entry.run.setId)), [subjectRuns]);
  const setId = trainingSetInHand({ sets: subjectSets, chosenSetId, run: runSummary ? { setId: runSummary.run.setId, createdAt: runSummary.run.createdAt } : null, trainedSetIds });
  const setChosenSet = useCallback((setId: string) => updateChosenSet({ setId, runId, subjectId }), [runId, subjectId]);
  const setRead = useTrainingSet(setId);
  const runLive = runSummary ? LIVE_STATUSES.has(runSummary.status) : false;
  /*
   * The run the status line reads: the chosen subject's, or, on the home (no subject chosen), the one run
   * queued or training on the ledger, so progress is seen at a glance from anywhere in the Studio.
   */
  const activeRunId = index.offers?.active ?? null;
  const focusRunId = subject ? runId : activeRunId;
  const focusSummary = subject ? runSummary : (index.runs ?? []).find((entry) => entry.run.runId === activeRunId) ?? null;
  const focusLive = focusSummary ? LIVE_STATUSES.has(focusSummary.status) : false;
  const live = useTrainingLive(focusSummary ? focusRunId : null, focusLive);
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<TrainStatusButton | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [extendSheetOpen, setExtendSheetOpen] = useState(false);
  useEffect(() => { setExtendSheetOpen(false); }, [runId, subjectId]);
  /* The clock every estimate and "ago" reads: set after mount, advanced with each answer (never read while rendering on the server). */
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => { setNowMs(Date.now()); }, [live.view]);

  /* A run that changes state under the page (it finished, it was refused) reloads the index, so the Run row follows. */
  const liveKind = live.view?.now.kind ?? null;
  const { reload } = index;
  useEffect(() => {
    if (liveKind && focusSummary && ((LIVE_STATUSES.has(focusSummary.status) && ["done", "stopped", "failed", "failed-memory", "refused", "orphaned"].includes(liveKind)))) void reload();
  }, [liveKind, focusSummary, reload]);

  const go = useCallback((next: Partial<TrainLink>) => {
    if ((next.run !== undefined && next.run !== runId) || (next.subject !== undefined && next.subject !== subjectId)) updateChosenSet(null);
    onLinkChange({ ...link, ...next });
  }, [link, onLinkChange, runId, subjectId]);
  const status = live.view && live.view.run.runId === focusRunId && nowMs !== null ? statusFor(live.view, focusSummary, nowMs) : null;

  const act = async (what: string, action: () => Promise<unknown>) => {
    setPending(what);
    setActionError(null);
    try {
      await action();
    } catch (cause) {
      setActionError(errorText(cause));
    } finally {
      setPending(null);
    }
  };
  const press = (button: TrainStatusButton) => {
    const target = focusRunId;
    if (!target) return;
    if (button === "resume") {
      void act("resume", async () => {
        await answer(fetch(`/api/training/runs/${target}/resume`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({}) }));
        await index.reload();
        live.refresh();
      });
      return;
    }
    const mode = button === "stop-now" ? "now" : "checkpoint";
    void act(button, async () => {
      await answer(fetch(`/api/training/runs/${target}/stop`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ mode }) }));
      await index.reload();
      live.refresh();
    });
  };

  const extensionRefusal = !index.offers ? "Reading this machine’s training availability…" : index.offers.hostRefusal ?? (index.offers.active ? "A training Run is already queued or training." : null);
  const version = runId ? runVersion(subjectRuns, runId) : 0;
  const trigger = setRead.set && setRead.set.setId === setId ? setRead.set.trigger : subjectSets.find((entry) => entry.setId === setId)?.trigger ?? null;
  const GUIDE = trainStopGuide(subject?.name ?? "them", subjectWords(subject?.castForm?.pronoun), trigger);
  const STOP_TITLES = Object.fromEntries(Object.entries(GUIDE).map(([id, guide]) => [id, `Step ${TRAIN_STOP_NUMBER[id as TrainStop]} · ${TRAIN_STOP_NAMES[id as TrainStop]}: ${guide.purpose}`])) as Record<TrainStop, string>;
  const setCount = setRead.set && setRead.set.setId === setId ? setRead.set.items.filter((item) => item.role !== "dropped").length : subjectSets[0] ? subjectSets[0].counts.train + subjectSets[0].counts["held-out"] : 0;
  const step = (id: TrainStop) => <span aria-hidden className="mr-1 tabular-nums text-muted">{TRAIN_STOP_NUMBER[id]}</span>;
  const stops = [
    { id: "brief" as const, label: <>{step("brief")}{TRAIN_STOP_NAMES.brief}</>, title: STOP_TITLES.brief },
    { id: "set" as const, label: <>{step("set")}{TRAIN_STOP_NAMES.set} <span className="tabular-nums text-muted">{setId ? setCount : "–"}</span></>, title: STOP_TITLES.set },
    { id: "run" as const, label: <>{step("run")}{TRAIN_STOP_NAMES.run} {version ? <span className="tabular-nums">v{version}</span> : <span className="text-muted">–</span>}{runLive && <span aria-label="live" className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-accent align-middle" />}</>, title: STOP_TITLES.run },
    { id: "judge" as const, label: <>{step("judge")}{TRAIN_STOP_NAMES.judge}</>, title: STOP_TITLES.judge },
    { id: "use" as const, label: <>{step("use")}{TRAIN_STOP_NAMES.use}</>, title: STOP_TITLES.use },
  ];
  /* With no run to report, the status line says the one thing the subject still needs, and which step does it. */
  const next = subject && !focusRunId ? trainingNextStep({ name: subject.name, words: subjectWords(subject.castForm?.pronoun), hasSet: Boolean(setId), set: setRead.set && setRead.set.setId === setId ? setRead.set : null }) : null;

  const refusalFirst = index.offers?.hostRefusal ?? null;

  return (
    <div data-train-tab className="min-w-0 space-y-2">
      {/* The subject row. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex min-w-0 items-center gap-1.5">
          <span className="sr-only">Subject</span>
          <Select size="sm" inline aria-label="Subject" value={subjectId ?? ""} onChange={(event) => go({ subject: event.target.value || null, run: null, step: null, cell: null })} className="max-w-56">
            <option value="">Who to teach…</option>
            {(characters ?? []).map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
          </Select>
          {subject?.castForm && <span className="whitespace-nowrap text-meta text-muted">{subject.castForm.form}</span>}
          {setRead.set && setRead.set.setId === setId && <code className="whitespace-nowrap rounded bg-panel-2 px-1 text-meta text-fg" title="The trigger, exactly as typed: the captions carry it; nothing ever adds it">{setRead.set.trigger}</code>}
        </label>
        {subject && (
          <div className="min-w-0 max-w-full overflow-x-auto">
            <Segmented semantics="tabs" size="sm" label="Train stops" value={stop} onChange={(next) => go({ stop: next })} options={stops} />
          </div>
        )}
        {subject && (stop === "run" || stop === "judge" || stop === "use") && runSummary ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:ml-auto">
            <Select size="sm" inline aria-label="Training run" value={runSummary.run.runId} onChange={(event) => go({ run: event.target.value, step: null, cell: null })} className="min-w-0 max-w-[26rem]" title={`set ${runSummary.run.setDigest} · ${runSummary.run.recipe.label} · ${runTrainerWords(runSummary.run.backendId)}`}>
              {subjectRuns.map((entry) => <option key={entry.run.runId} value={entry.run.runId}>{`v${runVersion(subjectRuns, entry.run.runId)} · ${entry.run.recipe.label} · ${entry.status === "succeeded" ? "finished" : entry.status} · set ${entry.run.setDigest.slice(0, 8)}… · ${entry.run.createdAt.slice(0, 10)}`}</option>)}
            </Select>
            <Button size="sm" variant="subtle" className="shrink-0 whitespace-nowrap" disabled={!setRead.set || setRead.set.counts.train === 0} onClick={() => { setSheetOpen(true); go({ stop: "run" }); }}>New run…</Button>
            {runSummary.status === "succeeded" && runSummary.run.backendId === "ai-toolkit" && <Button size="sm" variant="subtle" className="shrink-0 whitespace-nowrap" disabled={extensionRefusal !== null} title={extensionRefusal ?? "Review additional training from this Run’s final checkpoint and retained optimizer."} onClick={() => setExtendSheetOpen(true)}>Extend training…</Button>}
            {/* Not an absent button with no reason (owner, 2026-11-15: "is there extended training"): an ltx-trainer run says why it has none. */}
            {runSummary.status === "succeeded" && runSummary.run.backendId !== "ai-toolkit" && (
              <span data-train-no-extend={runSummary.run.backendId} className="whitespace-nowrap text-meta text-muted" title={NO_EXTEND_WHY}>No Extend: ai-toolkit runs only</span>
            )}
          </div>
        ) : runSummary && (
          <p className="ml-auto hidden min-w-0 truncate text-meta text-muted lg:block" title={`set ${runSummary.run.setDigest} · ${runSummary.run.recipe.label} · ${runTrainerWords(runSummary.run.backendId)}`}>
            {`set ${runSummary.run.setDigest.slice(0, 8)}… · ${runSummary.run.recipe.label} · ${runTrainerWords(runSummary.run.backendId)}`}
          </p>
        )}
      </div>

      {/* The status line: one line, the only GPU buttons. */}
      <StatusLine
        subjectChosen={Boolean(subject)}
        who={subject ? null : focusSummary?.run.subjectName ?? null}
        status={status}
        hasRun={Boolean(focusRunId)}
        liveError={live.error}
        pending={pending}
        onPress={(button) => setConfirm(button)}
        onOpenRun={() => (subject ? go({ stop: "run" }) : focusSummary && go({ subject: focusSummary.run.subjectId, stop: "run", run: focusSummary.run.runId, step: null, cell: null }))}
        next={next}
        finished={subject && runSummary?.status === "succeeded" && live.view?.run.runId === runId && live.view.now.kind === "done" ? finishedNext(stop, subject.name) : null}
        currentStop={stop}
        onNext={(target) => go({ stop: target })}
        blocked={index.offers?.hostRefusal ?? (index.offers?.active && index.offers.active !== focusRunId ? "Another training run is queued or training; one runs at a time. Resume this one when it has ended." : null)}
      />
      {(actionError || characterError || index.error) && (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-meta text-danger">{actionError ?? characterError ?? index.error}</p>
      )}
      {subject && <StopGuide number={TRAIN_STOP_NUMBER[stop]} of={TRAIN_STOPS.length} name={TRAIN_STOP_NAMES[stop]} purpose={GUIDE[stop].purpose} then={GUIDE[stop].then} />}

      {!subject ? (
        <TrainHome
          characters={characters}
          sets={index.sets}
          runs={index.runs}
          hostRefusal={refusalFirst}
          live={status && focusSummary && live.view ? { runId: focusSummary.run.runId, subjectId: focusSummary.run.subjectId, state: status.state, step: live.view.run.step, maxSteps: live.view.run.maxSteps, finishAt: live.view.eta?.finishAt ?? null } : null}
          onChoose={(id, next) => go({ subject: id, stop: next })}
          onOpenTool={onOpenTool}
        />
      ) : stop === "brief" ? (
        <BriefStop subject={subject} sets={subjectSets} setId={setId} onChooseSet={setChosenSet} set={setRead.set && setRead.set.setId === setId ? setRead.set : null} setReadError={setRead.error} runs={subjectRuns} onSetChanged={async (next) => { if (next) setRead.replace(next); await index.reload(); }} onCreated={async (id) => { setChosenSet(id); await index.reload(); }} onGo={go} onOpenTool={onOpenTool} onCharacterChanged={reloadCharacters} />
      ) : stop === "set" ? (
        <SetStop subject={subject} sets={subjectSets} setId={setId} onChooseSet={setChosenSet} set={setRead.set && setRead.set.setId === setId ? setRead.set : null} setReadError={setRead.error} runs={subjectRuns} onReload={async () => { await setRead.reload(); await index.reload(); }} onCreated={async (id) => { setChosenSet(id); await index.reload(); }} onOpenTool={onOpenTool} videoOffer={videoOffer} masterEncode={masterEncode} onCharacterChanged={reloadCharacters} />
      ) : stop === "run" ? (
        <RunStop
          subject={subject}
          set={setRead.set && setRead.set.setId === setId ? setRead.set : null}
          runs={subjectRuns}
          runId={runId}
          live={live.view}
          liveError={live.error}
          offers={index.offers}
          nowMs={nowMs}
          link={link}
          onLinkChange={go}
          onStarted={async (id) => { await index.reload(); go({ run: id }); }}
          onOpenTool={onOpenTool}
          sheetOpen={sheetOpen}
          onSheet={setSheetOpen}
        />
      ) : stop === "judge" ? (
        <JudgeStop key={runId ?? "no-run"} summary={runSummary} offer={takeOffer} onOpenTool={onOpenTool} onImproveSet={() => go({ stop: "set" })} onUse={() => go({ stop: "use" })} />
      ) : (
        <UseStop key={`${subject.id}:${runId ?? "all"}`} subject={subject} runs={subjectRuns} runId={runId} onOpenTool={onOpenTool} onJudge={() => go({ stop: "judge" })} />
      )}

      {extendSheetOpen && runSummary && <ExtendTrainingSheet key={`extend:${runSummary.run.runId}`} open
        onClose={() => { if (extensionContext.current === selectedExtensionContext && selectedExtensionContext.mounted) setExtendSheetOpen(false); }}
        run={runSummary} onExtended={async (id) => {
          if (extensionContext.current !== selectedExtensionContext || !selectedExtensionContext.mounted) return;
          await index.reload();
          if (extensionContext.current !== selectedExtensionContext || !selectedExtensionContext.mounted) return;
          go({ stop: "run", run: id, step: null, cell: null });
        }} />}

      {/* Every GPU button opens this confirm, which says what pressing it costs; Enter never presses it. */}
      <Modal open={confirm !== null} onClose={() => setConfirm(null)} labelledBy="train-stop-confirm" className="max-w-lg">
        <div className="space-y-3 p-4">
          <h2 id="train-stop-confirm" className="text-sm font-semibold text-fg">{confirm === "stop-now" ? "Stop now" : confirm === "stop-checkpoint" ? "Stop at the next checkpoint" : confirm === "resume" ? "Resume training" : "Cancel the queued run"}</h2>
          <p className="text-meta leading-relaxed text-fg">
            {confirm === "stop-now"
              ? status?.stopNowCost ?? "Stops the trainer now."
              : confirm === "stop-checkpoint"
                ? `${status?.labels["stop-checkpoint"] ?? "Stop after the next checkpoint"}. The trainer saves the checkpoint and its optimizer state, draws that checkpoint's previews, then stops; every checkpoint is kept and Resume trains on from it.`
                : confirm === "resume"
                  ? `${status?.labels.resume ?? "Resume"}. A new attempt on the same run folder and the same frozen set and recipe: it reloads the model (G0 took about 130 s) and trains on from the last checkpoint kept, drawing the previews still to come. It holds the GPU until it ends or you stop it.`
                  : "The run has not started: cancelling stops it in the queue, and nothing is lost."}
          </p>
          <p className="text-meta text-muted">{confirm === "resume" ? "Renders you start wait behind it; do not sync over it." : "Renders waiting behind the run start once the trainer has stopped."}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>{confirm === "resume" || confirm === "cancel" ? "Not now" : "Keep training"}</Button>
            <Button size="sm" variant={confirm === "stop-now" ? "danger" : "warm"} disabled={pending !== null} onClick={() => { const button = confirm; setConfirm(null); if (button) press(button); }}>
              {confirm === "stop-now" ? "Stop now" : confirm === "stop-checkpoint" ? "Stop at the checkpoint" : confirm === "resume" ? "Resume" : "Cancel the run"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function StatusLine({ subjectChosen, who, status, hasRun, liveError, pending, onPress, onOpenRun, blocked, next = null, finished = null, currentStop, onNext }: {
  subjectChosen: boolean;
  /** On the home, whose run the line reads (the one queued or training), or null. */
  who: string | null;
  status: TrainStatus | null;
  hasRun: boolean;
  liveError: string | null;
  pending: string | null;
  onPress: (button: TrainStatusButton) => void;
  onOpenRun: () => void;
  /** Why a Resume cannot be sent now (another run holds the one training slot, or this is not the Spark), or null. */
  blocked: string | null;
  /** With no run: what the subject still needs, and the step that does it. */
  next?: TrainingNextStep | null;
  /** The run on screen has finished: what comes next, and the step to open (none where the stop already offers it). */
  finished?: { readonly text: string; readonly stop: TrainStop | null } | null;
  currentStop?: TrainStop;
  onNext?: (stop: TrainStop) => void;
}) {
  const pct = status?.progress ?? null;
  return (
    <div data-train-status className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-bg/60 px-2.5 py-1">
      {status ? (
        <>
          <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[status.tone])} />
          <button type="button" onClick={onOpenRun} className={cn("focusable shrink-0 text-meta font-semibold uppercase tracking-wider", TONE_TEXT[status.tone])} title={who ? `Open ${who}'s run` : "Open the Run stop"}>{status.state}</button>
          {who && <button type="button" onClick={onOpenRun} className="focusable shrink-0 text-meta font-semibold text-fg underline-offset-2 hover:underline" title={`Open ${who}'s run`}>{who}</button>}
          {pct !== null && (
            <span className="hidden h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-panel-2 sm:block" role="progressbar" aria-label="Training progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
              <span className="block h-full bg-accent" style={{ width: `${Math.round(pct * 100)}%` }} />
            </span>
          )}
          <p className="min-w-0 flex-1 basis-40 truncate text-meta text-fg/90" title={status.detail}>{status.detail}</p>
          {/* A finished run says what comes after it, on its own line (owner, 2026-11-15: "we never finalized one of the trainings"). */}
          {finished && <p role="status" data-train-finished-next="" className="min-w-0 basis-full text-meta text-good lg:basis-auto">{finished.text}</p>}
          {finished?.stop && onNext && currentStop !== finished.stop && (
            <Button size="xs" variant="subtle" className="shrink-0 whitespace-nowrap" onClick={() => onNext(finished.stop!)}>{`Go to step ${TRAIN_STOP_NUMBER[finished.stop]} · ${TRAIN_STOP_NAMES[finished.stop]}`}</Button>
          )}
          {/* Why Resume waits: its own line on a phone, beside the button from sm up; never pushing the line wider than the screen. */}
          {status.buttons.includes("resume") && blocked && <span className="order-last min-w-0 basis-full truncate text-2xs text-warm sm:order-none sm:max-w-72 sm:basis-auto" title={blocked}>{blocked}</span>}
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            {status.buttons.map((button) => (
              <Button key={button} size="xs" variant={button === "stop-now" ? "danger" : button === "resume" ? "warm" : "subtle"} disabled={pending !== null || (button === "resume" && blocked !== null)} onClick={() => onPress(button)} title={button === "resume" && blocked ? blocked : status.labels[button]} className="max-w-full whitespace-nowrap">
                {/* A phone shows the verb; its cost is in the confirm it opens (and in the title). */}
                <span className="sm:hidden">{(status.labels[button] ?? "").split(" · ")[0]}</span>
                <span className="hidden min-w-0 truncate sm:inline">{status.labels[button]}</span>
              </Button>
            ))}
          </div>
        </>
      ) : next && subjectChosen && !hasRun && !liveError ? (
        <>
          <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", next.ready ? "bg-good" : "bg-accent")} />
          <span className={cn("shrink-0 text-meta font-semibold uppercase tracking-wider", next.ready ? "text-good" : "text-accent")}>{next.ready ? "Ready" : "Next"}</span>
          <p role="status" className="min-w-0 flex-1 basis-60 text-meta text-fg/90">{next.text}</p>
          {onNext && currentStop !== next.stop && (
            <Button size="xs" variant="subtle" className="shrink-0 whitespace-nowrap" onClick={() => onNext(next.stop)}>{`Go to step ${TRAIN_STOP_NUMBER[next.stop]} · ${TRAIN_STOP_NAMES[next.stop]}`}</Button>
          )}
        </>
      ) : (
        <p className="min-w-0 truncate text-meta text-muted">
          {liveError ? `The run could not be read: ${liveError}` : hasRun ? "Reading the run…" : !subjectChosen ? "Nothing is queued or training. Nothing trains unless you press the labelled button: pick who to teach." : "No run yet. A run starts only from Run → New run…, behind its confirm."}
        </p>
      )}
    </div>
  );
}
