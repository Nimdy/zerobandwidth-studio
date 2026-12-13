"use client";

import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, Select, Textarea } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import { captionCarriesTrigger, type TrainingSetView } from "@/lib/training/training-contract";
import { trainingEstimate } from "@/lib/training/training-eta";
import { G0_RATES, G0_SOURCE, OFFICIAL_RUN_RATE, bucketForFrames } from "@/lib/training/training-rates";
import { PREVIEW_DENSITIES, PREVIEW_HOUSE, previewCost, previewSamplerFor, type PreviewCell, type PreviewDensity, type PreviewPlan } from "@/lib/training/training-preview-plan";
import { TRAINING_RECIPES, type TrainingRecipe } from "@/lib/training/training-recipes";
import { fmtClock, fmtDuration } from "@/lib/training/training-studio-status";
import { subjectWords } from "@/lib/training/training-subject";
import type { TrainingCompile } from "@/lib/training/training-compile-server";
import { JSON_HEADERS, NO_STORE, answer, base64url, errorText, useTrainingSetAudit, type Character, type TrainingOffers } from "@/components/rnd/lab/train/use-train-data";
import { AuditSummary } from "@/components/rnd/lab/train/set-audit-view";
import { Chip } from "@/components/rnd/lab/train/train-ui";

/**
 * THE TRAIN SHEET (Training Studio §5.4, M5): the one place a run starts.
 * Owner, 2026-12-02: the choice was overwhelming for a new user. The sheet now
 * leads with ONE recommended way to train, chosen for the set and preselected,
 * in plain words; the other recipes that fit the set sit under "Other ways to
 * train", and every measurement, preview option, the inspection, the exact
 * config and the preflight arithmetic sit under "Advanced". The recipes, their
 * defaults, the preview plan and what Start sends are unchanged: only the
 * presentation and the default for a set of stills changed (Lightricks' trainer
 * at 2,000 steps, the recipe the accepted Bandwidth adapter came from). The
 * dry compile (a GET) still runs, refusals are always shown, and the labelled
 * button still opens a confirm naming what starting does. Enter never presses Start.
 */

const OFFERED = ["ltx25-subject-stills-v2", "ltx25-subject-clips49-v2", "ltx25-subject-clips121-v2", "ltx25-official-stills-2000-v1", "ltx25-subject-smoke-30"] as const;

/** Lightricks' trainer, timed from run 93b8d96b (OFFICIAL_RUN_RATE): its load, every step, and a preview round at each save point and at step 0. Arithmetic. */
function officialEstimateS(recipe: TrainingRecipe): number {
  const rounds = Math.floor(recipe.steps / recipe.checkpointEvery) + 1;
  return OFFICIAL_RUN_RATE.loadS + recipe.steps * OFFICIAL_RUN_RATE.sPerStep + rounds * OFFICIAL_RUN_RATE.previewRoundS;
}
/** The plain words a new user chooses by. The recipe's own label stays beside it, small, for whoever knows the recipes. */
const PLAIN: Readonly<Record<(typeof OFFERED)[number], { name: string; words: string }>> = Object.freeze({
  "ltx25-official-stills-2000-v1": { name: "Best likeness", words: "Lightricks' own trainer at its standard length: 2,000 steps on your stills. The recommended start for a person. A finished run cannot be extended; start a longer one instead." },
  "ltx25-subject-stills-v2": { name: "Quick look", words: "1,000 steps on your stills with the ai-toolkit trainer. A first check of the likeness that can be extended with more steps afterwards." },
  "ltx25-subject-clips49-v2": { name: "With motion · short clips", words: "Your stills plus 2-second clips from the set, so it also learns how the subject moves." },
  "ltx25-subject-clips121-v2": { name: "With motion · full takes", words: "Your stills plus full 5-second clips from the set: the longest and slowest, for movement across a whole take." },
  "ltx25-subject-smoke-30": { name: "Smoke test", words: "30 steps that prove training runs end to end on this machine. Not for a likeness." },
});

