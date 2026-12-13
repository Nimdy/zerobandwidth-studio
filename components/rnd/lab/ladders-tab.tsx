"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { isLabTerminal, labMediaUrl, labRunPlayableUrl, randomLabSeed } from "@/lib/lab/lab-view";
import {
  LAB_LADDER_DEFAULT_SEEDS_PER_ARM,
  LAB_LADDER_MAX_BASES,
  LAB_LADDER_MAX_SEEDS_PER_ARM,
  LAB_LADDER_PACKAGE_KNOB,
  LAB_LADDER_PROMPT_KNOB,
  LAB_OWNER_QUALITY_LADDER,
  LAB_WORD_TEST_MAX_PHRASES,
  isLabLadderActive,
  isLabLadderResumable,
  isLabWordTest,
  labPrecisionTwin,
  labWordOccurrences,
  type LabLadderSpec,
  type LabLadderTemplate,
} from "@/lib/lab/lab-ladder-plan";
import type { WordRiskReport } from "@/lib/projects/word-risks";
import { LabWordTestResults } from "@/components/rnd/lab/word-test-results";
import {
  LAB_LADDER_STATE_WORDS,
  labLadderArmsFromForm,
  labLadderCheckpointGoal,
  labLadderCompareRuns,
  labLadderDuration,
  labLadderGrid,
  labLadderKnobChoices,
  labLadderRunCount,
  labLadderStrengthSuggestions,
  labOfferedSlotsFor,
  type LabLadderKnobChoice,
} from "@/lib/lab/lab-ladder-form";
import { adapterShaFromLoraName, type AdapterRecord } from "@/lib/adapters/adapter-registry";
import { LAB_ADAPTER_PICKER_URL } from "@/lib/lab/lab-adapter-picker";
import type { LabSlotValue } from "@/lib/lab/lab-modes";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabLadderRow } from "@/lib/lab/lab-ladder-store";
import type { LabLadderView } from "@/lib/lab/lab-ladder-view";
import { SectionLabel, Select, buttonClass } from "@/components/ui/primitives";
import { useRolledSeed } from "@/components/rnd/lab/use-rolled-seed";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakePicker } from "@/components/rnd/lab/take-browser/take-picker";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";

/**
 * LADDERS (lab plan step 7): one setting stepped through values, overnight.
 *
 * Pick one or more finished Runs (one per world), then either a built-in
 * template (the owner's quality ladder) or one knob of that package with the
 * values to try. Preview asks the server to plan it WITHOUT admitting
 * anything: it compiles the control and every arm and refuses any arm whose
 * graph differs in more than its one binding. Start admits one Run at a time
 * through the ordinary worker; the ladder is in the queue drawer (and in
 * /api/queue) until it ends, and it stops by itself, with the reason, on a
 * guardian refusal, a failure or a ComfyUI restart. Stop stops it and the Run
 * on the card; Resume is yours, never the runner's.
 *
 * A ladder's grid is arms x seeds per world, each cell its Run; a row opens
 * in Compare as the control and the arm at each seed.
 *
 * THE BASES ARE CHOSEN FROM EVERY FINISHED TAKE (2026-09-28), not from the
 * newest 120: "Add bases…" opens the take picker locked to finished takes on
 * the ladder's package (the template's, or the first base's), and each ladder
 * row can open its takes in Runs (`ladder:<id>`).
 *
 * IN PLAIN WORDS, AS THREE STEPS (2026-11-15, owner: "a lot of power here and we aren't using it ... it needs to be
 * user friendly for those that do not understand this"). The form reads 1 the take, 2 what you want to find out,
 * 3 how many seeds, and names the cost before anything is admitted. "What you want to find out" is a question per
 * knob the take can move: a training run's other save points (new: the adapter slot, restricted to the base
 * adapter's own training run, so the subject and the trigger stay), the adapter's strength, the quality template,
 * the precision twin, or any other setting. The page says "take", "version" and "the take, unchanged" for base,
 * arm and control; the data and the server keep their names.
 */

type LadderSummary = LabLadderRow & { readonly done: number };

/** What the artist wants to find out: one per kind of change a ladder can make. */
type LadderGoal = "checkpoints" | "strength" | "precision" | "setting" | "words" | `template:${string}`;

