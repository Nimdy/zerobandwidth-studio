"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { Button, Select, TextInput, Textarea } from "@/components/ui/primitives";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { captionCarriesTrigger, type TrainingBriefCell, type TrainingSetSummary, type TrainingSetView } from "@/lib/training/training-contract";
import { TRAINING_PREVIEWED_SCENES, trainingSceneSuggestionInput, trainingSceneSuggestionPreset, trainingSceneSuggestions, trainingSeedFromText, trainingTestSceneExamples, trainingTestSceneFramingAdvice, trainingTestSceneGuidance } from "@/lib/training/training-test-scenes";
import { labPromptPreset } from "@/lib/lab/prompt-presets";
import { G0_RATES, G0_SOURCE } from "@/lib/training/training-rates";
import { TRAINING_RECIPES } from "@/lib/training/training-recipes";
import { previewCost, PREVIEW_HOUSE, type PreviewPlan } from "@/lib/training/training-preview-plan";
import { fmtDuration } from "@/lib/training/training-studio-status";
import type { TrainLink } from "@/lib/training/train-link";
import type { ReelArms } from "@/lib/training/training-columns-server";
import { castFormWhy, subjectBar, subjectWords, type SubjectWords } from "@/lib/training/training-subject";
import { JSON_HEADERS, NO_STORE, answer, errorText, type Character, type TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
import { Chip, TrainCard } from "@/components/rnd/lab/train/train-ui";
import { CastFormChange, CastFormRow } from "@/components/cast-form-row";
import { TriggerCheck } from "@/components/rnd/lab/train/trigger-check";
import { ChangeTrigger } from "@/components/rnd/lab/train/change-trigger";

/**
 * BRIEF (Training Studio §5.2): who she is, what the adapter will let you do
 * and what it cannot, what it costs, the before reel and the bar it has to
 * beat, the look you are aiming for and YOUR judging words. The judging words
 * are stored exactly as typed or copied (the trigger is never inserted for
 * you: "Insert at cursor" is a button you press), and the first two, at both
 * seeds, are the previews a run draws at every save point. None of the Brief
 * is in the dataset digest.
 *
 * TEST HOW <SUBJECT> LEARNS (owner, 2026-11-11: "I arrived at Judging Words and did not understand what to enter,
 * why it matters, or how it impacts training"). The judging words are presented as what they do: two test scenes the
 * trainer draws at every save point, explained in plain words, with examples the artist may choose (each holding the
 * exact trigger because the artist presses it), and with Start's own refusals shown as each scene is typed. Only the
 * two drawn scenes are offered; scenes 3–4 a Brief already stores are kept exactly, labelled unused, under Advanced,
 * with the seeds and each scene's provenance. Saving keeps every scene in its place, so nothing moves into a drawn
 * slot on its own. The stored Brief, the preview plan and every run contract are unchanged.
 *
 * A person's scene whose words frame them too wide for the face to read ("head to toe", "full body", "from a
 * distance"…) gets one advice line under Start's refusals, with its source (MEASURED_REFERENCE §8c and the
 * 2026-11-13 Judge takes). It is advice only: Start accepts the words, and nothing changes them.
 */

/** A Brief's scenes as they are stored: in place, with only trailing empty scenes left out (an empty scene 1 keeps scene 2 second). */
function storedScenes(cells: readonly TrainingBriefCell[]): TrainingBriefCell[] {
  const kept = [...cells];
  while (kept.length && !kept[kept.length - 1].prompt && !kept[kept.length - 1].label) kept.pop();
  return kept;
}

const RECIPE_IDS = ["ltx25-subject-stills-v2", "ltx25-subject-clips49-v2", "ltx25-subject-clips121-v2"] as const;

/** G0's arithmetic for 1,000 steps of a recipe, every step at its largest bucket: steps x s/step + load. */
function recipeHours(recipeId: string): { readonly seconds: number; readonly words: string } {
  const recipe = TRAINING_RECIPES.find((entry) => entry.id === recipeId)!;
  const g0 = G0_RATES[recipe.clipFrames === 121 ? "x121" : recipe.clipFrames === 49 ? "x49" : "x1"];
  const seconds = recipe.steps * g0.sPerStep + g0.loadS;
  return { seconds, words: `${recipe.steps.toLocaleString("en-US")} × ${g0.sPerStep} s + load ${Math.round(g0.loadS)} s` };
}

function defaultPlan(cells: number): PreviewPlan {
  return { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: Array.from({ length: cells }, (_, index) => ({ index, prompt: "x", seed: 1, label: "", purpose: "held-out" as const, source: "typed" })) };
}

/**
 * What the adapter cannot carry, each line with its source, in the subject's own pronoun; a faceless being has
 * no face line. Height is relative to whoever else is in the shot, never to a named character (the subject may
 * be that character).
 */
function cannotLines(words: SubjectWords, faceless: boolean): readonly { readonly line: string; readonly source: string }[] {
  return [
    { line: `${words.Possessive} ${faceless ? "size" : "height"} beside anyone else in the shot: say it in the shot's words.`, source: "AGENTS: say what the references cannot carry" },
    { line: `Whatever is the same in every picture becomes ${words.object}${faceless ? "" : ", the outfit included"}.`, source: "PLAN T13" },
    { line: "It may freeze motion at a high strength: Judge measures it.", source: "the vendor's named failure" },
    /*
     * Corrected 2026-11-13: this line said "A face under ~75 px at the 960×544 training size (~150 px at 1920×1088)
     * is replaced by a generic one", which §8c does not say. §8c measured renders at 1920×1088 by framing, and its
     * table gives face WIDTH (61 / 148 px); the heights here are verdict.ts's (98 / 200 px).
     */
    ...(faceless ? [] : [{
      line: "A small face can come back as someone else's. At 1920×1088 a full-body framing gave a face 98 px tall that scored as a stranger; mid-thigh up (200 px tall) kept the same person. Frame mid-thigh up or tighter when the face must read.",
      source: "MEASURED_REFERENCE §8c (DGX Spark, 2026-09-16, one distinctive face: Bandwidth; 0.321 against the 0.343 stranger floor) and the kernel verdict (lib/studio/kernel/verdict.ts: face heights 98 and 200 px; §8c's table gives widths, 61 and 148 px)",
    }]),
    { line: "Two adapters in one shot: untested. One slot.", source: "the adapter registry" },
    { line: "Lab only. Shot lanes come later.", source: "PLAN Phase 9" },
    { line: "No sound: video only.", source: "MEASURED_REFERENCE §8ce" },
  ];
}

export function BriefStop({ subject, sets, setId = null, onChooseSet, set, setReadError, runs, onSetChanged, onCreated, onGo, onOpenTool, onCharacterChanged }: {
  subject: Character;
  sets: readonly TrainingSetSummary[];
  /** The set in hand, and choosing another: the trigger belongs to a set, so Plan says which. */
  setId?: string | null;
  onChooseSet?: (setId: string) => void;
  set: TrainingSetView | null;
  setReadError: string | null;
  runs: readonly TrainingRunSummary[];
  onSetChanged: (set: TrainingSetView | null) => Promise<void>;
  onCreated: (setId: string) => Promise<void>;
  onGo: (link: Partial<TrainLink>) => void;
  onOpenTool: (tab: "t2v") => void;
  /** After the subject's own record changed here (its cast form): read the characters again. */
  onCharacterChanged?: () => void;
}) {
  const faceless = subject.castForm?.embodiment === "light-being";
  const words = subjectWords(subject.castForm?.pronoun);
  const { subject: pronoun, object, possessive } = words;
  /* The bar this subject has to beat, as far as anything measured one for IT (never another subject's). */
  const bar = subjectBar(subject);
  const trigger = set?.trigger ?? null;
  const brief = set?.brief ?? null;
  const [draft, setDraft] = useState<{ judging: TrainingBriefCell[]; seeds: [string, string]; look: string[]; before: string[] } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [picker, setPicker] = useState<null | { kind: "look" | "before" } | { kind: "words"; cell: number }>(null);
  /* Which drawn scene's examples are open while it already holds words (an empty scene shows them by itself). */
  const [examplesFor, setExamplesFor] = useState<number | null>(null);
  /* The words each take gave a scene in this visit, so an edit that leaves them is no longer credited to the take. */
  const takeWords = useRef<Map<string, string>>(new Map());
  /* AI suggestions (2026-11-12): the Lab Prompt's CPU brain drafts scenes from what the set shows; the artist presses Use. */
  const [suggestions, setSuggestions] = useState<{ readonly textRunId: string; readonly scenes: readonly string[] } | null>(null);
  const [suggestPending, setSuggestPending] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const suggestedWords = useRef<Map<string, ReadonlySet<string>>>(new Map());
  const [newTrigger, setNewTrigger] = useState("");
  const boxes = useRef<(HTMLTextAreaElement | null)[]>([]);
  const cursor = useRef<Map<number, number>>(new Map());

  /* The draft starts from the stored Brief each time the set (or its Brief) changes. */
  const briefKey = `${set?.setId ?? ""}:${brief?.updatedAt ?? ""}`;
  useEffect(() => {
    setDraft({
      /* Always the two drawn scenes, then whatever else the Brief stores, each in its place. */
      judging: [...(brief?.judging ?? []).map((cell) => ({ ...cell })), ...Array.from({ length: Math.max(0, TRAINING_PREVIEWED_SCENES - (brief?.judging.length ?? 0)) }, () => ({ prompt: "", label: "", source: "typed" }))],
      seeds: brief ? [String(brief.seeds[0]), String(brief.seeds[1])] : ["424242", "77"],
      look: brief ? [...brief.lookTargetRunIds] : [],
      before: brief ? [...brief.beforeReelRunIds] : [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [briefKey]);

  /* The pinned takes, as the Lab lists them (their words, their outputs). */
  /* ...and the takes a scene was copied from, so an edit can be told apart from the take's own words. */
  const sceneTakes = (draft?.judging ?? []).map((cell) => (cell.source.startsWith("from-take:") ? cell.source.slice("from-take:".length) : "")).filter(Boolean).join(",");
  const pinned = useMemo(() => [...new Set([...(draft?.look ?? []), ...(draft?.before ?? []), ...sceneTakes.split(",").filter(Boolean)])], [draft?.look, draft?.before, sceneTakes]);
  const [takes, setTakes] = useState<ReadonlyMap<string, LabRunListing>>(new Map());
  useEffect(() => {
    if (!pinned.length) return;
    let live = true;
    answer<{ runs: LabRunListing[] }>(fetch(`/api/lab/runs?ids=${pinned.join(",")}`, NO_STORE))
      .then((body) => { if (live) setTakes(new Map(body.runs.map((run) => [run.runId, run]))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [pinned]);
  /* The before reel's arms, derived by lineage from the Lab's records (never stored). */
  const [reels, setReels] = useState<Readonly<Record<string, ReelArms>>>({});
  const beforeKey = (draft?.before ?? []).join(",");
  useEffect(() => {
    if (!beforeKey) {
      setReels({});
      return;
    }
    let live = true;
    answer<{ reels: Record<string, ReelArms> }>(fetch(`/api/training/columns?reels=${beforeKey}`, NO_STORE))
      .then((body) => { if (live) setReels(body.reels); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [beforeKey]);

  const dirty = useMemo(() => {
    if (!draft) return false;
    const stored = brief ?? { judging: [], seeds: [424242, 77], lookTargetRunIds: [], beforeReelRunIds: [] };
    return JSON.stringify(storedScenes(draft.judging)) !== JSON.stringify(stored.judging)
      || draft.seeds.join(",") !== stored.seeds.join(",")
      || draft.look.join(",") !== stored.lookTargetRunIds.join(",")
      || draft.before.join(",") !== stored.beforeReelRunIds.join(",");
  }, [draft, brief]);

  const create = async () => {
    setPending("create");
    setError(null);
    try {
      const body = await answer<{ set: TrainingSetView }>(fetch("/api/training/sets", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ subjectId: subject.id, trigger: newTrigger }) }));
      setNewTrigger("");
      await onCreated(body.set.setId);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(null);
    }
  };

  /* A seed box is a seed or nothing: an empty box used to be sent as seed 0. */
  const seeds = draft ? draft.seeds.map(trainingSeedFromText) : [null, null];
  const seedsValid = seeds.every((seed) => seed !== null);

  const save = async () => {
    if (!set || !draft || !seedsValid) return;
    setPending("save");
    setError(null);
    setSaved(null);
    try {
      const body = await answer<{ set: TrainingSetView }>(fetch(`/api/training/sets/${set.setId}`, {
        method: "PATCH",
        headers: JSON_HEADERS,
        body: JSON.stringify({ brief: {
          judging: storedScenes(draft.judging),
          seeds,
          lookTargetRunIds: draft.look,
          beforeReelRunIds: draft.before,
        } }),
      }));
      setSaved(`Saved ${new Date(body.set.brief?.updatedAt ?? Date.now()).toLocaleTimeString()} · the dataset digest did not move`);
      await onSetChanged(body.set);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(null);
    }
  };

  /*
   * Edited words are the artist's: a scene keeps its take as source only while it still holds that take's words, the
   * trigger aside (copying an untrained take's words and pressing Insert is how a scene is meant to start). Any other
   * edit makes it typed, so the badge never credits a take with words it did not have.
   */
  const withoutTrigger = (text: string) => text.split(/\s+/).filter((word) => word && word !== trigger).join(" ");
  const sourceAfterEdit = (cell: TrainingBriefCell, prompt: string) => {
    /* A chosen suggestion edited into other words is the artist's own: typed. */
    if (cell.source.startsWith("suggested:")) {
      const known = suggestedWords.current.get(cell.source.slice("suggested:".length));
      return known && !known.has(prompt) ? "typed" : cell.source;
    }
    if (!cell.source.startsWith("from-take:")) return cell.source;
    const runId = cell.source.slice("from-take:".length);
    const words = takeWords.current.get(runId) ?? takes.get(runId)?.prompt;
    if (words === undefined) return cell.source;
    return withoutTrigger(words) === withoutTrigger(prompt) ? cell.source : "typed";
  };
  /*
   * Ask the CPU brain through the Lab Prompt route (POST /api/lab/prompt, recorded in lab_text_runs): the subject's
   * trigger and the places, light and framing the set is tagged with. Only lines Start would accept are offered.
   */
  const suggest = async () => {
    if (!set || !trigger || !draft) return;
    const chosen = trainingSceneSuggestionPreset(faceless);
    const preset = labPromptPreset(chosen.id, chosen.version);
    if (!preset) return;
    setSuggestPending(true);
    setSuggestError(null);
    try {
      const text = trainingSceneSuggestionInput({ name: subject.name, form: subject.castForm?.form ?? null, trigger, items: set.items, scenes: draft.judging.slice(0, TRAINING_PREVIEWED_SCENES).map((cell) => cell.prompt) });
      const body = await answer<{ run: { textRunId: string; status: string; output: string | null; error: string | null } }>(fetch("/api/lab/prompt", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ task: preset.task, presetId: preset.id, presetVersion: preset.version, instruction: preset.instruction, engine: "chat", input: { kind: "text", text }, temperature: preset.temperature, maxTokens: preset.maxTokens, seed: Math.floor(Math.random() * 2_147_483_647) }),
      }));
      const scenes = body.run.status === "succeeded" && body.run.output ? trainingSceneSuggestions(body.run.output, trigger, faceless) : [];
      if (!scenes.length) {
        setSuggestions(null);
        setSuggestError(body.run.error ?? (faceless
          ? `The brain answered, but none of its lines held ${trigger} and passed Start's checks. Ask again.`
          : `The brain answered, but none of its lines held ${trigger}, passed Start's checks and kept ${possessive} face in frame (waist up or tighter). Ask again.`));
        return;
      }
      suggestedWords.current.set(body.run.textRunId, new Set(scenes));
      setSuggestions({ textRunId: body.run.textRunId, scenes });
    } catch (cause) {
      setSuggestError(errorText(cause));
    } finally {
      setSuggestPending(false);
    }
  };
  const chooseExample = (index: number, example: { readonly label: string; readonly prompt: string }) => {
    updateCell(index, { prompt: example.prompt, source: "typed", ...(draft?.judging[index]?.label ? {} : { label: example.label }) });
    cursor.current.set(index, example.prompt.length);
    setExamplesFor(null);
  };
  const updateCell = (index: number, next: Partial<TrainingBriefCell>) => setDraft((current) => current && ({ ...current, judging: current.judging.map((cell, at) => (at === index ? { ...cell, ...next } : cell)) }));
  const insertTrigger = (index: number) => {
    if (!trigger || !draft) return;
    const text = draft.judging[index].prompt;
    const at = Math.max(0, Math.min(text.length, cursor.current.get(index) ?? text.length));
    const before = text.slice(0, at);
    const after = text.slice(at);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    const next = `${before}${lead}${trigger}${trail}${after}`;
    updateCell(index, { prompt: next, source: sourceAfterEdit(draft.judging[index], next) });
    cursor.current.set(index, at + lead.length + trigger.length);
  };

  const pick = (rows: readonly LabTakeRow[]) => {
    if (!picker || !draft) return;
    if (picker.kind === "look") setDraft({ ...draft, look: rows.map((row) => row.runId).slice(0, 4) });
    else if (picker.kind === "before") setDraft({ ...draft, before: rows.map((row) => row.runId).slice(0, 16) });
    else if (picker.kind === "words") {
      const cellIndex = picker.cell;
      const row = rows[0];
      if (!row) return;
      /* The take's whole bound words, copied visibly into the box; the trigger is NOT inserted. */
      void answer<{ runs: LabRunListing[] }>(fetch(`/api/lab/runs?ids=${row.runId}`, NO_STORE)).then((body) => {
        const words = body.runs[0]?.prompt ?? row.promptPreview;
        takeWords.current.set(row.runId, words);
        updateCell(cellIndex, { prompt: words, source: `from-take:${row.runId}` });
      }).catch((cause) => setError(errorText(cause)));
    }
  };

  const judgingWords = new Set((draft?.judging ?? []).map((cell) => cell.prompt).filter(Boolean));
  const reelOnOtherWords = (draft?.before ?? []).some((id) => takes.get(id) && !judgingWords.has(takes.get(id)!.prompt));
  const cost4 = previewCost(defaultPlan(4), { steps: 1000, checkpointEvery: 100 });
  const kept = set ? set.items.filter((item) => item.role !== "dropped").length : 0;

  return (
    <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <TrainCard title="Who" tag="project" tagDetail="the character library's own record">
          <div className="flex min-w-0 flex-wrap gap-3">
            <div className="flex gap-2">
              {(["headshot", "body"] as const).map((view) => {
                const ref = subject.views?.[view];
                return ref ? (
                  /* eslint-disable-next-line @next/next/no-img-element -- the library's adopted view */
                  <img key={view} src={labMediaUrl({ filename: ref.filename, subfolder: ref.subfolder ?? "", type: (ref.type as "input" | "output" | undefined) ?? "input" }, 320)} alt={`${subject.name} · ${view}`} className="h-28 w-20 rounded-md object-cover ring-1 ring-inset ring-line" />
                ) : null;
              })}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-semibold text-fg">{subject.name}<span className="ml-2 text-meta font-normal text-muted">{subject.castForm ? `${subject.castForm.form} · ${subject.castForm.pronoun}` : "form not recorded"}</span></p>
              {subject.castForm && <CastFormChange character={subject} recorded={subject.castForm} onSaved={async () => { onCharacterChanged?.(); }} />}
              {!subject.castForm && (
                /* The character's own record, through its own PATCH (the Director's row): without it the studio says "they" and caption checks cannot name what the subject is. */
                <div className="space-y-1 rounded-md border border-line/70 bg-bg/40 p-2">
                  <p className="text-meta text-muted">{`Say what ${subject.name} is (a woman, a man, a being of light…) and the pronoun to use. ${castFormWhy(subject.name, set?.trigger)}`}</p>
                  <ul><CastFormRow character={subject} recorded={null} onSaved={async () => { onCharacterChanged?.(); }} /></ul>
                </div>
              )}
              {set ? (<>
                <p className="text-meta text-muted">Trigger <code className="rounded bg-panel-2 px-1 text-fg">{set.trigger}</code>{` · set ${set.digest.slice(0, 8)}… · ${sets.length} set${sets.length === 1 ? "" : "s"} for ${object}`}. The trigger belongs to this set: its captions carry it where {pronoun} is named, and nothing ever adds it.</p>
                {sets.length > 1 && onChooseSet && (
                  <label className="flex flex-wrap items-center gap-1.5 text-meta text-muted">
                    The set you are working on
                    <Select size="sm" inline className="min-w-0" aria-label="Set for this plan" value={setId ?? set.setId} onChange={(event) => onChooseSet(event.target.value)}>
                      {sets.map((entry) => <option key={entry.setId} value={entry.setId}>{`${entry.name} · trigger ${entry.trigger} · ${entry.counts.train} train`}</option>)}
                    </Select>
                  </label>
                )}
                <TriggerCheck trigger={set.trigger} compact />
                <ChangeTrigger set={set} runsOnSet={runs.filter((entry) => entry.run.setId === set.setId).length} subjectName={subject.name} onChanged={async (next) => { if (next.setId === set.setId) await onSetChanged(next); else await onCreated(next.setId); }} />
              </>) : (
                <div className="space-y-1.5">
                  <label className="flex flex-wrap items-center gap-1.5">
                    <span className="text-meta text-muted">Trigger</span>
                    <TextInput aria-label="Trigger word" value={newTrigger} onChange={(event) => setNewTrigger(event.target.value)} placeholder="e.g. bndw" className="h-8 w-40 py-1 text-xs" />
                    <Button size="sm" variant="primary" disabled={!newTrigger || pending !== null} onClick={() => void create()}>{`Make ${possessive} set`}</Button>
                  </label>
                  <TriggerCheck trigger={newTrigger} subjectName={subject.name} onPick={setNewTrigger} />
                  <p className="text-meta text-muted">A made-up word, stored exactly as typed. What matters is how LTX splits it: a piece that is a real word carries that word into every take (&quot;hband&quot; = h · band, and the headbands). The check above reads it with LTX&apos;s own tokenizer.</p>
                </div>
              )}
            </div>
          </div>
        </TrainCard>

        <TrainCard title="What it will let you do" tag="code" tagDetail="this build's words for what an adapter of this kind is for">
          <p className="text-meta leading-relaxed text-fg">
            {faceless
              ? `Type ${trigger ?? "its word"} in Text → Video and LTX draws ${subject.name} in motion, as LTX animates light.`
              : `Type ${trigger ?? `${possessive} word`} in Text → Video and LTX draws ${object} itself: its own light, any world, any framing. No first picture, no klein edit. Then Save frame → Send to shot, as today.`}
          </p>
        </TrainCard>

        <TrainCard title="What it cannot do" tag="code" tagDetail="each line's source is shown when you point at it">
          <ul className="list-disc space-y-0.5 pl-4">
            {cannotLines(words, faceless).map((entry) => (
              <li key={entry.line} title={`Source: ${entry.source}`} className="text-meta text-fg/90">{entry.line}</li>
            ))}
            <li title="Source: AGENTS" className="text-meta text-fg/90">{faceless ? "No instrument here can score a faceless being at all: you judge it by eye." : `No instrument can say it is ${object}; you decide.`}</li>
          </ul>
        </TrainCard>

        <TrainCard title="What it costs" tag="estimate" tagDetail={`${G0_SOURCE.label} ${G0_SOURCE.date}: ${G0_SOURCE.conditions}`}>
          <ul className="space-y-0.5 text-meta">
            {RECIPE_IDS.map((id) => {
              const recipe = TRAINING_RECIPES.find((entry) => entry.id === id)!;
              const hours = recipeHours(id);
              return (
                <li key={id} className="flex min-w-0 gap-2">
                  <span className="w-40 shrink-0 text-fg">{recipe.label}</span>
                  <span className="shrink-0 tabular-nums text-fg">≈{fmtDuration(hours.seconds)}</span>
                  <span className="min-w-0 truncate text-muted" title={hours.words}>{hours.words}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-meta text-muted">
            {`+ previews at every save point: ${fmtDuration(cost4.lowS)}–${fmtDuration(cost4.highS)} for 4 stills × ${cost4.points} points (arithmetic, unmeasured until the first run times one). G0 ran 30 steps with the studio down; clip rows assume every step is a clip, and a mix runs faster. Your picks: 30–40 items (vendor guidance, not measured here). Disk: about 327 MB a checkpoint and a 1.3 GB resume file (G0). Renders wait behind a run.`}
          </p>
        </TrainCard>

      </div>

      <div className="min-w-0 space-y-3">
        <TrainCard title={`Test how ${subject.name} learns`} tag="run" tagDetail="your two test scenes, stored with the set exactly as typed, chosen or copied; the Brief is not in the dataset digest">
          {!set ? (
            <p className="text-meta text-muted">Make the set first; the test scenes are stored with it.</p>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-1 text-meta leading-relaxed">
                <p className="text-fg">
                  {`Your training set teaches the LoRA. These two scenes don't: they are what the trainer draws as preview pictures at every save point, so you can watch ${subject.name} appear in places the set doesn't show.`}
                </p>
                <ul className="list-disc space-y-0.5 pl-4 text-muted">
                  <li>{`The same two scenes, at the same two seeds, are drawn at every checkpoint, starting with the untrained model, so the pictures differ only by how far training has gone.`}</li>
                  <li>{`Write the place, the light and the framing, never what ${pronoun} ${pronoun === "they" ? "look" : "looks"} like (the set shows that). Put ${trigger} where ${pronoun} ${pronoun === "they" ? "appear" : "appears"}: nothing adds it for you.`}</li>
                  {!faceless && subject.castForm && <li>{`Say "${object}" once too ("…the stalls on both sides of ${object}"). ${trigger ?? "The trigger"} is a made-up word with no gender, and on the faster text-to-video lane words without a pronoun drew the wrong person.`}</li>}
                  <li>{`They never become training captions and nothing scores them. A preview is a quick trainer still, not a finished take: you judge them by eye, then make real takes in Judge.`}</li>
                </ul>
              </div>
              <div className="space-y-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button size="sm" variant="subtle" disabled={suggestPending || !trigger} onClick={() => void suggest()}>{suggestPending ? "Asking the brain…" : "Suggest scenes with AI"}</Button>
                  <span className="min-w-0 flex-1 text-2xs leading-relaxed text-muted">{`The CPU brain drafts places the set doesn't show yet, from its tags. Nothing is used until you press Use, and every answer is recorded in the Lab.`}</span>
                </div>
                {suggestError && <p role="alert" className="text-meta text-danger">{suggestError}</p>}
                {suggestions && (
                  <div className="space-y-1 rounded-md border border-accent/30 bg-accent/5 p-2">
                    <p className="text-2xs uppercase tracking-wider text-muted">AI suggestions · press Use, then edit freely</p>
                    {suggestions.scenes.map((scene) => (
                      <div key={scene} className="flex min-w-0 flex-wrap items-start gap-1.5">
                        <span className="min-w-0 flex-[1_1_20rem] text-meta text-fg/90">{scene}</span>
                        {Array.from({ length: TRAINING_PREVIEWED_SCENES }, (_, index) => (
                          <Button key={index} size="xs" variant="ghost" onClick={() => { updateCell(index, { prompt: scene, source: `suggested:${suggestions.textRunId}` }); cursor.current.set(index, scene.length); }}>{`Use in scene ${index + 1}`}</Button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {(draft?.judging ?? []).slice(0, TRAINING_PREVIEWED_SCENES).map((cell, index) => {
                const carries = trigger ? captionCarriesTrigger(cell.prompt, trigger) : false;
                const guidance = trigger ? trainingTestSceneGuidance(cell.prompt, trigger) : { empty: !cell.prompt.trim(), problems: [] as readonly string[] };
                /* Advice beside Start's refusals, never one of them: Start accepts these words as typed. */
                const advice = trainingTestSceneFramingAdvice(cell.prompt, faceless, words);
                const examples = trigger ? trainingTestSceneExamples(trigger, faceless, subject.castForm ? object : null) : [];
                const firstEmpty = (draft?.judging ?? []).slice(0, TRAINING_PREVIEWED_SCENES).findIndex((entry) => !entry.prompt.trim());
                const showExamples = examples.length > 0 && ((guidance.empty && firstEmpty === index) || examplesFor === index);
                return (
                  <div key={index} className="space-y-1.5 rounded-md border border-line bg-bg/40 p-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-meta font-semibold text-fg">{`Scene ${index + 1}`}</span>
                      <div className="w-44 shrink-0">
                      <TextInput aria-label={`Test scene ${index + 1} short name`} value={cell.label} placeholder="short name (optional)" onChange={(event) => updateCell(index, { label: event.target.value })} className="h-7 w-40 py-0.5 text-xs" />
                      </div>
                      <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setPicker({ kind: "words", cell: index })}>Start from a take&apos;s words…</Button>
                      {!guidance.empty && <Button size="xs" variant="ghost" aria-expanded={examplesFor === index} onClick={() => setExamplesFor((open) => (open === index ? null : index))}>Examples…</Button>}
                      {(cell.prompt || cell.label) && <Button size="xs" variant="ghost" onClick={() => updateCell(index, { prompt: "", label: "", source: "typed" })}>Clear</Button>}
                    </div>
                    <Textarea
                      ref={(node) => { boxes.current[index] = node; }}
                      aria-label={`Test scene ${index + 1}`}
                      rows={2}
                      value={cell.prompt}
                      placeholder={trigger ? `${trigger} stands in … (the place, the light, the framing, with ${trigger} in it)` : "your words"}
                      onChange={(event) => { updateCell(index, { prompt: event.target.value, source: sourceAfterEdit(cell, event.target.value) }); cursor.current.set(index, event.target.selectionStart ?? event.target.value.length); }}
                      onSelect={(event) => cursor.current.set(index, event.currentTarget.selectionStart ?? cell.prompt.length)}
                      className="min-h-0 text-xs"
                    />
                    <div role="status" className="flex min-w-0 flex-wrap items-center gap-1.5 text-meta">
                      {guidance.empty ? (
                        <span className="text-muted">{showExamples ? `Empty: choose an example below or type a scene with ${trigger}. A run that draws previews needs words here.` : `Empty: type a scene with ${trigger}, or choose one of the examples above. A run that draws previews needs words here.`}</span>
                      ) : guidance.problems.length === 0 ? (
                        <span className="text-good">{`✓ ready: drawn at both seeds at every save point`}</span>
                      ) : (
                        guidance.problems.map((problem) => <span key={problem} className="text-warm">{`✗ ${problem}`}</span>)
                      )}
                      {trigger && !guidance.empty && !carries && <Button size="xs" variant="subtle" onClick={() => insertTrigger(index)}>{`Insert ${trigger} at cursor`}</Button>}
                    </div>
                    {advice && <p data-train-scene-advice={index} title={`Source: ${advice.source}`} className="text-meta leading-relaxed text-warm">{`⚠ ${advice.words}`}</p>}
                    {showExamples && (
                      <div className="space-y-1">
                        <p className="text-2xs uppercase tracking-wider text-muted">{guidance.empty ? "Examples · press one to use it, then edit it freely" : `Examples · replaces scene ${index + 1}'s words`}</p>
                        <div className="flex min-w-0 flex-wrap gap-1">
                          {examples.map((example) => (
                            <button key={example.label} type="button" title={example.prompt} onClick={() => chooseExample(index, example)} className="focusable max-w-full truncate rounded-md border border-line bg-panel-2/60 px-2 py-0.5 text-left text-meta text-fg/90 hover:border-accent/60 hover:text-accent">{example.prompt}</button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <details className="rounded-md border border-line/70 bg-bg/30">
                <summary className="cursor-pointer px-2 py-1 text-meta text-muted">Advanced · seeds, where each scene came from{(draft?.judging.length ?? 0) > TRAINING_PREVIEWED_SCENES ? " · unused stored scenes" : ""}</summary>
                <div className="space-y-2.5 px-2 pb-2 pt-1 text-meta">
                  <div className="space-y-1">
                    <p className="text-muted">Seeds · each scene is drawn twice, once per seed, so one lucky or unlucky noise pattern doesn&apos;t decide what you see. The same seeds are reused at every checkpoint and in Judge&apos;s takes.</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {[0, 1].map((at) => (
                        <TextInput key={at} aria-label={`Preview seed ${at + 1}`} aria-invalid={seeds[at] === null} inputMode="numeric" value={draft?.seeds[at] ?? ""} onChange={(event) => setDraft((current) => current && ({ ...current, seeds: (at === 0 ? [event.target.value, current.seeds[1]] : [current.seeds[0], event.target.value]) as [string, string] }))} className="h-7 w-28 py-0.5 text-xs tabular-nums" />
                      ))}
                      {!seedsValid && <span role="status" className="text-warm">A seed is a whole number from 0 to 4294967295; an empty box is not a seed.</span>}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <p className="text-muted">Where each scene came from</p>
                    {(draft?.judging ?? []).slice(0, TRAINING_PREVIEWED_SCENES).map((cell, index) => {
                      const fromTake = cell.source.startsWith("from-take:") ? cell.source.slice("from-take:".length) : null;
                      const suggested = cell.source.startsWith("suggested:") ? cell.source.slice("suggested:".length) : null;
                      const descendants = fromTake ? set.items.filter((item) => item.lineage && (item.lineage.rootRunId === fromTake || item.lineage.chain.some((link) => link.runId === fromTake))).length : 0;
                      return (
                        <p key={index} className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-fg">{`Scene ${index + 1}`}</span>
                          {suggested && <Chip tone="accent" title={`chosen from the AI suggestions of Lab Prompt run ${suggested} (recorded in the Lab's text runs)`}>{`AI-suggested ${suggested.slice(0, 8)}`}</Chip>}
                          {!suggested && <Chip tone={fromTake ? "accent" : "muted"} title={fromTake ? `copied from Lab take ${fromTake}` : "typed or chosen here"}>{fromTake ? `from take ${fromTake.slice(0, 8)}` : "typed"}</Chip>}
                          <span className={cn(descendants ? "text-warm" : "text-muted")}>
                            {fromTake ? (descendants ? `⚠ ${descendants} set item${descendants === 1 ? "" : "s"} descend from this world` : "✓ held out: no set item descends from this take") : suggested ? "AI-suggested and chosen by you: no take behind it" : "typed: no take behind it"}
                          </span>
                        </p>
                      );
                    })}
                    <p className="text-muted">The Train sheet can add a &quot;without the word&quot; row and a training-caption row to the previews.</p>
                  </div>
                  {(draft?.judging.length ?? 0) > TRAINING_PREVIEWED_SCENES && (
                    <div className="space-y-1">
                      <p className="text-warm">Unused stored scenes · kept from an earlier Brief exactly as stored. No run draws or judges them; only scenes 1 and 2 are previewed.</p>
                      {(draft?.judging ?? []).slice(TRAINING_PREVIEWED_SCENES).map((cell, offset) => {
                        const index = TRAINING_PREVIEWED_SCENES + offset;
                        return (
                          <div key={index} className="flex min-w-0 items-start gap-2 rounded border border-line/60 bg-bg/40 px-2 py-1">
                            <span className="shrink-0 text-muted">{`Scene ${index + 1}${cell.label ? ` · ${cell.label}` : ""}`}</span>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-fg/80">{cell.prompt || "(no words)"}</span>
                            <Button size="xs" variant="ghost" onClick={() => setDraft((current) => current && ({ ...current, judging: current.judging.filter((_, at) => at !== index) }))}>Remove</Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </details>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" disabled={!dirty || !seedsValid || pending !== null} onClick={() => void save()}>Save the brief</Button>
                <span className="min-w-0 truncate text-meta text-muted">{!seedsValid ? "fix the seeds under Advanced to save" : saved ?? (dirty ? "unsaved changes" : brief ? `stored ${brief.updatedAt.slice(0, 16).replace("T", " ")}` : "not stored yet")}</span>
              </div>
            </div>
          )}
        </TrainCard>

        <TrainCard title="Next" tag="training" tagDetail="the set's and runs' own records">
          <p className="text-meta text-fg">{`Set: ${set ? `${kept} kept` : "none"} · Runs: ${runs.length || "none"}${set?.brief ? "" : " · Brief: not stored"}`}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Button size="xs" variant="subtle" onClick={() => onOpenTool("t2v")}>Grow the set in the Lab →</Button>
            <Button size="xs" variant="subtle" onClick={() => onGo({ stop: "set" })}>Add from takes…</Button>
          </div>
        </TrainCard>
        {/* Optional references, folded: none of them is needed to train, and each says what it is when opened. */}
        <details className="group rounded-lg border border-line bg-panel/40">
          <summary className="cursor-pointer px-3 py-2 text-meta text-muted hover:text-fg">
            <span className="font-semibold text-fg/90">Optional · compare against takes made without the LoRA</span>
            <span className="ml-2">{`the look you're aiming for, a before reel of ${object} today, and the bar the LoRA has to beat`}</span>
          </summary>
          <div className="space-y-3 px-3 pb-3">
            <TrainCard title="The look you're aiming for" tag="run" tagDetail="Lab takes you pinned: a reference only, never an arm, never an input" right={set && <Button size="xs" variant="ghost" onClick={() => setPicker({ kind: "look" })}>Pin takes…</Button>}>
              {draft?.look.length ? (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {draft.look.map((id) => (
                    <div key={id} className="aspect-video min-w-0 overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" title={takes.get(id)?.prompt ?? id}>
                      <LabTakePoster runId={id} mode={takes.get(id)?.mode ?? "t2v"} alt={`look target ${id.slice(0, 8)}`} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-meta text-muted">{set ? `Pin up to 4 takes whose look you want ${object} in (your matrix or rave takes, for example): a reference only, never an arm, never an input.` : "Make the set first: the Brief is stored on it."}</p>
              )}
            </TrainCard>
            <TrainCard title="The before reel" tag="run" tagDetail="the arms are derived by lineage from the Lab's records each time: nothing about them is stored" right={set && <Button size="xs" variant="ghost" onClick={() => setPicker({ kind: "before" })}>Pin takes…</Button>}>
              {!draft?.before.length ? (
                <p className="text-meta text-muted">No before reel pinned yet. Pin the words-only takes (arm A); the edits of their frames (B) and the Image → Video of each edit are found by lineage.</p>
              ) : (
                <div className="space-y-1.5">
                  <div className="grid max-w-xl grid-cols-[repeat(3,minmax(0,1fr))] gap-1.5 text-2xs uppercase tracking-wider text-muted">
                    <span>A · words only</span><span>B · edit</span><span>B · image → video</span>
                  </div>
                  {draft.before.map((id) => {
                    const arms = reels[id];
                    const edit = arms?.edits[0] ?? null;
                    const moving = edit ? arms?.i2v[edit.runId]?.[0] ?? null : null;
                    return (
                      <div key={id} className="grid max-w-xl grid-cols-[repeat(3,minmax(0,1fr))] gap-1.5">
                        {[arms?.a ?? null, edit, moving].map((entry, at) => (
                          <div key={at} className="aspect-video min-w-0 overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" title={entry ? `${entry.runId.slice(0, 8)} · ${entry.packageId} · seed ${entry.seed ?? "?"} (receipt)` : "not made"}>
                            {entry ? <LabTakePoster runId={entry.runId} mode={entry.mode} alt={`${entry.mode} ${entry.runId.slice(0, 8)}`} /> : <span className="flex h-full items-center justify-center text-2xs text-muted">not made</span>}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  {Object.values(reels).some((arms) => arms.edits.length > 1) && <p className="text-meta text-muted">A take with more than one edit shows its first; the later edits (a named-light edit, B′) open in Runs.</p>}
                </div>
              )}
            </TrainCard>
            {/* A measured bar only where one was measured on THIS subject; otherwise no measured tag at all. */}
            <TrainCard title="The bar" data-train-bar={bar.kind} {...(bar.kind === "measured" ? { tag: "measurement" as const, tagDetail: bar.source ?? undefined } : {})}>
              <p className={cn("text-meta leading-relaxed", bar.kind === "measured" ? "text-fg" : "text-muted")}>{bar.bar}</p>
              {bar.why && <p className="mt-1 text-meta leading-relaxed text-muted">{bar.why}</p>}
              {reelOnOtherWords && <p className="mt-1 text-meta text-warm">This reel was made on other words than your test scenes: it shows whether {pronoun} appears, not whether {pronoun} appears in your look.</p>}
            </TrainCard>
          </div>
        </details>
        {(error || setReadError) && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-meta text-danger">{error ?? setReadError}</p>}
      </div>

      {picker && (
        <LabTakePicker
          open
          pickerId={`train-${picker.kind}`}
          title={picker.kind === "look" ? "Pin the look you're aiming for (up to 4)" : picker.kind === "before" ? "Pin the before reel's words-only takes (up to 16)" : "Start from a take's words"}
          lock={picker.kind === "before" ? "is:succeeded mode:t2v" : "is:succeeded"}
          lockLabel={picker.kind === "before" ? "finished Text → Video takes" : "finished takes"}
          max={picker.kind === "look" ? 4 : picker.kind === "before" ? 16 : 1}
          picked={picker.kind === "look" ? draft?.look ?? [] : picker.kind === "before" ? draft?.before ?? [] : []}
          onPick={pick}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
