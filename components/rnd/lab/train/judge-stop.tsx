"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, Select } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/workbench";
import { TrainCard } from "@/components/rnd/lab/train/train-ui";
import { answer, errorText, JSON_HEADERS, NO_STORE, useRunAdapters, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import type { LabTrainTabProps } from "@/components/rnd/lab/train/train-tab";
import type { TrainingEvaluation } from "@/lib/training/training-evaluation";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { checkLabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import { labRunPlayableUrl } from "@/lib/lab/lab-view";
import { adapterTriggerRefusal } from "@/lib/adapters/adapter-registry";
import { labVerdictLabel } from "@/lib/lab/lab-verdicts";
import {
  JUDGE_ACTIVE_STATES,
  judgeHandoff,
  judgeLadder,
  judgePairs,
  judgeProgress,
  judgeTakeQuery,
  judgeTakeRequest,
  judgeTakeTags,
  judgeCompareSides,
  type JudgeCompareSide,
  type JudgeRow,
  type JudgeSlot,
} from "@/lib/training/training-judge";
import { TrainingReport } from "@/components/rnd/lab/train/training-report";
import { JudgeCompare } from "@/components/rnd/lab/train/judge-compare";

const ROW_POLL_MS = 8000;

const RENDER_WORDS: Readonly<Record<string, string>> = { admitting: "Starting…", queued: "Waiting in the queue…", claimed: "Starting…", running: "Rendering…" };

/** One numbered stage of judging, and how far it is. */
function Stage({ n, title, state, done }: { n: number; title: string; state: string; done: boolean }) {
  return (
    <li data-judge-stage={n} data-done={done ? "" : undefined} className={cn("flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-1.5", done ? "border-good/40 bg-good/5" : "border-line bg-bg/40")}>
      <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold", done ? "bg-good text-bg" : "bg-panel-2 text-fg")}>{done ? "✓" : n}</span>
      <span className="min-w-0"><span className="block text-meta font-semibold text-fg">{title}</span><span className="block truncate text-2xs text-muted">{state}</span></span>
    </li>
  );
}

/** The two takes Judge's own Compare has open over the page, with what it asks of them. */
interface Comparing {
  readonly a: JudgeCompareSide;
  readonly b: JudgeCompareSide;
  readonly question: string | null;
}

/**
 * JUDGE (Train step 4; owner 2026-11-13: "a new user will still be like [what] am I doing"). One checkpoint, one test
 * scene, three stages on one page: make the takes (the same words and seed with the LoRA off and at two strengths),
 * compare two of them side by side, then choose in Use. Since 2026-11-15 the comparison opens OVER Judge
 * (judge-compare.tsx; owner: switching to the Compare tab "takes the user to another area ... and then the user has to
 * find its way back"), and its verdict lands back here; the full Compare tab is one press further for whoever wants it. A take is made HERE by the artist's click: the exact request
 * Text → Video's Render sends for the same prepared recipe, after the same validator, through the ordinary Lab
 * admission; it never renders on mount. Takes count only once their receipts match (the evaluation endpoint), and
 * nothing here scores a likeness.
 */
export function JudgeStop({ summary, offer = null, onOpenTool, onImproveSet, onUse }: {
  readonly summary: TrainingRunSummary | null;
  /** Text → Video's offer on this machine; without it no take can be made here. */
  readonly offer?: LabModeOffer | null;
  readonly onOpenTool: LabTrainTabProps["onOpenTool"];
  readonly onImproveSet: () => void;
  readonly onUse?: () => void;
}) {
  const runId = summary?.run.runId ?? null;
  const who = summary?.run.subjectName || "the subject";
  const [refresh, setRefresh] = useState(0);
  const refreshKey = `${summary?.status ?? ""}:${summary?.run.updatedAt ?? ""}:${refresh}`;
  const registry = useRunAdapters(runId ? [runId] : [], refreshKey);
  const [checkpoint, setCheckpoint] = useState("");
  const [evaluation, setEvaluation] = useState<TrainingEvaluation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [cellIndex, setCellIndex] = useState(0);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [rows, setRows] = useState<readonly JudgeRow[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [makeError, setMakeError] = useState<string | null>(null);
  const [comparing, setComparing] = useState<Comparing | null>(null);

  /* A new checkpoint (or run) starts empty; a refresh of the same one keeps its takes on screen while it reads. */
  useEffect(() => { setEvaluation(null); setChosen([]); setComparing(null); }, [runId, checkpoint]);
  useEffect(() => {
    let active = true;
    setError(null);
    setReading(true);
    if (runId) void answer<TrainingEvaluation>(fetch(`/api/training/runs/${runId}/evaluation${checkpoint ? `?checkpoint=${checkpoint}` : ""}`, NO_STORE))
      .then((body) => { if (active && body.runId === runId) setEvaluation(body); })
      .catch((cause) => { if (active) { setEvaluation(null); setError(errorText(cause)); } })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  }, [runId, checkpoint, refreshKey]);

  /* The takes this page queued for this run, found by their tag while they render. A failed read leaves the ladder to the receipts. */
  const rowsRead = useRef(0);
  const loadRows = useCallback(async () => {
    if (!runId) return;
    const read = ++rowsRead.current;
    try {
      const body = await answer<{ runs?: readonly JudgeRow[] }>(fetch(`/api/lab/runs?q=${encodeURIComponent(judgeTakeQuery(runId))}&limit=48`, NO_STORE));
      /* A read overtaken by a newer one never puts its older states back. */
      if (read !== rowsRead.current) return;
      setRows(Array.isArray(body.runs) ? body.runs.filter((row) => row && typeof row.runId === "string" && typeof row.status === "string" && Array.isArray(row.tags)) : []);
    } catch {
      /* The receipts still show every finished take. */
    }
  }, [runId]);
  useEffect(() => { void loadRows(); }, [loadRows, refresh]);
  const activeIds = rows.filter((row) => JUDGE_ACTIVE_STATES.has(row.status)).map((row) => row.runId).sort().join(",");
  const lastActive = useRef("");
  useEffect(() => {
    const before = lastActive.current ? lastActive.current.split(",") : [];
    lastActive.current = activeIds;
    /* A take that was on its way has settled: read the receipts again so it takes its place. */
    if (before.some((id) => !activeIds.split(",").includes(id))) setRefresh((value) => value + 1);
  }, [activeIds]);
  useEffect(() => {
    if (!activeIds) return;
    const timer = setInterval(() => void loadRows(), ROW_POLL_MS);
    return () => clearInterval(timer);
  }, [activeIds, loadRows]);

  if (!summary) return <TrainCard title="Judge" tag="training"><p className="max-w-3xl text-meta leading-relaxed text-muted">Nothing to judge yet. Judge compares a finished run's checkpoints in real Text → Video takes of your test scenes, at their seeds, and records your verdict. It opens once step 3 has trained a run; choose that run above.</p></TrainCard>;

  const currentSha = evaluation?.checkpoint?.sha256 ?? checkpoint;
  const adapters = [...(registry.adapters ?? [])].sort((a, b) => (b.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER) - (a.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER));
  const lastStep = adapters.reduce((most, adapter) => Math.max(most, adapter.provenance.checkpointStep ?? 0), 0);
  const cell = evaluation?.cells.find((entry) => entry.index === cellIndex) ?? evaluation?.cells[0] ?? null;
  const slots = cell && currentSha ? judgeLadder(cell, currentSha, rows) : [];
  const pairs = judgePairs(slots, evaluation?.judgments ?? [], who);
  const progress = judgeProgress(slots, pairs);
  const selected = chosen.filter((id) => cell?.takes.some((take) => take.runId === id));
  const pair = selected.length === 2 ? evaluation?.pairs.find((entry) => (entry.a === selected[0] && entry.b === selected[1]) || (entry.a === selected[1] && entry.b === selected[0])) : null;
  const adapter = registry.adapters?.find((entry) => entry.sha256 === currentSha) ?? null;

  /* The same checks Text → Video runs before its Render, for the same prepared recipe. */
  const handoffAt = (strength: number) => (cell?.prepare && currentSha ? judgeHandoff(cell.prepare, currentSha, strength) : null);
  const probe = handoffAt(1);
  const makeRefusal = !cell ? null
    : cell.preparationRefusal ?? (!probe ? "No prepared recipe for this checkpoint yet."
      : !offer ? "Text → Video is not offered on this machine, so no take can be made here."
        : checkLabAdapterHandoff(probe, offer) ?? (adapter ? adapterTriggerRefusal(probe.recipe?.prompt ?? "", adapter) : null));
  const missing = slots.filter((slot) => !slot.optional && (slot.state === "missing" || slot.state === "failed" || slot.state === "unmatched"));

  const make = async (targets: readonly JudgeSlot[]) => {
    if (!runId || !cell || !currentSha || makeRefusal || sending || !targets.length) return;
    setMakeError(null);
    let queued = 0;
    try {
      for (const slot of targets) {
        setSending(targets.length > 1 ? `Queuing ${queued + 1} of ${targets.length}: ${slot.name}…` : `Queuing ${slot.name}…`);
        const handoff = handoffAt(slot.strength);
        if (!handoff) throw new Error("No prepared recipe for this checkpoint.");
        await answer(fetch("/api/lab/runs", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ ...judgeTakeRequest(handoff), tags: judgeTakeTags(runId, currentSha, cell.index, slot.strength) }) }));
        queued += 1;
      }
    } catch (cause) {
      setMakeError(`${queued ? `${queued} of ${targets.length} queued; the rest were not. ` : ""}${errorText(cause)}`);
    } finally {
      setSending(null);
      await loadRows();
    }
  };
  /* The two takes open over Judge, weaker first; the receipts' word on the pair comes with them. */
  const compare = (first: { readonly runId: string; readonly strength: number }, second: { readonly runId: string; readonly strength: number }, question: string | null) => {
    const [a, b] = judgeCompareSides(first, second);
    setComparing({ a, b, question });
  };
  const comparingPair = comparing ? evaluation?.pairs.find((entry) => (entry.a === comparing.a.runId && entry.b === comparing.b.runId) || (entry.a === comparing.b.runId && entry.b === comparing.a.runId)) ?? null : null;
  const takeFps = typeof cell?.prepare?.slotValues?.fps === "number" ? cell.prepare.slotValues.fps : null;
  const openInVideo = (slot: JudgeSlot) => {
    const handoff = handoffAt(slot.strength);
    if (handoff) onOpenTool("t2v", handoff);
  };

  const tile = (slot: JudgeSlot): ReactNode => {
    const status = slot.row && slot.state === "rendering" ? RENDER_WORDS[slot.row.status] ?? "Rendering…" : null;
    return (
      <div key={slot.strength} data-judge-slot={slot.strength} data-state={slot.state} className={cn("flex min-w-0 flex-col rounded-md border bg-bg/40 p-2", slot.take ? "border-line" : "border-dashed border-line", slot.optional && !slot.take && "opacity-80")}>
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-meta font-semibold text-fg">{slot.name}</span>
          <span className="text-2xs tabular-nums text-muted">{`strength ${slot.strength}`}</span>
          {slot.optional && <span className="text-2xs uppercase tracking-wider text-muted">optional</span>}
          {status && <span role="status" className="ml-auto text-2xs font-semibold text-accent">{status}</span>}
        </div>
        {slot.take
          ? <video controls preload="metadata" playsInline src={labRunPlayableUrl(slot.take.runId)} className="mt-1.5 aspect-video w-full rounded object-contain" />
          : (
            <div className="mt-1.5 flex aspect-video w-full items-center justify-center rounded bg-panel-2/40 p-3 text-center text-meta text-muted">
              {status ? `${status} It appears here when it finishes.`
                : slot.state === "failed" ? `The last try did not finish${slot.row?.lastError ? `: ${slot.row.lastError}` : "."}`
                  : slot.state === "unmatched" ? (reading ? "Finishing…" : "It finished, but its receipt does not match this checkpoint's exact words and settings, so it is not counted here.")
                    : "Not made yet."}
            </div>
          )}
        <p className="mt-1.5 text-2xs leading-relaxed text-muted">{slot.why}</p>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1.5 text-2xs">
          {!slot.take && slot.state !== "rendering" && (
            <Button size="xs" variant={slot.optional ? "subtle" : "primary"} aria-label={`Make the ${slot.name} take`} disabled={makeRefusal !== null || sending !== null} onClick={() => void make([slot])}>{slot.state === "failed" ? "Try again" : "Make this take"}</Button>
          )}
          <Button size="xs" variant="ghost" aria-label={`Open the ${slot.name} take in Text → Video`} disabled={!cell?.prepare || !currentSha} onClick={() => openInVideo(slot)}>Open in Text → Video</Button>
          {slot.take && <a className="ml-auto text-accent hover:underline" href={`/runs/${slot.take.runId}`} target="_blank" rel="noreferrer">{`Receipt ${slot.take.runId.slice(0, 8)} ↗`}</a>}
          {slot.earlier > 0 && <span className="w-full text-muted">{`${slot.earlier} earlier take${slot.earlier === 1 ? "" : "s"} at this strength, under Compare any two.`}</span>}
        </div>
      </div>
    );
  };

  const bothBad = pairs.some((entry) => entry.bothBad);

  return (
    <div className="min-w-0 space-y-3" data-training-judge>
      <TrainCard title="Judge this checkpoint" tag="training" right={<Button size="xs" variant="subtle" onClick={() => setRefresh((value) => value + 1)}>Refresh takes</Button>}>
        <p className="max-w-4xl text-meta leading-relaxed text-muted">{`Does this LoRA work in a real take? Judge it the way you will use it: the same test scene at the same seed, with the LoRA off and at two strengths, side by side. The previews on step 3 were the trainer's quick sketches; these are finished Text → Video takes, and only your eyes decide whether it looks like ${who}.`}</p>
        <ol aria-label="Judging, in three stages" className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Stage n={1} title="Make the takes" done={progress.needed > 0 && progress.made === progress.needed} state={`${progress.made} of ${progress.needed} made${progress.rendering ? ` · ${progress.rendering} rendering` : ""}`} />
          <Stage n={2} title="Compare them" done={progress.comparisons > 0 && progress.judged === progress.comparisons} state={`${progress.judged} of ${progress.comparisons} compared`} />
          <Stage n={3} title="Choose in Use" done={false} state="mark the winner available: that finalizes it" />
        </ol>
        {(error || registry.error) && <p role="alert" className="mt-2 text-meta text-danger">{error ?? registry.error}</p>}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-0 text-meta text-muted">Save point
            <Select aria-label="Checkpoint to judge" size="sm" value={currentSha} onChange={(event) => setCheckpoint(event.target.value)} className="mt-1 block max-w-full">
              {!adapters.length && <option value="">No registered checkpoint yet</option>}
              {adapters.map((entry) => {
                const step = entry.provenance.checkpointStep;
                const name = step === null ? "Final" : `Step ${step}${step === lastStep ? " · the last save" : ""}`;
                return <option key={entry.sha256} value={entry.sha256} title={entry.sha256}>{["candidate", "available"].includes(entry.state) ? name : `${name} · ${entry.state}`}</option>;
              })}
            </Select>
          </label>
          <label className="min-w-0 text-meta text-muted">Test scene
            <Select aria-label="Judging cell" size="sm" value={cell?.index ?? 0} onChange={(event) => { setCellIndex(Number(event.target.value)); setChosen([]); }} className="mt-1 block max-w-full">
              {!evaluation?.cells.length && <option value={0}>{evaluation ? "No test scenes saved with this run" : "Reading test scenes…"}</option>}
              {evaluation?.cells.map((entry) => <option key={entry.index} value={entry.index}>{`${entry.label} · seed ${entry.seed}`}</option>)}
            </Select>
          </label>
          <p className="min-w-0 max-w-xl pb-1 text-2xs leading-relaxed text-muted">Judge one save point at a time. Start with the one that looked best on the step 3 strip: the last save is not always the best.</p>
        </div>
        {!evaluation && !error && <p className="mt-2 text-meta text-muted">Reading receipts…</p>}
        {cell && <figure className="mt-3">
          <figcaption className="text-2xs text-muted">{`The words, exactly as the previews used them · seed ${cell.seed}`}</figcaption>
          <blockquote className="mt-1 whitespace-pre-wrap break-words rounded border border-line bg-bg/50 p-3 text-meta text-fg">{cell.prompt}</blockquote>
        </figure>}
      </TrainCard>

      {cell && <>
        <TrainCard title="1 · Make the takes" data-judge-ladder="">
          <p className="max-w-4xl text-meta leading-relaxed text-muted">The same words and seed at each strength, so the only thing that changes is how hard the LoRA pulls. Each is a 5-second Text → Video take, rendered on the Spark one after another behind any other work; each appears here when it finishes.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {missing.length
              ? <Button size="sm" variant="primary" disabled={makeRefusal !== null || sending !== null} onClick={() => void make(missing)}>{`Make the ${missing.length} missing take${missing.length === 1 ? "" : "s"}`}</Button>
              : <span className="text-meta text-good">Every take is made: compare them below.</span>}
            {sending && <span role="status" className="text-meta text-accent">{sending}</span>}
            {!sending && missing.length > 0 && !makeRefusal && <span className="text-meta text-muted">{missing.map((slot) => slot.name).join(", ")}</span>}
          </div>
          {makeRefusal && <p className="mt-2 text-meta text-warm">{makeRefusal}</p>}
          {makeError && <p role="alert" className="mt-2 text-meta text-danger">{makeError}</p>}
          <div className={cn("mt-3 grid grid-cols-1 gap-3 md:grid-cols-2", slots.length > 4 ? "xl:grid-cols-3 2xl:grid-cols-5" : "2xl:grid-cols-4")}>{slots.map(tile)}</div>
        </TrainCard>

        <TrainCard title="2 · Compare them" data-judge-compare="">
          <p className="max-w-4xl text-meta leading-relaxed text-muted">Each Compare opens the two takes right here, side by side and playing together. Say which is better, or that both are bad, and add a note: the verdict is saved with both takes and you land back on this page.</p>
          <ul className="mt-2 space-y-2">
            {pairs.map((entry) => (
              <li key={entry.id} data-judge-pair={entry.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-bg/40 px-2.5 py-2">
                <span className="min-w-0 flex-1 text-meta text-fg">{entry.question}</span>
                <span className={cn("text-meta", entry.verdict ? (entry.bothBad ? "text-warm" : "text-good") : "text-muted")}>
                  {entry.verdict ? `You said: ${entry.verdict}` : entry.ready ? "Not compared yet" : `Needs the ${[entry.a, entry.b].filter((slot) => !slot.take).map((slot) => slot.name).join(" and ")} take`}
                </span>
                <Button size="xs" variant={entry.ready && !entry.verdict ? "primary" : "subtle"} disabled={!entry.ready} onClick={() => entry.a.take && entry.b.take && compare(entry.a.take, entry.b.take, entry.question)}>{`Compare ${entry.a.name} and ${entry.b.name}`}</Button>
              </li>
            ))}
          </ul>
          <details className="mt-3 text-meta text-muted">
            <summary className="cursor-pointer">{`Compare any two takes (${cell.takes.length})`}</summary>
            <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {cell.takes.slice(0, 12).map((take) => <div key={take.runId} className="min-w-0 rounded-md border border-line bg-bg/40 p-2">
                <video controls preload="metadata" playsInline src={labRunPlayableUrl(take.runId)} className="aspect-video w-full rounded object-contain" />
                <div className="mt-2 flex flex-wrap items-center gap-2 text-meta">
                  <label className="flex items-center gap-1.5"><input type="checkbox" aria-label={`Compare take ${take.runId.slice(0, 8)}`} checked={selected.includes(take.runId)} disabled={!selected.includes(take.runId) && selected.length >= 2} onChange={(event) => setChosen(event.target.checked ? [...selected, take.runId] : selected.filter((id) => id !== take.runId))} />{`Strength ${take.strength}`}</label>
                  <span className="text-muted">{take.runId.slice(0, 8)}</span>
                  <a className="ml-auto text-accent hover:underline" href={`/runs/${take.runId}`} target="_blank" rel="noreferrer">Receipt ↗</a>
                </div>
                <p className="mt-1 truncate text-2xs text-muted" title={take.recipe.revisionId ?? ""}>{take.recipe.packageId} · seed {take.seed}</p>
              </div>)}
            </div>
            {!cell.takes.length && <p className="mt-2">No completed take matches this checkpoint, these exact words and this seed yet. Make one above; the trainer previews stay on step 3.</p>}
            {cell.takes.length > 12 && <p className="mt-2">Showing the newest 12 matching takes; older takes remain in Runs and the evaluation data.</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2"><Button size="sm" variant="subtle" disabled={selected.length !== 2} onClick={() => { const [first, second] = selected.map((id) => cell.takes.find((take) => take.runId === id)); if (first && second) compare(first, second, null); }}>Compare and save verdict</Button><span>{pair ? `${pair.comparison.label} ${pair.scope}` : "Tick two takes. Review is side by side; this is not a blind trial."}</span></div>
          </details>
        </TrainCard>
      </>}

      <TrainCard title="3 · Choose" data-judge-choose="">
        <p className="max-w-4xl text-meta leading-relaxed text-muted">{`When a strength wins, go to step 5 · Use and Mark this save point available: that finalizes it, and Text → Video's Who's in it lists it as ${who}, by name. Set the winning strength there when you render. If even Full does not look like ${who}, judge another save point, or improve the training set and train again: more steps strengthen the training set's clothes and backdrop as much as the likeness. Keep this run to compare against.`}</p>
        {bothBad && <Notice tone="warning" className="mt-2">{`You marked a pair both bad: this save point has not learned ${who} well enough for this scene. Try another save point, or improve the set.`}</Notice>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {onUse && <Button size="sm" variant={progress.judged ? "primary" : "subtle"} onClick={onUse}>Go to step 5 · Use</Button>}
          <Button size="sm" variant="subtle" onClick={onImproveSet}>Improve training set</Button>
        </div>
        {evaluation && <details className="mt-3 text-meta text-muted">
          <summary className="cursor-pointer">The record behind this</summary>
          <p className="mt-2">{`${evaluation.coverage.completedTakes} finished take${evaluation.coverage.completedTakes === 1 ? "" : "s"} of these test scenes at this save point · ${evaluation.coverage.distinctSeeds} seed${evaluation.coverage.distinctSeeds === 1 ? "" : "s"} · ${evaluation.coverage.controlledStrengthPairs} controlled pair${evaluation.coverage.controlledStrengthPairs === 1 ? "" : "s"} (the same in everything but strength) · ${evaluation.coverage.judgedPairs} judged`}</p>
          <div className="mt-2 space-y-1">{evaluation.judgments.length ? evaluation.judgments.map((verdict) => <p key={verdict.verdictId}>{`${verdict.runA.slice(0, 8)} / ${verdict.runB.slice(0, 8)}: ${labVerdictLabel(verdict)}${verdict.note ? ` — ${verdict.note}` : ""}`}</p>) : <p>No verdict recorded for these checkpoint comparisons.</p>}</div>
          {cell?.prepare && probe?.recipe && <div className="mt-2"><p>{cell.prepare.sourceRunId ? `Settings from take ${cell.prepare.sourceRunId.slice(0, 8)}, the same for every strength:` : "Settings for a new comparison, the same for every strength:"}</p><pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all text-2xs">{JSON.stringify({ package: cell.prepare.expectedRevision, ...probe.recipe.slotValues, adapterStrength: "per take" }, null, 2)}</pre><p className="mt-1">Strength 0 keeps the same adapter graph and changes only its strength. A pair counts as controlled only after both receipts agree on everything else.</p></div>}
          <ul className="mt-2 list-disc pl-4">{(evaluation.limits ?? []).map((limit) => <li key={limit}>{limit}</li>)}</ul>
          <a href={`/api/training/runs/${runId}/evaluation${currentSha ? `?checkpoint=${currentSha}` : ""}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-accent hover:underline">Open evaluation data ↗</a>
        </details>}
      </TrainCard>
      <TrainingReport runId={summary.run.runId} refreshKey={refreshKey} judgingSha={currentSha || null} />
      <JudgeCompare
        open={comparing !== null}
        a={comparing?.a ?? null}
        b={comparing?.b ?? null}
        question={comparing?.question ?? null}
        controlled={comparingPair ? (comparingPair.controlledStrength ? "Only the LoRA strength differs between these two takes: their receipts agree on everything else, so any difference you see comes from the strength." : `${comparingPair.comparison.label} ${comparingPair.scope}`) : null}
        fps={takeFps}
        onClose={() => setComparing(null)}
        onSaved={() => setRefresh((value) => value + 1)}
        onOpenInCompare={(runIds) => { setComparing(null); onOpenTool("compare", { runIds }); }}
      />
    </div>
  );
}