/** The one recommended recipe for this set: clips → full takes (as before); stills → Lightricks' trainer at 2,000 when it is built here, else the quick look. */
export function recommendedRecipeId(clips: number, offers: TrainingOffers | null): (typeof OFFERED)[number] {
  if (clips > 0) return "ltx25-subject-clips121-v2";
  const official = offers?.backends.find((backend) => backend.id === "ltx-trainer");
  return !official || official.status === "built" ? "ltx25-official-stills-2000-v1" : "ltx25-subject-stills-v2";
}

const DENSITY_WORDS: Readonly<Record<PreviewDensity, string>> = Object.freeze({ every: "every save point", "every-other": "every other save point", ends: "start and end only", off: "off" });

function recipeBucket(recipe: TrainingRecipe, clips: number): "x1" | "x49" | "x121" {
  return bucketForFrames(clips && recipe.clipFrames ? recipe.clipFrames : recipe.stillFrames);
}

/**
 * The Start's estimate: G0's rates mixed by the set's items, the previews by arithmetic, the load. Always an estimate,
 * and only for ai-toolkit: G0 measured ai-toolkit, so Lightricks' trainer has none until a run of it measures one.
 */
export function startEstimate(recipe: TrainingRecipe, mix: { stills: number; clips: number }, plan: PreviewPlan | null, nowMs: number) {
  if (recipe.backend !== "ai-toolkit") return null;
  return trainingEstimate({
    recipe, mix, plan, step: 0, launchStartStep: 0, beforeFirstStep: true, sinceSpawnS: 0,
    stepDurations: [], medianStillS: null, sampled: new Set(), saved: new Set(), inProgress: null, nowMs,
  });
}

/**
 * The trainer and the base, each with its OWN licence: ai-toolkit is MIT (the trainer's code); the LTX 2.5 base is
 * the LTX-2.x Community License, and an adapter trained on it is an LTX-2.x Derivative. The backend's label names
 * both ("ai-toolkit (ostris) ecee894 · LTX 2.5 dev INT8 ConvRot"), so only its trainer part is printed as the trainer.
 */
export function licenceLine(backend: { readonly label: string; readonly licence?: string } | null, base: TrainingRecipe["base"] = "ltx25-dev-int8-convrot"): string {
  const trainer = (backend?.label ?? "ai-toolkit ecee894").split(" · ")[0];
  const trainerLicence = /^\s*([A-Za-z0-9.-]+)/.exec(backend?.licence ?? "MIT")?.[1] ?? "MIT";
  const baseWords = base === "ltx25-dev-bf16" ? "LTX 2.5 dev BF16 (LTX-2.x Community License; not measured here yet)" : "LTX 2.5 dev INT8 ConvRot (LTX-2.x Community License; G0-measured)";
  return `${trainer} (${trainerLicence}, the trainer) · base ${baseWords} · an adapter trained on it is an LTX-2.x Derivative`;
}

