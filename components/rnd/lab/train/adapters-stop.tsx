"use client";

import type { LabAdapterHandoff } from "@/lib/lab/lab-adapter-picker";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/primitives";
import { subjectWords } from "@/lib/training/training-subject";
import { labRunPlayableUrl } from "@/lib/lab/lab-view";
import { judgeTakeQuery } from "@/lib/training/training-judge";
import type { TrainingEvaluation } from "@/lib/training/training-evaluation";
import { trainingUseAdvice, trainingUseEvidence, trainingUseJudgedPrefixes, type TrainingUseEvidence } from "@/lib/training/training-use";
import { JSON_HEADERS, NO_STORE, answer, errorText, useRunAdapters, type AdapterView, type Character, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import { Chip, TrainCard } from "@/components/rnd/lab/train/train-ui";

/**
 * USE (Training Studio §5.4, S5 in part): the checkpoints this subject's runs
 * registered in the adapter registry, each a `candidate` until the artist
 * marks it available, with a reason typed (one PATCH of its state, nothing
 * else about it changes). Text → Video's "Who's in it" picker offers
 * candidates and available adapters; this stop opens that tab, where the
 * artist picks it and types the trigger into the words (nothing adds it).
 *
 * MARK AVAILABLE IS FINALIZING (owner, 2026-11-15: "we never finalized one of the trainings? ... not sure what and
 * why I am selecting"). Who's in it lists an available adapter as the character's entry, by name, and keeps every
 * candidate behind its test-checkpoint switch, so the page says which save point, if any, is the finalized one, across
 * every run of this subject (the list below stays the selected run's). One read of the registry serves both.
 *
 * ONE SAVE POINT, ONE DECISION (owner, 2026-11-15: "the use tab is confusing ... a new user wouldn't know what to click
 * or what is going on here"). It used to be eleven identical rows, each with a hash, a key count, its own reason box
 * and its own Mark available, and nothing said which one step 4 had judged. Now the page shows ONE save point at a
 * time, in three stages: choose it (the one your Judge verdicts favour is chosen for you, and every other save point is
 * one press away in the row below), say why (the box starts with what you said in Judge, in your words, and you can
 * change all of it), and finalize it. Beside it: the take you judged, playing, and your verdicts. Once finalized, the
 * page says so and offers the one next thing: use the character in Text → Video. The hash, size and key map sit under
 * Technical details. Judge's verdicts are read from the save points Judge made takes of (their tags), one evaluation
 * each; nothing is scored and nothing is marked for you.
 */

/** A registry state as an artist says it; the registry's own word stays in the chip's title. */
function stateWords(state: string): string {
  return state === "candidate" ? "test checkpoint" : state === "available" ? "finalized" : state;
}

/** One numbered stage of finalizing, and how far it is (Judge's three stages, in the same shape). */
function Stage({ n, title, state, done }: { n: number; title: string; state: string; done: boolean }) {
  return (
    <div data-use-stage={n} data-done={done ? "" : undefined} className={cn("flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-1.5", done ? "border-good/40 bg-good/5" : "border-line bg-bg/40")}>
      <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold", done ? "bg-good text-bg" : "bg-panel-2 text-fg")}>{done ? "✓" : n}</span>
      <span className="min-w-0"><span className="block text-meta font-semibold text-fg">{title}</span><span className="block truncate text-2xs text-muted">{state}</span></span>
    </div>
  );
}

/** What the artist said in Judge about each save point Judge made takes of, read once per refresh. */
function useJudgedSavePoints(runIds: readonly string[], adapters: readonly AdapterView[] | null, refreshKey: string): { readonly evidence: readonly TrainingUseEvidence[]; readonly reading: boolean; readonly error: string | null } {
  const shas = (adapters ?? []).map((adapter) => `${adapter.provenance.trainingRunId}:${adapter.sha256}`).sort().join(",");
  const key = `${runIds.join(",")}|${shas}|${refreshKey}`;
  const [result, setResult] = useState<{ key: string; evidence: readonly TrainingUseEvidence[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!adapters) return;
    const controller = new AbortController();
    const read = async () => {
      const found: TrainingUseEvidence[] = [];
      for (const runId of runIds) {
        const own = adapters.filter((adapter) => adapter.provenance.trainingRunId === runId);
        if (!own.length) continue;
        const body = await answer<{ runs?: { tags?: string[] }[] }>(fetch(`/api/lab/runs?q=${encodeURIComponent(judgeTakeQuery(runId))}&limit=200`, { ...NO_STORE, signal: controller.signal }));
        const judged = trainingUseJudgedPrefixes(Array.isArray(body.runs) ? body.runs : []);
        for (const adapter of own.filter((entry) => judged.has(entry.sha256.slice(0, 12)))) {
          const evaluation = await answer<TrainingEvaluation>(fetch(`/api/training/runs/${runId}/evaluation?checkpoint=${adapter.sha256}`, { ...NO_STORE, signal: controller.signal }));
          const evidence = evaluation.runId === runId && evaluation.checkpoint?.sha256 === adapter.sha256 ? trainingUseEvidence(evaluation) : null;
          if (evidence) found.push(evidence);
        }
      }
      return found;
    };
    read()
      .then((evidence) => { if (!controller.signal.aborted) setResult({ key, evidence, error: null }); })
      .catch((cause) => { if (!controller.signal.aborted) setResult({ key, evidence: [], error: errorText(cause) }); });
    return () => controller.abort();
  }, [key]);
  const shown = result?.key === key ? result : null;
  return { evidence: shown?.evidence ?? [], reading: adapters !== null && shown === null, error: shown?.error ?? null };
}