/** The phrases typed for a Word test: one per line, trimmed, each once (case aside), in order. */
export function labWordTestPhrases(typed: string): string[] {
  const seen = new Set<string>();
  return typed.split(/\r?\n/).map((line) => line.trim()).filter((line) => {
    const key = line.toLowerCase();
    if (!line || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const CHOOSE_A_TAKE = "Choose a take first.";
const NEEDS_A_CHARACTER = "Needs a take with a trained character in it (Who's in it).";

const STATE_TONE: Record<string, string> = {
  running: "border-accent/50 bg-accent/10 text-accent",
  stopping: "border-warm/50 bg-warm/10 text-warm",
  completed: "border-good/50 bg-good/10 text-good",
  stopped: "border-line text-muted",
  halted: "border-warm/50 bg-warm/10 text-warm",
  failed: "border-danger/50 bg-danger/10 text-danger",
};

const CELL_TONE: Record<string, string> = {
  succeeded: "text-good",
  failed: "text-danger",
  stopped: "text-muted",
  running: "text-accent",
  claimed: "text-accent",
  queued: "text-warm",
  admitting: "text-warm",
};

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

function renderSeconds(row: { readonly startedAt: string | null; readonly finishedAt: string | null } | null | undefined): number | null {
  if (!row?.startedAt || !row.finishedAt) return null;
  const seconds = (Date.parse(row.finishedAt) - Date.parse(row.startedAt)) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** One numbered step of the form. */
function LadderStep({ n, title, hint, children }: { n: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-2 text-meta font-semibold text-fg">
        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/50 text-2xs text-accent">{n}</span>
        {title}
      </p>
      {hint && <p className="pl-7 text-2xs leading-relaxed text-muted">{hint}</p>}
      <div className="min-w-0 space-y-1.5 pl-7">{children}</div>
    </div>
  );
}

export function LabLaddersTab({
  offers,
  baseRunIds = [],
  onBaseConsumed,
  onOpenRun,
  onCompare,
  onBrowse,
  sparkGuardian = false,
}: {
  offers: readonly LabModeOffer[];
  /** The DGX Spark, where the guardian switches ComfyUI's memory mode itself and no hint asks for a hand restart (2026-11-23). */
  sparkGuardian?: boolean;
  /** Runs handed over ("Ladder from this Run", or up to four selected in Runs), chosen as the bases. */
  baseRunIds?: readonly string[];
  onBaseConsumed?: () => void;
  onOpenRun: (runId: string) => void;
  onCompare: (runIds: readonly string[]) => void;
  /** Opens Runs searching for this (a ladder's takes). */
  onBrowse?: (q: string) => void;
}) {
  const [ladders, setLadders] = useState<LadderSummary[]>([]);
  const [templates, setTemplates] = useState<LabLadderTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<LabLadderView | null>(null);
  const [bases, setBases] = useState<string[]>([]);
  /* Each base as the picker or a read of it gave it: its poster, package, seed and words. */
  const [baseRows, setBaseRows] = useState<Record<string, LabTakeRow>>({});
  const [picking, setPicking] = useState(false);
  const [baseValues, setBaseValues] = useState<Readonly<Record<string, LabSlotValue>>>({});
  /* The first base read on its own, so a take older than the candidate list (or handed over from a result) still steers the knobs. */
  const [baseRun, setBaseRun] = useState<LabRunListing | null>(null);
  /* The first base's own words and mode, for a Word test: its arms are those words with one phrase taken out. */
  const [baseWords, setBaseWords] = useState<{ readonly prompt: string; readonly mode: string } | null>(null);
  /* The registered adapters, read only once a base names one (for its training run's other save points). */
  const [adapters, setAdapters] = useState<AdapterRecord[] | null>(null);
  const [goal, setGoal] = useState<LadderGoal | null>(null);
  const [knob, setKnob] = useState("");
  const [picked, setPicked] = useState<LabSlotValue[]>([]);
  const [typed, setTyped] = useState("");
  const [seedsPerArm, setSeedsPerArm] = useState(LAB_LADDER_DEFAULT_SEEDS_PER_ARM);
  /* One per seed past the world's own, rolled per mount and null until hydrated (use-rolled-seed.ts). */
  const [extraSeeds, setExtraSeeds] = useRolledSeed<number[]>(() => [randomLabSeed()]);
  const extraSeedCount = extraSeeds?.length ?? seedsPerArm - 1;
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<{ spec: LabLadderSpec; name: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadLadders = async () => {
    try {
      const response = await fetch("/api/lab/ladders?limit=50", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { ladders: LadderSummary[]; templates: LabLadderTemplate[] };
      setLadders(body.ladders);
      setTemplates(body.templates);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const loadView = async (ladderId: string) => {
    const response = await fetch(`/api/lab/ladders/${ladderId}`, { cache: "no-store" });
    if (response.ok) setView((await response.json()) as LabLadderView);
  };

  useEffect(() => {
    void loadLadders();
  }, []);

  const anyActive = ladders.some((ladder) => isLabLadderActive(ladder.state));
  useEffect(() => {
    if (!anyActive) return;
    const timer = setInterval(() => void loadLadders(), 5_000);
    return () => clearInterval(timer);
  }, [anyActive]);

  useEffect(() => {
    if (!baseRunIds.length) return;
    setBases(baseRunIds.slice(0, LAB_LADDER_MAX_BASES));
    setPlan(null);
    onBaseConsumed?.();
  }, [baseRunIds.join(",")]);

  /* A base handed over has no row yet: read them in one request (ids ignores every filter). */
  const missing = bases.filter((id) => !baseRows[id]);
  useEffect(() => {
    if (!missing.length) return;
    const controller = new AbortController();
    fetch(`/api/lab/runs?ids=${missing.join(",")}&fields=tile`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const { runs } = (await response.json()) as { runs: LabTakeRow[] };
        setBaseRows((current) => ({ ...current, ...Object.fromEntries(runs.map((row) => [row.runId, row])) }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [missing.join(",")]);

  const firstBase = bases[0] ?? null;
  useEffect(() => {
    setBaseValues({});
    setBaseRun(null);
    setBaseWords(null);
    /* What to find out depends on the take: a template stays (it chose the take), anything else is asked again. */
    setGoal((current) => (current?.startsWith("template:") ? current : null));
    setKnob("");
    setPicked([]);
    setTyped("");
    if (!firstBase) return;
    fetch(`/api/lab/runs/${firstBase}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { run?: LabRunListing; intent?: { slotValues?: Record<string, LabSlotValue>; prompt?: unknown; mode?: unknown } | null };
        setBaseValues(body.intent?.slotValues ?? {});
        setBaseRun(body.run ?? null);
        if (typeof body.intent?.prompt === "string") setBaseWords({ prompt: body.intent.prompt, mode: typeof body.intent.mode === "string" ? body.intent.mode : body.run?.mode ?? "" });
      })
      .catch(() => undefined);
  }, [firstBase]);

  const baseAdapterSha = adapterShaFromLoraName(baseValues.adapter);
  useEffect(() => {
    if (!baseAdapterSha || adapters !== null) return;
    let cancelled = false;
    fetch(LAB_ADAPTER_PICKER_URL, { cache: "no-store" })
      .then(async (response) => {
        const body = response.ok ? (await response.json()) as { adapters?: AdapterRecord[] } : null;
        if (!cancelled) setAdapters(Array.isArray(body?.adapters) ? body.adapters : []);
      })
      .catch(() => { if (!cancelled) setAdapters([]); });
    return () => { cancelled = true; };
  }, [baseAdapterSha, adapters === null]);

  const viewActive = view ? isLabLadderActive(view.ladder.state) : false;
  useEffect(() => {
    setView(null);
    if (selected) void loadView(selected);
  }, [selected]);
  useEffect(() => {
    if (!selected || !viewActive) return;
    const timer = setInterval(() => void loadView(selected), 5_000);
    return () => clearInterval(timer);
  }, [selected, viewActive]);

  const basePackage = (firstBase ? baseRows[firstBase]?.packageId : null) ?? (baseRun?.runId === firstBase ? baseRun.packageId : null);
  const offered = basePackage ? labOfferedSlotsFor(offers, basePackage) : [];
  const choices = basePackage ? labLadderKnobChoices(basePackage, offered) : [];
  const twin = basePackage ? labPrecisionTwin(basePackage) : null;
  const template = goal?.startsWith("template:") ? templates.find((entry) => `template:${entry.id}` === goal) ?? null : null;
  /* A template steps one package's levers: only takes on that package can be its bases, and the page says which. */
  const templateMismatch = template && basePackage && basePackage !== template.basePackageId ? template : null;

  /* "Which save point looks best?": the base adapter's own training run, its other registered checkpoints. */
  const baseAdapter = baseAdapterSha ? adapters?.find((adapter) => adapter.sha256 === baseAdapterSha) ?? null : null;
  const checkpointGoal = baseAdapterSha && adapters ? labLadderCheckpointGoal(baseValues.adapter, adapters) : null;
  const adapterRule = offered.find((slot) => slot.rule.valueKind === "adapter")?.rule ?? null;
  const checkpointChoice: LabLadderKnobChoice | null = checkpointGoal && adapterRule ? { knob: `slot:${offered.find((slot) => slot.rule.valueKind === "adapter")!.id}`, label: "Save point", rule: adapterRule } : null;
  const strengthChoice = baseAdapterSha ? choices.find((entry) => entry.knob === "slot:adapterStrength") ?? null : null;
  const choice = goal === "checkpoints" ? checkpointChoice : choices.find((entry) => entry.knob === knob) ?? null;
  const subjectName = baseAdapter?.subject ?? null;

  const goals: readonly { id: LadderGoal; title: string; detail: string; unavailable: string | null }[] = [
    {
      id: "checkpoints",
      title: subjectName ? `Which save point of ${subjectName}'s training looks best?` : "Which save point of a character's training looks best?",
      detail: checkpointGoal ? `${checkpointGoal.others.length + 1} save points in ${checkpointGoal.runLabel}; this take uses ${checkpointGoal.baseLabel}.` : "The same take with the character's earlier or later save points.",
      unavailable: !firstBase ? CHOOSE_A_TAKE : !baseAdapterSha ? NEEDS_A_CHARACTER : adapters === null ? "Reading the character's training…" : !checkpointGoal || !checkpointChoice ? "Its training run has no other save point to compare." : null,
    },
    {
      id: "strength",
      title: subjectName ? `How strongly should ${subjectName}'s adapter apply?` : "How strongly should a character's adapter apply?",
      detail: "The same take with the adapter a little weaker and stronger.",
      unavailable: !firstBase ? CHOOSE_A_TAKE : !baseAdapterSha ? NEEDS_A_CHARACTER : !strengthChoice ? "This take's engine has no strength setting." : null,
    },
    ...templates.map((entry) => ({
      id: `template:${entry.id}` as LadderGoal,
      title: entry.id === LAB_OWNER_QUALITY_LADDER.id ? "Which quality settings look better?" : entry.label,
      detail: `${entry.arms.length} settings, one at a time: ${entry.label}.`,
      unavailable: basePackage && basePackage !== entry.basePackageId ? `Needs a take made in Image → Video with the Custom preset left unchanged; this one ran ${basePackage}.` : null,
    })),
    {
      id: "precision",
      title: "Does the bigger BF16 model look better?",
      detail: "The same take on the BF16 model. Much slower.",
      unavailable: !firstBase ? CHOOSE_A_TAKE : !basePackage ? "Reading the take…" : !twin ? "This take's engine has no BF16 version." : null,
    },
    {
      id: "words",
      title: "Which of its words get drawn?",
      detail: "The take again without one word or phrase at a time, at two seeds; then the picture reader lists what each one put in the picture.",
      unavailable: !firstBase ? CHOOSE_A_TAKE : bases.length > 1 ? "Runs on one take: take the others off first." : !baseWords ? "Reading the take's words…" : null,
    },
    {
      id: "setting",
      title: "Another setting",
      detail: "Any one of the engine's settings, at the values you choose.",
      unavailable: !firstBase ? CHOOSE_A_TAKE : choices.length === 0 ? "Reading the take's settings…" : null,
    },
  ];

  const chooseGoal = (next: LadderGoal) => {
    setGoal(next);
    setPlan(null);
    setMessage(null);
    setPicked([]);
    setTyped("");
    if (next === "checkpoints") {
      setKnob(checkpointChoice?.knob ?? "");
      setPicked(checkpointGoal ? [...checkpointGoal.suggested] : []);
    } else if (next === "strength") {
      setKnob("slot:adapterStrength");
      setTyped(labLadderStrengthSuggestions(baseValues.adapterStrength).join(", "));
    } else if (next === "precision") {
      setKnob(LAB_LADDER_PACKAGE_KNOB);
    } else if (next === "words") {
      setKnob(LAB_LADDER_PROMPT_KNOB);
    } else {
      setKnob("");
    }
  };

  const removeBase = (runId: string) => {
    setPlan(null);
    setBases((current) => current.filter((id) => id !== runId));
  };
  const addBases = (rows: readonly LabTakeRow[]) => {
    setPlan(null);
    setBaseRows((current) => ({ ...current, ...Object.fromEntries(rows.map((row) => [row.runId, row])) }));
    setBases((current) => [...current, ...rows.map((row) => row.runId).filter((id) => !current.includes(id))].slice(0, LAB_LADDER_MAX_BASES));
  };
  /* The picker offers only what can be a base: a finished take, on the template's package or the first base's. */
  const lockPackage = template?.basePackageId ?? basePackage;
  const pickerLock = `is:succeeded is:take${lockPackage ? ` pkg:=${lockPackage}` : ""}`;
  const chooseSeeds = (count: number) => {
    setSeedsPerArm(count);
    setPlan(null);
    setExtraSeeds((current) => Array.from({ length: count - 1 }, (_, index) => current[index] ?? randomLabSeed()));
  };

  const request = (dryRun: boolean): Record<string, unknown> | string => {
    if (bases.length === 0) return "Choose a take to start from.";
    if (extraSeeds === null) return "The extra seeds are rolled once the page has loaded.";
    const common = { baseRunIds: bases, extraSeeds, ...(name.trim() ? { name: name.trim() } : {}), dryRun };
    if (template) return { ...common, templateId: template.id };
    if (goal === null) return "Choose what you want to find out.";
    if (goal === "words") {
      if (bases.length !== 1) return "A Word test runs on one take.";
      if (!baseWords) return "Reading the take's words…";
      const phrases = labWordTestPhrases(typed);
      if (!phrases.length) return "Type the words or phrases to take out, one per line.";
      if (phrases.length > LAB_WORD_TEST_MAX_PHRASES) return `A Word test takes out up to ${LAB_WORD_TEST_MAX_PHRASES} phrases; this has ${phrases.length}.`;
      const absent = phrases.filter((phrase) => labWordOccurrences(baseWords.prompt, phrase).length === 0);
      if (absent.length) return `Not in the take's words as whole words: ${absent.map((phrase) => `"${phrase}"`).join(", ")}.`;
      return { ...common, arms: phrases.map((value) => ({ knob: LAB_LADDER_PROMPT_KNOB, value })) };
    }
    if (!choice || !basePackage) return goal === "setting" ? "Choose the setting to try." : "This take cannot answer that question.";
    const built = labLadderArmsFromForm({ choice, packageId: basePackage, picked, typed, baseValue: choice.knob.startsWith("slot:") ? baseValues[choice.knob.slice(5)] : undefined });
    if ("refusal" in built) return built.refusal;
    return { ...common, arms: built.arms };
  };

  const submit = async (dryRun: boolean) => {
    const body = request(dryRun);
    if (typeof body === "string") { setMessage(body); return; }
    setBusy(dryRun ? "preview" : "start");
    setMessage(null);
    try {
      const response = await fetch("/api/lab/ladders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await readError(response));
      const created = (await response.json()) as { ladder: LabLadderRow | null; spec: LabLadderSpec; name: string };
      if (dryRun) {
        setPlan({ spec: created.spec, name: created.name });
      } else {
        setPlan(null);
        if (created.ladder) setSelected(created.ladder.ladderId);
        await loadLadders();
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const control = async (action: "stop" | "resume") => {
    if (!selected) return;
    setBusy(action);
    setMessage(null);
    try {
      const response = await fetch(`/api/lab/ladders/${selected}/${action}`, { method: "POST" });
      if (!response.ok) throw new Error(await readError(response));
      await Promise.all([loadLadders(), loadView(selected)]);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  /*
   * THE WORD CHECK'S WORDS AS A STARTING LIST (Tier 1, POST /api/word-check, a read): every place the measured checks
   * flag in the take's words, longest first where two overlap, up to ten. The artist edits the list; nothing is sent
   * to a render from here.
   */
  const suggestWords = async () => {
    if (!baseWords) return;
    setBusy("suggest");
    setMessage(null);
    try {
      const response = await fetch("/api/word-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: baseWords.prompt, kind: baseWords.mode === "image" ? "still" : "motion" }) });
      if (!response.ok) throw new Error(await readError(response));
      const report = (await response.json()) as WordRiskReport;
      const chosen: { start: number; end: number; text: string }[] = [];
      for (const span of [...report.spans].sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)) {
        if (chosen.some((other) => span.start < other.end && other.start < span.end)) continue;
        chosen.push({ start: span.start, end: span.end, text: span.text });
      }
      const phrases = labWordTestPhrases(chosen.sort((a, b) => a.start - b.start).map((entry) => entry.text).join("\n")).slice(0, LAB_WORD_TEST_MAX_PHRASES);
      setPlan(null);
      if (phrases.length) setTyped(phrases.join("\n"));
      else setMessage("The Word check flags none of the take's words; type the ones to test.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  /* What the form would send now, so the page can say what it will cost before anything is planned. */
  const draft = request(true);
  const changes = typeof draft === "string" ? null : Array.isArray(draft.arms) ? draft.arms.length : template ? template.arms.length : null;
  const runCount = changes === null ? null : labLadderRunCount(bases.length, changes, extraSeedCount + 1);
  const duration = runCount === null ? null : labLadderDuration(runCount, renderSeconds(firstBase ? baseRows[firstBase] : null) ?? renderSeconds(baseRun?.runId === firstBase ? baseRun : null));
  const planRuns = plan?.spec.cells.length ?? 0;
  const ownSeedWords = bases.length > 1 ? "each take's own seed" : "the take's own seed";

  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-lg border border-line bg-panel/60 p-3">
        <div className="space-y-0.5">
          <SectionLabel as="h2">New ladder</SectionLabel>
          <p className="max-w-3xl text-meta leading-relaxed text-fg/90">Make one of your takes again with one thing changed a few different ways, and see them side by side. Its words, picture and seeds stay the same in every version, so whatever differs between them, that one change did it.</p>
        </div>

        <LadderStep n={1} title="The take to start from" hint={bases.length === 0 ? (template ? `A finished take on ${template.basePackageId}: in Image → Video, render with the Custom preset left unchanged.` : "Any finished take. Add up to three more made the same way to see whether a result holds in other places too.") : undefined}>
          {bases.length > 0 && (
            <ul className="space-y-1">
              {bases.map((runId) => {
                const row = baseRows[runId] ?? null;
                const mismatch = template && row && row.packageId !== template.basePackageId;
                return (
                  <li key={runId} className="flex min-w-0 items-center gap-2 rounded border border-line/60 bg-bg/40 p-1.5 text-meta text-fg/90">
                    <span className="flex aspect-video w-20 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-bg ring-1 ring-inset ring-line">
                      {row && row.status === "succeeded" && row.output ? <LabTakePoster runId={runId} mode={row.mode} alt="" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-meta text-fg">{row ? row.promptPreview.trim() || "(no words)" : "Reading the take…"}</span>
                      <span className="block truncate font-mono text-2xs text-muted">{runId.slice(0, 8)}{row ? ` · ${row.packageId} · seed ${row.seed}` : ""}</span>
                    </span>
                    {mismatch && <span className="shrink-0 text-2xs text-warm">not on {template.basePackageId}</span>}
                    <button type="button" aria-label={`Remove base ${runId.slice(0, 8)}`} onClick={() => removeBase(runId)} className="focusable shrink-0 rounded px-1 text-muted hover:text-fg">✕</button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setPicking(true)} disabled={bases.length >= LAB_LADDER_MAX_BASES} className={buttonClass(bases.length === 0 ? "primary" : "subtle", "xs")}>{bases.length === 0 ? "Choose a take…" : "Add another take…"}</button>
            {bases.length > 0 && <span className="text-2xs text-muted">{bases.length} of {LAB_LADDER_MAX_BASES}{bases.length < LAB_LADDER_MAX_BASES ? " · optional: more takes made the same way" : ""}</span>}
          </div>
          <LabTakePicker
            open={picking}
            pickerId="ladder-bases"
            title="Choose the take to start from"
            lock={pickerLock}
            lockLabel={lockPackage ? `finished takes on ${lockPackage}` : "finished takes"}
            max={Math.max(1, Math.min(4, LAB_LADDER_MAX_BASES - bases.length)) as 1 | 2 | 3 | 4}
            picked={bases}
            onPick={addBases}
            onClose={() => setPicking(false)}
          />
        </LadderStep>

        <LadderStep n={2} title="What do you want to find out?">
          <div role="radiogroup" aria-label="What to find out" className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {goals.map((entry) => (
              <button key={entry.id} type="button" role="radio" aria-checked={goal === entry.id} disabled={entry.unavailable !== null && goal !== entry.id} onClick={() => chooseGoal(entry.id)} className={cn("focusable rounded-md border px-2.5 py-2 text-left disabled:cursor-not-allowed disabled:opacity-55", goal === entry.id ? "border-accent/60 bg-accent/10" : "border-line hover:bg-panel-2/40")}>
                <span className="block text-meta font-semibold text-fg">{entry.title}</span>
                <span className={cn("block text-2xs leading-snug", goal === entry.id && entry.unavailable ? "text-warm" : "text-muted")}>{entry.unavailable ?? entry.detail}</span>
              </button>
            ))}
          </div>

          {goal === "checkpoints" && checkpointGoal ? (
            <div className="space-y-1 rounded border border-line/60 bg-bg/40 px-2.5 py-2">
              <p className="text-meta text-fg/90">{`${checkpointGoal.subject}'s training, ${checkpointGoal.runLabel}: this take uses ${checkpointGoal.baseLabel}. Tick the save points to set beside it.`}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {checkpointGoal.others.map((option) => (
                  <label key={option.value} className="flex items-center gap-1.5 text-meta text-fg/90">
                    <input type="checkbox" checked={picked.includes(option.value)} onChange={() => { setPlan(null); setPicked((current) => current.includes(option.value) ? current.filter((value) => value !== option.value) : [...current, option.value]); }} className="accent-[var(--color-accent)]" />
                    {option.label}
                  </label>
                ))}
              </div>
              <p className="text-2xs text-muted">The same character and trigger in every version: only how far the training had gone changes. A save point you like can be finalized in Train → Use.</p>
            </div>
          ) : goal === "strength" && choice?.rule && choice.rule.valueKind === "number" ? (
            <label className="block space-y-0.5 rounded border border-line/60 bg-bg/40 px-2.5 py-2">
              <span className="text-meta text-fg/90">{`Strengths to try, separated by commas (${choice.rule.min} to ${choice.rule.max}). This take uses ${String(baseValues.adapterStrength ?? 1)}.`}</span>
              <input aria-label="Values to try" value={typed} onChange={(event) => { setTyped(event.target.value); setPlan(null); }} placeholder="e.g. 0.75, 1.25" className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg placeholder:text-muted" />
              <span className="block text-2xs text-muted">Lower lets the words and the scene lead; higher pushes the character's look harder, and too high can stiffen or distort it.</span>
            </label>
          ) : template ? (
            <div className="space-y-1 rounded border border-line/60 bg-bg/40 px-2.5 py-2 text-meta leading-relaxed text-fg/90">
              <p>{template.blurb}</p>
              <p className={cn("text-2xs", templateMismatch ? "text-warm" : "text-muted")}>
                It changes the settings of {template.basePackageId}, so the take must be made on that engine: in Image → Video, render with the Custom preset left unchanged (that is the Lab fork at House values). {templateMismatch ? `The chosen take ran ${basePackage}, which has none of these settings.` : ""}
              </p>
              <details className="text-2xs text-muted">
                <summary className="cursor-pointer">What it leaves out</summary>
                <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                  {template.notExpressed.map((line) => <li key={line}>{line}</li>)}
                </ul>
              </details>
            </div>
          ) : goal === "precision" && twin ? (
            <p className="rounded border border-line/60 bg-bg/40 px-2.5 py-2 text-meta leading-relaxed text-fg/90">The same take on {twin}: the larger BF16 model, much slower than INT8. If the machine cannot load it as it is set up right now, the ladder pauses there and says why.</p>
          ) : goal === "words" && baseWords ? (
            <div data-word-test-form="" className="space-y-1.5 rounded border border-line/60 bg-bg/40 px-2.5 py-2">
              <p className="text-meta text-fg/90">The take&apos;s words, exactly as they rendered:</p>
              <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded bg-bg/60 px-2 py-1 font-mono text-2xs leading-relaxed text-fg/90">{baseWords.prompt}</p>
              <label className="block space-y-0.5">
                <span className="text-meta text-fg/90">{`Words or phrases to take out, one per line (1 to ${LAB_WORD_TEST_MAX_PHRASES}). Each version leaves out one of them and changes nothing else.`}</span>
                <textarea aria-label="Words to test" value={typed} rows={5} onChange={(event) => { setTyped(event.target.value); setPlan(null); }} spellCheck={false} className="focusable w-full min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg" />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void suggestWords()} disabled={busy !== null} className={buttonClass("subtle", "xs")}>{busy === "suggest" ? "Checking the words…" : "Suggest the words the Word check flags"}</button>
                {labWordTestPhrases(typed).filter((phrase) => labWordOccurrences(baseWords.prompt, phrase).length === 0).map((phrase) => <span key={phrase} className="text-2xs text-warm">{`"${phrase}" is not in the take's words`}</span>)}
              </div>
              <p className="text-2xs leading-relaxed text-muted">The take made again unchanged is the control, at the same seeds. When the versions have rendered, Read the pictures (below the grid) asks the picture reader what each one shows and counts the faces, and lists, for each phrase, what appears only when it is there. The lists point; your eyes on the pictures decide.</p>
            </div>
          ) : goal === "setting" ? (
            <div className="space-y-1.5 rounded border border-line/60 bg-bg/40 px-2.5 py-2">
              <label className="block min-w-0 max-w-md space-y-0.5">
                <span className="text-2xs text-muted">Setting to try</span>
                <Select aria-label="Knob to step" value={knob} onChange={(event) => { setKnob(event.target.value); setPicked([]); setTyped(""); setPlan(null); }} disabled={choices.length === 0} size="sm">
                  <option value="">{basePackage ? "choose a setting…" : "choose a take first"}</option>
                  {choices.map((entry) => <option key={entry.knob} value={entry.knob}>{entry.label}{entry.knob.startsWith("slot:") && baseValues[entry.knob.slice(5)] !== undefined ? ` (now ${String(baseValues[entry.knob.slice(5)])})` : ""}</option>)}
                </Select>
              </label>
              {choice?.rule?.valueKind === "enum" ? (
                <div className="flex flex-wrap gap-2">
                  {choice.rule.options.filter((option) => option.value !== baseValues[choice.knob.slice(5)]).map((option) => (
                    <label key={option.id} className="flex items-center gap-1.5 text-meta text-fg/90">
                      <input type="checkbox" checked={picked.includes(option.value)} onChange={() => { setPlan(null); setPicked((current) => current.includes(option.value) ? current.filter((value) => value !== option.value) : [...current, option.value]); }} className="accent-[var(--color-accent)]" />
                      {option.label}
                    </label>
                  ))}
                </div>
              ) : choice?.rule?.valueKind === "attention-spans" || choice?.rule?.valueKind === "attention-rows" ? (
                <label className="block min-w-0 space-y-0.5">
                  <span className="text-meta text-fg/90">Values for {choice.rule.label}: one complete JSON array per line</span>
                  <textarea aria-label="JSON values to try" value={typed} rows={4} onChange={(event) => { setTyped(event.target.value); setPlan(null); }} spellCheck={false} className="focusable w-full min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg" />
                  <span className="block text-2xs text-muted">Each line is bound exactly as typed. The server checks every value against the base take’s exact prompt and selected ladder before admission.</span>
                </label>
              ) : choice?.rule && (choice.rule.valueKind === "integer" || choice.rule.valueKind === "number") ? (
                <label className="block space-y-0.5">
                  <span className="text-meta text-fg/90">Values for {choice.rule.label}, separated by commas ({choice.rule.min} to {choice.rule.max}{choice.rule.valueKind === "integer" && choice.rule.multipleOf ? `, multiples of ${choice.rule.multipleOf}` : ""})</span>
                  <input aria-label="Values to try" value={typed} onChange={(event) => { setTyped(event.target.value); setPlan(null); }} placeholder="e.g. 12, 16" className="focusable w-full rounded-md border border-line bg-panel-2 px-2 py-1 font-mono text-xs text-fg placeholder:text-muted" />
                  {choice.rule.note && <span className="block text-2xs text-muted">{choice.rule.note}</span>}
                </label>
              ) : choice ? (
                <p className="text-meta text-fg/90">{choice.label}. Under --gpu-only the guardian refuses BF16 by name, and the ladder halts there.</p>
              ) : null}
            </div>
          ) : null}
        </LadderStep>

        <LadderStep n={3} title="How many seeds">
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Seeds per arm" value={String(seedsPerArm)} onChange={(event) => chooseSeeds(Number(event.target.value))} size="sm" inline>
              {Array.from({ length: LAB_LADDER_MAX_SEEDS_PER_ARM }, (_, index) => index + 1).map((count) => <option key={count} value={String(count)}>{count === 1 ? "1 seed: a quick look" : count === LAB_LADDER_DEFAULT_SEEDS_PER_ARM ? `${count} seeds (recommended: one seed can be luck)` : `${count} seeds`}</option>)}
            </Select>
            <span className="text-meta text-muted">
              {`Seeds: ${ownSeedWords}${extraSeedCount === 0 ? " only" : extraSeeds ? `, then ${extraSeeds.join(", ")}` : `, then ${extraSeedCount} more, rolled when the page loads`}`}
            </span>
            {extraSeedCount > 0 && (
              <button type="button" onClick={() => { setPlan(null); setExtraSeeds((current) => current.map(() => randomLabSeed())); }} className="focusable rounded border border-line px-2 py-0.5 text-meta text-muted hover:text-fg">Roll the extra seeds</button>
            )}
          </div>
        </LadderStep>

        <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-2.5">
          <span data-ladder-cost="" className="min-w-0 flex-1 text-meta text-fg/90">
            {runCount === null
              ? <span className="text-muted">{typeof draft === "string" ? draft : ""}</span>
              : <>{`${runCount} renders`}<span className="text-muted">{` (${bases.length === 1 ? "the take" : `${bases.length} takes`} × ${changes! + 1} versions × ${extraSeedCount + 1} seed${extraSeedCount === 0 ? "" : "s"}), one at a time${duration ? `, ${duration} judging by the take you started from` : ""}. Your other renders wait behind it.`}</span></>}
          </span>
          <input aria-label="Ladder name" value={name} onChange={(event) => setName(event.target.value)} placeholder={template?.label ?? "Name (optional)"} className="focusable h-8 w-52 rounded-md border border-line bg-panel-2 px-2.5 text-xs text-fg placeholder:text-muted" />
          <button type="button" onClick={() => void submit(true)} disabled={busy !== null} className={buttonClass(plan ? "subtle" : "primary", "sm")}>{busy === "preview" ? "Checking…" : "Check the plan"}</button>
        </div>
        {message && <p className="text-meta leading-relaxed text-danger">{message}</p>}

        {plan && (
          <div data-ladder-plan="" className="space-y-1.5 rounded border border-accent/40 bg-accent/5 px-2.5 py-2">
            <p className="text-meta font-semibold text-fg">{plan.name}: {planRuns} renders, one at a time, {plan.spec.bases.length === 1 ? "1 take" : `${plan.spec.bases.length} takes`}</p>
            <ul className="space-y-0.5 text-meta text-fg/90">
              {plan.spec.arms.map((arm) => {
                const verified = plan.spec.verification.find((entry) => entry.base === 0 && entry.arm === arm.index);
                return (
                  <li key={arm.index} className="break-words">
                    {arm.rung && <span className="mr-1 font-mono text-2xs text-muted">{arm.rung}</span>}
                    {arm.index === 0 ? "The take, unchanged" : arm.label}
                    <span className="text-2xs text-muted"> · {arm.index === 0 ? "at its own seed this makes the take again exactly, which also checks that nothing else moved" : verified && verified.differences.length === 1 && verified.derived.length === 0 ? `✓ checked: only ${arm.knob === LAB_LADDER_PROMPT_KNOB ? "these words change" : "this setting changes"} (${verified.differences[0]})` : `checked: differs in ${verified?.differences.join(", ") ?? "?"}${verified?.derived.length ? ` (and ${verified.derived.join(", ")}, which follows it)` : ""}`}</span>
                    {arm.knob === LAB_LADDER_PROMPT_KNOB && arm.prompt !== undefined && (
                      <span data-word-arm-words="" className="mt-0.5 block whitespace-pre-wrap break-words rounded bg-bg/60 px-2 py-1 font-mono text-2xs leading-relaxed text-fg/80">{arm.prompt}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button type="button" onClick={() => void submit(false)} disabled={busy !== null} className={buttonClass("primary", "sm")}>{busy === "start" ? "Starting…" : `Start ${planRuns} renders`}</button>
              <span className="text-2xs text-muted">Nothing renders until you press Start. It pauses by itself and says why if a safety check refuses a render, a render fails, or ComfyUI restarts.</span>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
        <SectionLabel as="h2">Your ladders</SectionLabel>
        {ladders.length === 0 ? (
          <p className="text-meta text-muted">No ladder yet. The first one you start appears here, and its versions fill in side by side as they render.</p>
        ) : (
          <ul className="space-y-1">
            {ladders.map((ladder) => (
              <li key={ladder.ladderId}>
                <div className="flex min-w-0 items-start gap-1">
                  <button type="button" aria-pressed={selected === ladder.ladderId} onClick={() => setSelected((current) => current === ladder.ladderId ? null : ladder.ladderId)} className={cn("focusable flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 rounded-md border px-2.5 py-1.5 text-left text-meta", selected === ladder.ladderId ? "border-accent/60 bg-accent/5" : "border-line hover:bg-panel-2/40")}>
                    <span className={cn("rounded border px-1.5 text-2xs font-semibold uppercase tracking-wider", STATE_TONE[ladder.state])}>{LAB_LADDER_STATE_WORDS[ladder.state] ?? ladder.state}</span>
                    <span className="font-semibold text-fg">{ladder.name}</span>
                    <span className="text-muted">{ladder.done} of {ladder.cellCount} rendered</span>
                    {ladder.terminalReason && <span className="w-full truncate text-2xs text-muted">{ladder.terminalReason}</span>}
                  </button>
                  {onBrowse && <button type="button" onClick={() => onBrowse(`ladder:${ladder.ladderId.slice(0, 8)}`)} className="focusable shrink-0 rounded-md border border-line px-2 py-1.5 text-2xs text-muted hover:text-fg">Its takes in Runs →</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {view && (
        <section className="space-y-2 rounded-lg border border-accent/40 bg-panel/70 p-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className={cn("rounded border px-1.5 text-2xs font-semibold uppercase tracking-wider", STATE_TONE[view.ladder.state])}>{LAB_LADDER_STATE_WORDS[view.ladder.state] ?? view.ladder.state}</span>
            <span className="text-sm font-semibold text-fg">{view.ladder.name}</span>
            <span className="text-meta text-muted">{view.done} of {view.ladder.cellCount} rendered</span>
            {isLabLadderActive(view.ladder.state) && (
              <button type="button" onClick={() => void control("stop")} disabled={busy !== null || view.ladder.state === "stopping"} className="focusable ml-auto rounded-md border border-danger/50 px-2.5 py-1 text-meta font-semibold text-danger hover:bg-danger/10 disabled:opacity-50">{view.ladder.state === "stopping" ? "Stopping…" : "Stop the ladder"}</button>
            )}
            {isLabLadderResumable(view.ladder.state) && (
              <button type="button" onClick={() => void control("resume")} disabled={busy !== null} className="focusable ml-auto rounded-md border border-line bg-panel-2 px-2.5 py-1 text-meta font-semibold text-fg hover:border-line-strong disabled:opacity-50">Resume from render {view.ladder.cursor + 1}</button>
            )}
          </div>
          {view.ladder.terminalReason && <p className="whitespace-pre-wrap break-words text-meta leading-relaxed text-fg/90">{view.ladder.terminalReason}</p>}
          {view.ladder.waiting && <p className="text-meta text-warm">{view.ladder.waiting}</p>}
          {isLabLadderResumable(view.ladder.state) && view.ladder.state === "halted" && (
            <p className="text-2xs text-muted">{sparkGuardian
              ? "Resume tries the refused render again as a new take. Change what the refusal names first; for BF16 the guardian switches ComfyUI to d0 by itself, and refuses only while a failed switch holds (15 minutes) or its unit cannot be read. The ladder never does that by itself."
              : "Resume tries the refused render again as a new take. Change what the refusal names first (for BF16, restart ComfyUI under d0 or d1); the ladder never does that by itself."}</p>
          )}

          {labLadderGrid(view.ladder.spec).map((world) => {
            const base = view.ladder.spec.bases[world.base];
            /* A cell whose take was deleted permanently has nothing left to compare. */
            const runOf = (ordinal: number) => {
              const run = view.cells[ordinal]?.run;
              return run && run.status === "succeeded" && !run.purgedAt ? run.runId : null;
            };
            return (
              <div key={world.base} className="space-y-1 overflow-x-auto">
                {view.ladder.spec.bases.length > 1 && <p className="text-meta font-semibold text-fg">Take {world.base + 1} · {base.label}</p>}
                <table className="w-full min-w-[32rem] border-separate border-spacing-1 text-left text-2xs">
                  <thead className="text-muted">
                    <tr>
                      <th className="font-semibold">version</th>
                      {world.seeds.map((seed) => <th key={seed} className="font-mono font-semibold">seed {seed}{seed === base.seed ? " (the take's own)" : ""}</th>)}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {world.rows.map((row) => {
                      const arm = view.ladder.spec.arms[row.arm];
                      /* Only with a take of this arm left to compare: with every arm cell deleted it would be the control against itself. */
                      const armLeft = row.cells.some((ordinal) => ordinal !== null && runOf(ordinal) !== null);
                      const compareRuns = row.arm === 0 || !armLeft ? [] : labLadderCompareRuns(world, row.arm, runOf);
                      return (
                        <tr key={row.arm} className="align-top">
                          <td className="max-w-[14rem] break-words pr-1 text-meta text-fg/90">{arm.rung && <span className="mr-1 font-mono text-2xs text-muted">{arm.rung}</span>}{row.arm === 0 ? "The take, unchanged" : arm.label}</td>
                          {row.cells.map((ordinal, index) => {
                            const cell = ordinal === null ? null : view.cells[ordinal];
                            const run = cell?.run ?? null;
                            const current = ordinal === view.ladder.cursor && isLabLadderActive(view.ladder.state);
                            return (
                              <td key={world.seeds[index]} className="w-40">
                                {run?.purgedAt ? (
                                  /* The cell row stays (the ladder's cursor); its take and file do not. Its receipt does. */
                                  <Link href={`/runs/${run.runId}`} prefetch={false} data-ladder-cell-deleted={run.runId} title={`Deleted permanently ${run.purgedAt.slice(0, 10)}; its receipt stays`} className={cn("focusable block w-full overflow-hidden rounded border border-dashed text-left", current ? "border-accent" : "border-line")}>
                                    <span className="flex aspect-video w-full flex-col items-center justify-center gap-0.5 bg-bg/60 px-1 text-center">
                                      <span className="text-2xs font-semibold uppercase tracking-wider text-muted">deleted</span>
                                      <span className="text-3xs text-muted">{run.purgedAt.slice(0, 10)} · receipt ↗</span>
                                    </span>
                                    <span className="block truncate px-1 font-mono text-3xs text-muted">{run.runId.slice(0, 8)}{cell && cell.attempts.length > 1 ? ` · attempt ${cell.attempts.length}` : ""}</span>
                                  </Link>
                                ) : run ? (
                                  <button type="button" onClick={() => onOpenRun(run.runId)} className={cn("focusable block w-full overflow-hidden rounded border text-left", current ? "border-accent" : "border-line")}>
                                    <span className="flex aspect-video w-full items-center justify-center bg-black">
                                      {run.output?.mediaKind === "video" ? (
                                        <video src={labRunPlayableUrl(run.runId)} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                                      ) : run.output?.mediaKind === "image" ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={labMediaUrl(run.output.ref, 320)} alt="" className="h-full w-full object-cover" />
                                      ) : (
                                        <span className={cn("text-2xs font-semibold uppercase tracking-wider", CELL_TONE[run.status ?? ""] ?? "text-muted")}>{run.status ?? "?"}</span>
                                      )}
                                    </span>
                                    <span className="block truncate px-1 font-mono text-3xs text-muted">{run.runId.slice(0, 8)}{cell && cell.attempts.length > 1 ? ` · attempt ${cell.attempts.length}` : ""}{run.status && !isLabTerminal(run.status) ? ` · ${run.status}` : ""}{run.trashedAt ? <span data-ladder-cell-trashed className="text-warm"> · in the Trash</span> : null}</span>
                                  </button>
                                ) : (
                                  <span className={cn("flex aspect-video w-full items-center justify-center rounded border border-dashed text-2xs", current ? "border-accent text-accent" : "border-line text-muted")}>{ordinal === null ? "—" : current ? "next" : "waiting"}</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="w-24">
                            {compareRuns.length >= 2 && (
                              <button type="button" onClick={() => onCompare(compareRuns)} className="focusable rounded-md border border-line px-2 py-1 text-2xs text-muted hover:text-fg">Compare with the take</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
          {isLabWordTest(view.ladder.spec) && <LabWordTestResults ladderId={view.ladder.ladderId} ladderActive={isLabLadderActive(view.ladder.state)} />}
          <p className="text-2xs text-muted">
            Every version is an ordinary Lab take with its receipt. The take, unchanged, at its own seed is made again exactly; every other version changes only its one setting, at the same seeds. <Link href="/runs" className="text-accent hover:underline">All receipts</Link>
          </p>
        </section>
      )}
    </div>
  );
}