export function TrainSheet({ open, onClose, subject, set, offers, onStarted }: {
  open: boolean;
  onClose: () => void;
  subject: Character;
  set: TrainingSetView;
  offers: TrainingOffers | null;
  onStarted: (runId: string) => Promise<void>;
}) {
  const auditRead = useTrainingSetAudit(set.setId, open);
  const train = set.items.filter((item) => item.role === "train");
  const clips = train.filter((item) => item.kind === "take-clip").length;
  const mix = { stills: train.length - clips, clips };
  const brief = set.brief;
  const recommended = recommendedRecipeId(clips, offers);
  const [recipeId, setRecipeId] = useState<string>(recommended);
  const [othersOpen, setOthersOpen] = useState(false);
  const [density, setDensity] = useState<PreviewDensity>("every");
  const [bleedOn, setBleedOn] = useState(false);
  const [bleed, setBleed] = useState("");
  const [memoOn, setMemoOn] = useState(false);
  const [memo, setMemo] = useState("");
  const [compile, setCompile] = useState<TrainingCompile | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => { if (open) setNowMs(Date.now()); }, [open]);

  const castForm = subject.castForm?.form ?? null;
  const words = subjectWords(subject.castForm?.pronoun);
  /* The bleed row's words start as a visible draft: judging words 1 with the trigger replaced by the cast form. The artist edits or accepts them. */
  useEffect(() => {
    const first = brief?.judging[0]?.prompt ?? "";
    if (!bleed && first && castForm) {
      const parts = first.split(set.trigger);
      setBleed(parts.map((part, index) => (index === 0 ? part : `${index === 1 && parts[0] === "" ? castForm.replace(/^./, (letter) => letter.toUpperCase()) : castForm}${part}`)).join(""));
    }
    if (!memo && train[0]) setMemo(train[0].caption);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const cells = useMemo<PreviewCell[]>(() => {
    const out: PreviewCell[] = [];
    const seeds = brief?.seeds ?? [424242, 77];
    for (const cell of (brief?.judging ?? []).slice(0, 2)) {
      for (const seed of seeds) out.push({ index: out.length, prompt: cell.prompt, seed, label: cell.label, purpose: "held-out", source: cell.source });
    }
    if (bleedOn && bleed) out.push({ index: out.length, prompt: bleed, seed: seeds[0], label: "without the word", purpose: "bleed", source: "typed" });
    if (memoOn && memo) out.push({ index: out.length, prompt: memo, seed: seeds[0], label: "a training caption", purpose: "memorization", source: "typed" });
    return out;
  }, [brief, bleedOn, bleed, memoOn, memo]);
  /* Previews off: no plan at all, so nothing is sampled and no cell is checked (the Brief's words wait for a run that draws them). */
  const recipe = TRAINING_RECIPES.find((entry) => entry.id === recipeId)!;
  /* The plan names the sampler of the trainer that will draw it (compile refuses another trainer's). */
  const plan: PreviewPlan | null = density === "off" ? null : { version: 1, density, step0: true, ...PREVIEW_HOUSE, sampler: previewSamplerFor(recipe.backend), cells };
  const cost = previewCost(plan, recipe);
  const estimate = nowMs !== null ? startEstimate(recipe, mix, plan, nowMs) : null;
  const planKey = JSON.stringify(plan);

  /* The dry compile: the config the Start would write, its SHA, every refusal. A GET; nothing is written. */
  useEffect(() => {
    if (!open) return;
    let live = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ setId: set.setId, recipeId });
      if (plan) params.set("plan", base64url(plan));
      answer<TrainingCompile>(fetch(`/api/training/compile?${params.toString()}`, NO_STORE))
        .then((body) => { if (live) { setCompile(body); setCompileError(null); } })
        .catch((cause) => { if (live) setCompileError(errorText(cause)); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, set.setId, set.digest, recipeId, planKey]);

  const refusals = compile?.refusals ?? [];
  const custom = (compile?.fields ?? []).filter((field) => JSON.stringify(field.value) !== JSON.stringify(field.house)).length;
  const queueAhead = offers?.active ? 1 : 0;
  const plain = PLAIN[recipeId as (typeof OFFERED)[number]] ?? { name: recipe.label, words: recipe.purpose };
  /* ai-toolkit: the set's own estimate; Lightricks' trainer: arithmetic from its measured run. */
  const durationS = estimate ? estimate.pointS : recipe.backend === "ltx-trainer" ? officialEstimateS(recipe) : null;
  const startLabel = `Start training ${subject.name} · ${plain.name}${durationS !== null ? ` · ≈${fmtDuration(durationS)}` : ""}`;
  /* Recipes that cannot use this set are not offered: the two motion recipes need clips in the set; a recipe that takes no clips refuses a set that has them. */
  const MOTION: readonly string[] = ["ltx25-subject-clips49-v2", "ltx25-subject-clips121-v2"];
  const fits = (entry: TrainingRecipe) => (clips > 0 ? Boolean(entry.clipFrames) : !MOTION.includes(entry.id));
  const others = OFFERED.filter((id) => id !== recommended && fits(TRAINING_RECIPES.find((candidate) => candidate.id === id)!));
  const previewWords = !brief || brief.judging.length === 0
    ? "No judging words in the Brief yet, so nothing can be drawn at a save point. Write them in the Brief, or turn previews off under Advanced."
    : density === "off" || !cells.length
      ? "Previews off: nothing is drawn while it trains."
      : `${cells.length} preview stills of ${words.object} at ${DENSITY_WORDS[density]}, from your judging words, so you can watch ${words.object} appear. The times above include them.`;
  const recipeCard = (id: (typeof OFFERED)[number], isRecommended: boolean) => {
    const entry = TRAINING_RECIPES.find((candidate) => candidate.id === id)!;
    const mine = nowMs !== null ? startEstimate(entry, mix, plan, nowMs) : null;
    const time = mine ? mine.pointS : entry.backend === "ltx-trainer" ? officialEstimateS(entry) : entry.steps * G0_RATES[recipeBucket(entry, clips)].sPerStep + G0_RATES[recipeBucket(entry, clips)].loadS;
    return (
      <label key={id} className={cn("flex min-w-0 cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2", recipeId === id ? "border-accent/60 bg-accent/5" : "border-line")}>
        <input type="radio" name="train-recipe" value={id} checked={recipeId === id} onChange={() => setRecipeId(id)} className="mt-1" />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-semibold text-fg">{PLAIN[id].name}</span>
            <span className="tabular-nums text-meta text-fg">{`about ${fmtDuration(time)}`}</span>
            {isRecommended && <Chip tone="good">recommended</Chip>}
            <span className="text-2xs text-muted">{entry.label}</span>
          </span>
          <span className="block text-meta text-muted">{PLAIN[id].words}</span>
        </span>
      </label>
    );
  };

  const start = async () => {
    setPending(true);
    setError(null);
    try {
      const body = await answer<{ run: { runId: string } }>(fetch("/api/training/runs", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ action: "start", setId: set.setId, recipeId, ...(plan ? { previewPlan: plan } : {}), ...(auditRead.auditSha256 ? { setAuditSha256: auditRead.auditSha256 } : {}) }) }));
      setConfirming(false);
      onClose();
      await onStarted(body.run.runId);
    } catch (cause) {
      setError(errorText(cause));
      setConfirming(false);
    } finally {
      setPending(false);
    }
  };

  const saveRecipe = () => {
    if (!compile?.config) return;
    const blob = new Blob([JSON.stringify({ recipeId, setDigest: compile.setDigest, configSha256: compile.configSha256, previewPlan: compile.previewPlan, previewPlanDigest: compile.previewPlanDigest, config: compile.config }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `train-${subject.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${recipeId}-${(compile.configSha256 ?? "").slice(0, 8)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <Modal open={open} onClose={onClose} labelledBy="train-sheet-title" className="max-w-5xl!">
      <div className="flex max-h-[88vh] flex-col gap-2 p-3" onKeyDown={(event) => { if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); }}>
        <div className="flex items-baseline gap-2">
          <h2 id="train-sheet-title" className="text-sm font-semibold text-fg">{`Train ${subject.name}`}</h2>
          <span className="min-w-0 truncate text-meta text-muted">{`${mix.stills} stills${mix.clips ? ` and ${mix.clips} clips` : ""} to learn from · ${set.items.filter((item) => item.role === "held-out").length} held out to judge with`}</span>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <fieldset className="space-y-1.5">
            <legend className="text-2xs font-semibold uppercase tracking-wider text-fg/85">How to train</legend>
            {recipeCard(recommended, true)}
            {others.length > 0 && (
              <details open={othersOpen || recipeId !== recommended} onToggle={(event) => setOthersOpen((event.currentTarget as HTMLDetailsElement).open)} className="rounded-md border border-line bg-bg/40 px-2 py-1">
                <summary className="cursor-pointer text-meta font-semibold text-fg">{`Other ways to train (${others.length})`}</summary>
                <div className="mt-1.5 space-y-1.5">{others.map((id) => recipeCard(id, false))}</div>
              </details>
            )}
          </fieldset>

          <p className="text-meta text-fg">{previewWords}</p>

          <details className="rounded-md border border-line bg-bg/40 px-2 py-1">
            <summary className="cursor-pointer text-meta font-semibold text-fg">Advanced · recipe details, previews, set inspection, config</summary>
            <div className="mt-1.5 space-y-3">
            <div className="space-y-0.5 text-meta">
              <p className="text-2xs font-semibold uppercase tracking-wider text-fg/85">Recipe</p>
              <p><span className="font-semibold text-fg">{recipe.label}</span><span className="text-muted">{` · ${recipe.purpose}`}</span></p>
              <p className="text-muted">{recipe.backend === "ltx-trainer"
                ? `Lightricks' trainer · measured ${OFFICIAL_RUN_RATE.sPerStep} s/step on run 93b8d96b · ≈${fmtDuration(officialEstimateS(recipe))} with previews at every save point (load ${OFFICIAL_RUN_RATE.loadS} s + ${recipe.steps} × ${OFFICIAL_RUN_RATE.sPerStep} s + ${Math.floor(recipe.steps / recipe.checkpointEvery) + 1} preview rounds × ${OFFICIAL_RUN_RATE.previewRoundS} s) · a save point every ${recipe.checkpointEvery} · cannot be extended afterwards`
                : `G0 ${G0_RATES[recipeBucket(recipe, clips)].sPerStep} s/step at ${recipeBucket(recipe, clips)} · ≈${fmtDuration(recipe.steps * G0_RATES[recipeBucket(recipe, clips)].sPerStep + G0_RATES[recipeBucket(recipe, clips)].loadS)}${recipe.clipFrames ? " if every step were a clip" : ""} · a save point every ${recipe.checkpointEvery} (a stop every ≈${fmtDuration(G0_RATES[recipeBucket(recipe, clips)].sPerStep * recipe.checkpointEvery)})${estimate ? ` · this set with its previews ≈${fmtDuration(estimate.pointS)} (estimate: ${estimate.arithmetic})` : ""}`}</p>
              <p className="text-muted">{`${G0_SOURCE.label} ran 30 steps a bucket with the studio down; studio up is unmeasured; a mix of stills and clips runs between the two rates; the first 20 steps re-plan the estimate. Set digest ${set.digest.slice(0, 8)}…`}</p>
            </div>

            <section className="space-y-1 rounded-md border border-line px-2 py-1.5" aria-label="Set inspection before Start">
              {auditRead.audit ? <AuditSummary audit={auditRead.audit} current={auditRead.audit.setDigest === set.digest && auditRead.audit.recipeId === recipeId && auditRead.audit.recipeDigest === auditRead.currentRecipeDigest} /> : <p className="text-meta text-muted">{auditRead.loading ? "Reading the set inspection…" : "Set inspection not run. Use Inspect trainer view on Set to examine training pixels before starting."}</p>}
              {auditRead.error && <p className="text-meta text-warm">{`Inspection unavailable: ${auditRead.error}`}</p>}
              <p className="text-meta text-muted">Inspection is advisory. Start rechecks its set and recipe hashes and records whether it is current. An inspection warning does not block training.</p>
            </section>

            <fieldset className="space-y-1.5">
              <legend className="text-2xs font-semibold uppercase tracking-wider text-fg/85">{`Previews · show me ${words.object} appearing`}</legend>
              {!brief || brief.judging.length === 0 ? (
                <p className="text-meta text-warm">No judging words in the Brief yet: without them there is nothing to draw at a save point. Write them in the Brief, or turn previews off.</p>
              ) : (
                <ul className="space-y-0.5 text-meta">
                  {cells.filter((cell) => cell.purpose === "held-out").map((cell) => (
                    <li key={cell.index} className="flex min-w-0 gap-2">
                      <span className="w-28 shrink-0 truncate text-fg">{`${cell.label || `words ${Math.floor(cell.index / 2) + 1}`} · ${cell.seed}`}</span>
                      <span className="min-w-0 flex-1 truncate text-fg/85" title={cell.prompt}>{cell.prompt}</span>
                      {density === "off" ? <span className="shrink-0 text-muted">not drawn: previews off</span> : captionCarriesTrigger(cell.prompt, set.trigger) ? <span className="shrink-0 text-good">{`✓ ${set.trigger}`}</span> : <span className="shrink-0 text-warm">{`✗ no ${set.trigger}: refused`}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <label className="flex items-start gap-2 text-meta">
                <input type="checkbox" checked={bleedOn} onChange={(event) => setBleedOn(event.target.checked)} className="mt-0.5" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="text-fg">A &quot;without the word&quot; row: should NOT be {words.object}</span>
                  {bleedOn && <Textarea aria-label="Without-the-word words" rows={2} value={bleed} onChange={(event) => setBleed(event.target.value)} className="min-h-0 text-xs" />}
                  {bleedOn && <span className="block text-muted">{`A draft, shown for you to accept or edit: your first judging words with ${set.trigger} replaced by "${castForm ?? "a person"}". Refused if it still holds ${set.trigger}.`}</span>}
                </span>
              </label>
              <label className="flex items-start gap-2 text-meta">
                <input type="checkbox" checked={memoOn} onChange={(event) => setMemoOn(event.target.checked)} className="mt-0.5" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="text-fg">A training-caption row: if this reproduces its training picture while the held-out rows stay strangers, it is copying</span>
                  {memoOn && (
                    <Select size="sm" aria-label="Which training caption" value={memo} onChange={(event) => setMemo(event.target.value)}>
                      {train.map((item) => <option key={item.itemId} value={item.caption}>{`item ${item.position} · ${item.caption.slice(0, 90)}`}</option>)}
                    </Select>
                  )}
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-2 text-meta">
                <span className="text-muted">density</span>
                <Select size="sm" inline aria-label="Preview density" value={density} onChange={(event) => setDensity(event.target.value as PreviewDensity)}>
                  {PREVIEW_DENSITIES.map((value) => <option key={value} value={value}>{DENSITY_WORDS[value]}</option>)}
                </Select>
                <span className="text-fg">{density === "off" || !cells.length ? "no previews: nothing is drawn, and the strip stays empty" : `${cost.points} points × ${cells.length} stills = ${cost.stills} stills · ≈${fmtDuration(cost.lowS)}–${fmtDuration(cost.highS)} of GPU inside the run`}</span>
                <Chip tone="warm" title={cost.arithmetic}>estimate</Chip>
              </div>
              <p className="text-meta text-muted">{`${PREVIEW_HOUSE.width}×${PREVIEW_HOUSE.height} · ${PREVIEW_HOUSE.steps} steps · ${previewSamplerFor(recipe.backend)}. Each preview is a ${PREVIEW_HOUSE.frames}-frame clip: asked for one frame, LTX ignored the words at 3 of 7 seeds, and at ${PREVIEW_HOUSE.frames} it followed them. The seconds a preview takes are an estimate until the first point is timed, and the estimate re-plans from it. Previews are the trainer's own sampler, never a Lab take, and not judged.`}</p>
            </fieldset>

            <div className="space-y-0.5 text-meta">
              <p><span className="font-semibold text-fg">Save points</span><span className="text-muted">{recipe.backend === "ltx-trainer"
                ? ` every ${recipe.checkpointEvery} steps · about 327 MB each (the same keys as G0's) · all kept, each beside its own resume state of about 1.3 GB (≈${((Math.floor((recipe.steps - 1) / recipe.checkpointEvery) + 1) * 1.63).toFixed(1)} GB in all, arithmetic)`
                : ` every ${recipe.checkpointEvery} steps · about 327 MB each (G0) · all kept (≈${((Math.floor((recipe.steps - 1) / recipe.checkpointEvery) + 1) * 0.327).toFixed(1)} GB) · a 1.3 GB resume file`}</span></p>
              <p><span className="font-semibold text-fg">Base, trainer, licence</span><span className="text-muted">{` ${licenceLine(offers?.backends.find((backend) => backend.id === recipe.backend) ?? (recipe.backend === "ltx-trainer" ? { label: "Lightricks ltx-trainer 1.6.2", licence: "Apache-2.0" } : null), recipe.base)}`}</span></p>
            </div>

            <details className="rounded-md border border-line bg-bg/40 px-2 py-1">
              <summary className="cursor-pointer text-meta font-semibold text-fg">{`Trainer fields · read-only in this pass · ${custom ? `Custom: ${custom} changes from House` : "House"}`}</summary>
              <table className="mt-1 w-full text-meta">
                <thead><tr className="text-left text-muted"><th className="font-normal">field</th><th className="font-normal">value</th><th className="font-normal">from</th><th className="font-normal">G0 ran it</th></tr></thead>
                <tbody>
                  {(compile?.fields ?? []).map((field) => (
                    <tr key={field.path} className="align-top">
                      <td className="pr-2 font-mono text-2xs text-fg">{field.path}</td>
                      <td className="max-w-64 truncate pr-2 font-mono text-2xs text-fg" title={JSON.stringify(field.value)}>{JSON.stringify(field.value)}</td>
                      <td className="pr-2 text-muted" title={field.note ?? undefined}>{field.source}{field.note ? ` · ${field.note}` : ""}</td>
                      <td className="text-muted">{field.measuredHere === null ? "never sampled" : field.measuredHere ? "yes" : "no"}</td>
                    </tr>
                  ))}
                  <tr><td className="pr-2 font-mono text-2xs text-fg">dataset.flip_x</td><td className="font-mono text-2xs text-fg">false</td><td colSpan={2} className="text-muted">never for a person: a mirrored face is another face</td></tr>
                  <tr><td className="pr-2 font-mono text-2xs text-fg">audio</td><td className="font-mono text-2xs text-fg">off</td><td colSpan={2} className="text-muted">video only (§8ce)</td></tr>
                </tbody>
              </table>
            </details>

            <details className="rounded-md border border-line bg-bg/40 px-2 py-1">
              <summary className="cursor-pointer text-meta font-semibold text-fg">{`The exact config · sha ${compile?.configSha256 ? `${compile.configSha256.slice(0, 12)}…` : "…"}`}</summary>
              <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-2xs text-fg/90">{compile?.config ? JSON.stringify(compile.config, null, 2) : compileError ?? "compiling…"}</pre>
              <Button size="xs" variant="ghost" disabled={!compile?.config} onClick={saveRecipe}>Save recipe (download)</Button>
            </details>

              <div className="space-y-0.5 text-meta">
                <p className="text-2xs font-semibold uppercase tracking-wider text-fg/85">Preflight</p>
                <p className="text-muted">{`ComfyUI restarts empty and the planner is released · G0 took ${Math.round(G0_RATES.x1.poolDropGiB)}–${Math.round(G0_RATES.x121.poolDropGiB)} GiB of the pool · it runs in its own scope, so a deploy cannot kill it, but do not sync over it · renders you start wait behind it.`}</p>
                {estimate && <p className="text-muted" title={estimate.basisWords}>{`estimate: ${estimate.arithmetic}`}</p>}
              </div>
            </div>
          </details>

          <div className="space-y-1 rounded-md border border-line bg-bg/40 px-2 py-1.5 text-meta">
            <p className="text-fg">{`${refusals.length ? `${refusals.length} thing${refusals.length === 1 ? "" : "s"} to fix before it can start` : compile ? "Ready to start" : "Checking the set and recipe…"}${compileError ? ` · the check could not be read: ${compileError}` : ""} · joins the queue ${queueAhead ? "behind the training run already on the ledger (one runs at a time)" : "behind whatever the card is doing now"}${durationS !== null && nowMs !== null ? ` · done ≈${fmtClock(estimate ? estimate.finishAt : nowMs + durationS * 1000)} if it started now (estimate)` : ""}`}</p>
            {refusals.map((refusal, index) => <p key={index} className="text-danger">{`✗ ${refusal.message}`}</p>)}
          </div>
          {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-meta text-danger">{error}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2">
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" variant="warm" disabled={pending || refusals.length > 0 || !compile || Boolean(offers?.hostRefusal)} onClick={() => setConfirming(true)} title={offers?.hostRefusal ?? undefined}>{startLabel}</Button>
        </div>
      </div>
      <Modal open={confirming} onClose={() => setConfirming(false)} labelledBy="train-start-confirm" className="max-w-lg">
        <div className="space-y-2 p-4 text-meta">
          <h2 id="train-start-confirm" className="text-sm font-semibold text-fg">{startLabel}</h2>
          <ul className="list-disc space-y-0.5 pl-4 text-fg">
            <li>{`It queues on the one GPU ledger and holds the card for about ${durationS !== null ? fmtDuration(durationS) : "hours"} (an estimate); every render you start waits behind it.`}</li>
            <li>ComfyUI restarts empty and the planner is released while it trains.</li>
            <li>{`It takes about ${Math.round(G0_RATES.x1.poolDropGiB)}–${Math.round(G0_RATES.x121.poolDropGiB)} GiB of the Spark's memory (G0); the supervisor stops it below ${8} GiB free.`}</li>
            <li>It runs in its own scope, so a deploy cannot kill it; do not sync over it. A Stop is its own labelled button, with its cost.</li>
          </ul>
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Not now</Button>
            <Button size="sm" variant="warm" disabled={pending} onClick={() => void start()}>Start training</Button>
          </div>
        </div>
      </Modal>
    </Modal>
  );
}