export function UseStop({ subject, runs, runId, onOpenTool, onJudge }: {
  subject: Character;
  runs: readonly TrainingRunSummary[];
  runId?: string | null;
  onOpenTool: (tab: "t2v", handoff?: LabAdapterHandoff) => void;
  /** Step 4 · Judge, for a save point nothing has judged yet. */
  onJudge?: () => void;
}) {
  const allRunIds = runs.map((entry) => entry.run.runId);
  const runIds = runId ? [runId] : allRunIds;
  const refreshKey = runs.map((entry) => `${entry.run.runId}:${entry.status}:${entry.run.updatedAt}`).join(",");
  const { adapters: subjectAdapters, error, reload } = useRunAdapters(allRunIds, refreshKey);
  const adapters = subjectAdapters ? subjectAdapters.filter((adapter) => runIds.includes(adapter.provenance.trainingRunId ?? "")) : null;
  const judged = useJudgedSavePoints(runIds, adapters, refreshKey);
  const [chosenSha, setChosenSha] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const words = subjectWords(subject.castForm?.pronoun);
  const version = (runId: string | null) => (runId ? runs.length - runs.findIndex((entry) => entry.run.runId === runId) : null);
  const checkpointName = (adapter: AdapterView) => `v${version(adapter.provenance.trainingRunId) ?? "?"} · ${adapter.provenance.checkpointStep === null ? "final" : `ckpt ${adapter.provenance.checkpointStep}`}`;
  const markAvailable = async (sha256: string, why: string) => {
    setPending(sha256);
    setActionError(null);
    try {
      await answer(fetch(`/api/adapters/${sha256}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ state: "available", reason: why }) }));
      await reload();
    } catch (cause) {
      setActionError(errorText(cause));
    } finally {
      setPending(null);
    }
  };
  const sorted = [...(adapters ?? [])].sort((a, b) => (version(b.provenance.trainingRunId) ?? 0) - (version(a.provenance.trainingRunId) ?? 0) || (b.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER) - (a.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER));
  /* Finalized across every run of this subject: what Who's in it lists by name. */
  const finalized = (subjectAdapters ?? []).filter((adapter) => adapter.state === "available");
  /* The word to type: the shown run's own (each run froze its set's trigger), else the newest run's. */
  const trigger = (runs.find((entry) => entry.run.runId === runId) ?? runs[0])?.run.trigger ?? null;
  const advice = trainingUseAdvice(judged.evidence);
  const usable = sorted.filter((adapter) => adapter.state === "candidate" || adapter.state === "available");
  /* The save point on show: the artist's pick, else the one their verdicts favour, else the finalized one, else the newest. */
  const chosen = sorted.find((adapter) => adapter.sha256 === chosenSha)
    ?? sorted.find((adapter) => adapter.sha256 === advice?.sha256)
    ?? sorted.find((adapter) => adapter.state === "available")
    ?? usable[0] ?? sorted[0] ?? null;
  const evidenceOf = (sha: string) => judged.evidence.find((entry) => entry.sha256 === sha) ?? null;
  const evidence = chosen ? evidenceOf(chosen.sha256) : null;
  const recommended = chosen !== null && advice?.sha256 === chosen.sha256;
  const why = chosen ? reason[chosen.sha256] ?? (recommended ? advice.reason : "") : "";
  const strength = evidence?.strength ?? 1;
  const savePointName = checkpointName;
  const tryIt = (adapter: AdapterView) => onOpenTool("t2v", { adapterSha256: adapter.sha256, adapterStrength: strength });

  const verdictLines = (entry: TrainingUseEvidence): ReactNode => (
    <div data-use-verdicts className="space-y-1">
      {entry.verdicts.map((verdict) => (
        <p key={`${verdict.createdAt}:${verdict.words}`} className={cn("text-meta", verdict.kind === "both-bad" || (verdict.winner?.strength === 0) ? "text-warm" : "text-fg/90")}>
          <span className="font-semibold">{`You said: ${verdict.words}`}</span>
          {verdict.note && <span className="text-muted">{` · “${verdict.note}”`}</span>}
        </p>
      ))}
    </div>
  );

  return (
    <div className="space-y-3">
      <TrainCard title={`Finalize ${subject.name}`} tag="training" tagDetail="the adapter registry's records, by the training run that made each" right={<Button size="xs" variant="subtle" onClick={() => onOpenTool("t2v")}>Open Text → Video</Button>} data-train-use="">
        {subjectAdapters && (finalized.length ? (
          <p data-train-finalized="yes" className="text-meta font-semibold text-good">{`✓ ${subject.name} is finalized: ${finalized.map(checkpointName).join(", ")} ${finalized.length === 1 ? "is" : "are"} ${words.possessive} entry in Text → Video's Who's in it.`}</p>
        ) : subjectAdapters.length ? (
          <p data-train-finalized="no" className="text-meta font-semibold text-warm">{`${subject.name} is not finalized yet. Until you mark a save point available here, Who's in it shows ${words.possessive} save points only as test checkpoints.`}</p>
        ) : null)}
        <p className="mt-1 max-w-4xl text-meta leading-relaxed text-fg/90">
          {`Finalizing makes one save point ${subject.name}: Text → Video's Who's in it then lists it by ${words.possessive} name, and you type ${trigger ?? `${words.possessive} trigger`} into your own words to call ${words.object} up.`}
        </p>
        {error && <p className="mt-1 text-meta text-danger">{error}</p>}
        {adapters && sorted.length === 0 && <p className="mt-2 text-meta text-muted">{runs.length ? "No checkpoint of these runs is registered yet: a run registers each checkpoint as it lands." : "Nothing to use yet: every checkpoint a run saves appears here, ready to try in Text → Video with your own words and the trigger."}</p>}

        {chosen && <>
          <div aria-label="Finalizing, in three stages" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Stage n={1} title="Choose the save point" done={recommended || chosen.state === "available"} state={recommended ? `${savePointName(chosen)} · from your Judge verdicts` : savePointName(chosen)} />
            <Stage n={2} title="Say why" done={chosen.state === "available" || why.trim().length > 0} state={chosen.state === "available" ? "saved with it" : why.trim() ? "ready" : "what you saw when you judged it"} />
            <Stage n={3} title={`Finalize as ${subject.name}`} done={chosen.state === "available"} state={chosen.state === "available" ? `done: Who's in it lists it as ${subject.name}` : "one press; it renders nothing"} />
          </div>

          <div data-use-chosen={chosen.sha256} className="mt-3 grid min-w-0 grid-cols-1 gap-4 rounded-lg border border-line bg-bg/30 p-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-2">
              {evidence?.shown ? <>
                <video controls muted loop playsInline preload="metadata" src={labRunPlayableUrl(evidence.shown.runId)} className="aspect-video w-full rounded bg-black object-contain" />
                <p className="text-2xs text-muted">{`The take you judged: ${evidence.shown.name} · strength ${evidence.shown.strength} · ${evidence.shown.scene}`}</p>
              </> : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded border border-dashed border-line bg-panel-2/30 p-4 text-center text-meta text-muted">
                  {judged.reading ? <p>Reading your Judge verdicts…</p> : <>
                    <p>{`${savePointName(chosen)} has not been judged yet. Judge renders it beside LoRA off, at the same words and seed, so you can see whether it looks like ${subject.name}.`}</p>
                    {onJudge && <Button size="sm" variant="subtle" onClick={onJudge}>Judge it in step 4</Button>}
                  </>}
                </div>
              )}
              {evidence && evidence.verdicts.length > 0 && verdictLines(evidence)}
              {evidence && (evidence.bothBad || evidence.offWon) && <p className="text-meta text-warm">{`You did not judge this save point good: think twice before finalizing it, or judge another one.`}</p>}
              {judged.error && <p className="text-2xs text-muted">{`Your Judge verdicts could not be read here (${judged.error}); Judge still has them.`}</p>}
            </div>

            <div className="flex min-w-0 flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-semibold tabular-nums text-fg">{savePointName(chosen)}</span>
                <span className={cn("text-2xs font-semibold uppercase tracking-wider", chosen.state === "available" ? "text-good" : "text-accent")}>{stateWords(chosen.state)}</span>
                {recommended && <span data-use-recommended className="rounded border border-good/40 bg-good/10 px-1.5 py-0.5 text-2xs font-semibold text-good">your Judge pick</span>}
              </div>
              {chosen.state === "available" ? <>
                <p className="text-meta text-good">{`✓ This is ${subject.name}. Who's in it lists it by name.`}</p>
                {chosen.stateReason && <p className="text-meta text-muted">{`Why: “${chosen.stateReason}”`}</p>}
                <Button size="sm" variant="primary" onClick={() => tryIt(chosen)} title={`Open Text → Video with ${savePointName(chosen)} at strength ${strength}; no render starts.`}>{`Use ${subject.name} in Text → Video`}</Button>
                <p className="text-2xs leading-relaxed text-muted">{`There, ${subject.name} is already chosen under Who's in it. Write your shot with ${trigger ?? `${words.possessive} trigger`} in the words and press Render.`}</p>
              </> : chosen.state === "candidate" ? <>
                <label className="text-meta font-semibold text-fg" htmlFor={`use-why-${chosen.sha256.slice(0, 8)}`}>Why this one?</label>
                <textarea id={`use-why-${chosen.sha256.slice(0, 8)}`} aria-label={`Why ${chosen.sha256.slice(0, 8)} is available`} rows={3} placeholder="what you saw when you judged it, e.g. Full looked like her at both seeds" value={why} onChange={(event) => setReason((current) => ({ ...current, [chosen.sha256]: event.target.value }))} className="focusable w-full resize-y rounded-md border border-line bg-panel-2 px-2 py-1.5 text-xs text-fg placeholder:text-muted" />
                {recommended && <p className="text-2xs text-muted">Started from what you said in Judge. Change any of it; it is saved with the save point.</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" disabled={pending !== null || !why.trim()} title={`Finalize: ${checkpointName(chosen)} becomes ${subject.name}'s entry in Text → Video's Who's in it`} onClick={() => void markAvailable(chosen.sha256, why.trim())}>{pending === chosen.sha256 ? "Finalizing…" : `Finalize as ${subject.name}`}</Button>
                  <Button size="sm" variant="subtle" onClick={() => tryIt(chosen)} title={`Open checkpoint ${chosen.sha256} in Text → Video at strength ${strength}; no render starts.`}>Try it in Text → Video</Button>
                </div>
                <p className="text-2xs leading-relaxed text-muted">{`Finalizing renders nothing and changes nothing else about the save point. Trying it first opens Text → Video with it chosen at strength ${strength}; you write the words and press Render.`}</p>
              </> : <p className="text-meta text-muted">{`This save point is ${chosen.state}: it cannot be finalized or used.`}</p>}
              {actionError && <p role="alert" className="text-meta text-danger">{actionError}</p>}
              <details className="mt-auto text-2xs text-muted">
                <summary className="focusable cursor-pointer hover:text-fg">Technical details</summary>
                <div className="mt-1 space-y-0.5">
                  <p className="break-all font-mono">{chosen.sha256}</p>
                  <p>{`trigger `}<code className="rounded bg-panel-2 px-1 text-fg">{chosen.trigger}</code>{` · ${(chosen.byteLength / 1024 / 1024).toFixed(0)} MB${chosen.keyMap?.bases?.[0] ? ` · ${chosen.keyMap.bases[0].loadedKeys ?? "?"} keys map${chosen.keyMap.bases[0].notLoaded ? `, ${chosen.keyMap.bases[0].notLoaded} do not` : ""}` : ""} · registry state ${chosen.state}`}</p>
                  <p>Every checkpoint a run saved is hashed, key-checked against each base present and registered as a candidate (a test checkpoint). Finalizing moves it to available with your reason; nothing else about it changes, it renders nothing, and it is not undone on this page. More than one can be finalized; Who&apos;s in it then names each by its save point.</p>
                </div>
              </details>
            </div>
          </div>
        </>}

        {sorted.length > 0 && (
          <div className="mt-3">
            <p className="text-meta font-semibold text-fg">{`Every save point of ${runId ? "this run" : `${subject.name}'s runs`} (${sorted.length})`}</p>
            <p className="text-2xs text-muted">Press one to look at it above. A green dot was judged good in step 4, an amber one judged not good.</p>
            <ul aria-label="Save points" className="mt-1.5 flex flex-wrap gap-1.5">
              {sorted.map((adapter) => {
                const entry = evidenceOf(adapter.sha256);
                const good = entry ? entry.likeness && !entry.bothBad && !entry.offWon : false;
                const on = chosen?.sha256 === adapter.sha256;
                return (
                  <li key={adapter.sha256}>
                    <button type="button" aria-pressed={on} title={adapter.sha256} onClick={() => setChosenSha(adapter.sha256)} className={cn("focusable flex items-center gap-1.5 rounded-md border px-2 py-1 text-meta tabular-nums", on ? "border-accent/70 bg-accent/10 text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg")}>
                      {entry && <span aria-label={good ? "judged good" : "judged"} className={cn("size-2 rounded-full", good ? "bg-good" : "bg-warm")} />}
                      <span className="font-semibold">{checkpointName(adapter)}</span>
                      <Chip tone={adapter.state === "available" ? "good" : adapter.state === "candidate" ? "accent" : "muted"} title={`registry state: ${adapter.state}`}>{stateWords(adapter.state)}</Chip>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </TrainCard>
    </div>
  );
}
